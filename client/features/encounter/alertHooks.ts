import { useEffect, useMemo, useRef, useState } from "react";
import type { Effect } from "#shared/model.ts";
import { idle } from "../../lib/idle.ts";
import { effectChip } from "../../lib/tokenView.ts";
import { usePreview } from "../dm/previewContext.ts";
import { useRoomStore, useRoomView } from "../../state/view.ts";
import { useAnnounceTurn } from "./alerts.ts";
import { checksAgain, checksKey, keepChecks, loadChecks } from "./checksKept.ts";
import { useConfirmedSeq, useRowFacts, useSortedEntries, useTurnTimer, useYou } from "./hooks.ts";
import {
  concentrationCheck,
  entryName,
  expiryNotice,
  lineTarget,
  openChecks,
  playerOwnedEntry,
  type ConcentrationPrompt,
} from "./logic.ts";
import { lineNumber } from "#shared/logRings.ts";
import { labelsOf } from "../../state/labels.ts";

const NOTICE_MS = 6_000;
const MAX_NOTICES = 3;
/** The longest a page that opens keeps its checks waiting for the map. */
const OPENING_MS = 1_000;

// ---------------------------------------------------------------- alerts

type Notice = { id: string; text: string; suffix?: string; key?: Effect["key"] };

/**
 * The turn timer's nudge (timer.ts): when time runs out, the device of
 * whoever acts, a player for their own creature or the DM for the ones no
 * player owns, vibrates or chimes like the turn notice and says so. Once
 * per turn, and it never ends the turn. A page opened after time ran out
 * stays quiet, as the notice does on a reload.
 */
export function useTimeUp(): { text: string | null; key: string; dismiss(): void } {
  const store = useRoomStore();
  const timer = useTurnTimer();
  const you = useYou();
  const facts = useRowFacts();
  const entries = useSortedEntries();
  const activeEntryId = useRoomView((s) => s.view?.encounter?.activeEntryId ?? null);
  const round = useRoomView((s) => s.view?.encounter?.round ?? 0);
  const active = entries.find((e) => e.id === activeEntryId);
  const answers = active !== undefined && (you.role === "player" ? facts.mine(active) : !playerOwnedEntry(facts.view, active));
  const key = `${round}:${activeEntryId ?? ""}`;
  const [shown, setShown] = useState<{ key: string; text: string } | null>(null);
  const handled = useRef<string | null>(null);
  const announceTurn = useAnnounceTurn();
  const over = timer?.over ?? false;
  const left = timer?.left ?? null;
  useEffect(() => {
    if (!active || !answers || !over || handled.current === key) return;
    handled.current = key;
    // Long past the end already: the page opened late, so it stays quiet.
    if (left !== null && left < -5) return;
    announceTurn();
    const who = you.role === "player" ? "your turn" : `${entryName(facts.view, active, labelsOf(store.getState()))}'s turn`;
    setShown({ key, text: `Time is up for ${who}.` });
  }, [active, answers, over, left, key, you.role, facts.view, announceTurn]);
  return { text: shown && shown.key === key ? shown.text : null, key: `timeUp:${key}`, dismiss: () => setShown(null) };
}

/**
 * Concentration checks and expiry notices, from the log (design 9.5 and
 * 9.6). A check's line says whether it still waits for this viewer, so a
 * page shows those that stand as it opens (logic.ts openChecks). Of the
 * notices, and of checks from before change format 80, whose lines can't
 * say it, only entries that arrive while the page is open count: the log a
 * snapshot carries is history, and the Log panel shows it, except the older
 * checks this tab still had open before a reload (checksKept.ts). A turn's
 * prompts come from its turn record instead (combat/alerts.ts), so a
 * reload or a second device shows the same cards.
 */
