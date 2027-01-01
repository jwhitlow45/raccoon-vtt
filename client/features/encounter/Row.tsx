import { isComposing } from "../../lib/composing.ts";
import { pointerWords } from "../../lib/pointerWords.ts";
import { useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent, type ReactNode, type Ref } from "react";
import { startsSecret } from "#shared/dice/secret.ts";
import type { Effect, InitEntry, Token } from "#shared/model.ts";
import { playersTypeTotals } from "#shared/permissions.ts";
import { playerPlays, type ProjectedActor } from "#shared/project.ts";
import { hpLess, shownLife } from "#shared/rules/hp.ts";
import { rowCharacter } from "#shared/rules/initiative.ts";
import type { ActorTarget } from "#shared/protocol.ts";
import { signed } from "#shared/statBlock.ts";
import { AcBadge } from "../../components/AcBadge.tsx";
import { CutName } from "../../components/CutName.tsx";
import { FoldAroundContext, useKeepsForms } from "../../components/foldMark.ts";
import { useHeldForm } from "../../components/heldForms.ts";
import { Icon } from "../../components/Icon.tsx";
import { Act, ActionRow, ChooseOne, FillIn, Go, Line, Open, Remove, Together, TurnOn } from "../../components/kinds/index.ts";
import { LOOKS } from "../../components/kinds/look.ts";
import { SIGNS, signHang } from "../../components/kinds/signs.ts";
import { useDelayed } from "../../components/Loading.tsx";
import { ownMovesRef } from "../../lib/ownMoves.ts";
import { otherFloorName } from "../floors/words.ts";
import { GAPS, KIND_SIZES } from "../../lib/kindLooks.ts";
import { theme } from "../../lib/theme.ts";
import { useTypedText } from "../../state/reloadHold.ts";
import { useRoomScope } from "../../state/scope.ts";
import { useRoomActions, useRoomStore, useRoomUi, useRoomView } from "../../state/view.ts";
import { creatureRolls, srdNeeds } from "../dice/creature.ts";
import { creatureKey } from "../dice/options.ts";
import { useOptionStore } from "../dice/optionState.ts";
import { useRollModeMenu } from "../dice/useRollModeMenu.tsx";
import { useDicePanel, useRollPresses } from "../dice/useDicePanel.ts";
import type { RollModeOverride } from "../dice/rollMode.ts";
import { presetFor } from "../dice/presets.ts";
import { useDiceView } from "../dice/useDiceView.ts";
import { useInitiativeChanged, useRollBlocked, useRollOption, useRowResult, useWatchInitiative } from "../dice/useRollOption.ts";
import { ownResultText } from "../dice/useRollToasts.ts";
import { marksTime, moveAfterRider, rowLink } from "../attach/tags.ts";
import { REVIVE_NOTE, ReviveButton, offersRevive } from "../tokens/Revive.tsx";
import { ownsToken } from "../tokens/access.ts";
import { entryStops, FIGHT_OVER } from "../tokens/formStops.ts";
import { SrdLoadFailed } from "../monsters/SrdLoadFailed.tsx";
import { opensStatBlock, statBlockShown, tokenStatBlock } from "../monsters/statBlockLink.ts";
import { displayName } from "../../lib/scene.ts";
import { openStatBlock } from "../tokens/statBlockOpen.ts";
import { usePanelHere } from "../panels.ts";
import { RowRollTools } from "./AutoInitiative.tsx";
import { useSend, useSendAll } from "./hooks.ts";
import { entryActor, entryLabel, entryName, hpView, nestedCompanions, parseInitiative, rollReminder, rowAc, SECRET_ROW, secretUntilItsTurn, valueText, type HpView } from "./logic.ts";
import { Chips, DescribedHp, DescribedItems, linePart, OPTION_WORDS, OptionLine, Portrait, RollBadge, Spinner, StateWord, wordsPart } from "./parts.tsx";
import { readiedEffect, rowTarget, type ReactionTarget } from "./ready.ts";
import { ReadyControls } from "./ReadyControls.tsx";
import { ReactionSwitch } from "./ReactionSection.tsx";
import { CreatureUses, useUsesPresence } from "../combat/CombatUses.tsx";
import { markChips } from "../combat/logic.ts";
import { offersLair, useLairCounts } from "../combat/state.ts";
import { useLabels } from "../../state/labels.ts";
import type { Label } from "../../lib/labels.ts";
import { useBoardFontEpoch } from "../../canvas/boardFont.ts";
import { VISUALLY_HIDDEN } from "../../lib/a11y.ts";
import { endPx, HANDLE_OUT, HANDLE_PX, nameFits, nameRoom, ROW_BOX, ROW_GAP, rowBuild, rowName, VALUE_BOX_PX, type RowBuild, type RowParts } from "./rowBuild.ts";

export type RowDrag = {
  /** Pointer handlers for the drag handle. Absent when the row has no tie to reorder. */
  handle?: {
    onPointerDown(e: ReactPointerEvent<HTMLElement>): void;
    onPointerMove(e: ReactPointerEvent<HTMLElement>): void;
    onPointerUp(e: ReactPointerEvent<HTMLElement>): void;
    onPointerCancel(e: ReactPointerEvent<HTMLElement>): void;
  };
  /** Pixels the row is shifted while a drag is in progress. */
  offset: number;
  dragging: boolean;
  canMoveUp: boolean;
  canMoveDown: boolean;
  moveBy(step: -1 | 1): void;
};

/**
 * One initiative row: picture, name, AC and HP as the viewer may see them,
 * condition chips, roll reminders and the typed value. Its options open
 * under it, at full touch size, instead of crowding it: the creature's
 * things first (uses, reaction, ready, stat block), then the DM's setup of the row (hidden, lair, reminders, tie
 * order), then removal.
 */
