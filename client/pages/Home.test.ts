import "../components/testing/register.ts";
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { CSSProperties, ReactElement, ReactNode } from "react";
import { ApiError, type LocalServerConfig } from "../lib/api.ts";
import { forgetRoom, readKnownRooms, type KnownRoom, type RoomStanding } from "../lib/knownRooms.ts";

const { Children, createElement, isValidElement } = await import("react");
const { renderToStaticMarkup } = await import("react-dom/server");
const { DmLinkReveal, ForgetRoomDialog, HomeCards, HomeHeader, KnownRoomRow, SizeDialog, createErrorMessage, joinTarget, knownRoomFacts, lostLinkText } = await import("./Home.tsx");
const { Dialog } = await import("../components/Dialog.tsx");
const { ActionRow, ChooseOne } = await import("../components/kinds/index.ts");
const { chosenUiScale, fitUiScaleTo, setUiScale } = await import("../features/device/settings.ts");

type Element = ReactElement<{ children?: ReactNode; style?: CSSProperties; onClick?(): void }>;
function elements(node: ReactNode): Element[] {
  return Children.toArray(node).flatMap((child) => {
    if (!isValidElement(child)) return [];
    const el = child as Element;
    return [el, ...elements(el.props.children)];
  });
}

const room: KnownRoom = { roomId: "K7QH2MXA", name: "Tuesday", role: "dm", memberName: "Dana", openedAt: 1 };
const other: KnownRoom = { ...room, roomId: "ABCD2345", name: "One-shot", openedAt: 2 };

