import "../components/testing/register.ts";
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { LOOKS } from "../components/kinds/look.ts";
import { CHAT_PANEL } from "../features/panels.ts";
import { theme } from "../lib/theme.ts";
import { createRoomStore } from "../state/store.ts";
import { INITIAL_LOCAL, twoShow, type LocalUi } from "../state/panels.ts";
import { chatName, keepSide, leaveChat, openChat, type ChatMemory, type ChatSide } from "./chatButton.ts";

/**
 * A DM's side panel in the room's own store, tall enough for two panels
 * unless told otherwise, with Room's part: what is done is drawn, with the
 * side panel's measure before the page keeps what stood there, as in the
 * order of React's layout effects, and once more where the measure
 * changed something.
 */
function sidePanel(tall = true) {
  const room = createRoomStore({ roomId: "R", you: { memberId: "dm1", role: "dm" } });
  const local = (): LocalUi => room.store.getState().local;
  const memory: ChatMemory = { before: null, left: null };
  /** Every pair this device was asked to store, as Room's own subscription writes them. */
  const stored: (string | null)[][] = [];
  room.store.subscribe((s, was) => {
    if ((s.local.tab !== was.local.tab || s.local.below !== was.local.below) && (s.local.below !== null || was.local.below !== null)) stored.push([s.local.tab, s.local.below]);
  });
  const shownIn = (l: LocalUi): string[] => (l.sidePanelHidden ? [] : [l.tab, ...(twoShow(l) ? [l.below!] : [])]);
  const draw = () => {
    for (let drawn: LocalUi | null = null; drawn !== local(); ) {
      drawn = local();
      room.ui.fitSplit(drawn.sidePanelHidden ? null : tall);
      keepSide(memory, drawn, shownIn(drawn).includes(CHAT_PANEL));
    }
  };
  const act = (what: () => void) => {
    what();
    draw();
  };
  draw();
  const press = (offered: (id: string) => boolean = () => true) => {
    const side: ChatSide = { ui: room.ui, local, chat: CHAT_PANEL, offered, first: INITIAL_LOCAL.tab };
    act(() => (shownIn(local()).includes(CHAT_PANEL) ? leaveChat(side, memory) : openChat(side, memory)));
  };
  const ui = {
    openPanel: (id: string, how?: { pane: "top" | "below" }) => act(() => room.ui.openPanel(id, how)),
    splitPanels: (on: boolean, pair?: { top: string; below: string }) => act(() => room.ui.splitPanels(on, pair)),
    swapPanels: () => act(() => room.ui.swapPanels()),
    hideSidePanel: (hidden: boolean) => act(() => room.ui.hideSidePanel(hidden)),
  };
  return { ui, local, stored, shown: () => shownIn(local()), press, end: () => room.dispose() };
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

  /** How a side panel may stand: its two panels, and which of them came last, which a turn below 900 px opens as a sheet. */
  const STANDS: readonly { what: string; top: string; below: string | null; last: "top" | "below" | null }[] = [
    { what: "one panel, none opened yet", top: "journal", below: null, last: null },
    { what: "one panel", top: "journal", below: null, last: "top" },
    { what: "two panels", top: "tracker", below: "journal", last: "below" },
    { what: "two panels, the top one opened last", top: "tracker", below: "journal", last: "top" },
    { what: "Chat alone", top: CHAT_PANEL, below: null, last: "top" },
    { what: "Chat above", top: CHAT_PANEL, below: "journal", last: "top" },
    { what: "Chat above the default tab", top: CHAT_PANEL, below: INITIAL_LOCAL.tab, last: "top" },
    { what: "Chat below", top: "tracker", below: CHAT_PANEL, last: "below" },
    { what: "Chat below the default tab", top: INITIAL_LOCAL.tab, below: CHAT_PANEL, last: "below" },
  ];
  for (const tall of [true, false]) {
    for (const hidden of [false, true]) {
      for (const opened of ["straight away", "after another panel", "after two others", "after a hidden side panel"] as const) {
        test(`two presses leave everything as it was: ${tall ? "room for two" : "room for one"}, ${hidden ? "hidden" : "shown"}, ${opened}`, () => {
          for (const { what, top, below, last } of STANDS) {
            const side = sidePanel(tall);
            // What the page remembers of the time before.
            if (opened === "after another panel") side.ui.openPanel("sound");
            if (opened === "after two others") side.ui.splitPanels(true, { top: "sound", below: "dice" });
            if (opened === "after a hidden side panel") {
              side.ui.openPanel("sound");
              side.ui.hideSidePanel(true);
            }
            if (below === null) {
              side.ui.splitPanels(false);
              if (last) side.ui.openPanel(top);
              else if (side.local().tab !== top) side.ui.splitPanels(true, { top, below: "dice" });
              side.ui.splitPanels(false);
            } else {
              side.ui.splitPanels(true, { top, below });
              if (tall && last) side.ui.openPanel(last === "top" ? top : below, { pane: last });
            }
            side.ui.hideSidePanel(hidden);
            const start = side.local();
            const chatShown = side.shown().includes(CHAT_PANEL);
            assert.deepEqual([start.tab, start.below, start.sidePanelHidden], [top, below, hidden], `${what}: the state it starts in`);
            for (const presses of ["first", "second"]) {
              side.stored.length = 0;
              side.press();
              assert.equal(side.shown().includes(CHAT_PANEL), !chatShown, `${what}: a press ${chatShown ? "takes Chat away" : "opens Chat"}`);
              side.press();
              const end = side.local();
              assert.deepEqual([end.tab, end.below, end.sidePanelHidden, end.pendingOpen], [top, below, hidden, null], `${what}: after the ${presses} two presses`);
              if (!chatShown) assert.equal(end.panel, start.panel, `${what}: the sheet that a turn opens`);
              if (side.stored.length > 0) assert.deepEqual(side.stored.at(-1), [top, below], `${what}: the pair this device stores`);
            }
            side.end();
          }
        });
      }
    }
  }

  test("a press on Chat puts it back beside its panel only right after the one that took it away", () => {
    const side = sidePanel();
    side.ui.splitPanels(true, { top: "tracker", below: CHAT_PANEL });
    side.press();
    assert.deepEqual(side.shown(), ["tracker"]);
    side.ui.openPanel("dice");
    side.ui.openPanel("tracker");
    side.press();
    assert.deepEqual(side.shown(), [CHAT_PANEL]);
    side.end();
  });

  test("Chat shows where it stood below and the side panel has grown too short for two", () => {
    const room = createRoomStore({ roomId: "R", you: { memberId: "dm1", role: "dm" } });
    const local = () => room.store.getState().local;
    const memory: ChatMemory = { before: null, left: null };
    const side: ChatSide = { ui: room.ui, local, chat: CHAT_PANEL, offered: () => true, first: INITIAL_LOCAL.tab };
    room.ui.fitSplit(true);
    room.ui.splitPanels(true, { top: "tracker", below: CHAT_PANEL });
    leaveChat(side, memory);
    room.ui.fitSplit(false);
    openChat(side, memory);
    assert.equal(local().tab, CHAT_PANEL);
    room.dispose();
  });
});

