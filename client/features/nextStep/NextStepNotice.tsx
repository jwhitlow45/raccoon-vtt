import { useEffect, useId, useLayoutEffect, useMemo, useRef, type ReactNode, type RefObject } from "react";
import { useStore } from "zustand";
import { Act, Leave, Line, Main } from "../../components/kinds/index.ts";
import type { Busy } from "../../components/kinds/Press.tsx";
import { Notice } from "../../components/Notice.tsx";
import { VISUALLY_HIDDEN } from "../../lib/a11y.ts";
import { focusThere, nearestHome, pageHome } from "../../lib/opener.ts";
import { ring } from "../../lib/ring.ts";
import { sceneGate } from "../../lib/scene.ts";
import { theme } from "../../lib/theme.ts";
import { useLastingCount } from "../../pages/lasting.ts";
import { focusMap, mapFocusSlot } from "../../pages/mapFocus.ts";
import { inModal, useModalSlot } from "../../pages/modalSlot.tsx";
import { useRoomScope, useScoped } from "../../state/scope.ts";
import { useIsDisplay, useRoomActions, useRoomStore, useRoomUi, useRoomView } from "../../state/view.ts";
import { useLayoutSize } from "../device/layout.ts";
import { usePreview } from "../dm/previewContext.ts";
import { useAddsOut } from "../encounter/hooks.ts";
import { keepAway, useJoinsAway } from "../encounter/joinAway.ts";
import { useStood } from "../vision/useStood.ts";
import { BLACK_MS } from "../vision/blackMap.ts";
import { dismissStep, nextStepSlot } from "./memory.ts";
import { letGo, noticeForm, panelOf, saysNoToken, stepOf, toSay, type NextStep, type StepButton } from "./nextStep.ts";
import { sayStep, takenOf } from "./speech.ts";
import { takeStep } from "./take.ts";

/**
 * What a player who has just arrived does next, last among the notices that
 * last under the top bar: a new player found no way to a character on the
 * map, nor a player with one a way into the fight (nextStep.ts). It is the
 * quietest of those notices: it gives way to any other, to a panel that
 * holds the same action (`shows`, Room's own test of what is on screen) and
 * to a sheet over the whole screen (`covered`), and comes back after them.
 * With an upright phone's sheet open it stands inside the sheet, under the
 * header, as the other lasting notices do (pages/modalSlot.tsx). Of a map
 * that is all black it speaks only once that has lasted (BLACK_MS).
 *
 * Never for a DM, a table's display or View as a player.
 */
export function NextStepNotice(props: { shows(panelId: string): boolean; covered: boolean }) {
  const player = useRoomView((s) => s.you?.role === "player");
  const preview = usePreview() !== null;
  const display = useIsDisplay();
  return player && !preview && !display ? <PlayersStep shows={props.shows} covered={props.covered} /> : null;
}

/**
 * How long the notice stands before it is said. Sound's ask opens an
 * instant after the room does (useSoundAsk.ts looks in an effect), and a
 * notice that gives way to it at once was never there to read.
 */
const STANDS_MS = 100;

function PlayersStep(props: { shows(panelId: string): boolean; covered: boolean }) {
  const scope = useRoomScope();
  const room = useRoomStore();
  const actions = useRoomActions();
  const ui = useRoomUi();
  const view = useRoomView((s) => s.view);
  const confirmed = useRoomView(takenOf);
  const you = useRoomView((s) => s.you);
  const sceneId = useRoomView((s) => s.sceneId);
  const memory = useScoped(nextStepSlot);
  const dismissed = useStore(memory.store, (s) => s.dismissed);
  const away = useJoinsAway();
  const adding = useAddsOut();
  const slot = useModalSlot("quiet");
  const others = useLastingCount();
  const form = noticeForm(useLayoutSize().height);

  const step = useMemo(() => stepOf({ view, you, sceneId }, false, { dismissed, away }), [view, you, sceneId, dismissed, away]);
  const taken = useMemo(() => stepOf({ view: confirmed, you, sceneId }, false, { dismissed, away }), [confirmed, you, sceneId, dismissed, away]);
  // By the scene: words that change while the notice stands show the new ones at once. A Dismiss ends the count, so the next reason has to last too.
  const black = step?.kind === "black" ? sceneId : null;
  const stood = useStood(black, BLACK_MS);
  const panel = step && panelOf(step.kind);
  const drawn = step && (black === null || stood) && others === 0 && !props.covered && !(panel && props.shows(panel)) ? step : null;

  const gate = sceneGate({ view: confirmed, sceneId, role: "player" }).kind;
  const box = useRef<HTMLDivElement>(null);
  // Before the page paints, so words on their way to the room's voice never outlast the box, nor does a toast that says the same stand beside it.
  useLayoutEffect(() => {
    memory.drawn = drawn;
    memory.point = () => {
      const notice = box.current?.firstElementChild;
      if (notice) ring(notice as HTMLElement);
    };
    if (saysNoToken(drawn)) memory.endToast();
    return () => {
      memory.drawn = null;
      memory.point = null;
    };
  }, [memory, drawn]);
  useEffect(() => {
    memory.voice = letGo(memory.voice, taken, gate);
    if (!toSay(memory.voice, drawn, taken)) return;
    const timer = setTimeout(() => sayStep(scope, room), STANDS_MS);
    return () => clearTimeout(timer);
  }, [memory, scope, room, drawn, taken, gate]);

  if (!drawn) return null;
  const dismiss = (button: HTMLElement) => {
    if (drawn.kind === "join") keepAway(scope, room, drawn.subject);
    else dismissStep(memory.store, drawn.subject);
    // The home the notice stood in, a sheet's title, else the page's, the map, as a life notice's OK does.
    focusThere(nearestHome(button) ?? pageHome(button));
  };
  // In a sheet on a phone the notice takes room from the panel, so it is one row there at any height, with the one button a row has.
  const row = form.row || slot !== null;
  return inModal(
    <StepBox
      // A box of its own for each step and form, so one that leaves under focus hands it on, and one that comes up under a finger, as Join the fight does after Place Thistle, takes no press at first (components/Notice.tsx `float`).
      key={`${drawn.kind} ${drawn.subject} ${row}`}
      box={box}
      step={drawn}
      row={row}
      places={row ? 1 : form.places}
      busy={drawn.kind === "join" ? adding.has(drawn.subject) : undefined}
      onTake={(button) => takeStep({ scope, room, actions, ui }, button.does)}
      onDismiss={dismiss}
    />,
    slot,
  );
}

