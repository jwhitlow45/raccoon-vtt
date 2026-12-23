import type { Actor } from "#shared/model.ts";
import type { HpChange } from "#shared/protocol.ts";

/*
 * Raising a creature's Max HP by hand. The maximum alone cannot say what
 * its HP should be now: a full creature that got tougher is still full, and
 * one hurt in a fight is still hurt. So a raise asks, and nothing is sent
 * while the question stands. One that goes away unanswered sends the
 * maximum alone, which leaves HP as it is (MaxHpChoice.tsx).
 */

type HpActor = { hp?: Pick<Actor["hp"], "cur" | "max">; life?: Actor["life"] };

/**
 * A raise that asks. `suggests` is the answer drawn in color: `fill` where HP
 * was full, `keep` where it was not, and `none` for a creature with no HP
 * yet, which has none to keep.
 */
export type MaxRaise = { suggests: "fill" | "keep" | "none"; from: number; to: number; cur: number };

/**
 * What a new maximum asks about this creature's HP, or null where it asks
 * nothing and is sent alone: a lower or equal one, and any for a creature
 * at 0 HP or no longer alive, since filling that one would bring it back,
 * which only a heal may do.
 */
export function maxRaise(actor: HpActor | undefined, to: number): MaxRaise | null {
  const hp = actor?.hp;
  if (!hp || (actor.life ?? "alive") !== "alive" || to <= hp.max) return null;
  const { cur, max: from } = hp;
  if (from === 0) return { suggests: "none", from, to, cur };
  if (cur <= 0) return null;
  return { suggests: cur >= from ? "fill" : "keep", from, to, cur };
}

/** What the row over the choice says. */
export function raiseWords(raise: MaxRaise): string {
  const change = `Max HP goes from ${raise.from} to ${raise.to}.`;
  if (raise.suggests === "none") return change;
  return `${change} ${raise.suggests === "fill" ? "HP was full." : `HP is ${raise.cur}.`}`;
}

/** The one change an answer sends. The maximum alone leaves current HP as it is. */
export function raiseChange(answer: "fill" | "keep", to: number): HpChange {
  return answer === "fill" ? { kind: "set", max: to, cur: to } : { kind: "set", max: to };
}

/**
 * The question a commit opened: the maximum it asks for, and the stored one
 * it was asked of. `n` numbers the questions, so each opens afresh.
 */
export type RaiseAsked = { n: number; from: number; to: number; by: "key" | "blur" };

/**
 * What an open question asks now, or null once it no longer stands: the
 * stored maximum changed elsewhere, or the creature went down. Current HP
 * may change under it, and the words follow.
 */
export function stillAsks(asked: RaiseAsked, actor: HpActor | undefined): MaxRaise | null {
  return actor?.hp?.max === asked.from ? maxRaise(actor, asked.to) : null;
}
