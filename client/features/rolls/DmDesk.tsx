import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { bonusFor, testOf } from "#shared/dice/bonus.ts";
import { ANSWERED_MEANWHILE } from "#shared/permissions.ts";
import { ABILITY_ABBR } from "#shared/rules/skills.ts";
import { useStore } from "zustand";
import type { RollRequest, RollTarget } from "#shared/model.ts";
import { Button } from "../../components/Button.tsx";
import { Input } from "../../components/Field.tsx";
import { MarkedText, ProficiencyLabel } from "../../components/ProficiencyMark.tsx";
import { useAlertsSummary } from "../../components/sheetFocus.ts";
import { revealAndFocus } from "../../lib/reveal.ts";
import { theme } from "../../lib/theme.ts";
import { dockSlot, focusAlert } from "../../pages/fold.ts";
import { focusMap, mapFocusSlot } from "../../pages/mapFocus.ts";
import { useRoomScope, useScoped } from "../../state/scope.ts";
import { sheetOpen } from "../../state/types.ts";
import { useRoomActions, useRoomStore, useRoomUi, useRoomView } from "../../state/view.ts";
import { CastCard } from "../dice/cast/CastCard.tsx";
import { castWho, deskAsks, foldedWithAsks } from "../dice/cast/castStart.ts";
import { creatureRolls } from "../dice/creature.ts";
import { useRestoreGroupSave } from "../dice/groupSave/start.ts";
import { useGroupSave } from "../dice/groupSave/store.ts";
import { presetFor } from "../dice/presets.ts";
import { NEEDS_CONNECTION, sendRoll, useRollSender } from "../dice/send.ts";
import { useDiceView } from "../dice/useDiceView.ts";
import { useProficiency } from "../dice/useProficiency.ts";
import { refusalWords } from "../dice/useReceipt.ts";
import { useLayoutSize } from "../device/layout.ts";
import { AskRow } from "./AskRow.tsx";
import { useRollModeMenu } from "../dice/useRollModeMenu.tsx";
import type { RollModeOverride } from "../dice/rollMode.ts";
import { useRollBlocked } from "../dice/useRollOption.ts";
import { askRowText, bestChoice, dmRoll, knownOrTyped, normalResult, requestRollSource, RollResultLine } from "./card.ts";
import {
  allAnsweredIds,
  answered,
  answeredCount,
  cardAfterClose,
  chipStack,
  chipsStayShown,
  deskLayout,
  dcText,
  dmAnswerText,
  foldedChips,
  heldBySaveEnds,
  newestFirst,
  PHONE_CHIPS,
  tallyText,
  targetKey,
  targetName,
  targetRef,
  testShortText,
  wantsMark,
} from "./logic.ts";
import { answerChoiceMarks, requestMarks, rowTest, type LevelOf } from "./marks.ts";
import { askSlot, closeAsk } from "./open.ts";
import { RequestSheet } from "./RequestSheet.tsx";
import { deskFalls, deskTraps, fallRead, foldedWithFalls, foldedWithTraps } from "../traps/desk.ts";
import { FallCard } from "../traps/FallCard.tsx";
import { TrapCard } from "../traps/TrapCard.tsx";
import { cardStyle, ResultBadge } from "./parts.tsx";
import { labelsOf, useLabels } from "../../state/labels.ts";

const NO_ROLLS = {};
const NO_CASTS = {};
const NO_TRAPS = {};
const NO_FALLS = {};

/** The ids of the parts the desk draws in the column, in order, so the dock's summary republishes when one is replaced by another of the same count. */
export function deskDrawnIds(a: { traps: { due: { id: string } }[]; falls?: { id: string }[]; asks: { id: string }[]; cards: { id: string }[]; button: boolean }): string[] {
  return [
    ...a.traps.map(({ due }) => `trap:${due.id}`),
    ...(a.falls ?? []).map((card) => `fall:${card.id}`),
    ...a.asks.map((ask) => `cast:${ask.id}`),
    ...a.cards.map((request) => `roll:${request.id}`),
    ...(a.button ? ["rolls:summary"] : []),
  ];
}

