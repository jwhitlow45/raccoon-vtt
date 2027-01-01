import { useId, useLayoutEffect, useRef, useState, type CSSProperties, type Ref } from "react";
import type { ClientOp } from "#shared/protocol.ts";
import { reachWords } from "#shared/rules/opportunity.ts";
import { CutName } from "../../components/CutName.tsx";
import { Icon } from "../../components/Icon.tsx";
import { Act, Leave } from "../../components/kinds/index.ts";
import { Loading } from "../../components/Loading.tsx";
import { sectionLabelLook } from "../../components/Panel.tsx";
import { useBoardFontEpoch } from "../../canvas/boardFont.ts";
import { measureWords } from "../../canvas/measureText.ts";
import { VISUALLY_HIDDEN } from "../../lib/a11y.ts";
import { KIND_SIZES } from "../../lib/kindLooks.ts";
import { TURN_TAIL } from "../../lib/labels.ts";
import { theme } from "../../lib/theme.ts";
import { AttackRows } from "../dice/RollOptions.tsx";
import { ModePair, NEXT_ROLL_GROUP, NextRollLabel } from "../dice/Roller.tsx";
import { useDicePanel } from "../dice/useDicePanel.ts";
import { alertCard } from "../encounter/alertCard.tsx";
import { useSend } from "../encounter/hooks.ts";
import type { ReactionTarget } from "../encounter/ready.ts";
import { Module } from "../modules/Gate.tsx";
import { CardFold } from "../rolls/parts.tsx";
import { focusFree } from "../rolls/rollFocus.ts";
import { blockLoad, type BlockReach, type ReachRowModel, type TurnCardModel } from "./alerts.ts";
import { CombatUses } from "./CombatUses.tsx";

/** The id a turn card has in the alerts column and the dock's summary. */
export function turnAlertId(model: TurnCardModel): string {
  return model.id;
}

/** "Adult Red Dragon's turn". */
export function turnTitle(model: Pick<TurnCardModel, "name">): string {
  return `${model.name}${TURN_TAIL}`;
}

/**
 * "3 uses", the count after the title in the folded row's words, "Adult
 * Red Dragon's turn: 3 uses" (4.2). A creature with attacks counts them
 * first (QOL audit Q1): "Goblin Warrior 1's turn: 2 attacks", "2 attacks,
 * 3 uses". A walk that left an enemy's reach leads, since the notice is
 * the news (docs/design/design-v1-opportunity-attacks.md 1): "left Goblin 2's
 * reach, 2 attacks", "left 3 creatures' reach".
 */
export function turnUsesText(model: Pick<TurnCardModel, "count"> & Partial<Pick<TurnCardModel, "attacks" | "left" | "checking">>): string {
  const uses = `${model.count} ${model.count === 1 ? "use" : "uses"}`;
  const attacks = model.attacks ?? 0;
  const left = model.left ?? [];
  const attackText = `${attacks} ${attacks === 1 ? "attack" : "attacks"}`;
  const counts = attacks === 0 ? uses : model.count > 0 ? `${attackText}, ${uses}` : attackText;
  // A card that shows only for its walk's check says so, not "0 uses".
  if (left.length === 0) return attacks === 0 && model.count === 0 && model.checking === true ? REACH_WORDS.checkingFolded : counts;
  const notice = reachWords(left, "left", false, 1);
  return attacks === 0 && model.count === 0 ? notice : `${notice}, ${counts}`;
}

/** The words a block's Opportunity Attacks show, here whole for their tests (section 1). */
export const REACH_WORDS = {
  heading: "Opportunity Attacks",
  used: "Reaction used",
  checking: "Checking the walk…",
  checkingFolded: "checking the walk…",
  over: "Too many creatures here to check this walk.",
  disengage: (name: string) => `Unless ${name} took the Disengage action.`,
  avoid: (name: string, trait: string) => `${name} has ${trait}, which may avoid them.`,
  unseen: (name: string) => `${name} is Invisible. Creatures that can't see ${name} get no Opportunity Attack.`,
  more: (n: number) => `and ${n} more`,
  fiveFt: (name: string) => `${name} (5 ft counted)`,
} as const;

/** The most rows a block lists, the rest counted after them (D-261128-064). */
export const REACH_ROWS = 8;

