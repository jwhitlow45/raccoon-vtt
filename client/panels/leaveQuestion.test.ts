import assert from "node:assert/strict";
import { test } from "node:test";
import { leaveQuestion, type Leaving } from "./leaveQuestion.ts";

const nothing: Leaving = { pdf: false, unsavedEncounter: false, unsent: 0, holds: [] };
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
  assert.equal(asks({ holds: ["typed"] }), "Something you typed or picked isn't sent yet. Leave anyway? You lose what you typed or picked.");
  assert.equal(asks({ holds: ["upload"] }), "A file is still uploading. Leave anyway? You lose the upload.");
  assert.equal(asks({ unsent: 1 }), "1 change you made isn't saved yet. Leave anyway? You lose the change.");
  assert.equal(
    asks({ unsavedEncounter: true, unsent: 2, holds: ["upload", "typed", { until: "create or cancel your playlist" }] }),
    "A file is still uploading, your encounter has changes you haven't saved, 2 changes you made aren't saved yet, you still have to create or cancel your playlist, and something you typed or picked isn't sent yet. Leave anyway? You lose the upload, the changes and what you typed or picked.",
  );
});

test("a chat message half typed and a new scene waiting for its answer ask nothing", () => {
  assert.equal(asks({ holds: ["chat", { until: "finish lining up the grid", place: true }] }), null);
});
