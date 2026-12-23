import { useEffect, useId, useLayoutEffect, useMemo, useRef, type ReactNode } from "react";
import { useStore } from "zustand";
import { Button } from "../../components/Button.tsx";
import { IconButton } from "../../components/IconButton.tsx";
import { Notice } from "../../components/Notice.tsx";
import { VISUALLY_HIDDEN } from "../../lib/a11y.ts";
import { focusThere, nearestHome, pageHome } from "../../lib/opener.ts";
import { sceneGate } from "../../lib/scene.ts";
import { theme } from "../../lib/theme.ts";
import { dockSlot } from "../../pages/fold.ts";
import { useLastingCount } from "../../pages/lasting.ts";
import { focusMap, mapFocusSlot } from "../../pages/mapFocus.ts";
import { inModal, useModalSlot } from "../../pages/modalSlot.tsx";
import { useRoomScope, useScoped } from "../../state/scope.ts";
import type { RoomView } from "../../state/types.ts";
import { useIsDisplay, useRoomActions, useRoomStore, useRoomUi, useRoomView } from "../../state/view.ts";
import { announcerSlot } from "../announce/service.ts";
import { useLayoutSize } from "../device/layout.ts";
import { usePreview } from "../dm/previewContext.ts";
import { useAddsOut } from "../encounter/hooks.ts";
import { joinAwaySlot, keepAway, useJoinsAway } from "../encounter/joinAway.ts";
import { dismissStep, nextStepSlot } from "./memory.ts";
import { letGo, noticeForm, panelOf, stepOf, toSay, type NextStep, type StepButton, type StepView } from "./nextStep.ts";
import { takeStep } from "./take.ts";

/**
 * What a player who has just arrived does next, last among the notices that
 * last under the top bar: a new player found no way to a character on the
 * map, nor a player with one a way into the fight (nextStep.ts). It is the
 * quietest of those notices: it gives way to any other, to a panel that
 * holds the same action (`shows`, Room's own test of what is on screen) and
 * to a sheet over the whole screen, and comes back after them.
 *
 * Never for a DM, a table's display or View as a player.
 */
export function NextStepNotice(props: { shows(panelId: string): boolean }) {
  const player = useRoomView((s) => s.you?.role === "player");
  const preview = usePreview() !== null;
  const display = useIsDisplay();
  return player && !preview && !display ? <PlayersStep shows={props.shows} /> : null;
}

/**
 * How long the notice stands before it is said. Sound's ask opens an
 * instant after the room does (useSoundAsk.ts looks in an effect), and a
 * notice that gives way to it at once was never there to read.
 */
const STANDS_MS = 100;

/** What the server has taken, as the reader of the player's own copy needs it. */
const takenOf = (s: Pick<RoomView, "confirmed">) => (s.confirmed as StepView | null | undefined) ?? null;

