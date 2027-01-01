import { PageEvent, place, pointer, settled, type as typeText, type PageElement, type PageInput } from "../../components/testing/dom.ts";
import assert from "node:assert/strict";
import { afterEach, describe, test } from "node:test";
import { createStore } from "zustand/vanilla";
import type { RoomState } from "#shared/model.ts";
import type { ClientOp } from "#shared/protocol.ts";
import { character, member, reveal, room, token } from "#shared/testutil.ts";
import type { OnAnswer } from "../../state/types.ts";

const { createElement } = await import("react");
const { createRoot } = await import("react-dom/client");
const { default: CharactersPanel, partyRestText } = await import("./CharactersPanel.tsx");
const { CompanionForm } = await import("./CompanionsSection.tsx");
const { RoomProvider } = await import("../../state/view.ts");
const { RoomScope, RoomScopeProvider } = await import("../../state/scope.ts");

// The test page has no layout, so nothing scrolls.
Object.assign(globalThis, { getComputedStyle: () => ({ overflowY: "visible" }) });

let leave = () => {};
afterEach(() => leave());

async function drawn(characters: ReturnType<typeof character>[] = [], shows: { form?: ReturnType<typeof character>; player?: (view: RoomState) => void } = {}) {
  const at = place();
  const root = createRoot(at.root as never);
  const sent: { op: ClientOp; answer?: OnAnswer }[] = [];
  const said: string[] = [];
  const tokens: RoomState["tokens"] = shows.form ? { t1: token("t1", { kind: "pc", actor: { ref: shows.form.id }, x: 3, y: 3 }) } : {};
  const view = room({ tokens, members: { dm1: member("dm1", "dm"), ana: member("ana") }, characters: Object.fromEntries(characters.map((c) => [c.id, c])) });
  shows.player?.(view);
  const store = createStore(() => ({ view, confirmed: view, floorView: view, roomId: "r1", sceneId: "s1", you: shows.player ? { role: "player", memberId: "ana" } : { role: "dm", memberId: "dm1" }, connection: "open", pending: [], local: { selectedIds: [], multi: false } }));
  const actions = { showFloor: () => {}, newId: () => `id${sent.length}`, dispatch: (op: ClientOp, opts?: { onAnswer?: OnAnswer }) => sent.push({ op, answer: opts?.onAnswer }) };
  const ui = { notify: (text: string) => said.push(text), holdReload() {}, select() {} };
  root.render(createElement(RoomProvider, { store: store as never, actions: actions as never, ui: ui as never, assets: { url: () => "" } as never, children: createElement(RoomScopeProvider, { scope: new RoomScope(), children: shows.form ? createElement(CompanionForm, { formId: "f", since: 0, opened: 0, character: shows.form, shown: true, close() {}, onDone() {} }) : createElement(CharactersPanel, { shown: true, close() {} } as never) }) }));
  await settled();
  leave = () => {
    root.unmount();
    at.remove();
    leave = () => {};
  };
  const button = (name: string): PageElement => {
    const all = at.root.querySelectorAll("button");
    const found = all.find((b) => (b.getAttribute("aria-label") ?? b.textContent).startsWith(name));
    assert.ok(found, `${name} among ${all.map((b) => b.getAttribute("aria-label") ?? b.textContent).join(", ")}`);
    return found;
  };
  let now = 10_000;
  return {
    sent,
    said,
    words: () => at.root.textContent,
    tap: (name: string) => pointer(button(name), { at: (now += 1_000) }),
    /** A finger's tap in Safari on an iPhone: the field that has the focus keeps it. */
    touch: async (name: string) => {
      button(name).dispatchEvent(new PageEvent("click", { detail: 1, button: 0, pointerType: "touch", timeStamp: (now += 1_000) }));
      await settled();
    },
    field: (name: string) => at.root.querySelectorAll("input").find((i) => i.getAttribute("aria-label") === name) as PageInput,
    settled,
  };
}

/** A room where Ana makes and places her own characters, on a map with party vision that shows `shown`, or nothing. */
const ana = (shown?: { x: number; y: number; w: number; h: number }) => (view: RoomState) => {
  view.meta.settings = { ...view.meta.settings, playersCreateCharacters: true };
  view.scenes.s1 = { ...view.scenes.s1!, fogEnabled: true, vision: { on: true, light: "dark" } };
  if (shown) reveal(view, "s1", shown);
};

