import { fakeWindow, page, place, press, settled, type, type PageElement } from "../../components/testing/dom.ts";
import assert from "node:assert/strict";
import { afterEach, describe, test } from "node:test";
import { createStore } from "zustand";
import { BLOCK_SAVES_TOO_FAST, CHARACTER_CHANGED, LIMITS, serializedBytes } from "#shared/limits.ts";
import { SKILL_KEYS, type PcRoll, type PcStats } from "#shared/model.ts";
import { expectHash } from "#shared/permissions.ts";
import { MAX_PC_ROLLS, type ClientOp } from "#shared/protocol.ts";
import { EMPTY_PC_STATS } from "#shared/rules/pcStats.ts";
import { P1, character, room } from "#shared/testutil.ts";
import type { OnAnswer } from "../../state/types.ts";
import { newRoll } from "./draft.ts";

// What a dialog and its form ask of the page past what the stand-in gives.
Object.defineProperties(Object.getPrototypeOf(page.createElement("div")), {
  options: { get(this: PageElement) { return this.querySelectorAll("option"); } },
  toggleAttribute: { value(this: PageElement, name: string, on: boolean) { if (on) this.setAttribute(name, ""); else this.removeAttribute(name); } },
  showModal: { value(this: PageElement) { (this as { open?: boolean }).open = true; } },
  close: { value(this: PageElement) { (this as { open?: boolean }).open = false; } },
  scrollIntoView: { value() {} },
});
Object.assign(fakeWindow, { history: { state: null, pushState() {}, replaceState() {}, back() {} } });

const { createElement } = await import("react");
const { createRoot } = await import("react-dom/client");
const { RoomProvider } = await import("../../state/view.ts");
const { RoomScope, RoomScopeProvider } = await import("../../state/scope.ts");
const { PcStatsEditor } = await import("./PcStatsEditor.tsx");

const weapon = (id: string, name: string): PcRoll => ({ ...newRoll("weapon", id), name, dice: [{ formula: "1d4", mod: true, type: "piercing" }] });
const DAGGER = weapon("dagger", "Dagger");
// Expert in everything, so the block weighs more than its rolls alone.
const skills: PcStats["skills"] = Object.fromEntries(SKILL_KEYS.map((key) => [key, "expert"]));
const bree = (...rolls: PcRoll[]) => character("bree", { name: "Bree", ownerIds: [P1.memberId], stats: { ...(structuredClone(EMPTY_PC_STATS) as PcStats), skills, rolls } });

let leave = async () => {};
afterEach(() => leave());

/** Bree's editor open on a new weapon, which the player names Longsword. */
async function typedLongsword() {
  const at = place();
  const root = createRoot(at.root as never);
  const sent: { op: Extract<ClientOp, { t: "character.update" }>; onAnswer: OnAnswer }[] = [];
  const told: string[] = [];
  let closed = 0;
  const seen = (...rolls: PcRoll[]) => ({ view: room({ characters: { bree: bree(...rolls) } }) });
  const store = createStore(() => ({ ...seen(), roomId: "r1", connection: "open", you: P1, sceneId: "s1", pending: [], settled: new Map(), refusals: new Map(), local: { selectedIds: [], multi: false } }));
  root.render(
    createElement(RoomProvider, {
      store: store as never,
      actions: { dispatch: (op: never, opts: { onAnswer: OnAnswer }) => sent.push({ op, onAnswer: opts.onAnswer }), newId: () => "longsword" } as never,
      ui: { notify: (text: string) => void told.push(text) } as never,
      assets: { url: () => "" } as never,
      children: createElement(RoomScopeProvider, { scope: new RoomScope(), children: createElement(PcStatsEditor, { characterId: "bree", start: "weapon", onClose: () => void closed++ }) }),
    }),
  );
  await settled();
  const unmount = async () => {
    root.unmount();
    await settled();
  };
  leave = async () => {
    await unmount();
    at.remove();
    leave = async () => {};
  };
  const all = (tag: string) => page.body.querySelectorAll(tag);
  const field = async (label: string, text: string) => {
    const id = all("label").find((el) => el.textContent === label)?.getAttribute("for");
    all("input").find((el) => el.getAttribute("id") === id)!.focus();
    await type(text);
  };
  await field("Name", "Longsword");
  await field("Formula", "1d8");
  return {
    sent,
    told,
    unmount,
    closed: () => closed,
    words: () => page.body.textContent,
    names: (i: number) => sent[i]?.op.patch.stats?.rolls?.map((r) => r.name),
    async save() {
      all("button").find((el) => el.textContent === "Save")!.focus();
      await press("Enter");
    },
    /** What the room holds now, as this page is told it. */
    async now(...rolls: PcRoll[]) {
      store.setState(seen(...rolls));
      await settled();
    },
    async answer(i: number, ...answer: Parameters<OnAnswer>) {
      sent[i]!.onAnswer(...answer);
      await settled();
    },
  };
}
const refused = (message: string) => ["refused", { code: "invalid", message, text: message }] as const;

