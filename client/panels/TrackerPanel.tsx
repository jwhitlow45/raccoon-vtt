import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type MouseEvent, type PointerEvent as ReactPointerEvent, type ReactNode, type RefObject } from "react";
import { flushSync } from "react-dom";
import type { Token } from "#shared/model.ts";
import { MAX_ENTRIES_PER_OP, type EntryInput } from "#shared/protocol.ts";
import { floorsOf } from "#shared/rules/floors.ts";
import { creatureKey, orderRevealOf } from "#shared/rules/initiative.ts";
import { CutName } from "../components/CutName.tsx";
import { Empty } from "../components/Empty.tsx";
import { aboutOf, Act, Acts, ActionRow, ChooseLong, ChooseOne, Fold, Foot, Line, Main, Part, Parts, Remove, Together, TurnOn } from "../components/kinds/index.ts";
import { QuickStartLink, YourTurnLink } from "../features/guide/GuideLink.tsx";
import { Help } from "../components/Panel.tsx";
import { usePressGuard } from "../components/rowsInPlace.ts";
import { useSoundOn, setSoundOn } from "../features/encounter/alerts.ts";
import { AutoInitiativeControls, AutoInitiativeResult, useReroll, useStartFight, type Reroll } from "../features/encounter/AutoInitiative.tsx";
import { pressAfter, useShownRoll, useStartRoll, useStartWaiting, type StartFrom, type StartPress } from "../features/encounter/autoState.ts";
import { initiativeFoldsSlot } from "../features/encounter/folds.ts";
import { HpLog, useHpChanges } from "../features/encounter/HpLog.tsx";
import { setFollowTurn, useFollowTurn } from "../features/encounter/followTurn.ts";
import { useAddsOut, useAnyPending, useFightAhead, useRowFacts, useSortedEntries, useTurnTimer, useYou } from "../features/encounter/hooks.ts";
import {
  COMPACT_HEADER_PX,
  TURN_FOOT,
  addCandidates,
  dropIndex,
  entryBatches,
  entryLabel,
  entryName,
  hasStarted,
  orderHelpText,
  ownCandidates,
  reorderTie,
  roundHeaderForm,
  scoreFills,
  tieRun,
  turnFootFits,
  turnStatus,
  whoseTurn,
  type AddMode,
  type RoundHeaderForm,
  trackerRowKeys,
} from "../features/encounter/logic.ts";
import { sendJoin } from "../features/encounter/joinAway.ts";
import { requestPan } from "../features/encounter/pan.ts";
import { useEndTurn } from "../features/encounter/InitiativeStrip.tsx";
import { END_TURN_HINT, TimerClock } from "../features/encounter/parts.tsx";
import { clockText, timerChoices, timerLabel } from "../features/encounter/timer.ts";
import { pressTurn } from "../features/encounter/turnPress.ts";
import { EntryRow, ROW_AIR_PX, type RowDrag } from "../features/encounter/Row.tsx";
import { ValueEntry } from "../features/encounter/ValueEntry.tsx";
import { GroupHpEntry } from "../features/tokens/GroupHpEntry.tsx";
import { useFightJoin, type JoinState } from "../features/combat/state.ts";
import { useTurnWait } from "../features/combat/turnWait.ts";
import { SrdLoadFailed } from "../features/monsters/SrdLoadFailed.tsx";
import type { PanelProps } from "../features/panels.ts";
import { useAskedFirst } from "../features/rolls/askCard.ts";
import { useFolds } from "../lib/folds.ts";
import { handFocusNow, pressedControl } from "../lib/handFocus.ts";
import { pointerWasLast } from "../lib/inputModality.ts";
import { GAPS, KIND_SIZES } from "../lib/kindLooks.ts";
import { nearestHome } from "../lib/opener.ts";
import { displayName, footprint } from "../lib/scene.ts";
import { useLeaveFirst } from "../lib/sheetSwipe.ts";
import { theme } from "../lib/theme.ts";
import { briefNoticesPx, passingNoticesPx } from "../components/briefNotices.ts";
import { usePressExpect } from "../state/press.ts";
import { useRoomScope, useScoped } from "../state/scope.ts";
import { useKeyHint, withKey } from "../state/shortcuts.ts";
import { useRoomActions, useRoomStore, useRoomUi, useRoomView } from "../state/view.ts";
import { effectiveZoom, layoutSize } from "../features/device/layout.ts";
import { uiScale } from "../features/device/settings.ts";
import { TURN_SOUND, TURN_SOUND_HELP } from "../features/sound/panel/words.ts";
import { useLabels } from "../state/labels.ts";
import type { Label } from "../lib/labels.ts";
import { pointerWords } from "../lib/pointerWords.ts";

/**
 * The initiative tracker (features section 10, design 9.4). Players roll at
 * the table or in D&D Beyond and type the result. The DM types monster rolls
 * too, or lets auto initiative roll them on the DM's own device.
 *
 * The DM builds the fight, enters or rolls monster initiative, settles ties
 * by dragging, and steps turns. Players add their own characters, type
 * their own rolls, see the order as projected for them, and end their own
 * turn. Players' encounter ops scan the whole encounter, so they are never
 * predicted (design 7.4): their buttons spin until the server's event lands.
 */
export default function TrackerPanel(props: PanelProps) {
  const you = useYou();
  const running = useRoomView((s) => !!s.view?.encounter);
  const [editingValues, setEditingValues] = useState(false);
  const dm = you.role === "dm";
  // The form takes the place of the order, and a trigger typed in a row's options would go with it.
  const leaveFirst = useLeaveFirst();

  useEffect(() => {
    if (!running) setEditingValues(false);
  }, [running]);

  const [press, setPress] = useState<FightPress | null>(null);
  const waits = useAnyPending(press?.ops ?? NO_OPS);
  const box = useFocusAcross(running, waits && press !== null ? press.by : null);
  const pressed = (ops: readonly number[] | null) => {
    if (ops !== null && ops.length > 0) setPress({ by: document.activeElement, ops });
  };

  // A start and an end change all the panel holds, under the finger that pressed.
  const guard = usePressGuard([running ? "fight" : "rest"]);
  const started = useRoomView((s) => (s.view?.encounter ? hasStarted(s.view.encounter) : false));
  // Before the first turn a player's foot would hold nothing to press and take the order's room.
  const foot = useTurnFoot(box) && (dm || started);

  if (!running) {
    return (
      <div ref={box} {...guard} style={TEXT}>
        <Parts>
          <Empty action={dm ? <QuickStartLink section="the-fight" /> : <YourTurnLink />}>No fight is running.</Empty>
          {dm ? <StartFight selectedTokenId={props.selectedTokenId} onPress={pressed} /> : null}
          <ThisDevice />
        </Parts>
      </div>
    );
  }

  const end = dm ? <EndFight onPress={pressed} /> : undefined;
  return (
    <div ref={box} {...guard} style={TEXT}>
      <Parts>
        <RoundSection
          foot={foot}
          editing={dm && editingValues}
          end={editingValues ? end : <SelectedCreatures beside={end} />}
        >
          {dm && editingValues ? <ValueEntryFromView onDone={() => setEditingValues(false)} /> : <EntryList close={props.close} />}
        </RoundSection>
        {dm ? (
          <DmFolds selectedTokenId={props.selectedTokenId} editingValues={editingValues} onEditValues={() => leaveFirst(() => setEditingValues(true))} />
        ) : (
          <>
            <OrderHelp />
            <JoinFight />
            <div>
              <HpChangesFold />
            </div>
            <ThisDevice />
          </>
        )}
        {foot ? (
          <Foot>
            <TurnControls place="foot" />
          </Foot>
        ) : null}
      </Parts>
    </div>
  );
}

