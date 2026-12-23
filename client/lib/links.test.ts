import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { heldClaim, mentionsClaim, parseClaimInput, parseFragment } from "./links.ts";
import { readJoinInput } from "./playerLink.ts";
import { formatRoomId, parseRoomId, parseRoomInput, roomPath } from "./roomId.ts";
import { parseRoute } from "./router.ts";

const KEY = "q5pYb8lJcN0p6tDq3kXz9wR1sV2uF4hG7jK8mN0pQ2s";

describe("room ids", () => {
  test("accepts XXXX-XXXX and 8 characters in any case", () => {
    assert.equal(parseRoomId("K7QH-2MXA"), "K7QH2MXA");
    assert.equal(parseRoomId("k7qh2mxa"), "K7QH2MXA");
    assert.equal(parseRoomId("  k7qh 2mxa "), "K7QH2MXA");
  });

  test("reads Crockford look-alikes as the digit they stand for", () => {
    assert.equal(parseRoomId("ILO0-1234"), "11001234");
  });

  test("rejects wrong lengths and letters outside the alphabet", () => {
    assert.equal(parseRoomId("K7QH-2MX"), null);
    assert.equal(parseRoomId("K7QH-2MXAB"), null);
    assert.equal(parseRoomId("K7QH-2MXU"), null);
    assert.equal(parseRoomId("K7QH_2MXA"), null);
    assert.equal(parseRoomId(""), null);
  });

  test("takes the id out of a pasted join link", () => {
    assert.equal(parseRoomInput("https://vtt.example.com/r/K7QH-2MXA"), "K7QH2MXA");
    assert.equal(parseRoomInput("/r/k7qh2mxa?x=1"), "K7QH2MXA");
  });

  test("a link with a broken escape names no room, and is no error", () => {
    for (const segment of ["%", "%zz", "K7QH%2MXA", "K7QH-2MXA%", "%E0%A4%A"]) {
      for (const rest of ["", "#pw=sample", `#dm=${KEY}`]) {
        const link = `https://vtt.example.com/r/${segment}${rest}`;
        assert.equal(parseRoomInput(link), null, link);
        assert.equal(parseClaimInput(link), null, link);
        assert.equal(readJoinInput(link), null, link);
      }
    }
    assert.equal(parseRoomInput("/r/K7QH%2D2MXA"), "K7QH2MXA", "an escape that is whole still reads");
  });

  test("formats for people and paths", () => {
    assert.equal(formatRoomId("K7QH2MXA"), "K7QH-2MXA");
    assert.equal(roomPath("K7QH2MXA"), "/r/K7QH-2MXA");
  });
});

describe("routes", () => {
  test("home, room and not found", () => {
    assert.deepEqual(parseRoute("/", { dev: false }), { name: "home" });
    assert.deepEqual(parseRoute("/r/K7QH-2MXA", { dev: false }), { name: "room", roomId: "K7QH2MXA" });
    assert.deepEqual(parseRoute("/r/K7QH2MXA/", { dev: false }), { name: "room", roomId: "K7QH2MXA" });
    assert.deepEqual(parseRoute("/r/nope", { dev: false }), { name: "room", roomId: null });
    assert.deepEqual(parseRoute("/r/%E0%A4%A", { dev: false }), { name: "room", roomId: null });
    assert.deepEqual(parseRoute("/elsewhere", { dev: false }), { name: "notFound" });
  });

  test("a table display enters a code, then shows its room", () => {
    assert.deepEqual(parseRoute("/display", { dev: false }), { name: "display", roomId: null });
    assert.deepEqual(parseRoute("/display/", { dev: false }), { name: "display", roomId: null });
    assert.deepEqual(parseRoute("/display/K7QH-2MXA", { dev: false }), { name: "display", roomId: "K7QH2MXA" });
    assert.deepEqual(parseRoute("/display/nope", { dev: false }), { name: "display", roomId: null, badId: true });
    assert.deepEqual(parseRoute("/displays", { dev: false }), { name: "notFound" });
  });

  test("the fixture room exists only in development", () => {
    assert.deepEqual(parseRoute("/dev/room", { dev: true }), { name: "devRoom" });
    assert.deepEqual(parseRoute("/dev/room", { dev: false }), { name: "notFound" });
  });
});

describe("fragments", () => {
  test("reads a DM key or an invite token", () => {
    assert.deepEqual(parseFragment(`#dm=${KEY}`), { kind: "dm", secret: KEY });
    assert.deepEqual(parseFragment(`#invite=${KEY}`), { kind: "invite", secret: KEY });
  });

  test("ignores other fragments and refuses malformed secrets", () => {
    assert.equal(parseFragment(""), null);
    assert.equal(parseFragment("#section"), null);
    assert.equal(parseFragment("#dm=short"), null);
    assert.equal(parseFragment("#dm=has spaces in it, quite long"), null);
  });

  test("a key shorter than the server's 43 characters was cut off, and a longer one of the future reads", () => {
    for (const kind of ["dm", "invite"] as const) {
      assert.equal(parseFragment(`#${kind}=${KEY.slice(0, 42)}`), null);
      assert.deepEqual(parseFragment(`#${kind}=${KEY}${KEY}`), { kind, secret: KEY + KEY });
    }
  });

  test("tells a DM link's or an invite's fragment, whole or cut off, from any other", () => {
    for (const hash of [`#dm=${KEY}`, "#dm=", "#invite=short", "#x=1&dm=short"]) assert.ok(mentionsClaim(hash), hash);
    for (const hash of ["", "#", "#pw=sample", "#section", "#pw=a%23dm%3Db", "#wisdom=1", "dm=short"]) assert.ok(!mentionsClaim(hash), hash);
  });

  test("tolerates base64 padding", () => {
    assert.deepEqual(parseFragment(`#dm=${KEY}=`), { kind: "dm", secret: KEY });
  });
});