export function EntryRow(props: {
  entry: InitEntry;
  active: boolean;
  role: "dm" | "player";
  /** A player's own creature. */
  mine: boolean;
  expanded: boolean;
  /** "Multi-select" is on: a tap picks the creature for the shared HP entry instead of showing it. */
  picking: boolean;
  /** Picked for the shared HP entry. */
  selected: boolean;
  onExpand(): void;
  onShow(): void;
  /** The Roll beside the value went, with the total it landed here: another row's buttons may stand in its place. */
  onRollGone?(): void;
  /** A tap on a companion listed under the row, which does what a row tap does for its token. */
  onShowToken(tokenId: string): void;
  drag: RowDrag | null;
  /** The order's width, which says how the row is built (rowBuild.ts). 0 until it is measured. */
  linePx?: number;
  rowRef: Ref<HTMLLIElement>;
}) {
  const labels = useLabels();
  const { entry, active, role, mine, linePx = 0 } = props;
  const dm = role === "dm";
  // With typed totals off a player rolls their initiative and never types it (shared/permissions.ts playersTypeTotals).
  const typeTotals = useRoomView((s) => playersTypeTotals(s.view?.meta.settings ?? {}));
  const name = useRoomView((s) => (s.view ? entryName(s.view, entry, labels) : ""));
  const token = useRoomView((s) => (entry.tokenId !== undefined ? s.view?.tokens[entry.tokenId] : undefined));
  const characterId = entry.characterId ?? (token && "ref" in token.actor ? token.actor.ref : undefined);
  const character = useRoomView((s) => (characterId !== undefined ? s.view?.characters[characterId] : undefined));
  const actor = entryActor(
    { tokens: token ? { [token.id]: token } : {}, characters: character ? { [character.id]: character } : {} },
    entry.tokenId !== undefined ? { tokenId: entry.tokenId } : entry.characterId !== undefined ? { characterId: entry.characterId } : {},
  );
  // A creature with no HP to show has no readout (docs/design/design-v1-combat-flow.md 3.6.6).
  const hp = hpLess(actor, token) ? NO_HP : hpView(actor);
  // The AC shield, first on the second line, which is the row button's description (docs/design/design-v1-combat-flow.md 3.3).
  const ac = rowAc(actor, token);
  // The companions listed under the row, and whose they are (docs/design/design-v1-combat-flow.md 3.6.7).
  const tokens = useRoomView((s) => s.view?.tokens);
  const companions = useMemo(() => (tokens ? nestedCompanions({ tokens }, entry, labels) : NO_COMPANIONS), [tokens, entry]);
  const rowOwner = useRoomView((s) => {
    const id = s.view ? rowCharacter(s.view, entry) : undefined;
    return id !== undefined ? s.view?.characters[id]?.name : undefined;
  });
  // An own-turn companion's row names whose it is, in the words of the token panel's name block, for every viewer whose copy says so.
  const companionOf = useRoomView((s) => (token?.companion ? s.view?.characters[token.companion.of]?.name : undefined));
  // A creature on another floor of the scene shown carries that floor's name after its other words, and a tap shows that floor (docs/design/design-v1-floors.md 7.6).
  const floorName = useRoomView((s) => (token && s.view ? otherFloorName(s.view, token.sceneId, s.sceneId) : null));
  // A rider's mount and a controlled mount's rider, from the links in this copy (docs/design/design-v1-attach.md 4.5 and 7.1).
  const link = useMemo(() => rowLink(tokens ?? {}, token, labels), [tokens, token, labels]);
  // A controlled mount's row whose turn was its rider's this round only lets time pass for it, and reads muted.
  const muted = useRoomView((s) => marksTime(s.view?.encounter, entry));
  const encounter = useRoomView((s) => s.view?.encounter);
  const moveAfter = useMemo(() => (dm && props.expanded && encounter ? moveAfterRider({ tokens: tokens ?? {}, encounter }, entry, labels) : null), [dm, props.expanded, encounter, tokens, entry, labels]);
  const effects = actor?.effects ?? [];
  // Whoever rolls this creature's initiative sees the reminder: the DM for every row, a player for their own.
  const reminder = dm || mine ? rollReminder(entry, effects) : undefined;
  const legendary = dm ? actor?.legendary : undefined;
  const readied = readiedEffect(effects);
  const secret = useRoomView((s) => dm && s.view !== null && secretUntilItsTurn(s.view, entry));
  // A Ready action's trigger reaches other players only on a creature a player plays (shared/project.ts).
  const playerOwned = useRoomView((s) => {
    if (!s.view) return false;
    if (token && "inline" in token.actor) return playerPlays(s.view, { token });
    return character ? playerPlays(s.view, { character }) : false;
  });
  // An HP-less creature is never drawn dead, whatever it stores (docs/design/design-v1-combat-flow.md 3.6.6).
  const life = shownLife(actor, token);
  const dead = life === "dead";
  // A companion's players open its block from its row where its bar would (docs/design/design-v1-companion-stat-blocks.md 6.7).
  const playerBlock = useCompanionBlockOpens(!dm && mine ? token : undefined);
  // A player character's own stat block, or the shape it takes, opens from its row for the DM and its players, on its token (docs/design/design-v1-pc-stats.md 7.4).
  const pcBlock = (dm || mine) && token !== undefined && "ref" in token.actor && (character?.stats !== undefined || character?.actor.srdId !== undefined);
  const drag = props.drag;
  // The sign's button takes the handle's room while a value is typed. Nobody drags then.
  const [typing, setTyping] = useState(false);
  const slotted = drag?.handle !== undefined && !typing;
  // Whoever rolls this creature's initiative rolls it from the row: a player their own, the DM a creature no player plays (docs/design/design-v1-roll-options.md 4.5).
  const creature = useMemo(() => rowCreature(entry.tokenId, entry.characterId), [entry.tokenId, entry.characterId]);
  const rolls = creature !== null && (mine || (dm && !playerOwned));
  const [rollAt, setRollAt] = useState<RollAt | null>(null);
  const rolling = useRowResult(rollRow(entry.id)).waiting;
  const rollButton = rolls && creature ? <InitiativeRoll entry={entry} creature={creature} name={name} onRolled={setRollAt} /> : null;
  const parts = { linePx, picturePx: PICTURE_PX, handle: slotted, end: endPx(DOTS_PX, typing) };
  useBoardFontEpoch();
  // Beside the box only while the row has no value: a set row's Roll waits in its options as "Roll again", so a stray tap mid-fight never reorders it (W7B-P-6).
  const rollBeside = entry.value === null && rolls && rollFitsBeside(mine ? null : name, { ...parts, end: endPx(DOTS_PX, false) });
  const rolledBeside = useRef(false);
  const { onRollGone } = props;
  useLayoutEffect(() => {
    if (rolledBeside.current && !rollBeside && rollAt !== null) onRollGone?.();
    rolledBeside.current = rollBeside;
  });
  // A player knows their own creature by its first letters and its number, and looks for its Roll. The DM's own rows may differ in their last word alone.
  const oneLine = rollBeside && mine;
  const build = oneLine ? "beside" : rowBuild(name, parts, theme.font.input);
  const indent = optionsIndent(drag?.handle !== undefined && build === "beside");

  const rowStyle: CSSProperties = {
    position: "relative",
    listStyle: "none",
    borderRadius: theme.radius.md,
    background: drag?.dragging ? theme.color.surface : undefined,
    transform: drag && drag.offset !== 0 ? `translateY(${drag.offset}px)` : undefined,
    transition: drag?.dragging ? "none" : "transform 120ms",
    zIndex: drag?.dragging ? 2 : undefined,
    boxShadow: drag?.dragging ? theme.shadow.pane : undefined,
  };

  return (
    // A standard row, with no companions and its options closed, is what the round header leaves room for (3.1).
    <li
      ref={props.rowRef}
      style={rowStyle}
      aria-current={active ? "step" : undefined}
      data-entry-row=""
      data-standard-row={companions.length === 0 && !props.expanded ? "" : undefined}
    >
      <CreatureLine
        build={build}
        handle={slotted ? <DragHandle handle={drag.handle!} dragging={drag.dragging} name={name} /> : null}
        endPx={parts.end}
        onClick={props.onShow}
        label={`${name}${active ? ", acting now" : ""}. ${props.picking ? "Pick for the shared HP entry" : "Show it on the map with its actions"}`}
        pressed={props.picking ? props.selected : undefined}
        box={{
          background: active ? theme.color.turnTint : theme.color.surfaceRaised,
          borderColor: props.selected ? theme.color.accent : active ? theme.color.accentSoft : "transparent",
        }}
        picture={<Portrait entry={entry} size={build === "over" ? SMALL_PICTURE_PX : PICTURE_PX} ring={active ? theme.color.accentSoft : undefined} dim={dead || muted} />}
        name={name}
        cut={oneLine ? entryLabel({ tokens: token ? { [token.id]: token } : {}, characters: character ? { [character.id]: character } : {} }, entry, labels) : undefined}
        nameStyle={{
          fontSize: theme.font.input,
          fontWeight: active ? theme.weight.bold : theme.weight.strong,
          color: dead || muted ? theme.color.textMuted : active ? theme.color.accentSoft : theme.color.text,
          textDecoration: dead ? "line-through" : undefined,
        }}
        numbers={linePart("numbers", [ac !== null ? <AcBadge ac={ac} size="sm" /> : null, hp.kind !== "none" ? <DescribedHp hp={hp} dead={dead} /> : null])}
        facts={[
          wordsPart("state", [
            reminder ? <RollBadge kind={reminder} /> : null,
            dm && entry.hidden ? <StateWord>Hidden</StateWord> : null,
            secret ? <StateWord title={SECRET_ROW.help}>{SECRET_ROW.label}</StateWord> : null,
            readied ? <StateWord tone="turn">Readied</StateWord> : null,
            entry.reactionUsed ? <StateWord>Reaction used</StateWord> : null,
            companionOf !== undefined ? <StateWord>Companion of {companionOf}</StateWord> : null,
            link.riding !== null ? <StateWord>{link.riding}</StateWord> : null,
            floorName !== null ? (
              <StateWord>
                <Icon name="floors" size={theme.font.small} style={{ display: "inline", verticalAlign: "-0.15em", marginInlineEnd: theme.space(1) }} />
                {floorName}
              </StateWord>
            ) : null,
            // Lair is what a legendary creature's counts are higher by, so it stands before them.
            entry.inLair ? <StateWord>Lair</StateWord> : null,
            legendary && legendary.actionsMax > 0 ? (
              <StateWord tone="turn">
                LA {legendary.actionsMax - legendary.actionsUsed}/{legendary.actionsMax}
              </StateWord>
            ) : null,
            legendary && legendary.resistMax > 0 ? (
              <StateWord tone="turn">
                LR {legendary.resistMax - legendary.resistUsed}/{legendary.resistMax}
              </StateWord>
            ) : null,
          ]),
          link.controlled !== null ? (
            // A sentence, so it has a line of its own, which wraps on a phone.
            <span data-controlled-by="" style={{ flexBasis: "100%", minWidth: 0, overflowWrap: "anywhere" }}>
              {link.controlled}
            </span>
          ) : null,
          dm ? spentWords(actor?.uses) : null,
          effects.length > 0 ? <Chips effects={effects} max={6} /> : null,
        ]}
      >
        {rollBeside && !typing ? rollButton : null}
        <ValueBox entry={entry} name={name} editable={dm || (mine && typeTotals)} rolling={rolls && rolling} onTyping={setTyping} />
        {dm || mine ? (
          <Open sign="dots" open={props.expanded} onClick={props.onExpand}>
            {`${name} options`}
          </Open>
        ) : (
          // Keeps the value column lined up with rows that have options.
          <span style={{ width: DOTS_PX, flex: "none" }} />
        )}
      </CreatureLine>
      {rollAt ? <RollLanding at={rollAt} indent={indent} /> : null}
      <RowOptions open={props.expanded && (dm || mine)} onOpen={props.onExpand}>
        <RowMenu
          entry={entry}
          name={name}
          role={role}
          drag={drag}
          indent={indent}
          roll={rollBeside ? null : rollButton}
          target={rowTarget({ tokens: token ? { [token.id]: token } : {}, characters: character ? { [character.id]: character } : {} }, entry)}
          readied={readied}
          playerOwned={playerOwned}
          statBlockTokenId={token && ((dm ? token.kind === "monster" || token.kind === "npc" : playerBlock) || pcBlock) ? token.id : null}
          revive={offersRevive(life, token?.kind)}
          moveAfter={moveAfter}
        />
      </RowOptions>
      {companions.length > 0 ? (
        // After the row's options, so those stay under the dots that opened them.
        <ul aria-label={`Acting on ${rowOwner ?? name}'s turn`} style={{ margin: 0, padding: `0 0 ${theme.space(1)}px`, display: "grid", gridTemplateColumns: "minmax(0, 1fr)" }}>
          {companions.map((c) => (
            <CompanionRow key={c.id} token={c} characterName={rowOwner ?? name} entryId={entry.id} role={role} linePx={linePx} onShow={() => props.onShowToken(c.id)} />
          ))}
        </ul>
      ) : null}
    </li>
  );
}

