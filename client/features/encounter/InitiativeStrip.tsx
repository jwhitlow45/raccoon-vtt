import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type Ref } from "react";
import { createPortal } from "react-dom";
import { useStore } from "zustand";
import { createStore } from "zustand/vanilla";
import type { InitEntry } from "#shared/model.ts";
import { CutName } from "../../components/CutName.tsx";
import { Icon } from "../../components/Icon.tsx";
import { wear } from "../../components/kinds/look.ts";
import { atTheEnd, SIGNS } from "../../components/kinds/signs.ts";
import { useBoardFontEpoch } from "../../canvas/boardFont.ts";
import { measureWords } from "../../canvas/measureText.ts";
import { useModalSlot } from "../../pages/modalSlot.tsx";
import { ON_BOARD, ON_BOARD_STYLE, theme } from "../../lib/theme.ts";
import { VISUALLY_HIDDEN } from "../../lib/a11y.ts";
import type { Label, Labels } from "../../lib/labels.ts";
import { useLayoutSize } from "../device/layout.ts";
import { scopeSlot, useRoomScope, useScoped } from "../../state/scope.ts";
import { panelView } from "../../state/panels.ts";
import { useRoomActions, useRoomStore, useRoomUi, useRoomView } from "../../state/view.ts";
import { useAnnounceTurn } from "./alerts.ts";
import { BAND_MAX_DISKS, bandFit, STRIP_FACES, STRIP_NAME_PX, STRIP_NAME_YOURS_PX, TURN_BAND_PX, type BandTimer, type TurnPlacement } from "./band.ts";
import { clockText, type TimerState } from "./timer.ts";
import { useRowFacts, useSortedEntries, useTurnTimer, useYou } from "./hooks.ts";
import {
  entryLabel,
  entryName,
  hasStarted,
  onAnotherScene,
  stripRows,
  turnAlert,
  turnMark,
  turnStatus,
  trackerWords,
  whoseTurn,
  type TrackerView,
  type TurnMark,
} from "./logic.ts";
import { EndTurnPill, NextPill, Portrait, TimerClock, TURN_PILL_PX } from "./parts.tsx";
import { pressTurn } from "./turnPress.ts";
import { useTooltip } from "../../components/Tooltip.tsx";
import { useTurnWait } from "../combat/turnWait.ts";
import { useLabels } from "../../state/labels.ts";

/** How long "Your turn" flares when a player's turn arrives. */
const TURN_NOTICE_MS = 4_000;

/** The acting face in the top bar's turn chip, and the inline "Your turn" beside it, painted while it flares: one height, so the row's painted parts agree. */
export const TURN_FACE_PX = 26;

/** The window in the chrome's own pixels, which the interface size divides (features/device/layout.ts). */
export function useViewport(): { width: number; height: number } {
  return useLayoutSize();
}

/**
 * The initiative strip (design 14.4, features 10): the creature acting now,
 * large, and for the DM the next few small. Tapping it opens the tracker.
 * It sits in the top bar's row from 900 px up, and on a short landscape
 * phone whose bar has room for it. Elsewhere, a portrait phone above all,
 * the bar has no room for it beside the DM's Undo and Redo or a player's
 * chip, so it is a band of its own across the top of the screen, under
 * the bar, during a fight. band.ts turnPlacement decides which.
 *
 * Players see only who acts now, or "Another creature's turn", never who
 * comes next: their order leaves out hidden and fogged creatures, so it
 * could be wrong, and the server saying it would give away a creature they
 * cannot see (features section 10, logic.ts turnStatus).
 *
 * On a player's own turn the strip itself is their turn's UI: it lights up,
 * says "Your turn", which flares for a few seconds as the turn arrives
 * (`notice`, useYourTurnNotice), and holds End Turn, so nothing about the
 * turn covers the map. `stripRef` is the bar's chip and End Turn, whose box
 * grows with them, so the top bar can tell when its row overflows.
 *
 * The top bar gives way around the chip (pages/topBarFit.ts): `fit` is
 * what its steps leave the chip, and `onTurn` hears what the chip holds
 * whenever that changes, so the bar starts its steps over. The band hears
 * the same, so a short landscape phone's strip comes back to the bar once
 * it fits there again.
 */
