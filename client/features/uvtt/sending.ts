import type { ClientOp } from "#shared/protocol.ts";
import type { RoomScope } from "../../state/scope.ts";
import type { OpAnswer, RoomActions } from "../../state/types.ts";
import type { RoomViewStore } from "../../state/view.ts";
import { companionsNow, type Left } from "../scenes/arrival.ts";
import type { ImportPlan } from "./convert.ts";
import { addAnswer, CHECK_MS, importOutcome, mustCount, NO_ANSWERS, sceneShown, sentContents, storedContents, type Answers, type Contents, type ImportOutcome } from "./rules.ts";

/*
 * What an import of one file (ImportDialog.tsx) and of several
 * (FloorsImportDialog.tsx) do alike once a file is read: its image as a file
 * to upload, its ops sent together, and the new scene opened and counted.
 */

/** The worker's image as a file for the server, called `name`. */
export function imageFile(image: Blob, name: string): File {
  const ext = image.type === "image/png" ? "png" : image.type === "image/jpeg" ? "jpg" : "webp";
  return new File([image], `${name}.${ext}`, { type: image.type });
}

/** Sends the ops as one undo group, so one Undo setup takes the whole scene back, every floor with it (design 7.7). `onAnswered` hears how many the server has answered. Resolves with the last of them. */
export function sendAsOne(actions: Pick<RoomActions, "newId" | "dispatch">, ops: readonly ClientOp[], onAnswered: (answered: number) => void): Promise<Answers> {
  const group = actions.newId();
  let answers = NO_ANSWERS;
  let answered = 0;
  return new Promise((resolve) => {
    const settle = (answer: OpAnswer) => {
      answers = addAnswer(answers, answer);
      answered++;
      onAnswered(answered);
      if (answered === ops.length) resolve(answers);
    };
    for (const op of ops) {
      if (actions.dispatch(op, { group, groupScope: "setup", onAnswer: settle }) === null) settle("refused");
    }
  });
}

type Sent = { id: string; plan: Pick<ImportPlan, "edges" | "walls" | "lights"> };

/** What the dialog hears of an import's end, and is asked. */
export type Ending = {
  /** Whether the new scene may take the screen now: the DM may have hidden the dialog and gone to another scene, and is not pulled away. */
  mayOpen(): boolean;
  /** Answers were lost, and what the scene holds is being counted. */
  onChecking(): void;
  /** `left` holds the companions on the scene that the new one took the screen from. */
  onEnded(end: { outcome: ImportOutcome; opened: boolean; left: Left | null }): void;
};

/**
 * Ends an import whose ops were all answered, with its new scene opened. A
 * lost answer can hide a refusal, so when some are lost what the scene holds
 * is counted against what was `sent`, its floors lowest first. A DM device
 * holds only the contents of the scene it shows, every floor of it (design
 * 7.3), so the scene opens first.
 *
 * `onEnded` is called in the same turn that opens the scene, and not through
 * the promise: by then the page would have drawn the new scene, which can
 * take the dialog away with the page it stands on, and the dialog would end
 * as a hidden one does.
 */
export async function endImport(room: { store: RoomViewStore; actions: Pick<RoomActions, "switchScene">; scope: RoomScope }, sent: readonly Sent[], answers: Answers, dialog: Ending): Promise<void> {
  const { store, actions, scope } = room;
  const id = sent[0]!.id;
  const exists = () => store.getState().view?.scenes[id] !== undefined;
  let opened = false;
  let left: Left | null = null;
  const open = () => {
    if (opened) return;
    opened = true;
    // Read before the switch, which takes the old scene's tokens away.
    left = companionsNow(scope);
    actions.switchScene(id, "floor");
  };
  let contents: Contents | null = null;
  if (mustCount(answers, exists()) && dialog.mayOpen()) {
    dialog.onChecking();
    open();
    const view = (await sceneShown(store, id, CHECK_MS)) ? store.getState().view : null;
    contents = view ? sum(sent.map((floor) => storedContents(view, floor.id))) : null;
  }
  const outcome = importOutcome(answers, { exists: exists(), contents }, sum(sent.map((floor) => sentContents(floor.plan))));
  if (outcome.k === "complete" && dialog.mayOpen()) open();
  dialog.onEnded({ outcome, opened, left });
}

function sum(all: readonly Contents[]): Contents {
  return all.reduce((a, c) => ({ edges: a.edges + c.edges, walls: a.walls + c.walls, lights: a.lights + c.lights }), { edges: 0, walls: 0, lights: 0 });
}