test("the button's name says its count, and none when there is nothing new", () => {
  assert.equal(chatName("Chat", 3), "Chat, 3 unread");
  assert.equal(chatName("Chat", 0), "Chat");
});

describe("Chat's button in the top bar", () => {
  test("looks open while Chat shows, raised with an edge in the words' color as the Panels button is, and never yellow, since open is not on", async () => {
    const { createElement } = await import("react");
    const { renderToStaticMarkup } = await import("react-dom/server");
    const { ChatButton } = await import("./RoomChrome.tsx");
    const button = (open: boolean, unread: number) => /<button[^>]*>/.exec(renderToStaticMarkup(createElement(ChatButton, { open, unread, onPress: () => {} })))![0];
    const { backgroundColor, borderColor } = LOOKS.open.chosen;
    for (const unread of [0, 3]) {
      const open = button(true, unread);
      assert.ok(open.includes(`background-color:${backgroundColor}`), open);
      assert.ok(open.includes(`border-color:${borderColor}`), open);
      assert.ok(!open.includes(theme.color.accentTint), open);
      assert.match(open, /aria-pressed="true"/);
      const closed = button(false, unread);
      assert.ok(!closed.includes(`background-color:${backgroundColor}`), closed);
      assert.match(closed, /aria-pressed="false"/);
    }
  });
});
