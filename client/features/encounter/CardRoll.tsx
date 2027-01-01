import { useLayoutEffect, useRef, useState, type ReactElement, type ReactNode, type RefObject } from "react";
import type { RoomState } from "#shared/model.ts";
import type { ClientOp } from "#shared/protocol.ts";
import { Act, ActionRow, ChooseOne, Leave, Line, Main, TypeAlone } from "../../components/kinds/index.ts";
import { usePressGuard } from "../../components/rowsInPlace.ts";
import { refitOn } from "../../components/WholeParts.tsx";
import { theme } from "../../lib/theme.ts";
import { useRoomActions, useRoomStore, useRoomView } from "../../state/view.ts";
import { forgotten, logSeq, remembered, useOptionStore } from "../dice/optionState.ts";
import { effectiveZoom } from "../device/layout.ts";
import { sendRoll, underWay, useRollSender, type TaggedOp } from "../dice/send.ts";
import { useDicePanel, type PanelRoll } from "../dice/useDicePanel.ts";
import type { ReceiptState } from "../dice/useReceipt.ts";
import { useRowResult } from "../dice/useRollOption.ts";
import { useRollModeMenu, type UseRollModeMenuOptions } from "../dice/useRollModeMenu.tsx";
import type { RollModeOverride } from "../dice/rollMode.ts";
import { useAlertAsks } from "../rolls/askCard.ts";
import { returnedRollMode } from "../rolls/card.ts";
import { settledRows, type CardButton, type CardChip, type CardUp } from "./saveCards.ts";

/*
 * What the fight alerts' cards that roll share (docs/design/design-v1-roll-options.md
 * 6.3). The card's roll is kept by its tag in the roll options' store, so
 * it shows busy, then its result in place, and survives the card being
 * drawn again. Each card has its own Adv and Dis, and its other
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
    /** A request's answer rolled on the server (`roll.dice`), tracked the same way. "under way" where the same roll went already (dice/send.ts underWay), which stays the card's. */
    send: (op: TaggedOp): string | "under way" | null => (underWay(sender, op) ? "under way" : remember(sendRoll(sender, op) === null ? null : op.tag)),
  };
}

/**
 * Lets go of the roll of each save card whose save was answered, however
 * and on whichever device (saveCards.ts settledRows). A card that an Undo
 * or a refusal brings back asks anew then: by its old roll it would show
 * that result with nothing to tap, or answer again on its own. `cards` are
 * those up now, and `tokens` is undefined while the page holds no room.
 */
export function useSettledCardRolls(cards: readonly Omit<CardUp, "look">[], tokens: RoomState["tokens"] | undefined): void {
  const store = useOptionStore();
  const look = useRoomView((s) => s.snapshots ?? 0);
  const up = useRef<readonly CardUp[]>([]);
  const now = JSON.stringify(cards.map((card): CardUp => ({ ...card, look })));
  // Before the cards' own effects, one of which acts on a roll that landed with this same look (useRollOption.ts useActOnce).
  useLayoutEffect(() => {
    if (!tokens) return;
    const next = settledRows(up.current, JSON.parse(now) as CardUp[], tokens);
    up.current = next.up;
    for (const row of next.settled) store.setState((s) => forgotten(s, row));
  }, [now, tokens, store]);
}

