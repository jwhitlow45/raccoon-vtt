import { keys } from "../keys.ts";
import type { CompanionBlock, CustomMonster, SrdImage } from "../model.ts";
import type { MonsterPatch, OpOf } from "../protocol.ts";
import { gone, invalid, type Tx } from "./tx.ts";
import { ownEntry } from "../records.ts";

/**
 * The room's own stat blocks (design section 6). Tokens made from one are
 * independent copies that never point back, so a monster changes and goes
 * without touching anything on a scene.
 */
export function monsterCreate(tx: Tx, op: OpOf<"monster.create">): void {
  if (ownEntry(tx.state.monsters, op.monster.id)) throw invalid("monster already exists");
  tx.write(keys.monster(op.monster.id), { ...op.monster, rev: 0 });
}

/** A stat block with an edit's lines: a field left out stays, and null takes off one the block may lack. */
export function patchedLines<T extends CustomMonster | CompanionBlock>(block: T, patch: MonsterPatch): T {
  const next: T = { ...block };
  const { sizeAlt, xpInLair, defaultImage, ...lines } = patch;
  for (const [field, value] of Object.entries(lines)) {
    if (value !== undefined) (next as Record<string, unknown>)[field] = value;
  }
  if (sizeAlt === null) delete next.sizeAlt;
  else if (sizeAlt !== undefined) next.sizeAlt = sizeAlt;
  if (xpInLair === null) delete next.xpInLair;
  else if (xpInLair !== undefined) next.xpInLair = xpInLair;
  if (defaultImage === null) delete next.defaultImage;
  else if (defaultImage !== undefined) next.defaultImage = defaultImage;
  return next;
}

export function monsterUpdate(tx: Tx, op: OpOf<"monster.update">): void {
  const monster = ownEntry(tx.state.monsters, op.monsterId);
  if (!monster) throw gone("monster");
  tx.write(keys.monster(monster.id), patchedLines(monster, op.patch));
}

export function monsterDelete(tx: Tx, op: OpOf<"monster.delete">): void {
  if (!ownEntry(tx.state.monsters, op.monsterId)) throw gone("monster");
  tx.remove(keys.monster(op.monsterId));
}

/**
 * The image an SRD monster's new tokens start with. Tokens already placed
 * keep theirs: the DM applies a new image to them with token updates, so
 * each stays an independent copy. Clearing an image the monster does not
 * have changes nothing, so two DM devices clearing it at once both succeed.
 */
export function monsterSetSrdImage(tx: Tx, op: OpOf<"monster.setSrdImage">): void {
  const key = keys.srdImage(op.srdId);
  if (op.image === null) {
    if (ownEntry(tx.state.srdImages, op.srdId)) tx.remove(key);
    return;
  }
  const next: SrdImage = { id: op.srdId, rev: 0, image: op.image };
  tx.write(key, next);
}
