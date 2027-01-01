import { useEffect, useRef } from "react";
import type { LogEntry } from "#shared/model.ts";
import { labelsOf } from "../../state/labels.ts";
import type { OpAnswer, RoomActions } from "../../state/types.ts";
import { useRoomStore, useRoomUi, useRoomView, type RoomViewStore } from "../../state/view.ts";
import { arrivals } from "../areas/reminders.ts";
import { useConfirmedSeq } from "../encounter/hooks.ts";
import { creatureName } from "../log/format.ts";
import { ownsCharacter } from "./access.ts";

/** "Bree finished a Long Rest." or "3 characters finished a Long Rest.", as the DM who rested them, every other DM and their players read it. */
export const restedText = (names: readonly string[]): string => `${names.length === 1 ? names[0]! : `${names.length} characters`} finished a Long Rest.`;

/** How soon after one line of a Long Rest the next one is still of the same rest. The party's goes as one op a character, which one page sends at once. */
export const REST_TOGETHER_MS = 1_000;

/** The characters each page is resting itself, whose own toast says what came of it. No line says who sent it. */
const restingHere = new WeakMap<object, Set<string>>();

/** Keeps a page's own Long Rest, of the party or of one character, out of its news, until each character's line is in or a moment after its answer. */
export function restsHere(store: object, ids: readonly string[]): { answered(id: string, answer: OpAnswer): void } {
  const here = restingHere.get(store) ?? new Set();
  restingHere.set(store, here);
  for (const id of ids) here.add(id);
  return {
    answered(id, answer) {
      if (answer === "taken") setTimeout(() => here.delete(id), REST_TOGETHER_MS);
      else here.delete(id);
    },
  };
}

/** A page's dispatch for one creature's rest, whose own toast says what came of it (restCard.ts). */
export function dispatchRest(store: Pick<RoomViewStore, "getState">, dispatch: RoomActions["dispatch"]): RoomActions["dispatch"] {
  return (op, opts) => {
    if (op.t !== "actor.rest" || op.kind !== "long") return dispatch(op, opts);
    const token = "tokenId" in op.target ? store.getState().view?.tokens[op.target.tokenId] : undefined;
    const id = "characterId" in op.target ? op.target.characterId : token && "ref" in token.actor ? token.actor.ref : undefined;
    if (id === undefined) return dispatch(op, opts);
    const own = restsHere(store, [id]);
    const sent = dispatch(op, {
      ...opts,
      onAnswer(answer, ...rest) {
        own.answered(id, answer);
        opts?.onAnswer?.(answer, ...rest);
      },
    });
    if (sent === null) own.answered(id, "refused");
    return sent;
  };
}

/**
 * What the lines of a moment tell of the party's Long Rest, or null. No
 * line says that the whole party rested: several characters who finish at
 * once did, and so did one beside the clock's own line of a Long Rest. One
 * character alone is the DM's for that sheet, which the log keeps, but for
 * a player whose own it is (`mine`): this page did not rest it, so somebody
 * else did. It reads the viewer's own copy of the lines, so a creature they
 * don't see resting is not counted.
 */
export function partyRestNews(lines: readonly LogEntry[], nameOf: (ref: { tokenId?: string; characterId?: string }) => string, mine = false): string | null {
  const rested = new Map<string, string>();
  let clock = false;
  for (const { kind, data } of lines) {
    if (kind !== "event") continue;
    if (data?.type === "clock" && data.why === "longRest") clock = true;
    if (data?.type === "rest" && data.kind === "long") rested.set(data.characterId ?? data.tokenId ?? "", nameOf(data));
  }
  return rested.size > 1 || (rested.size === 1 && (clock || mine)) ? restedText([...rested.values()]) : null;
}

/**
 * Tells that the party finished a Long Rest, since sheets change with no
 * other word: each player with a character among those who rested, and each
 * DM but the one who pressed Finish. `hidden` while the log is on screen,
 * whose lines say it.
 */
export function usePartyRestNews(hidden: boolean): void {
  const log = useRoomView((s) => s.view?.log);
  const confirmedSeq = useConfirmedSeq();
  const ui = useRoomUi();
  const store = useRoomStore();
  const seen = useRef<Set<string> | null>(null);
  const held = useRef<{ lines: LogEntry[]; timer?: ReturnType<typeof setTimeout> }>({ lines: [] });
  const logShown = useRef(hidden);
  logShown.current = hidden;
  useEffect(() => {
    const now = held.current;
    return () => clearTimeout(now.timer);
  }, []);
  useEffect(() => {
    if (!log) return;
    const { seen: next, fresh } = arrivals(seen.current, log, confirmedSeq);
    seen.current = next;
    const lines = fresh.filter(({ data }) => (data?.type === "rest" && data.kind === "long") || (data?.type === "clock" && data.why === "longRest"));
    const here = restingHere.get(store);
    const others = lines.filter(({ data }) => !(data?.type === "rest" && data.characterId !== undefined && here?.delete(data.characterId)));
    if (others.length === 0) return;
    held.current.lines.push(...others);
    clearTimeout(held.current.timer);
    held.current.timer = setTimeout(() => {
      const told = held.current.lines.splice(0);
      const s = store.getState();
      if (!s.view || !s.you || logShown.current) return;
      const { view, you } = s;
      const isMine = ({ data }: LogEntry) => {
        const character = data?.type === "rest" && data.characterId !== undefined ? view.characters[data.characterId] : undefined;
        return character !== undefined && ownsCharacter(you.memberId, character);
      };
      const player = you.role !== "dm";
      if (player && !told.some(isMine)) return;
      const names = { ...s.view, tokenLabels: labelsOf(s) };
      const text = partyRestNews(told, (ref) => creatureName(names, ref), player);
      if (text !== null) ui.notify(text, "info", undefined, undefined, true);
    }, REST_TOGETHER_MS);
  }, [log, confirmedSeq, ui, store]);
}
