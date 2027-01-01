import { HistoryDialogs } from "../panels/SetupHistory.tsx";
import { HISTORY_LOADING } from "../state/history.ts";
import { Loading } from "../components/Loading.tsx";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ButtonHTMLAttributes, type CSSProperties, type MouseEvent, type ReactNode } from "react";
import { openlySeen } from "../canvas/firstSight.ts";
import { fitSlot } from "../canvas/fitSlot.ts";
import { ReconnectBanner } from "../components/ConnectionStatus.tsx";
import { Icon, type IconName } from "../components/Icon.tsx";
import { wear } from "../components/kinds/look.ts";
import { SIGNS } from "../components/kinds/signs.ts";
import { Popover, usePopover, type Rect } from "../components/Popover.tsx";
import { addsWords, useTooltip } from "../components/Tooltip.tsx";
import { useLayoutSize } from "../features/device/layout.ts";
import { uiScale } from "../features/device/settings.ts";
import { usePreview } from "../features/dm/previewContext.ts";
import { findTokenCamera, nextOwnToken } from "../features/find/findToken.ts";
import { badgeText } from "../features/log/unread.ts";
import { sayFindNone } from "../features/nextStep/take.ts";
import { claimShown } from "../features/modules/gate.ts";
import { CHAT_PANEL, panelById } from "../features/panels.ts";
import { useFeaturesHere } from "../features/modules/Gate.tsx";
import type { FeatureChoices } from "../features/modules/store.ts";
import { VIEW_GROUP, VIEW_TIP, viewButtonLabel } from "../features/view/choice.ts";
import { useWeatherVoice } from "../features/weather/WeatherVoice.ts";
import { useRoomViewChoice, useViewVoice, ViewMenuBody, ViewSheetDialog, ViewVoice, type ViewChoiceState } from "../features/view/ViewMenu.tsx";
import { XCardButton } from "../features/xcard/XCardButton.tsx";
import type { Turn } from "../lib/view.ts";
import { VISUALLY_HIDDEN } from "../lib/a11y.ts";
import { accentVars, boardAccentVars, type Accent } from "../lib/accent.ts";
import { isComposing } from "../lib/composing.ts";
import { escapeStepsSlot, escapeTarget, leaveField, openStep, roomLetGo } from "../lib/escape.ts";
import { backAnswersQuestion } from "../lib/escapeFirst.ts";
import { chatName } from "./chatButton.ts";
import { useLasting } from "./lasting.ts";
import { focusMap, mapFocusSlot } from "./mapFocus.ts";
import { inModal } from "./modalSlot.tsx";
import { usePlayHistory } from "./playHistory.ts";
import { toggleFullscreen, useFullscreen } from "../lib/fullscreen.ts";
import { takeReopen, type Reopen } from "../lib/reopen.ts";
import { preloadLazies } from "../lib/retryableLazy.ts";
import { BOARD_SCOPE, theme } from "../lib/theme.ts";
import { APP_TITLE, roomTitle } from "../lib/title.ts";
import { useAccent, useSchemeAccent } from "../state/accent.ts";
import { barDismiss, dismissal } from "../state/selection.ts";
import { keysAside, stopPlacing } from "../features/tokens/placement.ts";
import { useRoomScope, useScoped } from "../state/scope.ts";
import { isTextField, useKeyHint, withKey, type KeyHint } from "../state/shortcuts.ts";
import { useRoomActions, useRoomStore, useRoomUi, useRoomView } from "../state/view.ts";

/*
 * Pieces of the Room page's shell (Room.tsx) that hold no layout of their
 * own: the tab's title, the page that never zooms, Escape, panels loading
 * in the background, the blackout's pause screen, the top bar's buttons,
 * and the toolbar's labels and unread badge. Room.tsx places them, and
 * stays about the layout.
 */

/**
 * The tab reads `RaccoonVTT · <room name>` while the room is open, and
 * follows a rename (lib/title.ts). "View as a player" draws a second Room
 * page over the DM's, and leaves the title to the DM's: two pages setting
 * it would race, and the one closed first would put the plain title back
 * while the DM's page is still open.
 */
export function useRoomTitle(): void {
  const name = useRoomView((s) => s.view?.meta.name ?? "");
  const preview = usePreview() !== null;
  useEffect(() => {
    if (preview) return;
    document.title = roomTitle(name);
    return () => {
      document.title = APP_TITLE;
    };
  }, [name, preview]);
}

