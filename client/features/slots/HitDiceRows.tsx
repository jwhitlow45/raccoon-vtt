import { useEffect, useId, useRef, useState, type Dispatch, type SetStateAction } from "react";
import { uuidv7 } from "#shared/ids.ts";
import type { Actor, Character, HitDieSize } from "#shared/model.ts";
import type { ClientOp } from "#shared/protocol.ts";
import { CountPips, countWords } from "../../components/CountPips.tsx";
import { FieldRow, NUMBER_FIELD_WIDTH } from "../../components/Field.tsx";
import { TypeAlone } from "../../components/kinds/index.ts";
import { theme } from "../../lib/theme.ts";
import type { OnAnswer } from "../../state/types.ts";
import { useRoomActions } from "../../state/view.ts";
import { rollTrouble, useCardRoll } from "../encounter/CardRoll.tsx";
import { useAnyPending } from "../encounter/hooks.ts";
import { partMark } from "../modules/gate.ts";
import { useReceipts } from "../dice/useReceipt.ts";
import { SrdLoadFailed } from "../monsters/SrdLoadFailed.tsx";
import { useCharacterRollNumbers } from "../pcstats/useRollNumbers.ts";
import { reasonText } from "../resources/logic.ts";
import { AmountForm, CountRowHead, RowButton } from "../resources/ResourceRows.tsx";
import { NOT_SENT, StatusLine, useRowStatus, type RowStatus } from "../resources/rowStatus.tsx";
import { RollResultLine } from "../rolls/card.ts";
import {
  conChoice,
  conSource,
  dieGuard,
  settleOnReceipt,
  dieBackLabel,
  dieFullText,
  dieName,
  dieRows,
  hitDiceLine,
  hitDieOp,
  hitDieRollOp,
  rolledText,
  rollLabel,
  rollText,
  spendOff,
  typedLabel,
  typedOutcome,
  type DieGuard,
  type DieRow,
  type TypedDice,
  type TypedDie,
} from "./logic.ts";

/**
 * The muted count line under the rest choice (docs/design/design-v1-slots.md 3.3):
 * "Hit Point Dice: 3 of 5 d10". Nothing without classes. Hit Point Dice
 * hidden on this device is gated where it mounts (tokens/RestSection.tsx),
 * and the line carries the part's mark (docs/design/design-v1-features.md 8).
 * The room search's Hit Point Dice lands here, so the line takes focus from
 * script, as the HP vitals do, and never joins the Tab order.
 */
export function HitDiceCount(props: { character: Pick<Character, "classes" | "spent">; search?: string }) {
  const line = hitDiceLine(dieRows(props.character));
  return line ? (
    <div data-search={props.search} tabIndex={props.search ? -1 : undefined} {...partMark("hitDice")} style={{ fontSize: theme.font.small, lineHeight: theme.leading.body, color: theme.color.textMuted }}>
      {line}
    </div>
  ) : null;
}

/** The device's typed Constitution modifier for a character, kept in this browser alone (D-261127-091). */
function conKey(characterId: string): string {
  return `raccoon.hitDieCon.${characterId}`;
}
function readCon(characterId: string): string {
  try {
    return localStorage.getItem(conKey(characterId)) ?? "";
  } catch {
    return "";
  }
}
function writeCon(characterId: string, text: string): void {
  try {
    if (text.trim()) localStorage.setItem(conKey(characterId), text.trim());
    else localStorage.removeItem(conKey(characterId));
  } catch {
    // A private window or blocked site data: the field still works for this visit.
  }
}

/**
 * The Short Rest card's die rows (3.3): one per die size, largest first,
 * each with Roll, which rolls one die plus Constitution on the server and
 * heals by it at once, Type a roll…, which spends one die for a roll made
 * at the table, and Restore. Constitution is the modifier the Dice panel
 * rolls with, the stat block's or a shape's mixed in. Only with no block
 * and no shape does a field stand above the rows, which this device keeps.
 *
 * What is typed for a roll is the card's own (`typed`), so its Finish can
 * ask for a roll that is not spent yet, and a look at the Long Rest loses
 * nothing.
 */