/** A row's options, which the dots open. Shut over a form that holds something, such as a Ready action's trigger, they stay out of sight with it, and open again for its question. */
function RowOptions(props: { open: boolean; onOpen(): void; children: ReactNode }) {
  const { keeps, around } = useKeepsForms(props.open, props.onOpen);
  if (!props.open && !keeps) return null;
  return (
    <div hidden={!props.open} style={props.open ? { display: "contents" } : undefined}>
      <FoldAroundContext.Provider value={around}>{props.children}</FoldAroundContext.Provider>
    </div>
  );
}

/** A row's own padding over and under its line, so two rows' buttons stand 4 px apart. */
export const ROW_AIR_PX = theme.space(0.5);

/** The room the options' dots take from a row's line: their paint ends on its edge with their tap area past it, and starts that area 4 px after the value (globals.css [data-hang]). */
const DOTS_PX = theme.touch - LOOKS.openIcon.hang - signHang(SIGNS.dots, "end", theme.icon.md) - (GAPS.group - KIND_SIZES.between);

/** How far a companion stands in under its character's row. */
const COMPANION_INDENT = theme.space(6);

/** A row's picture, and the smaller one of a row whose name stands over the rest, where it shares the name's line. A companion's is small in both. */
const PICTURE_PX = 36;
const SMALL_PICTURE_PX = 28;