/**
 * The viewing member's accent (lib/accent.ts) as CSS variables, for the
 * Room page's root element. Outside a "view as a player" preview they go on
 * the document too, for sheets and dialogs portaled to the body and for the
 * focus ring and selection in globals.css. A preview keeps them to its own
 * page, so the DM's room behind it keeps the DM's color. Leaving the room
 * puts the scheme's crest accent back (lib/scheme.ts). A layout effect, so
 * the first paint already has the color.
 *
 * Two accents (docs/design/design-v1-light-theme.md 6.3): the one for the
 * page's scheme, and the same color resolved for dark, which what keeps
 * the dark look and every ring on the board read (lib/theme.ts
 * BOARD_SCOPE and ON_BOARD_STYLE). In dark the two are the same.
 */
export function useAccentVars(): CSSProperties {
  const accent = useSchemeAccent();
  const board = useAccent();
  const preview = usePreview() !== null;
  const vars = useMemo(() => roomAccentVars(accent, board), [accent, board]);
  useLayoutEffect(() => {
    if (preview) return;
    const style = document.documentElement.style;
    for (const [name, value] of Object.entries(vars)) style.setProperty(name, value);
    return () => {
      for (const name of Object.keys(vars)) style.removeProperty(name);
    };
  }, [vars, preview]);
  return vars as CSSProperties;
}

/** The room's accent variables: the scheme's family, then the board's. */
export function roomAccentVars(accent: Accent, board: Accent): Record<string, string> {
  return { ...accentVars(accent), ...boardAccentVars(board) };
}

/**
 * The page never zooms while a room is open. A pinch that lands on the top
 * bar, a sheet or a handout instead of the map zoomed the whole page on
 * Android and left the player stuck in it, with the toolbar off screen.
 * The map (Stage.tsx) and a handout (HandoutPopup.tsx) have zooms of their
 * own, which is all a room needs. `on` is false once the room has ended,
 * since what shows then is a page to read, as Home is.
 *
 * - Android Chrome: the viewport's user-scalable=no, set only while a room
 *   is open so Home and the join page still zoom.
 * - iOS Safari ignores that, and touch-action does not stop its pinch, so
 *   its own gesture events are prevented.
 * - The room's root also has touch-action: pan-x pan-y (Room.tsx), which
 *   lets sheets scroll but not pinch.
 */
export function useNoPageZoom(on: boolean): void {
  useEffect(() => {
    if (!on) return;
    const meta = document.querySelector<HTMLMetaElement>('meta[name="viewport"]');
    const before = meta?.content ?? null;
    if (meta && before !== null && !/user-scalable/.test(before)) meta.content = `${before}, maximum-scale=1, user-scalable=no`;
    const prevent = (e: Event) => e.preventDefault();
    document.addEventListener("gesturestart", prevent, { passive: false });
    document.addEventListener("gesturechange", prevent, { passive: false });
    return () => {
      if (meta && before !== null) meta.content = before;
      document.removeEventListener("gesturestart", prevent);
      document.removeEventListener("gesturechange", prevent);
    };
  }, [on]);
}

/**
 * Whether Back has gone to a question that stands `inside` what it would
 * close, a phone's sheet or the token's action bar, which then stays. In
 * Escape's order: one that has the keys itself, such as a Remove that has
 * asked (lib/escapeFirst.ts), then the newest that answers from anywhere
 * (lib/escape.ts openStep).
 */
export function useBackAnswers(): (inside: Element | null | undefined) => boolean {
  const scope = useRoomScope();
  return useCallback(
    (inside) => {
      if (backAnswersQuestion(inside)) return true;
      const step = openStep(scope.get(escapeStepsSlot), document.querySelectorAll('[aria-modal="true"]'));
      if (!step || !inside?.contains(step.el)) return false;
      step.cancel();
      return true;
    },
    [scope],
  );
}