/** A row's words: the creature as this viewer reads it, a trait that grants it more Reactions, or the 5 ft a player's device counted. */
export function reachRowText(row: Pick<ReachRowModel, "name" | "fiveFt" | "trait">): string {
  if (row.trait) return row.trait;
  return row.fiveFt ? REACH_WORDS.fiveFt(row.name) : row.name;
}

/** The op a row's Reaction used sends: the tracker row's switch, or a companion's own (encounter/ReactionSection.tsx). */
export function reactionUsedOp(mark: ReactionTarget): ClientOp {
  return mark.kind === "companion" ? { t: "token.update", tokenId: mark.tokenId, patch: { companionReaction: true } } : { t: "encounter.update", entryId: mark.entryId, patch: { reactionUsed: true } };
}

/** Tight, as an OpenLine's name, and with no padding over it (rolls/parts.tsx CardFold), so a title of two lines fits the 44 px of Dismiss beside it and the two share a middle. */
const TITLE: CSSProperties = { flex: 1, minWidth: 0, overflowWrap: "anywhere", lineHeight: theme.leading.tight };

/**
 * The turn card (docs/design/design-v1-combat-controls.md 4.2): from a creature's
 * turn start to its end, the turn's menu of its uses, for whoever answers
 * for it, with a block under each other creature of the turn this viewer
 * answers for. On its own turn a creature takes no legendary action, so
 * the card counts its pips and lists no button for them (13.1). A
 * creature's attacks lead each block, its uses under them (QOL audit Q1).
 *
 * `folded` is one 44 px row, "Adult Red Dragon's turn: 3 uses" with Show,
 * which FightAlerts picks under 600 px wide, wherever the card would not
 * stack above a docked bar, and while a card asks this player for a roll.
 * Show unfolds it on this device, and Collapse folds it back where it was
 * folded. Dismiss hides it here for this turn.
 */
export function TurnCard(props: { model: TurnCardModel; folded: boolean; foldable: boolean; cardRef?: Ref<HTMLElement>; onShow(on: boolean): void; onDismiss(): void }) {
  const { model } = props;
  const title = turnTitle(model);
  const usesId = useId();
  const { folded } = props;
  const fold = useRef<HTMLButtonElement>(null);
  const holdsFocus = useRef(false);
  useLayoutEffect(() => {
    // A card that folds by itself takes the control in use with it, so the line that stands for the card takes the focus.
    // One that went before the fold sent no blur, and a field outside that has the focus since keeps it.
    if (folded && holdsFocus.current && focusFree(document.activeElement, document.body)) fold.current?.focus({ preventScroll: true });
  }, [folded]);
  return (
    // Focusable from script, not by Tab, so the dock's summary can show it (pages/fold.ts focusAlert).
    <section
      ref={props.cardRef}
      role="group"
      aria-label={title}
      tabIndex={-1}
      data-focus-home=""
      data-alert="turn"
      data-alert-id={turnAlertId(model)}
      data-turn-folded={folded ? "" : undefined}
      onFocus={() => (holdsFocus.current = true)}
      onBlur={(e) => (holdsFocus.current = e.currentTarget.contains(e.relatedTarget))}
      style={folded ? { ...alertCard, padding: `0 ${theme.space(3)}px` } : { ...alertCard, display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: theme.space(2) }}
    >
      <div style={{ display: "flex", alignItems: "center", minHeight: theme.touch, ...(folded ? null : { margin: `-${theme.space(1)}px -${theme.space(1)}px 0 0` }) }}>
        {folded || props.foldable ? (
          // One button either way, so it keeps the focus. Its name says Show or Collapse, which its words do not, and the count that the name would hide is its description.
          <CardFold buttonRef={fold} open={!folded} onToggle={() => props.onShow(folded)} name={`${folded ? "Show" : "Collapse"} ${title}`} describedBy={folded ? usesId : undefined} last={folded}>
            {folded ? (
              <FoldedWords model={model} usesId={usesId} />
            ) : (
              <span style={TITLE}>{title}</span>
            )}
          </CardFold>
        ) : (
          <span style={{ ...TITLE, fontWeight: theme.weight.bold }}>{title}</span>
        )}
        {/* At the top beside a name of two lines, not in the middle of them (LP34-BAND-1). */}
        {folded ? null : (
          <span style={{ flex: "none", alignSelf: "flex-start" }}>
            <Leave sign="close" onClick={props.onDismiss}>{`Dismiss ${title}`}</Leave>
          </span>
        )}
      </div>
      {folded ? null : <TurnBody model={model} />}
    </section>
  );
}

