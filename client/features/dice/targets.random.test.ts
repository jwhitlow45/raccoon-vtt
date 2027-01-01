import assert from "node:assert/strict";
import { test } from "node:test";
import fc from "fast-check";
import type { RoomState, Token } from "#shared/model.ts";
import { projectState } from "#shared/project.ts";
import { actor, room, token } from "#shared/testutil.ts";
import { createStore } from "zustand/vanilla";
import { PRESS_AGAIN_MS } from "../../lib/pressAgain.ts";
import { keepOrder, keptChips, NOTHING_YET, rollApplied, turnChips, type Applies } from "./apply.ts";
import type { RollHit } from "./roomLandings.ts";
import { applyTargets, MAX_APPLY_CHIPS, onView, stableTargets, type ApplyInput, type ApplyYou } from "./targets.ts";

/*
 * A roll's chips through random orders of everything that can happen while
 * they show (docs/design/design-v1-roll-clarity.md, C2 and C7): drawn by
 * the code the row runs, for a DM and a player, for a creature's roll and
 * for one that follows the selection. Nothing on view moves unless a
 * creature on view comes or goes, and every creature can be reached.
 */

type Step = { do: "press" | "taken" | "refused" | "kill" | "move" | "hide" | "delete" | "select" | "add" | "rename" | "more"; pick: number };
const KEY = "dm1|b1";
const IDS = Array.from({ length: 11 }, (_, i) => `t${i}`);

function table(count: number): RoomState {
  const tokens: Record<string, Token> = { me: token("me", { name: "Me", x: 0, y: 0, ownerIds: ["p1"], disposition: "ally" }) };
  for (const id of IDS.slice(0, count)) tokens[id] = token(id, { name: `Orc ${id}`, x: 1 + Number(id.slice(1)), y: 1, disposition: Number(id.slice(1)) % 3 === 0 ? "ally" : "hostile" });
  const base = room({ tokens });
  return { ...base, meta: { ...base.meta, settings: { ...base.meta.settings, playersApplyDamage: true } } };
}

const stepArb: fc.Arbitrary<Step> = fc.record({ do: fc.constantFrom("press", "press", "taken", "refused", "kill", "move", "hide", "hide", "delete", "select", "select", "add", "rename", "more", "more"), pick: fc.nat() });

