import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { JournalAccess, Pin, RoomState } from "./model.ts";
import { canApply, type PermissionDeps } from "./permissions.ts";
import { PIN_CHANGED, pinDone, pinExpect, pinReaders } from "./pinReaders.ts";
import { projectState, stableStringify } from "./project.ts";
import { clientOpSchema, type Op, type OpOf } from "./protocol.ts";
import { applyOp } from "./reducer.ts";
import { chance, DM, env, pick, rng, room, scene } from "./testutil.ts";

/** Who reads a pin, and two saves of one that cross (docs/design/design-v1-two-at-once.md 6.1). */

const deps = { canUseAsset: () => true } as unknown as PermissionDeps;
const PAGES: Record<string, JournalAccess> = { secret: "dm", open: "all", hers: { member: "p1" } };
const PIN: Pin = { id: "pin1", rev: 1, sceneId: "s1", x: 2, y: 2, label: "Secret door", color: "#ff0000", visibility: "all" };

function table(pin: Partial<Pin> = {}): RoomState {
  const state = room({ scenes: { s1: scene("s1") } });
  state.journal = Object.fromEntries(Object.entries(PAGES).map(([id, access]) => [id, { id, rev: 0, title: id, access, blocks: [] }])) as never;
  state.pins = { pin1: { ...PIN, ...pin } };
  return state;
}

type Draft = Partial<Omit<Pin, "id" | "rev" | "sceneId">>;
/** What Done sends from a pane that shows the pin as `shown` has it: the fields its DM changed, and what it showed where words or readers are among them. */
function done(shown: RoomState, draft: Draft): OpOf<"pin.put"> {
  const { rev: _rev, ...pin } = { ...shown.pins.pin1!, ...draft };
  const only = Object.keys(draft) as NonNullable<OpOf<"pin.put">["only"]>;
  const sent = JSON.parse(JSON.stringify(pinDone(shown, pin, only))) as OpOf<"pin.put">;
  assert.ok(clientOpSchema.safeParse(sent).success);
  return sent;
}
const access = (pageId: string, to: JournalAccess): Op => ({ t: "journal.update", pageId, patch: { access: to } }) as Op;

/** An op as the room takes it: its words where it is refused. */
function send(state: RoomState, op: Op): RoomState | string {
  const allowed = canApply(op, DM, state, deps);
  if (!allowed.ok) return `${allowed.code}: ${allowed.message}`;
  const r = applyOp(state, op, DM, env(1));
  return r.ok ? r.state : `${r.code}: ${r.message}`;
}
function take(state: RoomState, op: Op): RoomState {
  const next = send(state, op);
  assert.ok(typeof next !== "string", String(next));
  return next;
}
const said = (state: RoomState, memberId: string) => projectState(state, { memberId, role: "player" }, { sceneId: "s1" }).pins.pin1?.label;
const CHANGED = `invalid: ${PIN_CHANGED}`;

test("the readers are the players whose copy holds the pin, by DM only, the page it links and that page's readers", () => {
  const readers: string[] = [];
  for (const visibility of ["all", "dm"] as const) {
    for (const pageId of [undefined, "secret", "open", "hers", "deleted"]) {
      const state = table({ visibility, ...(pageId === undefined ? {} : { pageId }) });
      const by = pinReaders(state.pins.pin1!, state.journal);
      for (const id of ["p1", "p2"]) assert.equal(said(state, id) !== undefined, by === "all" || (typeof by === "object" && by.member === id), `${visibility}, ${pageId}, ${id}`);
      readers.push(typeof by === "string" ? by : by.member);
    }
  }
  assert.deepEqual(readers, ["all", "dm", "all", "p1", "dm", "dm", "dm", "dm", "dm", "dm"]);
});