/**
 * With a question open in a panel, Escape is its Cancel wherever focus is but
 * in a text field, and closes nothing with that key (lib/escape.ts openStep).
 * Escape leaves a text field for its home, so a phone's sheet closes on the
 * next press and not with the field's. With no field it closes a phone's
 * sheet, and while something waits to be placed it stops that before it
 * leaves a field or acts further. Then it closes the token action bar, then
 * lets go of a Multi-select group whose bar is hidden, then of a token whose
 * bar is hidden (lib/escape.ts), unless the token's panel shows the selection
 * (`tokenPanelShown`, state/selection.ts dismissal). While the panel shows
 * the token, the bar hides and keeps it (barDismiss), through `hideBar`,
 * which also sends focus to the panel. A map pane (a label, pin or light
 * pane) takes Escape before a token is let go, and closes on it.
 */
export function useEscape(sheetOpen: boolean, closeSheets: () => void, tokenPanelShown: boolean, hideBar: () => void): void {
  const ui = useRoomUi();
  const store = useRoomStore();
  const map = useScoped(mapFocusSlot);
  const scope = useRoomScope();
  const latest = useRef({ sheetOpen, closeSheets, tokenPanelShown, hideBar });
  latest.current = { sheetOpen, closeSheets, tokenPanelShown, hideBar };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // A composing Escape ends an input method's text and is not ours to take.
      if (e.key !== "Escape" || e.defaultPrevented || isComposing(e)) return;
      const target = e.target instanceof HTMLElement ? e.target : null;
      const inField = isTextField(target);
      const local = store.getState().local;
      const pane = document.querySelector("[data-map-pane]") !== null;
      const away = dismissal(local, latest.current.tokenPanelShown, pane);
      const step = openStep(scope.get(escapeStepsSlot), document.querySelectorAll('[aria-modal="true"]'));
      const what = escapeTarget({
        step: step !== null,
        dialogOpen: document.querySelector('[aria-modal="true"]') !== null,
        editing: inField,
        paneField: inField && target?.closest("[data-map-pane]") != null,
        sheetOpen: latest.current.sheetOpen,
        pane,
        placing: keysAside(scope, local.tool),
        actionBar: away === "bar",
        group: away === "group",
        token: away === "token",
      });
      // A field with no home of its own goes to the map, where focus never ends on the page.
      if (what === "step") step?.cancel();
      else if (what === "placing") stopPlacing(scope, ui, { restore: true });
      else if (what === "field") {
        if (!leaveField(target)) focusMap(map);
      }
      else if (what === "sheet") latest.current.closeSheets();
      else if (what === "actionBar") {
        if (barDismiss(local, latest.current.tokenPanelShown) === "hide") latest.current.hideBar();
        else ui.select(null);
      } else if (what === "group") ui.doneSelecting();
      else if (what === "token") ui.select(null);
      if (what === "actionBar" || what === "group" || what === "token") roomLetGo.add(e);
      // Marked as used, so the label pane (features/builder/LabelPane.tsx), which listens after this, stays open, and the browser closes no dialog around a question.
      if (what) e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [store, ui, map, scope]);
}

/**
 * What a reload opens again of what it asked for: a tool or panel of a part
 * hidden on this device is skipped, so a reload never brings it back
 * (docs/design/design-v1-features.md 8). An unknown role skips nothing, as
 * the store's own setters then decide.
 */
export function reopenShown(again: Reopen | null, role: "dm" | "player" | null, choices: FeatureChoices): Reopen {
  if (!again) return {};
  const shows = (kind: "tool" | "panel", id: string) => role === null || claimShown(kind, id, role, choices);
  return { ...(again.tool && shows("tool", again.tool) ? { tool: again.tool } : null), ...(again.panel && shows("panel", again.panel) ? { panel: again.panel } : null) };
}

/** How long after the room connects its panels start loading in the background. */
const PRELOAD_DELAY_MS = 2_000;

/**
 * Once the room is connected, the panels and tool options this role may
 * open load in the background (lib/retryableLazy.ts), so one opened later
 * offline, or after a redeploy, still opens. A reload that a failed load
 * asked for opens the same panel or tool again (lib/reopen.ts).
 */
export function usePreloadAndReopen(role: "dm" | "player"): void {
  const ui = useRoomUi();
  const roomId = useRoomView((s) => s.roomId);
  const connected = useRoomView((s) => s.connection === "open");
  // Read as the reload's page mounts, often before the room says who you are: the role this device last had there stands in (features/modules/Gate.tsx).
  const here = useFeaturesHere();
  const parts = useRef(here);
  parts.current = here;
  useEffect(() => {
    const { role: known, choices } = parts.current;
    const again = reopenShown(takeReopen(roomId), known, choices);
    if (again.tool) ui.setTool(again.tool);
    if (again.panel) ui.openPanel(again.panel);
  }, [roomId, ui]);
  useEffect(() => {
    if (!connected) return;
    const timer = setTimeout(() => preloadLazies(role), PRELOAD_DELAY_MS);
    return () => clearTimeout(timer);
  }, [connected, role]);
}