/** A creature's name over its block, and the heading over a group in it. */
const LABEL = sectionLabelLook();

/** What stands after a fold's name, as quiet as an OpenLine's value. It shares the name's line of text, so it keeps that line's size: smaller letters on the same baseline stand below the arrow's middle. */
const COUNT: CSSProperties = { fontWeight: theme.weight.regular, color: theme.color.textMuted };

/** The type of the folded row, an OpenLine's (rolls/parts.tsx CardFold). */
const FOLDED = { fontPx: KIND_SIZES.name, weight: theme.weight.strong };

/**
 * The folded row's words, "Skeleton Warrior 12's turn: 2 attacks", on one
 * line. Short of room the name gives way to the count, down to half the
 * line, and past that the count ends in dots: a name cut to its number still
 * says whose turn it is, and the count is what the row is there to say.
 */
function FoldedWords(props: { model: TurnCardModel; usesId: string }) {
  const { model } = props;
  const uses = turnUsesText(model);
  useBoardFontEpoch();
  const beside = Math.ceil(measureWords(" ", FOLDED.fontPx, FOLDED.weight) + measureWords(uses, FOLDED.fontPx, theme.weight.regular)) + 1;
  return (
    <span style={{ flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
      {/* In the line of text, not a flex item, so the row still reads as one sentence. */}
      <CutName label={model.label} after={[`${TURN_TAIL}:`, ":"]} {...FOLDED} inline style={{ maxWidth: `max(50%, calc(100% - ${beside}px))` }} />{" "}
      <span id={props.usesId} style={COUNT}>{uses}</span>
    </span>
  );
}

function TurnBody(props: { model: TurnCardModel }) {
  const { model } = props;
  const several = model.blocks.length > 1 || model.blocks.some((b) => !b.participant.landing);
  return (
    <>
      {/* Counted from the same rolls table the attack rows draw from, so the two come together, and a card still loading them shows neither. */}
      {model.attacks > 0 ? <NextRoll /> : null}
      {model.blocks.map(({ participant, uses, reach }) => {
        const load = blockLoad(model, uses !== null);
        return (
          <div key={participant.holder} role={several ? "group" : undefined} aria-label={several ? participant.name : undefined} style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: theme.space(1) }}>
            {several ? <div style={LABEL}>{participant.name}</div> : null}
            {reach.rows.length > 0 || reach.checking || reach.over ? <ReachBlock reach={reach} name={participant.name} announce={reach.announce} /> : null}
            {/* Its results count from the turn's start, so last turn's hit never offers its chips again. While the uses load or failed, their line speaks for both unless the rolls table failed alone. */}
            <AttackRows
              creature={participant.target}
              tokenId={"tokenId" in participant.target ? participant.target.tokenId : undefined}
              name={participant.name}
              after={model.since}
              quietWait={load.attacksQuiet}
            />
            <CombatUses target={participant.target} form="card" uses={uses} loading={load.uses.loading} failed={load.uses.failed} ownTurn name={participant.name} />
          </div>
        );
      })}
    </>
  );
}

/**
 * The Dice panel's own Adv and Dis over the card's attacks, so a roll with
 * Advantage needs neither the panel nor the menu a hold opens. A press here
 * shows there too, and the next d20 roll from either takes it. Secret stays
 * in the menu and the panel, since a monster's rolls start secret.
 */
function NextRoll() {
  const panel = useDicePanel();
  return (
    <div role="group" aria-label={NEXT_ROLL_GROUP} data-card-modes="" style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: theme.space(2) }}>
      <NextRollLabel />
      <ModePair adv={panel.adv} dis={panel.dis} onPress={panel.press} />
    </div>
  );
}

