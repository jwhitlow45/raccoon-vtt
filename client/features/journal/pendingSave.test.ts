import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { pendingCloseText } from "../edits/news.ts";
import { closedAnswerText, editDraft, saveAnswered, saveSent, saveState } from "./pendingSave.ts";

// W5-ASTRA-05: an edit made after Save, before the acknowledgment, was lost when the acknowledgment closed the editor.
describe("a save waiting for its answer", () => {
  test("an edit while the save is pending is refused, and the acknowledgment closes with the draft as sent", () => {
    const state = saveSent(saveState({ title: "Old map" }));
    assert.equal(editDraft(state, () => ({ title: "Older map" })), state, "the edit is refused while the save is pending");
    const answered = saveAnswered(state, { kind: "saved" });
    assert.deepEqual([answered.close, answered.state.draft], [true, { title: "Old map" }], "what closes is what was sent: nothing typed was dropped");
  });

  test("a refusal or a lost answer unlocks the same draft with the reason, for another try", () => {
    const answered = saveAnswered(saveSent(saveState({ title: "Old map" })), { kind: "kept", problem: "Not saved." });
    assert.deepEqual([answered.close, answered.state.pending, answered.state.failure], [false, false, "Not saved."]);
    assert.equal(editDraft(answered.state, () => ({ title: "Older map" })).draft.title, "Older map", "editable again");
  });

  test("closing while pending discards nothing, and a late failure still says so", () => {
    assert.equal(pendingCloseText("page", true), "The page is still saving.");
    assert.equal(pendingCloseText("page", false), "The page will save when the connection is back.");
    assert.equal(closedAnswerText("pin", "taken"), null);
    assert.equal(closedAnswerText("pin", "refused", { code: "quota", message: "x", text: "Not saved. This room is full." }), "The pin was not saved. This room is full.");
    assert.match(closedAnswerText("pin", "unknown") ?? "", /the pin may not be saved/);
  });
});