export function InitiativeStrip(props: { placement: TurnPlacement; notice: boolean; stripRef?: Ref<HTMLDivElement>; fit?: StripFit; onTurn?(turn: TurnFacts): void }) {
  return props.placement === "bar" ? (
    <Strip notice={props.notice} stripRef={props.stripRef} fit={props.fit ?? WHOLE_STRIP} onTurn={props.onTurn} />
  ) : (
    <Band notice={props.notice} onTurn={props.onTurn} />
  );
}

/**
 * What the top bar's give-way leaves the turn chip
 * (docs/design/design-v1-qol.md 4, The give-way): how many next faces (steps
 * 1 and 9), its arrow, a sign that leaves before any part that does something, its name's cap, 0 once the name has left (step 11), an overrun
 * timer's short form (step 12), and a
 * player's inline "Your turn", which drops last (design-v1-qol.md 4, The give-way, QD-OPUS-30).
 */
export type StripFit = { faces: number; arrow: boolean; nameCap: number | null; timerShort: boolean; yourTurn: boolean };

const WHOLE_STRIP: StripFit = { faces: STRIP_FACES, arrow: true, nameCap: null, timerShort: false, yourTurn: true };

/**
 * What the turn chip holds, for the top bar's give-way: `key` changes
 * whenever any of it would change the chip's width at the same steps,
 * and the rest is what the bar's steps act on.
 */
export type TurnFacts = { key: string; faces: number; timerOver: boolean; yourTurn: boolean };

/**
 * The chip's facts, the same from the strip and the band, so the band
 * step never reads as new content. The timer counts in by its shape
 * ("0:00" for "9:56"), so a tick that keeps its width changes nothing. Nor
 * does the end of "Your turn"'s flare, which is as wide as the words it
 * leaves: told of it, a low window's bar took the strip back from the band
 * to measure it, and End turn came up anew four seconds into each turn, the
 * focus gone from it and a press in the next half second refused.
 */
function useReportTurn(
  onTurn: ((turn: TurnFacts) => void) | undefined,
  a: { dm: boolean; round: number | null; current: string | null; name: string; yours: boolean; endTurn: boolean; timer: TimerState | null; next: readonly { id: string }[] },
): void {
  const timer = a.timer ? `${a.timer.over ? (a.timer.left < 0 ? "past" : "up") : "left"}:${clockText(a.timer).replace(/\d/g, "0")}` : "";
  const key = [a.dm, a.round, a.current, a.name, a.yours, a.endTurn, timer, ...a.next.map((e) => e.id)].join("\u0000");
  const timerOver = a.timer?.over === true;
  const facts = useMemo<TurnFacts>(() => ({ key, faces: a.dm ? a.next.length : 0, timerOver, yourTurn: !a.dm && a.yours }), [key]);
  useLayoutEffect(() => onTurn?.(facts), [onTurn, facts]);
}

/** Whether "Your turn" flares now: for a player, for a few seconds as their turn arrives. Read once per top bar, so a strip that moves keeps it. */
export function useYourTurnNotice(): boolean {
  const dm = useYou().role === "dm";
  return useTurnNotice(!dm);
}

/**
 * The top bar's turn chip: the round, who acts, the turn timer and for the
 * DM the next few, in the look of a Go, since a tap on it takes you to the
 * tracker, with a player's End turn or the DM's Next beside it.
 */