const TEXT: CSSProperties = { fontSize: theme.font.body14 };
const COLUMN: CSSProperties = { gridTemplateColumns: "minmax(0, 1fr)" };

/**
 * Whether the turn controls stand in a foot under the list, where a thumb
 * reaches Next: in a phone's sheet, as long as it is tall enough for the
 * foot to stay in view (logic.ts turnFootFits). In the side panel, and in a
 * shorter sheet, as on a phone held sideways, they stay in the header, which
 * has a form for a short panel. What "Your turn", a toast and
 * "Reconnecting…" take from the sheet while they show counts as its own, so
 * none of them moves Next. It is
 * measured with no fight too, so the first turn button that a start draws,
 * and that takes the focus, is the one that stays.
 *
 * A sheet that has just opened grows as its page fills, and the controls then
 * go from the header to the foot. The header's going moves up all that
 * stands under it, so a page already scrolled is scrolled back by as much:
 * the room's search had just put what it was asked for at the top, and it
 * went out of sight.
 */
function useTurnFoot(box: RefObject<HTMLElement | null>): boolean {
  const [foot, setFoot] = useState(false);
  useLayoutEffect(() => {
    const scroller = box.current?.closest<HTMLElement>("[data-rvtt-sheet] [data-pane-body]");
    if (!scroller) return;
    const measure = () => {
      if (hiddenNow(scroller)) return;
      const pad = getComputedStyle(scroller);
      const side = (parseFloat(pad.paddingLeft) || 0) + (parseFloat(pad.paddingRight) || 0);
      setFoot(turnFootFits({ height: scroller.clientHeight + briefNoticesPx(scroller), width: scroller.clientWidth - side, under: parseFloat(pad.paddingBottom) || 0 }));
    };
    // Committed before the frame paints, as the header's form is (RoundSection).
    const observer = new ResizeObserver(() => {
      const under = scroller.scrollTop > 0 ? box.current?.querySelector("[data-round-section]")?.lastElementChild : null;
      const stood = under?.getBoundingClientRect().top;
      flushSync(measure);
      if (!under?.isConnected || stood === undefined) return;
      const moved = under.getBoundingClientRect().top - stood;
      if (moved !== 0) scroller.scrollTop += moved / effectiveZoom(scroller);
    });
    observer.observe(scroller);
    measure();
    return () => observer.disconnect();
  }, [box]);
  return foot;
}

/**
 * Whether the sheet is hidden with the panel kept in it. It has no size
 * then, so nothing is measured: the sheet comes back with the form it had,
 * and the order scrolled to where it was. A form picked for no room would
 * be put right as the sheet shows, moving the order under the scroll.
 */
function hiddenNow(scroller: HTMLElement): boolean {
  return scroller.clientHeight === 0;
}

/** What a fight's start and its end leave focus on: the turn button, and the first way to start another. */
const NEXT_CONTROL = { started: '[data-rvtt-action="turn"]:not(:disabled)', ended: "[data-fight-starts] button:not(:disabled)" } as const;

/** This device's press that ends or starts the fight: the button it was made on, and the ops it sent. */
type FightPress = { by: Element | null; ops: readonly number[] };

/**
 * Focus as a fight starts or ends, which swaps all the panel holds and so
 * takes the control that has focus with it: focus fell to the page after
 * End the fight and after a way to start one. For a keyboard it goes to the
 * DM's next control, but only from the button whose own press ended or
 * started the fight: `pressed`, while that press waits for the server. From
 * anything else, as where another device ended the fight, it goes to the
 * panel's own home, its tab or its sheet's heading, since the Enter meant
 * for a number being typed would press that next control and start a fight.
 * Focus that stood elsewhere stays, as on the map after an Initiative typed
 * here.
 *
 * After a click or a tap nothing moves: the button would take focus with no
 * ring to show it (lib/inputModality.ts), and the Space that then holds the
 * map for a drag would press it and start another fight.
 */
export function useFocusAcross(running: boolean, pressed: Element | null): RefObject<HTMLDivElement | null> {
  const box = useRef<HTMLDivElement>(null);
  const was = useRef(running);
  // As last drawn, since the server's answer that flips the fight also ends the press's wait.
  const waited = useRef(pressed);
  // Read as the change is drawn, while the controls it takes away still stand. By the layout effect focus is on the page, and React sends no blur to tell where it was.
  const active = was.current === running ? null : document.activeElement;
  const lost = active !== null && box.current?.contains(active) ? active : null;
  useLayoutEffect(() => {
    const own = pressed ?? waited.current;
    waited.current = pressed;
    if (was.current === running) return;
    was.current = running;
    const at = box.current;
    if (at === null || lost === null || pointerWasLast()) return;
    if (lost === own && handFocusNow(at, lost, [running ? NEXT_CONTROL.started : NEXT_CONTROL.ended])) return;
    if (!lost.isConnected && pressedControl() === null) nearestHome(at)?.focus();
  }, [running, pressed]);
  return box;
}

// ---------------------------------------------------------------- turns

/** A full header's height before it is first measured: the sheet's 56 px. */
const FULL_HEADER_GUESS = 56;

/** A standard row's height while the order has none to measure: its button and the air over and under it. */
const STANDARD_ROW_GUESS = KIND_SIZES.line + 2 * ROW_AIR_PX;

/**
 * The round section: the turn controls as its header, then the order
 * (docs/design/design-v1-combat-flow.md 3.1), then `end`: Multi-select and
 * the DM's End the fight, under the last row, where DMs look for it. With
 * `foot` the turn controls stand in the panel's foot (useTurnFoot) and there
 * is no header. Else the header sticks to
 * the top of the pane while the order scrolls under it. A sticky box never
 * leaves its parent, so once the section's end scrolls past, the header
 * leaves with it, with no script. The section is a plain block, since a
 * sticky grid item could not move outside its own row.
 *
 * It measures the pane's scroller (`data-pane-body`), the header and the
 * order's standard rows (`data-standard-row`), and picks the header's form
 * by the rule in roundHeaderForm, so a whole standard row always shows
 * under a stuck header. The full header's height is kept from when it last
 * showed full, since the compact one cannot measure it. In the very short
 * sheet, "Your turn" and a toast push the body down for a few seconds,
 * which is when End turn or Next is wanted, so the room they take counts
 * as the body's (components/briefNotices.ts passingNoticesPx) and the header
 * keeps its form while they show. The compact row's least width is kept
 * from when it last showed, as the full height is, and measured again
 * whenever its words or buttons change, which resize nothing it observes.
 * While another form shows, a change to them makes the width kept stale,
 * so it is dropped and the compact row tried again, which measures it
 * before the frame paints (FU31 review F2).
 */
