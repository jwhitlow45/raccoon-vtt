import assert from "node:assert/strict";
import { test } from "node:test";
import type { Locator } from "playwright-core";
import { uuidv7 } from "#shared/ids.ts";
import { actor, asksTwice, at, dm, dmSocket, doubleTapFile, hearClicks, HELD_S, ops, RIG, SETTLED_MS, shots, SMALL, state, TALL, TAPS_APART_S, touch, type Spot } from "./doubleTapRoom.ts";
import { pagePoint, pickOption, pickTool, pressFit, waitFor } from "./harness.ts";

/**
 * One tap on something on the map, low on a phone's screen, whose card then
 * comes up under the finger. The map acts as the finger lifts, and the
 * browser sends the click only after that, to the card. These steps hold
 * every card the map opens to pressing nothing of its own by that click, and
 * to counting a finger that comes down on the card a quarter second later
 * (client/lib/doubleTap.ts).
 *
 * The screen is touched for real, since only a browser's own click after a
 * touch goes to what came up. They run with the other double tap files, on
 * the room of doubleTapRoom.ts.
 */

/** As tall as a phone's map, so a thing near its lower edge lies where the cards stand. */
const HALL = { w: 11, h: 20 };
const [hall, loft, page] = [uuidv7(), uuidv7(), uuidv7()];

/** Upright the cards are sheets at the screen's foot, over what lies low on the map. Sideways one stands by its thing, and may lie over it or not. */
const PHONES = [
  { view: TALL, scale: 1, covers: true },
  { view: SMALL, scale: 1.3, covers: true },
  { view: { width: 915, height: 412 }, scale: 1, covers: false },
];

type PageEl = { closest(selector: string): PageEl | null; contains(other: PageEl | null): boolean; ownerDocument: { elementFromPoint(x: number, y: number): PageEl | null } };

/** A point on the map, and how far off it on the screen the finger lands. */
type On = { x: number; y: number; down?: number };

/** Where the finger lands for it, with the whole map in sight again, since a card slides it up. */
async function spotOf(on: On): Promise<Spot> {
  await pressFit(dm);
  const p = await pagePoint(dm, HALL, on);
  return { x: p.x, y: p.y + (on.down ?? 0) };
}

const pane = (name: string) => dm.getByRole("dialog", { name, exact: true });

/** The builder in one of its modes. */
async function builder(mode: string): Promise<void> {
  await pickTool(dm, "Map builder");
  await pickOption(dm, "Map builder", "Builder mode", mode);
}

/** A pin stands on its tip, and is tapped above it. */
const PIN: On = { x: 8.5, y: 16.5, down: -14 };

/** What opens a card at one tap, with the tool that hears it. */
const CARDS: readonly { what: string; pick(): Promise<void>; on: On; card: string }[] = [
  { what: "a light", pick: () => builder("Lights"), on: { x: 5.5, y: 16.5 }, card: "Edit light" },
  { what: "a label", pick: () => builder("Label"), on: { x: 5.5, y: 19.5 }, card: "Edit label" },
  { what: "stairs", pick: () => builder("Between floors"), on: { x: 5.5, y: 14.5 }, card: "Edit stairs" },
  { what: "a trap", pick: () => pickTool(dm, "Trap"), on: { x: 2.5, y: 16.5 }, card: "Edit trap" },
  { what: "a pin", pick: () => pickTool(dm, "Pin"), on: PIN, card: "Edit pin" },
];

/** Ops this page has sent, of all it says to the server. */
const opsSent = () => dmSocket.sent.filter((frame) => /"t":"op"/.test(frame)).length;

/**
 * Taps the map, sees `card` stand under the finger with nothing pressed, and
 * closes it with a finger that comes down on its Close a quarter second after
 * the tap.
 */
async function opensUnpressed(on: On, card: Locator, what: string, covers = true): Promise<void> {
  // Where its Close stands, from an opening before that lies well back.
  const from = await spotOf(on);
  await dm.waitForTimeout(SETTLED_MS);
  await touch(dm, from, Date.now() / 1000);
  await card.waitFor();
  await dm.waitForTimeout(SETTLED_MS);
  const box = (await card.getByRole("button", { name: /^Close/ }).first().boundingBox())!;
  const at = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  await touch(dm, at, Date.now() / 1000);
  await card.waitFor({ state: "detached" });
  const spot = await opensUnder(on, card, what, covers);
  assert.ok(Math.hypot(at.x - spot.x, at.y - spot.y) > 50, `${what}: its Close stands clear of the finger`);
  await touch(dm, at, lifted + TAPS_APART_S);
  await card.waitFor({ state: "detached" });
  assert.equal((await heard()).filter((name) => name.startsWith("Close")).length, 1, `${what}: its Close counts at once`);
}

/** When the finger of the last tap on the map lifted. */
let lifted = 0;

const heard = () => dm.evaluate<string[]>("window.e2eClicks");

/** Taps the map and sees `card` come up with nothing pressed, under the finger unless `covers` is false. Gives the finger's spot. */
async function opensUnder(on: On, card: Locator, what: string, covers = true): Promise<Spot> {
  const spot = await spotOf(on);
  await dm.waitForTimeout(SETTLED_MS);
  await hearClicks(dm);
  const sent = opsSent();
  const first = Date.now() / 1000;
  await touch(dm, spot, first);
  lifted = first + HELD_S;
  await card.waitFor();
  await dm.waitForTimeout(200);
  await shots.take(dm, `dm-${what.replaceAll(" ", "-")}`);
  const over = await card.evaluate((el, p) => (el as unknown as PageEl).contains((el as unknown as PageEl).ownerDocument.elementFromPoint(p.x, p.y)), spot);
  assert.ok(over || !covers, `${what}: the card must stand under the finger, else this step shows nothing`);
  // "nothing" is no control: the card's plain words, or the map beside it.
  assert.deepEqual((await heard()).filter((name) => name !== "nothing"), [], `${what}: the tap that opened the card pressed something in it`);
  assert.equal(opsSent(), sent, `${what}: and changed something`);
  return spot;
}

