import "../components/testing/register.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { createStore } from "zustand/vanilla";
import { exportLine } from "#server/http/logExport.ts";
import type { LogEntry, LogEvent, Member } from "#shared/model.ts";
import { member, room } from "#shared/testutil.ts";

/*
 * Two people with one name. "To" offers "Alex" and "Alex 2", so whatever
 * else in Chat or Members says "Alex" means the first of them: a line that
 * left the number out would send an answer to the wrong person.
 */

const { createElement } = await import("react");
const { renderToStaticMarkup } = await import("react-dom/server");
const { RoomProvider } = await import("../state/view.ts");
const { RoomScope, RoomScopeProvider } = await import("../state/scope.ts");
const { default: LogPanel } = await import("./LogPanel.tsx");
const { default: MembersPanel } = await import("./MembersPanel.tsx");
const { chatTargets, describeEvent, rollToastText, whisperHeading } = await import("../features/log/format.ts");
const { EMPTY_COMPOSER, replying, replyLine, topLayer } = await import("../features/log/composer.ts");
const { whisperToastText } = await import("../features/log/unread.ts");
const { eventMarks } = await import("../features/dice/ProficientEvent.tsx");

const person = (id: string, name: string, kind: Member["kind"] = "player"): Member => ({ ...member(id, kind), name });
const state = room({ members: { dm: person("dm", "Morgan", "dm"), a2: person("a2", "Alex"), a1: person("a1", "Alex"), bo: person("bo", "Bo") } });
const members = state.members;
const AT = "2026-10-17T20:00:00.000Z";

const whisper = (from: string, to: string): LogEntry => ({ id: "7:0", at: AT, kind: "whisper", from, to: [to], text: "Psst" });
const chat = (from: string): LogEntry => ({ id: "7:0", at: AT, kind: "chat", from, text: "Hello" });
const rolled = (by: string) => ({ type: "dice", by, to: "all", rolls: [{ formula: "1d20", faces: [15], total: 15 }] }) as unknown as Extract<LogEvent, { type: "dice" }>;

/** A panel as the DM reads it, over `log`. */
function drawn(panel: typeof LogPanel | typeof MembersPanel, log: LogEntry[] = []): string {
  const view = { ...state, log };
  const store = createStore(() => ({ roomId: "room", view, confirmed: view, you: { memberId: "dm", role: "dm" }, sceneId: "s1", online: [], connection: "open", settled: new Map(), refusals: new Map(), pending: [] }));
  const props = { selectedTokenId: null, shown: true, close() {} };
  return renderToStaticMarkup(
    createElement(RoomProvider, { store: store as never, actions: {} as never, ui: {} as never, children: createElement(RoomScopeProvider, { scope: new RoomScope(), children: createElement(panel, props) }) }),
  );
}

test("each of two people called Alex has one name of their own wherever Chat, the exported file or Members names them", () => {
  for (const [id, name] of [
    ["a1", "Alex"],
    ["a2", "Alex 2"],
    ["bo", "Bo"],
  ] as const) {
    const picked = chatTargets(members, "dm").find((t) => t.target.kind === "member" && t.target.memberId === id)!;
    assert.equal(picked.label, `${name} (whisper)`, "To");

    assert.equal(whisperToastText(whisper(id, "dm"), members), `${name} whispers: Psst`, "the toast");
    const reply = topLayer(replying(EMPTY_COMPOSER, id, "?"));
    assert.equal(reply.kind === "reply" && replyLine(reply, members).text, `Replying to ${name}. Only ${name} gets it.`, "the reply");
    assert.equal(whisperHeading(whisper("dm", id), members, "dm"), `Whisper to ${name}`, "the line over a whisper");
    for (const sent of [whisper(id, "dm"), chat(id)]) assert.match(drawn(LogPanel, [sent]), new RegExp(`<strong[^>]*>${name}</strong>`), `the sender of a ${sent.kind}`);

    const starts = (text: string, start: string, where: string) => assert.equal(text.slice(0, start.length), start, where);
    const roll = rolled(id);
    starts(describeEvent(roll, state), `${name} rolled`, "a roll");
    starts(rollToastText([roll], state), `${name} rolled`, "a roll's toast");
    starts(eventMarks(roll, state, true, () => 0 as never).text, `${name} rolled`, "a roll with its marks");
    starts(describeEvent({ type: "member", memberId: id, action: "join" }, state), `${name} joins`, "someone who joins");

    starts(exportLine(whisper(id, "dm"), state, "dm", "8:00 PM")!, `- 8:00 PM **${name}** (whisper to `, "a whisper in the file");
    assert.equal(exportLine(chat(id), state, "dm", "8:00 PM"), `- 8:00 PM **${name}**: Hello`, "a message in the file");
    assert.equal(exportLine(whisper("dm", id), state, "dm", "8:00 PM"), `- 8:00 PM **Morgan** (whisper to ${name}): Psst`, "who it went to, in the file");

    const roster = drawn(MembersPanel);
    assert.ok(roster.includes(`aria-label="Manage ${name}"`), "Members, Manage");
    assert.match(roster, new RegExp(`>${name}<`), "Members, the row");
  }
});

test("Members lists those who share a name in the order of their numbers", () => {
  assert.deepEqual([...new Set([...drawn(MembersPanel).matchAll(/aria-label="Manage ([^"]*)"/g)].map((m) => m[1]))], ["Alex", "Alex 2", "Bo"]);
});