describe("two saves of one pin that cross", () => {
  test("a pin renamed by one DM and hidden by another is both, whichever comes first, and its new name reaches no player where it was hidden first", () => {
    const start = table();
    const [name, hide] = [done(start, { label: "Trapped door" }), done(start, { visibility: "dm" })];
    for (const ops of [[name, hide], [hide, name]]) {
      let state = start;
      const heard: unknown[] = [];
      for (const op of ops) heard.push(said((state = take(state, op)), "p1"));
      assert.deepEqual([state.pins.pin1!.label, state.pins.pin1!.visibility], ["Trapped door", "dm"]);
      assert.deepEqual(heard, ops[0] === hide ? [undefined, undefined] : ["Trapped door", undefined]);
    }
  });

  test("a pin renamed by one DM and shown to players by another: the second is refused, and goes once its pane shows the first", () => {
    const start = table({ visibility: "dm" });
    const drafts: Draft[] = [{ label: "The baron's vault" }, { visibility: "all" }];
    for (const [a, b] of [drafts, [...drafts].reverse()] as [Draft, Draft][]) {
      const first = take(start, done(start, a));
      assert.equal(send(first, done(start, b)), CHANGED);
      const both = take(first, done(first, b));
      assert.deepEqual([both.pins.pin1!.label, both.pins.pin1!.visibility], ["The baron's vault", "all"]);
    }
  });

  test("a page opened to players, or another page linked, before a pin's new name lands is a change of the pin", () => {
    const start = table({ pageId: "secret" });
    const name = done(start, { label: "The baron's vault" });
    for (const op of [access("secret", "all"), access("secret", { member: "p2" }), done(start, { pageId: "open" })]) assert.equal(send(take(start, op), name), CHANGED, op.t);
    assert.ok(typeof send(take(start, done(start, { pageId: undefined, visibility: "dm" })), name) !== "string", "and one that leaves the pin to DMs is not");
  });

  test("a pin linked to a page whose readers changed meanwhile is refused, though the pin is as it was", () => {
    const start = table({ visibility: "all", pageId: "secret" });
    const link = done(start, { pageId: "hers" });
    assert.equal(send(take(start, access("hers", "all")), link), CHANGED);
    assert.equal(said(take(start, link), "p2"), undefined);
  });

  describe("a Done pressed on a page without a connection, which the room hears of later", () => {
    /** Done as a pane sends it that puts the whole pin, and as one that names what its DM changed. */
    const whole = (shown: RoomState, draft: Draft): OpOf<"pin.put"> => {
      const { rev: _rev, ...pin } = { ...shown.pins.pin1!, ...draft };
      const op: OpOf<"pin.put"> = { t: "pin.put", pin };
      return { ...op, expect: pinExpect(shown, op)! };
    };
    const open = table();
    const hidden = table({ visibility: "dm" });
    const held = (state: RoomState) => [state.pins.pin1!.label, state.pins.pin1!.visibility];
    const name: Draft = { label: "The baron's vault" };

    test("after another DM hid the pin never shows it again, and the next Done is made from the hidden one", () => {
      const now = take(open, done(open, { visibility: "dm" }));
      for (const draft of [name, { color: "#00ff00" }, { pageId: "open" }] as Draft[]) assert.equal(send(now, whole(open, draft)), CHANGED, JSON.stringify(draft));
      assert.deepEqual(held(take(now, done(open, name))), ["The baron's vault", "dm"]);
      assert.deepEqual(held(take(now, whole(now, name))), ["The baron's vault", "dm"]);
    });

    test("before it, the pin is hidden once the other DM's Done arrives, which may have been pressed offline too", () => {
      for (const make of [whole, done]) {
        const named = take(open, make(open, name));
        for (const hide of [whole, done]) {
          const state = take(named, hide(open, { visibility: "dm" }));
          assert.equal(state.pins.pin1!.visibility, "dm");
          assert.deepEqual(["p1", "p2"].map((id) => said(state, id)), [undefined, undefined]);
        }
      }
    });

    test("after another DM showed the pin, its words reach no player: a whole one leaves it to DMs, and one that names the words is refused", () => {
      const now = take(hidden, done(hidden, { visibility: "all" }));
      assert.equal(said(now, "p1"), "Secret door");
      assert.deepEqual(held(take(now, whole(hidden, name))), ["The baron's vault", "dm"]);
      assert.equal(send(now, done(hidden, name)), CHANGED);
    });

    test("before it, the other DM's showing is refused, since their pane had the old words", () => {
      for (const make of [whole, done]) {
        const named = take(hidden, make(hidden, name));
        for (const show of [whole, done]) assert.equal(send(named, show(hidden, { visibility: "all" })), CHANGED);
      }
    });
  });

  test("another page with the same readers, DM only switched under a page for DMs, and the readers of a page being left are changes of the pin too", () => {
    const elsewhere = table({ pageId: "open" });
    elsewhere.journal.open2 = { ...elsewhere.journal.open!, id: "open2" };
    assert.equal(send(take(elsewhere, done(elsewhere, { pageId: "open2" })), done(elsewhere, { label: "Gate" })), CHANGED);
    const hidden = table({ pageId: "secret", visibility: "dm" });
    assert.equal(send(take(hidden, done(hidden, { visibility: "all" })), done(hidden, { pageId: "open", visibility: "all" })), CHANGED);
    const secret = table({ pageId: "secret" });
    assert.equal(send(take(secret, access("secret", "all")), done(secret, { pageId: "open" })), CHANGED);
  });

  test("a move and a new color cross every save, and a save that names neither words nor readers names nothing it was made from", () => {
    const start = table();
    const paint = done(start, { color: "#00ff00" });
    assert.equal(paint.expect, undefined);
    const ops: Op[] = [done(start, { label: "Gate" }), paint, { ...done(start, { x: 9 }) }];
    for (const order of [ops, [...ops].reverse()]) {
      const { label, color, x } = order.reduce(take, start).pins.pin1!;
      assert.deepEqual([label, color, x], ["Gate", "#00ff00", 9]);
    }
  });

  test("a pin deleted meanwhile says so and stays deleted, whether the save holds the whole pin or some fields, and so does a page", () => {
    const start = table({ pageId: "open" });
    const deleted = take(start, { t: "pin.remove", pinId: "pin1" });
    for (const draft of [{ label: "Gate" }, { visibility: "dm" }] as Draft[]) {
      const { only, ...whole } = done(start, draft);
      for (const op of [{ ...whole, only }, { ...whole, expect: pinExpect(start, whole)! }]) assert.equal(send(deleted, op), "invalid: That pin was deleted.", JSON.stringify(op));
      const { expect: _expect, ...fresh } = whole;
      assert.ok(take(deleted, fresh).pins.pin1, "a pin put back as a new one names no pane");
    }
    const stored = applyOp(deleted, { ...done(start, { label: "Gate" }), only: undefined } as Op, DM, env(1));
    assert.ok(stored.ok && stored.state.pins.pin1, "and a stored one lands on replay");
    assert.equal(send(take(start, { t: "journal.delete", pageId: "hers" }), done(start, { pageId: "hers" })), "gone: page is not here");
  });

  test("a stored save lands on replay whatever it was made from, and a save without it as it always did", () => {
    const start = table({ visibility: "dm" });
    const shown = take(start, done(start, { visibility: "all" }));
    const late = done(start, { label: "Vault" });
    const r = applyOp(shown, late, DM, env(1));
    assert.ok(r.ok && r.state.pins.pin1!.label === "Vault");
    const { expect: _expect, only: _only, ...whole } = late;
    assert.equal(take(shown, whole as Op).pins.pin1!.visibility, "dm");
  });
});

