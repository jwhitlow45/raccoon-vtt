import assert from "node:assert/strict";
import { describe, test } from "node:test";
import Fastify from "fastify";
import { FAR, HARD, LIMITS, utf8Bytes } from "#shared/limits.ts";
import { clientMessageSchema, clientOpSchema, isPreviewId, MAX_HANDOUT_PAGE_PX, PREVIEW_IDS, previewIdOf } from "#shared/protocol.ts";
import { member } from "#shared/testutil.ts";
import { newDisplayMemberId } from "../auth/displaySessions.ts";
import { testConfig } from "../auth/testing.ts";
import { newRoomId } from "../auth/roomId.ts";
import type { RoomManager } from "./manager.ts";
import { DEFAULT_BUFFERED_LIMIT, MAX_FRAME_BYTES, registerWebSocket } from "./ws.ts";

/*
 * The largest op a client can send must fit one frame with room to spare
 * (docs/design/design-v1-pdf-handouts.md 3.7). A show of a whole document is the
 * largest handout op: every page with its size, 64-character ids, an
 * 80-character title and every recipient.
 */
describe("a frame holds the largest handout op", () => {
  const longId = (i: number) => `${i}`.padStart(64, "f");
  const handout = {
    id: longId(0),
    pages: Array.from({ length: LIMITS.handoutPages }, (_, i) => ({ assetId: longId(i + 1), width: MAX_HANDOUT_PAGE_PX, height: MAX_HANDOUT_PAGE_PX })),
    title: "\u{1F409}".repeat(40),
    to: Array.from({ length: 50 }, (_, i) => longId(1000 + i)),
  };

  test("a show of 100 pages, with its message envelope, is under a quarter of the frame", () => {
    const op = { t: "handout.show", handout };
    assert.ok(clientOpSchema.safeParse(op).success, "the op is the largest the schema takes");
    const message = { t: "op", n: Number.MAX_SAFE_INTEGER, op, g: longId(9999) };
    assert.ok(clientMessageSchema.safeParse(message).success);
    const bytes = utf8Bytes(JSON.stringify(message));
    assert.ok(bytes < MAX_FRAME_BYTES / 4, `the message is ${bytes} bytes`);
  });

  test("the event a player receives for it carries the same handout in as little", () => {
    const value = { ...handout, rev: Number.MAX_SAFE_INTEGER, assetId: handout.pages[0]!.assetId, shownAt: new Date(0).toISOString() };
    const event = { t: "ev", seq: Number.MAX_SAFE_INTEGER, changes: [{ key: `handout:${handout.id}`, value }], acks: [Number.MAX_SAFE_INTEGER] };
    const bytes = utf8Bytes(JSON.stringify(event));
    assert.ok(bytes < MAX_FRAME_BYTES / 4, `the event is ${bytes} bytes`);
  });
});

describe("the send buffer a slow socket may hold", () => {
  test("is the derived bound, which holds a DM's snapshot of a room at the far line with 1 MiB to spare (docs/design/design-v1-player-limits.md 8)", () => {
    assert.equal(DEFAULT_BUFFERED_LIMIT, HARD.sendBufferBytes);
    // The scene at its far line and the companion stat blocks beside it, the most of the room's far line both take, and the
    // DM's own lines outside the measures: the fixture's snapshot measures each (limits.bounds.test.ts).
    const largest = FAR.roomBytes + LIMITS.dmLogLines * LIMITS.apartLineBytes + 2 * LIMITS.whisperBytesPerRoom / LIMITS.membersPerRoom + 100 * 1024;
    assert.ok(largest + 1024 * 1024 <= DEFAULT_BUFFERED_LIMIT, `${largest}`);
  });
});

/*
 * Who may open which socket, decided before the upgrade
 * (docs/design/design-v1-audience-previews.md 5). Each caller holds what a
 * browser of theirs would: a room grant, a table display's session, or
 * both. A plain request takes the same decision as an upgrade, and the
 * grant it leaves is what a socket would be bound to.
 */