export function HitDiceRows(props: { character: Character; actor: Pick<Actor, "hp" | "srdId"> | undefined; typed: TypedDice; onTyped: Dispatch<SetStateAction<TypedDice>> }) {
  const { character } = props;
  const rows = dieRows(character);
  const read = useCharacterRollNumbers(rows.length > 0 ? character.id : null);
  const shaped = character.actor.srdId !== undefined;
  const source = conSource({ shaped, hasBlock: character.stats !== undefined, numbersCon: read.numbers?.abilities.con.mod, loading: read.loading, failed: read.failed });
  const [conText, setConText] = useState(() => readCon(character.id));
  const [status, setStatus] = useRowStatus();
  // Two cards of one character can stand open at once, a token panel's and a page's, so the error's id is the card's own.
  const conErrorId = useId();
  // One guard for every row's Roll, typed Spend and Restore, so no die goes before the last one's answer.
  const [held, setHeld] = useState(false);
  const [guard] = useState(() => dieGuard(setHeld));
  if (rows.length === 0) return null;
  const typed = conChoice(conText);
  const con = source.kind === "numbers" ? source.con : source.kind === "field" && typed.ok ? typed.con : null;
  const sendCon = source.kind === "field" && typed.ok ? typed.con : undefined;
  const conError = source.kind === "field" && !typed.ok ? typed.error : null;
  return (
    <div data-hit-dice="" style={{ display: "grid", gap: theme.space(3) }}>
      {source.kind === "field" ? (
        <FieldRow label="Constitution modifier" hint="-5 to 10. No stat block to read it from. This device keeps it.">
          <div style={{ width: NUMBER_FIELD_WIDTH }}>
            <TypeAlone
              aria-label="Constitution modifier"
              data-number=""
              enterKeyHint="done"
              autoComplete="off"
              placeholder="+0"
              value={conText}
              error={conError !== null}
              aria-describedby={conError ? conErrorId : undefined}
              onChange={(e) => {
                setConText(e.target.value);
                writeCon(character.id, e.target.value);
              }}
            />
          </div>
        </FieldRow>
      ) : null}
      {/* Its own line under the field's row, so the field keeps its place in the row at any width (SLOTS-O-11). */}
      {conError ? (
        <p id={conErrorId} style={{ margin: 0, fontSize: theme.font.small, lineHeight: theme.leading.body, color: theme.color.dangerText }}>
          {conError}
        </p>
      ) : null}
      <ul aria-label={`${character.name}'s Hit Point Dice`} style={{ listStyle: "none", margin: 0, padding: 0, display: "grid", gap: theme.space(3) }}>
        {rows.map((row) => (
          <DieLine key={row.die} character={character} hp={props.actor?.hp} row={row} con={con} sendCon={sendCon} conError={conError} loading={source.kind === "loading"} failed={source.kind === "failed"} guard={guard} held={held} onStatus={setStatus} typing={props.typed[row.die] ?? null} onTyped={props.onTyped} />
        ))}
      </ul>
      {source.kind === "failed" ? <SrdLoadFailed what="The Constitution modifier" inline /> : null}
      <StatusLine status={status} />
    </div>
  );
}

/** A die row's own roll row in the roll options' store, so its result survives the card being drawn again. */
function dieRollRow(characterId: string, die: HitDieSize): string {
  return `hitDie|${characterId}|d${die}`;
}