function PlayersStep(props: { shows(panelId: string): boolean }) {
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
  const covered = useStore(useScoped(dockSlot), (s) => s.sheetFull);
  const slot = useModalSlot("quiet");
  const others = useLastingCount();
  const form = noticeForm(useLayoutSize().height);

  const step = useMemo(() => stepOf({ view, you, sceneId }, false, { dismissed, away }), [view, you, sceneId, dismissed, away]);
  const taken = useMemo(() => stepOf({ view: confirmed, you, sceneId }, false, { dismissed, away }), [confirmed, you, sceneId, dismissed, away]);
  const drawn = step && others === 0 && !covered && !props.shows(panelOf(step.kind)) ? step : null;

  const gate = sceneGate({ view: confirmed, sceneId, role: "player" }).kind;
  useEffect(() => {
    memory.voice = letGo(memory.voice, taken, gate);
    const say = toSay(memory.voice, drawn, taken);
    if (!say) return;
    const timer = setTimeout(() => {
      memory.voice = say.voice;
      // Read again as it is said: the DM may have placed the token in the moment between.
      const read = () => {
        const s = room.getState();
        const now = stepOf({ view: takenOf(s), you: s.you, sceneId: s.sceneId }, false, { dismissed: memory.store.getState().dismissed, away: scope.get(joinAwaySlot).getState().away });
        return now && now.kind === taken?.kind && now.subject === taken.subject ? now.words : null;
      };
      scope.get(announcerSlot).say([{ key: say.key, text: say.words, channel: "room", kind: "notice", read }]);
    }, STANDS_MS);
    return () => clearTimeout(timer);
  }, [memory, scope, room, drawn, taken, gate]);

  if (!drawn) return null;
  const dismiss = (button: HTMLElement) => {
    if (drawn.kind === "join") keepAway(scope, room, drawn.subject);
    else dismissStep(memory.store, drawn.subject);
    // The home the notice stood in, a sheet's title, else the page's, the map, as a life notice's OK does.
    focusThere(nearestHome(button) ?? pageHome(button));
  };
  // In a sheet on a phone the notice takes room from the panel, so it is one row there at any height.
  const row = form.row || slot !== null;
  return inModal(
    <StepBox
      // A box of its own for each step and form, so one that leaves under focus hands it on.
      key={`${drawn.kind} ${drawn.subject} ${row}`}
      step={drawn}
      row={row}
      places={form.places}
      busy={drawn.kind === "join" && adding.has(drawn.subject)}
      onTake={(button) => takeStep({ scope, room, actions, ui }, button.does)}
      onDismiss={dismiss}
    />,
    slot,
  );
}

function StepBox(props: { step: NextStep; row: boolean; places: number; busy: boolean; onTake(button: StepButton): void; onDismiss(button: HTMLElement): void }) {
  const { step, row } = props;
  const wordsId = useId();
  const box = useLeavesFocus();
  const buttons = step.buttons.slice(0, props.places);
  const main = buttons.map((button, i) => {
    const { text, whole } = row ? button.row : button;
    return (
      <Button
        key={i}
        size="sm"
        // Several characters to place are equal choices, and one filled button among them would say which.
        variant={buttons.length === 1 ? "primary" : "secondary"}
        busy={props.busy}
        aria-describedby={wordsId}
        // A cut name is whole in the button's own name and its tooltip.
        {...(whole !== text ? { "aria-label": whole, title: whole } : {})}
        onClick={() => props.onTake(button)}
        style={{ minWidth: theme.touch, maxWidth: "100%", overflowWrap: "anywhere" }}
      >
        {text}
      </Button>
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
            <IconButton icon="close" label="Dismiss" onClick={(e) => props.onDismiss(e.currentTarget)} />
          </div>
        </Notice>
      </div>
    );
  }
  return (
    <div ref={box} data-rvtt-next-step={step.kind} style={{ ...BOX, width: "100%", maxWidth: theme.layout.notice }}>
      <Notice float>
        {/* The words and the buttons share a line where they fit, and the buttons go under the words where they do not. */}
        <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: theme.space(2) }}>
          <span style={{ flex: "1 1 14em", minWidth: 0 }}>
            <Words id={wordsId} step={step} />
          </span>
          <span style={{ display: "flex", flexWrap: "wrap", gap: theme.space(2), minWidth: 0, maxWidth: "100%" }}>
            {main}
            <Button size="sm" onClick={(e) => props.onDismiss(e.currentTarget)}>
              Dismiss
            </Button>
          </span>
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
 * Hands focus to the map when the box leaves with focus in it by itself, as
 * when the DM places the token. Read as the box goes, before the browser
 * drops focus to the page, and acted on just after, so a press that sent
 * focus somewhere keeps it there.
 */
function useLeavesFocus() {
  const scope = useRoomScope();
  const box = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = box.current;
    return () => {
      if (!el?.contains(document.activeElement)) return;
      queueMicrotask(() => {
        const active = document.activeElement;
        if (active === null || active === document.body) focusMap(scope.get(mapFocusSlot));
      });
    };
  }, [scope]);
  return box;
}