describe("a Save while someone else adds rolls to the same character", () => {
  test("a Dagger the DM added since the editor opened stays beside the player's Longsword", async () => {
    const e = await typedLongsword();
    await e.now(DAGGER);
    await e.save();
    assert.deepEqual(e.names(0), ["Dagger", "Longsword"]);
    assert.deepEqual(e.sent[0]!.op.expect, { "stats.rolls": expectHash(bree(DAGGER), "stats.rolls") });
  });

  test("one that lands as the Save is on its way: the Save goes again over it, with nothing told, and closes once taken", async () => {
    const e = await typedLongsword();
    await e.save();
    assert.deepEqual(e.names(0), ["Longsword"]);
    await e.now(DAGGER);
    await e.answer(0, ...refused(CHARACTER_CHANGED));
    assert.deepEqual([e.sent.length, e.names(1), e.closed()], [2, ["Dagger", "Longsword"], 0]);
    assert.doesNotMatch(e.words(), /changed since you looked/);
    await e.answer(1, "taken");
    assert.deepEqual([e.closed(), e.told], [1, []]);
  });

  test("the same with the editor closed meanwhile, and a refusal it cannot mend is told", async () => {
    const e = await typedLongsword();
    await e.save();
    await e.unmount();
    await e.now(DAGGER);
    await e.answer(0, ...refused(CHARACTER_CHANGED));
    assert.deepEqual([e.names(1), e.told], [["Dagger", "Longsword"], []]);
    await e.answer(1, ...refused(CHARACTER_CHANGED));
    assert.equal(e.sent.length, 2, "with no change to go over it is not sent round and round");
    assert.deepEqual(e.told, ["Bree's stat block was not saved. This character changed since you looked. Check it again."]);
  });

  test("a refusal for anything else is told and never sent again by itself, whatever changed meanwhile", async () => {
    const e = await typedLongsword();
    await e.save();
    await e.now(DAGGER);
    await e.answer(0, ...refused(BLOCK_SAVES_TOO_FAST));
    assert.equal(e.sent.length, 1);
    assert.ok(e.words().includes(BLOCK_SAVES_TOO_FAST));
  });

  test("more rolls than a block holds: Save says how many to take away, sends nothing and keeps the draft", async () => {
    const e = await typedLongsword();
    await e.now(...Array.from({ length: MAX_PC_ROLLS }, (_, i) => weapon(`w${i}`, `Weapon ${i}`)));
    await e.save();
    assert.equal(e.sent.length, 0);
    assert.match(e.words(), /With yours it would hold 41, and it holds at most 40\. Remove 1 here, then save again\./);
    assert.match(e.words(), /Longsword/);
    await e.now(DAGGER);
    await e.save();
    assert.deepEqual(e.names(0), ["Dagger", "Longsword"], "and the next Save goes");
  });

  test("a block too big for both people's rolls: the editor says so, and one already closed is told without what to remove", async () => {
    const riders = [1, 2, 3, 4].map((i) => ({ formula: "2d6+1", type: "slashing" as const, optional: true as const, name: `Extra damage when flanking ${i}` }));
    // Under 40 rolls, and less than one Longsword short of the bound.
    const fits: PcRoll[] = [];
    for (const dice of [riders, weapon("s", "S").dice]) {
      for (;;) {
        const next = { ...weapon(`w${fits.length}`, "S"), dice };
        if (serializedBytes(bree(...fits, next).stats) > LIMITS.pcStatsBytes) break;
        fits.push(next);
      }
    }
    assert.ok(fits.length < MAX_PC_ROLLS - 1);
    const e = await typedLongsword();
    await e.save();
    await e.now(...fits);
    await e.answer(0, ...refused(CHARACTER_CHANGED));
    assert.equal(e.sent.length, 1, "nothing the room would refuse is sent");
    assert.match(e.words(), /With yours it would take 12\.\d KiB, and it holds at most 12 KiB\. Remove a few rolls here, then save again\./);
    await e.now();
    await e.save();
    await e.unmount();
    await e.now(...fits);
    await e.answer(1, ...refused(CHARACTER_CHANGED));
    assert.equal(e.sent.length, 2);
    assert.match(e.told.join(), /^Bree's stat block was not saved\. Bree's stat block changed while you edited it\. With yours it would take 12\.\d KiB, and it holds at most 12 KiB\.$/);
  });
});
