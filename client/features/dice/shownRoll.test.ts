import "../../components/testing/register.ts";
import assert from "node:assert/strict";
import { after, afterEach, before, describe, mock, test } from "node:test";
import { createStore } from "zustand/vanilla";
import type { LogEntry, RoomState } from "#shared/model.ts";
import type { ClientOp } from "#shared/protocol.ts";
import { actor, diceLine, room, token } from "#shared/testutil.ts";
import { FakeClock } from "../../state/testing.ts";
import type { Live } from "../../components/testing/live.ts";
import { applySlot } from "./apply.ts";
import { tagKey } from "./targets.ts";
import { diceChoicesSlot } from "./useDicePanel.ts";
import { receiptsSlot } from "./useReceipt.ts";
import { LAND_MS, type Stage, type StageModule } from "./throw/store.ts";

/*
 * A Dice panel too short to pin its newest roll goes back to its top for
 * each roll it has not shown yet (docs/design/design-v1-roll-clarity.md As
 * built), whatever drew that roll first. The turn card beside it draws a
 * roll's chips with the server's answer, and the panel only as its thrown
 * dice land. The page is a bare tree, so the test gives its sizes.
 */

const { createElement } = await import("react");
const { live, LiveNode } = await import("../../components/testing/live.ts");
const { RoomProvider } = await import("../../state/view.ts");
const { RoomScope, RoomScopeProvider } = await import("../../state/scope.ts");
const { PanelHere } = await import("../panels.ts");
const { ApplyTo } = await import("./ApplyTo.tsx");
const { LastResult } = await import("./Roller.tsx");
const { useReceipt } = await import("./useReceipt.ts");
const { throwsSlot } = await import("./throw/useThrows.ts");

/** What the panel's own measuring reads: a panel of 150 px, a box with 57 px for the result's line and three rows of chips under it, and a line whose words all fit. */
const measures: Record<string, (this: InstanceType<typeof LiveNode>) => unknown> = {
  clientHeight: () => 150,
  offsetHeight() {
    return this.props["data-dice-last"] === undefined ? 140 : 197;
  },
  scrollHeight: () => 140,
  style: () => ({}),
  getBoundingClientRect: () => () => ({ top: 0, bottom: 24, left: 0, right: 10, width: 10, height: 24 }),
  querySelectorAll: () => () => [],
};
before(() => {
  for (const [name, get] of Object.entries(measures)) Object.defineProperty(LiveNode.prototype, name, { configurable: true, get });
  Object.assign(globalThis, { getComputedStyle: () => ({ paddingBottom: "0px" }), document: { addEventListener() {}, removeEventListener() {} } });
});
after(() => {
  for (const name of Object.keys(measures)) delete (LiveNode.prototype as unknown as Record<string, unknown>)[name];
  const page = globalThis as { getComputedStyle?: unknown; document?: unknown };
  delete page.getComputedStyle;
  delete page.document;
});

const mounted: Live[] = [];
afterEach(() => {
  mounted.splice(0).forEach((m) => m.unmount());
  mock.restoreAll();
});

/** The roll's chips as the turn card shows them: with the answer, never waiting for the dice. */
function Card(props: { tag: string }) {
  const receipt = useReceipt(props.tag);
  return receipt?.state === "committed" ? createElement(ApplyTo, { lines: receipt.lines }) : null;
}

