import type { StoreApi } from "zustand/vanilla";
import type { RoomState } from "#shared/model.ts";
import type { SaveOutcomeLedger } from "#shared/saveOutcomeContract.ts";
import { PRESS_AGAIN_MS } from "../../../lib/pressAgain.ts";
import type { RoomViewStore } from "../../../state/view.ts";
import type { ReceiptTracker } from "../useReceipt.ts";
import { APPLY_UNKNOWN, claim, claimWords, heardOf, patchRoll, rollApplied, standing, toldOf, without, wordsOnLanding, type Applies, type Landed, type RollApplied, type SaveLanding, type Told } from "../apply.ts";
import { holderOf, tagKey } from "../targets.ts";
import type { Page } from "./chain.ts";
import type { RowOutcome } from "./plan.ts";

/*
 * A group save's outcome and the one landing a roll gets per creature
 * (docs/design/design-v1-roll-clarity.md C8). The page sends one outcome
 * for everyone, so it asks the damage roll's record about all of them at
 * once: free, it takes them and sends, and with any already hit it sends
 * nothing and says so. What became of the outcome then comes from its
 * receipt and from the room's confirmed record of it, so an Undo takes back
 * exactly what this outcome landed and a Redo puts it back, with the panel
 * open or closed.
 */

/**
 * The page's damage roll as its record knows it, or null for a typed total
 * and a roll still on its way, which nothing here can have applied. Its tag
 * and its roller give it, `me` or the asker for a roll an ask brought, so an
 * ask for saves that comes after the roll's lines left the live log still
 * finds what a chip, a toast's button or an entry did. Null too for an
 * ask's roll in an older draft that names no roller, which asks nothing
 * rather than about another member's roll.
 */
export function damageRollKey(page: Pick<Page, "damage" | "cast">, me: string): string | null {
  const damage = page.damage;
  if (damage?.state !== "committed") return null;
  const by = damage.imported ? (damage.by ?? page.cast?.ask.by) : me;
  return by === undefined ? null : tagKey(by, damage.tag);
}

/** The creatures a plan deals damage to, by the rows it was built from. One that was skipped, or takes nothing, is left out and keeps its free chip. */
export function damagedBy(page: Pick<Page, "rows">, plan: NonNullable<Page["plan"]>, view: Pick<RoomState, "tokens">, outcomeOf: (row: Page["rows"][number]) => Pick<RowOutcome, "amount">): Landed[] {
  const out: Landed[] = [];
  for (const { target } of plan.targets) {
    const token = "tokenId" in target && target.tokenId !== undefined ? view.tokens[target.tokenId] : undefined;
    const row = token ? page.rows.find((r) => r.holder === holderOf(token)) : undefined;
    if (token && row && outcomeOf({ ...row, tokenId: token.id, target: { tokenId: token.id } }).amount > 0) out.push({ holder: row.holder, name: row.name, tokenId: token.id });
  }
  return out;
}

/** What the last Apply said, for the choices it was pressed on (`about`), and what it said of each creature, for which the next one is a go-ahead (apply.ts Told). */
export type SaveAsk = { words: string; at: number; about: string; covers: Told };

/**
 * An outcome's choices as one string, for the words about them: the save
 * itself, since another one with the same roll never hears them, the whole
 * op as Apply would send it, so a choice added to the op later is in it
 * too, the damage roll it came from, and the marks, which can change with
 * nothing in the op, as with a pass that a typed amount overrides.
 */
export function choicesOf(page: Pick<Page, "id" | "damage" | "rows" | "states">, op: NonNullable<Page["plan"]> | null): string {
  return JSON.stringify([page.id, page.damage?.tag ?? null, page.rows.map((r) => [r.holder, page.states[r.holder]?.mark ?? null]), op]);
}

/** The words for these choices now: once any of them changes, they go for good, and the go-ahead with them. */
export function askFor(ask: SaveAsk | null, about: string): SaveAsk | null {
  return ask !== null && ask.about === about ? ask : null;
}

/**
 * The outcome's question, asked before it sends. Null means go: every
 * creature it damages is taken for `plan`. Otherwise nothing is sent and
 * the page says these words, and the next Apply sends the whole outcome
 * while every creature still stands as they said.
 * A press just after them is the press that asked.
 */