/**
 * A player's whole screen during a blackout. The connection banner stays,
 * since it says nothing about the table. Toasts that arrive meanwhile are
 * dropped rather than kept for later, so nothing from the pause shows when
 * the game resumes. The X-card stays within reach, since the Menu that
 * holds it is gone and a pause may follow what someone needs edited out
 * (docs/design/design-v1-dm-tools.md 3.11).
 */
export function PauseScreen() {
  const toasts = useRoomView((s) => s.toasts);
  const connection = useRoomView((s) => s.connection);
  const ui = useRoomUi();
  useEffect(() => {
    for (const t of toasts) ui.dismissToast(t.id);
  }, [toasts, ui]);
  return (
    <div
      data-rvtt-pause-screen=""
      style={{
        // Dark in both schemes, on the black stage, its X-card and its focus rings in the accent resolved for dark (D-261102-364): a light theme's muted text would read 2.8:1 on black.
        ...BOARD_SCOPE,
        position: "fixed",
        inset: 0,
        height: "100dvh",
        display: "grid",
        placeItems: "center",
        padding: theme.space(6),
        background: theme.color.stage,
        color: theme.color.textMuted,
        fontFamily: theme.font.body,
        fontSize: theme.font.body14,
        textAlign: "center",
      }}
    >
      <div style={{ position: "absolute", top: `calc(${theme.safe.top} + ${theme.space(3)}px)`, left: theme.space(3), right: theme.space(3), display: "flex", justifyContent: "center" }}>
        <div style={{ width: "100%", maxWidth: theme.layout.notice, minWidth: 0 }}>
          <ReconnectBanner state={connection} />
        </div>
      </div>
      <div style={{ display: "grid", gap: theme.space(6), justifyItems: "center", width: "100%", maxWidth: 360 }}>
        <p style={{ margin: 0 }}>The DM has paused the game.</p>
        <XCardButton />
      </div>
    </div>
  );
}

/**
 * The DM's Undo and Redo, one click or tap away in the top bar on every
 * layout (docs/design/design-v1-layout-hierarchy.md M2): Undo is used every
 * scene, and a DM with a mouse had only the DM panel's copy or Ctrl+Z.
 * They undo this member's own changes (design 7.7), and the server
 * answers an empty stack with a notice, so both stay enabled: knowing the
 * depth here would need a new field on the socket for each member.
 * `redo` false leaves Redo to the DM menu, as the bar's last step
 * (topBarFit.ts redoFold).
 */
export function UndoButtons(props: { redo: boolean }) {
  const actions = useRoomActions();
  const { undo, redo } = usePlayHistory();
  const undoKey = useKeyHint("undo");
  const redoKey = useKeyHint("redo");
  return (
    <span style={{ flex: "none", display: "flex" }}>
      <IconButton label="Undo" tapNames action="undo" title={`Undo ${undo.what}`} keys={undoKey} draw="undo" disabled={undo.off} onClick={(e) => actions.undo({ control: "toolbar-undo", detail: e.detail })} />
      {props.redo ? <IconButton label="Redo" tapNames action="redo" title={`Redo ${redo.what}`} keys={redoKey} draw="redo" disabled={redo.off} onClick={(e) => actions.redo({ control: "toolbar-redo", detail: e.detail })} /> : null}
      <HistoryDialogs />
    </span>
  );
}

/** `slot` is its place in a phone's open sheet, or null over the map (pages/modalSlot.tsx). */
export function HistoryLoading(props: { slot: HTMLElement | null }) {
  const slow = useRoomView((s) => s.history?.slow === true);
  const reviewing = useRoomView((s) => !!s.historyReview);
  useLasting(slow && !reviewing);
  return slow && !reviewing ? inModal(<Loading text={HISTORY_LOADING} delay={0} style={{ background: theme.color.surface, padding: theme.space(2), borderRadius: theme.radius.md }} />, props.slot) : null;
}

