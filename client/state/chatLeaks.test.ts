import assert from "node:assert/strict";
import { describe, test, type TestContext } from "node:test";
import { DM_LINE_BASE } from "#shared/logRings.ts";
import type { LogEntry, RoomState, Viewer } from "#shared/model.ts";
import { projectState } from "#shared/project.ts";
import type { Op } from "#shared/protocol.ts";
import { chance, pick, rng } from "#shared/testutil.ts";
import { layerKey, topLayer, typed } from "../features/log/composer.ts";
import { canEdit } from "../features/log/edits.ts";
import { editing, openEdit } from "../features/log/editSession.ts";
import { pats } from "../features/log/testing.ts";

/*
 * The two ways private words could have become public through an edit, on
 * the page's own side (server/rooms/chatLeaks.test.ts holds the server's):
 *
 * - A message on its way borrows an id the server may give to another line.
 *   An edit begun on a whisper under such an id would name a public chat.
 * - A backup may hold a chat for some readers only. An edit of it would be a
 *   chat everyone reads.
 *
 * The page is Pat's, over the real store, with the room's own rules behind
 * it. All of its lines carry one time, so no time tells two of them apart.
 */

const NOW = Date.parse("2026-12-22T20:28:00.000Z");
const NEW_WORDS = "for Lee's eyes only";

type Page = ReturnType<typeof pats>;

function oneTime(t: TestContext): void {
  t.mock.timers.enable({ apis: ["Date"], now: NOW });
}

const viewers = (state: RoomState): Viewer[] => [...Object.values(state.members).map((m): Viewer => ({ memberId: m.id, role: m.kind === "dm" ? "dm" : "player" })), { memberId: "stranger", role: "player" }];
const holders = (state: RoomState, words: string): string[] => viewers(state).filter((v) => projectState(state, v, { sceneId: null }).log.some((l) => l.text?.includes(words))).map((v) => v.memberId).sort();

/** The messages Pat's page offers Edit on now. */
const offered = (p: Page): LogEntry[] => p.view().filter((line) => canEdit(line, { me: "pat", log: p.view(), confirmed: p.seq(), now: NOW, preview: false, open: null }));

/** Every message that offers Edit is the room's own line of that id, word for word and for the same people. */
function offersOnlyTheRooms(p: Page, at: string): void {
  for (const line of offered(p)) assert.deepEqual(p.server.state.log.find((l) => l.id === line.id), line, `${at}: Edit on ${line.id}`);
}

const write = (p: Page, to: string, text: string) => {
  p.to(to);
  p.type(text);
  assert.ok(p.send());
};

/** Begins an edit on a line as the page shows it, as if Edit had been offered there, and types over it. */
const force = (p: Page, id: string, words = NEW_WORDS) => {
  const line = p.view().find((l) => l.id === id)!;
  p.change((s) => editing(s, line, p.view()));
  p.change((s) => (openEdit(s) ? typed(s, layerKey(topLayer(s)), words) : s));
};

