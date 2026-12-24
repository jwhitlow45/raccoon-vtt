import { Fragment, useState, type ReactNode } from "react";
import type { ClientOp } from "#shared/protocol.ts";
import { Button, type ButtonVariant } from "../../components/Button.tsx";
import { Chip } from "../../components/Chip.tsx";
import { Input } from "../../components/Field.tsx";
import { theme } from "../../lib/theme.ts";
import { ADV_NAME, DIS_NAME } from "../dice/modeNames.ts";
import { useRoomActions, useRoomStore } from "../../state/view.ts";
import { logSeq, remembered, useOptionStore } from "../dice/optionState.ts";
import { sendRoll, useRollSender, type TaggedOp } from "../dice/send.ts";
import { useDicePanel, type PanelRoll } from "../dice/useDicePanel.ts";
import type { ReceiptState } from "../dice/useReceipt.ts";
import { useRowResult } from "../dice/useRollOption.ts";
import { useRollModeMenu, type UseRollModeMenuOptions } from "../dice/useRollModeMenu.tsx";
import type { RollModeOverride } from "../dice/rollMode.ts";
import { returnedRollMode } from "../rolls/card.ts";
import { pressChip, type CardButton, type CardChip } from "./saveCards.ts";

/*
 * What the fight alerts' cards that roll share (docs/design/design-v1-roll-options.md
 * 6.3). The card's roll is kept by its tag in the roll options' store, so
 * it shows busy, then its result in place, and survives the card being
 * drawn again. Each card has its own Adv and Dis chips, and its other
 * buttons are busy until their op is answered.
 */

/**
 * A card's roll on the server under `to`, the DM's to the DM and a player's
 * in the open, with its own sources only: the Dice panel's choices are
 * neither applied nor taken (6.3), so it works with the panel closed. `row`
 * names it in the options' store, which holds its newest tag for the page.
 * `after`, a room seq, keeps a card of one moment to the rolls sent since.
 */
export function useCardRoll(row: string, after?: number) {
  const panel = useDicePanel();
  const sender = useRollSender();
  const store = useOptionStore();
  const room = useRoomStore();
  const result = useRowResult(row, after);
  const [unsent, setUnsent] = useState(false);
  const remember = (tag: string | null) => {
    setUnsent(tag === null);
    if (tag) store.setState((s) => remembered(s, row, tag, logSeq(room.getState().view?.log)));
    return tag;
  };
  return {
    ...result,
    mode: result.receipt?.state === "committed" ? returnedRollMode(result.receipt.lines) : "",
    /** The last tap sent nothing, such as a roll the splitter refused. */
    unsent,
    roll: (rolls: PanelRoll[], opts: { to: "all" | "dm"; dc?: number; override?: RollModeOverride }) => remember(panel.roll(rolls, opts)),
    /** A request's answer rolled on the server (`roll.dice`), tracked the same way. */
    send: (op: TaggedOp) => remember(sendRoll(sender, op) === null ? null : op.tag),
  };
}

/** What a card says of its roll that did not land: a refusal, an answer lost on the way, or nothing sent. */
export function rollTrouble(receipt: ReceiptState | null, unsent: boolean): string | null {
  if (unsent) return "That roll could not be sent. Try again.";
  if (receipt?.state === "refused") return receipt.text || receipt.message;
  if (receipt?.state === "unknown") return "This may have happened. Check the log.";
  return null;
}

/**
 * The bonus a card's Roll takes for a creature with no stat block
 * (client/features/rolls/card.ts knownOrTyped), beside Adv and Dis as on a
 * request's card. It shows once the DM taps Roll d20 (useTypedRoll), and
 * takes focus then, so a card that may never be rolled keeps its height.
 */
export function CardBonus(props: { name: string; value: string; error: boolean; onChange(text: string): void }) {
  return (
    <Input
      // Mounted by the DM's tap on Roll d20, so the focus follows that tap.
      autoFocus
      aria-label={`Bonus for ${props.name}`}
      data-number=""
      value={props.value}
      typedOver=""
      placeholder="+0"
      enterKeyHint="done"
      autoComplete="off"
      maxLength={3}
      error={props.error}
      onChange={(e) => props.onChange(e.target.value)}
      style={{ width: 64, flex: "none", textAlign: "center" }}
    />
  );
}

/**
 * A card's Roll for a creature with no stat block (the project owner's
 * no-numbers rule): Roll d20 first opens the bonus field beside Adv and Dis,
 * and only then rolls, by the bonus typed. Until that tap the card holds
 * the rows it has for a creature whose bonus is known, so three checks and
 * a request still fit above a sheet on a short phone.
 */
export function useTypedRoll(typing: boolean, waits: string | null, blocked: string | null): { closed: boolean; open(): void; blocked: string | null } {
  const [open, setOpen] = useState(false);
  const closed = typing && !open;
  return { closed, open: () => setOpen(true), blocked: closed ? blocked : (blocked ?? waits) };
}