function Strip(props: { notice: boolean; stripRef?: Ref<HTMLDivElement>; fit: StripFit; onTurn?(turn: TurnFacts): void }) {
  const labels = useLabels();
  const you = useYou();
  const turnSlot = useModalSlot("turn");
  const round = useRoomView((s) => s.view?.encounter?.round ?? null);
  const activeEntryId = useRoomView((s) => s.view?.encounter?.activeEntryId ?? null);
  const started = useRoomView((s) => (s.view?.encounter ? hasStarted(s.view.encounter) : false));
  const entries = useSortedEntries();
  const facts = useRowFacts();
  const timer = useTurnTimer();
  const { waiting } = useEndTurn();
  const dm = you.role === "dm";
  const { current, next } = useMemo(() => stripRows({ dm, entries, activeEntryId, count: STRIP_FACES, skip: facts.skip }), [entries, activeEntryId, dm, facts.skip]);
  const yours = current !== null && facts.mine(current);
  const { name, line } = whoseTurn({ dm, started, activeName: current ? entryName(facts.view, current, labels) : null, yours });
  const onFloor = useTurnFloor(current);
  const timed = timer && current ? timer : null;
  useReportTurn(props.onTurn, { dm, round, current: current?.id ?? null, name, yours, endTurn: !dm && (yours || waiting), timer: timed, next });
  const nameMax = Math.min(yours ? STRIP_NAME_YOURS_PX : STRIP_NAME_PX, props.fit.nameCap ?? Infinity);
  useBoardFontEpoch();
  // Once the give-way has taken the arrow, hover and keyboard focus say what it said, and the whole name where the name is cut or gone (design-v1-qol.md 4, The give-way, step 11). The tracker button's own name keeps both for a reader.
  const cut = measureWords(name, theme.font.body14, theme.weight.bold) > nameMax;
  const tip = useTooltip(cut ? `${name}. Open the tracker` : "Open the tracker");
  if (round === null) return null;

  const faces = next.slice(0, props.fit.faces);
  return (
    // The room name beside it gives way instead, so the strip never cuts a picture in half.
    <div ref={props.stripRef} style={{ flex: "none", display: "flex", alignItems: "center", gap: theme.space(2) }}>
      <div {...chip(yours)}>
        <TrackerTarget {...trackerWords({ round, line, onFloor, dm, started })} reach={(theme.touch - TURN_PILL_PX) / 2} tip={props.fit.arrow && !cut ? undefined : tip} />
        <span aria-hidden style={roundStyle}>
          R{round}
        </span>
        {current ? (
          <Portrait entry={current} size={TURN_FACE_PX} ring={theme.color.accentSoft} />
        ) : started ? (
          <span aria-hidden style={{ ...unknownDot, width: TURN_FACE_PX, height: TURN_FACE_PX }}>
            ?
          </span>
        ) : null}
        {props.fit.nameCap === 0 ? null : (
          <CutName
            aria-hidden
            data-rvtt-strip-name=""
            label={stripLabel(facts.view, current, labels) ?? { name }}
            short={current && onAnotherScene(facts.view, current) ? OFF_MAP : undefined}
            fontPx={theme.font.body14}
            weight={theme.weight.bold}
            style={{
              /*
               * Narrower on the player's turn, to leave room for "Your turn"
               * and End Turn on a small laptop. A phone's bar gets the same
               * room as a computer's: cut shorter there, "Another creature"
               * read "Another cre…", while a name that does not fit makes the
               * row overflow and hands the strip to the band (band.ts).
               */
              maxWidth: nameMax,
              color: current ? theme.color.accentSoft : theme.color.textMuted,
            }}
          />
        )}
        {yours ? <YourTurn notice={props.notice} fontSize={theme.font.small} inline slot={turnSlot} unseen={!props.fit.yourTurn} /> : null}
        {timed ? <TimerClock state={timed} short={props.fit.timerShort} /> : null}
        {/* One unpainted group: the row's parts beside the 26 px acting face are this group and its 22 px faces, not five smaller faces, so the row's heights agree (design-v1-qol.md 4, The worst case). */}
        {faces.length > 0 ? (
          <span data-turn-faces="" style={{ flex: "none", display: "flex", alignItems: "center", gap: theme.space(1.5) }}>
            {faces.map((entry) => (
              <Portrait key={entry.id} entry={entry} size={22} />
            ))}
          </span>
        ) : null}
        {props.fit.arrow ? <Icon name={SIGNS.goes} size="sm" style={{ color: theme.color.textMuted, ...atTheEnd(SIGNS.goes) }} /> : null}
      </div>
      {you.role === "player" ? <EndTurnButton /> : <NextButton start={activeEntryId === null} empty={entries.length === 0} />}
    </div>
  );
}