function DieLine(props: {
  character: Character;
  hp: { cur: number; max: number } | undefined;
  row: DieRow;
  con: number | null;
  sendCon: number | undefined;
  conError: string | null;
  loading: boolean;
  failed: boolean;
  guard: DieGuard;
  held: boolean;
  onStatus(status: RowStatus): void;
  typing: TypedDie | null;
  onTyped: Dispatch<SetStateAction<TypedDice>>;
}) {
  const { row, character, typing } = props;
  const actions = useRoomActions();
  const card = useCardRoll(dieRollRow(character.id, row.die));
  const [sent, setSent] = useState<{ n: number; back: boolean } | null>(null);
  const busy = useAnyPending(sent === null ? [] : [sent.n]);
  // The roll this row sent frees the card's guard from its own receipt, whatever the row shows or the pane hides.
  const receipts = useReceipts();
  const rolling = useRef<{ stop(): void; done(): void } | null>(null);
  useEffect(
    () => () => {
      rolling.current?.stop();
      rolling.current?.done();
    },
    [],
  );
  /** From what the field holds by then, since a Spend's answer may come after more was typed, or after the card. */
  const setTyping = (next: (was: TypedDie | undefined) => TypedDie | undefined) => props.onTyped((all) => ({ ...all, [row.die]: next(all[row.die]) }));
  const latest = useRef(typing);
  latest.current = typing;
  const field = useRef<HTMLInputElement>(null);
  const typeButton = useRef<HTMLButtonElement>(null);
  const opening = typing !== null;
  // One that comes back with its text, after a look at the Long Rest, was not opened by a press and takes no focus.
  const open = useRef(opening);
  useEffect(() => {
    if (opening && !open.current) field.current?.focus();
    open.current = opening;
  }, [opening]);
  const off = spendOff(row, props.hp, character.name);
  // Roll waits on Constitution: busy while the shape's numbers load, off with the load-failure line if they fail.
  const rollOff = off ?? props.conError ?? (props.failed ? "The Constitution modifier did not load." : null);
  const first = card.rolls[0];
  const face = first?.faces[0];
  const result = first && face !== undefined ? rolledText(face, first.total - face) : null;
  const trouble = rollTrouble(card.receipt, card.unsent);

  const send = (op: ClientOp, back: boolean, after?: (taken: boolean) => void) =>
    props.guard.run((done) => {
      const onAnswer: OnAnswer = (answer, refusal) => {
        done();
        props.onStatus(answer === "refused" ? { text: reasonText(refusal), refused: true } : null);
        after?.(answer === "taken");
      };
      const n = actions.dispatch(op, { quiet: true, onAnswer });
      if (n === null) {
        props.onStatus(NOT_SENT);
        after?.(false);
        return false;
      }
      setSent({ n, back });
      return true;
    });
  const roll = () => {
    if (props.loading || props.con === null) return;
    props.guard.run((done) => {
      props.onStatus(null);
      const tag = uuidv7();
      const sent = card.send(hitDieRollOp(tag, character.id, row.die, props.sendCon));
      if (sent === null) props.onStatus({ text: "That roll could not be sent. Try again.", refused: true });
      if (sent !== tag) return false;
      const settled = () => {
        rolling.current = null;
        done();
      };
      rolling.current = { stop: settleOnReceipt(receipts, tag, settled), done };
      return true;
    });
  };
  const closeTyping = () => {
    setTyping(() => undefined);
    typeButton.current?.focus();
  };
  const spend = () => {
    if (!typing || props.guard.held()) return;
    const outcome = typedOutcome(typing.text);
    if (!outcome.ok) return setTyping((was) => was && { ...was, error: outcome.error });
    const press = Symbol("spend");
    // Before it goes, as an answer may come inside the dispatch.
    setTyping((was) => was && { text: was.text, error: null, sent: press });
    send(hitDieOp(character.id, row.die, { heal: outcome.heal }), false, (taken) => {
      // A roll typed since is another one, and stays with the focus.
      const closes = taken && latest.current?.sent === press;
      setTyping((was) => (was?.sent !== press ? was : taken ? undefined : { text: was.text, error: null }));
      if (closes) typeButton.current?.focus();
    });
  };
  const con = props.con ?? 0;
  return (
    <li data-hit-die={row.die} style={{ display: "grid", gap: theme.space(1) }}>
      <CountRowHead
        name={dieName(row.die)}
        spoken={countWords({ left: row.left, max: row.max })}
        end={<CountPips left={row.left} max={row.max} />}
        sub={result || trouble ? (
          <span role="status">
            {result ? <RollResultLine text={result} /> : null}
            {trouble ? <span style={{ color: theme.color.dangerText }}>{trouble}</span> : null}
          </span>
        ) : null}
      >
        <RowButton label={rollLabel(row, con)} off={rollOff} onStatus={props.onStatus} busy={props.held || card.waiting || props.loading} busyWords={props.loading ? "Loading" : "Rolling"} onClick={roll}>
          {rollText(row.die, con)}
        </RowButton>
        <RowButton ref={typeButton} label={`Type a roll for a d${row.die} Hit Point Die`} off={off} onStatus={props.onStatus} expanded={typing !== null} onClick={() => (typing ? closeTyping() : (props.onStatus(null), setTyping(() => ({ text: "", error: null }))))}>
          Type a roll…
        </RowButton>
        <RowButton label={dieBackLabel(row.die)} off={row.left >= row.max ? dieFullText(row.die) : null} onStatus={props.onStatus} busy={props.held || (busy && sent?.back === true)} onClick={() => send(hitDieOp(character.id, row.die, { back: true }), true)}>
          Restore
        </RowButton>
      </CountRowHead>
      {typing ? (
        <AmountForm
          ref={field}
          label={typedLabel(row.die)}
          placeholder="HP back"
          verb="Spend"
          text={typing.text}
          error={typing.error}
          busy={props.held || (busy && sent?.back === false)}
          onText={(text) => setTyping(() => ({ text, error: null }))}
          onSubmit={spend}
          onCancel={closeTyping}
        />
      ) : null}
    </li>
  );
}

