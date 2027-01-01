import { Children, useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode, type Ref } from "react";
import type { CharacterId, ClassResource } from "#shared/model.ts";
import type { ActorTarget, ClientOp } from "#shared/protocol.ts";
import { CountPips, countWords, NameLine } from "../../components/CountPips.tsx";
import { Act, Leave, Line, Main, TypeAlone } from "../../components/kinds/index.ts";
import { isComposing } from "../../lib/composing.ts";
import { PRESS_AGAIN_MS } from "../../lib/pressAgain.ts";
import { nearInScrollBox } from "../../lib/reveal.ts";
import { theme } from "../../lib/theme.ts";
import type { OnAnswer } from "../../state/types.ts";
import { useRoomActions, useRoomUi, useRoomView } from "../../state/view.ts";
import { useAnyPending } from "../encounter/hooks.ts";
import { partMark } from "../modules/gate.ts";
import { useModule } from "../modules/Gate.tsx";
import { amountOutcome, backLabel, emptyText, fullText, left, reasonText, RESET_WORDS, resourceOp, useLabel } from "./logic.ts";

/**
 * Where a character's class resource rows stand
 * (docs/design/design-v1-combat-controls.md 7.2): `card` in its turn card, and
 * `list` in its tracker row's Uses group and its token bar's Uses drawer,
 * the off-turn list.
 */
export type ResourceRowsForm = "card" | "list";

/**
 * A character's class resources as rows, each with its count and Use, Use…
 * for a pool, and Restore (docs/design/design-v1-combat-controls.md 7.2).
 * The turn card shows Use alone, as its rows are the turn's menu, and the
 * off-turn list adds Restore, and Edit where the Combat section's Uses
 * passes `edit`. Nothing at all for a character with none, or for a
 * viewer whose copy holds none, since they reach only the DM and the
 * character's players. Nothing either while Class resources hides on this
 * device, wherever the rows stand (docs/design/design-v1-features.md 3).
 * A use names `target`, the creature the rows stand on, as the uses around
 * them do: a token, or the character on its page.
 */
export function ClassResourceRows(props: { characterId: CharacterId; target: ActorTarget; form: ResourceRowsForm; label: string; edit?(r: ClassResource, opener: HTMLElement): void }) {
  const resources = useRoomView((s) => s.view?.characters[props.characterId]?.resources);
  const shown = useModule("classResources");
  if (!shown || !resources || resources.length === 0) return null;
  return <ResourceList target={props.target} resources={resources} back={props.form === "list"} label={props.label} edit={props.edit} />;
}

/**
 * The rows themselves, with one status line under them that says why a tap
 * was refused, such as the last use spent first on another device, or why
 * the button that was tapped is off.
 */
function ResourceList(props: { target: ActorTarget; resources: readonly ClassResource[]; back: boolean; label: string; edit?(r: ClassResource, opener: HTMLElement): void }) {
  const [status, setStatus] = useRowStatus();
  return (
    <div data-resource-list {...partMark("classResources")} style={{ display: "grid", gap: theme.space(1) }}>
      <ul aria-label={props.label} style={{ listStyle: "none", margin: 0, padding: 0, display: "grid", gap: theme.space(3) }}>
        {props.resources.map((r) => (
          <ResourceRow key={r.id} target={props.target} resource={r} back={props.back} edit={props.edit} onStatus={setStatus} />
        ))}
      </ul>
      <StatusLine status={status} />
    </div>
  );
}

export type Amount = { verb: "Spend" | "Restore"; text: string; error: string | null };

/**
 * What a pool's open amount field becomes as its counts change under it:
 * the same field while there is something to spend or restore, else
 * closed, with the row's own words for why, once another device spent the
 * last or restored the rest. It never asks for 1 to 0.
 *
 * `sending` is this row's own use waiting for its answer. The page shows a
 * use before the server answers, so spending the whole pool here empties it
 * at once: the field closes with no words then, as nothing went wrong, and
 * a refusal still says why when it comes.
 */
export function amountFor(opened: Amount | null, r: Pick<ClassResource, "name" | "max" | "used" | "pool">, sending: boolean): { amount: Amount | null; gone: string | null } {
  if (!opened) return { amount: null, gone: null };
  const most = opened.verb === "Spend" ? left(r) : r.used;
  if (most > 0) return { amount: opened, gone: null };
  return { amount: null, gone: sending ? null : opened.verb === "Spend" ? emptyText(r) : fullText(r) };
}