/**
 * The phone's turn band: the acting creature's picture and name, large,
 * its turn timer, and for the DM the next few, small. On a player's turn
 * the whole row lights up, with "Your turn" under the name and End Turn at
 * the row's end.
 */
function Band(props: { notice: boolean; onTurn?(turn: TurnFacts): void }) {
  const labels = useLabels();
  const you = useYou();
  const turnSlot = useModalSlot("turn");
  const round = useRoomView((s) => s.view?.encounter?.round ?? null);
  const activeEntryId = useRoomView((s) => s.view?.encounter?.activeEntryId ?? null);
  const started = useRoomView((s) => (s.view?.encounter ? hasStarted(s.view.encounter) : false));
  const entries = useSortedEntries();
  const facts = useRowFacts();
  const timer = useTurnTimer();
  const { waiting } = useEndTurn();
  const { width } = useViewport();
  const trackerShown = useRoomView((s) => {
    const { panel, shown } = panelView(s.local, false);
    return shown && panel === "tracker";
  });
  const dm = you.role === "dm";
  // As many as the top bar's chip has, for the facts it hears: the band shows fewer.
  const { current, next } = useMemo(() => stripRows({ dm, entries, activeEntryId, count: STRIP_FACES, skip: facts.skip }), [entries, activeEntryId, dm, facts.skip]);
  const yours = current !== null && facts.mine(current);
  const { name, line } = whoseTurn({ dm, started, activeName: current ? entryName(facts.view, current, labels) : null, yours });
  const onFloor = useTurnFloor(current);
  useReportTurn(props.onTurn, { dm, round, current: current?.id ?? null, name, yours, endTurn: !dm && (yours || waiting), timer: timer && current ? timer : null, next });
  if (round === null) return null;

  const clock: BandTimer = timer && current ? (timer.over ? "over" : { clock: clockText(timer) }) : "none";
  const fit = bandFit({ width, round, timer: clock, endTurn: !dm && yours, dmNext: dm, next: Math.min(next.length, BAND_MAX_DISKS) });
  const shownNext = next.slice(0, fit.disks);
  const gutter = theme.space(3);
  return (
    <div
      style={{
        position: "relative",
        display: "flex",
        alignItems: "center",
        gap: theme.space(2),
        height: TURN_BAND_PX,
        // Edge to edge, past the top bar's padding, so the lit row spans the screen.
        margin: `0 calc(-1 * (${theme.safe.right} + ${gutter}px)) 0 calc(-1 * (${theme.safe.left} + ${gutter}px))`,
        padding: `0 calc(${theme.safe.right} + ${gutter}px) 0 calc(${theme.safe.left} + ${gutter}px)`,
        borderTop: `${theme.line.border}px solid ${theme.color.border}`,
        background: yours ? theme.color.turnTint : "transparent",
        color: theme.color.text,
        fontFamily: theme.font.body,
      }}
    >
      <TrackerTarget {...trackerWords({ round, line, onFloor, dm, started })} reach={0} />
      {fit.round ? (
        <span aria-hidden style={roundStyle}>
          R{round}
        </span>
      ) : null}
      {current ? (
        <Portrait entry={current} size={36} ring={theme.color.accentSoft} />
      ) : started ? (
        <span aria-hidden style={{ ...unknownDot, width: 36, height: 36 }}>
          ?
        </span>
      ) : null}
      <span
        style={{
          flex: 1,
          // A few letters of the name stay, and what stands beside it gives way first (band.ts bandFit).
          minWidth: fit.nameMin + 2 * PILL_PAD,
          display: "grid",
          gridTemplateColumns: "minmax(0, 1fr)",
          /*
           * Short of room, the name and "Your turn" give way here instead
           * of drawing over the timer beside them. Only across: the flare's
           * ripple still spreads above and below. The padding, which the
           * margins take back, leaves the flare's pill its reach past the
           * words (PILL_PAD) inside the clip.
           */
          overflowX: "clip",
          margin: `0 -${PILL_PAD}px 0 ${theme.space(1) - PILL_PAD}px`,
          padding: `0 ${PILL_PAD}px`,
        }}
      >
        <CutName
          aria-hidden
          data-rvtt-strip-name=""
          label={stripLabel(facts.view, current, labels) ?? { name: line }}
          short={current && onAnotherScene(facts.view, current) ? OFF_MAP : undefined}
          fontPx={theme.font.input}
          weight={theme.weight.bold}
          style={{ color: current ? theme.color.accentSoft : theme.color.textMuted }}
        />
        {current && yours ? <YourTurn notice={props.notice} fontSize={theme.font.small} slot={turnSlot} /> : null}
      </span>
      {timer && current ? <TimerClock state={timer} size={theme.font.body14} stack /> : null}
      {shownNext.length > 0 ? (
        <span aria-hidden style={{ flex: "none", display: "flex", alignItems: "center", gap: theme.space(1) }}>
          <span style={{ fontSize: theme.font.tiny, color: theme.color.textMuted }}>Next</span>
          {shownNext.map((entry) => (
            <Portrait key={entry.id} entry={entry} size={24} />
          ))}
        </span>
      ) : null}
      {dm ? <NextButton solid={!trackerShown} start={activeEntryId === null} empty={entries.length === 0} /> : <EndTurnButton stack={fit.stackEnd} />}
    </div>
  );
}

