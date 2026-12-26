import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { CHAT_PANEL } from "../features/panels.ts";
import { createRoomStore } from "../state/store.ts";
import { INITIAL_LOCAL, twoShow, type LocalUi } from "../state/types.ts";
import { chatName, leaveChat, type BeforeChat } from "./chatButton.ts";

/** A DM's side panel in the room's own store, tall enough for two panels unless told otherwise, with Room's part: what stood there before Chat, and the button's press. */
function sidePanel(tall = true) {
  const room = createRoomStore({ roomId: "R", you: { memberId: "dm1", role: "dm" } });
  const local = (): LocalUi => room.store.getState().local;
  const shown = (): string[] => (local().sidePanelHidden ? [] : [local().tab, ...(twoShow(local()) ? [local().below!] : [])]);
  room.ui.fitSplit(tall);
  let before: BeforeChat | null = null;
  const press = (offered: (id: string) => boolean = () => true) => {
    if (shown().includes(CHAT_PANEL)) return leaveChat(room.ui, local, CHAT_PANEL, before, offered, INITIAL_LOCAL.tab);
    before = { tab: local().tab, below: twoShow(local()) ? local().below : null, hidden: local().sidePanelHidden };
    room.ui.openPanel(CHAT_PANEL, { pane: "top" });
  };
  return { ui: room.ui, shown, press, end: () => room.dispose() };
}

describe("Chat's button from 900 px up", () => {
  test("a second press brings back the panel that was there", () => {
    const side = sidePanel();
    side.ui.openPanel("journal");
    side.press();
    assert.deepEqual(side.shown(), [CHAT_PANEL]);
    side.press();
    assert.deepEqual(side.shown(), ["journal"]);
    side.end();
  });

  test("a hidden side panel shows for Chat and hides again after it", () => {
    const side = sidePanel();
    side.ui.openPanel("dice");
    side.ui.hideSidePanel(true);
    side.press();
    assert.deepEqual(side.shown(), [CHAT_PANEL]);
    side.press();
    assert.deepEqual(side.shown(), []);
    side.ui.hideSidePanel(false);
    assert.deepEqual(side.shown(), ["dice"], "with its own panel in it, not Chat");
    side.end();
  });

  test("of two panels Chat takes the top one's place, and both come back", () => {
    const side = sidePanel();
    side.ui.splitPanels(true, { top: "tracker", below: "journal" });
    side.press();
    assert.deepEqual(side.shown(), [CHAT_PANEL, "journal"]);
    side.press();
    assert.deepEqual(side.shown(), ["tracker", "journal"]);
    side.ui.hideSidePanel(true);
    side.press();
    side.press();
    assert.deepEqual(side.shown(), [], "hidden with them");
    side.ui.hideSidePanel(false);
    assert.deepEqual(side.shown(), ["tracker", "journal"]);
    side.end();
  });

  test("with Chat moved under the other panel it goes from there, and a panel opened over it meanwhile stays", () => {
    const side = sidePanel();
    side.ui.splitPanels(true, { top: "tracker", below: "journal" });
    side.press();
    side.ui.swapPanels();
    assert.deepEqual(side.shown(), ["journal", CHAT_PANEL]);
    side.press();
    assert.deepEqual(side.shown(), ["journal"], "what stood under is on top already, so Chat's place closes");
    side.press();
    side.ui.splitPanels(true, { top: "dice", below: CHAT_PANEL });
    side.press();
    assert.deepEqual(side.shown(), ["dice"]);
    side.end();
  });

  test("a hidden pair comes back whole and hidden, though one of the two was opened under Chat meanwhile", () => {
    const side = sidePanel();
    side.ui.splitPanels(true, { top: "tracker", below: "journal" });
    side.ui.hideSidePanel(true);
    side.press();
    side.ui.splitPanels(true, { top: CHAT_PANEL, below: "tracker" });
    side.press();
    assert.deepEqual(side.shown(), []);
    side.ui.hideSidePanel(false);
    assert.deepEqual(side.shown(), ["tracker", "journal"]);
    side.end();
  });

  test("a page that opened on Chat goes to the side panel's first tab, and so does one whose earlier panel has gone", () => {
    const side = sidePanel();
    side.ui.openPanel(CHAT_PANEL, { pane: "top" });
    side.press();
    assert.deepEqual(side.shown(), [INITIAL_LOCAL.tab]);
    side.ui.openPanel("sound");
    side.press();
    side.press((id) => id !== "sound");
    assert.deepEqual(side.shown(), [INITIAL_LOCAL.tab]);
    side.end();
  });
});

test("the button's name says its count, and none when there is nothing new", () => {
  assert.equal(chatName("Chat", 3), "Chat, 3 unread");
  assert.equal(chatName("Chat", 0), "Chat");
});