test("random panes, pages and pins: no player ever reads a save whose DM saw other readers or other words beside it", () => {
  let refusals = 0;
  let public_ = 0;
  for (let seed = 1; seed <= 1_500; seed++) {
    const r = rng(seed);
    const links = [undefined, "secret", "open", "hers"];
    const draft = (): Draft => pick(r, [() => ({ label: pick(r, ["A", "B", "C"]) }), () => ({ pageId: pick(r, links) }), () => ({ visibility: pick(r, ["all", "dm"] as const) }), () => ({ label: pick(r, ["A", "B"]), visibility: pick(r, ["all", "dm"] as const) }), () => ({ color: pick(r, ["#00ff00", "#0000ff"]) }), () => ({ x: pick(r, [3, 4]) })])();
    let state = table({ visibility: pick(r, ["all", "dm"]), ...(chance(r, 0.5) ? { pageId: pick(r, ["secret", "open", "hers"]) } : {}) });
    // Three panes, each of which shows the room as it was a while ago.
    const panes = [state, state, state];
    for (let i = 0; i < 10; i++) {
      const at = Math.floor(r() * panes.length);
      if (chance(r, 0.25)) {
        state = take(state, access(pick(r, ["secret", "open", "hers"]), pick(r, ["dm", "all", { member: "p1" }, { member: "p2" }] as JournalAccess[])));
        continue;
      }
      if (chance(r, 0.3)) panes[at] = state;
      const shown = panes[at]!;
      const change = draft();
      const op = done(shown, change);
      const next = send(state, op);
      if (typeof next === "string") {
        assert.equal(next, CHANGED);
        refusals++;
        panes[at] = state;
        // Once its pane shows the room, the same save goes.
        state = take(state, done(state, change));
        continue;
      }
      state = next;
      const reads = pinReaders(state.pins.pin1!, state.journal);
      if (op.expect === undefined || reads === "dm") continue;
      public_++;
      const promised = { ...shown.pins.pin1!, ...change };
      assert.equal(stableStringify([state.pins.pin1!.label, reads]), stableStringify([promised.label, pinReaders(promised, shown.journal)]), `seed ${seed}`);
    }
  }
  assert.ok(refusals > 300 && public_ > 300, `${refusals} refusals, ${public_} saves players read`);
});