/**
 * A 44 px square icon button for the top bar, with the look of an Act's icon
 * alone (components/kinds). Its own, since Fit and Find draw shapes of
 * their own beside Undo, Redo and Full screen from Icon.tsx. `words` stand
 * beside the icon where a wide bar has the room (topBarFit.ts WORD_STEPS),
 * and the button is then as wide as they are.
 */
function IconButton(props: {
  label: string;
  /** Marks one action that stands in several places (`data-rvtt-action`), so a check of control names counts them as one. */
  action?: string;
  title: string;
  disabled?: boolean;
  /** The key of the shortcut it does (state/shortcuts.ts useKeyHint): in its tooltip and `aria-keyshortcuts`, never its name. */
  keys?: KeyHint | null;
  draw: IconName | { path: string };
  onClick(e: MouseEvent<HTMLButtonElement>): void;
  /** Whether what it shows is on screen, for a button a second press turns back: it wears the raised look of an open menu's button then, since open is not on. */
  pressed?: boolean;
  /** A count on its icon's corner, which its label says to a screen reader. It stands inside the button's box, so nothing moves as it comes and goes. */
  count?: number;
  /** Drawn beside the icon: its name's first words. */
  words?: string;
  /** Opens nothing that names it, so on a touch screen a tap on its icon alone shows its name as it acts. */
  tapNames?: boolean;
  /** On the icon, such as the View button's flip to the view's turn. */
  iconStyle?: CSSProperties;
  /** What a popover's anchor adds (components/Popover.tsx anchorProps). */
  anchor?: Pick<ButtonHTMLAttributes<HTMLButtonElement>, "aria-haspopup" | "aria-expanded" | "aria-controls" | "onKeyDown"> & { ref?(el: HTMLElement | null): void };
}) {
  // The name on hover, keyboard focus and a long press, never the native title (docs/design/design-v1-icons.md 3.2).
  const tip = withKey(props.title, props.keys ?? null);
  const tooltip = useTooltip(tip, { describes: addsWords(tip, props.label), ...(props.tapNames && !props.words ? { tapName: props.label } : null) });
  // Words that say all the tooltip would need none.
  const tipped = tip !== props.words;
  const { style, ...marks } = wear(props.pressed === undefined ? "actIcon" : "openIcon", props.disabled ? "off" : props.pressed ? "chosen" : "rest");
  // Beside words the arrow says that they open something, as on the bar's chips. An icon alone has no room for one.
  const opens = props.words !== undefined && props.anchor?.["aria-haspopup"] !== undefined;
  return (
    <>
      <button
        type="button"
        {...marks}
        aria-label={props.label}
        data-rvtt-action={props.action}
        aria-pressed={props.pressed}
        disabled={props.disabled}
        aria-keyshortcuts={props.keys?.aria}
        {...props.anchor}
        {...(tipped ? tooltip.anchor() : null)}
        onClick={props.onClick}
        style={{
          ...style,
          position: "relative",
          flex: "none",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          gap: theme.space(1.5),
          boxSizing: "border-box",
          padding: props.words ? `0 ${theme.space(2)}px` : 0,
          fontSize: theme.font.body14,
          fontWeight: theme.weight.strong,
          whiteSpace: "nowrap",
        }}
      >
        {typeof props.draw === "string" ? (
          <Icon name={props.draw} style={props.iconStyle} />
        ) : (
          <svg aria-hidden viewBox="0 0 24 24" width={theme.icon.md} height={theme.icon.md} style={{ display: "block" }}>
            <path d={props.draw.path} fill="currentColor" />
          </svg>
        )}
        {props.words}
        {opens ? <Icon name={props.anchor?.["aria-expanded"] ? SIGNS.opened : SIGNS.opens} size="sm" /> : null}
        {props.count ? <Badge count={props.count} corner="icon" spoken={false} /> : null}
      </button>
      {tipped ? tooltip.tip : null}
    </>
  );
}

/**
 * The View button (docs/design/design-v1-isometric-view.md 7), before Fit in the
 * top bar on every layout, for the DM and players, once Isometric is
 * offered (features/view/choice.ts isoOffered). Named and drawn for the
 * view the board shows: a square grid in Top-down, and in Isometric a
 * diamond with the map's top edge marked, flipped to face where that edge
 * faces at the view's turn. It opens the View menu, a popover from 900 px
 * up and a bottom sheet on a phone. `onOpen` hears whether the popover is
 * open, so the bar can stand over the notices while it is
 * (docs/design/design-v1-tool-options.md 7.6). It also says each change of the
 * view in the polite status, whatever made it. `folded`, where the bar
 * has no room for the button, leaves only the status, and the menu of the
 * DM's or the player's chip and the room's menu hold a View row
 * (D-261026-12).
 */