function RoundSection(props: { foot: boolean; editing: boolean; end: ReactNode; children: ReactNode }) {
  const sectionRef = useRef<HTMLElement>(null);
  const headerRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const [form, setForm] = useState<RoundHeaderForm>("full");
  const [headerPx, setHeaderPx] = useState(0);
  const formRef = useRef(form);
  formRef.current = form;
  const fullPx = useRef(0);
  const compactNeed = useRef(0);
  const { foot } = props;
  // The order and the form that types several values stand in one place, so a press of one never lands on the other.
  const guard = usePressGuard([props.editing ? "values" : "order"]);
  const measureRef = useRef<() => void>(() => {});
  const remeasure = useCallback(() => measureRef.current(), []);
  const contentChanged = useCallback(() => {
    if (formRef.current !== "compact") compactNeed.current = 0;
    measureRef.current();
  }, []);

  useLayoutEffect(() => {
    const header = headerRef.current;
    const list = listRef.current;
    const scroller = sectionRef.current?.closest<HTMLElement>("[data-pane-body]");
    if (!header || !list || !scroller) {
      setForm("static");
      return;
    }
    const measure = () => {
      if (hiddenNow(scroller)) return;
      if (formRef.current !== "compact" && header.offsetHeight > 0) fullPx.current = header.offsetHeight;
      const row = header.firstElementChild instanceof HTMLElement ? header.firstElementChild : null;
      if (formRef.current === "compact" && row) compactNeed.current = compactNeedPx(row);
      const next = roundHeaderForm({
        scroller: scroller.clientHeight + passingNoticesPx(scroller),
        fullHeader: fullPx.current || FULL_HEADER_GUESS,
        // The compact form's bottom padding is 0, so its height follows from the pane's top padding it takes back.
        compactHeader: (parseFloat(getComputedStyle(header).paddingTop) || 0) + COMPACT_HEADER_PX + theme.line.border,
        row: standardRowPx(list),
        width: row?.offsetWidth ?? 0,
        compactNeed: compactNeed.current,
      });
      formRef.current = next;
      setForm(next);
      setHeaderPx(header.offsetHeight);
    };
    // Committed in the observer's callback, before the frame paints, so no frame shows the form the old size picked (W7-FC-1).
    const observer = new ResizeObserver(() => flushSync(measure));
    observer.observe(scroller);
    observer.observe(header);
    // The order's own size changes as rows come, go, open their options or gain companions.
    observer.observe(list);
    measureRef.current = measure;
    measure();
    return () => {
      observer.disconnect();
      measureRef.current = () => {};
    };
  }, [foot]);

  const sticks = !foot && form !== "static";
  return (
    <section
      ref={sectionRef}
      data-round-section=""
      style={{ display: "block", ["--round-header-h" as string]: `${sticks ? headerPx : 0}px` }}
    >
      {foot ? null : <div
        ref={headerRef}
        data-round-header=""
        data-form={form}
        style={{
          // The pane's padding taken back by the margin, so stuck its opaque fill meets the scroller's top and sides with no
          // row showing past it. In the side panel it has as much room over its words as under them.
          margin: `calc(-1 * ${PAD_TOP}) calc(-1 * ${PAD_X}) ${theme.space(2)}px`,
          padding: form === "compact" ? `${PAD_TOP} ${PAD_X} 0` : `${HEAD_TOP} ${PAD_X} ${theme.space(2) - theme.line.border}px`,
          background: theme.color.surface,
          borderBottom: `${theme.line.border}px solid ${theme.color.border}`,
          ...(sticks ? { position: "sticky", top: `calc(-1 * ${PAD_TOP})`, zIndex: theme.z.stickyHeader } : null),
        }}
      >
        <TurnControls place={form === "compact" ? "compact" : "head"} onCompactShown={remeasure} onContentChange={contentChanged} />
      </div>}
      <div ref={listRef} {...guard}>
        {props.children}
      </div>
      <div style={{ marginTop: theme.space(4), display: "grid", ...COLUMN, gap: theme.space(4) }}>{props.end}</div>
    </section>
  );
}

/**
 * The least width the compact row needs for "Round N" and its clock whole:
 * its width now, less the room its heading leaves after them, or with what
 * the heading cuts of them, in layout px. The rects are in the page's
 * pixels, which an interface size other than 100% scales and offsetWidth
 * does not.
 */
function compactNeedPx(row: HTMLElement): number {
  const heading = row.querySelector<HTMLElement>("[data-compact-heading]");
  const words = heading ? Array.from(heading.querySelectorAll<HTMLElement>("[data-round-words], [role='timer']")) : [];
  if (!heading || words.length === 0 || row.offsetWidth === 0) return 0;
  const scale = row.getBoundingClientRect().width / row.offsetWidth;
  const cut = Math.max(...words.map((w) => w.getBoundingClientRect().right)) - heading.getBoundingClientRect().right;
  return row.offsetWidth + cut / scale;
}

/** The shortest standard row in the order with the gap after it, or a row's usual height while there is none. */
function standardRowPx(list: HTMLElement): number {
  const rows = Array.from(list.querySelectorAll<HTMLElement>("[data-standard-row]"), (row) => row.offsetHeight).filter((px) => px > 0);
  if (rows.length === 0) return STANDARD_ROW_GUESS;
  const order = list.querySelector<HTMLElement>("[data-standard-row]")!.parentElement;
  const gap = order ? parseFloat(getComputedStyle(order).rowGap) || 0 : 0;
  return Math.min(...rows) + gap;
}

/** The scrolling pane's padding, which its body publishes (components/Sheet.tsx paneBodyPadding). 0 outside a pane. */
const PAD_TOP = "var(--pane-pad-top, 0px)";
const PAD_X = "var(--pane-pad-x, 0px)";
/** Over the round header's words: 8 px, as under them with its edge, and in a sheet, whose own header stands right over it, its 4. */
const HEAD_TOP = `min(${PAD_TOP}, ${theme.space(2)}px)`;

/** Both words of the DM's turn button, so it is as wide before the first turn as after it. */
const TURN_FACES = [{ words: "Start" }, { words: "Next" }] as const;

const NOTHING = () => {};

/**
 * The round, whose turn it is and what moves it: Previous and Next for the
 * DM, End turn for the player whose turn it is. `head` and `compact` are the
 * forms of the header over the order (RoundSection), and `foot` stands under
 * the panel's page, where the round and the buttons share the width by fixed
 * parts: none of it comes from the name, so Next stands in one place on
 * every turn. The name ends in dots there and "'s turn" stays whole.
 */
