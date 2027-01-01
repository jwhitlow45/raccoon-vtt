import { useEffect, useLayoutEffect, useRef, useState, type ComponentProps, type MouseEvent, type ReactNode } from "react";
import type { ActorTarget, HpChange } from "#shared/protocol.ts";
import type { NumberField, NumberFieldHandle } from "../../components/DraftField.tsx";
import { ActionRow, Leave, Main } from "../../components/kinds/index.ts";
import { escapeStepsSlot } from "../../lib/escape.ts";
import { handFocusNow } from "../../lib/handFocus.ts";
import { holdKey } from "../../lib/heldKey.ts";
import { useAfterPress } from "../../lib/keyboardInset.ts";
import { wentToMap } from "../../lib/opener.ts";
import { theme } from "../../lib/theme.ts";
import type { HpView } from "../../lib/tokenView.ts";
import { useReloadHold } from "../../state/reloadHold.ts";
import { useScoped } from "../../state/scope.ts";
import { useRoomActions, useRoomStore } from "../../state/view.ts";
import { announcerSlot } from "../announce/service.ts";
import { actorOf } from "../combat/logic.ts";
import { maxRaise, raiseChange, raiseWords, stillAsks, type MaxRaise, type RaiseAsked } from "./maxRaise.ts";

/** The Max HP field, where focus goes once the choice is gone. A creature that just got its first HP has a new one by then. */
const MAX_HP_FIELD = 'input[aria-label="Max HP"]';

/** Counts the choices opened on this page, so each is spoken once: a count of the section's own would start again as its panel mounts anew. */
let opened = 0;

/** What is asked, and of whom. */
type Question = RaiseAsked & { target: ActorTarget };

const idOf = (target: ActorTarget): string => ("tokenId" in target ? target.tokenId : target.characterId);

type MaxHpField = {
  field: Pick<ComponentProps<typeof NumberField>, "ref" | "onCommit" | "onPending" | "onTyping" | "onDiscard" | "enterStays">;
  row: ReactNode;
  /** Someone is typing in the field, or the press that left it goes on with the row still to come, so it must stay where it is. */
  typing: boolean;
};

/**
 * A Max HP field that asks what a raise does to HP (maxRaise.ts), as props
 * for the NumberField and the row to draw under it, null while nothing is
 * asked. A raise typed in sends nothing by itself: the field keeps showing
 * it, and the row under it offers Fill, Keep and Cancel. Any other new
 * maximum is sent as it is typed.
 *
 * The row stands only while the field still holds the number it asks about,
 * so a newer number, half typed or whole, never meets an answer meant for
 * the old one. An answer is read against the store once more as it is
 * pressed, since a late Fill would bring back a creature that went down.
 *
 * Only Cancel and Escape drop the number. A click on the map opens the row
 * and takes the panel away in one press, so a question that goes with no
 * answer sends the maximum alone and leaves HP as it is, as does one about
 * a creature that goes down or gives way to another. A maximum someone else
 * set meanwhile is newer than the one asked about, and stays.
 */
