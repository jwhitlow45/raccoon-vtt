import { useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { Main, Together, TypeAlone } from "../../components/kinds/index.ts";
import { Popover, usePopover, type PopoverHandle } from "../../components/Popover.tsx";
import { isComposing } from "../../lib/composing.ts";
import { quietPlace } from "../../lib/doubleTap.ts";
import { PRESS_AGAIN_MS } from "../../lib/pressAgain.ts";
import { theme } from "../../lib/theme.ts";
import { BONUS_WORDS, d20Text, parseBonus, TYPE_BONUS } from "../rolls/card.ts";
import { useOption, useOptionStore, withBonus } from "./optionState.ts";
import type { TypedBonus } from "./options.ts";
import type { RollModeOverride } from "./rollMode.ts";

/** One roll's bonus where this viewer knows none: what was typed for it, and the popover on its button that asks. */
export type BonusAsk = {
  handle: PopoverHandle;
  /** The field's text as it stands, kept when the popover closes with nothing sent. */
  text: string;
  typed: TypedBonus;
  setText(text: string): void;
  /** A one-roll choice made before there was a bonus, which this popover's Roll keeps. */
  override: RollModeOverride | undefined;
  /** Opens it on its field. */
  open(override?: RollModeOverride): void;
  /**
   * A tap on its button, and whether the popover took it. While it is open
   * the other half of the double tap that opened it leaves it open and a
   * later tap closes it, so no roll goes without what the popover says of
   * it, such as Secret. The other half of the tap that closed it, or that
   * rolled, does nothing, and neither does a press already on its way to
   * the popover as it closed by itself (`drop`).
   */
  tapped(): boolean;
  /** Gives its field the focus back while it is open, which the other half of a double tap took to the button: what is typed next is the bonus. */
  refocus(): void;
  /** Closes it for a roll. False where it had closed already, so one opening sends one roll. */
  finish(): boolean;
  /** Closes it with nothing sent, as its Roll no longer does what it did when it opened. */
  drop(): void;
};

/**
 * A roll's bonus by its row (optionState.ts `bonus`). `means` names what its
 * Roll does. Where that changes while the popover is open, as with a request
 * of the DM's that comes or goes, it closes with nothing sent, since its
 * words don't show the change. `onDrop` hears of that, with the one-roll
 * choice that went with it.
 */
export function useBonusAsk(row: string, means: string, onDrop?: (override: RollModeOverride | undefined) => void): BonusAsk {
  const store = useOptionStore();
  const text = useOption((s) => s.bonus[row] ?? "");
  const [override, setOverride] = useState<RollModeOverride | undefined>(undefined);
  const openedAt = useRef<number | null>(null);
  const closedAt = useRef(-Infinity);
  const handle = usePopover({
    kind: "dialog",
    onClose(reason) {
      openedAt.current = null;
      if (reason === "anchor" || reason === "pick" || reason === "state") closedAt.current = performance.now();
    },
  });
  const drop = () => {
    if (openedAt.current === null) return;
    // A press on its way to it would land on its button, which rolls at once and in the open with the bonus typed, or on what stood under it.
    const box = handle.box.current;
    if (box) quietPlace(box.getBoundingClientRect(), performance.now(), box.contains(document.activeElement));
    handle.close("state");
    onDrop?.(override);
  };
  const latest = useRef(drop);
  latest.current = drop;
  const now = `${row}|${means}`;
  const drawn = useRef(now);
  useLayoutEffect(() => {
    if (drawn.current === now) return;
    drawn.current = now;
    latest.current();
  }, [now]);
  return {
    handle,
    text,
    typed: parseBonus(text),
    setText: (next) => store.setState((s) => withBonus(s, row, next)),
    override,
    open(mode) {
      if (openedAt.current !== null) return;
      // Drawn within the tap, so the field takes the focus there: a phone shows its keyboard for nothing later.
      flushSync(() => {
        setOverride(mode);
        handle.show({ by: "key", from: "first" });
      });
      openedAt.current = performance.now();
    },
    tapped() {
      const at = performance.now();
      if (openedAt.current === null) return at - closedAt.current < PRESS_AGAIN_MS;
      if (at - openedAt.current >= PRESS_AGAIN_MS) handle.close("anchor");
      return true;
    },
    refocus() {
      const box = openedAt.current === null ? null : handle.box.current;
      if (box && !box.contains(document.activeElement)) box.querySelector("input")?.focus();
    },
    finish() {
      if (openedAt.current === null) return false;
      handle.close("pick");
      return true;
    },
    drop,
  };
}

/** Its title and one line of a field, a button and the words under them, below which it draws no title over a phone's keyboard. */
const LEAST = 160;

/** What a one-roll choice adds to the title, as the roll's line will name it. */
const MODE_TITLES: Record<RollModeOverride, string> = { adv: ", Advantage", dis: ", Disadvantage", secret: ", Secret", normal: "" };

/**
 * Asks for the bonus of one roll, on that roll's own button
 * (docs/design/design-v1-roll-options.md, As built): its name, a field and Roll, which
 * says what it rolls once the bonus reads. Closed with nothing sent it
 * keeps what was typed, for this page alone.
 */
export function BonusPopover(props: { ask: BonusAsk; name: string; blocked: string | null; still(): boolean; onRoll(bonus: number, override: RollModeOverride | undefined): void }) {
  const { ask, name } = props;
  return (
    <Popover handle={ask.handle} side="below" flip minHeight={LEAST} title={`${name}${ask.override ? MODE_TITLES[ask.override] : ""}`}>
      <BonusForm {...props} />
    </Popover>
  );
}

/** The popover's content, mounted for one opening. `still` says whether Roll does what it did as this was drawn. Exported for its render test. */
export function BonusForm(props: { ask: Pick<BonusAsk, "text" | "typed" | "setText" | "override" | "finish" | "drop">; name: string; blocked: string | null; still(): boolean; onRoll(bonus: number, override: RollModeOverride | undefined): void }) {
  const { ask, blocked } = props;
  const wordsId = useId();
  const wrong = ask.typed?.ok === false ? ask.typed.error : null;
  const waits = ask.typed === null ? TYPE_BONUS : wrong;
  const roll = () => {
    if (blocked !== null || !ask.typed?.ok) return;
    const { bonus } = ask.typed;
    if (!props.still()) return ask.drop();
    if (!ask.finish()) return;
    props.onRoll(bonus, ask.override);
  };
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === "Enter" && isComposing(e.nativeEvent)) e.preventDefault();
  };
  return (
    <form
      noValidate
      onKeyDown={onKeyDown}
      onSubmit={(e) => {
        e.preventDefault();
        roll();
      }}
    >
      <Together>
        <label style={{ display: "flex", alignItems: "center", gap: theme.space(2), fontWeight: theme.weight.strong }}>
          Bonus
          <TypeAlone
            aria-label={`Bonus for ${props.name}`}
            aria-describedby={wordsId}
            // A bonus may be below 0, and the number pad `number` asks for has no minus on a phone.
            data-number=""
            value={ask.text}
            placeholder="+0"
            enterKeyHint="done"
            autoComplete="off"
            maxLength={3}
            typedOver=""
            error={wrong !== null}
            // Its text whole, so a bonus typed over one kept takes its place.
            onFocus={(e) => e.currentTarget.select()}
            onChange={(e) => ask.setText(e.target.value)}
          />
        </label>
        <Main submit why={blocked ?? waits ?? undefined}>
          {ask.typed?.ok ? `Roll ${d20Text(ask.typed.bonus)}` : "Roll"}
        </Main>
        <Words id={wordsId} wrong={wrong !== null}>
          {blocked ?? waits}
        </Words>
      </Together>
    </form>
  );
}

/** The words under Roll, in the room the longest of them takes, so the popover is its full size as it opens and stays it. */
function Words(props: { id: string; wrong: boolean; children: ReactNode }) {
  return (
    <div style={{ display: "grid", fontSize: theme.font.small, lineHeight: theme.leading.body }}>
      {[TYPE_BONUS, BONUS_WORDS].map((words) => (
        <span key={words} aria-hidden style={{ gridArea: "1 / 1", visibility: "hidden" }}>
          {words}
        </span>
      ))}
      <span id={props.id} role={props.wrong ? "alert" : undefined} style={{ gridArea: "1 / 1", color: props.wrong ? theme.color.dangerText : theme.color.textMuted }}>
        {props.children}
      </span>
    </div>
  );
}