function TurnControls(props: { place: "head" | "compact" | "foot"; onCompactShown?(): void; onContentChange?(): void }) {
  const labels = useLabels();
  const you = useYou();
  const actions = useRoomActions();
  const store = useRoomStore();
  const scope = useRoomScope();
  const round = useRoomView((s) => s.view?.encounter?.round ?? 1);
  const activeEntryId = useRoomView((s) => s.view?.encounter?.activeEntryId ?? null);
  const started = useRoomView((s) => (s.view?.encounter ? hasStarted(s.view.encounter) : false));
  const canGoBack = useRoomView((s) => (s.view?.encounterHistory.length ?? 0) > 0);
  // The DM's turn change shows once the server answers it, and until then Previous and Next are busy and send nothing more.
  const turnWait = useTurnWait();
  const turnPress = (t: "encounter.next" | "encounter.prev", press: MouseEvent) => {
    if (!turnWait.waits) pressTurn({ actions, getState: store.getState, scope }, t, press.timeStamp);
  };
  const entries = useSortedEntries();
  const facts = useRowFacts();
  const endTurn = useEndTurn();
  const timer = useTurnTimer();
  const active = entries.find((e) => e.id === activeEntryId);
  const status = turnStatus({ entries, activeEntryId, mine: facts.mine });

  const whose = whoseTurn({ dm: you.role === "dm", started, activeName: active ? entryName(facts.view, active, labels) : null, yours: status === "yours" });
  const { line } = whose;
  const who = active ? entryLabel(facts.view, active, labels) : { name: whose.name };
  const ends = you.role === "dm" ? (activeEntryId === null ? "start" : "next") : status === "yours" || endTurn.waiting ? `end ${endTurn.waiting}` : "none";
  // Its figures are all one width, so only its length and whether time is up change the clock's.
  const clock = timer && active ? `${timer.over} ${clockText(timer).length}` : "none";
  const { place, onCompactShown = NOTHING, onContentChange = NOTHING } = props;
  const compact = place === "compact";
  useLayoutEffect(() => {
    if (compact) onCompactShown();
  }, [compact, onCompactShown]);
  // What the compact row needs beside its buttons changes with the round, the clock's words and the buttons, none of which resizes the header (FU30-ROUND-COMPACT).
  // Not keyed on the form, which a change of form it makes would then change again.
  useLayoutEffect(() => onContentChange(), [onContentChange, round, clock, ends]);
  const heading = compact ? (
    /*
     * One line. Only the whose-turn words after the round and its clock are
     * cut: an ellipsis over the whole line landed on the end of the round
     * or its clock wherever less than its own width was left after them
     * (FU31 review ASTRA-01). Where the round and its clock do not fit, the
     * header leaves this form (roundHeaderForm). The whole whose-turn text
     * stays in it, so a screen reader reads all of it, and the spaces
     * between the parts keep its words apart there.
     */
    <div data-compact-heading="" style={{ flex: 1, minWidth: 0, display: "flex", alignItems: "center", gap: theme.space(1), overflow: "hidden", whiteSpace: "nowrap" }}>
      <span data-round-words="" style={{ flex: "none", fontWeight: theme.weight.bold, fontVariantNumeric: "tabular-nums" }}>Round {round}</span>
      {timer && active ? (
        <>
          {" "}
          <TimerClock state={timer} size={theme.font.body14} icon />
        </>
      ) : null}{" "}
      <WhoseTurn line={line} who={who} fontPx={theme.font.body14} style={{ flex: "1 1 0" }} />
    </div>
  ) : (
    // Never narrower than "Round N" or its clock, the wider of the two (its least width, as a flex item's is by default), so
    // where the buttons leave it less, they go under the heading rather than over either (ICONS2B-OPUS-06, FU30-OPUS-1).
    <div style={place === "foot" ? { flex: `1 1 ${TURN_FOOT.words}px`, minWidth: 0 } : { flex: 1 }}>
      {/* Beside the DM's Previous and Next, "Time's up +1:05" leaves no room, so the clock goes under the round rather than splitting "Round" from its number. */}
      <div style={{ display: "flex", flexWrap: "wrap", alignItems: "baseline", columnGap: theme.space(2) }}>
        <span style={{ fontSize: theme.font.title, fontWeight: theme.weight.bold, whiteSpace: "nowrap", fontVariantNumeric: "tabular-nums" }}>Round {round}</span>
        {timer && active ? <TimerClock state={timer} size={theme.font.body14} icon /> : null}
      </div>
      {/* No width of its own in the heading's least width, which the round and its clock alone set: it fills the heading. */}
      <WhoseTurn line={place === "foot" && !started ? whose.name : line} who={who} fontPx={theme.font.small} style={{ width: 0, minWidth: "100%" }} />
    </div>
  );

  const dm = you.role === "dm";
  const ending = status === "yours" || endTurn.waiting;
  const next = (
    <NextButton start={activeEntryId === null} disabled={entries.length === 0} wait={turnWait} tight={place !== "foot"} onClick={(e) => turnPress("encounter.next", e)} />
  );
  // The wait's spinner is Next's alone, and over the order it stands in the word's place: its room would be taken from the name of who acts.
  const previous = (
    <Act why={canGoBack ? undefined : "No turn before this one"} aria-busy={turnWait.waits || undefined} onClick={(e) => turnPress("encounter.prev", e)} aria-label="Previous turn">
      Previous
    </Act>
  );
  const end = <EndTurnButton waiting={endTurn.waiting} onClick={endTurn.end} />;

  if (place === "foot") {
    return (
      // The buttons stand on the foot's last line, so what the clock adds over them moves neither.
      <div data-turn-foot="" style={{ display: "flex", flexWrap: "wrap", alignItems: "flex-end", gap: TURN_FOOT.gap }}>
        {heading}
        {dm || ending ? <div style={{ flex: `1 1 ${TURN_FOOT.buttons}px`, minWidth: 0 }}>{dm ? <ActionRow act={previous} main={next} /> : <ActionRow main={end} />}</div> : null}
      </div>
    );
  }
  return (
    // The compact form stays one line, as the round section's form rule counts it (roundHeaderForm). The full one wraps its buttons under the heading, together and at the end.
    <div style={{ display: "flex", flexWrap: compact ? undefined : "wrap", alignItems: "center", gap: theme.space(2), minHeight: compact ? COMPACT_HEADER_PX : undefined }}>
      {heading}
      {dm || ending ? (
        <div style={{ display: "flex", alignItems: "center", gap: theme.space(2), marginInlineStart: "auto" }}>
          {dm ? (
            <>
              {previous}
              {next}
            </>
          ) : (
            end
          )}
        </div>
      ) : null}
    </div>
  );
}

/** The DM's Next, or Start before the first turn. One action with the strip's pill (encounter/parts.tsx NextPill), under one name. */
function NextButton(props: { start: boolean; disabled: boolean; wait: { waits: boolean; shown: boolean }; tight: boolean; onClick(press: MouseEvent): void }) {
  const { start, wait } = props;
  // N's key in the hover title only: a wider Next would change the widths the compact row's form is chosen by.
  const keys = useKeyHint("turn");
  return (
    <Main
      faces={TURN_FACES}
      disabled={props.disabled}
      busy={wait.shown}
      busyWords="Moving to the next turn"
      busyIn={props.tight ? "words" : undefined}
      aria-busy={wait.waits || undefined}
      title={keys ? withKey(start ? "Start" : "Next turn", keys) : undefined}
      aria-label={start ? undefined : "Next turn"}
      data-rvtt-action="turn"
      aria-keyshortcuts={keys?.aria}
      onClick={props.onClick}
    >
      {start ? "Start" : "Next"}
    </Main>
  );
}

/** A player's End turn, on their own turn, with the strip's pill's words and hint, and outlined as it is while a card asks this player for a roll, a death save included (encounter/parts.tsx EndTurnPill). */
export function EndTurnButton(props: { waiting: boolean; onClick(press: MouseEvent): void }) {
  const keys = useKeyHint("turn");
  const second = useAskedFirst();
  return (
    <Main
      solid={!second}
      busy={props.waiting}
      busyWords="Ending your turn"
      title={keys ? `${withKey("End turn", keys)}. ${END_TURN_HINT}` : END_TURN_HINT}
      data-rvtt-action="end-turn"
      aria-keyshortcuts={keys?.aria}
      onClick={props.onClick}
    >
      End turn
    </Main>
  );
}