/** What "Another scene" is where it would be cut to "Another…", which could be another creature. */
const OFF_MAP = "Off map";

/** Who acts, in the strip's own words: a creature this copy does not hold is "Another scene" here, where the tracker's longer words have no room. Null with nobody acting. */
function stripLabel(view: TrackerView, current: InitEntry | null, labels: Labels): Label | null {
  if (!current) return null;
  return onAnotherScene(view, current) ? { name: "Another scene" } : entryLabel(view, current, labels);
}

/**
 * " on Upper floor" while the acting creature stands on another floor than
 * the one shown (docs/design/design-v1-floors.md 7.6, D-261107-223), for the
 * turn chip's name only: the chip has the bar's least room, and still opens
 * the tracker, whose row tag shows that floor. Nothing on a scene of one
 * floor, and nothing of a floor this device does not hold, which its copy
 * lacks.
 */
function useTurnFloor(current: Pick<InitEntry, "tokenId" | "characterId"> | null): string {
  return useRoomView((s) => {
    if (!current || !s.view || !s.sceneId) return "";
    const shown = s.sceneId;
    let token = current.tokenId !== undefined ? s.view.tokens[current.tokenId] : undefined;
    // A row added for a character finds that character's token, on the floor shown first.
    if (!token && current.characterId !== undefined) {
      const own = Object.values(s.view.tokens).filter((t) => t !== undefined && "ref" in t.actor && t.actor.ref === current.characterId);
      token = own.find((t) => t.sceneId === shown) ?? own[0];
    }
    if (!token || token.sceneId === shown) return "";
    const floor = s.view.scenes[token.sceneId]?.floor;
    return floor && s.view.scenes[shown]?.floor ? ` on ${floor.name}` : "";
  });
}

/** The turn chip's box: that of a Go which is a card, lower than one, and lit on the player's own turn as the tracker lights the active row. */
function chip(lit: boolean) {
  const { style, ...marks } = wear("goRow");
  const { "data-taps": taps, ...still } = marks;
  return {
    // Lit, it keeps its light under a mouse.
    ...(lit ? still : { ...still, "data-taps": taps }),
    style: {
      ...style,
      ...(lit ? { borderColor: theme.color.accentSoft, backgroundColor: theme.color.turnTint } : null),
      position: "relative" as const,
      display: "flex",
      alignItems: "center",
      boxSizing: "border-box" as const,
      minWidth: 0,
      minHeight: 0,
      height: TURN_PILL_PX,
      padding: `0 ${theme.space(2)}px 0 ${theme.space(3)}px`,
      gap: theme.space(1.5),
      borderRadius: theme.radius.sm,
    },
  };
}