/** The button that is most of a row: a filled box, so it reads as one thing to tap beside the row's number. */
const ROW_BUTTON: CSSProperties = {
  flex: "1 1 0",
  minWidth: 0,
  boxSizing: "border-box",
  minHeight: KIND_SIZES.line,
  padding: `${theme.space(1)}px ${ROW_BOX.pad}px`,
  background: theme.color.surfaceRaised,
  borderRadius: theme.radius.md,
  borderWidth: ROW_BOX.edge,
  borderStyle: "solid",
  borderColor: "transparent",
  color: theme.color.text,
  fontFamily: theme.font.body,
  textAlign: "start",
  cursor: "pointer",
};
const BUTTON_BESIDE: CSSProperties = { ...ROW_BUTTON, display: "flex", alignItems: "center", gap: ROW_GAP };
/** The room over the picture and the name, and under the line the handle and the value stand on. */
const OVER_PAD = theme.space(0.75);
const BUTTON_OVER: CSSProperties = { ...ROW_BUTTON, padding: `${OVER_PAD}px ${ROW_BOX.pad}px`, display: "grid", gridTemplateColumns: "auto minmax(0, 1fr)", alignItems: "center", gap: `${theme.space(0.5)}px ${ROW_GAP}px` };
const WORDS: CSSProperties = { flex: 1, minWidth: 0, display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: theme.space(0.5) };

/** A creature's name in its row, never cut but beside a player's own Roll, where it stays on one line: a long one goes on in the next line, and only a word longer than the line breaks in it. */
const WHOLE_NAME: CSSProperties = { overflowWrap: "anywhere", hyphens: "manual", lineHeight: theme.leading.tight };

/** A row's second line, the button's description. */
const ROW_FACTS: CSSProperties = { display: "flex", flexWrap: "wrap", alignItems: "center", gap: `${theme.space(1)}px ${theme.space(2)}px`, fontSize: theme.font.small, color: theme.color.textMuted, fontVariantNumeric: "tabular-nums" };

/**
 * A creature's own line: its button, with its picture, its name and what is
 * known of it, then `children`, the controls that end the line, `endPx` wide.
 *
 * Where the name has no room beside all that (rowBuild.ts), the button takes
 * the whole width, with the name on its first line. The handle and the
 * controls then lie on its last line, beside AC and HP, which leave them
 * their room.
 */
function CreatureLine(props: {
  build: RowBuild;
  handle?: ReactNode;
  endPx: number;
  onClick(): void;
  label: string;
  pressed?: boolean;
  box?: CSSProperties;
  picture: ReactNode;
  name: string;
  /** The name in parts where it stays on one line, cut before its number. */
  cut?: Label;
  nameStyle: CSSProperties & { fontSize: number; fontWeight: number };
  numbers: ReactNode;
  facts: readonly ReactNode[];
  children: ReactNode;
}) {
  const { build, handle, numbers } = props;
  const over = build === "over";
  const numbersId = useId();
  const factsId = useId();
  const name = props.cut ? (
    <CutName data-row-name="" label={props.cut} fontPx={props.nameStyle.fontSize} weight={props.nameStyle.fontWeight} style={{ lineHeight: theme.leading.tight, ...props.nameStyle }} />
  ) : (
    <span data-row-name="" style={{ ...WHOLE_NAME, ...props.nameStyle }}>
      {rowName(props.name)}
    </span>
  );
  const facts = props.facts.some((item) => item !== null && item !== false && item !== undefined);
  return (
    <div data-row-build={build} style={{ position: "relative", display: "flex", alignItems: "center", gap: ROW_GAP, paddingBlock: ROW_AIR_PX }}>
      {handle ? <div style={over ? { position: "absolute", insetInlineStart: ROW_BOX.edge, insetBlockEnd: ROW_AIR_PX + ROW_BOX.edge + OVER_PAD } : { flex: "none", marginInline: `${-HANDLE_OUT}px ${-ROW_GAP}px` }}>{handle}</div> : null}
      <button type="button" data-row-button="" onClick={props.onClick} aria-label={props.label} aria-describedby={over && facts ? `${numbersId} ${factsId}` : numbersId} aria-pressed={props.pressed} style={{ ...(over ? BUTTON_OVER : BUTTON_BESIDE), ...props.box }}>
        {props.picture}
        {over ? (
          <>
            <span style={WORDS}>
              {name}
              {facts ? (
                <span id={factsId} style={ROW_FACTS}>
                  <DescribedItems items={props.facts} />
                </span>
              ) : null}
            </span>
            <span
              id={numbersId}
              style={{
                ...ROW_FACTS,
                gridColumn: "1 / -1",
                minHeight: theme.touch,
                paddingInlineStart: handle ? theme.touch - ROW_BOX.pad : 0,
                paddingInlineEnd: props.endPx + ROW_GAP,
              }}
            >
              {numbers}
              {facts ? <span style={VISUALLY_HIDDEN}>, </span> : null}
            </span>
          </>
        ) : (
          <span style={WORDS}>
            {name}
            <span id={numbersId} style={ROW_FACTS}>
              <DescribedItems items={[numbers, ...props.facts]} />
            </span>
          </span>
        )}
      </button>
      <div style={over ? { position: "absolute", insetInlineEnd: ROW_BOX.edge + ROW_BOX.pad, insetBlockEnd: ROW_AIR_PX + ROW_BOX.edge + OVER_PAD } : { flex: "none" }}>
        <Line>{props.children}</Line>
      </div>
    </div>
  );
}

/** Where a row's options start: under its button's own words, after the handle where it has one. */
function optionsIndent(slotted: boolean): number {
  return (slotted ? HANDLE_PX : 0) + theme.space(2) + theme.line.strong;
}

/**
 * Whether a companion's player has a block to open from its rows: its bar's
 * rule (TokenActionBar.tsx), a creature companion with a block they read.
 * Undefined, for the DM or a token that is not the viewer's, it is false.
 */
function useCompanionBlockOpens(token: Token | undefined): boolean {
  const monsters = useRoomView((s) => s.view?.monsters);
  const blocks = useRoomView((s) => s.view?.companionBlocks);
  if (!token?.companion || !("inline" in token.actor)) return false;
  const actor = token.actor.inline;
  return opensStatBlock(statBlockShown({ dm: false, owner: true, kind: token.kind, actor, companion: true }), tokenStatBlock(actor, monsters, blocks));
}

/** Where focus goes once Revive leaves a row's options: the row's own button, the options staying open under it. */
const REVIVE_FOCUS_IN_ROW = { scope: "[data-entry-row]", to: ["[data-row-button]"] } as const;
/** The same for a listed companion's options, to its sub-row's button. */
const REVIVE_FOCUS_IN_SUB_ROW = { scope: "[data-companion-row]", to: ["[data-row-button]"] } as const;

