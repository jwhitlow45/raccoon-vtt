import { keys } from "../keys.ts";
import type { CompanionBlock } from "../model.ts";
import type { OpOf } from "../protocol.ts";
import { gone, invalid, type Tx } from "./tx.ts";
import { ownEntry } from "../records.ts";
import { patchedLines } from "./monsters.ts";
import { compareText } from "../order.ts";

/**
 * The stat blocks a character keeps for its companions
 * (docs/design/design-v1-companion-stat-blocks.md 3.3), kept as the room's own
 * monsters are. A companion links one through its actor's `blockId`, and
 * deleting a block writes no token: a link to a block that is gone reads as
 * deleted until someone attaches another or detaches (section 3.2 rule 4).
 */
export function companionBlockCreate(tx: Tx, op: OpOf<"companionBlock.create">): void {
  if (ownEntry(tx.state.companionBlocks, op.block.id)) throw invalid("that stat block already exists");
  tx.character(op.block.characterId);
  const block: CompanionBlock = { ...op.block, rev: 0 };
  tx.write(keys.companionBlock(block.id), block);
}

/** The changed lines. Its character and its SRD source never change. */
export function companionBlockUpdate(tx: Tx, op: OpOf<"companionBlock.update">): void {
  const block = ownEntry(tx.state.companionBlocks, op.blockId);
  if (!block) throw gone("stat block");
  tx.write(keys.companionBlock(block.id), patchedLines(block, op.patch));
}

export function companionBlockDelete(tx: Tx, op: OpOf<"companionBlock.delete">): void {
  if (!ownEntry(tx.state.companionBlocks, op.blockId)) throw gone("stat block");
  tx.remove(keys.companionBlock(op.blockId));
}

/** A deleted character's blocks, in id order so a replay writes the same keys in the same order. */
export function deleteCharacterBlocks(tx: Tx, characterId: string): void {
  const ids = Object.values(tx.state.companionBlocks)
    .filter((block) => block.characterId === characterId)
    .map((block) => block.id)
    .sort(compareText);
  for (const id of ids) tx.remove(keys.companionBlock(id));
}
