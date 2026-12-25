import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type MouseEvent, type PointerEvent as ReactPointerEvent, type ReactNode, type RefObject } from "react";
import { flushSync } from "react-dom";
import type { Token } from "#shared/model.ts";
import { MAX_ENTRIES_PER_OP, type EntryInput } from "#shared/protocol.ts";
import { floorsOf } from "#shared/rules/floors.ts";
import { creatureKey, orderRevealOf } from "#shared/rules/initiative.ts";
import { Button } from "../components/Button.tsx";
import { Empty } from "../components/Empty.tsx";
import { Spinner } from "../components/Loading.tsx";
import { QuickStartLink } from "../features/guide/GuideLink.tsx";
import { Help, Section } from "../components/Panel.tsx";
import { usePressGuard } from "../components/rowsInPlace.ts";
import { Segmented } from "../components/Segmented.tsx";
import { Switch } from "../components/Switch.tsx";
import { useSoundOn, setSoundOn } from "../features/encounter/alerts.ts";
import { AutoInitiativeControls, AutoInitiativeResult, useStartFight } from "../features/encounter/AutoInitiative.tsx";
import { pressAfter, useStartRoll, useStartWaiting, type StartFrom, type StartPress } from "../features/encounter/autoState.ts";
import { HpLog } from "../features/encounter/HpLog.tsx";
import { setFollowTurn, useFollowTurn } from "../features/encounter/followTurn.ts";
import { useAddsOut, useAnyPending, useFightAhead, useRowFacts, useSend, useSortedEntries, useTurnTimer, useYou } from "../features/encounter/hooks.ts";
import {
  COMPACT_HEADER_PX,
  addCandidates,
  dropIndex,
  entryBatches,
  entryName,
  hasStarted,
  keepsDragSlot,
  orderHelpText,
  ownCandidates,
  reorderTie,
  roundHeaderForm,
  scoreFills,
  tieRun,
  turnStatus,
  whoseTurn,
  type AddMode,
  type RoundHeaderForm,
} from "../features/encounter/logic.ts";
import { sendJoin } from "../features/encounter/joinAway.ts";
import { requestPan } from "../features/encounter/pan.ts";
import { useEndTurn } from "../features/encounter/InitiativeStrip.tsx";
import { EndTurnPill, TimerClock } from "../features/encounter/parts.tsx";
import { clockText, timerChoices } from "../features/encounter/timer.ts";
import { pressTurn } from "../features/encounter/turnPress.ts";
import { EntryRow, type RowDrag } from "../features/encounter/Row.tsx";
import { ValueEntry } from "../features/encounter/ValueEntry.tsx";
import { GroupHpEntry } from "../features/tokens/GroupHpEntry.tsx";
import { useFightJoin, type JoinState } from "../features/combat/state.ts";
import { useTurnWait } from "../features/combat/turnWait.ts";
import { SrdLoadFailed } from "../features/monsters/SrdLoadFailed.tsx";
import type { PanelProps } from "../features/panels.ts";
import { handFocusNow, pressedControl } from "../lib/handFocus.ts";
import { pointerWasLast } from "../lib/inputModality.ts";
import { nearestHome } from "../lib/opener.ts";
import { displayName, footprint } from "../lib/scene.ts";
import { theme } from "../lib/theme.ts";
import { passingNoticesPx } from "../pages/modalSlot.tsx";
import { useRoomScope } from "../state/scope.ts";
import { useKeyHint, withKey } from "../state/shortcuts.ts";
import { useRoomActions, useRoomStore, useRoomUi, useRoomView } from "../state/view.ts";
import { layoutSize } from "../features/device/layout.ts";
import { uiScale } from "../features/device/settings.ts";
import { TURN_SOUND, TURN_SOUND_HELP } from "../features/sound/panel/words.ts";
import { useLabels } from "../state/labels.ts";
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

  useEffect(() => {
    if (!running) setEditingValues(false);
  }, [running]);

  const [press, setPress] = useState<FightPress | null>(null);
  const waits = useAnyPending(press?.ops ?? NO_OPS);
  const box = useFocusAcross(running, waits && press !== null ? press.by : null);
  const pressed = (ops: readonly number[] | null) => {
    if (ops !== null && ops.length > 0) setPress({ by: document.activeElement, ops });
  };

  if (!running) {
    return (
      <Stack box={box}>
        <Empty action={dm ? <QuickStartLink /> : undefined}>No fight is running.</Empty>
        {dm ? <StartFight selectedTokenId={props.selectedTokenId} onPress={pressed} /> : null}
        <SoundSwitch />
      </Stack>
    );
  }

  // Ranked by use (docs/design/design-v1-combat-flow.md 3.2): the order under its sticky header, then what sets the order up, then the rest.
  return (
    <Stack box={box}>
      <RoundSection end={dm ? <EndFight onPress={pressed} /> : null}>{dm && editingValues ? <ValueEntryFromView onDone={() => setEditingValues(false)} /> : <EntryList close={props.close} />}</RoundSection>
      {dm ? (
        <DmSetup selectedTokenId={props.selectedTokenId} editingValues={editingValues} onEditValues={() => setEditingValues(true)} />
      ) : (
        <>
          <OrderHelp />
          <JoinFight />
        </>
      )}
      {editingValues ? null : <SelectedCreatures />}
      {editingValues ? null : (
        <Section label="HP changes" style={COLUMN}>
          <HpLog />
        </Section>
      )}
      {dm ? <DmSettings /> : null}
      <SoundSwitch />
    </Stack>
  );
}