const NO_COMPANIONS: Token[] = [];
const NO_HP: HpView = { kind: "none" };

/**
 * A companion that acts on its character's turn, listed under the
 * character's row (docs/design/design-v1-combat-flow.md 3.6.7): its picture, name,
 * AC, HP, conditions and its own Reaction and Ready, struck through when
 * dead. A tap does what a row tap does. It has no value box and no drag
 * handle, since it takes its character's place in the order. For the DM
 * and its owners, its dots open, for the DM, Revive, then its uses, Reaction,
 * Ready and its stat block.
 */
function CompanionRow(props: { token: Token; characterName: string; entryId: string; role: "dm" | "player"; linePx: number; onShow(): void }) {
  const labels = useLabels();
  const { token, role } = props;
  const dm = role === "dm";
  const [open, setOpen] = useState(false);
  const memberId = useRoomView((s) => s.you?.memberId);
  const characters = useRoomView((s) => s.view?.characters);
  const playerOwned = useRoomView((s) => (s.view ? playerPlays(s.view, { token }) : false));
  const name = displayName(token, labels);
  const actor = "inline" in token.actor ? (token.actor.inline as ProjectedActor) : undefined;
  const hp = hpLess(actor, token) ? NO_HP : hpView(actor);
  const ac = rowAc(actor, token);
  const effects = actor?.effects ?? [];
  const readied = readiedEffect(effects);
  const dead = shownLife(actor, token) === "dead";
  const owner = ownsToken({ characters: characters ?? {} }, memberId, token);
  const spent = token.companion?.reactionUsed === true;
  const playerBlock = useCompanionBlockOpens(!dm && owner ? token : undefined);
  return (
    <li style={{ listStyle: "none" }} data-companion-row="">
      <div style={{ paddingInlineStart: COMPANION_INDENT }}>
        <CreatureLine
          build={rowBuild(name, { linePx: props.linePx > 0 ? props.linePx - COMPANION_INDENT : 0, picturePx: SMALL_PICTURE_PX, handle: false, end: DOTS_PX }, theme.font.body14)}
          endPx={DOTS_PX}
          onClick={props.onShow}
          label={`${name}, acts on ${props.characterName}'s turn. Show it on the map with its actions.`}
          picture={<Portrait entry={{ tokenId: token.id }} size={SMALL_PICTURE_PX} dim={dead} />}
          name={name}
          nameStyle={{
            fontSize: theme.font.body14,
            fontWeight: theme.weight.strong,
            color: dead ? theme.color.textMuted : theme.color.text,
            textDecoration: dead ? "line-through" : undefined,
          }}
          numbers={linePart("numbers", [ac !== null ? <AcBadge ac={ac} size="sm" /> : null, hp.kind !== "none" ? <DescribedHp hp={hp} dead={dead} /> : null])}
          facts={[
            wordsPart("state", [
              dm && token.visibility === "dm" ? <StateWord>Hidden</StateWord> : null,
              readied ? <StateWord tone="turn">Readied</StateWord> : null,
              spent ? <StateWord>Reaction used</StateWord> : null,
            ]),
            dm ? spentWords(actor?.uses) : null,
            effects.length > 0 ? <Chips effects={effects} max={6} /> : null,
          ]}
        >
          {dm || owner ? (
            <Open sign="dots" open={open} onClick={() => setOpen((o) => !o)}>
              {`${name} options`}
            </Open>
          ) : (
            <span style={{ width: DOTS_PX, flex: "none" }} />
          )}
        </CreatureLine>
      </div>
      <RowOptions open={open && (dm || owner)} onOpen={() => setOpen(true)}>
        <CompanionMenu
          token={token}
          entryId={props.entryId}
          name={name}
          dm={dm}
          readied={readied}
          playerOwned={playerOwned}
          dead={dead}
          statBlock={dm ? token.kind === "monster" || token.kind === "npc" : playerBlock}
        />
      </RowOptions>
    </li>
  );
}

/**
 * A listed companion's options: for the DM Revive, then its uses, its own
 * Reaction, its Ready on its character's turn, and its stat block, for the
 * DM as on any monster or NPC and for its players while it has one.
 */
function CompanionMenu(props: { token: Token; entryId: string; name: string; dm: boolean; readied: Effect | undefined; playerOwned: boolean; dead: boolean; statBlock: boolean }) {
  const { token, dm } = props;
  const ui = useRoomUi();
  const scope = useRoomScope();
  const here = usePanelHere();
  const reviveNoteId = useId();
  const target = { tokenId: token.id };
  return (
    <div data-row-options="" style={{ ...OPTIONS, paddingInlineStart: COMPANION_INDENT + optionsIndent(false) }}>
      {dm && props.dead && offersRevive("dead", token.kind) ? (
        <div style={{ display: "flex", alignItems: "center", flexWrap: "wrap", gap: theme.space(2) }}>
          <ReviveButton target={target} describedBy={reviveNoteId} focusTo={REVIVE_FOCUS_IN_SUB_ROW} />
          <span id={reviveNoteId} style={{ flex: 1, minWidth: 0, fontSize: theme.font.small, color: theme.color.textMuted }}>
            {REVIVE_NOTE}
          </span>
        </div>
      ) : null}
      {/* Its things in its Combat section's order, as its character's row lists theirs (docs/design/design-v1-token-sections.md 4). */}
      <UsesGroup target={target} name={props.name} />
      {/* Its own patch, which a device that holds the token predicts at once (shared/reads.ts). */}
      <ReactionSwitch answer={{ kind: "companion", tokenId: token.id, entryId: props.entryId }} dm={dm} />
      <ReadyControls name={props.name} answer={{ kind: "companion", tokenId: token.id, entryId: props.entryId }} target={target} readied={props.readied} dm={dm} playerOwned={props.playerOwned} />
      {props.statBlock ? (
        <Line>
          <Go onClick={() => openStatBlock(scope, ui, token.id, { from: here })}>Stat block</Go>
        </Line>
      ) : null}
    </div>
  );
}

/** A row's own Reaction and turn, for its Ready (ready.ts reactionTarget's answer for a creature with its own row). */
function rowAnswer(entry: InitEntry): ReactionTarget {
  return entry.tokenId !== undefined ? { kind: "row", entryId: entry.id, tokenId: entry.tokenId } : { kind: "row", entryId: entry.id };
}

function DragHandle(props: { handle: NonNullable<RowDrag["handle"]>; dragging: boolean; name: string }) {
  return (
    <span
      ref={ownMovesRef}
      data-drag-slot=""
      role="button"
      aria-label={`Drag to reorder ${props.name} within its tie`}
      {...props.handle}
      style={{
        flex: "none",
        width: theme.touch,
        minHeight: theme.touch,
        display: "grid",
        placeItems: "center",
        color: theme.color.textMuted,
        cursor: props.dragging ? "grabbing" : "grab",
        touchAction: "none",
        userSelect: "none",
      }}
    >
      <svg width="12" height="18" viewBox="0 0 12 18" aria-hidden>
        {[3, 9, 15].map((y) => (
          <g key={y} fill="currentColor">
            <circle cx="3" cy={y} r="1.6" />
            <circle cx="9" cy={y} r="1.6" />
          </g>
        ))}
      </svg>
    </span>
  );
}

