import "../components/testing/register.ts";
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import fc from "fast-check";
import type { CSSProperties, ReactElement, ReactNode } from "react";
import { runSettings } from "#shared/propertyTestutil.ts";
import { ApiError, type LocalServerConfig } from "../lib/api.ts";
import { forgetRoom, readKnownRooms, type KnownRoom, type RoomStanding } from "../lib/knownRooms.ts";

const { Children, createElement, isValidElement } = await import("react");
const { renderToStaticMarkup } = await import("react-dom/server");
const { DmLinkReveal, ForgetRoomDialog, HomeCards, HomeHeader, KnownRoomRow, SizeDialog, createErrorMessage, joinTarget, knownRoomFacts, lostLinkText } = await import("./Home.tsx");
const { Button } = await import("../components/Button.tsx");
const { Dialog } = await import("../components/Dialog.tsx");
const { Segmented } = await import("../components/Segmented.tsx");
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
      assert.doesNotMatch(closed, /Forget this room/);
      assert.match(closed, />Forget</);
      assert.equal(writes, 0);

      let closes = 0;
      const question = ForgetRoomDialog({ name: knownRoomFacts(room, standing).name, onClose: () => closes++, onForget: () => forgetRoom(room.roomId, storage) }) as ReactElement<Parameters<typeof Dialog>[0]>;
      assert.equal(question.type, Dialog, "the question is the app's confirmation dialog");
      assert.equal(question.props.title, "Forget this room?");
      const words = renderToStaticMarkup(createElement("div", null, question.props.children));
      assert.match(words, /Tuesday/);
      assert.match(words, /only removes.*this device(?:'|&#x27;)s list/);
      assert.match(words, /room itself stays/);
      assert.equal(writes, 0, "opening the question changes nothing");
      const buttons = elements(question.props.footer);
      buttons.find((el) => el.props.children === "Cancel")!.props.onClick!();
      question.props.onClose();
      assert.equal(closes, 2, "Cancel and dismissing both close the question");
      assert.equal(writes, 0, "neither forgets the room");
      buttons.find((el) => el.props.children === "Forget room")!.props.onClick!();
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
      const sizes = parts.find((el) => el.type === Segmented)!.props as unknown as Parameters<typeof Segmented<number>>[0];
      assert.equal(sizes.label, "Interface size");
      assert.equal(sizes.value, 2);
      assert.deepEqual(sizes.options.map((o) => o.label), ["85%", "100%", "115%", "130%", "150%", "200%"]);
      assert.match(renderToStaticMarkup(createElement("div", null, shown.props.children)), /<div role="status"><\/div>/, "the status stands empty as the dialog opens, or its words go unheard");
      sizes.onChange(1.15);
      assert.equal(chosenUiScale(), 1.15);
      const footer = elements((shown.props as { footer?: ReactNode }).footer);
      footer.find((el) => el.props.children === "Done")!.props.onClick!();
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

describe("what Join a room takes", () => {
  const KEY = "k".repeat(43);

  test("a whole DM link or invite signs in as DM, keeping its secret", () => {
    for (const kind of ["dm", "invite"] as const) {
      assert.deepEqual(joinTarget(` https://vtt.example.com/r/K7QH-2MXA#${kind}=${KEY} `), { claim: { kind, roomId: "K7QH2MXA", secret: KEY } });
    }
  });

  test("a DM link or invite is found in whatever was copied with it", () => {
    for (const kind of ["dm", "invite"] as const) {
      const link = `v.example/r/K7QH-2MXA#${kind}=${KEY}`;
      for (const input of [`DM link: https://${link}`, `https://${link} keep this safe`, `https://${link}.`, `(https://${link})`, `<https://${link}>`, `"https://${link}"`, link, `https://${link} https://v.example/r/K7QH-2MXA#pw=barge-ski-lantern`]) {
        assert.deepEqual(joinTarget(input), { claim: { kind, roomId: "K7QH2MXA", secret: KEY } }, input);
      }
    }
  });

  test("a DM link or invite that was cut off says so and does not join, though its room can be read", () => {
    const cutOff = { error: "This link looks cut off. Copy the whole DM link or invite." };
    const room = "https://v.example/r/K7QH-2MXA";
    for (const input of [
      `${room}#dm=`,
      `${room}#dm=${KEY.slice(0, 13)}`,
      `${room}#invite=${KEY.slice(0, 42)}`,
      `${room}#dm=${KEY.slice(0, 20)} ${KEY.slice(20)}`,
      `DM link: ${room}#dm=short, players: ${room}#pw=barge-ski-lantern`,
      `${room}/extra#dm=${KEY}`,
      `https://v.example/r/%zz#dm=${KEY}`,
      `https://v.example/#invite=${KEY}`,
    ]) {
      assert.deepEqual(joinTarget(input), cutOff, input);
    }
  });

  test("no text with a DM link or invite in it ever joins as a player, wherever the link was cut", () => {
    const { seed, runs } = runSettings(process.env);
    const words = fc.string({ maxLength: 12, unit: fc.constantFrom(..."ab 1#/.%&=:?\n") });
    fc.assert(
      fc.property(words, words, fc.constantFrom("dm", "invite"), fc.stringMatching(/^[A-Za-z0-9_-]{43}$/), fc.nat(43), (before, after, kind, key, kept) => {
        const target = joinTarget(`${before}https://v.example/r/K7QH-2MXA#${kind}=${key.slice(0, kept)} ${after}`);
        assert.ok(!("join" in target));
        if (kept === 43) assert.deepEqual(target, { claim: { kind, roomId: "K7QH2MXA", secret: key } });
      }),
      { seed, numRuns: runs ?? 1000 },
    );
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

  test("says this browser stays signed in, and the way back in the DM link's own card, after its QR code and before the player link", () => {
    const markup = renderToStaticMarkup(createElement(DmLinkReveal, { roomId: "K7QH2MXA", dmLink: `/r/K7QH-2MXA#dm=${"k".repeat(43)}`, password: "barge-ski-lantern" }));
    assert.match(markup, />This device is signed in as the DM and stays signed in on this browser\. The DM link signs in any other device as DM, so never share it with players\. It shows only this once: keep it somewhere safe, like a password manager\.</);
    const places = ["Show a QR code for another DM device", "Lost it later?", ">Player link<"].map((words) => markup.indexOf(words));
    assert.ok(places[0]! > 0 && places[0]! < places[1]! && places[1]! < places[2]!, "the three stand out of order");
    assert.match(markup.slice(places[1]!, places[2]!), /^[^<]*<\/p><\/section>/, "the line ends the DM link's card");
  });
});
