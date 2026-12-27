import { page, PageInput, place, pointer, settled, type } from "../../components/testing/dom.ts";
import assert from "node:assert/strict";
import { afterEach, describe, test } from "node:test";
import { createStore } from "zustand/vanilla";
import { playerLink } from "#shared/playerLink.ts";
import { member, room } from "#shared/testutil.ts";
import { PRESS_AGAIN_MS } from "../../lib/pressAgain.ts";

const { createElement } = await import("react");
const { createRoot } = await import("react-dom/client");
const { api } = await import("../../lib/api.ts");
const { MEMBERS_SECTIONS, membersFoldsSlot } = await import("../../lib/folds.ts");
const { RoomProvider } = await import("../../state/view.ts");
const { RoomScope, RoomScopeProvider } = await import("../../state/scope.ts");
const { openAt, routeSlot } = await import("../search/route.ts");
const { DM_MEMBERS_ENTRIES } = await import("./search.ts");
const { default: MembersPanel } = await import("../../panels/MembersPanel.tsx");

// The test page has no layout, so nothing scrolls, and the link's address never changes.
Object.assign(globalThis, {
  getComputedStyle: () => ({ overflowY: "visible", width: "0px", getPropertyValue: () => "" }),
  addEventListener() {},
  removeEventListener() {},
  HTMLInputElement: PageInput,
  HTMLTextAreaElement: class {},
  HTMLSelectElement: class {},
});

const real = { ...api };
let leave = () => {};
afterEach(() => {
  leave();
  leave = () => {};
  Object.assign(api, real);
});

/** Members as the DM opens it on a device that has never been there, with two DM devices and a table display signed in. */
async function open(answers: Partial<typeof api> = {}) {
  const seen = { lastSeenAt: new Date().toISOString(), online: true };
  Object.assign(api, {
    getConfig: async () => ({}),
    getRoom: async () => ({ name: "The Den" }),
    getJoinMode: async () => ({ joinMode: "password" }),
    listDmDevices: async () => ({
      devices: [
        { sessionId: "s1", memberId: "dm1", device: "Laptop", current: true, ...seen },
        { sessionId: "s2", memberId: "dm1", device: "Phone", current: false, ...seen },
        { sessionId: "s3", memberId: "dm1", device: "TV", current: false, display: true, ...seen },
      ],
      invites: [],
    }),
    ...answers,
  });
  const view = room({ members: { dm1: member("dm1", "dm") } });
  const store = createStore<object>(() => ({ view, floorView: view, you: { memberId: "dm1", role: "dm" }, roomId: "r1", online: ["dm1"], accessVersion: 0, connection: "open", pending: [], local: { selectedIds: [], multi: false } }));
  const scope = new RoomScope();
  for (const section of MEMBERS_SECTIONS) scope.get(membersFoldsSlot).tap(section, false, false);
  scope.get(routeSlot).room = { offers: () => true, ask() {} };
  const at = place();
  const root = createRoot(at.root as never);
  root.render(
    createElement(RoomProvider, {
      store: store as never,
      actions: { dispatch: () => 1, newId: () => "x" } as never,
      ui: { notify() {}, holdReload() {} } as never,
      assets: {} as never,
      children: createElement(RoomScopeProvider, { scope, children: createElement(MembersPanel as never, { close() {} }) }),
    }),
  );
  await settled();
  leave = () => {
    root.unmount();
    at.remove();
  };
  const buttons = () => at.root.querySelectorAll("button");
  const line = (name: string) => buttons().find((b) => b.getAttribute("aria-expanded") !== null && b.textContent.startsWith(name))!;
  return {
    scope,
    line,
    says: (name: string) => line(name).textContent.slice(name.length),
    tap: (name: string) => pointer(line(name)),
    /** Presses the last button that starts with `words`, long enough after what was pressed before it. */
    press: (words: string) => pointer(buttons().findLast((b) => b.textContent.startsWith(words) && b.getAttribute("aria-expanded") === null)!, { at: performance.now() + PRESS_AGAIN_MS + 100 }),
    ask: (words: string) => pointer(buttons().find((b) => b.textContent.startsWith(words) && b.textContent.endsWith("…"))!),
    async fill(anchor: string, text: string) {
      at.root.querySelectorAll("input").find((i) => i.closest(`[data-search="${anchor}"]`))!.focus();
      await type(text);
    },
  };
}

const NAMES = ["Player link", "Player password", "DM devices", "DM link", "Delete this room"];