/**
 * The typed initiative result. Tapping it opens a box with a numeric
 * keypad. iOS's numeric keypad has no minus key, so a sign button sits
 * beside it for the rare negative roll. A player's value waits on the
 * server (design 7.4), with a spinner until it lands. So does a roll, here
 * where its number will stand, so the row's Roll keeps its words and its
 * width.
 */
function ValueBox(props: { entry: InitEntry; name: string; editable: boolean; rolling: boolean; onTyping(typing: boolean): void }) {
  const { entry, onTyping } = props;
  const { send, waiting } = useSend();
  const [text, setText] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // A value refused as the box is left stays in it.
  useTypedText(text, valueText(entry.value));
  // The row goes with its creature, and the value typed in it with the row.
  const unsent = text !== null && text !== valueText(entry.value);
  useHeldForm(unsent ? { of: `the initiative you typed for ${props.name}`, stops: (s) => (s.view && !s.view.encounter ? FIGHT_OVER : entryStops([entry.id])(s)) } : null);
  // A key that closes the box hands the focus to the button that stands for it: Enter, which saves, and Escape, which drops what was typed (contract 1.4 row 3). A press elsewhere takes the focus itself.
  const button = useRef<HTMLButtonElement>(null);
  const closedByKey = useRef(false);
  useLayoutEffect(() => {
    if (text === null && closedByKey.current) button.current?.focus({ preventScroll: true });
    closedByKey.current = false;
  }, [text]);
  // Before the frame that shows the box, which is wider with its sign's button.
  const typing = text !== null;
  useLayoutEffect(() => onTyping(typing), [typing, onTyping]);

  const commit = () => {
    if (text === null) return;
    const parsed = parseInitiative(text);
    if (!parsed.ok) {
      setError(parsed.error);
      return;
    }
    setText(null);
    setError(null);
    if (parsed.value !== entry.value) send({ t: "encounter.setValue", entryId: entry.id, value: parsed.value });
  };

  const boxStyle: CSSProperties = {
    flex: "none",
    width: VALUE_BOX_PX,
    minHeight: theme.touch,
    borderRadius: theme.radius.sm,
    fontFamily: theme.font.body,
    fontVariantNumeric: "tabular-nums",
  };

  if (text === null) {
    const label = entry.value === null ? (props.editable ? "Set" : "?") : String(entry.value);
    return (
      <button
        ref={button}
        type="button"
        disabled={!props.editable}
        // Not off while its value is saved, or it would lose the focus.
        aria-busy={waiting || undefined}
        onClick={() => {
          if (waiting) return;
          setText(valueText(entry.value));
          setError(null);
        }}
        aria-label={`${props.name} Initiative ${entry.value ?? "not set"}${props.editable ? pointerWords(", tap to type it") : ""}`}
        style={{
          ...boxStyle,
          display: "grid",
          placeItems: "center",
          background: props.editable ? theme.color.bg : "transparent",
          border: `${theme.line.border}px solid ${props.editable ? theme.color.controlBorder : "transparent"}`,
          color: entry.value === null ? theme.color.textMuted : theme.color.text,
          fontSize: entry.value === null ? theme.font.small : theme.font.title,
          fontWeight: theme.weight.bold,
          cursor: props.editable ? "pointer" : "default",
        }}
      >
        {waiting ? <Spinner label="Saving the value" /> : props.rolling ? <Spinner label="Rolling" /> : label}
      </button>
    );
  }

  return (
    <span style={{ flex: "none", display: "flex", alignItems: "center", gap: theme.space(1) }}>
      <FillIn
        aria-label="Flip the sign"
        // Keep the focus in the box, so the tap does not save the value early.
        onPointerDown={(e) => e.preventDefault()}
        onClick={() => setText((t) => (t === null ? t : t.trim().startsWith("-") ? t.trim().slice(1) : `-${t.trim()}`))}
      >
        ±
      </FillIn>
      <input
        autoFocus
        aria-label={`${props.name} Initiative`}
        aria-invalid={error ? true : undefined}
        title={error ?? undefined}
        inputMode="numeric"
        enterKeyHint="done"
        autoComplete="off"
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          setError(null);
        }}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === "Enter" && !isComposing(e.nativeEvent)) {
            // Or the browser would press the button that the focus goes to.
            e.preventDefault();
            closedByKey.current = true;
            commit();
          }
          if (e.key === "Escape" && !isComposing(e.nativeEvent)) {
            // Used, so the sheet or the token window around it stays.
            e.preventDefault();
            e.stopPropagation();
            closedByKey.current = true;
            setText(null);
            setError(null);
          }
        }}
        style={{
          ...boxStyle,
          padding: `0 ${theme.space(1)}px`,
          textAlign: "center",
          background: theme.color.bg,
          border: `${theme.line.border}px solid ${error ? theme.color.danger : theme.color.accent}`,
          color: theme.color.text,
          fontSize: theme.font.input,
        }}
      />
    </span>
  );
}

/** The row a tap rolled for, whose words show under it until it lands (the write itself is the room's, useWatchInitiative). */
type RollAt = { entryId: string };

const INITIATIVE = { kind: "initiative" } as const;

/** The option store's row for a tracker row's roll, so a remounted row shows the roll still under way. */
function rollRow(entryId: string): string {
  return `init:${entryId}`;
}

/** The creature a row rolls for: its token, else its character. A label-only row has none. */
function rowCreature(tokenId: string | undefined, characterId: string | undefined): ActorTarget | null {
  if (tokenId !== undefined) return { tokenId };
  if (characterId !== undefined) return { characterId };
  return null;
}

/** How wide "Roll +10" is, the widest a bonus makes it. */
const ROLL_PX = 84;
/** The least a name keeps beside Roll, so a short one keeps its AC and HP on one line. */
const NAME_MIN_PX = 64;

/**
 * Whether a row's line has room for Roll before its value box with the name
 * still whole beside it, or with the start of one that may be cut (null).
 * On a narrower line Roll waits in the row's options instead, so the name is
 * never squeezed out. An unmeasured line (0) has no room.
 */
function rollFitsBeside(name: string | null, parts: RowParts): boolean {
  const room = nameRoom(parts) - ROLL_PX - ROW_GAP;
  return room >= NAME_MIN_PX && (name === null || nameFits(name, room, theme.font.input));
}