const roundStyle: CSSProperties = { flex: "none", fontSize: theme.font.small, fontWeight: theme.weight.bold, color: theme.color.textMuted, fontVariantNumeric: "tabular-nums" };

/**
 * The whole strip opens the tracker. The button lies over the strip's
 * contents rather than holding them, because "Your turn" inside it would
 * be a live region inside a button, which screen readers may not announce,
 * and End Turn cannot be a button inside a button. `reach` grows it past
 * the chip above and below, to a 44 px target.
 */
function TrackerTarget(props: { name: string; hint: string | undefined; reach: number; tip?: ReturnType<typeof useTooltip> }) {
  const ui = useRoomUi();
  const hintId = useId();
  const describedBy = props.hint === undefined ? undefined : hintId;
  const look = trackerTargetLook(props.reach);
  return (
    <>
      <button type="button" {...look.attrs} aria-describedby={describedBy} {...props.tip?.anchor({ "aria-describedby": describedBy })} onClick={() => ui.openPanel("tracker")} aria-label={props.name} style={look.style} />
      {props.hint === undefined ? null : (
        <span id={hintId} hidden>
          {props.hint}
        </span>
      )}
      {props.tip?.tip}
    </>
  );
}

/**
 * The turn strip's target, over the whole band or pill. Its ring falls past
 * the band's foot onto the map, where any art can lie under it, so it is the
 * board's two-tone ring (lib/theme.ts ON_BOARD): the accent resolved for
 * dark on a dark halo, in both schemes (docs/design/design-v1-light-theme.md 6.4).
 */
export function trackerTargetLook(reach: number): { attrs: Record<string, string>; style: CSSProperties } {
  return {
    // A backdrop to what stands over it: the alerts' summary row may cover part of it (FightAlerts), as the band's own parts do.
    attrs: { "data-rvtt-backdrop": "", ...ON_BOARD },
    style: {
      ...ON_BOARD_STYLE,
      position: "absolute",
      top: -reach,
      left: 0,
      width: "100%",
      height: `calc(100% + ${reach * 2}px)`,
      margin: 0,
      padding: 0,
      border: "none",
      borderRadius: "inherit",
      background: "transparent",
      cursor: "pointer",
    } as CSSProperties,
  };
}

/**
 * "Your turn" in the strip, on the player's own turn. As the turn arrives
 * it flares for a few seconds as a filled pill with a ripple, then settles
 * into the plain text that stays for the rest of the turn (keyframes in
 * globals.css). Only the flare is a live region, so a screen reader hears
 * it once a turn. `inline` sits it after the name in the top bar's chip,
 * where it keeps its padding. Under the name in the band, the pill reaches
 * past the text instead, so the words line up with the name.
 *
 * `unseen` is the top bar's last step on a cramped player's bar
 * (docs/design/design-v1-qol.md 4, The give-way, QD-OPUS-30): the words leave
 * the chip while End turn shows, and the flare's live region stays, visually
 * hidden, so the turn is still announced. It is the same element either way,
 * so a step taken while it flares never mounts it again.
 */
const PILL_PAD = 6;