/**
 * How many of the desk's waiting things its summary words leave out
 * (docs/design/design-v1-visual.md 3.2.1): the words name the traps that went
 * off, else the creatures that fell, else the asks for saves, else the
 * roll requests, so the rest count in the summary's "+N". "Dart plate went
 * off +2" with two asks for saves waiting, where the row once read "Dart
 * plate went off" alone (LP16-PT-3).
 */
export function deskUnnamed(counts: { traps: number; falls?: number; asks: number; cards: number }): number {
  const falls = counts.falls ?? 0;
  if (counts.traps > 0) return falls + counts.asks + counts.cards;
  if (falls > 0) return counts.asks + counts.cards;
  if (counts.asks > 0) return counts.cards;
  return 0;
}

/**
 * The DM's side of request a roll (docs/design/design-v1-dm-tools.md 3.3): the
 * sheet, opened from the party bar or a token's action bar, and a live card
 * per open request in the fight alerts column, newest on top. Each card
 * lists every creature asked, "waiting" or its answer, with Pass and Fail
 * to mark a roll with no DC or to overrule, Reopen on an answer, and Close.
 * Loaded only for a DM.
 *
 * On a phone the cards follow the player's chips (docs/design/design-v1-visual.md
 * 3.3.1): the newest two show, then one "Rolls d/a" disclosure for the
 * rest, since six folded cards covered most of the map. Under a sheet in
 * portrait the whole stack folds into one summary, which the dock on the
 * sheet's edge stands for.
 *
 * A player's ask for saves is a card above the live cards
 * (docs/design/design-v1-player-save-spell.md 3.3), counted with them in the
 * newest two and the summary, and it leads the dock's summary, since it
 * waits for the DM. The ask the open group save holds has no card until
 * that page is discarded.
 *
 * A trap that went off with something left for the DM (docs/design/design-v1-traps.md
 * 4.3) is a card above both, newest first, while its springing waits: it
 * waits for the DM too, so it leads the summary.
 *
 * A creature that fell through an opening (docs/design/design-v1-floors.md
 * phase 4, 4.4) is a card under the traps, newest first, until the DM
 * applies or dismisses it. It waits for the DM as a springing does.
 */
