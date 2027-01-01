import { creatureSeen } from "#shared/landings.ts";
import { nonnegativeDamageParts } from "#shared/rules/typedDamage.ts";
import { LIMITS, serializedBytes } from "#shared/limits.ts";
import { lineNumber } from "#shared/logRings.ts";
import type { LogEntry, RoomState } from "#shared/model.ts";
import type { Op, OpOf } from "#shared/protocol.ts";
import { applyOp } from "#shared/reducer.ts";
import type { OnRemint } from "../../../state/types.ts";
import { APPLY_OLD, appliedNow, askAbout, onTheWay, standing, typedParts, type ApplyEnv, type Ask, type Claim, type Told } from "../apply.ts";
import { rollHits, rollLine, type RollHits } from "../roomLandings.ts";
import type { ReceiptTracker } from "../useReceipt.ts";
import { openRequests, type Page } from "./chain.ts";
import { amountsOf } from "./plan.ts";
import { prepareSave, type SaveAuthority, type SaveSession } from "./reopen.ts";

/*
 * A group save's outcome and the one landing a roll gets per creature
 * (docs/design/design-v1-one-roll-once.md 1.6). The page sends one outcome
 * for everyone, so it asks about all of them at once, and the room takes it
 * whole or not at all. Whom it would hit is worked out by the room's own
 * reducer, so a save passed for nothing asks nothing, and a hit that
 * defenses take to 0 does.
 */

/**
 * The roll whose damage the page applies, or null for a typed amount and a
 * roll still on its way, which name none. Its tag and its roller find it,
 * `me` or the asker for a roll an ask brought. It has no batch once its line
 * left the live log, and is then too old to check. Null too for an ask's roll in an older draft that
 * names no roller, which asks nothing rather than about another member's
 * roll.
 */
export function damageRoll(page: Pick<Page, "damage" | "cast">, me: string, log: readonly LogEntry[]): { batch?: string } | null {
  const damage = page.damage;
  if (damage?.state !== "committed") return null;
  const by = damage.imported ? (damage.by ?? page.cast?.ask.by) : me;
  if (by === undefined) return null;
  const line = log.find(({ data }) => data?.type === "dice" && data.by === by && data.tag === damage.tag)?.data;
  return line?.type === "dice" && line.batch !== undefined ? { batch: line.batch } : {};
}

/** The creatures an outcome writes an HP line on as the room stands, by the name its landings there would have. None where the room would refuse it for something else. Without its page, whose record the room alone keeps. */
function hitBy(room: RoomState, me: string, { page: _page, ...op }: NonNullable<Page["plan"]>): string[] {
  const dry = applyOp(room, op as Op, { memberId: me, role: "dm" }, { seq: lineNumber(room.log.at(-1)?.id ?? "0:0") + 1, at: new Date().toISOString() });
  return dry.ok ? [...new Set(dry.log.flatMap(({ data }) => (data?.type === "hp" ? [creatureSeen(room.tokens, data)] : [])))] : [];
}

/**
 * What the page's foot says of creatures its roll is on already, for the
 * page as it stood (`page`). The next Apply is the go-ahead for them while
 * nothing on the page changed. `at` is when the words came, on the page's
 * clock, so a press just after them is the press that asked.
 */
export type SaveAsk = Ask & { page: Page; at: number };

/** The foot's words, whose go-ahead also covers what the last words told of. */
function worded(applied: RollHits, rows: Page["rows"], left: Omit<Claim, "free">, last: Told | null): Ask | null {
  const nameOf = (holder: string) => rows.find((row) => row.holder === holder)?.name ?? "a creature";
  const ask = askAbout(applied, left, nameOf);
  if (!ask?.told) return ask;
  const named = [...left.landed, ...left.going, ...left.lost];
  return {
    words: `${ask.words} Press Apply again to send it anyway, or Skip ${named.length === 1 ? nameOf(named[0]!) : "them"}.`,
    told: { ids: [...(last?.ids ?? []), ...ask.told.ids], bare: [...(last?.bare ?? []), ...ask.told.bare] },
  };
}

/** Of the whole save, which goes as one: what its roll came to, as Damage takes it typed, for a resistance to count. */
function tooOld(page: Pick<Page, "outcome" | "damage" | "fill">): Ask {
  const amounts = nonnegativeDamageParts(amountsOf(page, page.fill?.damageType) ?? []);
  const typed = typedParts(amounts);
  // Damage takes no 0, and empty it leaves the conditions to apply.
  if (amounts.length > 0 && typed === "") return { words: `${APPLY_OLD} It came to 0${page.outcome.conditions.length > 0 ? ". To apply the rest, clear Damage." : ", so there is nothing to apply."}`, told: null };
  return { words: `${APPLY_OLD} To apply it, type ${typed || "the amount"} in Damage. Skip anyone it already hit.`, told: null };
}

/**
 * The outcome as it goes out, citing its roll and the landings on the
 * creatures it hits that the last words told of (`last`), or the question
 * that comes first. One whose roll is too old to check never goes.
 */
function citedOutcome(env: Pick<ApplyEnv, "room" | "applies">, room: RoomState, me: string, page: Page, op: OpOf<"actor.outcome">, last: Told | null): OpOf<"actor.outcome"> | Ask {
  const roll = damageRoll(page, me, room.log);
  if (roll === null) return op;
  const { batch } = roll;
  const line = rollLine(room, batch);
  if (batch === undefined || line === undefined) return tooOld(page);
  const cites = { ...op, roll: line };
  const hit = hitBy(room, me, cites);
  const left = standing(env, batch, hit, last ?? undefined);
  const told = [...rollHits(room, batch)].flatMap(([holder, ids]) => (hit.includes(holder) ? ids.filter((id) => last?.ids.includes(id)) : []));
  return worded(appliedNow(env, batch), page.rows, left, last) ?? { ...cites, landed: told };
}

