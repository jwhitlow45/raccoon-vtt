import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent, type ReactElement, type ReactNode } from "react";
import { useStore, type StoreApi } from "zustand";
import { sightOf } from "#shared/keys.ts";
import type { Character, Scene } from "#shared/model.ts";
import { aboutOf, ActionRow, Leave, Line, Main } from "../../components/kinds/index.ts";
import { useDelayed } from "../../components/Loading.tsx";
import { Notice, showInSheet } from "../../components/Notice.tsx";
import { useAnswers } from "../../components/useAnswers.ts";
import { useAsked } from "../../components/useArmed.ts";
import { canFocus, nearestHome, pageHome } from "../../lib/opener.ts";
import { theme } from "../../lib/theme.ts";
import { useHere } from "../../lib/useHere.ts";
import { CHIP_WORDS } from "../../pages/chipWords.ts";
import { moveWords } from "../../pages/chipMenus.ts";
import { inModal, useModalSlot } from "../../pages/modalSlot.tsx";
import { useRoomScope, useScoped, type RoomScope } from "../../state/scope.ts";
import { followReloadHold } from "../../state/reloadHold.ts";
import type { RoomUi } from "../../state/store.ts";
import type { ReloadHold, RoomView } from "../../state/types.ts";
import { useIsDisplay, useRoomStore, useRoomUi, useRoomView } from "../../state/view.ts";
import { announcerSlot } from "../announce/service.ts";
import { useLayoutSize } from "../device/layout.ts";
import { usePreview } from "../dm/previewContext.ts";
import { SHORT_LANDSCAPE_MAX } from "../encounter/band.ts";
import { howStarted } from "../placing/start.ts";
import { focusOnceDrawn, startPlacing } from "../tokens/placement.ts";
import { arrivalLine, arrivalNow, arrivalRoomChanged, arrivalRoomSlot, arrivalShown, arrivalSlot, arrivalWords, dismissArrival, madeStands, partyPending, placeLabel, type ArrivalShown } from "./arrival.ts";
import { nobodyThereHeard } from "./blackForPlayers.ts";
import { moveQuestion } from "./movePlayers.ts";
import { useMovePlayers } from "./useMovePlayers.ts";

/**
 * Says a line of the notice once, by what it is of: the count of its scene
 * or press. The announcer speaks a moment later, so `read` gives the line as
 * it stands then, or null where the notice no longer says it.
 */
function sayOnce(scope: RoomScope, of: number, what: string, text: string, read: () => string | null): void {
  scope.get(announcerSlot).say([{ key: `arrival:${of}:${what}`, text, channel: "room", kind: "notice", read }]);
}

/** What a move to the floor asks as the room stands now, or null once the notice of that occurrence no longer asks it. */
function askedNow(scope: RoomScope, gen: number, floorId: string): string | null {
  const s = scope.get(arrivalRoomSlot).room?.read();
  const shown = arrivalNow(scope, gen);
  if (!s?.view || shown?.t !== "made" || shown.busy || shown.floor.id !== floorId) return null;
  return moveQuestion(shown.floor, { viewingId: s.sceneId, sight: sightOf(s.view) });
}

/** What the page's own reload waits for while the notice of a scene made here stands, by its two buttons (pages/UpdateNotice.tsx). The scene comes back with the page, and the notice with its Move players here does not. */
const MADE: ReloadHold = { until: "move the players to your new scene or press Not now", place: true };

/**
 * Keeps the record of scenes made and moves pressed (arrival.ts) in step
 * with the DM's room, until what it returns is called. It listens to the
 * store itself and not through a render, since a press's answer comes in
 * the same breath as the change it brought, and the record must have heard
 * of the change first.
 */
export function keepArrival(scope: RoomScope, store: Pick<StoreApi<RoomView>, "getState" | "subscribe">, ui: Pick<RoomUi, "notify" | "holdReload">): () => void {
  const slot = scope.get(arrivalRoomSlot);
  /** The last arrival said, since players moved on and back within a moment are said to be there once. */
  let last = 0;
  slot.room = {
    read: () => store.getState(),
    settled: ({ gen, text, toast, read }) => {
      if (toast) return ui.notify(text);
      last = gen;
      sayOnce(scope, gen, "arrived", text, () => (last === gen ? read() : null));
    },
  };
  arrivalRoomChanged(scope);
  const stop = store.subscribe((s, was) => {
    if (s.view !== was.view || s.sceneId !== was.sceneId || s.confirmed !== was.confirmed) arrivalRoomChanged(scope);
  });
  // Beside the notice and not in it: the hold is up before New scene lets go of its form, so the page never says it reloads in between.
  const records = scope.get(arrivalSlot);
  const both = {
    getState: () => ({ record: records.getState(), room: store.getState() }),
    subscribe: (heard: () => void) => {
      const ends = [records.subscribe(heard), store.subscribe(heard)];
      return () => ends.forEach((end) => end());
    },
  };
  const letGo = followReloadHold(ui, both, (s) => madeStands(s.record, s.room), MADE);
  return () => {
    letGo();
    stop();
    slot.room = null;
  };
}

