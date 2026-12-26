import type { StatBlock } from "#shared/model.ts";
import { stableStringify } from "#shared/project.ts";
import type { OpAnswer, OpRefusal, UnknownCause } from "../../state/types.ts";
import { blockSaveOutcome } from "./draft.ts";

/**
 * The first save of a new stat block, a character's for its companions
 * (docs/design/design-v1-companion-stat-blocks.md 6.2) or a monster of the
 * room's own, kept free of React so a test can run it through many orders
 * of answers, lost answers, snapshots and edits from elsewhere
 * (blockSave.test.ts). Every later save, and every one of a block that was
 * there already, is an edit made from `base`, which edits/kept.ts sees to
 * the end.
 *
 * The editor saves one block, chosen as it opens. It closes only when the
 * draft it holds is known to be stored: an answer for an older draft
 * advances the base and leaves the editor open with the rest to save.
 *
 * A create is never sent while an earlier one may still land. A lost
 * answer comes with how it was lost (state/types.ts UnknownCause): after a
 * reconnect's snapshot the view already shows what the op did, so it is
 * judged at once, but an op dropped as too old before any new snapshot
 * leaves the editor waiting, Save off, until the next snapshot says.
 */
export type BlockSave = {
  /** What an edit is made from: the block as the editor opened it, or a new one as its create stored it. Null until that lands. */
  base: StatBlock | null;
  /** The draft of the create awaiting its answer. */
  pending: StatBlock | null;
  /** A create whose answer was lost before the view could say what it did. Nothing more is sent until a snapshot after `after` does. */
  unsure: { draft: StatBlock; after: number } | null;
  /** The last create sent: what the block holds if the view shows it later, whatever became of its answer. */
  created: StatBlock | null;
};

/** What the view holds of the block now. `snapshots` counts the snapshots this device has taken (store.ts). */
export type BlockLive = { stored: StatBlock | undefined; snapshots: number };

export type SaveIntent = { kind: "busy" } | { kind: "create" } | { kind: "update"; base: StatBlock };

export type SaveResult =
  /** The draft the editor holds is stored: it closes. */
  | { kind: "saved" }
  /** An older draft is stored and the base follows it. The editor stays open with the rest to save. */
  | { kind: "kept" }
  /** Not saved, in words for the editor's problem list. `retryInMs` keeps Save off that long. */
  | { kind: "problem"; text: string; retryInMs?: number }
  /** Waiting for a snapshot to say whether a lost create landed. */
  | { kind: "checking" };

export function openSave(existing: StatBlock | null): BlockSave {
  return { base: existing, pending: null, unsure: null, created: null };
}

/** True while a create waits on an answer or a snapshot, when the editor's fields and Save are held. */
export function saveHeld(save: BlockSave): boolean {
  return save.pending !== null || save.unsure !== null;
}

/**
 * What Save does. A create that the view shows has landed, whatever became
 * of its answer, so the base takes it and the draft is an edit of it.
 */
export function planSave(save: BlockSave, live: BlockLive): { save: BlockSave; intent: SaveIntent } {
  if (saveHeld(save)) return { save, intent: { kind: "busy" } };
  // Only the last create can have landed: each earlier one was refused or shown not to land before another was sent.
  const base = save.base ?? (live.stored ? (save.created ?? live.stored) : null);
  if (base === null) return { save, intent: { kind: "create" } };
  return { save: base === save.base ? save : { ...save, base }, intent: { kind: "update", base } };
}

/** The create of this draft went out: its answer is awaited. */
export function markSent(save: BlockSave, draft: StatBlock): BlockSave {
  return { ...save, pending: draft, created: draft };
}

/** The create's answer, judged against the draft the editor holds now. */
export function answerSave(
  save: BlockSave,
  answer: { answer: OpAnswer; refusal?: Pick<OpRefusal, "message">; cause?: UnknownCause },
  draft: StatBlock,
  live: BlockLive,
  list: string,
): { save: BlockSave; result: SaveResult } {
  const sent = save.pending;
  if (!sent) return { save, result: { kind: "kept" } };
  const idle = { ...save, pending: null };
  if (answer.answer === "taken") return stored(idle, sent, draft);
  if (answer.answer === "refused") {
    const outcome = blockSaveOutcome("refused", answer.refusal, list);
    return { save: idle, result: outcome.kind === "saved" ? { kind: "kept" } : outcome };
  }
  // Too old to send and dropped before any new snapshot: the view may still lack a create that committed.
  if (answer.cause === "expired") return { save: { ...idle, unsure: { draft: sent, after: live.snapshots } }, result: { kind: "checking" } };
  return judge(idle, sent, draft, live);
}

/** A snapshot arrived: a create whose answer was lost is judged by what the view now shows. */
export function settleSave(save: BlockSave, draft: StatBlock, live: BlockLive): { save: BlockSave; result: SaveResult | null } {
  const unsure = save.unsure;
  if (!unsure || live.snapshots <= unsure.after) return { save, result: null };
  return judge({ ...save, unsure: null }, unsure.draft, draft, live);
}

/**
 * Whether Save can no longer reach the block: a block that exists (opened,
 * or made by this editor) gone from the view, deleted or no longer the
 * viewer's, or for a new one, a character that is not there or not the
 * viewer's. Never while a create's answer is awaited, which says so itself.
 */
export function saveGone(save: BlockSave, live: BlockLive, characterYours: boolean): boolean {
  if (saveHeld(save)) return false;
  return save.base !== null ? live.stored === undefined : live.stored === undefined && !characterYours;
}

function stored(save: BlockSave, sent: StatBlock, draft: StatBlock): { save: BlockSave; result: SaveResult } {
  return { save: { ...save, base: sent }, result: stableStringify(sent) === stableStringify(draft) ? { kind: "saved" } : { kind: "kept" } };
}

/** A lost answer, read from the view: the create landed if the block is there. */
function judge(save: BlockSave, sent: StatBlock, draft: StatBlock, live: BlockLive): { save: BlockSave; result: SaveResult } {
  if (live.stored) return stored(save, sent, draft);
  return { save, result: { kind: "problem", text: "The connection dropped before this stat block was saved. Save it again." } };
}
