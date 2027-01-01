import assert from "node:assert/strict";
import { test } from "node:test";
import { projectState } from "#shared/project.ts";
import { DM, room } from "#shared/testutil.ts";
import { createRoomStore } from "../state/store.ts";
import { applyTestHistory, FakeClock, FakeOutbox } from "../state/testing.ts";
import { leaveQuestion, losesMore, type Leaving } from "./leaveQuestion.ts";

/** A room on an open connection where the DM has made this many changes that the server has not answered. */
function roomWith(changes: number) {
  const here = createRoomStore({ roomId: "R1", you: DM, clock: new FakeClock(), random: () => 0.5, clientId: "c1" });
  here.setOutbox(new FakeOutbox());
  const { resumeFrom } = here.prepareHello();
  here.setConnection("open");
  here.applySnapshot({ t: "snapshot", seq: 0, state: projectState(room({}), DM, { sceneId: "s1" }), you: DM, serverNow: 0, watermark: resumeFrom - 1 } as never);
  applyTestHistory(here, resumeFrom - 1);
  for (let i = 0; i < changes; i++) here.dispatch({ t: "log.chat", text: `line ${i}` });
  return here;
}

const nothing: Leaving = { pdf: false, unsavedEncounter: false, room: roomWith(0).store.getState(), kept: 0, holds: [] };
const asks = (on: Partial<Leaving>) => leaveQuestion({ ...nothing, ...on });

test("Leave room asks for an upload, an unsaved encounter or both, says what each would lose, and otherwise leaves at once", () => {
  assert.equal(asks({}), null);
  assert.equal(asks({ pdf: true, holds: ["upload"] }), "A PDF is still uploading. Leave anyway? This device offers to remove its pages next time.");
  assert.equal(asks({ unsavedEncounter: true }), "Your encounter has changes you haven't saved. Leave anyway? You lose the changes.");
  assert.equal(
    asks({ pdf: true, unsavedEncounter: true }),
    "A PDF is still uploading, and your encounter has changes you haven't saved. Leave anyway? You lose the changes, and this device offers to remove the PDF's pages next time.",
  );
});

test("Leave room asks for whatever else holds the page's own reload, by its form's buttons where it names itself", () => {
  assert.equal(asks({ holds: [{ until: "create or cancel your new character" }] }), "You still have to create or cancel your new character. Leave anyway? You lose what you typed or picked.");
  assert.equal(
    asks({ holds: [{ until: "show or cancel your handout" }, { until: "send or clear your roll" }] }),
    "You still have to show or cancel your handout and send or clear your roll. Leave anyway? You lose what you typed or picked.",
  );
  const link = { until: "save the new DM link", loses: "the link" };
  assert.equal(asks({ holds: [link] }), "You still have to save the new DM link. Leave anyway? You lose the link.");
  assert.equal(asks({ holds: [link, "typed"] }), "You still have to save the new DM link, and something you typed or picked isn't sent yet. Leave anyway? You lose the link and what you typed or picked.");
  assert.equal(asks({ holds: ["typed"] }), "Something you typed or picked isn't sent yet. Leave anyway? You lose what you typed or picked.");
  assert.equal(asks({ holds: ["upload"] }), "A file is still uploading. Leave anyway? You lose the upload.");
  assert.equal(
    asks({ unsavedEncounter: true, room: roomWith(2).store.getState(), holds: ["upload", "typed", { until: "create or cancel your playlist" }] }),
    "A file is still uploading, your encounter has changes you haven't saved, 2 changes you made aren't saved yet, you still have to create or cancel your playlist, and something you typed or picked isn't sent yet. Leave anyway? You lose the upload, the changes and what you typed or picked.",
  );
});

test("a change the server has not answered is asked about on an open connection too, where it can still wait to go", () => {
  const { store } = roomWith(1);
  assert.equal(store.getState().connection, "open");
  assert.equal(asks({ room: store.getState() }), "1 change you made isn't saved yet. Leave anyway? You lose the change.");
  assert.equal(asks({ room: { pending: [], idsSettling: 1 } }), "1 change you made isn't saved yet. Leave anyway? You lose the change.", "a new creature that waits on the server's answer about its ids");
  assert.equal(asks({ room: { pending: [] } }), null);
});

test("a save this device keeps is asked about, and not called lost", () => {
  const room = (changes: number) => roomWith(changes).store.getState();
  assert.equal(asks({ room: room(1), kept: 1 }), "1 change you made isn't saved yet. Leave anyway? This device keeps the change for when you come back.");
  assert.equal(asks({ room: room(2), kept: 2 }), "2 changes you made aren't saved yet. Leave anyway? This device keeps the changes for when you come back.");
  assert.equal(asks({ room: room(2), kept: 1 }), "2 changes you made aren't saved yet. Leave anyway? You lose one of the changes, and this device keeps the change to a text or list for when you come back.");
  assert.equal(asks({ room: room(1), kept: 1, pdf: true }), "A PDF is still uploading, and 1 change you made isn't saved yet. Leave anyway? This device keeps the change for when you come back and offers to remove the PDF's pages next time.");
  assert.equal(asks({ kept: 1 }), null);
});

test("a chat message half typed and a new scene waiting for its answer ask nothing", () => {
  assert.equal(asks({ holds: [{ until: "send or clear your message in Chat", chat: true }, { until: "finish lining up the grid", place: true }] }), null);
});

test("Leave anyway asks again only over a loss the question did not name", () => {
  const link = { until: "save the new DM link", loses: "the link" };
  const more = (asked: Partial<Leaving>, now: Partial<Leaving>) => losesMore({ ...nothing, ...now }, { ...nothing, ...asked });
  const changes = (n: number) => roomWith(n).store.getState();
  assert.deepEqual([more({ unsavedEncounter: true }, { unsavedEncounter: true, holds: [link] }), more({ holds: ["typed"] }, { holds: ["typed", link] }), more({ holds: ["typed"] }, { holds: ["typed"], pdf: true }), more({ pdf: true }, { pdf: true, unsavedEncounter: true }), more({ room: changes(1) }, { room: changes(2) }), more({ room: changes(1), kept: 1 }, { room: changes(1) })], [true, true, true, true, true, true]);
  assert.deepEqual([more({ pdf: true, holds: ["typed", link] }, { holds: [link] }), more({ room: changes(2) }, { room: changes(1) }), more({ unsavedEncounter: true }, {}), more({ holds: ["typed"] }, { holds: ["typed", { until: "finish lining up the grid", place: true }] })], [false, false, false, false], "what has ended since, or loses nothing");
});