/**
 * One resource: its name and count over the rest that brings it back, and
 * its buttons on a line of their own under its words, as the uses rows
 * around them in a turn card, a row's Uses group and a bar's Uses drawer
 * stand (combat/CombatUses.tsx). Beside the words where they fit, a row
 * with short words, such as Lay on Hands' "Back on a Long Rest", would
 * stand a line shorter than one whose words push its Use under them, such
 * as Channel Divinity's. A pool's Use…
 * and Restore… open an amount field under the row, 16 px and numeric,
 * with Cancel and Spend or Restore. A button waits for the server's
 * answer, busy and deaf to a second tap, since the rules of a use are the
 * server's.
 */
function ResourceRow(props: { target: ActorTarget; resource: ClassResource; back: boolean; edit?(r: ClassResource, opener: HTMLElement): void; onStatus(status: RowStatus): void }) {
  const r = props.resource;
  const actions = useRoomActions();
  const [sent, setSent] = useState<{ n: number; back: boolean } | null>(null);
  const busy = useAnyPending(sent === null ? [] : [sent.n]);
  const [opened, setAmount] = useState<Amount | null>(null);
  const { amount, gone } = amountFor(opened, r, busy);
  const shut = opened !== null && amount === null;
  const amountField = useRef<HTMLInputElement>(null);
  const fieldFocused = useRef(false);
  const useButton = useRef<HTMLButtonElement>(null);
  const id = useId();
  const remaining = left(r);
  const pool = r.pool === true;
  const verb = amount?.verb;

  // The field takes focus as it opens, and again when Use… and Restore… swap it.
  useEffect(() => {
    if (verb) amountField.current?.focus();
  }, [verb]);

  // The field closed under the player, its pool emptied or filled: the list's status line says why when another device did it, and focus the field held goes to Use….
  useEffect(() => {
    if (!shut) return;
    setAmount(null);
    if (gone !== null) props.onStatus({ text: gone, refused: false });
    if (fieldFocused.current) useButton.current?.focus();
    fieldFocused.current = false;
  }, [shut]);

  const closeAmount = () => {
    setAmount(null);
    useButton.current?.focus();
  };
  const send = (op: ClientOp, back: boolean) => {
    if (busy) return;
    const onAnswer: OnAnswer = (answer, refusal) => {
      props.onStatus(answer === "refused" ? { text: reasonText(refusal), refused: true } : null);
      if (answer === "taken" && amount) closeAmount();
    };
    const n = actions.dispatch(op, { quiet: true, onAnswer });
    if (n === null) props.onStatus(NOT_SENT);
    else setSent({ n, back });
  };
  const use = (back: boolean, value?: number) =>
    send(resourceOp(props.target, r.id, { back, ...(value !== undefined ? { amount: value } : {}) }), back);
  const submitAmount = () => {
    if (!amount) return;
    const outcome = amountOutcome(amount.text, amount.verb === "Spend" ? remaining : r.used, amount.verb);
    if (!outcome.ok) setAmount({ ...amount, error: outcome.error });
    else use(amount.verb === "Restore", outcome.amount);
  };
  // A field opened anew takes away the last reason, such as a pool another device emptied, which no longer holds.
  const toggle = (next: Amount["verb"]) => {
    props.onStatus(null);
    setAmount(verb === next ? null : { verb: next, text: "", error: null });
  };

  return (
    <li style={{ display: "grid", gap: theme.space(1) }}>
      {/*
       * The count stands at the name line's right end, as pips do for monster rows (docs/design/design-v1-monster-uses.md 3.7).
       * A pool keeps its words at every size: it is spent by an amount, not a pip at a time, and a small one would flip to words as it grows (D-261026-2).
       */}
      <CountRowHead
        name={r.name}
        spoken={countWords({ left: remaining, max: r.max })}
        end={<CountPips left={remaining} max={r.max} words={pool} />}
        sub={RESET_WORDS[r.reset]}
        edit={
          props.edit ? (
            <Act alone="bare" icon="edit" onClick={(e) => props.edit?.(r, e.currentTarget)}>
              {`Edit ${r.name}`}
            </Act>
          ) : null
        }
      >
        <RowButton
          ref={useButton}
          label={useLabel(r)}
          off={remaining === 0 ? emptyText(r) : null}
          onStatus={props.onStatus}
          busy={busy && amount === null && sent?.back === false}
          expanded={pool ? verb === "Spend" : undefined}
          onClick={() => (pool ? toggle("Spend") : use(false))}
        >
          {pool ? "Use…" : "Use"}
        </RowButton>
        {props.back ? (
          <RowButton
            label={backLabel(r)}
            off={r.used === 0 ? fullText(r) : null}
            onStatus={props.onStatus}
            busy={busy && amount === null && sent?.back === true}
            expanded={pool ? verb === "Restore" : undefined}
            onClick={() => (pool ? toggle("Restore") : use(true))}
          >
            {pool ? "Restore…" : "Restore"}
          </RowButton>
        ) : null}
      </CountRowHead>
      {amount ? (
        <AmountForm
          ref={amountField}
          label={amount.verb === "Spend" ? `${r.name} to spend, up to ${remaining}` : `${r.name} to restore, up to ${r.used}`}
          placeholder={amount.verb === "Spend" ? `1 to ${remaining}` : `1 to ${r.used}`}
          verb={amount.verb}
          text={amount.text}
          error={amount.error}
          busy={busy}
          onText={(text) => setAmount({ ...amount, text, error: null })}
          onFocused={(on) => (fieldFocused.current = on)}
          onSubmit={submitAmount}
          onCancel={closeAmount}
        />
      ) : null}
    </li>
  );
}