/** keepArrival for the DM's own room, and nothing for a player, in "view as a player" or on a table display. */
export function useArrival(): void {
  const scope = useRoomScope();
  const ui = useRoomUi();
  const store = useRoomStore();
  const display = useIsDisplay();
  const preview = usePreview() !== null;
  const dm = useRoomView((s) => s.you?.role === "dm") && !display && !preview;
  useLayoutEffect(() => (dm ? keepArrival(scope, store, ui) : undefined), [dm, scope, store, ui]);
}

/**
 * The lasting notice after a DM makes a scene or moves the players: that
 * only the DM sees the scene, with the move, and once the players are
 * there, who of the party has no token, with one tap that places them all.
 * It stays until it is answered or the DM leaves the scene. Its lines are
 * spoken by the room's announcer, so the box itself is no live region.
 */
export function ArrivalNotice() {
  const scope = useRoomScope();
  const ui = useRoomUi();
  const records = useScoped(arrivalSlot);
  const record = useStore(records);
  const current = record.made ?? record.moved;
  // Only while there is something to show, since the view changes at every drag on the board.
  const view = useRoomView((s) => (current ? s.view : null));
  const confirmed = useRoomView((s) => (current ? (s.confirmed ?? null) : null));
  const sceneId = useRoomView((s) => s.sceneId);
  const shown = useMemo(() => (view ? arrivalShown(record, view, confirmed, sceneId) : null), [record, view, confirmed, sceneId]);
  const mover = useMovePlayers();
  const { width, height } = useLayoutSize();
  const slot = useModalSlot("quiet");
  const gen = current?.gen ?? 0;
  const questions = useRef(0);
  /** Which question stands in the notice, set with the press and not as it draws, since the announcer may speak before it drew. */
  const standing = useRef<string | null>(null);
  const warningNow = shown?.t === "made" && !shown.busy ? mover.question(shown.floor) : null;
  /** The occurrence whose move asked its question. A warning that no longer holds leaves nothing to confirm, and neither does another warning or another floor, whose own question was not asked yet. */
  const [asks, ask] = useAsked((key) => (shown?.t === "made" && key === `${gen}` && warningNow !== null ? aboutOf(shown.floor.id, warningNow) : null));
  const question = asks === null ? null : warningNow;
  useEffect(() => {
    if (asks === null) standing.current = null;
  }, [asks]);
  /** The occurrence whose move was refused, with the words, which don't outlive it. */
  const [refused, setRefused] = useState<{ gen: number; words: string } | null>(null);
  const mounted = useHere();
  const moving = useDelayed(shown?.t === "made" && shown.busy);

  const kind = shown?.t;
  const line = shown ? arrivalLine(shown) : "";
  useEffect(() => {
    if (!kind) return;
    sayOnce(scope, gen, kind, line, () => {
      const now = arrivalNow(scope, gen);
      return now?.t === kind ? arrivalLine(now) : null;
    });
  }, [scope, gen, kind, line]);

  const move = (floor: Scene, sure: boolean) => {
    setRefused(null);
    standing.current = null;
    const step = mover.move(floor, { quiet: true, confirmed: sure });
    if (step.t === "ask") {
      ask(`${gen}`);
      questions.current += 1;
      const what = `asked:${questions.current}`;
      standing.current = what;
      sayOnce(scope, gen, what, step.warning, () => (standing.current === what ? askedNow(scope, gen, floor.id) : null));
      return;
    }
    ask(null);
    const press = records.getState().gen;
    void step.answer.then((answer) => {
      const said = moveWords(answer);
      if (said.t !== "refused") return;
      if (!mounted.current || records.getState().made?.gen !== gen) return ui.notify(said.words, "error");
      setRefused({ gen, words: said.words });
      sayOnce(scope, press, "refused", said.words, () => {
        const now = arrivalNow(scope, gen);
        // Pressed again, the notice waits for the new answer and the refusal has left it.
        return now?.t === "made" && !now.busy ? said.words : null;
      });
    });
  };

  const place = (missing: readonly Character[], e: MouseEvent) => {
    const how = howStarted(e);
    dismissArrival(scope);
    startPlacing(scope, ui, partyPending(missing.map((c) => c.id), missing.map((c) => c.name)), how);
    // As a panel's own Place does (features/panels.ts PanelClose): the tap needs a phone's map clear, and a side panel stands beside it.
    if (width < theme.layout.wideMinWidth) ui.closeSheets();
    else ui.hideSheet(true);
  };

  if (!shown) return null;
  return inModal(
    <ArrivalBox
      shown={shown}
      question={question}
      refused={refused?.gen === gen ? refused.words : null}
      moving={moving}
      compact={height < SHORT_LANDSCAPE_MAX}
      narrow={width < NARROW}
      onMove={(floor) => move(floor, question !== null)}
      onPlace={place}
      onLeave={() => {
        if (question === null) {
          if (shown.t === "arrived") nobodyThereHeard(scope, { view, confirmed });
          return dismissArrival(scope);
        }
        standing.current = null;
        ask(null);
      }}
    />,
    slot,
  );
}