const TURN_TAIL = "'s turn";

/** Whose turn it is, on one line: a long name is cut before its number, and "'s turn" stands right after both. A line that names nobody ("Your turn") is its own words. */
function WhoseTurn(props: { line: string; who: Label; fontPx: number; style: CSSProperties }) {
  const names = props.line.endsWith(TURN_TAIL);
  return (
    <CutName
      data-whose-turn=""
      label={names ? props.who : { name: props.line }}
      after={names ? TURN_TAIL : ""}
      fontPx={props.fontPx}
      weight={theme.weight.regular}
      style={{ ...props.style, color: theme.color.textMuted }}
    />
  );
}

// ---------------------------------------------------------------- rows

type DragState = {
  id: string;
  from: number;
  pointerId: number;
  startY: number;
  dy: number;
  /** Row centers in client pixels, measured when the drag began. */
  mids: number[];
  height: number;
  run: { start: number; end: number };
  target: number;
};

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/**
 * The order, with drag-to-reorder for ties (design 9.4). Only the handle
 * starts a drag, so scrolling the list never moves a row, and a drag stays
 * inside its tie because the order is value first. Move up and Move down in
 * a row's options do the same without dragging.
 */
function EntryList(props: { close(): void }) {
  const entries = useSortedEntries();
  const activeEntryId = useRoomView((s) => s.view?.encounter?.activeEntryId ?? null);
  const selectedIds = useRoomView((s) => s.local.selectedIds);
  const multi = useRoomView((s) => s.local.multi);
  const you = useYou();
  const facts = useRowFacts();
  const actions = useRoomActions();
  const store = useRoomStore();
  const ui = useRoomUi();
  const scope = useRoomScope();
  const dm = you.role === "dm";
  const [expanded, setExpanded] = useState<string | null>(null);
  const [drag, setDrag] = useState<DragState | null>(null);
  const dragRef = useRef<DragState | null>(null);
  dragRef.current = drag;
  const rows = useRef(new Map<string, HTMLLIElement>());
  const order = useRef<HTMLOListElement>(null);
  const linePx = useWidth(order, entries.length > 0);

  // A change from the server mid-drag can move rows under the finger, so the drag gives up.
  useEffect(() => setDrag(null), [entries]);

  const reorder = (entryId: string, to: number) => {
    const order = reorderTie(entries, entryId, to);
    if (order) actions.dispatch({ t: "encounter.reorder", entryIds: order });
  };

  // A row tap does what a tap on the token does (features section 10):
  // select it and open its action bar on the map. A phone's sheet would
  // cover that bar, so it closes, and the map moves only if the token is
  // hidden in what then shows (canvas/clearMap.ts).
  const show = (tokenId: string | undefined) => {
    const token = tokenId !== undefined ? facts.view.tokens[tokenId] : undefined;
    if (!token) return;
    // While selecting several, a row tap only picks the creature for the
    // shared HP entry below the list, which stands in for the map's bar.
    if (multi) {
      ui.tap(token.id);
      ui.showActions(false);
      return;
    }
    // A creature on another floor of the scene: that floor shows first, and the camera keeps its place unless the creature is hidden there, since floors line up square for square (docs/design/design-v1-floors.md 7.6).
    if (token.sceneId !== store.getState().sceneId) actions.showFloor(token.sceneId, [token.id]);
    ui.tap(token.id);
    props.close();
    requestPan(scope, { sceneId: token.sceneId, how: "showIfHidden", tokenId: token.id, by: "hand" });
  };

  const handleFor = (index: number): NonNullable<RowDrag["handle"]> => ({
    onPointerDown(e: ReactPointerEvent<HTMLElement>) {
      if (e.pointerType === "mouse" && e.button !== 0) return;
      const entry = entries[index];
      if (!entry) return;
      e.preventDefault();
      e.currentTarget.setPointerCapture(e.pointerId);
      const mids = entries.map((row) => {
        const r = rows.current.get(row.id)?.getBoundingClientRect();
        return r ? r.top + r.height / 2 : 0;
      });
      const height = rows.current.get(entry.id)?.getBoundingClientRect().height ?? STANDARD_ROW_GUESS;
      setDrag({ id: entry.id, from: index, pointerId: e.pointerId, startY: e.clientY, dy: 0, mids, height, run: tieRun(entries, index), target: index });
    },
    onPointerMove(e: ReactPointerEvent<HTMLElement>) {
      const d = dragRef.current;
      if (!d || d.pointerId !== e.pointerId) return;
      const here = d.mids[d.from]!;
      const dy = clamp(e.clientY - d.startY, d.mids[d.run.start]! - here, d.mids[d.run.end - 1]! - here);
      const target = clamp(dropIndex(d.mids, d.from, here + dy), d.run.start, d.run.end - 1);
      if (dy !== d.dy || target !== d.target) setDrag({ ...d, dy, target });
    },
    onPointerUp(e: ReactPointerEvent<HTMLElement>) {
      const d = dragRef.current;
      if (!d || d.pointerId !== e.pointerId) return;
      setDrag(null);
      reorder(d.id, d.target);
    },
    onPointerCancel() {
      setDrag(null);
    },
  });

  const offsetOf = (index: number): number => {
    if (!drag) return 0;
    if (index === drag.from) return drag.dy;
    if (drag.from < drag.target && index > drag.from && index <= drag.target) return -drag.height;
    if (drag.target < drag.from && index >= drag.target && index < drag.from) return drag.height;
    return 0;
  };

  // Opening a row's options shuts another row's, and where those stood over it the pressed row moves up under the finger.
  const [pulledUp, setPulledUp] = useState(0);
  const expand = (id: string) => {
    if (expanded !== null && expanded !== id && entries.findIndex((e) => e.id === expanded) < entries.findIndex((e) => e.id === id)) setPulledUp((n) => n + 1);
    setExpanded(expanded === id ? null : id);
  };
  // A double tap's second half may still be down on a Roll as its total lands, and would roll for the creature that comes up there, or open it and close the sheet. A typed value moves rows too, and the tap that ends the typing is meant for where it lands.
  const rollGone = useCallback(() => setPulledUp((n) => n + 1), []);
  const guard = usePressGuard(trackerRowKeys(entries.map((e) => e.id), pulledUp));

  if (entries.length === 0) {
    return <Empty>{dm ? "Nobody is in the fight yet. Add tokens below." : "Nobody is on the list yet."}</Empty>;
  }

  return (
    <ol ref={order} {...guard} style={{ margin: 0, padding: 0, display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: 0 }}>
      {entries.map((entry, index) => {
        const run = tieRun(entries, index);
        const tied = run.end - run.start > 1;
        const rowDrag: RowDrag | null = dm
          ? {
              ...(tied ? { handle: handleFor(index) } : {}),
              offset: offsetOf(index),
              dragging: drag?.id === entry.id,
              canMoveUp: tied && index > run.start,
              canMoveDown: tied && index < run.end - 1,
              moveBy: (step) => reorder(entry.id, index + step),
            }
          : null;
        return (
          <EntryRow
            key={entry.id}
            entry={entry}
            active={entry.id === activeEntryId}
            role={you.role}
            mine={facts.mine(entry)}
            expanded={expanded === entry.id}
            picking={multi}
            selected={multi && entry.tokenId !== undefined && selectedIds.includes(entry.tokenId)}
            onExpand={() => expand(entry.id)}
            onShow={() => show(entry.tokenId)}
            onRollGone={rollGone}
            onShowToken={show}
            drag={rowDrag}
            linePx={linePx}
            rowRef={(el) => {
              if (el) rows.current.set(entry.id, el);
              else rows.current.delete(entry.id);
            }}
          />
        );
      })}
    </ol>
  );
}