/**
 * The row's "Roll +2" (docs/design/design-v1-roll-options.md 4.5): initiative
 * rolled on the server with the creature's bonus, its preset and the Dice
 * panel's choices, as the panel's own Initiative option rolls it. It takes
 * no press until its line lands, while the value box shows the spinner, and
 * is off with the reason while a roll cannot go. A creature this view does not hold, such as a token on another
 * scene, has no Roll: its bonus is not known here. A character rolled for
 * through a token lent to this player, whose numbers are its own players'
 * and the DM's, reads "Roll d20" and opens the Dice panel on it, where its
 * player types the bonus (LP7-PC-4).
 */
function InitiativeRoll(props: { entry: InitEntry; creature: ActorTarget; name: string; onRolled(at: RollAt): void }) {
  const { entry, creature } = props;
  const room = useRoomStore();
  const fallback = useRef<HTMLElement | null>(null);
  const dm = useRoomView((s) => s.you?.role === "dm");
  const panel = useDicePanel();
  const creatures = useMemo(() => [creature], [creature]);
  const presses = useRollPresses(creatures);
  const { dice, failed } = useDiceView(creatures);
  const option = useRollOption();
  const options = useOptionStore();
  const ui = useRoomUi();
  const watch = useWatchInitiative();
  const blocked = useRollBlocked();
  const { waiting } = useRowResult(rollRow(entry.id));
  const numbers = dice ? creatureRolls(dice, creature) : null;
  const needs = dice ? srdNeeds(dice, creature) : { monsters: false, rolls: false };
  const loading = numbers === null && !failed && (needs.monsters || needs.rolls);
  const loadsLong = useDelayed(loading);
  const valid = () => {
    const state = room.getState();
    const live = state.view?.encounter?.entries.find((e) => e.id === entry.id);
    return state.connection === "open" && !!live && JSON.stringify(live) === JSON.stringify(entry);
  };
  const roll = (override?: RollModeOverride) => {
    if (!numbers || !dice || waiting || blocked) return;
    if (override && !valid()) return;
    if (numbers.initBonus === null) {
      options.setState((s) => ({ focus: s.focus + 1, picked: creatureKey(dice.view, creature) }));
      ui.openPanel("dice");
      return;
    }
    const tag = option.d20({
      creature,
      test: INITIATIVE,
      override,
      bonus: numbers.initBonus,
      preset: presetFor(dice, creature, INITIATIVE, { rolls: numbers }),
      label: "Initiative",
      row: rollRow(entry.id),
      played: false,
      ask: false,
    });
    if (tag === null || tag === "asked") return;
    // The value the row holds now is what the write compares against once the line lands, wherever the row is by then.
    watch(tag, entry.id);
    props.onRolled({ entryId: entry.id });
  };
  const text = numbers ? (numbers.initBonus === null ? "Roll d20" : `Roll ${signed(numbers.initBonus)}`) : "Roll";
  const reason = blocked ?? (failed ? "Its numbers did not load. Reload to try again." : null);
  const menu = useRollModeMenu({
    source: JSON.stringify([entry, creature, numbers, dice && numbers && presetFor(dice, creature, INITIATIVE, { rolls: numbers }), dice && startsSecret(dice.view, dm, [creature]), panel.adv, panel.dis, panel.secret]),
    name: `${text} Initiative for ${props.name}`,
    capability: { d20: numbers?.initBonus !== null && !!numbers, visibility: numbers?.initBonus === null ? "creature" : "selectable", manual: presses }, dm,
    disabled: waiting || loading || !!reason, valid,
    fallbackFocus: () => fallback.current,
    onTap: () => roll(), onRoll: roll,
  });
  if (!dice || (numbers === null && !loading && !failed)) return null;
  return (
    <>
      <Act
        {...menu.kindProps}
        ref={(node) => {
          if (node) fallback.current = node.closest("[data-entry-row]")?.querySelector<HTMLElement>("[data-row-button]") ?? null;
          menu.buttonProps.ref(node);
        }}
        // The value box shows the roll, and nothing else would show the wait for the creature's numbers.
        busy={loadsLong}
        busyWords={`Loading ${props.name}'s stat block`}
        busyIn="words"
        aria-busy={waiting || loading || undefined}
        why={reason ?? undefined}
        title={reason ?? undefined}
        aria-label={`${text} Initiative for ${props.name}${entry.value === null ? "" : `, replacing ${entry.value}`}`}
        aria-describedby={menu.describe()}
      >
        {text}
      </Act>
      {menu.menu}
    </>
  );
}

/**
 * What a row's Roll left once its line landed (docs/design/design-v1-roll-options.md
 * 4.3): the value written once, as a typed value goes, while the row still
 * holds the value it had at the tap. The box shows a value that went in, so
 * a line shows only when it did not: the row changed meanwhile, the server
 * refused the roll, or nobody knows yet whether it rolled. Mounted from the
 * tap on, so a row that never rolled reads no receipts.
 */
function RollLanding(props: { at: RollAt; indent: number }) {
  const { receipt, rolls, tag } = useRowResult(rollRow(props.at.entryId));
  const changed = useInitiativeChanged(tag);
  let words: string | null = null;
  let refused = false;
  if (changed && rolls[0]) words = `Rolled ${rolls[0].total}. ${changed}`;
  else if (receipt?.state === "refused" || receipt?.state === "unknown" || (receipt?.state === "committed" && rolls.length === 0)) {
    words = ownResultText(receipt);
    refused = receipt.state === "refused";
  }
  return (
    <div role="status" style={{ padding: words ? `0 ${theme.space(2)}px ${theme.space(1)}px ${props.indent}px` : 0, fontSize: theme.font.small, color: refused ? theme.color.dangerText : theme.color.textMuted }}>
      {words}
    </div>
  );
}