describe("a DM's previews of the party and the TV are the DM's alone to open", () => {
  const ROOM = newRoomId();
  const DISPLAY = newDisplayMemberId();
  type Caller = { grant?: { memberId: string; role: "dm" | "player" }; display?: true };
  const dm: Caller = { grant: { memberId: "dm1", role: "dm" } };
  const player: Caller = { grant: { memberId: "p1", role: "player" } };
  const tv: Caller = { display: true };

  async function ask(caller: Caller, query: string) {
    let rosterReads = 0;
    const app = Fastify();
    app.decorate("originPolicy", { originAllowed: () => true } as never);
    app.decorate("localNetwork", null as never);
    app.decorate("auth", {
      grant: async () => (caller.grant ? { sessionId: "room-session", roomId: ROOM, ...caller.grant } : null),
      displayGrant: async () => (caller.display ? { sessionId: "display-session", roomId: ROOM, memberId: DISPLAY } : null),
    } as never);
    app.decorateRequest("arrivedAt", 0);
    let bound: unknown = null;
    app.addHook("onSend", async (req) => {
      bound = req.wsGrant;
    });
    const members = { dm1: member("dm1", "dm"), p1: member("p1") };
    const manager = { acquire: async () => ({ asOf: async () => (rosterReads++, { state: { members } }) }), closeWrites: { stopping: () => undefined } } as unknown as RoomManager;
    await registerWebSocket(app, { manager, config: testConfig(), page: null });
    const res = await app.inject({ url: `/ws?room=${ROOM}${query}` });
    await app.close();
    // A request the gate lets through is no upgrade, so the socket layer answers it with nothing.
    return { status: res.statusCode, error: res.body === "" ? null : res.json<{ error: unknown }>().error, bound, rosterReads };
  }
  const refused = { status: 403, error: "no_access", bound: null };

  test("each kind has the one id its page and the server both name, and nothing but the kind's own text asks for it", () => {
    assert.deepEqual([previewIdOf("party"), previewIdOf("tv")], ["preview:party", "preview:tv"]);
    // A query that repeats a name reads as a list, which as text could read as its one entry.
    for (const kind of [["party"], ["tv"], null, undefined, {}, 0]) assert.equal(previewIdOf(kind), null, JSON.stringify(kind));
  });

  for (const [kind, previewOf] of Object.entries(PREVIEW_IDS)) {
    test(`preview=${kind} on a DM's grant views as ${previewOf}, with no roster read`, async () => {
      const { bound, rosterReads } = await ask(dm, `&preview=${kind}`);
      assert.deepEqual(bound, { sessionId: "room-session", roomId: ROOM, memberId: "dm1", role: "dm", display: false, previewOf });
      assert.equal(rosterReads, 0);
      assert.ok(isPreviewId(previewOf));
    });

    for (const [who, caller] of Object.entries({ "a player": player, "a table display": tv, "a player whose browser is a table display too": { ...player, ...tv }, "nobody": {} })) {
      test(`preview=${kind} from ${who} is refused`, async () => {
        const { rosterReads: _reads, ...answer } = await ask(caller, `&preview=${kind}`);
        assert.deepEqual(answer, refused);
      });
    }

    test(`as=${previewOf} is refused, since nobody on the roster has that id`, async () => {
      const { rosterReads, ...answer } = await ask(dm, `&as=${encodeURIComponent(previewOf)}`);
      assert.deepEqual(answer, refused);
      assert.equal(rosterReads, 1);
    });
  }

  for (const query of ["&preview=bogus", "&preview=", "&preview", "&preview=PARTY", "&preview=preview%3Aparty", "&preview=p1", "&preview=constructor", "&preview=__proto__", "&preview=toString", "&preview=party&preview=tv", "&preview=party&preview=party", "&preview=party&as=p1", "&preview=tv&as=display", "&as=display&preview=tv", "&preview=party&as=", "&preview=bogus&as=p1"]) {
    test(`${query} is refused, whoever asks`, async () => {
      for (const caller of [dm, player, tv, { ...dm, ...tv }]) {
        const { rosterReads, ...answer } = await ask(caller, query);
        assert.deepEqual(answer, refused);
        assert.equal(rosterReads, 0);
      }
    });
  }

  test("the sockets there were open as before: the DM's, a player's, a display's and the DM's view of a player", async () => {
    const base = { sessionId: "room-session", roomId: ROOM, display: false };
    assert.deepEqual((await ask(dm, "")).bound, { ...base, memberId: "dm1", role: "dm" });
    assert.deepEqual((await ask(player, "")).bound, { ...base, memberId: "p1", role: "player" });
    assert.deepEqual((await ask({ ...dm, ...tv }, "&as=display")).bound, { sessionId: "display-session", roomId: ROOM, memberId: DISPLAY, role: "player", display: true });
    assert.deepEqual((await ask(dm, "&as=p1")).bound, { ...base, memberId: "dm1", role: "dm", previewOf: "p1" });
    assert.deepEqual((await ask(player, "&as=p1")).bound, null);
  });
});
