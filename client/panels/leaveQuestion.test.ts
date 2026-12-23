import assert from "node:assert/strict";
import { test } from "node:test";
import { leaveQuestion } from "./leaveQuestion.ts";

test("Leave room asks for an upload, an unsaved encounter or both, says what each would lose, and otherwise leaves at once", () => {
  const encounter = /your encounter has changes you haven't saved\. Leave anyway\? You lose the changes/i;
  assert.equal(leaveQuestion({ uploading: false, unsavedEncounter: false }), null);
  assert.equal(leaveQuestion({ uploading: true, unsavedEncounter: false }), "A PDF is still uploading. Leave anyway? This device offers to remove its pages next time.");
  assert.match(leaveQuestion({ uploading: false, unsavedEncounter: true })!, encounter);
  const both = leaveQuestion({ uploading: true, unsavedEncounter: true })!;
  assert.match(both, /^A PDF is still uploading/);
  assert.match(both, encounter);
  assert.match(both, /remove the PDF's pages next time/);
});