function RowMenu(props: {
  entry: InitEntry;
  name: string;
  role: "dm" | "player";
  drag: RowDrag | null;
  /** Where its parts start. */
  indent: number;
  /** The row's creature for effect ops, when this view holds it. */
  target: ActorTarget | null;
  readied: Effect | undefined;
  playerOwned: boolean;
  /**
   * A token whose full stat block the row opens: a monster's or NPC's for
   * the DM (docs/design/design-v1-dm-tools.md 3.6), and a companion's with a block
   * for its players (docs/design/design-v1-companion-stat-blocks.md 6.7).
   */
  statBlockTokenId: string | null;
  /** The row's creature is dead: the DM's Revive comes first, for a row whose token has no bar in this view (docs/design/design-v1-combat-flow.md 3.5). */
  revive: boolean;
  /** The row's Roll, here when its line has no room for it beside the value box, or the row has a value it would replace. */
  roll?: ReactNode;
  /** The DM's "Move after Bree" on a controlled mount's acting row (docs/design/design-v1-attach.md 7.1, attach/tags.ts). */
  moveAfter?: ReturnType<typeof moveAfterRider>;
}) {
  const { entry, role, drag } = props;
  const reviveNoteId = useId();
  const reminderId = useId();
  const actions = useRoomActions();
  const ui = useRoomUi();
  const scope = useRoomScope();
  const here = usePanelHere();
  const remove = useSend();
  const moving = useSendAll();
  const dm = role === "dm";
  const update = (patch: { hidden?: boolean; advantage?: "adv" | "dis" | null }) =>
    actions.dispatch({ t: "encounter.update", entryId: entry.id, patch });
  // In lair applies the block's lair or base counts with the switch (docs/design/design-v1-combat-controls.md 3.1), so it waits for the block.
  const lair = useLairCounts(dm ? props.target : null);
  const lairSend = useSend();
  const setLair = (inLair: boolean) => {
    if (lair.state !== "ready") return;
    const counts = lair.counts(inLair);
    lairSend.send({ t: "encounter.update", entryId: entry.id, patch: { inLair }, ...(counts ? { counts } : {}) });
  };
  return (
    <div
      data-row-options=""
      style={{ ...OPTIONS, paddingInlineStart: props.indent }}
    >
      {/* The creature's things first, in its Combat section's order, then the row's own setup, then Remove (docs/design/design-v1-token-sections.md 4). */}
      {dm && props.revive && props.target ? (
        <div style={{ display: "flex", alignItems: "center", flexWrap: "wrap", gap: theme.space(2) }}>
          <ReviveButton target={props.target} describedBy={reviveNoteId} focusTo={REVIVE_FOCUS_IN_ROW} />
          <span id={reviveNoteId} style={{ flex: 1, minWidth: 0, fontSize: theme.font.small, color: theme.color.textMuted }}>
            {REVIVE_NOTE}
          </span>
        </div>
      ) : null}
      {props.target ? <UsesGroup target={props.target} name={props.name} /> : null}
      <ReactionSwitch answer={rowAnswer(entry)} dm={dm} />
      {props.target ? <ReadyControls name={props.name} answer={rowAnswer(entry)} target={props.target} readied={props.readied} dm={dm} playerOwned={props.playerOwned} /> : null}
      {props.statBlockTokenId !== null ? (
        <Line>
          <Go onClick={() => openStatBlock(scope, ui, props.statBlockTokenId!, { from: here })}>Stat block</Go>
        </Line>
      ) : null}
      {props.roll ? (
        <OptionLine says={entry.value === null ? "Initiative, sets its row" : `Roll again, replaces ${entry.value}`}>{props.roll}</OptionLine>
      ) : null}
      {dm ? (
        <>
          <TurnOn help="Players do not see this row" on={entry.hidden} onChange={(hidden) => update({ hidden })}>
            Row hidden from players
          </TurnOn>
          {offersLair(lair, entry.inLair) ? (
            <>
              <TurnOn
                help={lair.counts(true) ? "Its lair's legendary counts and XP" : undefined}
                on={entry.inLair}
                disabled={lair.state === "failed"}
                busy={lair.state === "loading" || lairSend.waiting}
                busyWords={lair.state === "loading" ? "Loading its stat block" : "Saving"}
                onChange={setLair}
              >
                In lair
              </TurnOn>
              {lair.state === "failed" ? <SrdLoadFailed what="Its stat block" inline /> : null}
            </>
          ) : null}
          <Together dense>
            <span id={reminderId} style={OPTION_WORDS}>
              Initiative roll reminder. Auto follows its conditions.
            </span>
            <ChooseOne
              label="Initiative roll reminder"
              describedBy={reminderId}
              fill
              value={entry.advantage ?? "auto"}
              choices={REMINDERS}
              onChange={(to) => update({ advantage: to === "auto" ? null : to })}
            />
          </Together>
          <RowRollTools entry={entry} />
          {props.moveAfter ? (
            <OptionLine says="Ends its turn, then takes its rider's initiative and place right after its rider.">
              <Act busy={moving.waiting} busyWords="Moving it" onClick={() => props.moveAfter && !moving.waiting && moving.send(props.moveAfter.ops)}>
                {`End turn and move after ${props.moveAfter.riderName}`}
              </Act>
            </OptionLine>
          ) : null}
          {drag && (drag.canMoveUp || drag.canMoveDown) ? (
            <OptionLine says="Tied: you decide who goes first">
              {/* At the tie's end each keeps the focus, so a press too many by keys leaves the person where they were. */}
              <Act alone="boxed" icon="arrowUp" why={drag.canMoveUp ? undefined : "First in its tie"} onClick={() => drag.moveBy(-1)}>
                Move up
              </Act>
              <Act alone="boxed" icon="arrowDown" why={drag.canMoveDown ? undefined : "Last in its tie"} onClick={() => drag.moveBy(1)}>
                Move down
              </Act>
            </OptionLine>
          ) : null}
        </>
      ) : null}
      <ActionRow
        away={
          <Remove about={entry.id} sign="door" busy={remove.waiting} busyWords="Removing it" onRemove={() => remove.send({ t: "encounter.remove", entryIds: [entry.id] })}>
            Remove from the fight
          </Remove>
        }
      />
    </div>
  );
}

/** A row's options, under its name. */
const OPTIONS: CSSProperties = { paddingBlock: `${theme.space(1)}px ${theme.space(4)}px`, display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: theme.space(2) };

const REMINDERS = [
  { value: "auto", label: "Auto", title: "From its conditions" },
  { value: "adv", label: "Adv", title: "Advantage" },
  { value: "dis", label: "Dis", title: "Disadvantage" },
] as const;


/**
 * The row's Uses group (docs/design/design-v1-combat-controls.md 5): the
 * creature's combat uses in their off-turn form, the same list as its
 * token bar's Uses drawer. Nothing for a creature with no use.
 */
function UsesGroup(props: { target: ActorTarget; name: string }) {
  const presence = useUsesPresence(props.target);
  if (presence === "no") return null;
  return (
    <div role="group" aria-label={`${props.name}'s uses`} data-uses-group="" style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: theme.space(1) }}>
      <span style={{ fontSize: theme.font.small, fontWeight: theme.weight.strong, color: theme.color.textMuted }}>Uses</span>
      <CreatureUses target={props.target} name={props.name} />
    </div>
  );
}

/**
 * The DM's words for spent uses (logic.ts markChips), one item of a row's
 * description: at most 3, then "+2 more". They take a line of their own
 * under its other words.
 */
function spentWords(marks: Parameters<typeof markChips>[0]): ReactNode {
  const { chips, more } = markChips(marks);
  return wordsPart(
    "spent",
    [
      ...chips.map((chip) => (
        <StateWord key={chip.key} tone="turn">
          {chip.text}
        </StateWord>
      )),
      more > 0 ? <StateWord key="more">+{more} more</StateWord> : null,
    ],
    { flexBasis: "100%" },
  );
}
