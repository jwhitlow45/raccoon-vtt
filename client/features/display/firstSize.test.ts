import "../../components/testing/register.ts";
import { fakeWindow, PageEvent, place, settled } from "../../components/testing/dom.ts";
import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";

/*
 * The text size of a display nobody has picked one on: its window's. Each
 * test loads the display's storage rules anew, as a page does, since a pick
 * is remembered for as long as the page is open.
 */

const stored = new Map<string, string>();
let refuses = false;
Object.assign(globalThis, {
  localStorage: {
    getItem: (k: string) => stored.get(k) ?? null,
    setItem: (k: string, v: string) => {
      if (refuses) throw new DOMException("no room", "QuotaExceededError");
      stored.set(k, String(v));
    },
    removeItem: (k: string) => void stored.delete(k),
  },
});

const { createElement } = await import("react");
const { createRoot } = await import("react-dom/client");
const { uiScale } = await import("../device/settings.ts");

let visits = 0;
let leave: (() => Promise<void>) | null = null;
/** Opens the display in a window this tall, in place of the one before. */
async function visit(height: number): Promise<typeof import("./remember.ts")> {
  await leave?.();
  const rules = (await import(`./remember.ts?visit=${visits++}`)) as typeof import("./remember.ts");
  Object.assign(fakeWindow, { innerHeight: height });
  const at = place();
  const root = createRoot(at.root as never);
  function Display() {
    rules.useDisplayTextSize();
    return null;
  }
  root.render(createElement(Display));
  await settled();
  leave = async () => {
    leave = null;
    root.unmount();
    await settled();
    at.remove();
  };
  return rules;
}
async function resize(height: number): Promise<void> {
  Object.assign(fakeWindow, { innerHeight: height });
  for (const { fn } of [...(fakeWindow.listeners.get("resize") ?? [])]) fn(new PageEvent("resize"));
  await settled();
}

beforeEach(() => {
  stored.clear();
  refuses = false;
});
afterEach(() => leave?.());

test("a new TV's text size is the largest its window has the height for: 150% on 1080 lines, a browser's bars or not, and never under 100%", async () => {
  const { newDisplayUiScale } = await import("./remember.ts");
  for (const [height, scale] of [[1080, 1.5], [980, 1.5], [969, 1.5], [720, 1], [735, 1], [736, 1.15], [831, 1.15], [832, 1.3], [959, 1.3], [960, 1.5], [1279, 1.5], [1280, 2], [2160, 2], [844, 1.3], [390, 1], [0, 1]] as const) {
    assert.equal(newDisplayUiScale(height), scale, `${height} px`);
  }
});

test("until somebody picks a size it follows the window, as one made full screen on the TV, and nothing is stored", async () => {
  await visit(800);
  assert.equal(uiScale(), 1.15);
  await resize(1080);
  assert.equal(uiScale(), 1.5);
  assert.equal(stored.size, 0);
  await leave!();
  assert.equal(uiScale(), 1, "the device's own size is back");
  await resize(1280);
  assert.equal(uiScale(), 1, "a display that has closed hears no window");
});

test("a picked size holds, whatever the window does, and on the next visit", async () => {
  (await visit(1080)).chooseDisplayUiScale(1.15);
  await resize(1280);
  assert.equal(uiScale(), 1.15);
  await visit(1080);
  assert.equal(uiScale(), 1.15);
});

test("a pick the browser will not store holds until the page closes", async () => {
  refuses = true;
  (await visit(1080)).chooseDisplayUiScale(2);
  await resize(800);
  assert.deepEqual([uiScale(), stored.size], [2, 0]);
  await visit(1080);
  assert.equal(uiScale(), 1.5);
});

test("what is stored and is none of the six sizes counts as no pick", async () => {
  for (const raw of ["1.6", "", "large"]) {
    stored.set("rvtt.displayUiScale", raw);
    await visit(1080);
    assert.equal(uiScale(), 1.5, raw);
  }
});