/** The DM's Dice panel, scrolled as the test sets it, with a goblin's turn card beside it or not. */
function table(opts: { card: boolean; crew?: number }) {
  const tokens = Object.fromEntries([token("goblin", { x: 0, y: 0 }), ...Array.from({ length: opts.crew ?? 6 }, (_, i) => token(`hero${i}`, { name: `Hero ${i}`, x: i + 1, y: 0, disposition: "ally", actor: { inline: actor({ ac: 15 }) } }))].map((t) => [t.id, t]));
  const view = room({ tokens }) as unknown as RoomState;
  const log: LogEntry[] = [];
  const clock = new FakeClock();
  mock.method(performance, "now", () => clock.now());
  const sent: ClientOp[] = [];
  const scope = new RoomScope();
  const tracker = scope.get(receiptsSlot);
  tracker.env = { lookup: async () => ({ parts: [] }), log: () => log };
  const { store: throws } = scope.get(throwsSlot);
  const stage: Stage = { warm: () => ({ then: (ok: () => void) => ok() }) as unknown as Promise<void>, play() {}, stop() {}, dispose() {} };
  const module: StageModule = { createStage: () => stage };
  throws.bind({ clock, idle: (cb) => (cb(), () => undefined), tracker, loader: { loaded: () => module, state: () => "ready", subscribe: () => () => undefined }, hidden: () => false });
  throws.setInputs({ on: true });
  const host = throws.mount({ kinds: () => ["d6"] });
  host.attach({ parent: null, measure: () => ({ width: 356, height: 200, zoom: 1, from: null }) });
  const store = createStore(() => ({ view: { ...view, log }, roomId: "r1", connection: "open", you: { memberId: "dm1", role: "dm" }, sceneId: "s1", pending: [], local: { selectedIds: [], multi: false } }));
  let tag = "none";
  const page = live(null);
  const show = (opts2: { open?: boolean; shown?: boolean } = {}) =>
    page.show(
      createElement(RoomProvider, {
        store: store as never,
        actions: { dispatch: (op: ClientOp) => sent.push(op), newId: () => "g" } as never,
        ui: { tap() {}, closeSheets() {}, setMultiSelect() {} } as never,
        assets: { url: () => "" } as never,
        children: createElement(RoomScopeProvider, {
          scope,
          children: [
            opts2.open === false ? null : createElement("section", { key: "dice", "data-pane-body": "" }, createElement(PanelHere, { id: "dice", shown: opts2.shown ?? true }, createElement(LastResult, { onOpen() {} }))),
            opts.card ? createElement("aside", { key: "card" }, createElement(Card, { tag })) : null,
          ],
        }),
      }),
    );
  mounted.push(page);
  const pane = () => page.page.body.children.find((n) => n.type === "section") as unknown as { scrollTop: number };
  const buttons = (type: "section" | "aside") => page.page.body.children.find((n) => n.type === type)!.all().filter((n) => n.type === "button" && /^Hero/.test(n.shown) && n.closest("[inert]") === null);
  const chips = (type: "section" | "aside") => buttons(type).length;
  /** Taps the first chip of the panel or the card `after` ms from now. */
  const tap = (type: "section" | "aside", after: number) => {
    clock.advance(after);
    page.click(buttons(type)[0]!, clock.now());
  };
  const draw = (tokensNow: RoomState["tokens"] = view.tokens) => page.settled(() => store.setState({ view: { ...view, tokens: tokensNow, log: [...log] } as never }));
  const damage = { formula: "1d6+2", faces: [5], total: 7, label: "Scimitar damage, Slashing", type: "slashing" as const, tokenId: "goblin" };
  const attack = { formula: "1d20+4", faces: [9], total: 13, label: "Scimitar", tokenId: "goblin" };
  /** A roll from the panel's own button, its damage or an attack, thrown, answered at once and still in the air. */
  const roll = (next: string, what: "damage" | "attack" = "damage") => {
    const made = what === "damage" ? damage : attack;
    tag = next;
    page.settled(() => {
      tracker.sending(tag, 0);
      throws.register(tag, host.origin());
      scope.get(diceChoicesSlot).setState({ last: { tag, rolls: [{ formula: made.formula, label: made.label }], to: "dm", ...(what === "attack" ? { attack: true } : {}) } as never });
    });
    show();
    log.push(diceLine(`${log.length + 1}:0`, tag, [made], { by: "dm1", batch: tag }));
    page.settled(() => tracker.answer(tag, 0, "taken"));
    draw();
  };
  const land = () => page.settled(() => clock.advance(LAND_MS));
  /** An attack's words in the panel, and whether their box let go of the top. */
  const words = () => page.page.body.children.find((n) => n.type === "section")!.all().filter((n) => n.props["data-attack-line"] !== undefined).map((n) => [n.shown, n.props["data-loose"] !== undefined]);
  return { view, sent, show, pane, chips, words, tap, draw, roll, land, held: () => throws.held(tag), order: () => scope.get(applySlot).getState().rolls[tagKey("dm1", tag)]?.order };
}