export function ViewButton(props: { onOpen?(open: boolean): void; folded?: boolean; words?: boolean }) {
  const choice = useRoomViewChoice();
  useViewVoice(choice);
  useWeatherVoice();
  const wide = useLayoutSize().width >= theme.layout.wideMinWidth;
  if (props.folded) return <ViewVoice shown={choice.shown} />;
  // No tuck into the bar's padding, as the last button has: Fit always follows it, and a phone's 6 px gap would leave the two overlapping.
  return (
    <span style={{ flex: "none", display: "flex" }}>
      {wide ? <ViewPopover choice={choice} onOpen={props.onOpen} words={props.words} /> : <ViewSheet choice={choice} />}
    </span>
  );
}

/** Where the marked edge faces at each turn: the drawing's up and to the right, flipped (Icon.tsx viewIsometric). */
const ISO_FLIP: Readonly<Record<Turn, CSSProperties | undefined>> = { 0: undefined, 1: { transform: "scaleY(-1)" }, 2: { transform: "scale(-1, -1)" }, 3: { transform: "scaleX(-1)" } };

function ViewIconButton(props: { choice: ViewChoiceState; words?: boolean; onClick(e: { detail: number }): void; anchor?: Parameters<typeof IconButton>[0]["anchor"] }) {
  const { shown } = props.choice;
  const keys = useKeyHint("view");
  return (
    <IconButton
      label={viewButtonLabel(shown)}
      title={VIEW_TIP}
      keys={keys}
      draw={shown.kind === "isometric" ? "viewIsometric" : "viewTopDown"}
      words={props.words ? VIEW_GROUP : undefined}
      iconStyle={shown.kind === "isometric" ? ISO_FLIP[shown.turn] : undefined}
      onClick={props.onClick}
      anchor={props.anchor}
    />
  );
}

function ViewPopover(props: { choice: ViewChoiceState; onOpen?(open: boolean): void; words?: boolean }) {
  const handle = usePopover({ kind: "dialog" });
  const { onOpen } = props;
  const open = handle.open;
  // In a layout effect, so the top bar stands over the notices in the commit that shows the popover, not a task later (VA3-NOTICE-FLAKE).
  useLayoutEffect(() => {
    onOpen?.(open);
  }, [open, onOpen]);
  useLayoutEffect(() => () => onOpen?.(false), [onOpen]);
  const { onClick, ...anchor } = handle.anchorProps;
  return (
    <>
      <ViewIconButton choice={props.choice} words={props.words} onClick={onClick} anchor={anchor} />
      <Popover handle={handle} side="below" bound={viewportBound} title={VIEW_GROUP}>
        <ViewMenuBody choice={props.choice} steadyTurns />
      </Popover>
      {open ? null : <ViewVoice />}
    </>
  );
}

function ViewSheet(props: { choice: ViewChoiceState }) {
  const opener = useRef<HTMLElement | null>(null);
  const [open, setOpen] = useState(false);
  return (
    <>
      <ViewIconButton
        choice={props.choice}
        onClick={() => setOpen(true)}
        anchor={{
          ref: (el) => void (opener.current = el),
          "aria-haspopup": "dialog",
          "aria-expanded": open,
        }}
      />
      {open ? (
        <ViewSheetDialog choice={props.choice} opener={opener} onClose={() => setOpen(false)} />
      ) : (
        <ViewVoice />
      )}
    </>
  );
}

function viewportBound(): Rect {
  const scale = uiScale();
  return { left: 0, top: 0, right: window.innerWidth / scale, bottom: window.innerHeight / scale };
}

/**
 * Fits the map to the screen (UP-20): the way back after zooming or
 * panning into the dark, which before took a reload. In the top bar, where
 * it never covers the map or the tool options.
 */