export function DmDesk() {
  const scope = useRoomScope();
  const asking = useStore(useScoped(askSlot), (s) => s.asking);
  const rolls = useRoomView((s) => s.view?.rolls ?? NO_ROLLS);
  const cards = useMemo(() => newestFirst(rolls), [rolls]);
  const casts = useRoomView((s) => s.view?.casts ?? NO_CASTS);
  useRestoreGroupSave();
  const heldAsk = useGroupSave((s) => (s.page && s.page.phase !== "applied" ? (s.page.cast?.ask.id ?? null) : null));
  const asked = useMemo(() => deskAsks(casts, heldAsk), [casts, heldAsk]);
  const askWho = useRoomView((s) => (s.view && asked.length === 1 ? castWho(s.view, asked[0]!, labelsOf(s)) : ""));
  const traps = useRoomView((s) => s.view?.traps ?? NO_TRAPS);
  const sprung = useMemo(() => deskTraps(traps), [traps]);
  const falls = useRoomView((s) => s.view?.falls ?? NO_FALLS);
  const fallen = useMemo(() => deskFalls(falls), [falls]);
  // The one card's creature, as the summary names it: "Thorn fell".
  const fellWho = useRoomView((s) => (s.view && fallen.length === 1 ? (fallRead(s.view, fallen[0]!, s.sceneId, labelsOf(s)).name ?? "A creature") : ""));
  const items = sprung.length + fallen.length + asked.length + cards.length;
  const tokens = useRoomView((s) => s.view?.tokens);
  const characters = useRoomView((s) => s.view?.characters);
  const held = useMemo(() => (tokens && characters ? heldBySaveEnds({ tokens, characters, rolls }) : new Set<string>()), [tokens, characters, rolls]);
  const done = useMemo(() => allAnsweredIds(rolls), [rolls]);
  const actions = useRoomActions();
  const ui = useRoomUi();
  const size = useLayoutSize();
  const covered = useRoomView((s) => sheetOpen(s.local));
  const layout = deskLayout({ width: size.width, height: size.height, wideMinWidth: theme.layout.wideMinWidth, sheetOpen: covered });
  // Which cards the DM folded or unfolded by hand. Otherwise deskLayout decides.
  const [toggled, setToggled] = useState<Record<string, boolean>>({});
  // Whether a phone shows the cards past the newest two (chipStack).
  const [expanded, setExpanded] = useState(false);
  const stack = chipStack({ count: items, phone: size.width < theme.layout.wideMinWidth, underSheet: layout.folded, expanded });
  const keepShown = chipsStayShown(items);
  useEffect(() => {
    if (!keepShown) setExpanded(false);
  }, [keepShown]);

  // Each card's toggle, by its request, which takes focus for its card.
  const toggles = useRef(new Map<string, HTMLButtonElement>());
  const toggleRef = (id: string) => (el: HTMLButtonElement | null) => {
    if (el) toggles.current.set(id, el);
    else toggles.current.delete(id);
  };

  // The summary, here or in the dock (3.2.1), closes the sheets and puts focus on the newest card once it shows.
  const [focusAfter, setFocusAfter] = useState(false);
  const open = () => {
    ui.closeSheets();
    setFocusAfter(true);
  };
  useEffect(() => {
    if (!focusAfter || layout.folded) return;
    // The column scrolls as a whole, and kept its place while the sheet folded it.
    const first = sprung[0]?.due.id ?? fallen[0]?.id ?? asked[0]?.id ?? cards[0]?.id;
    revealAndFocus(first ? toggles.current.get(first) : null);
    setFocusAfter(false);
  }, [focusAfter, layout.folded]);

  /*
   * Close and "Close all answered" go with the cards they close, and focus
   * fell to the page. Once those cards are gone, focus goes to the card
   * after the one closed (the first card left, after Close all answered),
   * else the column's first alert, else the map. A close applies to this
   * view at once, before the server answers (state/store.ts), so the cards
   * go and focus moves straight away. One the server refuses brings its
   * card back later, with focus wherever it is by then. A close whose cards
   * are still there when its answer comes is forgotten then, so it cannot
   * move focus later, when those cards close some other way.
   */
  const afterClose = useRef<{ ids: readonly string[]; next: string | null } | null>(null);
  const close = (ids: readonly string[], by: "card" | "all") => {
    const ask = { ids, next: cardAfterClose(cards.map((c) => c.id), ids, by) };
    afterClose.current = ask;
    const settled = () => {
      if (afterClose.current === ask) afterClose.current = null;
    };
    // "Close all answered" lets the server skip a request an ask or a reopen reached after the tap (docs/design/design-v1-roll-request.md 1.1).
    const op = { t: "roll.close" as const, rollIds: [...ids], ...(by === "all" ? { ifSettled: true as const } : {}) };
    if (actions.dispatch(op, { onAnswer: settled }) === null) settled();
  };
  useLayoutEffect(() => {
    const ask = afterClose.current;
    if (!ask || cards.some((c) => ask.ids.includes(c.id))) return;
    afterClose.current = null;
    const active = document.activeElement;
    if (active !== null && active !== document.body) return;
    if (revealAndFocus(ask.next === null ? null : toggles.current.get(ask.next))) return;
    if (focusAlert(scope.get(dockSlot).getState().column, null)) return;
    focusMap(scope.get(mapFocusSlot));
  }, [cards, scope]);
  /*
   * Dismiss goes with its card, and focus would fall to the page. Once the
   * card is gone, focus goes to the next card in the column, else the
   * column's first alert, else the map (docs/design/design-v1-floors.md
   * phase 4, 12). A refused Dismiss keeps its card and its focus. Focus
   * moves only from the page itself, so a press elsewhere since is kept.
   */
  const afterFall = useRef<{ id: string; next: string | null } | null>(null);
  const order = [...sprung.map(({ due }) => due.id), ...fallen.map((c) => c.id), ...asked.map((a) => a.id), ...cards.map((c) => c.id)];
  const nextFall = (id: string) => {
    const at = order.indexOf(id);
    return order[at + 1] ?? (at > 0 ? order[at - 1]! : null);
  };
  useLayoutEffect(() => {
    const gone = afterFall.current;
    if (!gone || fallen.some((c) => c.id === gone.id)) return;
    afterFall.current = null;
    const active = document.activeElement;
    if (active !== null && active !== document.body) return;
    if (revealAndFocus(gone.next === null ? null : toggles.current.get(gone.next))) return;
    if (focusAlert(scope.get(dockSlot).getState().column, null)) return;
    focusMap(scope.get(mapFocusSlot));
  }, [fallen, scope]);
  // A player's ask to change a roll waits for the DM, so then the rolls lead the dock's summary (docs/design/design-v1-roll-request.md 6).
  const asks = cards.reduce((n, c) => n + c.targets.filter((t) => t.change !== undefined).length, 0);
  const counted = answeredCount(cards);
  // An ask for saves waits for the DM too, so it leads: "Thorn asks for saves".
  const forSaves = asked.length === 0 ? null : asked.length === 1 ? `${askWho} asks for saves` : `${asked.length} asks for saves`;
  const wentOff = sprung.length === 0 ? null : sprung.length === 1 ? `${sprung[0]!.trap.name} went off` : `${sprung.length} traps went off`;
  const fell = fallen.length === 0 ? null : fallen.length === 1 ? `${fellWho} fell` : `${fallen.length} creatures fell`;
  const rollsName = cards.length > 0 ? (asks > 0 ? `${counted.name}, ${asks} ${asks === 1 ? "asks" : "ask"} to change a roll` : counted.name) : null;
  const shownTraps = sprung.slice(0, stack.shown);
  const shownFalls = fallen.slice(0, Math.max(0, stack.shown - sprung.length));
  const shownAsks = asked.slice(0, Math.max(0, stack.shown - sprung.length - fallen.length));
  const shownCards = cards.slice(0, Math.max(0, stack.shown - sprung.length - fallen.length - asked.length));
  const drawnIds = deskDrawnIds({ traps: shownTraps, falls: shownFalls, asks: shownAsks, cards: shownCards, button: stack.button !== null });
  const closesAll = stack.button !== "sheet" && cards.length > 1 && done.length > 0;
  useAlertsSummary(
    items > 0
      ? {
          text: wentOff ?? fell ?? forSaves ?? counted.text,
          name: [wentOff, fell, forSaves, rollsName].filter((x): x is string => x !== null).join(", "),
          waiting: asks > 0 || forSaves !== null || wentOff !== null || fell !== null,
          requests: items,
          drawnIds,
          drawnRows: closesAll ? ["rolls:closeAll", ...drawnIds] : drawnIds,
          unnamed: deskUnnamed({ traps: sprung.length, falls: fallen.length, asks: asked.length, cards: cards.length }),
          open,
        }
      : null,
  );

  // A card with an ask unfolds on a computer, since it waits for the DM. A phone's folded line names the ask instead.
  const phone = size.width < theme.layout.wideMinWidth;
  // One its save-ends card holds stays folded: Allow and Keep show once, on that card.
  const opensAt = (request: RollRequest, i: number) => !held.has(request.id) && (layout.startsOpen(i) || (!phone && request.targets.some((t) => t.change !== undefined)));
  // The traps stand first, then the falls, then the asks, so the newest two are counted over all four, and what folds is the rest of each.
  const foldedCards = stack.button === "sheet" ? cards : cards.slice(Math.max(0, PHONE_CHIPS - sprung.length - fallen.length - asked.length));
  const foldedAsks = stack.button === "sheet" ? asked : asked.slice(Math.max(0, PHONE_CHIPS - sprung.length - fallen.length));
  const foldedFalls = stack.button === "sheet" ? fallen : fallen.slice(Math.max(0, PHONE_CHIPS - sprung.length));
  const foldedTraps = stack.button === "sheet" ? sprung : sprung.slice(PHONE_CHIPS);
  const summary = stack.button
    ? foldedWithTraps(foldedWithFalls(foldedWithAsks(foldedCards.length > 0 ? foldedChips(foldedCards, stack.button) : null, foldedAsks.length, stack.button), foldedFalls.length, stack.button), foldedTraps.length, stack.button)
    : null;
  const summaryButton = summary ? (
    <Button
      size="sm"
      aria-label={summary.label}
      title={summary.label}
      onClick={() => (stack.button === "sheet" ? open() : setExpanded(stack.button === "more"))}
      // Showing and folding the cards past the newest two is a disclosure. The sheet's kind closes the sheet instead, so it has none.
      expanded={stack.button === "sheet" ? undefined : stack.button === "less"}
      style={{ pointerEvents: "auto", justifySelf: stack.button === "sheet" ? "end" : undefined, boxShadow: theme.shadow.float, fontVariantNumeric: "tabular-nums" }}
    >
      {summary.text}
    </Button>
  ) : null;

  return (
    <>
      {items > 0 && stack.button === "sheet" ? (
        summaryButton
      ) : items > 0 ? (
        <div
          data-alert-stack=""
          style={{
            display: "grid",
            gridTemplateColumns: "minmax(0, 1fr)",
            gap: theme.space(2),
            pointerEvents: "auto",
          }}
        >
          {closesAll ? (
            <Button size="sm" onClick={() => close(done, "all")} style={{ boxShadow: theme.shadow.float }}>
              Close all answered ({done.length})
            </Button>
          ) : null}
          {shownTraps.map(({ trap, due }) => (
            <TrapCard
              key={due.id}
              trap={trap}
              due={due}
              toggleRef={toggleRef(due.id)}
              // A springing waits for the DM, so it opens on a computer, and a phone's card starts folded to its first line.
              open={toggled[due.id] ?? !phone}
              onToggle={() => setToggled((t) => ({ ...t, [due.id]: !(t[due.id] ?? !phone) }))}
            />
          ))}
          {shownFalls.map((card) => (
            <FallCard
              key={card.id}
              card={card}
              toggleRef={toggleRef(card.id)}
              // A fall waits for the DM, so it opens on a computer, and a phone's card starts folded to its first line.
              open={toggled[card.id] ?? !phone}
              onToggle={() => setToggled((t) => ({ ...t, [card.id]: !(t[card.id] ?? !phone) }))}
              onDismiss={() => (afterFall.current = { id: card.id, next: nextFall(card.id) })}
            />
          ))}
          {shownAsks.map((ask) => (
            <CastCard
              key={ask.id}
              ask={ask}
              toggleRef={toggleRef(ask.id)}
              // An ask waits for the DM, so it opens on a computer, and a phone's card starts folded to its first line.
              open={toggled[ask.id] ?? !phone}
              onToggle={() => setToggled((t) => ({ ...t, [ask.id]: !(t[ask.id] ?? !phone) }))}
            />
          ))}
          {shownCards.map((request, i) => (
            <DmCard
              key={request.id}
              toggleRef={toggleRef(request.id)}
              onClose={() => close([request.id], "card")}
              request={request}
              open={toggled[request.id] ?? opensAt(request, i)}
              onToggle={() => setToggled((t) => ({ ...t, [request.id]: !(t[request.id] ?? opensAt(request, i)) }))}
            />
          ))}
          {summaryButton}
        </div>
      ) : null}
      {asking ? <RequestSheet from={asking} onClose={() => closeAsk(scope)} /> : null}
    </>
  );
}