describe("forgetting a saved room from Home", () => {
  for (const standing of [null, { kind: "in", role: "dm", memberName: "Dana", roomName: "Tuesday night" }, { kind: "out", roomName: null }, { kind: "unknown" }] satisfies (RoomStanding | null)[]) {
    test(`asks before changing storage when the room is ${standing?.kind ?? "being checked"}`, () => {
      let value = JSON.stringify([room, other]);
      let writes = 0;
      const storage = { getItem: () => value, setItem: (_key: string, next: string) => { value = next; writes++; } };
      // The row starts with its question closed, so a tap on the row or the page alone can never forget.
      const closed = renderToStaticMarkup(createElement(KnownRoomRow, { room, standing, onForget: () => forgetRoom(room.roomId, storage) }));
      assert.doesNotMatch(closed, /only leaves this device/);
      const opener = /<button[^>]*aria-label="Forget Tuesday[^>]*>.*?<\/button>/.exec(closed)![0];
      assert.match(opener, /data-kind="act"/, "not the red of what deletes, which reads as if the room would go");
      assert.ok(opener.includes("Forget…") && !opener.includes("<svg"), "the word, with no bin");
      assert.equal(writes, 0);

      let closes = 0;
      const { name } = knownRoomFacts(room, standing);
      const question = ForgetRoomDialog({ name, onClose: () => closes++, onForget: () => forgetRoom(room.roomId, storage) }) as ReactElement<Parameters<typeof Dialog>[0]>;
      assert.equal(question.type, Dialog);
      assert.equal(question.props.question, true);
      assert.equal(question.props.title, `Forget ${name}?`);
      assert.match(renderToStaticMarkup(createElement("div", null, question.props.children)), /It only leaves this device&#x27;s list\. The room itself stays\./);
      const foot = (question.props.footer as ReactElement<Parameters<typeof ActionRow>[0]>).props as { leave: ReactElement<{ onClick(): void }>; main: ReactElement<{ children: string; onClick(): void }>; deed?: unknown };
      assert.ok(foot.deed === undefined, "nothing red, since the room and the sign-in stay");
      assert.equal(foot.main.props.children, "Forget room");
      assert.equal(writes, 0, "opening the question changes nothing");
      foot.leave.props.onClick();
      question.props.onClose();
      assert.equal(closes, 2, "Cancel and dismissing close the question");
      assert.equal(writes, 0, "neither forgets the room");
      foot.main.props.onClick();
      assert.equal(closes, 3, "Forget room closes the question");
      assert.equal(writes, 1);
      assert.deepEqual(readKnownRooms(storage), [other], "only the confirmed room leaves this device's list");
    });
  }
});

describe("a saved room's row", () => {
  test("says the room's standing on this device", () => {
    assert.deepEqual(knownRoomFacts(room, null), { name: "Tuesday", who: "DM, as Dana", status: "Checking…" });
    assert.deepEqual(knownRoomFacts(room, { kind: "in", role: "player", memberName: "Pat", roomName: "Tuesday night" }), { name: "Tuesday night", who: "as Pat", status: null }, "a live standing wins over what was saved");
    assert.match(knownRoomFacts(room, { kind: "out", roomName: "Renamed" }).status ?? "", /Use your DM link/);
    assert.equal(knownRoomFacts(room, { kind: "out", roomName: "Renamed" }).name, "Renamed");
    assert.match(knownRoomFacts({ ...room, role: "player" }, { kind: "out", roomName: null }).status ?? "", /Join again with the password/);
    assert.equal(knownRoomFacts(room, { kind: "unknown" }).status, "Could not check just now.");
    assert.equal(knownRoomFacts({ ...room, name: "  " }, null).name, "Room K7QH-2MXA", "an unnamed room reads by its ID");
  });
});

test("dialog bodies reserve classic scrollbar space only when requested", () => {
  const before = Object.getOwnPropertyDescriptor(globalThis, "document");
  const elementBefore = Object.getOwnPropertyDescriptor(globalThis, "HTMLElement");
  Object.defineProperty(globalThis, "document", { configurable: true, value: { body: { nodeType: 1 } } });
  Object.defineProperty(globalThis, "HTMLElement", { configurable: true, value: class {} });
  try {
    for (const bodyStyle of [undefined, { scrollbarGutter: "stable" }]) {
      for (const children of ["Short list", Array.from({ length: 100 }, (_, i) => createElement("p", { key: i }, `Creature ${i}`))]) {
        let bodies = 0;
        function Probe() {
          const portal = Dialog({ title: "A dialog", onClose() {}, children, bodyStyle });
          const body = elements(portal.children).find((el) => el.props.style?.overflowY === "auto");
          assert.ok(body, "the shared scrolling body draws");
          assert.equal(body.props.style?.scrollbarGutter, bodyStyle?.scrollbarGutter);
          bodies++;
          return null;
        }
        renderToStaticMarkup(createElement(Probe));
        assert.equal(bodies, 1);
      }
    }
  } finally {
    if (before) Object.defineProperty(globalThis, "document", before);
    else Reflect.deleteProperty(globalThis, "document");
    if (elementBefore) Object.defineProperty(globalThis, "HTMLElement", elementBefore);
    else Reflect.deleteProperty(globalThis, "HTMLElement");
  }
});

describe("the words for a refused room creation", () => {
  test("a 429 reads the same for the address's request limit across routes and the daily room counts, and names no address", () => {
    const words = createErrorMessage(new ApiError(429, "x", "rate_limited", null));
    assert.equal(words, "Too many requests. Try again later.");
    assert.doesNotMatch(words, /from here/);
  });
});

describe("the interface size on pages outside a room", () => {
  test("the header's button says the size shown, and Admin's header has none", () => {
    try {
      assert.match(renderToStaticMarkup(createElement(HomeHeader)), /<button[^>]*>.*Interface size 100%.*<\/button>/);
      setUiScale(1.5);
      assert.match(renderToStaticMarkup(createElement(HomeHeader, { title: "Tuesday" })), />Interface size 150%</);
      assert.doesNotMatch(renderToStaticMarkup(createElement(HomeHeader, { title: "Server admin", size: false })), /Interface size|<button/);
    } finally {
      setUiScale(1);
    }
  });

  test("beside buttons the name asks for 160 px and they keep to the right, and alone it takes the row", () => {
    const withButton = renderToStaticMarkup(createElement(HomeHeader));
    assert.match(withButton, /<div style="flex:1 1 160px;min-width:0"><h1/);
    assert.match(withButton, /<div style="display:flex;flex:0 1 auto;margin-left:auto;/);
    const own = renderToStaticMarkup(createElement(HomeHeader, { size: false, actions: createElement("button", { type: "button" }, "Refresh") }));
    assert.match(own, /flex:1 1 160px.*>Refresh</, "Admin's own buttons stay");
    assert.match(renderToStaticMarkup(createElement(HomeHeader, { size: false })), /<div style="flex:1 1 0;min-width:0"><h1/);
  });

  test("the dialog offers This device's six sizes with the chosen one checked, though the screen shows a smaller one, and a pick is the device's size at once", () => {
    try {
      fitUiScaleTo({ width: 390, height: 844 });
      setUiScale(2);
      assert.match(renderToStaticMarkup(createElement(HomeHeader)), />Interface size 150%</);
      let dialog: Element | null = null;
      let closes = 0;
      const Probe = () => {
        dialog = SizeDialog({ onClose: () => closes++ }) as Element;
        return null;
      };
      renderToStaticMarkup(createElement(Probe));
      const shown = dialog as Element | null;
      assert.ok(shown);
      assert.equal(shown.type, Dialog);
      const parts = elements(shown.props.children);
      const sizes = parts.find((el) => el.type === ChooseOne)!.props as unknown as Parameters<typeof ChooseOne<number>>[0];
      assert.equal(sizes.label, "Interface size");
      assert.equal(sizes.value, 2);
      assert.deepEqual(sizes.choices.map((o) => o.label), ["85%", "100%", "115%", "130%", "150%", "200%"]);
      assert.match(renderToStaticMarkup(createElement("div", null, shown.props.children)), /<div role="status"><\/div>/, "the status stands empty as the dialog opens, or its words go unheard");
      sizes.onChange(1.15);
      assert.equal(chosenUiScale(), 1.15);
      const footer = (shown.props as { footer?: ReactElement<{ leave: Element }> }).footer;
      assert.equal(footer?.type, ActionRow);
      assert.equal(footer.props.leave.props.children, "Done");
      footer.props.leave.props.onClick!();
      assert.equal(closes, 1);
    } finally {
      fitUiScaleTo(null);
      setUiScale(1);
    }
  });
});

describe("Home's cards", () => {
  /** The cards' titles from the top, with a room this device knows. */
  function titles(local: LocalServerConfig | null): string[] {
    const before = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
    Object.defineProperty(globalThis, "localStorage", { configurable: true, value: { getItem: (key: string) => (key === "rvtt.rooms" ? JSON.stringify([room]) : null), setItem() {} } });
    try {
      const markup = renderToStaticMarkup(createElement(HomeCards, { local, onCreated() {} }));
      return [...markup.matchAll(/<h2[^>]*>([^<]*)<\/h2>/g)].map((m) => m[1]!);
    } finally {
      if (before) Object.defineProperty(globalThis, "localStorage", before);
      else Reflect.deleteProperty(globalThis, "localStorage");
    }
  }

  test("your rooms, then the players' way in, the TV's, and the DM's, on a hosted server and on the desktop app's computer", () => {
    const all = ["Your rooms", "Join a room", "Table display (TV)", "Create a room", "DM sign-in", "Import a room"];
    assert.deepEqual(titles(null), all);
    assert.deepEqual(titles({ shareOrigin: null, createHere: true, hostPage: null }), all);
  });

  test("a device the desktop app makes no rooms on reads where they are made, in the same place", () => {
    assert.deepEqual(titles({ shareOrigin: null, createHere: false, hostPage: null }), ["Your rooms", "Join a room", "Table display (TV)", "New rooms", "DM sign-in"]);
  });

  test("the iPhone tip stands in the DM sign-in card, under its form", () => {
    const markup = renderToStaticMarkup(createElement(HomeCards, { local: null, onCreated() {} }));
    const card = markup.slice(markup.indexOf(">DM sign-in<"), markup.indexOf(">Import a room<"));
    assert.match(card, /For a DM on a new device: paste the DM link you saved, or an invite from another DM device\. Players use the player link\..*<\/form><p[^>]*>Tip: on iPhone, a Home Screen app keeps its own sign-in\./);
  });
});

// Links with text around them, and links that were cut off, are in pastedLinks.test.ts.
describe("what Join a room takes", () => {
  const KEY = "k".repeat(43);

  test("a whole DM link or invite signs in as DM, keeping its secret", () => {
    for (const kind of ["dm", "invite"] as const) {
      assert.deepEqual(joinTarget(` https://vtt.example.com/r/K7QH-2MXA#${kind}=${KEY} `), { claim: { kind, roomId: "K7QH2MXA", secret: KEY } });
    }
  });

  test("a room ID in any case, a join link and a player link join, the link's password along and its case kept", () => {
    assert.deepEqual(joinTarget("k7qh 2mxa"), { join: { roomId: "K7QH2MXA", fragment: null } });
    assert.deepEqual(joinTarget("https://vtt.example.com/r/K7QH-2MXA"), { join: { roomId: "K7QH2MXA", fragment: null } });
    const link = joinTarget("https://vtt.example.com/r/K7QH-2MXA#pw=Barge-ski-lantern");
    assert.ok("join" in link);
    assert.equal(link.join.roomId, "K7QH2MXA");
    assert.equal(link.join.fragment?.password, "Barge-ski-lantern");
  });

  test("an invite without its link, and anything else, is an error", () => {
    for (const input of [KEY, `invite=${KEY}`, "", "tuesday", "https://vtt.example.com/", "https://vtt.example.com/r/%zz", "https://vtt.example.com/r/%#pw=sample"]) {
      assert.deepEqual(joinTarget(input), { error: "Paste the player link, or type a room ID like K7QH-2MXA." }, input);
    }
  });
});

describe("the DM link step", () => {
  test("says how a lost link is replaced, by what this server's owner has", () => {
    const start = "Lost it later? A device still signed in as DM can add another DM device, or make a new DM link, in Menu, then Members. If no DM device is left, ";
    assert.equal(lostLinkText(null), `${start}whoever runs this server can make a new link.`);
    assert.equal(lostLinkText({ shareOrigin: null, createHere: true, hostPage: null }), `${start}Rooms on this computer has New DM link.`);
  });

  test("says this browser stays signed in, and the way back in the DM link's own card, under the link and before its folded QR code and the player link", () => {
    const markup = renderToStaticMarkup(createElement(DmLinkReveal, { roomId: "K7QH2MXA", dmLink: `/r/K7QH-2MXA#dm=${"k".repeat(43)}`, password: "barge-ski-lantern" }));
    assert.match(markup, />This device is signed in as the DM and stays signed in on this browser\. The DM link signs in any other device as DM, so never share it with players\. It shows only this once: keep it somewhere safe, like a password manager\.</);
    const places = ["Copy DM link", "Lost it later?", "QR code for another DM device", ">Player link<"].map((words) => markup.indexOf(words));
    assert.ok(places[0]! > 0 && places.every((place, i) => i === 0 || places[i - 1]! < place), `they stand out of order: ${places}`);
    assert.equal(markup.slice(places[0]!, places[2]!).includes("</section>"), false, "the line stands in the DM link's card");
    assert.doesNotMatch(markup, /QR code of the DM link/, "folded, no player scans it by mistake");
  });
});