// Columns of minmax(0, 1fr) let long names ellipsize instead of widening the sheet.
const COLUMN: CSSProperties = { gridTemplateColumns: "minmax(0, 1fr)" };

/** The panel's sections, one under another. Each Section spaces itself and draws the line between them. */
function Stack(props: { children: ReactNode; box: RefObject<HTMLDivElement | null> }) {
  return (
    <div ref={props.box} style={{ display: "grid", ...COLUMN, fontSize: theme.font.body14 }}>
      {props.children}
    </div>
  );
}

function Wrap(props: { children: ReactNode; starts?: true }) {
  return (
    <div data-fight-starts={props.starts ? "" : undefined} style={{ display: "flex", flexWrap: "wrap", gap: theme.space(2) }}>
      {props.children}
    </div>
  );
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

/**
 * A wrapping row's buttons, such as the ways to start or add to a fight,
 * each grow to fill their line, so where they do not fit on one, as in the
 * side panel, the last never stands alone under the others (LP22-ALIGN-6),
 * as the row options' roll reminder does (encounter/Row.tsx).
 */
const GROW: CSSProperties = { flex: "1 1 auto" };

// ---------------------------------------------------------------- turns

/** A full header's height before it is first measured: the sheet's 56 px. */
const FULL_HEADER_GUESS = 56;

/** A standard row's height while the order has none to measure: its 56 px line and two borders, with no gap. */
const STANDARD_ROW_GUESS = 56 + 2 * theme.line.border;

/**
 * The round section: the turn controls as its header, then the order
 * (docs/design/design-v1-combat-flow.md 3.1), then `end`, the DM's End the
 * fight, under the last row, where DMs look for it. The header sticks to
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
 * as the body's (pages/modalSlot.tsx passingNoticesPx) and the header
 * keeps its form while they show. The compact row's least width is kept
 * from when it last showed, as the full height is, and measured again
 * whenever its words or buttons change, which resize nothing it observes.
 * While another form shows, a change to them makes the width kept stale,
 * so it is dropped and the compact row tried again, which measures it
 * before the frame paints (FU31 review F2).
 */
function RoundSection(props: { end: ReactNode; children: ReactNode }) {
  const sectionRef = useRef<HTMLElement>(null);
  const headerRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const [form, setForm] = useState<RoundHeaderForm>("full");
  const [headerPx, setHeaderPx] = useState(0);
  const formRef = useRef(form);
  formRef.current = form;
  const fullPx = useRef(0);
  const compactNeed = useRef(0);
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
  }, []);

  const sticks = form !== "static";
  return (
    <section
      ref={sectionRef}
      data-round-section=""
      style={{ display: "block", paddingBottom: theme.space(4), ["--round-header-h" as string]: `${sticks ? headerPx : 0}px` }}
    >
      <div
        ref={headerRef}
        data-round-header=""
        data-form={form}
        style={{
          // The pane's padding taken back by the margin and given back as padding, so at rest the header sits where it
          // always did, and stuck its opaque fill meets the scroller's top and sides with no row showing past it.
          margin: `calc(-1 * ${PAD_TOP}) calc(-1 * ${PAD_X}) ${theme.space(2)}px`,
          padding: `${PAD_TOP} ${PAD_X} ${form === "compact" ? 0 : theme.space(2) - theme.line.border}px`,
          background: theme.color.surface,
          borderBottom: `${theme.line.border}px solid ${theme.color.border}`,
          ...(sticks ? { position: "sticky", top: `calc(-1 * ${PAD_TOP})`, zIndex: theme.z.stickyHeader } : null),
        }}
      >
        <TurnControls compact={form === "compact"} onCompactShown={remeasure} onContentChange={contentChanged} />
      </div>
      <div ref={listRef} style={{ display: "grid", ...COLUMN, gap: theme.space(2) }}>
        {props.children}
      </div>
      {props.end ? <div style={{ marginTop: theme.space(2) }}>{props.end}</div> : null}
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

/**
 * A turn control's words while a turn change waits: the spinner stands in
 * their place once the shared delay passes, and the words stay, unseen, so
 * the button keeps its width and its name, and the compact header keeps
 * its form (as EndTurnPill does).
 */
function TurnWords(props: { shown: boolean; children: ReactNode }) {
  return (
    <span style={{ position: "relative", display: "inline-grid", placeItems: "center" }}>
      {props.shown ? (
        <span style={{ position: "absolute", inset: 0, display: "grid", placeItems: "center" }}>
          <Spinner size={theme.icon.sm} />
        </span>
      ) : null}
      <span style={{ opacity: props.shown ? 0 : 1 }}>{props.children}</span>
    </span>
  );
}

function TurnControls(props: { compact: boolean; onCompactShown(): void; onContentChange(): void }) {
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
  // N's key in the hover title only: a wider Next would change the widths the compact row's form is chosen by.
  const turnKey = useKeyHint("turn");
  const active = entries.find((e) => e.id === activeEntryId);
  const status = turnStatus({ entries, activeEntryId, mine: facts.mine });

  const line = whoseTurn({ dm: you.role === "dm", started, activeName: active ? entryName(facts.view, active, labels) : null, yours: status === "yours" }).line;
  const ends = you.role === "dm" ? (activeEntryId === null ? "start" : "next") : status === "yours" || endTurn.waiting ? `end ${endTurn.waiting}` : "none";
  // Its figures are all one width, so only its length and whether time is up change the clock's.
  const clock = timer && active ? `${timer.over} ${clockText(timer).length}` : "none";
  const { compact, onCompactShown, onContentChange } = props;
  useLayoutEffect(() => {
    if (compact) onCompactShown();
  }, [compact, onCompactShown]);
  // What the compact row needs beside its buttons changes with the round, the clock's words and the buttons, none of which resizes the header (FU30-ROUND-COMPACT).
  // Not keyed on the form, which a change of form it makes would then change again.
  useLayoutEffect(() => onContentChange(), [onContentChange, round, clock, ends]);
  const heading = props.compact ? (
    /*
     * One line. Only the whose-turn words after the round and its clock end
     * in an ellipsis: one over the whole line landed on the end of the round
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
      <span style={{ flex: "1 1 0", minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", color: theme.color.textMuted }}>{line}</span>
    </div>
  ) : (
    // Never narrower than "Round N" or its clock, the wider of the two (its least width, as a flex item's is by default), so
    // where the buttons leave it less, they go under the heading rather than over either (ICONS2B-OPUS-06, FU30-OPUS-1).
    <div style={{ flex: 1 }}>
      {/* Beside the DM's Previous and Next, "Time's up +1:05" leaves no room, so the clock goes under the round rather than splitting "Round" from its number. */}
      <div style={{ display: "flex", flexWrap: "wrap", alignItems: "baseline", columnGap: theme.space(2) }}>
        <span style={{ fontSize: theme.font.title, fontWeight: theme.weight.bold, whiteSpace: "nowrap", fontVariantNumeric: "tabular-nums" }}>Round {round}</span>
        {timer && active ? <TimerClock state={timer} size={theme.font.body14} icon /> : null}
      </div>
      {/* No width of its own in the heading's least width, which the round and its clock alone set: it fills the heading and ends in an ellipsis. */}
      <div style={{ width: 0, minWidth: "100%", color: theme.color.textMuted, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{line}</div>
    </div>
  );
  // The compact form stays one line, as the round section's form rule counts it (roundHeaderForm). The full one wraps its buttons under the heading, together and at the end.
  const row: CSSProperties = props.compact
    ? { display: "flex", alignItems: "center", gap: theme.space(2), minHeight: COMPACT_HEADER_PX }
    : { display: "flex", flexWrap: "wrap", alignItems: "center", gap: theme.space(2) };
  const buttons = (children: ReactNode) => <div style={{ display: "flex", alignItems: "center", gap: theme.space(2), marginInlineStart: "auto" }}>{children}</div>;

  if (you.role === "dm") {
    return (
      <div style={row}>
        {heading}
        {buttons(
          <>
            <Button size="sm" disabled={!canGoBack} aria-busy={turnWait.waits || undefined} onClick={(e) => turnPress("encounter.prev", e)} aria-label="Previous turn">
              <TurnWords shown={turnWait.shown}>Previous</TurnWords>
            </Button>
            <Button
              size="sm"
              variant="primary"
              disabled={entries.length === 0}
              aria-busy={turnWait.waits || undefined}
              title={turnKey ? withKey(activeEntryId === null ? "Start" : "Next turn", turnKey) : undefined}
              // One action with the strip's pill (parts.tsx NextPill), under one name.
              aria-label={activeEntryId === null ? undefined : "Next turn"}
              data-rvtt-action="turn"
              aria-keyshortcuts={turnKey?.aria}
              onClick={(e) => turnPress("encounter.next", e)}
            >
              <TurnWords shown={turnWait.shown}>{activeEntryId === null ? "Start" : "Next"}</TurnWords>
            </Button>
          </>,
        )}
      </div>
    );
  }

  return (
    <div style={row}>
      {heading}
      {status === "yours" || endTurn.waiting ? buttons(<EndTurnPill waiting={endTurn.waiting} onClick={endTurn.end} />) : null}
    </div>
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
  // The order's width, which decides whether untied rows keep the handle's slot (logic.ts keepsDragSlot).
  const orderRef = useRef<HTMLOListElement>(null);
  const [orderPx, setOrderPx] = useState(0);
  const listed = entries.length > 0;
  useLayoutEffect(() => {
    const order = orderRef.current;
    if (!order) return;
    const measure = () => setOrderPx(order.clientWidth);
    const observer = new ResizeObserver(measure);
    observer.observe(order);
    measure();
    return () => observer.disconnect();
  }, [listed]);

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
    if (token.sceneId !== store.getState().sceneId) actions.showFloor(token.sceneId);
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
      const height = rows.current.get(entry.id)?.getBoundingClientRect().height ?? 56;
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

  // Remove brings another creature's row under the finger. A new order of the same creatures starts nothing, since Move up and Move down pressed several times in a row by keys follow their creature.
  const creatures = entries
    .map((e) => e.id)
    .sort()
    .join(" ");
  const guard = usePressGuard(useMemo(() => entries.map((e) => e.id), [creatures]));

  if (entries.length === 0) {
    return <Empty>{dm ? "Nobody is in the fight yet. Add tokens below." : "Nobody you can see is in the fight yet."}</Empty>;
  }

  return (
    <ol {...guard} ref={orderRef} style={{ margin: 0, padding: 0, display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: 0 }}>
      {entries.map((entry, index) => {
        const run = tieRun(entries, index);
        const tied = run.end - run.start > 1;
        const rowDrag: RowDrag | null = dm
          ? {
              ...(tied ? { handle: handleFor(index) } : {}),
              slot: keepsDragSlot(orderPx, tied),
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
            onExpand={() => setExpanded(expanded === entry.id ? null : entry.id)}
            onShow={() => show(entry.tokenId)}
            onShowToken={show}
            drag={rowDrag}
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

function ValueEntryFromView(props: { onDone(): void }) {
  const entries = useSortedEntries();
  return <ValueEntry entries={entries} onDone={props.onDone} />;
}

/**
 * "Multi-select" for the tracker, and one damage or healing entry for
 * every creature picked (features section 10). Picks can also come from the
 * map, with the same mode or Shift.
 */
function SelectedCreatures() {
  const labels = useLabels();
  const ui = useRoomUi();
  const multi = useRoomView((s) => s.local.multi);
  const selectedIds = useRoomView((s) => s.local.selectedIds);
  const tokens = useRoomView((s) => s.view?.tokens);
  const picked = useMemo(() => selectedIds.flatMap((id) => tokens?.[id] ?? []), [selectedIds, tokens]);
  return (
    <Section label="Group HP" style={COLUMN}>
      <Switch
        label="Multi-select"
        help={pointerWords("Tap rows or tokens to pick creatures, then enter damage or healing once for all of them.")}
        checked={multi}
        onChange={(on) => ui.setMultiSelect(on)}
      />
      {picked.length >= 2 ? (
        <>
          <span style={{ overflowWrap: "anywhere" }}>
            <strong>{picked.length} selected:</strong> {picked.map((t) => displayName(t, labels)).join(", ")}
          </span>
          <GroupHpEntry tokens={picked} place="panel" />
          <Wrap>
            <Button size="sm" icon="close" iconOnly="always" title="Clear the selection" onClick={() => ui.select(null)}>
              Clear
            </Button>
          </Wrap>
        </>
      ) : multi ? (
        <Help>{picked.length === 1 ? pointerWords("{name} is picked. Tap more rows.", { name: displayName(picked[0]!, labels) }) : pointerWords("Tap rows to pick creatures.")}</Help>
      ) : null}
    </Section>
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
 * takes it, and the pressed button reads "Rolling…" until then
 * (AutoInitiative.tsx useStartFight). Off, or for Nobody yet, the pressed
 * button is busy until the server takes the start, since the fight shows
 * only then. Another button pressed meanwhile adds its creatures behind it,
 * and the button whose start waits stays busy.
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
    <Section label="New fight" search="tracker.new-fight" style={COLUMN}>
      {floors ? (
        <Segmented<FightFloors>
          label="Floors"
          value={where}
          options={[
            { value: "this", label: "This floor" },
            { value: "every", label: "Every floor" },
          ]}
          onChange={setWhere}
        />
      ) : null}
      <Wrap starts>
        <AddButtons candidates={candidates} stateOf={join.stateOf} onAdd={(tokens, from) => press(from, startFight(join.batches(tokens), from))} rolling={rolling} pressed={pressed} every={every} />
        <Button size="sm" busy={pressed === "nobody"} onClick={() => press("nobody", startFight([], null))} style={GROW}>
          Nobody yet
        </Button>
      </Wrap>
      <Help>Visible to players leaves out hidden creatures and any the players cannot see now.</Help>
      <JoinFailed candidates={candidates} stateOf={join.stateOf} />
      <Switch label="Roll monsters' Initiative" search="tracker.new-fight.roll" help="Auto Initiative rolls for every monster as the fight starts." checked={roll.on} onChange={roll.setOn} />
    </Section>
  );
}

/**
 * The tracker's ways to add tokens. Each waits busy while a block it needs
 * to tell a creature placed in its lair loads, and stays off where one did
 * not load (JoinFailed says so), so none adds a row marked off for a lair
 * it could not read.
 */
function AddButtons(props: { candidates: Record<AddMode, Token[]>; stateOf(tokens: readonly Token[]): JoinState; onAdd(tokens: Token[], from: StartFrom): void; rolling?: StartFrom | null; pressed?: StartFrom | "nobody" | null; every?: boolean }) {
  const labels = useLabels();
  const { candidates } = props;
  const selected = candidates.selected[0];
  const button = (tokens: Token[], from: StartFrom, words: ReactNode) => {
    const state = props.stateOf(tokens);
    const rolling = props.rolling === from;
    // Its own start's creatures are no longer offered once it is pressed, so it stays enabled while it waits and keeps its focus.
    const waiting = rolling || props.pressed === from;
    return (
      <Button size="sm" disabled={!waiting && (tokens.length === 0 || state === "failed")} busy={state === "loading" || waiting} onClick={() => props.onAdd(tokens, from)} style={GROW}>
        {rolling ? "Rolling…" : words}
      </Button>
    );
  };
  return (
    <>
      {button(candidates.selected, "selected", selected ? `Selected: ${displayName(selected, labels)}` : "Selected token")}
      {button(candidates.scene, "scene", props.every ? `Everyone on every floor (${candidates.scene.length})` : `Everyone here (${candidates.scene.length})`)}
      {button(candidates.visible, "visible", `Visible to players (${candidates.visible.length})`)}
    </>
  );
}

/** The load failure's line and reload, where a block the tracker's adds need did not load. */
function JoinFailed(props: { candidates: Record<AddMode, Token[]>; stateOf(tokens: readonly Token[]): JoinState }) {
  const { selected, scene } = props.candidates;
  return props.stateOf([...selected, ...scene]) === "failed" ? <SrdLoadFailed what="The stat blocks" inline /> : null;
}

/**
 * What the DM uses to set the order up, right after it: Auto initiative
 * with the card of what it rolled under its button, where the DM just
 * pressed, then the other ways to set values, then More creatures
 * (docs/design/design-v1-combat-flow.md 3.2).
 */
function DmSetup(props: { selectedTokenId: string | null; editingValues: boolean; onEditValues(): void }) {
  const actions = useRoomActions();
  const candidates = useCandidates(props.selectedTokenId);
  const entries = useSortedEntries();
  const facts = useRowFacts();
  const scores = useRoomView((s) => s.view?.meta.settings.monsterInitScore ?? false);
  const members = useRoomView((s) => s.view?.members);
  const fills = useMemo(() => (scores ? scoreFills({ ...facts.view, members: members ?? {} }, entries) : []), [scores, facts.view, members, entries]);

  const join = useJoinBatches(candidates);
  const add = (tokens: Token[]) => {
    for (const batch of join.batches(tokens)) actions.dispatch({ t: "encounter.add", entries: batch });
  };

  return (
    <>
      <Section label="Auto Initiative" search="tracker.auto" style={COLUMN}>
        <AutoInitiativeControls />
        <AutoInitiativeResult />
      </Section>
      <Section label="Initiative" style={COLUMN}>
        <Wrap>
          <Button size="sm" search="tracker.initiative.values" disabled={props.editingValues || entries.length === 0} onClick={props.onEditValues}>
            Type several values
          </Button>
          {fills.length > 0 ? (
            <Button
              size="sm"
              onClick={() => {
                for (let i = 0; i < fills.length; i += MAX_ENTRIES_PER_OP) {
                  actions.dispatch({ t: "encounter.setValues", values: fills.slice(i, i + MAX_ENTRIES_PER_OP) });
                }
              }}
            >
              Fill monster scores ({fills.length})
            </Button>
          ) : null}
        </Wrap>
        <Switch
          label="Monsters use Initiative scores"
          search="tracker.initiative.scores"
          help="10 + DEX modifier instead of a roll. New monster rows start with it."
          checked={scores}
          onChange={(on) => actions.dispatch({ t: "room.update", settings: { monsterInitScore: on } })}
        />
      </Section>
      <Section label="More creatures" search="tracker.more" style={COLUMN}>
        <Wrap>
          <AddButtons candidates={candidates} stateOf={join.stateOf} onAdd={add} />
        </Wrap>
        <JoinFailed candidates={candidates} stateOf={join.stateOf} />
      </Section>
    </>
  );
}

/** The DM's rarely used part, low in the panel: the turn timer. */
function DmSettings() {
  const actions = useRoomActions();
  const timerSec = useRoomView((s) => s.view?.meta.settings.turnTimerSec ?? 0);
  return (
    <Section label="Turn timer" style={COLUMN}>
      <Help>Counts each turn down for everyone, and nudges whoever acts when time is up. It never ends a turn.</Help>
      <Segmented
        label="Turn timer"
        search="tracker.timer"
        value={timerSec}
        options={timerChoices(timerSec)}
        onChange={(turnTimerSec) => actions.dispatch({ t: "room.update", settings: { turnTimerSec } })}
      />
    </Section>
  );
}

/**
 * The DM's one way to end the fight, which is destructive, so it takes a
 * second press. That press is worded for what armed it: a keyboard user
 * told to click again has nothing to click.
 */
export function EndFight(props: { onPress(ops: readonly number[] | null): void }) {
  const actions = useRoomActions();
  const [armed, setArmed] = useState<"key" | "pointer" | null>(null);
  const turnWait = useTurnWait();

  useEffect(() => {
    if (armed === null) return;
    const t = setTimeout(() => setArmed(null), 4000);
    return () => clearTimeout(t);
  }, [armed]);

  return (
    <Button
      size="sm"
      variant="danger"
      search="tracker.end"
      armed={armed !== null}
      aria-busy={turnWait.waits || undefined}
      onClick={(event) => {
        if (turnWait.waits) return;
        if (armed === null) {
          setArmed(event.detail === 0 ? "key" : "pointer");
          return;
        }
        setArmed(null);
        const sent = actions.dispatch({ t: "encounter.end" });
        props.onPress(sent === null ? null : [sent]);
      }}
    >
      <TurnWords shown={turnWait.shown}>{armed === null ? "End the fight" : armed === "key" ? "Press again to end the fight" : pointerWords("Tap again to end the fight")}</TurnWords>
    </Button>
  );
}

/** What a player's order above may leave out, in every running fight (logic.ts orderHelpText). */
function OrderHelp() {
  const reveal = useRoomView((s) => (s.view ? orderRevealOf(s.view.meta.settings) : "all"));
  return (
    <Section style={COLUMN}>
      <Help>{orderHelpText(reveal)}</Help>
    </Section>
  );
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
  if (own.length === 0) return null;
  return (
    <Section label="Your creatures" style={COLUMN}>
      <Help>To join the fight, add a creature, then roll its Initiative.</Help>
      <Wrap>
        {own.map((token) => (
          <JoinButton key={token.id} token={token} />
        ))}
      </Wrap>
    </Section>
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
    <Button size="sm" busy={creature !== undefined && joining.has(creature)} onClick={() => sendJoin(scope, store, actions, props.token)}>
      Add {displayName(props.token, labels)}
    </Button>
  );
}

function SoundSwitch() {
  const on = useSoundOn();
  const dm = useYou().role === "dm";
  const follow = useFollowTurn();
  return (
    <Section label="This device" style={COLUMN}>
      <Switch label={TURN_SOUND} help={TURN_SOUND_HELP} checked={on} onChange={setSoundOn} />
      {dm ? (
        <Switch
          label="Camera follows the turn"
          search="tracker.device.follow"
          help="Your map pans to whoever acts each time the turn moves. Players' maps stay where they are."
          checked={follow}
          onChange={setFollowTurn}
        />
      ) : null}
    </Section>
  );
}