/**
 * A press on Apply, with the outcome the page would send and what the last
 * words told of: the question that comes first, why nothing goes, or the
 * page with its checkpoint and its outcome on the way (reopen.ts prepareSave).
 */
export function pressApply(env: Pick<ApplyEnv, "room" | "applies">, room: RoomState, me: string, session: SaveSession, op: NonNullable<Page["plan"]>, authority: SaveAuthority, last: Told | null): { ask: Ask } | { error: string } | (SaveSession & { outcome: NonNullable<Page["plan"]> }) {
  const cited = citedOutcome(env, room, me, session.page, op, last);
  if ("words" in cited) return { ask: cited };
  const { page, reopen, error, send } = prepareSave(session, { ...op, ...cited }, authority);
  const outcome = send[0]?.op;
  if (error !== undefined || !outcome) return { error: error ?? "Nothing would change." };
  return serializedBytes(outcome) > LIMITS.outcomeOpBytes ? { error: "That outcome is too large. Use fewer creatures or conditions." } : { page, reopen, outcome };
}

/** Sends an outcome, tagged by its plan (doc 1 1.2), so its receipt settles it. Until the answer its roll is on its way, on every surface, to the creatures it hits. */
export function sendOutcome(env: ApplyEnv, me: string, page: Page, op: NonNullable<Page["plan"]>, receipts: Pick<ReceiptTracker, "sending" | "answer">, onRemint?: OnRemint): void {
  const room = env.room().confirmed as RoomState | null | undefined;
  const batch = op.roll !== undefined && room ? damageRoll(page, me, room.log)?.batch : undefined;
  const settle = batch !== undefined && room ? onTheWay(env, batch, hitBy(room, me, op), "apply") : undefined;
  receipts.sending(op.plan, 0);
  const n = env.actions.dispatch(op, {
    quiet: true,
    onAnswer: (answer, refusal, cause) => {
      settle?.(() => answer);
      receipts.answer(op.plan, 0, answer, refusal, cause);
    },
    ...(onRemint ? { onRemint } : {}),
  });
  if (n !== null) return;
  settle?.(() => "refused");
  receipts.answer(op.plan, 0, "refused", { code: "invalid", message: "Not sent.", text: "Not sent." });
}

/**
 * The question after the room refused an outcome whose roll it had landed
 * already, or could no longer check, which names whom it met by `ids`. A
 * refusal read from a receipt names nobody, and then it is every creature of
 * the outcome that the roll is on. Null for any other refusal, and where an
 * Undo came with it and nobody is left to ask about.
 */
export function refusedOutcome(room: RoomState, me: string, sent: Page, old: boolean, ids: readonly string[] | undefined): Ask | null {
  if (old) return tooOld(sent);
  const roll = damageRoll(sent, me, room.log);
  if (roll === null || !sent.plan) return null;
  const names = sent.plan.targets.map(({ target }) => creatureSeen(room.tokens, target));
  const hits = rollHits(room, roll.batch);
  const landed = [...hits].flatMap(([holder, on]) => (names.includes(holder) && (!ids || on.some((id) => ids.includes(id))) ? [holder] : []));
  return worded(hits, sent.rows, { landed, going: [], lost: [] }, { ids: sent.plan.landed ?? [], bare: [] });
}

/** What the outcome would name beside its creatures as the room stands, for its size (plan.ts pageBound): its roll, every landing of it on a row, and the requests it closes. */
export function namedBeside(room: RoomState, me: string, page: Page, rows: Page["rows"]): Pick<OpOf<"actor.outcome">, "roll" | "landed" | "closes"> {
  const batch = damageRoll(page, me, room.log)?.batch;
  const line = rollLine(room, batch);
  const closes = openRequests(page, room.rolls);
  const landed = [...rollHits(room, batch)].flatMap(([holder, ids]) => (rows.some((row) => row.holder === holder) ? ids : []));
  return { ...(line !== undefined ? { roll: line, landed } : {}), ...(closes.length > 0 ? { closes } : {}) };
}

/**
 * The page with what its Apply did to each creature's HP, read from the
 * lines its op left: the amounts a row shows from then on. They are kept
 * with the page and its checkpoint, since the log lets the lines go after a
 * while, and an Undo's Redo writes none. Only an answer this page can still
 * read whole is taken: the op it sent, and a log that reaches back past it.
 */
export function withTook(session: SaveSession, room: Pick<RoomState, "log" | "tokens" | "saveOutcomes">): SaveSession {
  const { page, reopen } = session;
  const record = reopen?.tracking ? room.saveOutcomes?.[reopen.tracking.id] : undefined;
  const sent = page.plan?.page;
  if (page.phase !== "applied" || page.took || !reopen?.beforeApply || !sent || record?.revision !== sent.expectRevision + 1) return session;
  if (room.log[0] === undefined || lineNumber(room.log[0].id) >= record.seq) return session;
  const took: Record<string, number> = {};
  for (const { id, data } of room.log) {
    if (lineNumber(id) !== record.seq || data?.type !== "hp" || !data.amount) continue;
    const row = page.rows.find((r) => r.tokenId === data.tokenId || r.holder === creatureSeen(room.tokens, data));
    if (row) took[row.holder] = data.amount;
  }
  return {
    page: { ...page, took, ...(page.hurt === undefined ? {} : { hurt: Object.keys(took).length }) },
    reopen: { ...reopen, beforeApply: { ...reopen.beforeApply, choices: { ...reopen.beforeApply.choices, took } } },
  };
}