/** What a list says of its last tap, in one line under its rows: why it was refused, or why the button it was on is off. */
export type RowStatus = { text: string; refused: boolean } | null;

/**
 * That line, for a list whose ops are `quiet`, which leaves a refusal to
 * it. One that comes once the list is gone, with its card shut or its panel
 * closed right after the press, is said over the page instead. A spend that
 * was refused would look like one that was taken.
 */
export function useRowStatus(): [status: RowStatus, say: (status: RowStatus) => void] {
  const ui = useRoomUi();
  const [status, setStatus] = useState<RowStatus>(null);
  const here = useRef(false);
  useLayoutEffect(() => {
    here.current = true;
    return () => {
      here.current = false;
    };
  }, []);
  const say = useCallback(
    (next: RowStatus) => {
      if (here.current) setStatus(next);
      else if (next?.refused) ui.notify(next.text, "error");
    },
    [ui],
  );
  return [status, say];
}

/** For what never reached the server. */
export const NOT_SENT: RowStatus = { text: "That could not be sent.", refused: true };

/** The line itself, red where something went wrong. */
export function StatusLine(props: { status: RowStatus }) {
  if (!props.status) return null;
  return (
    <p role="status" style={{ margin: 0, fontSize: theme.font.small, lineHeight: theme.leading.body, color: props.status.refused ? theme.color.dangerText : theme.color.textMuted }}>
      {props.status.text}
    </p>
  );
}

/**
 * A count row's head, the class resource row's shape that spell slot rows
 * reuse whole (docs/design/design-v1-slots.md 3.2, D-261127-273): its name
 * and count at the line's right end, the muted line under them, then its
 * buttons (`children`) on a line of their own, with `edit`, a pencil, at
 * that line's right end.
 */
export function CountRowHead(props: { name: ReactNode; spoken: string; end: ReactNode; sub: ReactNode; edit?: ReactNode; children: ReactNode }) {
  return (
    <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", columnGap: theme.space(2), rowGap: theme.space(1), minHeight: theme.touch }}>
      <div style={{ flex: "1 1 auto", minWidth: 0 }}>
        <NameLine name={props.name} spoken={props.spoken} end={props.end} />
        <div style={{ fontSize: theme.font.small, lineHeight: theme.leading.body, color: theme.color.textMuted }}>{props.sub}</div>
      </div>
      <RowButtons edit={props.edit}>{props.children}</RowButtons>
    </div>
  );
}

/**
 * A row's buttons, on a line of their own under its words. Beside the words
 * where they fit, a row's height would follow how many buttons it holds, so
 * a full Legendary Resistance's lone Use would stand a line shorter than its
 * Restore, and than the rows around it. The pencil stands 4 px from them, so
 * a pool's Use… and Restore… share its line on the narrowest phone at 130%.
 *
 * Of three or more, the last two are one part, so a narrow row takes both to
 * its last line and never leaves Restore alone on it.
 */
export function RowButtons(props: { edit?: ReactNode; children: ReactNode }) {
  const buttons = Children.toArray(props.children);
  return (
    <div style={{ flex: "1 1 100%", minWidth: 0, display: "grid", gridTemplateColumns: props.edit ? "minmax(0, 1fr) auto" : "minmax(0, 1fr)", alignItems: "center", gap: theme.space(1) }}>
      <Line>
        {buttons.length > 2 ? (
          <>
            {buttons.slice(0, -2)}
            <Line>{buttons.slice(-2)}</Line>
          </>
        ) : (
          buttons
        )}
      </Line>
      {props.edit}
    </div>
  );
}