/**
 * A block's Opportunity Attacks (docs/design/design-v1-opportunity-attacks.md 1
 * and 6): a group of that name over the creature's attacks, one row per
 * creature whose reach the turn's walk left, each with Reaction used where
 * this viewer may mark it, and the muted lines that keep it honest. A
 * polite live region in it says each new row once, so a keyboard mover
 * hears it. When a row leaves after its press, focus moves to the next
 * row's button, else the one before, else the card's Collapse, else the
 * card.
 */
function ReachBlock(props: { reach: BlockReach; name: string; announce?: string }) {
  const { reach, name } = props;
  const box = useRef<HTMLDivElement>(null);
  const [pressed, setPressed] = useState<{ id: string; at: number } | null>(null);
  const shown = reach.rows.slice(0, REACH_ROWS);
  const rest = reach.rows.length - shown.length;
  const ids = shown.map((r) => r.id).join("\n");
  useLayoutEffect(() => {
    if (!pressed || shown.some((r) => r.id === pressed.id)) return;
    setPressed(null);
    const root = box.current;
    const active = typeof document === "undefined" ? null : document.activeElement;
    // Only where the press left focus: on the gone button, or on nothing.
    if (!root || (active && active !== document.body && root.contains(active) === false && active.isConnected)) return;
    const buttons = [...root.querySelectorAll<HTMLButtonElement>("button[data-reach-used]")];
    const card = root.closest<HTMLElement>('[data-alert="turn"]');
    const next = buttons[pressed.at] ?? buttons[pressed.at - 1] ?? card?.querySelector<HTMLButtonElement>('button[aria-label^="Collapse "]') ?? card;
    next?.focus();
    // The rows' ids stand for the rows, which a new view rebuilds every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ids, pressed]);
  const muted: CSSProperties = { margin: 0, fontSize: theme.font.small, lineHeight: theme.leading.body, color: theme.color.textMuted };
  return (
    <Module id="opportunity">
      <div ref={box} role="group" aria-label={REACH_WORDS.heading} style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: theme.space(1) }}>
        <div style={LABEL}>{REACH_WORDS.heading}</div>
        {shown.map((row, i) => (
          <ReachRow key={row.id} row={row} onPressed={() => setPressed({ id: row.id, at: i })} />
        ))}
        {rest > 0 ? <p style={muted}>{REACH_WORDS.more(rest)}</p> : null}
        {/* The block's check counts only once it has lasted the shared delay (alerts.ts reachByMover), so it shows at once here. */}
        <Loading text={REACH_WORDS.checking} active={reach.checking} delay={0} small />
        {reach.over ? <p style={muted}>{REACH_WORDS.over}</p> : null}
        {reach.rows.length > 0 ? <p style={muted}>{REACH_WORDS.disengage(name)}</p> : null}
        {reach.rows.length > 0 && reach.avoid ? <p style={muted}>{REACH_WORDS.avoid(name, reach.avoid)}</p> : null}
        {reach.rows.length > 0 && reach.unseen ? <p style={muted}>{REACH_WORDS.unseen(name)}</p> : null}
        <div aria-live="polite" style={VISUALLY_HIDDEN}>
          {props.announce ?? ""}
        </div>
      </div>
    </Module>
  );
}

/** One creature's row: the combat icon, its name wrapping beside its Reaction used, which goes under the name where both do not fit. */
function ReachRow(props: { row: ReachRowModel; onPressed(): void }) {
  const { row } = props;
  const send = useSend();
  const words = reachRowText(row);
  return (
    <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", columnGap: theme.space(2), minHeight: theme.touch }}>
      <span style={{ flex: "1 1 10em", minWidth: 0, display: "flex", alignItems: "center", gap: theme.space(1), fontSize: theme.font.body14, lineHeight: theme.leading.body, color: theme.color.text }}>
        <Icon name="combat" size="sm" style={{ flex: "none", color: theme.color.textMuted }} />
        <span style={{ minWidth: 0, overflowWrap: "anywhere" }}>{words}</span>
      </span>
      {row.mark ? (
        <Act
          busy={send.waiting}
          busyWords="Sending"
          data-reach-used=""
          aria-label={`${REACH_WORDS.used}: ${words}`}
          onClick={() => {
            props.onPressed();
            send.send(reactionUsedOp(row.mark!));
          }}
        >
          {REACH_WORDS.used}
        </Act>
      ) : null}
    </div>
  );
}