export function DmCard(props: { toggleRef(el: HTMLButtonElement | null): void; onClose(): void; request: RollRequest; open: boolean; onToggle(): void }) {
  const labels = useLabels();
  const { request } = props;
  const tally = tallyText(request);
  const asking = request.targets.filter((t) => t.change !== undefined);
  const askName = useRoomView((s) => (s.view && asking.length === 1 ? targetName(s.view, asking[0]!, labels, s.sceneId) : ""));
  const asks = asking.length === 1 && asking[0]!.change ? askRowText(asking[0]!.change, askName) : tally.asks;
  const dc = dcText(request, "dm");
  const title = `${testShortText(request.test)}${dc ? `, ${dc}` : ""}`;
  // The title marks its test only for one creature. With several, each row's name carries its own (D-261029-415).
  const levelOf = useProficiency();
  const titleMarks = request.targets.length === 1 ? requestMarks(title, request, request.targets[0]!, levelOf, { short: true }) : [];
  const hidden = request.resultShown ? "" : ", pass or fail hidden from players";
  return (
    <section role="group" aria-label={`Roll request: ${title}`} style={{ ...cardStyle, display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: theme.space(1) }}>
      <div style={{ display: "flex", alignItems: "center", gap: theme.space(1) }}>
        <button
          ref={props.toggleRef}
          type="button"
          onClick={props.onToggle}
          aria-expanded={props.open}
          style={{
            flex: 1,
            minWidth: 0,
            minHeight: theme.touch,
            display: "grid",
            alignContent: "center",
            padding: 0,
            background: "transparent",
            border: "none",
            color: theme.color.text,
            fontFamily: theme.font.body,
            textAlign: "left",
            cursor: "pointer",
          }}
        >
          <span style={{ fontWeight: theme.weight.bold, fontSize: theme.font.body14 }}>
            <MarkedText text={title} marks={titleMarks} />
          </span>
          <span style={{ fontSize: theme.font.small, color: theme.color.textMuted, fontVariantNumeric: "tabular-nums" }}>
            {tally.answered}
            {hidden}
          </span>
          {asks ? <span style={{ fontSize: theme.font.small, color: theme.color.text }}>{asks}</span> : null}
        </button>
        <Button
          size="sm"
          aria-label={`Close the ${testShortText(request.test)} request`}
          title={`Close the ${testShortText(request.test)} request`}
          onClick={props.onClose}
        >
          Close
        </Button>
      </div>
      {props.open ? (
        <>
          {request.note ? <div style={{ fontSize: theme.font.small, color: theme.color.textMuted }}>{request.note}</div> : null}
          <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "grid", gap: theme.space(1) }}>
            {request.targets.map((target) => (
              <TargetRow key={targetKey(target)} request={request} target={target} levelOf={levelOf} />
            ))}
          </ul>
        </>
      ) : null}
    </section>
  );
}