export function useMaxHpChoice(target: ActorTarget, actor: HpView | undefined): MaxHpField {
  const actions = useRoomActions();
  const store = useRoomStore();
  const announcer = useScoped(announcerSlot);
  const field = useRef<NumberFieldHandle>(null);
  const [asked, setAsked] = useState<Question | null>(null);
  const [pending, setPending] = useState<number | null | undefined>(undefined);
  const [typing, setTyping] = useState(false);
  const raise = asked && idOf(asked.target) === idOf(target) && pending === asked.to ? stillAsks(asked, actor) : null;
  // A press that leaves the field may be on a button under it, which the row would move away before its click.
  const drawn = useAfterPress(asked && raise ? asked.n : null, asked?.by === "key") !== null;
  // The number is in the question alone until it is answered, wherever the focus is.
  useReloadHold(raise !== null, "typed", "answer the Max HP question");
  const shown = useRef<{ n: number; words: string } | null>(null);
  shown.current = asked && raise ? { n: asked.n, words: raiseWords(raise) } : null;

  const send = (to: ActorTarget, change: HpChange) => actions.dispatch({ t: "actor.hp", target: to, change });
  /** The question whose number nothing else accounts for yet. A ref, since a press that asks may take the section away before it is drawn. */
  const open = useRef<Question | null>(null);
  const leaveUnanswered = () => {
    const left = open.current;
    open.current = null;
    const view = store.getState().view;
    if (left && view && actorOf(view, left.target)?.hp?.max === left.from) send(left.target, { kind: "set", max: left.to });
  };
  const close = () => {
    open.current = null;
    // A number typed since is the person's own and stays.
    if (asked && pending === asked.to) field.current?.reset();
    setAsked(null);
  };
  // Until its row is drawn, the question is about the field, and Escape cancels it as it does on the row: the key would close what is next, which sends the maximum.
  const steps = useScoped(escapeStepsSlot);
  const cancel = useRef(close);
  cancel.current = close;
  const waits = raise !== null && !drawn;
  useLayoutEffect(() => {
    const el = field.current?.box();
    if (!waits || !el) return;
    const step = { el, cancel: () => cancel.current() };
    steps.add(step);
    return () => void steps.delete(step);
  }, [waits, steps]);
  const answer = (how: "fill" | "keep") => {
    const view = store.getState().view;
    if (asked && view && stillAsks(asked, actorOf(view, asked.target))) send(asked.target, raiseChange(how, asked.to));
    else leaveUnanswered();
    close();
  };
  // Closed by a change elsewhere or by a keystroke in the field, both seen only as they are drawn. The field shows its stored number by the time focus comes to it.
  useLayoutEffect(() => {
    if (!asked || raise) return;
    // What is typed since is the field's own to send, the same number typed another way included.
    if (typing) return setAsked(null);
    leaveUnanswered();
    close();
  });
  const gone = useRef(leaveUnanswered);
  gone.current = leaveUnanswered;
  useEffect(
    () => () => {
      gone.current();
      // The voice may not have spoken yet, and has nothing to ask any more.
      shown.current = null;
    },
    [],
  );

  const onCommit = (max: number | null, by: "key" | "blur" | "gone") => {
    if (max === null) return;
    const next = maxRaise(actor, max);
    // A field taken off the page has nowhere to ask, and the number typed in it is not to be lost.
    if (!next || by === "gone") {
      send(target, { kind: "set", max });
      return;
    }
    const n = ++opened;
    open.current = { n, from: next.from, to: max, by, target };
    setAsked(open.current);
    // Focus stays where the tap put it, so a screen reader hears of the row from the room's voice. A keyboard's focus goes to the words themselves.
    if (by === "blur") {
      announcer.say([{ key: `maxhp:${idOf(target)}:${n}`, text: raiseWords(next), channel: "room", kind: "notice", read: () => (shown.current?.n === n ? shown.current.words : null) }]);
    }
  };

  const onTyping = (now: boolean) => {
    // What is typed over the number asked about is the field's own to send.
    if (now) open.current = null;
    setTyping(now);
  };

  /** Escape in the field drops the number, and the section may go on that same key. One that stays closes its row as the field shows its old number. */
  const onDiscard = () => {
    open.current = null;
  };

  return {
    field: { ref: field, onCommit, onPending: setPending, onTyping, onDiscard, enterStays: true },
    row: asked && raise && drawn ? <MaxHpChoice key={asked.n} raise={raise} focus={asked.by === "key"} onAnswer={answer} onCancel={close} /> : null,
    typing: typing || waits,
  };
}

/**
 * The choice itself: what changes, then Cancel, Fill and Keep, always in
 * that order, with the likelier one filled in color. Escape is Cancel
 * wherever focus is but in a text field, through the room's own handler
 * (lib/escape.ts openStep), so one key never answers and closes something
 * too.
 */