/** For one character on a short screen's one line, which has no room for a long name. The notice's words have it. */
const PLACE_SHORT = "Place their token";
/** Beside Not now on a small phone at 130%, whose line has no room for more. */
const MOVE_SHORT = "Move here";
/** The same beside Cancel, once it asks: another word, so the press shows that it was heard and that the next one moves them. "Move anyway" would wrap under Cancel and be cut off. */
const ANYWAY_SHORT = "Move now";
/** Narrower than this, a short screen's line has room for the short words only. */
const NARROW = 360;

/**
 * The notice as it draws. Its two buttons keep their elements as it turns
 * from the scene made to the question and to the placement, so focus stays
 * on them. A press that outlasts such a turn therefore never presses again
 * what its button became: not the second tap of a double tap, nor a key held
 * down.
 */
export function ArrivalBox(props: {
  shown: NonNullable<ArrivalShown>;
  /** What the move asks first, in the line's place, or null. */
  question: string | null;
  refused: string | null;
  /** The move has been out past the shared indicator's delay. */
  moving: boolean;
  compact: boolean;
  narrow?: boolean;
  /** With the floor on screen, where the move starts the players. */
  onMove(floor: Scene): void;
  onPlace(missing: readonly Character[], e: MouseEvent): void;
  /** Not now, or Cancel while it asks. */
  onLeave(): void;
}) {
  const { shown, question, refused, compact } = props;
  const turn = question === null ? shown.t : "asks";
  const lineId = useId();
  const root = useRef<HTMLDivElement>(null);
  // However it goes, focus that was on it goes to its home, the very short sheet's title, else to the map, never to the page.
  useLayoutEffect(() => {
    const el = root.current;
    return () => {
      if (el === null || !el.contains(document.activeElement)) return;
      const home = nearestHome(el);
      focusOnceDrawn(() => (canFocus(home) ? home : pageHome()));
    };
  }, []);

  // On a short screen the whole notice scrolls (components/Notice.tsx). Scrolled down to Move players here, it would show a warning's buttons without the warning.
  useLayoutEffect(() => {
    const box = root.current?.firstElementChild;
    if (box) box.scrollTop = 0;
    // A small phone's sheet scrolls all its notices, and may have gone past this one's words too.
    if (question !== null || refused !== null) showInSheet(root.current);
  }, [question, refused, shown.t]);

  const busy = shown.t === "made" && shown.busy;
  const held = (e: KeyboardEvent) => {
    if (e.repeat && e.key === "Enter") e.preventDefault();
  };
  // Focus stays on the move as it turns into Move anyway, so Enter pressed twice would answer unread.
  const answers = useAnswers(question !== null);
  const act = question !== null ? CHIP_WORDS.moveAnyway : shown.t === "made" ? CHIP_WORDS.movePlayers : placeLabel(shown.missing);
  const short = shown.t === "arrived" ? (shown.missing.length === 1 ? PLACE_SHORT : act) : props.narrow ? (question !== null ? ANYWAY_SHORT : MOVE_SHORT) : act;
  const main = (
    <Main
      busy={props.moving}
      busyWords={compact && props.narrow ? "Moving" : "Moving players"}
      aria-describedby={lineId}
      // The words it shows come first, as voice control finds it by them.
      aria-label={compact && short !== act && !props.moving ? `${short}. ${act}` : undefined}
      onClick={(e) => {
        if (shown.t === "arrived") props.onPlace(shown.missing, e);
        // Refused from the press on, before the button shows that it waits.
        else if (!busy && answers(e.timeStamp)) props.onMove(shown.floor);
      }}
    >
      {compact ? short : act}
    </Main>
  );
  const leave = (
    <Leave aria-describedby={lineId} onClick={props.onLeave}>
      {question === null ? "Not now" : "Cancel"}
    </Leave>
  );
  const { lead, name, rest } = arrivalWords(shown);
  const words: ReactNode = (
    <span id={lineId} style={{ minWidth: 0, overflowWrap: "anywhere" }}>
      {refused !== null ? <span style={{ display: compact ? undefined : "block", color: theme.color.dangerText }}>{refused} </span> : null}
      {question !== null ? (
        <span style={{ color: theme.color.warning }}>{question}</span>
      ) : (
        <>
          {lead}
          <strong>{name}</strong>
          {rest}
        </>
      )}
    </span>
  );
  return (
    <div ref={root} data-rvtt-arrival={turn} onKeyDown={held} data-shows={turn} style={{ pointerEvents: "auto", width: "100%", maxWidth: theme.layout.notice, minWidth: 0 }}>
      <Notice float wraps compact={compact} action={compact ? <CompactRow leave={leave} main={main} /> : undefined}>
        {compact ? (
          words
        ) : (
          <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: theme.space(2) }}>
            {words}
            <ActionRow leave={leave} main={main} />
          </div>
        )}
      </Notice>
    </div>
  );
}

/** The way out and the action beside a compact notice's words, in the order a row of actions has everywhere. */
export function CompactRow(props: { leave: ReactElement; main: ReactElement }) {
  return (
    <Line dense follows>
      {props.leave}
      {props.main}
    </Line>
  );
}