doubleTapFile("double tap: a tap on the map presses nothing in the card it opens", () => {
  test("dm-0. a hall as tall as a phone, with a loft over it, and in it a light, a label, stairs, a trap and a pin", async () => {
    await ops.send({ t: "scene.create", scene: { id: hall, name: "Hall", bounds: HALL, fogEnabled: false } });
    await ops.send({ t: "room.setPlayerScene", sceneId: hall });
    await ops.send({ t: "scene.create", scene: { id: loft, name: "Loft", bounds: HALL }, floor: { beside: hall, side: "above" } });
    await ops.send({ t: "build.lights", sceneId: hall, put: [{ id: uuidv7(), x: 5.5, y: 16.5, bright: 20, dim: 20, on: true, walls: true, label: "Torch" }] });
    await ops.send({ t: "build.label", sceneId: hall, labelId: uuidv7(), label: { x: 5.5, y: 19.5, text: "Gate", size: 1 } });
    await ops.send({ t: "floorLink.put", link: { id: uuidv7(), pairId: uuidv7(), sceneId: hall, to: loft, rect: { x: 5, y: 14, w: 1, h: 1 }, kind: "stairs" } });
    await ops.send({ t: "trap.create", trap: { id: uuidv7(), sceneId: hall, name: "Dart Plate", found: false, zone: { cells: [{ x: 2, y: 16, w: 1, h: 1 }] }, rig: RIG } });
    await ops.send({ t: "journal.create", page: { id: page, title: "The well", access: "all", blocks: [{ id: "wellsblock01", text: "Cold and deep. ".repeat(80) }] } });
    await ops.send({ t: "pin.put", pin: { id: uuidv7(), sceneId: hall, x: PIN.x, y: PIN.y, color: "#f7df00", label: "Well", pageId: page, visibility: "all" } });
    await waitFor("the hall", () => (state().scenes[hall] ? true : null));
  });

  for (const { view, scale, covers } of PHONES) {
    const size = `${view.width} x ${view.height} at ${scale * 100}%`;
    for (const [i, { what, pick, on, card }] of CARDS.entries()) {
      test(`dm-1. ${what} at ${size}`, async () => {
        if (i === 0) await at(dm, view, scale);
        await pick();
        await opensUnpressed(on, pane(card), `${what} at ${size}`, covers);
      });
    }
  }

  test("dm-2. a pin's journal page, which Select opens", async () => {
    await at(dm, TALL, 1);
    await pickTool(dm, "Select");
    await opensUnpressed(PIN, dm.locator('dialog[data-rvtt-sheet][aria-label="Journal"]'), "a pin's page");
  });

  test("dm-3. a creature", async () => {
    const low = uuidv7();
    await ops.send({ t: "token.create", token: { id: low, name: "Low", sceneId: hall, kind: "monster", disposition: "hostile", visibility: "all", size: "medium", actor: { inline: { ...actor(7), effects: [] } }, x: 2, y: 19 } });
    await waitFor("the creature", () => (state().tokens[low] ? true : null));
    await opensUnpressed({ x: 2.5, y: 19.5 }, dm.getByRole("dialog", { name: "Low actions" }).filter({ visible: true }), "a creature");
  });

  test("dm-4. a wide door by its end, where the card over its middle has its buttons", async () => {
    const [x, top, bottom] = [1.5, 6, 10];
    await ops.send({ t: "build.walls", sceneId: hall, put: [{ id: "widedoor0001", a: [x, top], b: [x, bottom], f: { kind: "door", state: "closed", secret: false, discovered: false } }] });
    const card = dm.locator("[data-map-pane]").filter({ visible: true });
    await opensUnder({ x, y: (top + bottom) / 2, down: -44 }, card, "a door");
    await dm.waitForTimeout(SETTLED_MS);
    await card.getByRole("button", { name: "Open", exact: true }).tap();
    await waitFor("the door open", () => (JSON.stringify(state().buildChunks).includes('"state":"open"') ? true : null));
  });

  test("dm-5. Delete stands in sight in a light's, a label's and a pin's card, asks at two quick taps, and takes it off the map at the next", async () => {
    const gone: Record<string, () => number> = { "a light": () => Object.keys(state().lights).length, "a label": () => Object.keys(state().labels).length, "a pin": () => Object.keys(state().pins).length };
    for (const { what, pick, on, card } of CARDS) {
      const left = gone[what];
      if (!left) continue;
      await pick();
      const spot = await spotOf(on);
      await dm.waitForTimeout(SETTLED_MS);
      await touch(dm, spot, Date.now() / 1000);
      await pane(card).waitFor();
      await dm.waitForTimeout(SETTLED_MS);
      const remove = pane(card).getByRole("button", { name: /^Delete/ });
      await asksTwice(dm, remove, /^Delete\?/);
      assert.equal(left(), 1, `${what} waits for the answer`);
      await dm.waitForTimeout(SETTLED_MS);
      await remove.tap();
      await pane(card).waitFor({ state: "detached" });
      await waitFor(`${what} gone`, () => (left() === 0 ? true : null));
    }
  });
});