describe("a message on its way under an id that another line gets (CHAT-PRIV-01)", () => {
  const between: [string, Op, string][] = [
    ["the DM's line", { t: "log.chat", text: "Roll initiative" }, "morgan"],
    ["Pat's second device's line", { t: "log.chat", text: "brb" }, "pat"],
  ];
  const lines: [string, (p: Page) => void][] = [
    ["on a slow line", () => {}],
    ["offline and back", (p) => p.offline()],
  ];
  for (const [who, op, by] of between) {
    for (const [how, line] of lines) {
      test(`${how}, with ${who} between: no Edit until the room has the message, and an edit begun before never goes out`, (t) => {
        oneTime(t);
        const p = pats();
        p.show(true);
        line(p);
        write(p, "all", "Hello, all");
        write(p, "m:lee", "Meet me at the docks");
        const [chat, whisper] = p.view();
        assert.deepEqual([chat!.text, whisper!.text, whisper!.to], ["Hello, all", "Meet me at the docks", ["lee"]]);
        assert.deepEqual(offered(p), [], "neither is the room's yet");
        force(p, whisper!.id);
        assert.equal(topLayer(p.slot.getState().composer).kind, "edit");

        // Offline, the page hears of the line only with its next snapshot.
        if (how === "on a slow line") p.other(op, by);
        else {
          p.server.external(op, { memberId: by, role: by === "morgan" ? "dm" : "player" });
          p.connect();
        }
        p.save();
        p.arrive();
        const room = p.server.state.log;
        assert.deepEqual(room.map((l) => l.text), [op.t === "log.chat" ? op.text : "", "Hello, all", "Meet me at the docks"], "nothing but the messages went out");
        assert.equal(new Set(room.map((l) => l.at)).size, 1);
        assert.deepEqual([room[1]!.id, room[1]!.to], [whisper!.id, undefined], "the whisper's borrowed id is the public chat's now");
        p.save();
        assert.deepEqual(p.wire(), [], "Save is off: the line of that id is another message");

        // Under its own id, the whisper's edit reaches Pat and Lee alone.
        offersOnlyTheRooms(p, "after it");
        const own = offered(p).find((l) => l.text === "Meet me at the docks")!;
        p.change((s) => ({ ...s, over: [] }));
        force(p, own.id);
        p.save();
        p.arrive();
        assert.equal(p.server.state.log.at(-1)!.revises, own.id);
        assert.deepEqual(holders(p.server.state, NEW_WORDS), ["lee", "pat"]);
      });
    }
  }

  test("whatever order sends, answers, others' lines and reconnects come in, Edit stands only on the room's own lines, and words for Lee reach Lee alone", (t) => {
    oneTime(t);
    let edits = 0;
    let guarded = 0;
    for (let seed = 1; seed <= 250; seed++) {
      const r = rng(seed);
      const p = pats();
      p.show(true);
      let n = 0;
      let online = true;
      for (let step = 0; step < 25; step++) {
        const at = `seed ${seed} step ${step}`;
        switch (pick(r, ["send", "send", "other", "arrive", "arrive", "drop", "edit", "edit", "save", "save"] as const)) {
          case "send": {
            p.change((s) => ({ ...s, over: [] }));
            const secret = chance(r, 0.5);
            write(p, secret ? "m:lee" : "all", secret ? `secret ${++n}` : `public ${++n}`);
            break;
          }
          case "other":
            if (online) p.other({ t: "log.chat", text: `other ${++n}` }, pick(r, ["morgan", "pat"]));
            else p.server.external({ t: "log.chat", text: `other ${++n}` }, { memberId: "pat", role: "player" });
            break;
          case "arrive":
            if (online) p.arrive();
            break;
          case "drop":
            if (online) p.offline();
            else p.connect();
            online = !online;
            break;
          case "edit": {
            // On any message at all, offered or not.
            const line = p.view().filter((l) => l.from === "pat" && l.revises === undefined);
            if (line.length === 0) break;
            p.change((s) => ({ ...s, over: [] }));
            const { id, kind } = pick(r, line);
            force(p, id, kind === "whisper" ? `secret edit ${++n}` : `public edit ${++n}`);
            break;
          }
          case "save": {
            const was = openEdit(p.slot.getState().composer);
            p.save();
            const now = openEdit(p.slot.getState().composer);
            if (was && now && was === now) guarded++;
            else if (now?.state === "saving") edits++;
            break;
          }
        }
        offersOnlyTheRooms(p, at);
        for (const line of p.server.state.log) {
          if (line.text!.startsWith("secret")) assert.deepEqual([line.kind, line.to], ["whisper", ["lee"]], `${at}: ${line.text}`);
          if (line.text!.startsWith("public")) assert.equal(line.kind, "chat", `${at}: ${line.text}`);
        }
        const read = holders(p.server.state, "secret");
        assert.ok(read.every((id) => id === "pat" || id === "lee"), `${at}: read by ${read}`);
      }
    }
    assert.ok(edits > 80 && guarded > 200, `${edits} edits went out, ${guarded} were held back`);
  });
});

describe("a chat a backup brought in for some readers only (CHAT-ASTRA-01)", () => {
  const at = new Date(NOW).toISOString();
  const roots: [string, LogEntry][] = [
    ["for Lee alone", { id: "5:0", at, kind: "chat", from: "pat", to: ["lee"], text: "The old private words" }],
    ["for Pat alone", { id: "5:0", at, kind: "chat", from: "pat", to: ["pat"], text: "The old private words" }],
    ["numbered with the DM's lines", { id: `5:${DM_LINE_BASE}`, at, kind: "chat", from: "pat", text: "The old private words" }],
  ];
  for (const [what, root] of roots) {
    test(`${what}: its sender is offered no Edit, and none begun on it goes out`, (t) => {
      oneTime(t);
      const p = pats([root]);
      p.show(true);
      assert.deepEqual(offered(p), []);
      // Even a page that held the line and was told it may.
      assert.equal(canEdit(root, { me: "pat", log: [root], confirmed: 9, now: NOW, preview: false, open: null }), false);
      const before = p.slot.getState().composer;
      p.change((s) => editing(s, root, [root]));
      assert.deepEqual(p.slot.getState().composer.over, before.over);
      p.save();
      assert.deepEqual(p.wire(), []);
    });
  }
});

test("an edit begun by one member never goes out as another's, on a page that has become theirs", (t) => {
  oneTime(t);
  const p = pats();
  p.show(true);
  p.other({ t: "log.whisper", to: ["lee"], text: "Meet me at the docks" });
  force(p, "1:0");
  p.becomes("lee");
  p.save();
  assert.deepEqual(p.wire(), []);
});