describe("Members' access tools fold under who is here", () => {
  test("each starts as a shut line, and DM devices says how many", async () => {
    const m = await open();
    assert.deepEqual(NAMES.map((n) => [m.line(n).getAttribute("aria-expanded"), m.says(n)]), [["false", ""], ["false", ""], ["false", "2 devices · 1 display"], ["false", ""], ["false", ""]]);
    assert.match(page.body.textContent, /Joining/);
  });

  test("Player link says that its link loads, that there is none to show or why it did not come, and nothing of one on screen", async () => {
    let answer = (_link: string | null) => {};
    const m = await open({ getPlayerLink: () => new Promise((yes) => (answer = (playerLink) => yes({ playerLink } as never))) } as never);
    await m.tap("Player link");
    await m.press("Show the player link");
    await m.tap("Player link");
    assert.equal(m.says("Player link"), "Loading the link");
    answer(playerLink("r1", "three words here"));
    await settled();
    assert.equal(m.says("Player link"), "");
    leave();
    const none = await open({ getPlayerLink: async () => ({ playerLink: null }) } as never);
    await none.tap("Player link");
    await none.press("Show the player link");
    await none.tap("Player link");
    assert.equal(none.says("Player link"), "No link until the password changes");
    leave();
    const refused = await open({ getPlayerLink: () => Promise.reject(new Error("no")) } as never);
    await refused.tap("Player link");
    await refused.press("Show the player link");
    await refused.tap("Player link");
    assert.equal(refused.says("Player link"), "Something went wrong. Try again.");
  });

  test("a password typed over the suggestion says on the shut line that it is not in use, and a new suggestion takes that back", async () => {
    const m = await open();
    await m.tap("Player password");
    await m.fill("menu.members.password.new", "x");
    assert.equal(m.says("Player password"), "", "open, the field shows it");
    await m.tap("Player password");
    assert.equal(m.says("Player password"), "Typed password not in use");
    await m.tap("Player password");
    await m.press("New");
    await m.tap("Player password");
    assert.equal(m.says("Player password"), "");
  });

  test("a password just changed says where its new link is, and one the server refused says why", async () => {
    const m = await open({ changePassword: async () => {} } as never);
    await m.tap("Player password");
    await m.ask("Change the password");
    await m.press("Change the password");
    await m.tap("Player password");
    assert.equal(m.says("Player password"), "Changed. The new player link is here.");
    leave();
    const refused = await open({ changePassword: () => Promise.reject(new Error("no")) } as never);
    await refused.tap("Player password");
    await refused.ask("Change the password");
    await refused.press("Change the password");
    await refused.tap("Player password");
    assert.equal(refused.says("Player password"), "Something went wrong. Try again.");
  });

  test("DM devices says that its list did not come, and that an invite waits", async () => {
    const broken = await open({ listDmDevices: () => Promise.reject(new Error("no")) } as never);
    assert.equal(broken.says("DM devices"), "Something went wrong. Try again.");
    leave();
    const m = await open({ mintInvite: async () => ({ link: "/i/abc", expiresAt: new Date(Date.now() + 600_000).toISOString() }) } as never);
    await m.tap("DM devices");
    await m.press("Add a DM device");
    await m.tap("DM devices");
    assert.equal(m.says("DM devices"), "Invite waiting");
  });

  test("a new DM link, shown only once, is never out of sight without a word, and one refused says so under DM link alone", async () => {
    const m = await open({ replaceDmLink: async () => ({ dmLink: "/dm/new" }) } as never);
    await m.tap("DM link");
    await m.ask("Replace the DM link");
    await m.press("Replace the DM link");
    await m.tap("DM link");
    assert.equal(m.says("DM link"), "New link not saved yet");
    await m.tap("DM link");
    await m.press("I saved it");
    await m.tap("DM link");
    assert.equal(m.says("DM link"), "");
    leave();
    const refused = await open({ replaceDmLink: () => Promise.reject(new Error("no")) } as never);
    await refused.tap("DM link");
    await refused.ask("Replace the DM link");
    await refused.press("Replace the DM link");
    await refused.tap("DM link");
    assert.deepEqual([refused.says("DM link"), refused.says("DM devices")], ["Something went wrong. Try again.", "2 devices · 1 display"]);
  });

  test("a room name typed under Delete this room says so once that is shut", async () => {
    const m = await open();
    await m.tap("Delete this room");
    await m.fill("menu.members.delete.name", "The");
    await m.tap("Delete this room");
    assert.equal(m.says("Delete this room"), "Room name typed, not deleted");
  });

  test("the search opens the line of what it leads to, and no other", async () => {
    const m = await open();
    const shut = () => NAMES.map((n) => m.line(n).getAttribute("aria-expanded") === "false");
    for (const entry of DM_MEMBERS_ENTRIES) {
      assert.ok(entry.act.t === "open");
      const { route } = entry.act;
      m.scope.get(membersFoldsSlot).endReveals();
      openAt(m.scope, { openPanel() {} }, { ...route, press: undefined });
      await settled();
      const joining = route.anchor!.startsWith("menu.members.joining");
      const on = document.querySelector(`[data-search="${route.anchor}"]`);
      if (joining) assert.deepEqual(shut(), [true, true, true, true, true], route.anchor);
      else {
        assert.equal(shut().filter((s) => !s).length, 1, route.anchor);
        assert.ok(on && !on.closest("[hidden]"), `${route.anchor} is in sight`);
      }
    }
  });
});