function TargetRow(props: { request: RollRequest; target: RollTarget; levelOf: LevelOf }) {
  const labels = useLabels();
  const { request, target } = props;
  const actions = useRoomActions();
  const name = useRoomView((s) => (s.view ? targetName(s.view, target, labels, s.sceneId) : ""));
  const ref = targetRef(target);
  const waiting = !answered(target);
  // With several creatures the title stays neutral, so a row's name carries its mark. A recorded choice of two is marked where the answer names it.
  const nameTest = request.targets.length > 1 ? rowTest(request, target) : null;
  const nameLevel = nameTest ? props.levelOf(ref, nameTest) : "none";
  const answerText = dmAnswerText(target, request.test);
  const answerMarks = answerChoiceMarks(answerText, request, target, props.levelOf);
  const suffix = target.dice && normalResult(target.dice) ? `. ${normalResult(target.dice)}.` : "";
  const mark = (result: "pass" | "fail") => {
    if (target.result === result) return;
    actions.dispatch({ t: "roll.answer", rollId: request.id, target: ref, result, tag: actions.newId() });
  };
  // Tight, so the name and both marks fit the column's 300 px card.
  const markStyle = { padding: `0 ${theme.space(2)}px` };
  return (
    <li
      style={{
        display: "flex",
        alignItems: "center",
        gap: theme.space(1),
        borderTop: `${theme.line.border}px solid ${theme.color.border}`,
        paddingTop: theme.space(1),
      }}
    >
      <div style={{ flex: 1, minWidth: 0, display: "grid" }}>
        <span style={{ display: "flex", alignItems: "center", gap: theme.space(1), minWidth: 0 }}>
          {/* The name cuts itself with "…", so a marked one gets 1 px of room, taken back by its margin, for the frame drawn 1 px outside it (D-261030-527). */}
          <strong style={{ minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", fontSize: theme.font.body14, ...(nameLevel === "none" ? {} : { padding: 1, margin: -1 }) }}>
            {nameTest ? <ProficiencyLabel level={nameLevel}>{name}</ProficiencyLabel> : name}
          </strong>
          <ResultBadge result={target.result} wantsMark={wantsMark(request, target)} />
        </span>
        <RollResultLine text={answerText} suffix={suffix} style={{ fontSize: theme.font.small, color: theme.color.textMuted }}>
          <MarkedText text={answerText} marks={answerMarks} />
        </RollResultLine>
        {answered(target) ? (
          // It acts in place, so it reads as a quiet button rather than a link's accent (docs/design/design-v1-visual.md F24).
          <Button
            variant="quiet"
            size="sm"
            onClick={() => actions.dispatch({ t: "roll.reopen", rollId: request.id, target: ref })}
            style={{ justifySelf: "start", padding: 0, fontSize: theme.font.small }}
          >
            Reopen for one more answer
          </Button>
        ) : waiting ? (
          <DmRollButton request={request} target={target} name={name} />
        ) : null}
        {target.change ? <AskRow request={request} target={target} change={target.change} name={name} /> : null}
      </div>
      <Button size="sm" icon="pass" pressed={target.result === "pass"} aria-label={`Mark ${name} passed`} title={`Mark ${name} passed`} onClick={() => mark("pass")} style={markStyle}>
        Pass
      </Button>
      <Button size="sm" icon="fail" pressed={target.result === "fail"} aria-label={`Mark ${name} failed`} title={`Mark ${name} failed`} onClick={() => mark("fail")} style={markStyle}>
        Fail
      </Button>
    </li>
  );
}

/**
 * Roll for a creature still waiting (docs/design/design-v1-roll-request.md 6),
 * where Reopen stands on an answered row: shown only while the creature is
 * in the DM's view, so a token on a scene the DM is not viewing has none.
 * One with no stat block rolls with a bonus the DM types beside it, never
 * a "+0" no one gave. The preset reads every effect over the DM's view and the request's
 * `spell`, and two choices roll the higher bonus. It sends `unanswered`,
 * so an answer that came first stands and this roll is refused before any
 * draw. Its result shows in the row itself, which the answer fills.
 */
function DmRollButton(props: { request: RollRequest; target: RollTarget; name: string }) {
  const { request, target, name } = props;
  const sourceButton = useRef<HTMLButtonElement | null>(null);
  const ui = useRoomUi();
  const sender = useRollSender();
  const store = useRoomStore();
  const actions = useRoomActions();
  const ref = useMemo(() => targetRef({ tokenId: target.tokenId, characterId: target.characterId }), [target.tokenId, target.characterId]);
  const creatures = useMemo(() => [ref], [ref]);
  const { dice } = useDiceView(creatures);
  const [busy, setBusy] = useState(false);
  const [text, setText] = useState("");
  const connected = useRoomView((s) => s.connection === "open");
  const rolls = dice ? creatureRolls(dice, ref) : null;
  const two = request.test.choices.length > 1;
  const bonuses = request.test.choices.map((_, i) => (rolls?.numbers ? bonusFor(rolls.numbers, testOf(request, i)) : null));
  const choice = two ? bestChoice(bonuses) : 0;
  const known = bonuses[choice] ?? null;
  const blocked = useRollBlocked();
  const { bonus, waits, error } = knownOrTyped(known, text, true);
  const test = testOf(request, choice);
  const picked = request.test.choices[choice]!;
  const roll = dmRoll({ bonus, typed: known === null, preset: dice ? presetFor(dice, ref, test, { rolls }) : null, ...(two ? { ability: ABILITY_ABBR[picked.ability] } : {}) });
  const valid = () => {
    const state = store.getState();
    const live = state.view?.rolls[request.id];
    const answer = live?.targets.find((t) => targetKey(t) === targetKey(target));
    return state.connection === "open" && live?.rev === request.rev && !!answer && !answered(answer) && answer.dice === undefined;
  };
  const tap = (override?: RollModeOverride) => {
    if (busy || bonus === null || !dice || !rolls) return;
    if (override && (blocked || !valid())) return;
    // Read again at the tap, so the effects and Magic Resistance then decide (doc 3 3.2).
    const now = dmRoll({ bonus, typed: known === null, preset: presetFor(dice, ref, test, { rolls }), override });
    const tag = actions.newId();
    const op = { t: "roll.dice" as const, tag, rollId: request.id, target: ref, ...(two ? { choice } : {}), ...now.fields, unanswered: true as const };
    const n = sendRoll(sender, op, {
      onAnswer: (answer, refusal) => {
        setBusy(false);
        if (store.getState().view?.rolls[request.id]) sender.receipts.announced(tag);
        if (answer !== "refused") return;
        ui.notify(refusal?.message === ANSWERED_MEANWHILE ? `${name} answered before your roll.` : (refusalWords(refusal) || "The roll was refused."), "error");
      },
    });
    if (n === null) ui.notify(NEEDS_CONNECTION, "error");
    else setBusy(true);
  };
  const menu = useRollModeMenu({
    source: JSON.stringify([requestRollSource(request, target), ref, choice, known, text, roll, dice ? presetFor(dice, ref, test, { rolls }) : null, rolls]),
    name: `${roll.label} for ${name}`,
    capability: { d20: true, visibility: "request" },
    disabled: busy || waits !== null || !connected,
    dm: true, valid: () => !blocked && !!dice && !!rolls && valid(),
    fallbackFocus: () => sourceButton.current?.closest("section")?.querySelector<HTMLButtonElement>("button[aria-expanded]") ?? null,
    onTap: () => tap(), onRoll: tap,
  });
  if (!dice || !rolls) return null;
  const button = (
    <>
      <Button
        {...menu.buttonProps}
        ref={(node) => { sourceButton.current = node; menu.buttonProps.ref(node); }}
        variant="quiet"
        size="sm"
        busy={busy}
        disabled={!connected || waits !== null}
        title={!connected ? NEEDS_CONNECTION : (waits ?? undefined)}
        aria-label={`${roll.label} for ${name}`}
        aria-describedby={menu.describe()}
        style={{ justifySelf: "start", padding: 0, fontSize: theme.font.small, textAlign: "left", ...menu.pressStyle }}
      >
        {roll.label}
      </Button>
      {menu.menu}
    </>
  );
  if (known !== null) return button;
  return (
    <span style={{ display: "flex", alignItems: "center", gap: theme.space(1), flexWrap: "wrap" }}>
      <Input
        aria-label={`Bonus for ${name}`}
        data-number=""
        value={text}
        typedOver=""
        placeholder="+0"
        enterKeyHint="done"
        autoComplete="off"
        maxLength={3}
        error={error}
        onChange={(e) => setText(e.target.value)}
        style={{ width: 64, flex: "none", textAlign: "center" }}
      />
      {button}
    </span>
  );
}
