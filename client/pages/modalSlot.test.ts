import "../components/testing/register.ts";
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";

const { createElement } = await import("react");
const { renderToStaticMarkup } = await import("react-dom/server");
const { RoomScope, RoomScopeProvider } = await import("../state/scope.ts");
const { briefNoticesPx, passingNoticesPx } = await import("../components/briefNotices.ts");
const { ModalSlots } = await import("./modalSlot.tsx");

const style = Object.getOwnPropertyDescriptor(globalThis, "getComputedStyle");
afterEach(() => (style ? Object.defineProperty(globalThis, "getComputedStyle", style) : Reflect.deleteProperty(globalThis, "getComputedStyle")));

test("notices that wait unseen over the keyboard take nothing of a sheet, and shown ones their height and gap", () => {
  Object.defineProperty(globalThis, "getComputedStyle", { configurable: true, value: () => ({ rowGap: "8px" }) });
  const sheet = (waits: boolean) => {
    const notices = { hasAttribute: (name: string) => waits && name === "data-rvtt-notices-wait", querySelector: () => ({ offsetHeight: 44 }) };
    return { closest: () => ({ querySelector: () => notices }) } as unknown as Element;
  };
  const shown = passingNoticesPx(sheet(false));
  assert.ok(shown > 0 && shown % 52 === 0, `${shown}`);
  assert.equal(passingNoticesPx(sheet(true)), 0);
});

test("a part that waits out the connection counts its notice too, and no notice that stays until it is dealt with", () => {
  Object.defineProperty(globalThis, "getComputedStyle", { configurable: true, value: () => ({ rowGap: "8px" }) });
  const sheet = (shown: string) => {
    const notices = { hasAttribute: () => false, querySelector: (place: string) => ({ offsetHeight: place.includes(`"${shown}"`) ? 44 : 0 }) };
    return { closest: () => ({ querySelector: () => notices }) } as unknown as Element;
  };
  assert.deepEqual(["connection", "toasts", "quiet", "frame", "preview"].map((name) => [briefNoticesPx(sheet(name)), passingNoticesPx(sheet(name))]), [[52, 0], [52, 52], [0, 0], [0, 0], [0, 0]]);
});

test("an upright sheet gives its notices both caps and only the lasting places, and a full one no cap and every place", () => {
  const draw = (beside?: { cap: number; rows: number }) => renderToStaticMarkup(createElement(RoomScopeProvider, { scope: new RoomScope(), children: createElement(ModalSlots, { ...(beside ? { beside } : null), keyboard: false }) }));
  const caps = (html: string) => Object.fromEntries([...html.matchAll(/(--rvtt-notices-[a-z-]+):(\d+)px/g)].map((m) => [m[1], Number(m[2])]));
  const upright = draw({ cap: 100, rows: 130 });
  assert.deepEqual(caps(upright), { "--rvtt-notices-cap": 100, "--rvtt-notices-rows": 130, "--rvtt-notices-cap-opened": 100 });
  assert.doesNotMatch(upright, /data-rvtt-modal-slot="status"/);
  const full = draw();
  assert.deepEqual(caps(full), {});
  assert.match(full, /data-rvtt-modal-slot="status"/);
});