/** What a card says of its roll that did not land: a refusal, an answer lost on the way, or nothing sent. */
export function rollTrouble(receipt: ReceiptState | null, unsent: boolean): string | null {
  if (unsent) return "That roll could not be sent. Try again.";
  if (receipt?.state === "refused") return receipt.text || receipt.message;
  if (receipt?.state === "unknown") return "This may have happened. Check Chat.";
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
    <div style={{ display: "flex", flex: "none", alignItems: "center", gap: theme.space(2) }}>
      {/* Its own name says the word again, with whose bonus it is. */}
      <span aria-hidden="true" style={{ fontSize: theme.font.body14, color: theme.color.textMuted }}>
        Bonus
      </span>
      <div style={{ width: 64 }}>
        <TypeAlone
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
        />
      </div>
    </div>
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

const ADV_OR_DIS = [
  { value: "adv", label: "Adv", title: "Advantage" },
  { value: "dis", label: "Dis", title: "Disadvantage" },
] as const;

/**
 * The card's own Adv and Dis, one more source each for its roll, never the
 * panel's, and the bonus field where one is typed. Roll d20 opens this line
 * over itself (useTypedRoll), so the line takes no press for a moment after
 * it comes: the second tap of a double one would pick Dis.
 */
export function CardChips(props: { chip: CardChip; onChange(chip: CardChip): void; name: string; bonus?: ReactNode }) {
  const [up, setUp] = useState(false);
  useLayoutEffect(() => setUp(true), []);
  const guard = usePressGuard([up ? "up" : "coming"]);
  return (
    <div {...guard}>
      <Line>
        <ChooseOne label={`For ${props.name}'s roll`} choices={ADV_OR_DIS} value={props.chip} onChange={(chip) => props.onChange(chip)} onClear={() => props.onChange(null)} />
        {props.bonus}
      </Line>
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
          if (--left === 0) setBusy(null);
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

/** What a card is for. The first of these is its one solid button. */
const MAIN = new Set(["ask", "roll", "resist", "apply"]);
/** What only takes the card away. */
const LEAVE = new Set(["dismiss", "done"]);

/** Under this width, in px, Passed, Failed and Roll d20 stand on one line only with Roll d20 as "d20", as on a 320 px phone at 130%. */
const SHORT_UNDER = 250;

/** Whether a card's row has room for the short words alone. */
function useShortWords(): [RefObject<HTMLDivElement | null>, boolean] {
  const row = useRef<HTMLDivElement>(null);
  const [short, setShort] = useState(false);
  useLayoutEffect(() => {
    const el = row.current;
    if (!el) return;
    const fit = () => {
      const width = el.getBoundingClientRect().width / effectiveZoom(el);
      if (width > 0) setShort(width < SHORT_UNDER);
    };
    fit();
    return refitOn(el, fit);
  }, []);
  return [row, short];
}

/**
 * A card's buttons in the row that ends it. The card's one Main is what
 * asks, rolls, resists or applies, Dismiss and Done are its way out,
 * and the rest stand beside them. Roll is busy while its line is on the way
 * and off while no roll can go, with the reason. `turnWait` makes every
 * button but Dismiss and Done busy and deaf while a turn change waits for
 * its answer (combat/turnWait.ts useTurnWait), for a card whose buttons
 * send the turn's record. While the Main stands in view a player's End turn
 * is outlined (rolls/askCard.ts).
 *
 * A press may turn the buttons into others, as Failed does into Accept
 * failure, so they take none for a moment then: the second tap of a double
 * one would settle a save.
 *
 * A row that breaks costs a short phone the map under the card, so a narrow
 * one is tighter (globals.css [data-card-row]) and the narrowest shortens
 * Roll d20, whose name stays whole.
 */
export function CardButtons<A extends string>(props: {
  buttons: readonly CardButton<A>[];
  busy: A | null;
  rollBusy: boolean;
  blocked: string | null;
  turnWait?: { waits: boolean; shown: boolean };
  /** Roll opens the bonus field first, as a disclosure (useTypedRoll). */
  rollOpens?: boolean;
  /** The creature's player was asked and rolls next, so the DM's own Roll is no more than the other answers, and never lit where Ask was pressed (LP3-D7). */
  asked?: boolean;
  onTap(action: A): void;
  rollMenu?: UseRollModeMenuOptions;
}) {
  const menu = useRollModeMenu(props.rollMenu ?? { source: "no-roll-menu", name: "Roll", capability: { d20: false, visibility: "creature" }, dm: false, onTap() {}, onRoll() {} });
  const opens = props.rollOpens === true;
  const guard = usePressGuard(props.buttons.map((b) => (b.action === "roll" && opens ? "roll opens" : b.action)));
  // The kinds draw a held press their own way.
  const press = menu.kindProps;
  const [row, short] = useShortWords();
  let main: ReactElement | undefined;
  let leave: ReactElement | undefined;
  const acts: ReactElement[] = [];
  for (const b of props.buttons) {
    if (LEAVE.has(b.action)) {
      leave = <Leave onClick={() => props.onTap(b.action)}>{b.text}</Leave>;
      continue;
    }
    const roll = b.action === "roll";
    const waits = props.turnWait?.waits === true;
    const busy = roll ? props.rollBusy : props.busy === b.action;
    const shared = {
      ...(roll && props.rollMenu ? { ...press, "aria-describedby": menu.describe() } : { onClick: () => props.onTap(b.action) }),
      ...(waits ? { onClick: () => undefined } : null),
      busy: busy || (waits && props.turnWait?.shown === true),
      busyWords: roll ? "Rolling" : "Sending",
      "aria-busy": busy || waits || undefined,
      ...(roll && props.blocked !== null ? { why: props.blocked, title: props.blocked } : null),
      ...(roll && opens ? { "aria-expanded": false } : null),
    };
    const words = short && opens && roll ? { "aria-label": b.text, children: b.text.replace(/^Roll /, "") } : { children: b.text };
    if (main === undefined && MAIN.has(b.action) && !(roll && props.asked)) main = <Main {...shared} {...words} />;
    else acts.push(<Act key={b.action} {...shared} {...words} />);
  }
  useAlertAsks(row, main !== undefined);
  return (
    <div ref={row} data-card-row={short ? "short" : ""} {...guard}>
      <ActionRow main={main} leave={leave} act={acts.length > 0 ? acts : undefined} />
      {props.rollMenu ? menu.menu : null}
    </div>
  );
}