describe("DM sign-in", () => {
  test("a full DM link from any origin", () => {
    assert.deepEqual(parseClaimInput(`https://vtt.example.com/r/K7QH2MXA#dm=${KEY}`), {
      kind: "dm",
      roomId: "K7QH2MXA",
      secret: KEY,
    });
    assert.deepEqual(parseClaimInput(`  http://localhost:5173/r/k7qh-2mxa#dm=${KEY}  `), {
      kind: "dm",
      roomId: "K7QH2MXA",
      secret: KEY,
    });
  });

  test("a link inside a message, with or without its https://, keeps its key and none of what stands around it", () => {
    const link = `v.example/r/K7QH-2MXA#dm=${KEY}`;
    const player = "https://v.example/r/K7QH-2MXA#pw=barge-ski-lantern";
    for (const text of [
      `DM link: https://${link}`,
      `Here it is\nhttps://${link}`,
      `https://${link} keep this safe`,
      `https://${link}.`,
      `(https://${link})`,
      `<https://${link}>`,
      `"https://${link}"`,
      link,
      `https://${link}\n${player}`,
      `${player} https://${link}`,
      `#1 of 2: https://${link}`,
      `https://v.example/r/K7QH-2MXA#dm=short https://${link}`,
    ]) {
      assert.deepEqual(parseClaimInput(text), { kind: "dm", roomId: "K7QH2MXA", secret: KEY }, text);
    }
    assert.deepEqual(parseClaimInput(`https://v.example/r/K7QH-2MXA/?x=1#invite=${KEY} works once`), { kind: "invite", roomId: "K7QH2MXA", secret: KEY });
    assert.deepEqual(parseClaimInput(`Your invite: https://v.example/#invite=${KEY}, works once`), { kind: "bareInvite", secret: KEY });
  });

  test("a link that was cut off is refused, whatever stands around it", () => {
    const at = "https://v.example/r/K7QH-2MXA";
    for (const text of [`${at}#dm=`, `${at}#dm=${KEY.slice(0, 13)}`, `${at}#dm=${KEY.slice(0, 20)} ${KEY.slice(20)}`, `DM link: ${at}#invite=short.`, `${at}/extra#dm=${KEY}`]) {
      assert.equal(parseClaimInput(text), null, text);
    }
  });

  test("an invite link and a path without an origin", () => {
    assert.deepEqual(parseClaimInput(`/r/K7QH-2MXA#invite=${KEY}`), {
      kind: "invite",
      roomId: "K7QH2MXA",
      secret: KEY,
    });
  });

  test("a bare invite token", () => {
    assert.deepEqual(parseClaimInput(KEY), { kind: "bareInvite", secret: KEY });
    assert.deepEqual(parseClaimInput(`#invite=${KEY}`), { kind: "bareInvite", secret: KEY });
  });

  test("a DM key needs its room, so a key without a link is refused", () => {
    assert.equal(parseClaimInput(`#dm=${KEY}`), null);
    assert.equal(parseClaimInput(`https://vtt.example.com/#dm=${KEY}`), null);
  });

  test("anything else is refused", () => {
    assert.equal(parseClaimInput(""), null);
    assert.equal(parseClaimInput("hello"), null);
    assert.equal(parseClaimInput("https://vtt.example.com/r/K7QH2MXA"), null);
  });
});

describe("the claim a page holds", () => {
  const dm = { kind: "dm", secret: KEY } as const;
  const invite = { kind: "invite", secret: KEY.toLowerCase() } as const;
  const held = { roomId: "K7QH2MXA", fragment: dm };

  test("stays while its room shows, once its secret is out of the address too", () => {
    assert.deepEqual(heldClaim(null, "K7QH2MXA", dm), held);
    assert.equal(heldClaim(held, "K7QH2MXA", dm), held, "the same link is the same claim, so nothing starts over");
    assert.equal(heldClaim(held, "K7QH2MXA", null), held);
  });

  test("goes with any other page, so the room opens without it afterwards", () => {
    assert.equal(heldClaim(held, null, null), null);
    assert.equal(heldClaim(held, "ABCD2345", null), null);
    assert.equal(heldClaim(null, "K7QH2MXA", null), null);
  });

  test("a new link takes its place, for its own room or another", () => {
    assert.deepEqual(heldClaim(held, "K7QH2MXA", invite), { roomId: "K7QH2MXA", fragment: invite });
    assert.deepEqual(heldClaim(held, "ABCD2345", dm), { roomId: "ABCD2345", fragment: dm });
  });

  test("a fragment on a page that is no room is not a claim", () => {
    assert.equal(heldClaim(null, null, dm), null);
  });
});
