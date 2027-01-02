import "../../components/testing/register.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import type { ReactElement } from "react";
import { createStore } from "zustand/vanilla";
import type { CastAsk, Fall, LogEntry, RoomState } from "#shared/model.ts";
import { room, scene, token, trap } from "#shared/testutil.ts";
import type { RoomActions, ToastAction } from "../../state/types.ts";

const { hookPage } = await import("../../components/testing/hooks.ts");
const { RoomProvider } = await import("../../state/view.ts");
const { RoomScope, RoomScopeProvider } = await import("../../state/scope.ts");
const { useTrapAlerts } = await import("./useTrapAlerts.ts");
const { FallCard } = await import("./FallCard.tsx");
const { CastCard } = await import("../dice/cast/CastCard.tsx");

/*
 * What a press on an alert or a card of the DM's says that it shows another
 * floor or scene for (state/types.ts FloorAim). The screens that follow the
 * DM come along by that word alone (canvas/ownView.ts), and what the alert
 * tells of can be the DM's secret.
 */

const at = (sceneId: string, id: string) => token(id, { sceneId });

/** The DM on Tower's upper floor, with Crypt beside it. A press's scene and what it was for land in `shown`. */
function page() {
  const view = room({
    scenes: {
      ground: scene("ground", { name: "Tower", floor: { of: "ground", level: 0, name: "Ground floor" } }),
      upper: scene("upper", { name: "Tower", floor: { of: "ground", level: 1, name: "Upper floor" } }),
      crypt: scene("crypt", { name: "Crypt" }),
    },
    tokens: { horse: at("ground", "horse"), thorn: at("ground", "thorn"), mage: at("ground", "mage") },
    traps: { pit: trap("pit", { sceneId: "ground" }) },
  });
  const store = createStore<object>(() => ({ view, confirmed: view, you: { role: "dm", memberId: "dm1" }, sceneId: "upper", roomId: "r", pending: [] }));
  const shown: unknown[][] = [];
  const toasts: (ToastAction | undefined)[] = [];
  const actions = { switchScene: (...asked) => void shown.push(asked) } satisfies Partial<RoomActions>;
  const ui = { notify: (...said: unknown[]) => void toasts.push(said[3] as ToastAction | undefined) };
  const hooks = hookPage(RoomProvider({ store: store as never, actions: actions as never, ui: ui as never, children: null }) as ReactElement, RoomScopeProvider({ scope: new RoomScope(), children: null }) as ReactElement);
  return { hooks, shown, toasts, has: (more: Partial<RoomState>) => store.setState({ view: { ...view, ...more }, confirmed: { ...view, ...more } }) };
}

type Drawn = { children?: unknown; onClick?(): void };
/** Presses the button with these words in what a card drew. A row of buttons takes each in a property of its own (components/kinds ActionRow), so every property is searched. */
function press(node: unknown, words: string): void {
  const all = (n: unknown): Drawn[] => (Array.isArray(n) ? n.flatMap(all) : n && typeof n === "object" && "props" in n ? [n.props as Drawn, ...Object.values(n.props as object).flatMap(all)] : []);
  const button = all(node).find((p) => p.children === words && p.onClick);
  assert.ok(button, words);
  button.onClick!();
}

const line = (id: string, data: LogEntry["data"]): LogEntry => ({ id, at: "", kind: "event", data });
const card: Fall = { id: "20:0", rev: 0, tokenId: "horse", riders: ["thorn"], sceneId: "ground", from: "upper", ft: 10, made: 20 };

test("Show on a trap that went off or that a creature would notice shows the DM its floor and says of nobody else", () => {
  const { hooks, shown, toasts, has } = page();
  hooks.mount(useTrapAlerts);
  has({
    trapLog: [
      line("12:0", { type: "trap", trapId: "pit", sceneId: "ground", name: "Hidden Pit", how: "enter", by: ["thorn"], hits: 1, did: [], hidden: true }),
      line("13:0", { type: "trapNotice", trapId: "pit", sceneId: "crypt", tokenId: "thorn", passive: 16, dc: 15 }),
    ],
  });
  assert.equal(toasts.length, 2);
  for (const toast of toasts) toast!.run();
  assert.deepEqual(shown, [["ground"], ["crypt"]]);
});

test("Mark found and Save and damage each name their own trap and springing, so of two alerts that read alike both stand (client/state/store.ts pushToast)", () => {
  const { hooks, toasts, has } = page();
  hooks.mount(useTrapAlerts);
  const rig = { ...trap("x").rig!, save: { ability: "dex", dc: 12, onPass: "half" }, due: [{ id: "14:0", hits: ["thorn"] }, { id: "15:0", hits: ["thorn"] }] } as never;
  const notice = (id: string, trapId: string) => line(id, { type: "trapNotice", trapId, sceneId: "upper", tokenId: "thorn", passive: 16, dc: 15 });
  const sprung = (id: string) => line(id, { type: "trap", trapId: "one", sceneId: "upper", name: "Hidden Pit", how: "enter", by: ["thorn"], hits: 1, did: [] });
  has({ traps: { one: trap("one", { sceneId: "upper", rig }), two: trap("two", { sceneId: "upper" }) }, trapLog: [notice("12:0", "one"), notice("13:0", "two"), sprung("14:0"), sprung("15:0")] });
  assert.deepEqual(toasts.map((toast) => [toast?.label, toast?.of]), [["Mark found", "one"], ["Mark found", "two"], ["Save and damage", "one 14:0"], ["Save and damage", "one 15:0"]]);
});

test("Show on a fall is for the creatures that fell, on the toast and on the card, one the DM no longer holds among them", () => {
  const { hooks, shown, toasts, has } = page();
  hooks.mount(useTrapAlerts);
  const crowd = ["a", "b", "c", "d"].map((tokenId, i): Fall => ({ ...card, id: `30:${i}`, tokenId, riders: undefined, made: 30 }));
  has({ falls: { [card.id]: card, ...Object.fromEntries(crowd.map((c) => [c.id, c])) } });
  assert.equal(toasts.length, 2);
  for (const toast of toasts) toast!.run();
  assert.deepEqual(shown, [["ground", ["horse", "thorn"]], ["ground", ["a", "b", "c", "d"]]]);
  // Neither is in the room as this device has it, which holds one scene's creatures.
  const away = { ...card, tokenId: "imp", riders: ["rat"], sceneId: "crypt" };
  press(hooks.mount(() => FallCard({ card: away, open: true, onToggle() {}, toggleRef() {}, onDismiss() {} })).now, "Show");
  assert.deepEqual(shown[2], ["crypt", ["imp", "rat"]]);
});

test("Open on a player's ask for saves is for the creature that casts", () => {
  const { hooks, shown } = page();
  const ask = { id: "c1", rev: 0, by: "p1", caster: "mage", sceneId: "ground", spell: "Fireball", targets: ["thorn"], at: "" } as CastAsk;
  press(hooks.mount(() => CastCard({ ask, open: true, onToggle() {}, toggleRef() {} })).now, "Go to Ground floor and open");
  assert.deepEqual(shown, [["ground", ["mage"]]]);
});