describe("a player's own character offers a place only where a press would place it", () => {
  const BLACK = "You can't see any of this map yet.";

  test("its page has the button while the map shows room for it, and else says why", async () => {
    const thorn = (size: "medium" | "large") => character("thorn", { name: "Thorn", ownerIds: ["ana"], size });
    const column = { x: 0, y: 3, w: 1, h: 3 };
    for (const [who, shown, says] of [["medium", column, "Place my token"], ["large", column, "No room here for Thorn."], ["medium", undefined, `${BLACK} The DM puts Thorn on it.`]] as const) {
      const r = await drawn([thorn(who)], { player: ana(shown) });
      await settled();
      assert.ok(r.words().includes(says), `${who}: ${r.words().slice(0, 400)}`);
      assert.equal(r.words().includes("Place my token"), says === "Place my token");
      leave();
    }
  });

  test("the form that makes it has Create and place off with the reason, and Create makes it all the same", async () => {
    const r = await drawn([], { player: ana() });
    await r.tap("New character");
    r.field("Name").focus();
    await typeText("Bree");
    assert.ok(r.words().includes(`${BLACK} The DM puts this character on it.`));
    await r.tap("Create and place");
    assert.equal(r.sent.length, 0);
    await r.tap("Create");
    assert.deepEqual(r.sent.map((s) => s.op.t), ["character.create"]);
  });

  test("with ground that shows, Create and place makes it and puts it there", async () => {
    const r = await drawn([], { player: ana({ x: 2, y: 3, w: 1, h: 1 }) });
    await r.tap("New character");
    r.field("Name").focus();
    await typeText("Bree");
    await r.tap("Create and place");
    const placed = r.sent.flatMap((s) => (s.op.t === "token.create" ? [s.op.token] : []));
    assert.deepEqual(r.sent.map((s) => s.op.t), ["character.create", "token.create"]);
    assert.deepEqual(placed.map((t) => [t.x, t.y, t.name]), [[2, 3, "Bree"]]);
  });
});

describe("New character", () => {
  const ASKS = "Give the character a name.";

  test("takes its error back as the name is typed", async () => {
    const r = await drawn();
    await r.tap("New character");
    await r.tap("Create");
    assert.ok(r.words().includes(ASKS) && r.field("Name").getAttribute("aria-invalid") === "true");
    r.field("Name").focus();
    await typeText("B");
    assert.ok(!r.words().includes(ASKS) && r.field("Name").getAttribute("aria-invalid") !== "true");
  });

  test("is made with the number that still stands in its field", async () => {
    const r = await drawn();
    await r.tap("New character");
    r.field("Name").focus();
    await typeText("Bree");
    r.field("Max HP").focus();
    r.field("Max HP").setSelectionRange(0, 9);
    await typeText("24");
    await r.touch("Create");
    const op = r.sent[0]!.op as Extract<ClientOp, { t: "character.create" }>;
    assert.equal(op.character.actor.hp.max, 24);
  });
});

test("a companion is added with the HP that still stands in its field", async () => {
  const bree = character("bree", { name: "Bree", ownerIds: ["ana"] });
  const r = await drawn([bree], { form: bree });
  r.field("Name").focus();
  await typeText("Wolf");
  r.field("HP").focus();
  await typeText("11");
  await r.touch("Add and place");
  const op = r.sent[0]!.op as Extract<ClientOp, { t: "token.create" }>;
  assert.equal("inline" in op.token.actor && op.token.actor.inline.hp.max, 11);
});

describe("the party's Long Rest", () => {
  const party = [character("bree", { name: "Bree", ownerIds: ["ana"] }), character("thorn", { name: "Thorn", party: true })];

  test("is said over the page once the server has answered for everyone", async () => {
    const r = await drawn(party);
    await r.tap("Long Rest for the party");
    await new Promise((done) => setTimeout(done, 600));
    await r.tap("Finish the Long Rest");
    assert.deepEqual(r.sent.map((s) => s.op.t), ["actor.rest", "actor.rest"]);
    r.sent[0]!.answer!("taken");
    assert.deepEqual(r.said, []);
    r.sent[1]!.answer!("taken");
    assert.deepEqual(r.said, ["2 characters finished a Long Rest."]);
  });

  test("names the one who rested, and the clock it moved, and nothing that was refused", () => {
    const rest = (characterId: string): ClientOp => ({ t: "actor.rest", target: { characterId }, kind: "long" });
    const clock = { t: "clock.advance", by: 28_800, why: "longRest", claim: "c" } as ClientOp;
    assert.equal(partyRestText([{ op: clock, answer: "taken" }, { op: rest("bree"), answer: "taken" }, { op: rest("thorn"), answer: "refused" }], party), "Bree finished a Long Rest. The clock moved on 8 hours.");
    assert.equal(partyRestText([{ op: clock, answer: "refused" }, { op: rest("bree"), answer: "taken" }, { op: rest("thorn"), answer: "taken" }], party), "2 characters finished a Long Rest.");
    assert.equal(partyRestText([{ op: rest("bree"), answer: "refused" }], party), null);
    assert.match(partyRestText([{ op: rest("bree"), answer: "taken" }, { op: rest("thorn"), answer: "unknown" }], party)!, /may not have finished/);
  });
});