describe("a very short Dice panel and the roll it shows", () => {
  for (const card of [true, false]) {
    test(`a new roll brings it back to its top as the dice land, ${card ? "though the turn card drew the chips a second before" : "with no turn card about"}`, () => {
      const t = table({ card });
      t.show();
      for (const tag of ["a", "b"]) {
        t.pane().scrollTop = 500;
        t.roll(tag);
        assert.ok(t.held(), "the case under test: the dice are in the air");
        assert.equal(t.order() !== undefined, card, "the case under test: the card alone keeps the order now");
        assert.deepEqual([t.pane().scrollTop, t.chips("section")], [500, 0], "nothing moves while the dice fly");
        t.land();
        assert.deepEqual([t.pane().scrollTop, t.chips("section")], [0, 4], `roll ${tag} landed out of view`);
      }
    });
  }

  test("a roll it has shown moves it no more: not as creatures come and go, nor hidden and shown, nor closed and opened again", () => {
    const t = table({ card: true });
    t.show();
    t.roll("a");
    t.land();
    t.pane().scrollTop = 500;
    const { hero0: _gone, ...rest } = t.view.tokens;
    t.draw(rest);
    t.draw();
    assert.equal(t.pane().scrollTop, 500, "a creature left and came back");
    t.show({ shown: false });
    t.show();
    assert.equal(t.pane().scrollTop, 500, "hidden behind another panel and back");
    t.show({ open: false });
    t.show();
    assert.equal(t.pane().scrollTop, undefined, "a panel opened anew is at its top, and nothing sets it");
  });

  test("an attack compared with as many creatures as fill it lets go of its top too, and a new one brings it back there once", () => {
    const t = table({ card: true });
    t.show();
    for (const tag of ["a", "b"]) {
      t.pane().scrollTop = 500;
      t.roll(tag, "attack");
      t.land();
      assert.match(String(t.words()[0]?.[0]), /^Against Hero 0.*Hero 3/);
      assert.deepEqual([t.pane().scrollTop, t.words()[0]?.[1]], [0, true], `attack ${tag} covers the panel`);
    }
    t.pane().scrollTop = 500;
    t.draw({ ...t.view.tokens, late: token("late", { name: "Hero 9", x: 1, y: 0, disposition: "ally", actor: { inline: actor({ ac: 12 }) } }) } as never);
    assert.equal(t.pane().scrollTop, 500, "other targets for the same attack");
    t.roll("c");
    t.land();
    assert.equal(t.pane().scrollTop, 0, "and its damage");
  });

  test("the second tap of a double tap, on a chip the landed dice brought under the finger, sends nothing, while the turn card's chip, there for a second, is live", () => {
    const t = table({ card: true });
    t.show();
    t.roll("a");
    t.land();
    t.tap("section", 150);
    assert.equal(t.sent.length, 0, "the panel's chip sent damage");
    t.tap("aside", 10);
    assert.deepEqual(t.sent.map((op) => op.t), ["actor.hp"], "the card's chip waited for the panel's");
  });

  test("a roll shown with no creature to offer counts as shown, so one that comes later moves nothing", () => {
    const t = table({ card: false, crew: 0 });
    t.show();
    t.roll("a");
    t.land();
    assert.equal(t.chips("section"), 0, "the case under test: nobody to apply it to");
    t.pane().scrollTop = 500;
    t.draw({ ...t.view.tokens, late: token("late", { name: "Hero 9", x: 1, y: 0, disposition: "ally" }) } as never);
    assert.deepEqual([t.pane().scrollTop, t.chips("section")], [500, 1]);
  });
});