export function YourTurn(props: { notice: boolean; fontSize: number; inline?: boolean; slot?: HTMLElement | null; unseen?: boolean }) {
  const text: CSSProperties = {
    flex: "none",
    justifySelf: "start",
    padding: props.inline ? `0 ${PILL_PAD}px` : 0,
    fontSize: props.fontSize,
    fontWeight: theme.weight.bold,
    // Beside the bar's acting face its pill is the face's height (TURN_FACE_PX).
    lineHeight: props.inline ? `${TURN_FACE_PX}px` : "20px",
    whiteSpace: "nowrap",
    pointerEvents: "none",
    // Under the name in the band it ends in an ellipsis when the row is short of room, as the name does.
    ...(props.inline ? null : { maxWidth: "100%", overflow: "hidden", textOverflow: "ellipsis" }),
  };
  if (!props.notice) {
    return (
      <span aria-hidden style={props.unseen ? VISUALLY_HIDDEN : { ...text, color: theme.color.accentSoft }}>
        Your turn
      </span>
    );
  }
  // The pill's cream under ink is the fixed highlight fill, which stays cream on a light page. It settles into the strip's turn text, amber there.
  const colors = {
    "--rvtt-notice-fill": theme.color.highlightFill,
    "--rvtt-notice-ink": theme.color.ink,
    "--rvtt-notice-settled": theme.color.accentSoft,
  } as CSSProperties;
  /*
   * A sheet in the very short mode is modal and leaves the strip out of
   * reach, so while it shows the flare speaks and shows inside it, at the
   * top of its body (pages/modalSlot.tsx), and the strip's pill under it
   * only shows.
   */
  if (props.slot) {
    return (
      <>
        {props.unseen ? null : (
          <span aria-hidden className="rvtt-turn-notice" style={{ ...text, ...colors, padding: `0 ${PILL_PAD}px`, margin: props.inline ? 0 : `0 -${PILL_PAD}px`, borderRadius: theme.radius.pill, background: theme.color.highlightFill, color: theme.color.ink }}>
            Your turn
          </span>
        )}
        {createPortal(
          <span
            role="status"
            aria-live="assertive"
            style={{ padding: `${theme.space(1)}px ${theme.space(3)}px`, borderRadius: theme.radius.pill, background: theme.color.highlightFill, color: theme.color.ink, fontSize: theme.font.body14, fontWeight: theme.weight.bold, boxShadow: theme.shadow.float }}
          >
            Your turn
          </span>,
          props.slot,
        )}
      </>
    );
  }
  return (
    <span
      role="status"
      aria-live="assertive"
      className={props.unseen ? undefined : "rvtt-turn-notice"}
      style={
        props.unseen
          ? VISUALLY_HIDDEN
          : {
              ...text,
              ...colors,
              padding: `0 ${PILL_PAD}px`,
              margin: props.inline ? 0 : `0 -${PILL_PAD}px`,
              ...(props.inline ? null : { maxWidth: `calc(100% + ${2 * PILL_PAD}px)` }),
              borderRadius: theme.radius.pill,
              background: theme.color.highlightFill,
              color: theme.color.ink,
              animation: `rvtt-turn-notice ${TURN_NOTICE_MS}ms ease-out both`,
            }
      }
    >
      Your turn
    </span>
  );
}

const unknownDot: CSSProperties = {
  flex: "none",
  display: "grid",
  placeItems: "center",
  borderRadius: theme.radius.round,
  background: theme.color.surfaceRaised,
  color: theme.color.textMuted,
  fontWeight: theme.weight.bold,
  fontSize: theme.font.small,
};

/**
 * Fires "Your turn" once per turn for a player (no "Up next", logic.ts
 * turnStatus says why), true while the strip shows the notice. Android
 * vibrates and, with sound on, the device chimes. The first look after the
 * page opens shows the notice without either.
 */
function useTurnNotice(enabled: boolean): boolean {
  const entries = useSortedEntries();
  const encounter = useRoomView((s) => s.view?.encounter ?? null);
  const facts = useRowFacts();
  const loaded = useRoomView((s) => s.view !== null);
  const [kind, setKind] = useState<"yours" | null>(null);
  const announceTurn = useAnnounceTurn();
  const prev = useRef<TurnMark | null>(null);

  const mark = useMemo(() => {
    const status = enabled && encounter ? turnStatus({ entries, activeEntryId: encounter.activeEntryId, mine: facts.mine }) : "none";
    return turnMark(encounter, status);
  }, [enabled, encounter, entries, facts]);

  useEffect(() => {
    // The room mounts before its snapshot arrives. Until then there is no
    // fight to know about, so the first look is the first one with the
    // state loaded. Otherwise a reload on your turn would buzz the phone.
    if (!loaded) return;
    const alert = turnAlert(prev.current, mark);
    prev.current = mark;
    if (!alert) {
      // The turn moved on, so "Your turn" is stale.
      if (mark.status === "none") setKind(null);
      return;
    }
    setKind(alert.kind);
    if (alert.loud) announceTurn();
  }, [mark, loaded, announceTurn]);

  useEffect(() => {
    if (!kind) return;
    const t = setTimeout(() => setKind(null), TURN_NOTICE_MS);
    return () => clearTimeout(t);
  }, [kind]);

  return kind === "yours";
}