function StepBox(props: { box: RefObject<HTMLDivElement | null>; step: NextStep; row: boolean; places: number; busy: boolean | undefined; onTake(button: StepButton): void; onDismiss(button: HTMLElement): void }) {
  const { box, step, row } = props;
  const wordsId = useId();
  useLeavesFocus(box);
  const buttons = step.buttons.slice(0, props.places);
  const working: Busy = props.busy === undefined ? {} : { busy: props.busy, busyWords: "Adding" };
  const main = buttons.map((button, i) => {
    const { text, whole } = row ? button.row : button;
    // Several characters to place are equal choices, and one filled button among them would say which.
    const Kind = buttons.length === 1 ? Main : Act;
    return (
      <Kind
        key={i}
        {...working}
        aria-describedby={wordsId}
        // A cut name is whole in the button's own name and its tooltip.
        {...(whole !== text ? { "aria-label": whole, title: whole } : {})}
        onClick={() => props.onTake(button)}
      >
        {text}
      </Kind>
    );
  });
  if (row) {
    return (
      <div ref={box} data-rvtt-next-step={step.kind} style={{ ...BOX, maxWidth: `min(100%, ${theme.layout.notice}px)` }}>
        <Notice float style={{ padding: `${theme.space(1)}px ${theme.space(2)}px` }}>
          <div style={{ display: "flex", alignItems: "center", gap: theme.space(2) }}>
            {main.length > 0 ? (
              <>
                {main}
                <span id={wordsId} style={VISUALLY_HIDDEN}>
                  {step.words}
                </span>
              </>
            ) : (
              <span style={{ flex: "1 1 auto", minWidth: 0 }}>
                <Words id={wordsId} step={step} />
              </span>
            )}
            <Leave sign="close" onClick={(e) => props.onDismiss(e.currentTarget)}>
              Dismiss
            </Leave>
          </div>
        </Notice>
      </div>
    );
  }
  // Beside the one Main it stands first, so that one ends the row. After several Acts it is the last. The key keeps its focus as their number changes.
  const dismiss = (
    <Leave key="dismiss" onClick={(e) => props.onDismiss(e.currentTarget)}>
      Dismiss
    </Leave>
  );
  return (
    <div ref={box} data-rvtt-next-step={step.kind} style={{ ...BOX, width: "100%", maxWidth: theme.layout.notice }}>
      <Notice float>
        {/* The words and the buttons share a line where they fit, and the buttons go under the words where they do not. */}
        <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: theme.space(2) }}>
          <span style={{ flex: "1 1 14em", minWidth: 0 }}>
            <Words id={wordsId} step={step} />
          </span>
          <div style={{ minWidth: 0, maxWidth: "100%", marginInlineStart: "auto" }}>
            <Line>{buttons.length === 1 ? [dismiss, ...main] : [...main, dismiss]}</Line>
          </div>
        </div>
      </Notice>
    </div>
  );
}

const BOX = { position: "relative", pointerEvents: "auto", minWidth: 0 } as const;

/** The step's words, a cut name drawn and the whole one read by a screen reader. */
function Words(props: { id: string; step: NextStep }): ReactNode {
  const { words, shown } = props.step;
  if (words === shown) return <span id={props.id} style={{ overflowWrap: "anywhere" }}>{words}</span>;
  return (
    <>
      <span aria-hidden style={{ overflowWrap: "anywhere" }}>
        {shown}
      </span>
      <span id={props.id} style={VISUALLY_HIDDEN}>
        {words}
      </span>
    </>
  );
}

/**
 * Hands focus to the title of the sheet the box stood in, else to the map,
 * when the box leaves with focus in it by itself, as when the DM places the
 * token. Read as the box goes, before the browser drops focus to the page,
 * and acted on just after, so a press that sent focus somewhere keeps it
 * there.
 */
function useLeavesFocus(box: RefObject<HTMLDivElement | null>): void {
  const scope = useRoomScope();
  useLayoutEffect(() => {
    const el = box.current;
    return () => {
      if (!el?.contains(document.activeElement)) return;
      const home = nearestHome(el);
      queueMicrotask(() => {
        const active = document.activeElement;
        if ((active === null || active === document.body) && !focusThere(home)) focusMap(scope.get(mapFocusSlot));
      });
    };
  }, [scope, box]);
}