test("random orders of everything that changes a roll's chips keep their places, their four at a time and the player's privacy", () => {
  fc.assert(
    fc.property(fc.integer({ min: 0, max: 9 }), fc.boolean(), fc.boolean(), fc.array(stepArb, { minLength: 1, maxLength: 40, size: "max" }), (count, asPlayer, bySelection, steps) => {
      let state = table(count);
      let selected: string[] = bySelection ? IDS.slice(0, count) : [];
      let at = 0;
      const you: ApplyYou = asPlayer ? { role: "player", memberId: "p1" } : { role: "dm", memberId: "dm1" };
      const applies = createStore<Applies>(() => ({ rolls: {} }));
      /** Whom the roll is on, as the log would say it (roomLandings.ts). */
      let hits: RollHit[] = [];
      const input = (): ApplyInput => ({
        labels: new Map(),
        view: asPlayer ? (projectState(state, { role: "player", memberId: "p1" }, { sceneId: "s1" }) as unknown as RoomState) : state,
        you, sceneId: "s1", origin: bySelection ? {} : { tokenId: "me" }, selected,
      });
      const draw = () => {
        const now = input();
        const roll = rollApplied(applies, KEY);
        const live = applyTargets({ ...now, cap: Infinity });
        const next = stableTargets(roll, live, keptChips(roll, hits), now);
        keepOrder(applies, KEY, next.targets.map((t) => t.holder), next.from);
        const again = stableTargets(rollApplied(applies, KEY), live, keptChips(rollApplied(applies, KEY), hits), now);
        assert.deepEqual(again, next, "a second surface draws the same");
        const shown = onView(next.targets, next.from);
        assert.ok(shown.length <= MAX_APPLY_CHIPS);
        assert.ok(next.targets.length > MAX_APPLY_CHIPS || shown.length === next.targets.length, "four or fewer all show");
        assert.equal(new Set(next.targets.map((t) => t.holder)).size, next.targets.length);
        // The stored order holds what is offered, landed on or on its way, and never a token off this device's map.
        const kept = keptChips(rollApplied(applies, KEY), hits);
        for (const t of next.targets) {
          assert.ok(live.some((l) => l.holder === t.holder) || kept.has(t.holder), `${t.holder} is no longer offered`);
          assert.equal(now.view.tokens[t.tokenId]?.sceneId, "s1", "on this viewer's map");
          if (bySelection) assert.ok(selected.includes(t.tokenId), "a list that follows the selection holds only selected creatures");
        }
        for (const l of live) assert.ok(next.targets.some((t) => t.holder === l.holder), "everyone offered is in the order");
        for (const holder of kept.keys()) {
          const token = now.view.tokens[holder.slice("token:".length)];
          if (token && (!bySelection || selected.includes(token.id))) assert.ok(next.targets.some((t) => t.holder === holder), "a landed creature on the map keeps its chip");
        }
        return { order: next.targets.map((t) => t.holder), shown: shown.map((t) => t.holder), targets: next.targets };
      };
      let was = draw();
      assert.deepEqual(was.shown, applyTargets(input()).map((t) => t.holder), "the first four are the ranked four");
      const alive = () => Object.keys(state.tokens).filter((id) => id !== "me");
      for (const step of steps) {
        at += PRESS_AGAIN_MS;
        const roll = rollApplied(applies, KEY);
        const ids = alive();
        const id = ids[step.pick % Math.max(1, ids.length)];
        // A refused creature that died or was hidden while it waited is no longer offered, so its chip goes then.
        const offeredStill = roll.busy !== null && applyTargets({ ...input(), cap: Infinity }).some((t) => t.holder === roll.busy);
        const quiet = step.do === "press" || step.do === "taken" || (step.do === "refused" && offeredStill) || step.do === "move" || step.do === "rename";
        let turned = false;
        if (step.do === "press" && roll.busy === null && was.shown.length > 0) {
          const to = was.shown[step.pick % was.shown.length]!;
          if (!hits.some((a) => a.holder === to)) applies.setState((s) => ({ rolls: { ...s.rolls, [KEY]: { ...(s.rolls[KEY] ?? NOTHING_YET), busy: to } } }));
        } else if ((step.do === "taken" || step.do === "refused") && roll.busy !== null) {
          const to = roll.busy;
          // One write, as an answer makes, so no draw falls between the wait and the check.
          if (step.do === "taken") hits = [...hits, { holder: to, ids: ["9:0"] }];
          applies.setState({ rolls: { [KEY]: { ...roll, busy: null } } });
        } else if (step.do === "kill" && id) state = { ...state, tokens: { ...state.tokens, [id]: { ...state.tokens[id]!, actor: { inline: actor({ life: "dead", hp: { cur: 0, max: 7, temp: 0 } }) } } } };
        else if (step.do === "move" && id) state = { ...state, tokens: { ...state.tokens, [id]: { ...state.tokens[id]!, x: step.pick % 20, y: step.pick % 7 } } };
        else if (step.do === "hide" && id) state = { ...state, tokens: { ...state.tokens, [id]: { ...state.tokens[id]!, visibility: state.tokens[id]!.visibility === "dm" ? "all" : "dm" } } };
        else if (step.do === "delete" && id) state = { ...state, tokens: Object.fromEntries(Object.entries(state.tokens).filter(([k]) => k !== id)) };
        else if (step.do === "select" && id) selected = selected.includes(id) ? selected.filter((s) => s !== id) : [...selected, id];
        else if (step.do === "add") {
          const fresh = IDS.find((i) => !state.tokens[i]);
          if (fresh) state = { ...state, tokens: { ...state.tokens, [fresh]: token(fresh, { name: `New ${fresh}`, x: 1, y: 2 }) } };
        } else if (step.do === "rename" && id) state = { ...state, tokens: { ...state.tokens, [id]: { ...state.tokens[id]!, name: `Renamed ${step.pick % 50}` } } };
        else if (step.do === "more" && was.order.length > MAX_APPLY_CHIPS) {
          turned = turnChips(applies, KEY, was.targets, at) !== null;
          assert.equal(turned, !was.shown.includes(roll.busy ?? ""), "only a busy chip on view holds More creatures");
        }
        const now = draw();
        const stayed = (list: string[], other: string[]) => list.filter((h) => other.includes(h));
        assert.deepEqual(stayed(now.order, was.order), stayed(was.order, now.order), "two chips never trade places");
        const newcomers = now.order.filter((h) => !was.order.includes(h));
        assert.deepEqual(now.order.slice(now.order.length - newcomers.length), newcomers, "a creature that is new or back joins at the end");
        if (turned) {
          assert.deepEqual(now.order, was.order, "More creatures ranks nothing again");
          assert.notDeepEqual(now.shown, was.shown);
        }
        else if (quiet) assert.deepEqual([now.order, now.shown], [was.order, was.shown], `${step.do} moved a chip`);
        else if (now.order.length > MAX_APPLY_CHIPS && was.shown.every((h) => now.order.includes(h))) {
          assert.deepEqual(now.shown.slice(0, was.shown.length), was.shown, "a creature that comes or goes elsewhere moved a chip on view");
        }
        was = now;
        // From the start, More creatures until the start is back shows everyone once.
        if (was.order.length > MAX_APPLY_CHIPS && rollApplied(applies, KEY).busy === null) {
          const look = createStore<Applies>(() => ({ rolls: { [KEY]: { ...rollApplied(applies, KEY), from: undefined, turnedAt: undefined } as never } }));
          const seen: string[] = onView(was.targets, undefined).map((t) => t.holder);
          for (let press = 1; ; press++) {
            assert.ok(press <= 10, "More creatures never comes back to the start");
            const next = turnChips(look, KEY, was.targets, press * PRESS_AGAIN_MS)!;
            if (next.start) break;
            seen.push(...next.shown.map((t) => t.holder));
          }
          assert.deepEqual(seen, was.order);
        }
      }
    }),
    { numRuns: 400 },
  );
});