/** An element's width while `on`, kept current as it resizes. 0 until measured. */
function useWidth(ref: RefObject<HTMLElement | null>, on: boolean): number {
  const [px, setPx] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!on || !el) return;
    const measure = () => setPx(el.clientWidth);
    measure();
    // Committed in the observer's callback, before the frame paints, so no frame shows the rows built for the old width.
    const observer = new ResizeObserver(() => flushSync(measure));
    observer.observe(el);
    return () => observer.disconnect();
  }, [ref, on]);
  return px;
}

function ValueEntryFromView(props: { onDone(): void }) {
  const entries = useSortedEntries();
  return <ValueEntry entries={entries} onDone={props.onDone} />;
}

/** Multi-select and End the fight under the order. Where the two don't fit on one line, as at 320 px and 130%, they stand as far apart as two groups. */
const UNDER_ORDER: CSSProperties = { display: "flex", flexWrap: "wrap", alignItems: "center", gap: GAPS.groups };

/**
 * "Multi-select" for the tracker, and one damage or healing entry for
 * every creature picked (features section 10). Picks can also come from the
 * map, with the same mode or Shift.
 *
 * `beside` is the DM's End the fight. It ends the switch's own line, over
 * what a pick brings, so picking moves it nowhere.
 */
function SelectedCreatures(props: { beside?: ReactNode }) {
  const labels = useLabels();
  const ui = useRoomUi();
  const multi = useRoomView((s) => s.local.multi);
  const selectedIds = useRoomView((s) => s.local.selectedIds);
  const tokens = useRoomView((s) => s.view?.tokens);
  const picked = useMemo(() => selectedIds.flatMap((id) => tokens?.[id] ?? []), [selectedIds, tokens]);
  const mode = (
    <TurnOn hint={pointerWords("Tap rows or tokens to pick creatures, then enter damage or healing once for all of them.")} on={multi} onChange={(on) => ui.setMultiSelect(on)}>
      Multi-select
    </TurnOn>
  );
  return (
    <Together>
      {props.beside ? (
        <div style={UNDER_ORDER}>
          <div style={{ flex: "0 1 auto", minWidth: 0 }}>{mode}</div>
          <div style={{ flex: "1 1 auto", minWidth: 0 }}>{props.beside}</div>
        </div>
      ) : (
        mode
      )}
      {picked.length >= 2 ? (
        <>
          <span style={{ overflowWrap: "anywhere" }}>
            <strong>{picked.length} selected:</strong> {picked.map((t) => displayName(t, labels)).join(", ")}
          </span>
          <GroupHpEntry tokens={picked} place="panel" />
          <Line>
            <Act onClick={() => ui.select(null)}>Clear the selection</Act>
          </Line>
        </>
      ) : multi ? (
        <Help>{picked.length === 1 ? pointerWords("{name} is picked. Tap more rows.", { name: displayName(picked[0]!, labels) }) : pointerWords("Tap rows to pick creatures.")}</Help>
      ) : null}
    </Together>
  );
}

// ---------------------------------------------------------------- building the fight

const NO_CANDIDATES: Record<AddMode, Token[]> = { selected: [], scene: [], visible: [] };
const NO_OPS: readonly number[] = [];

/**
 * The whole view, since "Visible to players" asks projection's own rule,
 * which reads both fog layers and the party's sight besides the tokens.
 * `floors` widens the floor on screen to a set of floors, for a fight on
 * every floor.
 */
function useCandidates(selectedTokenId: string | null, floors: ReadonlySet<string> | null = null): Record<AddMode, Token[]> {
  const labels = useLabels();
  const view = useRoomView((s) => s.view);
  const sceneId = useRoomView((s) => s.sceneId);
  // A start still waiting for its answer counts, so its creatures are not offered again.
  const fight = useFightAhead();
  return useMemo(() => {
    if (!view) return NO_CANDIDATES;
    const on = floors ?? sceneId;
    return {
      selected: addCandidates(view, on, "selected", selectedTokenId, labels, fight),
      scene: addCandidates(view, on, "scene", selectedTokenId, labels, fight),
      visible: addCandidates(view, on, "visible", selectedTokenId, labels, fight),
    };
  }, [view, sceneId, floors, selectedTokenId, fight]);
}

/** Where a new fight's creatures come from on a scene with floors (docs/design/design-v1-floors.md phase 4, 9.4). */
type FightFloors = "this" | "every";

/** The floors of the scene on screen while it has two or more, kept while the scenes are, else null. */
function useSceneFloors(): ReadonlySet<string> | null {
  const scenes = useRoomView((s) => s.view?.scenes);
  const sceneId = useRoomView((s) => s.sceneId);
  return useMemo(() => {
    if (!scenes || sceneId === null) return null;
    const floors = floorsOf({ scenes }, sceneId);
    return floors.length > 1 ? new Set(floors.map((f) => f.id)) : null;
  }, [scenes, sceneId]);
}

/**
 * The rows tokens join a fight with, by the rule every path into a fight
 * shares (combat/state.ts useFightJoin): a creature placed in its lair
 * joins with In lair on. Every offered token's block starts loading as the
 * panel shows them, the selected one's too, which may not be in the
 * scene's list.
 */
function useJoinBatches(candidates: Record<AddMode, Token[]>): { batches(tokens: Token[]): EntryInput[][]; stateOf(tokens: readonly Token[]): JoinState } {
  const actions = useRoomActions();
  const offered = useMemo(() => [...candidates.scene, ...candidates.selected.filter((t) => !candidates.scene.includes(t))], [candidates]);
  const join = useFightJoin(offered);
  return { batches: (tokens) => entryBatches(tokens, actions.newId).map((batch) => batch.map(join.mark)), stateOf: join.stateOf };
}

/**
 * The ways to start a fight, and "Roll monsters' Initiative" under them
 * (docs/design/design-v1-qol.md 3, Q12): on, a start rolls the monsters once the server
 * takes it (AutoInitiative.tsx useStartFight). The pressed button is busy
 * until then, with the roll or without, since the fight shows only then, and
 * tells a screen reader which of the two it is. Another button pressed
 * meanwhile adds its creatures behind it, and the button whose start waits
 * stays busy.
 *
 * On a scene with floors, This floor or Every floor stands above the
 * buttons (docs/design/design-v1-floors.md phase 4, 9.4, D-261119-056):
 * Every floor offers the creatures of every floor of the scene, as the
 * tracker already holds rows on any of them.
 */