export function FitButton(props: { words?: boolean }) {
  const slot = useScoped(fitSlot);
  const keys = useKeyHint("fit");
  return (
    <span style={{ flex: "none", display: "flex" }}>
      <IconButton
        label="Fit the map to the screen"
        title="Fit the map to the screen"
        words={props.words ? "Fit the map" : undefined}
        tapNames
        keys={keys}
        draw={{ path: "M4 4h6v2H6v4H4zm10 0h6v6h-2V6h-4zM4 14h2v4h4v2H4zm14 0h2v6h-6v-2h4z" }}
        onClick={() => slot.fit?.()}
      />
    </span>
  );
}

/**
 * The whole page in full screen and back (lib/fullscreen.ts), after Fit in the
 * top bar on a computer and on a roomy phone's (topBarFit.ts roomyBar), for
 * the DM and players. The Room page leaves it out where the browser cannot
 * go full screen. Named for what a press
 * does, with an icon for each.
 */
export function FullscreenButton() {
  const on = useFullscreen();
  const label = on ? "Leave full screen" : "Full screen";
  const keys = useKeyHint("fullscreen");
  return (
    <span style={{ flex: "none", display: "flex" }}>
      <IconButton label={label} title={label} tapNames keys={keys} draw={on ? "leaveFullScreen" : "fullScreen"} onClick={() => void toggleFullscreen()} />
    </span>
  );
}

/** What the top bar's Chat button shows, and what a press does (Room.tsx toggleChat). */
export type ChatButtonState = { open: boolean; unread: number; onPress(e: MouseEvent<HTMLButtonElement>): void };

/**
 * Chat's button, last in the top bar at every size and for every member:
 * beside the side panel it opens in from 900 px up, and in a phone's
 * corner. It holds the one count of unread messages, and looks open, as
 * the Panels button does, while Chat is on screen, since a second press
 * puts back what stood there. It tucks into the bar's padding, as the
 * bar's last button always has. The lists of panels keep Chat too, whose tile does the same and
 * shares its mark (panelAction).
 */
export function ChatButton(props: ChatButtonState) {
  const { title, icon } = panelById(CHAT_PANEL)!;
  return (
    <span style={{ flex: "none", display: "flex", marginRight: -theme.space(2) }}>
      <IconButton label={chatName(title, props.unread)} title={title} action={panelAction(CHAT_PANEL)} draw={icon} pressed={props.open} count={props.unread} onClick={props.onPress} />
    </span>
  );
}

/** The mark a panel's tile and its own button in the top bar share (`data-rvtt-action`), so the check of control names counts the two as one action. */
export function panelAction(panelId: string): string {
  return `panel:${panelId}`;
}

/**
 * "Find my token" (features section 5), beside Fit map on a player's top
 * bar: each press brings the next token they own on this scene to the middle
 * of the map nothing covers, zoomed in until it is easy to see
 * (features/find/findToken.ts), and says so when they have none here. It
 * also selects that token and opens its action bar, so the next tap is the
 * thing they came to do. The DM has none: their top bar is already full
 * on a phone, and a tracker row or "follow the turn" already brings any creature into view.
 *
 * With none here it says the step that gets them one, with its button
 * where one press does it (features/nextStep), even after they dismissed
 * the notice that says the same: a press asks. The toast goes once another
 * press would say something else.
 */
export function FindButton(props: { words?: boolean }) {
  const slot = useScoped(fitSlot);
  const store = useRoomStore();
  const ui = useRoomUi();
  const actions = useRoomActions();
  const scope = useRoomScope();
  const preview = usePreview() !== null;
  const lastRef = useRef<string | null>(null);
  const find = () => {
    const { view, you, sceneId } = store.getState();
    if (!view || !you || !sceneId) return;
    const token = nextOwnToken({ view, sceneId, memberId: you.memberId, lastId: lastRef.current });
    if (!token) {
      sayFindNone({ scope, room: store, actions, ui }, preview);
      return;
    }
    lastRef.current = token.id;
    // A token on another floor this device holds: that floor shows first, and the camera stays, since floors line up square for square (docs/design/design-v1-floors.md 7.3, D-261107-222).
    if (token.sceneId !== sceneId) actions.showFloor(token.sceneId, [token.id]);
    // A tap on the token, as the tracker row does, but one that never takes it out of a Multi-select group.
    ui.bring(token.id);
    // Its ring where it draws at the zoom found, on a platform, down in a pit or high in the air: a player's own token always stands.
    slot.show?.(token.sceneId, (now) => {
      const there = now.token(token.id);
      return there ? findTokenCamera(now, now.pick, there) : null;
    }, (room) => openlySeen(room, token.id));
  };
  return (
    // Beside its icon alone the next button stands 8 px closer. Beside its words that would run the two together.
    <span style={{ flex: "none", display: "flex", marginRight: props.words ? 0 : -theme.space(2) }}>
      <IconButton
        label="Find my token"
        title="Find my token"
        words={props.words ? "Find my token" : undefined}
        tapNames
        draw={{ path: "M11 1h2v4h-2zm0 18h2v4h-2zM1 11h4v2H1zm18 0h4v2h-4zM12 5a7 7 0 1 0 0 14a7 7 0 1 0 0-14zm0 2a5 5 0 1 1 0 10a5 5 0 1 1 0-10zm0 2.5a2.5 2.5 0 1 0 0 5a2.5 2.5 0 1 0 0-5z" }}
        onClick={find}
      />
    </span>
  );
}

