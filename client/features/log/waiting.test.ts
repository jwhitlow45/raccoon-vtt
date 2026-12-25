import assert from "node:assert/strict";
import { test } from "node:test";
import { createStore } from "zustand";
import type { LogEntry, Member } from "#shared/model.ts";
import { projectState } from "#shared/project.ts";
import { room } from "#shared/testutil.ts";
import { ALL_SEEN, outOfView, waitingFor, waitingText, whispersSeen, whispersWait, type WaitingWhispers } from "./waiting.ts";

const line = (id: string, from: string, to?: string[]): LogEntry => ({ id, at: "", kind: to ? "whisper" : "chat", from, ...(to ? { to } : {}), text: `Words of ${id}` });
const whisper = line("5:0", "dm1", ["p1"]);
const state = room({ log: [line("4:0", "p2"), whisper, line("6:0", "p2", ["p1"]), line("7:0", "p1", ["dm1"])] });
const members = state.members as Record<string, Member>;
const slot = () => createStore<WaitingWhispers>(() => ({ me: null, ids: [] }));
const ids = (lines: readonly LogEntry[]) => lines.map((e) => e.id);

test("a whisper waits only for whom it is to: not for another player, its sender, whoever takes over the page, or a table display", () => {
  const waits = slot();
  whispersWait(waits, "p1", state.log);
  const logOf = (memberId: string, role: "player" | "dm" = "player") => projectState(state, { memberId, role }, { sceneId: null }).log;
  assert.deepEqual(ids(waitingFor(logOf("p1"), waits.getState(), "p1")), ["5:0", "6:0"], "neither chat nor their own whisper waits");
  assert.deepEqual(waitingFor(logOf("p2"), waits.getState(), "p2"), []);
  assert.deepEqual(waitingFor(logOf("dm1", "dm"), waits.getState(), "dm1"), []);
  // Even told of these very ids, a page shows only what its own log has for its own member.
  for (const [viewer, role] of [["p2", "player"], ["dm1", "dm"], ["display:abcdefghijkl", "player"]] as const) {
    const told = slot();
    whispersWait(told, viewer, state.log);
    assert.deepEqual(ids(waitingFor(logOf(viewer, role), told.getState(), viewer)), viewer === "dm1" ? ["7:0"] : [], viewer);
  }
  assert.deepEqual(logOf("display:abcdefghijkl"), [], "a table display has no line at all");
});

test("a member's whispers are gone from the page with them, and one that has been in view waits no more", () => {
  const waits = slot();
  whispersWait(waits, "p1", [whisper]);
  whispersWait(waits, "p2", []);
  assert.deepEqual(waits.getState().ids, ["5:0"]);
  whispersWait(waits, "p1", [line("6:0", "p2", ["p1"])]);
  whispersSeen(waits, new Set(["5:0"]));
  assert.deepEqual(waits.getState(), { me: "p1", ids: ["6:0"] });
  whispersWait(waits, "p2", [line("8:0", "p1", ["p2"])]);
  assert.deepEqual(waits.getState(), { me: "p2", ids: ["8:0"] });
});

test("the button names the sender as the row does and never a word of the whisper, and it is said once as one comes", () => {
  const two = { ...members, p3: { ...members.p2!, id: "p3" } } as Record<string, Member>;
  const third = line("9:0", "p3", ["p1"]);
  assert.equal(waitingText([third], two), `Whisper from ${members.p2!.name} 2`);
  const first = outOfView(ALL_SEEN, [whisper], false, members);
  assert.equal(first.said, `Whisper from ${members.dm1!.name}, further down.`);
  assert.equal(outOfView(first, [whisper], false, members), first, "looked at again");
  assert.equal(outOfView(first, [whisper], true, members).said, first.said, "the reader moved past it");
  const both = outOfView(first, [whisper, third], false, members);
  assert.equal(both.said, "2 whispers, further down.");
  const one = outOfView(both, [third], false, members);
  assert.equal(one.said, "");
  assert.equal(outOfView(one, [third, line("10:0", "dm1", ["p1"])], false, members).said, both.said, "the next one is heard again");
  assert.equal(outOfView(one, [], false, members), ALL_SEEN);
});