export function useLogAlerts() {
  const store = useRoomStore();
  const log = useRoomView((s) => s.view?.log);
  const confirmedSeq = useConfirmedSeq();
  const you = useYou();
  const facts = useRowFacts();
  const factsRef = useRef(facts);
  factsRef.current = facts;
  const seen = useRef<Set<string> | null>(null);
  /**
   * The lines of the checks this device has seen come in, whoever is asked them, of use for those that can't say themselves whether
   * they wait. One that was answered or no longer stands stays, since an Undo or a Redo brings it back, and so does one asked of
   * somebody else, since its creature may change hands.
   */
  const [checks, setChecks] = useState<string[]>([]);
  // Ten cards take longer to lay out than the room does, so those that stand as the page opens come once it has drawn the map. One asked since comes at once.
  const [drawn, setDrawn] = useState(false);
  const loaded = log !== undefined;
  const openedAt = useRef<number | null>(null);
  // The newest line too, since a preview as a player knows no confirmed sequence.
  if (loaded) openedAt.current ??= Math.min(confirmedSeq, lineNumber(log.at(-1)?.id ?? "") || 0);
  useEffect(() => (loaded ? idle(() => setDrawn(true), OPENING_MS) : undefined), [loaded]);
  const asked = useMemo(() => JSON.stringify(openChecks(checks, facts.view, log ?? [], you, confirmedSeq).filter((check) => drawn || lineNumber(check.logId) > openedAt.current!)), [drawn, checks, facts.view, log, you, confirmedSeq]);
  // Keyed on what they ask, not the view, for the column's alerts (FightAlerts).
  const prompts = useMemo(() => JSON.parse(asked) as ConcentrationPrompt[], [asked]);
  const [notices, setNotices] = useState<Notice[]>([]);
  const told = useRef(0);
  const roomId = useRoomView((s) => s.roomId);
  // As for a handout, a preview keeps nothing for the tab, or the next look as this player would open with the last one's checks.
  const preview = usePreview();
  const keptKey = roomId && !preview ? checksKey(roomId, you.memberId) : null;
  const read = useRef("0:0");
  // Checks on their way into `checks`, which the first write after they are found holds too.
  const found = useRef<string[]>([]);

  useEffect(() => {
    if (!log) return;
    const confirmed = log.filter((e) => (lineNumber(e.id) || 0) <= confirmedSeq);
    read.current = confirmed.at(-1)?.id ?? read.current;
    if (!seen.current) {
      seen.current = new Set(confirmed.map((e) => e.id));
      const again = checksAgain(confirmed, loadChecks(keptKey)).map((check) => check.logId);
      found.current = again;
      if (again.length > 0) setChecks(again);
      return;
    }
    const fresh = confirmed.filter((e) => !seen.current!.has(e.id));
    // The state keeps the newest 200 entries, so the seen set never needs more than those.
    seen.current = new Set(confirmed.map((e) => e.id));
    if (fresh.length === 0) return;
    const view = factsRef.current.view;
    const newChecks: string[] = [];
    const newNotices: Notice[] = [];
    for (const entry of fresh) {
      const check = concentrationCheck(entry);
      if (check) newChecks.push(check.logId);
      const expiry = expiryNotice(entry);
      if (expiry) {
        const who = entryName(view, lineTarget(view, expiry.about), labelsOf(store.getState()));
        const what = effectChip({ key: expiry.key, ...(expiry.spell !== undefined ? { spell: expiry.spell } : {}) }).label;
        newNotices.push({ id: entry.id, text: `${what} ended on ${who}.`, key: expiry.key });
      }
    }
    found.current = newChecks;
    if (newChecks.length > 0) setChecks((held) => [...held, ...newChecks]);
    if (newNotices.length > 0) setNotices((n) => [...n, ...newNotices].slice(-MAX_NOTICES));
  }, [log, confirmedSeq, keptKey]);

  // After the effect above, which reads what the tab kept before this writes over it.
  useEffect(() => {
    if (!seen.current) return;
    keepChecks(keptKey, { read: read.current, open: [...checks, ...found.current] });
    found.current = [];
  }, [checks, log, confirmedSeq, keptKey]);

  // A check goes with its line.
  useEffect(() => {
    if (checks.some((id) => !seen.current?.has(id))) setChecks((held) => held.filter((id) => seen.current?.has(id)));
  }, [checks, log, confirmedSeq]);

  useEffect(() => {
    if (notices.length === 0) return;
    const t = setTimeout(() => setNotices((n) => n.slice(1)), NOTICE_MS);
    return () => clearTimeout(t);
  }, [notices]);

  return {
    prompts,
    notices,
    dismissNotice: (id: string) => setNotices((n) => n.filter((x) => x.id !== id)),
    /** A card's roll that decided it, told as a notice since the card goes with it. */
    notify: (text: string, suffix?: string) => setNotices((n) => [...n, { id: `told:${++told.current}`, text, suffix }].slice(-MAX_NOTICES)),
  };
}