/** The card's own Adv and Dis, one more source each for its roll, never the panel's, and the bonus field where one is typed. */
export function CardChips(props: { chip: CardChip; onChange(chip: CardChip): void; name: string; bonus?: ReactNode }) {
  return (
    <div role="group" aria-label={`For ${props.name}'s roll`} style={{ display: "flex", gap: theme.space(1), flexWrap: "wrap" }}>
      <Chip pressed={props.chip === "adv"} aria-label={ADV_NAME} onClick={() => props.onChange(pressChip(props.chip, "adv"))}>
        Adv
      </Chip>
      <Chip pressed={props.chip === "dis"} aria-label={DIS_NAME} onClick={() => props.onChange(pressChip(props.chip, "dis"))}>
        Dis
      </Chip>
      {props.bonus}
    </div>
  );
}

/**
 * A card's ops other than its roll, each button busy until its op is
 * answered. The store applies an op at once, so most cards change or go
 * as the tap lands, and a refusal comes back as the store's toast.
 */
export function useCardSend<A extends string>() {
  const actions = useRoomActions();
  const [busy, setBusy] = useState<A | null>(null);
  const send = (action: A, ops: readonly ClientOp[]): boolean => {
    if (busy !== null || ops.length === 0) return false;
    // Several ops of one tap, such as two concentrating effects ended, are one undo.
    const group = ops.length > 1 ? actions.newId() : undefined;
    let left = ops.length;
    setBusy(action);
    for (const op of ops) {
      const n = actions.dispatch(op, {
        ...(group ? { group } : {}),
        onAnswer: () => {
          left--;
          if (left === 0) setBusy(null);
        },
      });
      if (n === null) {
        setBusy(null);
        return false;
      }
    }
    return true;
  };
  return { busy, send };
}

const PRIMARY = new Set(["ask", "roll", "resist", "apply"]);
const DANGER = new Set(["fail", "accept"]);

/**
 * A card's buttons in one wrapping row, 44 px each. The first is the
 * card's one primary when it asks, rolls, resists or applies, and the fails are
 * red. Roll is busy while its line is on the way and disabled while no
 * roll can go, with the reason as its title. `turnWait` makes every
 * button but Dismiss and Done busy and deaf while a turn change waits for
 * its answer (combat/turnWait.ts useTurnWait), for a card whose buttons
 * send the turn's record.
 */
export function CardButtons<A extends string>(props: {
  buttons: readonly CardButton<A>[];
  busy: A | null;
  rollBusy: boolean;
  blocked: string | null;
  turnWait?: { waits: boolean; shown: boolean };
  /** Roll opens the bonus field first, as a disclosure (useTypedRoll). */
  rollOpens?: boolean;
  onTap(action: A): void;
  rollMenu?: UseRollModeMenuOptions;
}) {
  const menu = useRollModeMenu(props.rollMenu ?? { source: "no-roll-menu", name: "Roll", capability: { d20: false, visibility: "creature" }, dm: false, onTap() {}, onRoll() {} });
  return (
    // The row is a size container, so a narrow one can shorten Roll d20's words and every button's side padding with them (globals.css, rvtt-roll-word).
    <div className={props.rollOpens ? "rvtt-roll-row" : undefined} style={{ display: "flex", flexWrap: "wrap", gap: theme.space(2), containerType: "inline-size" }}>
      {props.buttons.map((b, i): ReactNode => {
        const roll = b.action === "roll";
        const variant: ButtonVariant = i === 0 && PRIMARY.has(b.action) ? "primary" : DANGER.has(b.action) ? "danger" : "secondary";
        const opens = roll && props.rollOpens === true;
        const waits = props.turnWait?.waits === true && b.action !== "dismiss" && b.action !== "done";
        const busy = roll ? props.rollBusy : props.busy === b.action;
        return (
          <Fragment key={b.action}>
            <Button
              {...(roll && props.rollMenu ? menu.buttonProps : {})}
              size="sm"
              variant={variant}
              busy={busy || (waits && props.turnWait?.shown === true)}
              aria-busy={busy || waits || undefined}
              expanded={opens ? false : undefined}
              disabled={roll && props.blocked !== null}
              title={roll && props.blocked !== null ? props.blocked : undefined}
              aria-label={opens ? b.text : undefined}
              onClick={waits ? () => undefined : roll && props.rollMenu ? menu.buttonProps.onClick : () => props.onTap(b.action)}
              aria-describedby={roll && props.rollMenu ? menu.describe() : undefined}
              style={{ flex: "1 1 auto", ...(roll && props.rollMenu ? menu.pressStyle : {}) }}
            >
              {opens && b.text.startsWith("Roll ") ? (
                // One run of text, so the button's flex box never splits the words into two items.
                <span>
                  <span className="rvtt-roll-word">Roll </span>
                  {b.text.slice("Roll ".length)}
                </span>
              ) : (
                b.text
              )}
            </Button>
            {roll && props.rollMenu ? menu.menu : null}
          </Fragment>
        );
      })}
    </div>
  );
}