function MaxHpChoice(props: { raise: MaxRaise; focus: boolean; onAnswer(how: "fill" | "keep"): void; onCancel(): void }) {
  const { raise } = props;
  const root = useRef<HTMLDivElement>(null);
  const words = useRef<HTMLParagraphElement>(null);
  const takesFocus = useRef(props.focus);
  /** Escape came with focus elsewhere, or nowhere, where it stays: in the field, the next Escape would only leave that. */
  const stays = useRef(false);
  const steps = useScoped(escapeStepsSlot);
  const cancel = useRef(props.onCancel);
  cancel.current = props.onCancel;
  useLayoutEffect(() => {
    if (!root.current) return;
    const row = root.current;
    const step = {
      el: row,
      cancel: () => {
        stays.current = !row.contains(document.activeElement);
        cancel.current();
      },
    };
    steps.add(step);
    return () => void steps.delete(step);
  }, [steps]);
  useLayoutEffect(() => {
    const row = root.current;
    const section = row?.closest("section");
    const panel = row?.closest<HTMLElement>("[data-block-header-host]");
    // Never a button: the Enter that left the field would press it.
    if (takesFocus.current) words.current?.focus();
    return () => {
      // Once the draw is done, which may bring a new field, and always its new number. The first HP a creature gets brings the quick band, and the pair then stands in a section of its own.
      queueMicrotask(() => {
        if (row && !stays.current && !wentToMap()) handFocusNow(section?.isConnected ? section : panel, row, [MAX_HP_FIELD]);
      });
    };
  }, []);
  const pressed = useRef(false);
  /**
   * The row is drawn once the press that left the field has clicked
   * (useAfterPress), so the second click of a double click may land on it,
   * and answers nothing. Nor does any other click whose press was not on
   * the row, as where that wait ran out first. A key's click (no `detail`)
   * and a screen reader's (no pointer named) come with no press, and count.
   */
  const press = (run: () => void) => (e: MouseEvent) => {
    const onRow = pressed.current || e.detail === 0 || (e.nativeEvent as PointerEvent).pointerType === "";
    if (e.detail < 2 && onRow) run();
  };
  const fill = (
    <Main aria-label={`Fill HP: ${raise.to} of ${raise.to}`} onClick={press(() => props.onAnswer("fill"))}>
      {`Fill: ${raise.to} / ${raise.to}`}
    </Main>
  );
  const leave = <Leave onClick={press(props.onCancel)}>Cancel</Leave>;
  return (
    <div
      ref={root}
      role="group"
      aria-label={`Max HP ${raise.to}`}
      onPointerDown={() => {
        pressed.current = true;
      }}
      onKeyDown={(e) => {
        // Focus moves on to the field, where a held Enter's repeats would leave it again.
        if (e.key === "Enter" && e.target !== words.current) holdKey(e.nativeEvent);
      }}
      style={{
        display: "grid",
        gap: theme.space(2),
        padding: theme.space(3),
        borderRadius: theme.radius.md,
        border: `${theme.line.border}px solid ${theme.color.border}`,
        background: theme.color.surfaceRaised,
      }}
    >
      <p ref={words} tabIndex={-1} style={{ margin: 0, fontSize: theme.font.body14, lineHeight: theme.leading.body, fontVariantNumeric: "tabular-nums" }}>
        {raiseWords(raise)}
      </p>
      {raise.suggests === "none" ? (
        <ActionRow main={fill} leave={leave} />
      ) : (
        <ActionRow
          main={[
            fill,
            <Main aria-label={`Keep HP: ${raise.cur} of ${raise.to}`} onClick={press(() => props.onAnswer("keep"))}>
              {`Keep: ${raise.cur} / ${raise.to}`}
            </Main>,
          ]}
          turn={raise.suggests === "keep" ? "second" : "first"}
          leave={leave}
        />
      )}
    </div>
  );
}