/**
 * A row's button, such as Use or Restore. `off` says why it can't act now.
 * It keeps its focus then, tells a screen reader why by itself
 * (docs/design/design-v1-combat-controls.md 9), and a tap puts the reason in
 * the list's status line, where everyone else reads it.
 *
 * `waits` is for a button that something else holds back for a moment, such
 * as a turn change on its way: it is busy to a screen reader at once and
 * deaf to a tap, and shows no spinner until `busy`.
 *
 * The server often answers within a double tap, and its second half would
 * then spend another use. So a press less than half a second after this
 * button's last one that counted does nothing, one by keys too, since the
 * button keeps the focus. A key held down counts once.
 */
export function RowButton(props: { ref?: Ref<HTMLButtonElement>; label?: string; off?: string | null; onStatus(status: RowStatus): void; busy?: boolean; busyWords?: string; waits?: boolean; expanded?: boolean; controls?: string; onClick(): void; children: string }) {
  const { off = null, busy = false, waits = false } = props;
  const counted = useRef(-Infinity);
  return (
    <Act
      ref={props.ref}
      aria-label={props.label}
      aria-expanded={props.expanded}
      aria-controls={props.controls}
      aria-busy={busy || waits || undefined}
      busy={busy}
      busyWords={props.busyWords ?? "Saving"}
      busyIn="words"
      why={off ?? undefined}
      onKeyDown={(e) => {
        if (e.repeat && e.key === "Enter") e.preventDefault();
      }}
      // Before the button hears of it, or the second half would say that none is left once the first has spent the last.
      onClickCapture={(e) => {
        if (e.timeStamp - counted.current >= PRESS_AGAIN_MS) return;
        e.preventDefault();
        e.stopPropagation();
      }}
      onWhy={() => {
        if (off !== null && !waits) props.onStatus({ text: off, refused: false });
      }}
      onClick={(e) => {
        if (waits) return;
        counted.current = e.timeStamp;
        props.onClick();
      }}
    >
      {props.children}
    </Act>
  );
}

/**
 * What a row's button opens under it for an amount: the field, then Cancel
 * and the button that sends it. The two are one part, so a narrow row wraps
 * both under the field together, never one alone. The one that sends has the
 * box of an Act: the solid button near it is a tracker's Next or a Short
 * Rest's Finish.
 */
export function AmountForm(props: { ref: Ref<HTMLInputElement>; label: string; placeholder: string; verb: string; text: string; error: string | null; busy: boolean; onText(text: string): void; onFocused?(on: boolean): void; onSubmit(): void; onCancel(): void }) {
  const errorId = useId();
  const form = useRef<HTMLFormElement>(null);
  // At the foot of a phone's sheet the words would come up under the tool bar.
  useLayoutEffect(() => {
    if (props.error !== null && form.current) nearInScrollBox(form.current);
  }, [props.error]);
  return (
    <form
      ref={form}
      onSubmit={(e) => {
        e.preventDefault();
        props.onSubmit();
      }}
      onFocus={() => props.onFocused?.(true)}
      onBlur={() => props.onFocused?.(false)}
      style={{ display: "grid", gap: theme.space(1) }}
    >
      <Line>
        <div style={{ flex: "1 1 96px", minWidth: 0 }}>
          <TypeAlone
            ref={props.ref}
            aria-label={props.label}
            aria-describedby={props.error ? errorId : undefined}
            error={props.error !== null}
            inputMode="numeric"
            enterKeyHint="done"
            autoComplete="off"
            placeholder={props.placeholder}
            value={props.text}
            typedOver=""
            onChange={(e) => props.onText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key !== "Escape" || isComposing(e.nativeEvent)) return;
              // Only the field closes, never the sheet or panel around it. Used, so a sheet over the whole screen does not close with it.
              e.preventDefault();
              e.stopPropagation();
              props.onCancel();
            }}
          />
        </div>
        <div style={{ flex: "1 0 auto", display: "flex", justifyContent: "flex-end", gap: theme.space(1) }}>
          <Leave onClick={props.onCancel}>Cancel</Leave>
          <Main solid={false} submit busy={props.busy} busyWords="Saving" busyIn="words">
            {props.verb}
          </Main>
        </div>
      </Line>
      {props.error ? (
        <p id={errorId} style={{ margin: 0, fontSize: theme.font.small, lineHeight: theme.leading.body, color: theme.color.dangerText }}>
          {props.error}
        </p>
      ) : null}
    </form>
  );
}