export function askOutcome(applies: StoreApi<Applies>, by: { key: string; plan: string; id: string; to: readonly Landed[]; about: string; at: number }, was: SaveAsk | null): SaveAsk | null {
  const ask = askFor(was, by.about);
  if (ask !== null && by.at - ask.at < PRESS_AGAIN_MS) return ask;
  const holders = by.to.map((t) => t.holder);
  if (holders.length === 0) return null;
  const claimed = claim(applies, by.key, holders, "save", ask?.covers);
  if (claimed.free.length === holders.length) {
    applies.setState((s) => ({ outcomes: { ...s.outcomes, [by.plan]: { id: by.id, key: by.key, to: by.to.map((t) => ({ ...t, by: by.plan })), phase: "waits" } } }));
    return null;
  }
  const roll = rollApplied(applies, by.key);
  const said = standing(roll, holders);
  const nameOf = (holder: string) => by.to.find((t) => t.holder === holder)!.name;
  const kept = [...said.landed, ...said.going, ...said.lost];
  const skip = kept.length === 1 ? nameOf(kept[0]!) : "them";
  return { words: `${claimWords(said, nameOf).join(" ")} Press Apply again to send it anyway, or Skip ${skip}.`, at: by.at, about: by.about, covers: toldOf(roll, kept) };
}

/**
 * One outcome's landings after what is now known of it. Each step undoes
 * only what this outcome wrote before, so a creature a chip or an entry
 * also hit stays recorded. A refused outcome is forgotten, and an undone
 * one is kept for its Redo.
 */
export function moveOutcome(applies: StoreApi<Applies>, plan: string, phase: SaveLanding["phase"] | "refused"): void {
  const outcome = applies.getState().outcomes?.[plan];
  if (!outcome || outcome.phase === phase) return;
  const holders = outcome.to.map((t) => t.holder);
  const roll = rollApplied(applies, outcome.key);
  const lost = roll.lost?.filter((l) => l.by !== plan) ?? [];
  const next: Partial<RollApplied> = {
    applied: roll.applied.filter((a) => a.by !== plan),
    waits: outcome.phase === "waits" ? without(roll.waits, holders) : roll.waits,
    lost: lost.length > 0 ? lost : undefined,
  };
  if (phase === "landed") Object.assign(next, wordsOnLanding(roll), { applied: [...next.applied!, ...outcome.to] });
  if (phase === "landed" || phase === "lost" || phase === "refused") next.news = heardOf(roll, holders);
  if (phase === "waits") next.waits = [...(next.waits ?? []), ...holders];
  if (phase === "lost") Object.assign(next, { again: undefined, said: APPLY_UNKNOWN, lost: [...lost, ...holders.map((holder) => ({ holder, by: plan }))] });
  patchRoll(applies, outcome.key, next);
  applies.setState((s) => {
    const { [plan]: was, ...others } = s.outcomes ?? {};
    return { outcomes: phase === "refused" || !was ? others : { ...others, [plan]: { ...was, phase } } };
  });
}

/**
 * Follows every outcome this page sent: the room's confirmed record of it
 * where it names this plan, else its receipt. The record comes first, since
 * a receipt still reads committed after an Undo. Bound for the room rather
 * than the page, so an Undo after the save is closed counts too. Returns
 * what stops it.
 */
export function followOutcomes(on: { applies: StoreApi<Applies>; room: Pick<RoomViewStore, "getState" | "subscribe">; receipts: Pick<ReceiptTracker, "state" | "subscribe"> }): () => void {
  const update = () => {
    const outcomes = on.applies.getState().outcomes;
    if (!outcomes) return;
    const confirmed = on.room.getState().confirmed as { saveOutcomes?: SaveOutcomeLedger } | null | undefined;
    for (const [plan, outcome] of Object.entries(outcomes)) {
      const record = confirmed?.saveOutcomes?.[outcome.id];
      const receipt = on.receipts.state(plan)?.state;
      if (record?.plan === plan) moveOutcome(on.applies, plan, record.state === "applied" ? "landed" : "undone");
      else if (outcome.phase === "waits" || outcome.phase === "lost") {
        if (receipt === "committed") moveOutcome(on.applies, plan, "landed");
        else if (receipt === "refused") moveOutcome(on.applies, plan, "refused");
        else if (receipt === "unknown") moveOutcome(on.applies, plan, "lost");
        // Apply again after a lost answer sends the same plan, which the server takes at most once.
        else if (receipt === "sending") moveOutcome(on.applies, plan, "waits");
      }
    }
  };
  const stops = [on.room.subscribe(update), on.receipts.subscribe(update)];
  update();
  return () => stops.forEach((stop) => stop());
}