function StartFight(props: { selectedTokenId: string | null; onPress(ops: readonly number[] | null): void }) {
  const floors = useSceneFloors();
  const [where, setWhere] = useState<FightFloors>("this");
  const every = floors !== null && where === "every";
  const candidates = useCandidates(props.selectedTokenId, every ? floors : null);
  const join = useJoinBatches(candidates);
  const startFight = useStartFight();
  const roll = useStartRoll();
  const rolling = useStartWaiting();
  const [sent, setSent] = useState<StartPress<StartFrom | "nobody"> | null>(null);
  const waits = useAnyPending(sent?.ops ?? NO_OPS);
  const pressed = sent !== null && waits ? sent.from : null;
  const press = (from: StartFrom | "nobody", ops: readonly number[] | null) => {
    setSent(pressAfter(sent, waits, from, ops));
    props.onPress(ops);
  };
  return (
    <Part title="New fight" search="tracker.new-fight">
      {floors ? (
        <ChooseOne<FightFloors>
          label="Floors"
          fill
          value={where}
          choices={[
            { value: "this", label: "This floor" },
            { value: "every", label: "Every floor" },
          ]}
          onChange={setWhere}
        />
      ) : null}
      <Together>
        <div data-fight-starts="">
          <AddButtons candidates={candidates} stateOf={join.stateOf} onAdd={(tokens, from) => press(from, startFight(join.batches(tokens), from))} pressed={rolling ?? pressed} rolls={rolling !== null} every={every}>
            <Act busy={pressed === "nobody"} busyIn="words" busyWords="Starting the fight" onClick={() => press("nobody", startFight([], null))}>
              Nobody yet
            </Act>
          </AddButtons>
        </div>
        <Help>{candidates.selected.length === 0 ? "Selected token needs one picked on the map. " : ""}Visible to players leaves out hidden creatures and any the players cannot see now.</Help>
      </Together>
      <JoinFailed candidates={candidates} stateOf={join.stateOf} />
      <TurnOn search="tracker.new-fight.roll" help="Auto Initiative rolls for every monster as the fight starts." on={roll.on} onChange={roll.setOn}>
        Roll monsters' Initiative
      </TurnOn>
    </Part>
  );
}

/** The least room for the second column of ColumnPair, with "Selected token" and "Nobody yet" on two lines at most. */
const SECOND_LEAST = 92;

/**
 * Two columns of boxes. The first is as wide as its longest words, so
 * "Visible to players (128)" keeps to one line however many creatures there
 * are, and the second has the rest: a picked token's name in it moves none of
 * the others sideways. Where less than SECOND_LEAST is left, the second goes
 * under the first and both take the whole width. The first grows too, for
 * that alone, since beside the second it gets a thousandth of what is over.
 *
 * `even` is for columns with as many boxes each: all are then as high as the
 * highest, so a name on three lines leaves them in rows.
 */
function ColumnPair(props: { first: ReactNode; second: ReactNode; even: boolean }) {
  const column = (flex: string): CSSProperties => ({ display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: GAPS.group, ...(props.even ? { gridAutoRows: "1fr" } : { alignContent: "start" }), minWidth: 0, flex });
  return (
    <div style={{ display: "flex", flexWrap: "wrap", gap: GAPS.group }}>
      <div style={column("1 1 auto")}>{props.first}</div>
      <div style={column(`999 1 ${SECOND_LEAST}px`)}>{props.second}</div>
    </div>
  );
}

/**
 * The tracker's ways to add tokens. Each waits busy while a block it needs
 * to tell a creature placed in its lair loads, and stays off where one did
 * not load (JoinFailed says so), so none adds a row marked off for a lair
 * it could not read. The spinner stands in the words' place: kept beside
 * them, its room would widen the first column and send the words of the
 * second to a third line on a phone. `children` is a last box, under the
 * selected token.
 */
function AddButtons(props: { children?: ReactNode;  candidates: Record<AddMode, Token[]>; stateOf(tokens: readonly Token[]): JoinState; onAdd(tokens: Token[], from: StartFrom): void; pressed?: StartFrom | "nobody" | null; rolls?: boolean; every?: boolean }) {
  const labels = useLabels();
  const { candidates } = props;
  const selected = candidates.selected[0];
  const button = (tokens: Token[], from: StartFrom, words: string, name?: string) => {
    const state = props.stateOf(tokens);
    // Its own start's creatures are no longer offered once it is pressed, so it stays enabled while it waits and keeps its focus.
    const waiting = props.pressed === from;
    return (
      <Act aria-label={name} disabled={!waiting && (tokens.length === 0 || state === "failed")} busy={state === "loading" || waiting} busyIn="words" busyWords={!waiting ? "Loading stat blocks" : props.rolls ? "Starting the fight and rolling" : "Starting the fight"} onClick={() => props.onAdd(tokens, from)}>
        {words}
      </Act>
    );
  };
  return (
    <ColumnPair
      even={props.children !== undefined}
      first={
        <>
          {button(candidates.scene, "scene", props.every ? `Everyone on every floor (${candidates.scene.length})` : `Everyone here (${candidates.scene.length})`)}
          {button(candidates.visible, "visible", `Visible to players (${candidates.visible.length})`)}
        </>
      }
      second={
        <>
          {selected ? button(candidates.selected, "selected", displayName(selected, labels), `Selected: ${displayName(selected, labels)}`) : button(candidates.selected, "selected", "Selected token")}
          {props.children}
        </>
      }
    />
  );
}

/** The load failure's line and reload, where a block the tracker's adds need did not load. */
function JoinFailed(props: { candidates: Record<AddMode, Token[]>; stateOf(tokens: readonly Token[]): JoinState }) {
  const { selected, scene } = props.candidates;
  return props.stateOf([...selected, ...scene]) === "failed" ? <SrdLoadFailed what="The stat blocks" inline /> : null;
}

/**
 * What the DM uses beside the order, each part folded with its state in its
 * line: who may still join, the values, the HP changes and the settings.
 */
export function DmFolds(props: { selectedTokenId: string | null; editingValues: boolean; onEditValues(): void }) {
  const actions = useRoomActions();
  const candidates = useCandidates(props.selectedTokenId);
  const entries = useSortedEntries();
  const fold = useFolds(initiativeFoldsSlot);
  const unset = entries.filter((e) => e.value === null).length;
  useValuesOpen(unset > 0);
  const reroll = useReroll();
  const join = useJoinBatches(candidates);
  const add = (tokens: Token[]) => {
    for (const batch of join.batches(tokens)) actions.dispatch({ t: "encounter.add", entries: batch });
  };
  const left = candidates.scene.length;
  return (
    <div>
      {/* Over the folds, as the one it is about starts shut. */}
      <JoinFailed candidates={candidates} stateOf={join.stateOf} />
      <Fold title="Add creatures" search="tracker.more" value={left === 0 ? "All in the fight" : `${left} not in the fight`} {...fold("add")}>
        <AddButtons candidates={candidates} stateOf={join.stateOf} onAdd={add} />
      </Fold>
      <Fold title="Initiative values" value={unset === 0 ? "All set" : `${unset} not set`} {...fold("values")}>
        <Values editing={props.editingValues} reroll={reroll} onEdit={props.onEditValues} />
      </Fold>
      <HpChangesFold />
      <Fold title="Fight settings" value={useSettingsWords()} {...fold("settings")}>
        <TurnTimer />
        <ThisDevice level={4} />
      </Fold>
    </div>
  );
}

/**
 * Opens the values as the panel comes to a fight with a row that still waits
 * for one, which is what the DM is there for then. Only for now, and once: a
 * DM who folds them finds them folded while the rest of the values come in.
 */