/**
 * End turn's wait, one for the Room (docs/design/design-v1-qol.md 6, QD-OPUS-25): the
 * number of the End turn this page sent that the server has not answered.
 * The strip's button, the tracker's and the one on a phone's own token bar
 * share it, so a press on one shows all busy and none sends a second Next.
 */
export const endTurnWaitSlot = scopeSlot(() => createStore<{ n: number | null }>(() => ({ n: null })));

/** Ends this player's turn through the Room's one wait, and whether that End turn is still out. */
export function useEndTurn(): { end(press: { timeStamp: number }): void; waiting: boolean } {
  const store = useRoomStore();
  const actions = useRoomActions();
  const scope = useRoomScope();
  const wait = useScoped(endTurnWaitSlot);
  const n = useStore(wait, (s) => s.n);
  const waiting = useRoomView((s) => n !== null && s.pending.some((p) => p.n === n));
  useEffect(() => {
    // Only the End turn it answered: a press since has a wait of its own.
    if (n !== null && !waiting) wait.setState((s) => (s.n === n ? { n: null } : s));
  }, [wait, n, waiting]);
  const end = useCallback((press: { timeStamp: number }) => {
    const out = wait.getState().n;
    if (out !== null && store.getState().pending.some((p) => p.n === out)) return;
    const sent = pressTurn({ actions, getState: store.getState, scope }, "encounter.next", press.timeStamp);
    if (sent !== null) wait.setState({ n: sent });
  }, [actions, scope, store, wait]);
  return { end, waiting };
}

/**
 * A player's End Turn, beside the strip, shown only on their own turn. It
 * is never predicted (design 7.4: it scans the encounter), so it spins
 * until the server's event moves the turn. The wait is the Room's
 * (endTurnWaitSlot), and this component stays mounted and renders nothing
 * off the turn, so it still spins for a press made elsewhere.
 */
function EndTurnButton(props: { stack?: boolean }) {
  const entries = useSortedEntries();
  const activeEntryId = useRoomView((s) => s.view?.encounter?.activeEntryId ?? null);
  const facts = useRowFacts();
  const { end, waiting } = useEndTurn();
  const status = turnStatus({ entries, activeEntryId, mine: facts.mine });
  if (status !== "yours" && !waiting) return null;
  return <EndTurnPill waiting={waiting} stack={props.stack} onClick={end} />;
}

/**
 * The DM's Next (chips C3), beside the chip and at the band's end. It
 * shares End turn's wait, so the chip's and the band's Next show busy
 * together and a second press on either while one waits sends nothing.
 * Only the N key sends on its own, and it takes the waiting Next's `from`
 * (logic.ts turnOp), so the server moves the turn once. Any turn change on
 * its way makes it busy too (useTurnWait). Start stands in before the
 * first turn, as in the tracker, and an empty fight has nothing to start.
 *
 * `solid` on a phone's band while the Initiative sheet, whose Next is the
 * solid one, is shut. The chip on a wide screen stands beside that panel
 * most of the time, so its Next stays an Act.
 */
function NextButton(props: { start: boolean; empty: boolean; solid?: boolean }) {
  const { end, waiting } = useEndTurn();
  // A turn change sent from the tracker or a key makes it busy at once, its spinner after the shared delay.
  const turnWait = useTurnWait();
  return <NextPill busy={waiting || turnWait.waits} spinner={waiting || turnWait.shown} start={props.start} solid={props.solid} disabled={props.empty} onClick={end} />;
}