/**
 * An icon with its name under it, for the toolbar and the side panel's
 * tabs. Icons alone left the DM guessing which of nine was the fog and
 * which the grid (UD-13).
 * The name stays readable to screen readers: a tool button's own label
 * replaces it anyway, and the Panels button has no other, so hiding it
 * left that button named only by its badge ("3 unread").
 * `cut` ends a name its box is too narrow for in an ellipsis.
 */
export function Stacked(props: { icon: ReactNode; text: string; cut?: boolean }) {
  return (
    <span style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 3, ...(props.cut ? { minWidth: 0 } : null) }}>
      {props.icon}
      <span style={{ fontSize: theme.font.tiny, lineHeight: 1, whiteSpace: "nowrap", ...(props.cut ? CUT_NAME : null) }}>
        {props.text}
      </span>
    </span>
  );
}

/** A line as tall as its letters would cut the tail of a "p" where it hides what passes its box, so the box takes that room below and gives it back. */
const CUT_NAME: CSSProperties = { maxWidth: "100%", overflow: "hidden", textOverflow: "ellipsis", paddingBottom: theme.space(0.5), marginBottom: -theme.space(0.5) };

/** Where a count stands on a button: past its corner, or over its icon's top right corner, held by its right edge so that "9+", the widest, grows over the icon and never past the 44 px square: a pixel past it is a top bar that never fits. */
const BADGE_CORNER = {
  button: { position: "absolute", top: -6, right: -4 },
  icon: { position: "absolute", top: 3, right: 4 },
} as const satisfies Record<string, CSSProperties>;

/**
 * A small count of unread messages beside a panel's name, on the corner of
 * the Panels button so the toolbar keeps its width, or on the corner of a
 * top bar button's icon, inside its 44 px. Screen
 * readers hear "3 unread", or `label` where the count is of something
 * else, such as "1 upload waiting" (docs/design/design-v1-pdf-handouts.md 4.1.1).
 * A count is a status, so it never wears the accent: text-colored with
 * dark digits, the same for every member (docs/design/design-v1-visual.md 2.2).
 */
export function Badge(props: {
  count: number;
  corner?: boolean | "icon";
  label?: string;
  /**
   * False leaves out its hidden "N unread", for a button whose name may
   * be another panel's title while its count covers several panels: the
   * side panel's More says its count in its description instead.
   */
  spoken?: boolean;
}) {
  const text = badgeText(props.count);
  if (!text) return null;
  return (
    <span
      style={{
        ...(props.corner ? BADGE_CORNER[props.corner === "icon" ? "icon" : "button"] : null),
        display: "inline-grid",
        placeItems: "center",
        minWidth: 18,
        height: 18,
        marginLeft: props.corner ? 0 : theme.space(1.5),
        padding: `0 ${theme.space(1)}px`,
        borderRadius: theme.radius.pill,
        background: theme.color.text,
        color: theme.color.bg,
        fontSize: theme.font.tiny,
        fontWeight: theme.weight.bold,
        lineHeight: 1,
        verticalAlign: "middle",
        fontVariantNumeric: "tabular-nums",
      }}
    >
      <span aria-hidden>{text}</span>
      {props.spoken === false ? null : <span style={VISUALLY_HIDDEN}>{props.label || `${props.count} unread`}</span>}
    </span>
  );
}