function useValuesOpen(unset: boolean): void {
  const folds = useScoped(initiativeFoldsSlot);
  const first = useRef(unset);
  useLayoutEffect(() => {
    if (first.current) folds.reveal("values");
  }, [folds]);
}

/**
 * The ways to set values: Auto Initiative with the card of what it rolled
 * under its button, where the DM just pressed, then the rest.
 */
function Values(props: { editing: boolean; reroll: Reroll; onEdit(): void }) {
  const actions = useRoomActions();
  const entries = useSortedEntries();
  const facts = useRowFacts();
  const scores = useRoomView((s) => s.view?.meta.settings.monsterInitScore ?? false);
  const members = useRoomView((s) => s.view?.members);
  const fills = useMemo(() => (scores ? scoreFills({ ...facts.view, members: members ?? {} }, entries) : []), [scores, facts.view, members, entries]);
  const card = useShownRoll().roll?.done === true;
  // Dismiss and Fill monster scores go as they are pressed, and what stood under them comes up.
  const guard = usePressGuard([card ? "card" : "no card", fills.length > 0 ? "fill" : "no fill"]);
  return (
    <div {...guard}>
      <Part>
        <AutoInitiativeControls reroll={props.reroll} />
        <AutoInitiativeResult />
        <Acts>
          <Act search="tracker.initiative.values" disabled={props.editing || entries.length === 0} onClick={props.onEdit}>
            Type several values
          </Act>
          {fills.length > 0 ? (
            <Act
              onClick={() => {
                for (let i = 0; i < fills.length; i += MAX_ENTRIES_PER_OP) {
                  actions.dispatch({ t: "encounter.setValues", values: fills.slice(i, i + MAX_ENTRIES_PER_OP) });
                }
              }}
            >
              {`Fill monster scores (${fills.length})`}
            </Act>
          ) : null}
        </Acts>
        <TurnOn
          search="tracker.initiative.scores"
          help="10 + DEX modifier instead of a roll. New monster rows start with it."
          on={scores}
          onChange={(on) => actions.dispatch({ t: "room.update", settings: { monsterInitScore: on } })}
        >
          Monsters use Initiative scores
        </TurnOn>
      </Part>
    </div>
  );
}

function HpChangesFold() {
  const fold = useFolds(initiativeFoldsSlot);
  const [all, setAll] = useState(false);
  return (
    <Fold title="HP changes" value={useHpChanges()} {...fold("hp")}>
      <HpLog all={all} onAll={setAll} />
    </Fold>
  );
}

/** The timer and the turn sound, as the folded settings' line says them. */
function useSettingsWords(): string {
  const timerSec = useRoomView((s) => s.view?.meta.settings.turnTimerSec ?? 0);
  const sound = useSoundOn();
  return `${timerSec === 0 ? "No timer" : `${timerLabel(timerSec)} a turn`}, sound ${sound ? "on" : "off"}`;
}

function TurnTimer() {
  const actions = useRoomActions();
  const timerSec = useRoomView((s) => s.view?.meta.settings.turnTimerSec ?? 0);
  return (
    <ChooseLong
      label="Turn timer"
      search="tracker.timer"
      hint="Counts each turn down for everyone, and nudges whoever acts when time is up. It never ends a turn."
      value={timerSec}
      onChange={(e) => actions.dispatch({ t: "room.update", settings: { turnTimerSec: Number(e.target.value) } })}
    >
      {timerChoices(timerSec).map((c) => (
        <option key={c.value} value={c.value}>
          {c.label}
        </option>
      ))}
    </ChooseLong>
  );
}

/** The DM's one way to end the fight. It asks again, at the end of its line, where every Remove stands. */
export function EndFight(props: { onPress(ops: readonly number[] | null): void }) {
  const actions = useRoomActions();
  const turnWait = useTurnWait();
  const startSeq = useRoomView((s) => s.view?.encounter?.startSeq);
  const pressed = usePressExpect({ t: "encounter.end" });
  return (
    <ActionRow
      away={
        <Remove
          // Which fight, by the op that started it. One that another DM ends goes with this button.
          about={aboutOf(startSeq)}
          sign="flag"
          search="tracker.end"
          busy={turnWait.shown}
          busyWords="Moving to the next turn"
          aria-busy={turnWait.waits || undefined}
          onRemove={() => {
            if (turnWait.waits) return;
            const sent = actions.dispatch({ t: "encounter.end", ...pressed });
            props.onPress(sent === null ? null : [sent]);
          }}
        >
          End the fight
        </Remove>
      }
    />
  );
}

/** What a player's order above may leave out, in every running fight (logic.ts orderHelpText). */
function OrderHelp() {
  const reveal = useRoomView((s) => (s.view ? orderRevealOf(s.view.meta.settings) : "all"));
  return <Help>{orderHelpText(reveal)}</Help>;
}

/** A player adds their own creatures on the scene. The server answers before the row appears. */
function JoinFight() {
  const labels = useLabels();
  const you = useYou();
  const tokens = useRoomView((s) => s.view?.tokens);
  const characters = useRoomView((s) => s.view?.characters);
  const members = useRoomView((s) => s.view?.members);
  const encounter = useRoomView((s) => s.view?.encounter ?? null);
  const sceneId = useRoomView((s) => s.sceneId);
  const own = useMemo(
    () => ownCandidates({ members: members ?? {}, tokens: tokens ?? {}, characters: characters ?? {}, encounter }, you.memberId, sceneId, labels),
    [members, tokens, characters, encounter, you.memberId, sceneId],
  );
  // One that joined leaves its place to the next one's button.
  const guard = usePressGuard(own.map((token) => token.id));
  if (own.length === 0) return null;
  return (
    <div {...guard}>
      <Part title="Your creatures" about="To join the fight, add a creature, then roll its Initiative.">
        <Acts>
          {own.map((token) => (
            <JoinButton key={token.id} token={token} />
          ))}
        </Acts>
      </Part>
    </div>
  );
}

/** Busy while any add of its creature is on its way (useAddsOut), whichever button sent it. */
export function JoinButton(props: { token: Token }) {
  const labels = useLabels();
  const scope = useRoomScope();
  const store = useRoomStore();
  const actions = useRoomActions();
  const creature = useRoomView((s) => (s.view ? creatureKey(s.view, { tokenId: props.token.id }) : undefined));
  const joining = useAddsOut();
  return (
    <Act busy={creature !== undefined && joining.has(creature)} busyWords="Joining the fight" onClick={() => sendJoin(scope, store, actions, props.token)}>
      {`Add ${displayName(props.token, labels)}`}
    </Act>
  );
}

/** What this device alone does as the turn moves. */
function ThisDevice(props: { level?: 4 }) {
  const on = useSoundOn();
  const dm = useYou().role === "dm";
  const follow = useFollowTurn();
  return (
    <Part title="This device" level={props.level}>
      <Together>
        <TurnOn help={TURN_SOUND_HELP} on={on} onChange={setSoundOn}>
          {TURN_SOUND}
        </TurnOn>
        {dm ? (
          <TurnOn search="tracker.device.follow" help="Your map pans to whoever acts each time the turn moves. Players' maps stay where they are." on={follow} onChange={setFollowTurn}>
            Camera follows the turn
          </TurnOn>
        ) : null}
      </Together>
    </Part>
  );
}
