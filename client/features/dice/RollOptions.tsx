import { pointerWords } from "../../lib/pointerWords.ts";
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { bonusFor, type D20Test, type NamedRoll } from "#shared/dice/bonus.ts";
import { attackTest } from "#shared/dice/named.ts";
import { critRuleOf } from "#shared/dice/crit.ts";
import { limitedUses, type LimitedUse } from "#shared/dice/uses.ts";
import { ABILITY_KEYS, SKILL_KEYS, type AbilityKey, type Actor, type Character, type RoomState, type SkillKey } from "#shared/model.ts";
import { playersTypeTotals } from "#shared/permissions.ts";
import { playersToken } from "#shared/project.ts";
import type { ActorTarget, ClientOp } from "#shared/protocol.ts";
import { pcSlots } from "#shared/rules/pcStats.ts";
import type { Proficiency } from "#shared/rules/proficiency.ts";
import { SKILLS } from "#shared/rules/skills.ts";
import { ABILITY_ABBR as ABILITY_SHORT } from "#shared/rules/skills.ts";
import { Button } from "../../components/Button.tsx";
import { Chip } from "../../components/Chip.tsx";
import { Input } from "../../components/Field.tsx";
import { Loading } from "../../components/Loading.tsx";
import { Group, Help, sectionLabelLook } from "../../components/Panel.tsx";
import { markedBy, ProficiencyLabel, proficiencyBox, spokenProficiency } from "../../components/ProficiencyMark.tsx";
import { ScrollStrip } from "../../components/ScrollStrip.tsx";
import { Switch } from "../../components/Switch.tsx";
import { WholeParts } from "../../components/WholeParts.tsx";
import { nameShowing, tabKeyIndex, VISUALLY_HIDDEN } from "../../lib/a11y.ts";
import { KEY_REPEATS } from "../../lib/heldKey.ts";
import { scrollBox, startInScrollBox } from "../../lib/reveal.ts";
import { displayName } from "../../lib/scene.ts";
import { theme } from "../../lib/theme.ts";
import { useRoomActions, useRoomStore, useRoomView } from "../../state/view.ts";
import { abilityOp, openRecord } from "../combat/logic.ts";
import { useDeathSaveWaits, WAITS_FOR_REGENERATION } from "../combat/state.ts";
import { useAnyPending } from "../encounter/hooks.ts";
import { reasonText } from "../resources/logic.ts";
import { usePanelShown, type PanelProps } from "../panels.ts";
import { ImagePreview } from "../images/IconDisk.tsx";
import { SrdLoadFailed } from "../monsters/SrdLoadFailed.tsx";
import { useOpenPcStats } from "../pcstats/open.ts";
import { d20Text, parseBonus, requestRollSource } from "../rolls/card.ts";
import { editsPcStats, ownsCharacter } from "../tokens/access.ts";
import { Note, SmallButton } from "../tokens/ui.tsx";
import { creatureBlock, creatureLevelsKnown, creatureProficiency, creatureRolls, type CreatureRolls, type DiceView } from "./creature.ts";
import { CreatureCard, DICE_CARD } from "./CreatureCard.tsx";
import { creatureLook } from "./creatureLook.ts";
import { foldKey, foldKind, useDiceFolds, type CreatureGroup } from "./diceFolds.ts";
import {
  castRowOf,
  creatureKey,
  CRIT_WORDS,
  commonTags,
  cutLabel,
  damageRolls,
  dayCount,
  dayUseOf,
  foldSummary,
  foldSummaryParts,
  groupAsks,
  groupNote,
  initiativeRow,
  initiativeTag,
  markOf,
  markOnRoll,
  namedRoll,
  NO_USES_LEFT,
  noNumbersNote,
  openForAsks,
  playerCreatures,
  attacksLine,
  joinSentences,
  presetNotes,
  presetTag,
  presetWords,
  resultWords,
  rechargeUseOf,
  riderToggleName,
  riderText,
  routedTest,
  rowSummary,
  routeOf,
  scoreOf,
  signedText,
  spellLevels,
  spendOnStart,
  spendsFor,
  testLabel,
  typedTap,
  typedText,
  cardOffersApplyTo,
  loggedRowTag,
  type Marks,
  type Pickable,
  type SummaryPart,
  type TypedBonus,
} from "./options.ts";
import { findRolls, rollsOf } from "./logic.ts";
import { useOption, useOptionStore } from "./optionState.ts";
import { presetFor } from "./presets.ts";
import { attackRow, namedAttackKey, useRowCritical } from "./rowCritical.ts";
import { marksTest } from "./proficiencyPresentation.ts";
import { useDiceView } from "./useDiceView.ts";
import { GroupOptions } from "./groupSave/GroupOptions.tsx";
import { useStartGroupSave } from "./groupSave/start.ts";
import { useGroupSaveStore } from "./groupSave/store.ts";
import { damageTo } from "./groupSave/plan.ts";
import { ReplaceConfirm } from "./groupSave/ReplaceConfirm.tsx";
import { actionFill } from "./groupSave/fills.ts";
import { AskForSavesButton, RowCast, useCloseSettledBlock, WaitingAsks } from "./cast/CastBlock.tsx";
import { pactStart } from "../slots/logic.ts";
import { characterIdOfCreature, SlotOffers } from "../slots/SlotOffer.tsx";
import { useCastTracker } from "./cast/alerts.ts";
import { phaseOf } from "./cast/cast.ts";
import { acceptsRollMode, effectiveRollMode, type RollModeCapability, type RollModeOverride } from "./rollMode.ts";
import { useRollModeMenu } from "./useRollModeMenu.tsx";
import { useRollPresses } from "./useDicePanel.ts";
import { useInitiativeChanged, useRollBlocked, useRollOption, useRowResult, useWatchInitiative } from "./useRollOption.ts";
import { useTurnWait } from "../combat/turnWait.ts";
import { ApplyTo } from "./ApplyTo.tsx";
import { linePinned } from "./chipsRoom.ts";
import { useAttackLine } from "./against.ts";
import { useCommittedRoll, withLine } from "./Roller.tsx";
import { useReceiptVoice, type ReceiptState } from "./useReceipt.ts";
import { chipWords, rollChip } from "./targets.ts";
import { cardAttacks } from "../combat/alerts.ts";
import { useLabels } from "../../state/labels.ts";

/** The roll mode row (Roller.tsx) and the sticky result line, which a token's Roll lands the panel by (docs/design/design-v1-dice-pass.md 8), found from the Dice panel's root (DicePanel.tsx). */
const DICE_PANEL = "[data-dice-panel]";
const DICE_MODES = "[data-dice-modes]";
const DICE_LAST = "[data-dice-last]";

/**
 * A creature's roll options, between the roller and Recent rolls
 * (docs/design/design-v1-roll-options.md 4): the DM's selected token, or the
 * character or companion a player picks, in a card that says whose rolls
 * these are, then its groups, each folding (docs/design/design-v1-dice-pass.md 5
 * and 6). Every button is 44 px and rolls on the server at once, shows busy
 * until its line lands, and its result shows in the panel's sticky line.
 * A stat block's six ability boxes roll through this panel's path too
 * (docs/design/design-v1-stat-block-rolls.md), and the rest of its views stay text.
 */
export function RollOptions(_props: PanelProps) {
  const labels = useLabels();
  const role = useRoomView((s) => s.you?.role ?? null);
  const selected = useRoomView((s) => s.local.selectedIds);
  const view = useRoomView((s) => s.view);
  const focus = useOption((s) => s.focus);
  const options = useOptionStore();
  const ref = useRef<HTMLDivElement>(null);
  useCloseSettledBlock(view);
  // A panel shown afresh, as a phone's Dice sheet reopened after picking targets on the map, brings the open block back into view and takes the focus to it, as its opening did.
  useEffect(() => () => options.setState({ castFocused: 0 }), [options]);
  // A bar's Roll opens the panel on its tokens and scrolls it, after the render that lists them, once per tap (4.1).
  // Options that were not showing before this tap open already landed: a glide from the panel's top would leave them below the view while their rows are on screen, the longer on a slow device.
  const shownBefore = useRef(false);
  useEffect(() => {
    const fresh = !shownBefore.current;
    shownBefore.current = true;
    if (focus === 0 || options.getState().focused === focus) return;
    options.setState({ focused: focus });
    requestAnimationFrame(() => {
      const still = fresh || (typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches);
      if (ref.current) landOnModes(ref.current, !still);
    });
  }, [focus, options]);
  if (!view || !role) return null;
  let body: ReactNode;
  if (role === "dm") {
    const id = selected.length === 1 ? selected[0] : undefined;
    const token = id !== undefined ? view.tokens[id] : undefined;
    if (selected.length > 1) body = <GroupOptions tokenIds={selected} />;
    else if (!token) body = <CreatureCard><Note>Select a token to roll for it.</Note></CreatureCard>;
    else body = <CreatureOptions creature={{ tokenId: token.id }} tokenId={token.id} name={displayName(token, labels)} />;
  } else body = <PlayerOptions view={view} selected={selected} />;
  return (
    <div ref={ref} data-roll-options="" style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: theme.space(2) }}>
      {body}
    </div>
  );
}

/**
 * Lands the panel for a token's Roll (docs/design/design-v1-dice-pass.md 8): the
 * roll mode row at the scroller's top, just under the sticky line where it
 * shows, so Adv, Dis and Secret are whole and the card follows them, as
 * Advantage is the choice most often made just before an attack. Where the
 * row and the card already show whole, nothing moves. Only the panel's own
 * scroller moves: scrollIntoView also scrolled the sheet's frame and hid its
 * header (LP7-DICE-6).
 */
function landOnModes(options: HTMLElement, smooth: boolean): void {
  // The panel's root, not the options' parent: the section line's box stands between them, and the modes and the sticky line are outside it.
  const panel = options.closest<HTMLElement>(DICE_PANEL);
  const modes = panel?.querySelector<HTMLElement>(DICE_MODES) ?? options;
  const box = scrollBox(modes as unknown as Parameters<typeof scrollBox>[0]);
  if (!box) return;
  const last = panel?.querySelector<HTMLElement>(DICE_LAST) ?? null;
  const card = options.querySelector<HTMLElement>(DICE_CARD) ?? options;
  const b = box.getBoundingClientRect();
  // The sticky line covers the scroller's top once it sticks, and it sticks from its first pixel of scroll.
  const covered = last ? Math.max(b.top, last.getBoundingClientRect().bottom) : b.top;
  if (modes.getBoundingClientRect().top >= covered - 0.5 && card.getBoundingClientRect().bottom <= b.bottom + 0.5) return;
  const below = theme.space(2);
  const margin = last && linePinned(last) ? last.offsetHeight + below : parseFloat(getComputedStyle(box as unknown as Element).paddingTop) || 0;
  startInScrollBox(modes, margin, smooth);
}

/**
 * A player's creatures (4.1, `playerCreatures`): their characters, those
 * characters' companions, and every other token they own on the scene,
 * as tabs across the card's top where there are two or more
 * (docs/design/design-v1-dice-pass.md 5.2). The first pick is the selected token
 * when it is theirs, so a bar's Roll lands on it, else their character, and
 * a pick lasts for the page. Other creatures are never offered, since the
 * server refuses them.
 */
/** Exported for its render test. */
export function PlayerOptions(props: { view: RoomState; selected: readonly string[] }) {
  const labels = useLabels();
  const me = useRoomView((s) => s.you?.memberId ?? "");
  const sceneId = useRoomView((s) => s.sceneId);
  const picked = useOption((s) => s.picked);
  const store = useOptionStore();
  const regionId = useId();
  const { view, selected } = props;
  const options = useMemo(() => playerCreatures(view, me, sceneId, (t) => displayName(t, labels), selected), [view, me, sceneId, labels, selected]);
  const current = currentPick(view, options, picked, selected);
  const loaded = useCreatureRolls(current?.creature ?? null);
  const cast = useOption((s) => s.cast);
  const { folds } = useDiceFolds();
  // An ask stays in reach with no creature to pick, as for a lent token off the players' scene (docs/design/design-v1-player-save-spell.md 3.2).
  if (!current) {
    return (
      <>
        <WaitingAsks view={view} pickedKey={null} blockDraws={false} />
        <CreatureCard>
          <Note>Your character's rolls show here once you play one.</Note>
        </CreatureCard>
      </>
    );
  }
  // The open block draws only with its creature's options, and under a row only while that row's group is open, so while they load, after a load failed, or with the group folded, its send shows above the card.
  const castRow = cast && cast.key === current.key && loaded.rolls ? castRowOf(loaded.rolls.named, cast) : undefined;
  const blockDraws = loaded.dice !== null && loaded.rolls !== null && !loaded.failed && (castRow === undefined || folds[foldKey(foldKind(view, current.creature), castRow.section)]);
  return (
    <>
      <WaitingAsks view={view} pickedKey={current.key} blockDraws={blockDraws} />
      <CreatureFrame
        loaded={loaded}
        creature={current.creature}
        tokenId={current.tokenId}
        name={current.name}
        regionId={regionId}
        tabs={options.length > 1 ? <CreatureTabs view={view} options={options} current={current} regionId={regionId} onPick={(key) => store.setState({ picked: key })} /> : null}
      />
    </>
  );
}

/** The creature a player's options show: the one picked on this page, else the selected token where it is theirs, else their first. */
function currentPick(view: RoomState, options: readonly Pickable[], picked: string | null, selected: readonly string[]): Pickable | undefined {
  const last = selected[selected.length - 1];
  const selectedKey = last !== undefined ? creatureKey(view, { tokenId: last }) : null;
  return options.find((o) => o.key === picked) ?? options.find((o) => o.key === selectedKey) ?? options[0];
}

/**
 * Whether the options end on a group's fold, so Recent rolls follows them
 * with no gap, as the groups follow each other (docs/design/design-v1-dice-pass.md
 * 6.1): several selected, or one creature whose options have loaded.
 * Ending on the creature card, with nobody selected or while the options
 * load, the panel's gap stays, as between the card and its first group.
 * Read from what RollOptions draws by, never measured from the page, so it
 * holds however the panel came to show the options, the group save page
 * before them included (DicePanel.tsx).
 */
export function useOptionsEndOnGroup(): boolean {
  const labels = useLabels();
  const role = useRoomView((s) => s.you?.role ?? null);
  const selected = useRoomView((s) => s.local.selectedIds);
  const view = useRoomView((s) => s.view);
  const me = useRoomView((s) => s.you?.memberId ?? "");
  const sceneId = useRoomView((s) => s.sceneId);
  const picked = useOption((s) => s.picked);
  const player = view !== null && role !== null && role !== "dm";
  const options = useMemo(() => (view && player ? playerCreatures(view, me, sceneId, (t) => displayName(t, labels), selected) : []), [view, player, me, sceneId, labels, selected]);
  const token = view && role === "dm" && selected.length === 1 ? view.tokens[selected[0]!] : undefined;
  const creature: ActorTarget | null = token ? { tokenId: token.id } : view && player ? (currentPick(view, options, picked, selected)?.creature ?? null) : null;
  const loaded = useCreatureRolls(creature);
  if (role === "dm" && selected.length > 1) return true;
  return creature !== null && loaded.dice !== null && loaded.rolls !== null && !loaded.failed;
}

/**
 * A player's creatures as tabs (5.2, 6.6): one Tab stop on the picked one,
 * Left and Right to the one beside, wrapping at the ends, and Home and End,
 * each picking as it moves. They sit above the options, which remount for
 * each pick, so focus stays on the tab just picked. Tabs, not pills, so
 * nothing here looks like Adv, Dis or Secret.
 */
function CreatureTabs(props: { view: RoomState; options: readonly Pickable[]; current: Pickable; regionId: string; onPick(key: string): void }) {
  const labels = useLabels();
  const { options, current } = props;
  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    const index = tabKeyIndex(e.key, options.indexOf(current), options.length);
    const next = index === null ? undefined : options[index];
    if (!next) return;
    e.preventDefault();
    props.onPick(next.key);
    e.currentTarget.querySelector<HTMLElement>(`[data-tab-key="${CSS.escape(next.key)}"]`)?.focus();
  };
  return (
    // No room at the strip's ends, so the first tab starts on the card's column, as its kind line does: each tab draws its focus ring inside itself, and its picture takes no ring the strip would clip.
    <ScrollStrip role="tablist" aria-label="Roll for" active={current.key} onKeyDown={onKey} gap={theme.space(4)} edge={0}>
      {options.map((o) => {
        const chosen = o.key === current.key;
        const look = creatureLook({ view: props.view, creature: o.creature, tokenId: o.tokenId, labels });
        return (
          <button
            key={o.key}
            type="button"
            role="tab"
            aria-selected={chosen}
            aria-controls={props.regionId}
            tabIndex={chosen ? 0 : -1}
            data-tab-key={o.key}
            data-active={chosen ? "true" : undefined}
            onClick={() => props.onPick(o.key)}
            style={{
              flex: "none",
              display: "flex",
              alignItems: "center",
              gap: theme.space(2),
              minHeight: theme.touch,
              padding: 0,
              background: "transparent",
              border: "none",
              outlineOffset: -theme.line.strong,
              // The line under the picked tab, and a clear one under the rest, so every tab is one height.
              borderBottom: `${theme.line.strong}px solid ${chosen ? theme.color.accent : "transparent"}`,
              color: chosen ? theme.color.text : theme.color.textMuted,
              fontFamily: theme.font.body,
              fontSize: theme.font.input,
              fontWeight: theme.weight.strong,
              whiteSpace: "nowrap",
              cursor: "pointer",
            }}
          >
            {look ? (
              <span aria-hidden style={{ display: "flex" }}>
                <ImagePreview image={look.picture.image} shape={look.picture.shape} aspect={look.picture.aspect} width={24} initials={look.picture.initials} />
              </span>
            ) : null}
            {o.name}
          </button>
        );
      })}
    </ScrollStrip>
  );
}

type Loaded = { dice: DiceView | null; rolls: CreatureRolls | null; failed: boolean };

/** A creature's view and rolls, with its SRD chunks loaded on first need: no rolls while one loads. */
function useCreatureRolls(creature: ActorTarget | null): Loaded {
  const creatures = useMemo(() => (creature ? [creature] : []), [creature]);
  const { dice, failed } = useDiceView(creatures);
  return { dice, rolls: dice && creature ? creatureRolls(dice, creature) : null, failed };
}

function CreatureOptions(props: { creature: ActorTarget; tokenId?: string | undefined; name: string }) {
  return <CreatureFrame loaded={useCreatureRolls(props.creature)} {...props} />;
}

/** Exported for its render test: the options of a creature whose rolls have loaded. */
export function OptionsList(props: { dice: DiceView; rolls: CreatureRolls; creature: ActorTarget; tokenId: string | undefined; name: string }) {
  return <CreatureFrame loaded={{ dice: props.dice, rolls: props.rolls, failed: false }} creature={props.creature} tokenId={props.tokenId} name={props.name} />;
}

/**
 * The region "Rolls for Thorn": the creature's card, then its groups
 * (docs/design/design-v1-dice-pass.md 5). The card's frame, header and tabs draw
 * here, at once, while the options load. What the loaded options hold
 * draws keyed by the creature, inside the card and under it, so a pick
 * starts each afresh while the tabs keep their focus.
 */
function CreatureFrame(props: { loaded: Loaded; creature: ActorTarget; tokenId?: string | undefined; name: string; tabs?: ReactNode; regionId?: string }) {
  const labels = useLabels();
  const view = useRoomView((s) => s.view);
  const { dice, rolls, failed } = props.loaded;
  const look = view ? creatureLook({ view, creature: props.creature, tokenId: props.tokenId, labels }) : null;
  const key = view ? creatureKey(view, props.creature) : "";
  const shown = !failed && dice !== null && rolls !== null ? { dice, rolls, creature: props.creature, tokenId: props.tokenId, name: props.name } : null;
  const tabbed = props.tabs !== undefined && props.tabs !== null;
  return (
    <section id={props.regionId} aria-label={`Rolls for ${props.name}`} style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: theme.space(2) }}>
      <CreatureCard pictures={tabbed || !look ? undefined : [look.picture]} badge={look?.badge ?? null} name={tabbed ? undefined : props.name} line={look?.line} tabs={props.tabs}>
        {failed ? <SrdLoadFailed what="The roll options" inline /> : shown ? <CardBody key={key} {...shown} /> : <Loading text="Loading the roll options…" />}
      </CreatureCard>
      {shown ? <OptionGroups key={key} {...shown} /> : null}
    </section>
  );
}

type Shown = { dice: DiceView; rolls: CreatureRolls; creature: ActorTarget; tokenId: string | undefined; name: string; card?: CardRolls };

/**
 * Rows drawn on a turn card rather than in the Dice panel (QOL audit Q1):
 * each shows its newest result under it, counting only rolls sent at or
 * after `after`, the room seq its turn started at, and throws no dice,
 * since the tray is the Dice panel's.
 */
type CardRolls = { after: number | undefined };

type Ctx = {
  dice: DiceView;
  rolls: CreatureRolls;
  creature: ActorTarget;
  tokenId: string | undefined;
  key: string;
  name: string;
  played: boolean;
  ask: boolean;
  blocked: string | null;
  /** The row a player's open ask for saves goes under, or null for the top of the options (docs/design/design-v1-player-save-spell.md 3.1). */
  castRow: string | null;
  /** The actor its uses and turn record are on: a token's own, or its character's. */
  actor: Actor | undefined;
  /** Its spent abilities, as room state (docs/design/design-v1-combat-controls.md 2.2). */
  marks: Marks;
  /** Its block's limited uses, null where this viewer reads no block of it. */
  uses: readonly LimitedUse[] | null;
  /** This viewer may spend its uses: the DM, or one who owns it (6). */
  spends: boolean;
  /** Drawn on a turn card, or null in the Dice panel (CardRolls). */
  card: CardRolls | null;
};

/** The character whose spells take a slot level here: the one the options are for, by its page or by a player's own token of it. */
function slotCaster(ctx: Ctx): Character | undefined {
  const { view, you } = ctx.dice;
  const character = view.characters[characterIdOfCreature(view, ctx.creature) ?? ""];
  return "characterId" in ctx.creature || (you.role === "player" && character !== undefined && ownsCharacter(you.memberId, character)) ? character : undefined;
}

/** What the card and the groups both read of a creature's options. */
function useCtx(props: Shown) {
  const { dice, rolls, creature } = props;
  const state = dice.view;
  const dm = dice.you.role === "dm";
  const key = creatureKey(state, creature);
  const token = props.tokenId !== undefined ? state.tokens[props.tokenId] : undefined;
  const characterId = "characterId" in creature ? creature.characterId : token && "ref" in token.actor ? token.actor.ref : undefined;
  const character = characterId !== undefined ? state.characters[characterId] : undefined;
  const played = dm && (token ? playersToken(state, token) : character !== undefined && character.ownerIds.some((id) => state.members[id]?.kind === "player"));
  const askOff = useOption((s) => s.askOff[key] === true);
  const blocked = useRollBlocked();
  const cast = useOption((s) => (s.cast?.key === key ? s.cast : null));
  const actor = token && "inline" in token.actor ? token.actor.inline : character?.actor;
  // Every named roll draws a row. A block opens under its roll's row, else under the spell's found by name. A roll with no row, as for an area whose spell has none or a row gone since, opens the block at the top (3.1), so an open block always draws for its creature while its group is open (WaitingAsks leaves its send to it then).
  const castRow = cast ? (castRowOf(rolls.named, cast)?.key ?? null) : null;
  const block = creatureBlock(dice, creature);
  const ctx: Ctx = {
    dice,
    rolls,
    creature,
    tokenId: props.tokenId,
    key,
    name: props.name,
    played,
    ask: played && !askOff,
    blocked,
    castRow,
    actor,
    marks: actor?.uses,
    uses: block ? limitedUses(block) : null,
    spends: spendsFor(state, dice.you, creature),
    card: props.card ?? null,
  };
  return { ctx, actor, character, askOff, cast };
}

/**
 * The card's own parts under its header (docs/design/design-v1-dice-pass.md 5.1),
 * none of which fold: why rolls are blocked, the Ask switch, the Death
 * Save while dying, what a creature without numbers needs, and Initiative,
 * which starts a fight.
 */
function CardBody(props: Shown) {
  const { ctx, actor, character, askOff } = useCtx(props);
  const store = useOptionStore();
  const openPcStats = useOpenPcStats();
  const { rolls, dice } = ctx;
  const numbers = rolls.numbers;
  const typed = parseBonus(useOption((s) => s.bonus[ctx.key] ?? ""));
  const init = rolls.initBonus;
  const dying = actor?.life === "dying";
  // A reminder shows under the roll it bears on, said once: what a death save's says, Initiative's line leaves out.
  const deathNotes = dying ? presetNotes([presetFor(dice, ctx.creature, { kind: "deathSave" }, { rolls })]) : [];
  const initNotes = presetNotes([presetFor(dice, ctx.creature, { kind: "initiative" }, { rolls })]).filter((note) => !deathNotes.includes(note));
  const initReminder = initNotes.length > 0 ? <Help>{joinSentences(initNotes)}</Help> : null;
  return (
    <>
      {ctx.blocked ? <Note tone="info">{ctx.blocked}</Note> : null}
      {ctx.played ? <Switch label={`Ask ${props.name} to roll saves and checks`} checked={!askOff} onChange={(on) => store.setState((s) => ({ askOff: { ...s.askOff, [ctx.key]: !on } }))} /> : null}
      {/* While dying, its death save is the one roll it makes, so it leads (W7B-P-19). */}
      {dying ? <DeathSaveCell ctx={ctx} bonus={init === null ? null : (numbers?.deathSave ?? 0)} /> : null}
      {deathNotes.length > 0 ? <Help>{joinSentences(deathNotes)}</Help> : null}
      {numbers ? null : (
        <BonusField
          ctx={ctx}
          typed={typed}
          addBlock={character && actor?.srdId === undefined && init !== null && editsPcStats(dice.you, character) ? () => openPcStats(character.id) : null}
        />
      )}
      {init !== null ? (
        <>
          <InitiativeCell ctx={ctx} bonus={init} bonusText={signedText(init)} />
          {initReminder}
        </>
      ) : numbers ? null : (
        <>
          {/* With no known bonus it rolls by the one typed, and waits for it. */}
          <InitiativeCell ctx={{ ...ctx, blocked: ctx.blocked ?? typedTap("roll", typed).waits }} bonus={typed?.ok ? typed.bonus : 0} bonusText={typed?.ok ? d20Text(typed.bonus) : "d20"} />
          {initReminder}
        </>
      )}
    </>
  );
}

/**
 * A folded line whose saves and skills name their level to a screen reader and draw nothing (D-261031-290):
 * a frame belongs where dice roll, and this line only previews. Cut only between whole parts. Nothing to say leaves no line.
 */
function markedSummary(ctx: Ctx, parts: readonly SummaryPart[]): ReactNode {
  if (parts.length === 0) return "";
  return (
    <WholeParts
      words={parts.map((part) => part.join + part.lead + part.name + part.rest).join("")}
      parts={parts.map((part) => ({
        join: part.join,
        node: (
          <>
            {part.lead}
            <SummaryName level={marksTest(part.test) ? creatureProficiency(ctx.dice, ctx.creature, part.test) : null} name={part.name} />
            {part.rest}
          </>
        ),
      }))}
    />
  );
}

/** A folded line's part name: plain text, with the hidden marker that says "Proficient" or "Expertise" to a screen reader, and none for a part that names no test. */
function SummaryName(props: { level: Proficiency | null; name: string }) {
  if (props.level === null) return <>{props.name}</>;
  return <ProficiencyLabel level={props.level} bare>{props.name}</ProficiencyLabel>;
}

/**
 * The groups under the card (docs/design/design-v1-dice-pass.md 6.1), in the
 * order players know, each folding as this device last left it for this
 * kind of creature (6.3). What newly waits in a group opens it once, on the
 * render that first sees it (6.4), and a folded group's line leads with
 * what still waits there.
 */
function OptionGroups(props: Shown) {
  const { ctx, cast } = useCtx(props);
  const { fold, store: folds } = useDiceFolds();
  const { dice, rolls, creature } = ctx;
  const state = dice.view;
  const kind = foldKind(state, creature);
  const tracker = useCastTracker();
  const castPhase = cast?.sent !== undefined ? phaseOf(tracker.state(cast.sent), state.casts[cast.sent] !== undefined) : null;
  const asks = groupAsks({ state, creature, named: rolls.named, cast, castPhase });
  // In render, not an effect, so a group that newly holds an ask never draws folded first.
  openForAsks(folds, kind, asks);
  const groupFold = (group: CreatureGroup) => fold(foldKey(kind, group));
  const numbers = rolls.numbers;
  const levelsKnown = creatureLevelsKnown(dice, creature);
  const typed = parseBonus(useOption((s) => s.bonus[ctx.key] ?? ""));
  const named = rolls.named.filter((r) => r.section !== "spells");
  const spells = rolls.named.filter((r) => r.section === "spells");

  // The effects that bear on a group's rolls, named once in its label rather than under each of its buttons.
  const presetOf = (test: D20Test) => presetFor(dice, creature, test, { rolls });
  const noteOf = (tests: readonly D20Test[]) => groupNote(tests.map(presetOf));
  const asksNote = ctx.ask ? `asks ${props.name}` : "";
  const saveTests = ABILITY_KEYS.map((a): D20Test => ({ kind: "save", ability: a }));
  const checkTests = ABILITY_KEYS.map((a): D20Test => ({ kind: "check", ability: a }));
  const saveNote = [asksNote, noteOf(saveTests)].filter(Boolean).join(". ");
  const checkNote = [asksNote, noteOf(checkTests)].filter(Boolean).join(". ");
  const saveCommon = commonTags(saveTests.map(presetOf));
  const checkCommon = commonTags(checkTests.map(presetOf));
  // An attacks group says what bears on all its attacks, what only some weapons bring (strong wind's on a bow), and their reminders.
  const attacksOf = (rolls: readonly NamedRoll[]) => rolls.filter((r) => r.attack !== undefined).map((r) => ({ name: r.name, preset: presetOf(attackTest(r)) }));
  const spellAttack = presetOf({ kind: "attack", spell: true });
  const spellNote = attacksLine(spellAttack, [...(numbers?.spellAttack !== undefined ? [{ name: "Spell attack", preset: spellAttack }] : []), ...attacksOf(spells)]);
  const sharedNote = [...new Set([saveNote, checkNote].flatMap((n) => n.split(". ")).filter(Boolean))].join(". ");
  // What a group's rolls remind of shows under its name before a tap, each said once (WXB-R2-3), as an attacks group's line does.
  const skillTests = SKILL_KEYS.map((s): D20Test => ({ kind: "check", ability: SKILLS[s].ability, skill: s }));
  const reminders = (tests: readonly D20Test[]) => {
    const notes = presetNotes(tests.map(presetOf));
    return notes.length > 0 ? <Help>{joinSentences(notes)}</Help> : null;
  };

  return (
    <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr)" }}>
      {cast && ctx.castRow === null ? (
        <div style={{ paddingBottom: theme.space(2) }}>
          <RowCast dice={dice} creatureKey={ctx.key} creature={creature} name={props.name} blocked={ctx.blocked} named={null} rowSlot={null} blockHere />
        </div>
      ) : null}
      {/* An area spell with no row of its own offers its slot here, under the creature's options (D-261127-403). */}
      <SlotOffers creatureKey={ctx.key} others={spells.map((r) => r.name)} />
      <Group label="Saves and checks" search="dice.saves" {...groupFold("saves")} summary={markedSummary(ctx, foldSummaryParts({ group: "saves", note: sharedNote, saves: numbers ? Object.fromEntries(ABILITY_KEYS.map((a) => [a, numbers.abilities[a].save])) : null }, asks.saves))}>
        {reminders([...saveTests, ...checkTests])}
        <Grid label="Saves" note={numbers ? saveNote : undefined}>
          {ABILITY_KEYS.map((a) =>
            !numbers ? (
              <D20Cell key={a} ctx={ctx} test={{ kind: "save", ability: a }} bonus={0} unknown={{ typed }} text={typedText(ABILITY_SHORT[a], typed)} />
            ) : (
              <D20Cell key={a} ctx={ctx} test={{ kind: "save", ability: a }} bonus={numbers.abilities[a].save} text={`${ABILITY_SHORT[a]} ${signedText(numbers.abilities[a].save)}`} common={saveCommon} />
            ),
          )}
        </Grid>
        <Grid label="Checks" note={numbers ? checkNote : undefined}>
          {ABILITY_KEYS.map((a) => {
            if (!numbers) return <D20Cell key={a} ctx={ctx} test={{ kind: "check", ability: a }} bonus={0} unknown={{ typed }} text={typedText(ABILITY_SHORT[a], typed)} />;
            const bonus = bonusFor(numbers, { kind: "check", ability: a }) ?? 0;
            return <D20Cell key={a} ctx={ctx} test={{ kind: "check", ability: a }} bonus={bonus} text={`${ABILITY_SHORT[a]} ${signedText(bonus)}`} common={checkCommon} />;
          })}
        </Grid>
      </Group>
      <Group
        label="Skills"
        search="dice.skills"
        {...groupFold("skills")}
        summary={markedSummary(
          ctx,
          foldSummaryParts(
            {
              group: "skills",
              skills: numbers
                ? SKILL_KEYS.map((s) => ({
                    key: s,
                    name: SKILLS[s].name,
                    bonus: bonusFor(numbers, { kind: "check", ability: SKILLS[s].ability, skill: s }) ?? 0,
                    check: bonusFor(numbers, { kind: "check", ability: SKILLS[s].ability }) ?? 0,
                    ...(levelsKnown ? { level: creatureProficiency(dice, creature, { kind: "check", ability: SKILLS[s].ability, skill: s }) } : {}),
                  }))
                : [],
            },
            asks.skills,
          ),
        )}
      >
        {reminders(skillTests)}
        {/* Room for Animal Handling, its bonus and the busy mark at the cell's 14 px type. */}
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(min(100%, 200px), 1fr))", gridAutoRows: "1fr", gap: theme.space(1) }}>
          {SKILL_KEYS.map((s: SkillKey) => {
            const ability: AbilityKey = SKILLS[s].ability;
            if (!numbers) return <D20Cell key={s} ctx={ctx} test={{ kind: "check", ability, skill: s }} bonus={0} unknown={{ typed }} text={typedText(SKILLS[s].name, typed)} />;
            const bonus = bonusFor(numbers, { kind: "check", ability, skill: s }) ?? 0;
            return <D20Cell key={s} ctx={ctx} test={{ kind: "check", ability, skill: s }} bonus={bonus} text={`${SKILLS[s].name} ${signedText(bonus)}`} common={checkCommon} />;
          })}
        </div>
      </Group>
      {ACTION_SECTIONS.map(([section, title]) => {
        const these = named.filter((r) => r.section === section);
        const multiattack = section === "actions" ? rolls.multiattack : null;
        if (these.length === 0 && multiattack === null) return null;
        const attacks = attacksOf(these);
        const note = joinSentences([attacks.length > 0 ? attacksLine(presetOf({ kind: "attack" }), attacks) : "", multiattack !== null ? `Multiattack. ${multiattack}` : ""]);
        return (
          <Group key={section} label={title} {...groupFold(section)} summary={foldSummary({ group: "rows", rows: these.map((r) => ({ name: r.name, used: markOf(ctx.marks, r.key, "recharge") !== undefined })) }, asks[section])}>
            <div role="group" aria-label={title} style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr)" }}>
              {note ? <Help style={{ paddingBottom: theme.space(2) }}>{note}</Help> : null}
              {these.map((r) => (
                <NamedRow key={r.key} ctx={ctx} named={r} />
              ))}
            </div>
          </Group>
        );
      })}
      {numbers?.spellAttack !== undefined || numbers?.spellDc !== undefined || spells.length > 0 ? (
        <Group label="Spells" {...groupFold("spells")} summary={foldSummary({ group: "spells", dc: numbers?.spellDc, attack: numbers?.spellAttack, count: spells.length }, asks.spells)}>
          <div role="group" aria-label="Spells" style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr)" }}>
            {numbers?.spellDc !== undefined || spellNote ? (
              <Help style={{ paddingBottom: theme.space(2) }}>{joinSentences([numbers?.spellDc !== undefined ? `Save DC ${numbers.spellDc}` : "", spellNote])}</Help>
            ) : null}
            {numbers?.spellAttack !== undefined ? (
              <div style={{ ...ROW, gridTemplateColumns: "repeat(3, minmax(0, 1fr))", display: "grid", gap: theme.space(1) }}>
                <div style={{ gridColumn: "span 2" }}>
                  <D20Cell ctx={ctx} test={{ kind: "attack", spell: true }} bonus={numbers.spellAttack} text={`Spell attack ${signedText(numbers.spellAttack)}`} label="Spell attack" />
                </div>
              </div>
            ) : null}
            {spellLevels(spells).map((level) => (
              <div key={level.label ?? "all"} style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr)" }}>
                {level.label ? <h4 style={{ margin: 0, ...ROW, ...sectionLabelLook() }}>{level.label}</h4> : null}
                {level.rows.map((r) => (
                  <NamedRow key={r.key} ctx={ctx} named={r} />
                ))}
              </div>
            ))}
          </div>
        </Group>
      ) : null}
    </div>
  );
}

/**
 * What a creature whose numbers this viewer lacks needs before a roll
 * (docs/design/design-v1-pc-stats.md 4.2): why no bonus shows, Add a stat block
 * where the viewer may, and the one Bonus field every save, check, skill
 * and Initiative here rolls by. It stands in the card, above the groups
 * that fold, so its text lives in the option store.
 */
function BonusField(props: { ctx: Ctx; typed: TypedBonus; addBlock: (() => void) | null }) {
  const { ctx, typed } = props;
  const store = useOptionStore();
  const text = useOption((s) => s.bonus[ctx.key] ?? "");
  const hidden = ctx.rolls.initBonus === null;
  const state = ctx.dice.view;
  const dm = ctx.dice.you.role === "dm";
  // The field shows where some tap rolls here. A DM's Ask on a player's creature needs none, its initiative aside.
  const rollsHere =
    hidden || TESTS.some((test) => routeOf({ state, creature: ctx.creature, test, dm, played: ctx.played, ask: ctx.ask }).kind !== "ask");
  return (
    <>
      <Note>{noNumbersNote({ name: ctx.name, hidden, rollsHere })}</Note>
      {props.addBlock ? (
        <div>
          <SmallButton wrap onClick={props.addBlock}>
            Add a stat block
          </SmallButton>
        </div>
      ) : null}
      {rollsHere ? (
        <>
          <label style={{ display: "flex", alignItems: "center", gap: theme.space(2), fontWeight: theme.weight.strong }}>
            Bonus
            <Input
              data-number=""
              value={text}
              placeholder="+0"
              enterKeyHint="done"
              autoComplete="off"
              maxLength={3}
              error={typed?.ok === false}
              onChange={(e) => {
                const next = e.target.value;
                store.setState((s) => ({ bonus: { ...s.bonus, [ctx.key]: next } }));
              }}
              style={{ width: 88, flex: "none", textAlign: "center" }}
            />
          </label>
          {typed?.ok === false ? <Note tone="error">{typed.error}</Note> : null}
        </>
      ) : null}
    </>
  );
}

/**
 * A block's named rolls under the heading of the section they come from, so
 * a dragon's legendary Fiery Rays never reads as an action of its own turn
 * (W7B-P-14). Spells have their own group below.
 */
const ACTION_SECTIONS: readonly (readonly [Exclude<NamedRoll["section"], "spells">, string])[] = [
  ["traits", "Traits"],
  ["actions", "Actions"],
  ["bonusActions", "Bonus Actions"],
  ["reactions", "Reactions"],
  ["legendaryActions", "Legendary Actions"],
];

/**
 * A grid's label in the panel's one label look (docs/design/design-v1-dice-ui.md 3.2), with what bears on all of its
 * rolls after it on the same line, wrapping under it where the line is full: "SAVES  +1d4: Blessed". An h4
 * under its group's h3, as in the token panel (docs/design/design-v1-dice-pass.md 6.6).
 */
function GroupLabel(props: { children: ReactNode; note?: string | undefined }) {
  return (
    // The section label marker sits on the row, so a note that wraps under the h4 counts as label (e2e/helpers/spacing.ts).
    <div data-section-label="" style={{ display: "flex", flexWrap: "wrap", alignItems: "baseline", columnGap: theme.space(2), rowGap: 0, paddingBottom: theme.space(2) }}>
      <h4 style={{ margin: 0, ...sectionLabelLook() }}>{props.children}</h4>
      {props.note ? <span style={{ fontSize: theme.font.small, color: theme.color.textMuted, minWidth: 0 }}>{props.note}</span> : null}
    </div>
  );
}

/** The option buttons' outline (OptionCell), which a row's other actions share (docs/design/design-v1-dice-pass.md 7.3). */
const OPTION_OUTLINE = `${theme.line.border}px solid ${theme.color.controlBorder}`;

/**
 * One part of a named row's controls line, grown to share each line it
 * stands on at every size (docs/design/design-v1-dice-pass.md 7.2), so Hunter's
 * Mark or a slot stepper never stands alone at the end of a wrapped line.
 * A grid, so the control inside stretches to the part's width. The row's
 * own option cells grow by themselves (OptionCell `fill`), and this holds
 * what takes no such style: a chip, a stepper, another file's button.
 */
function Fill(props: { children: ReactNode }) {
  return <span style={{ display: "grid", flex: "1 1 auto", minWidth: 0 }}>{props.children}</span>;
}

/** A named roll's rows sit between 1 px lines with `space(2)` above and below (3.2). */
const ROW = { paddingBlock: theme.space(2), borderTop: `${theme.line.border}px solid ${theme.color.border}` } as const;

function Grid(props: { label: string; note?: string; children: ReactNode }) {
  return (
    <div role="group" aria-label={props.label} style={{ display: "grid" }}>
      <GroupLabel note={props.note || undefined}>{props.label}</GroupLabel>
      {/* Rows of one height, so a cell whose tag wraps under its words at 130% never leaves its neighbors in the next row shorter. */}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(3, minmax(0, 1fr))", gridAutoRows: "1fr", gap: theme.space(1) }}>{props.children}</div>
    </div>
  );
}

/**
 * One option: a 44 px button on one line, its words and a short tag for its preset ("Dis", "+1d4"), busy
 * until its line lands. Its result shows in the panel's newest-roll line at the top (the project owner,
 * 2026-10-17: "it should just be in the header"), so a row never grows when a roll lands.
 */
function OptionCell(props: { text: string; level?: Proficiency | undefined; tag?: string | undefined; name: string; title?: string; creature?: ActorTarget; row: string; disabled: string | null; onTap(override?: RollModeOverride): void; mode?: RollModeCapability; source?: string; valid?(): boolean; pressed?: boolean; grow?: boolean; fill?: boolean; nowrap?: boolean; turnWait?: { waits: boolean; shown: boolean } }) {
  const { waiting: rolling } = useRowResult(props.row);
  // A cell that sends the turn's record waits with a turn change on its way, busy to a reader at once and its mark after the shared delay.
  const waiting = rolling || props.turnWait?.waits === true;
  const marked = rolling || props.turnWait?.shown === true;
  const dm = useRoomView((s) => s.you?.role === "dm");
  // Its roll is for this creature, whose Secret start the panel reads as it rolls.
  const manual = useRollPresses(props.creature ? [props.creature] : []);
  const menu = useRollModeMenu({ source: props.source ?? JSON.stringify([props.row, props.name, props.text, props.tag]), name: props.name, title: props.title, capability: props.mode ? { ...props.mode, manual } : { d20: false, visibility: "creature" }, disabled: waiting || props.disabled !== null, dm, valid: props.valid, onTap: () => props.onTap(), onRoll: props.onTap });
  const { tooltipHold: _hold, ...events } = menu.buttonProps;
  return (
    <>
    <button
      {...events}
      type="button"
      aria-label={nameShowing(props.tag ? `${props.text} ${props.tag}` : props.text, props.name)}
      aria-busy={waiting ? true : undefined}
      {...markedBy(props.level, "box")}
      disabled={props.disabled !== null}
      title={props.disabled ?? props.name}
      style={{
        minHeight: theme.touch,
        padding: `0 ${theme.space(3)}px`,
        display: "flex",
        // The words never cut: a tag with no room beside them goes under them, and the button grows a line.
        flexWrap: "wrap",
        alignItems: "center",
        alignContent: "center",
        // In a row's controls line the cell grows with its line, and its words stay in its middle (docs/design/design-v1-dice-pass.md 7.2).
        justifyContent: props.fill ? "center" : "space-between",
        columnGap: theme.space(1),
        rowGap: 0,
        // A named row's cell keeps its own width, and wraps its words rather than run past the panel's edge.
        flex: props.grow || props.fill ? "1 1 auto" : "0 1 auto",
        maxWidth: "100%",
        borderRadius: theme.radius.md,
        border: OPTION_OUTLINE,
        background: theme.color.surfaceRaised,
        // A save or skill's level shows on the cell's own border (D-261030-527), so its words stay where they were.
        ...proficiencyBox(props.level, theme.color.surfaceRaised),
        color: props.disabled !== null ? theme.color.textDisabled : theme.color.text,
        fontFamily: theme.font.body,
        cursor: props.disabled !== null || waiting ? "default" : "pointer",
        minWidth: 0,
        width: props.grow === false || props.fill ? undefined : "100%",
        ...menu.pressStyle,
      }}
    >
      {/* Skills keep their names whole in wider columns. Other options may wrap inside the cell. */}
      <span style={{ minWidth: 0, fontSize: theme.font.body14, fontWeight: theme.weight.strong, textAlign: props.fill ? "center" : "left", overflowWrap: "anywhere", whiteSpace: props.nowrap ? "nowrap" : undefined }}>
        <MarkedName text={props.text} level={props.level} />
        {marked ? "…" : null}
      </span>
      {/* A space between the two, which a flex row does not draw, so the words stay words to a reader of the page's text. */}
      {props.tag ? " " : null}
      {props.tag ? <span style={{ flex: "none", fontSize: theme.font.tiny, fontWeight: theme.weight.strong, color: theme.color.textMuted, whiteSpace: "nowrap" }}>{props.tag}</span> : null}
    </button>
    {menu.menu}
    </>
  );
}

/** "DEX +7", "Sleight of Hand d20": a cell's words, the name before its bonus naming its level. The cell's border draws the mark. */
function MarkedName(props: { text: string; level: Proficiency | undefined }) {
  const at = props.text.lastIndexOf(" ");
  if (props.level === undefined || at <= 0) return <>{props.text}</>;
  return (
    <>
      <ProficiencyLabel level={props.level} bare>{props.text.slice(0, at)}</ProficiencyLabel>
      {props.text.slice(at)}
    </>
  );
}

/**
 * A save, check, skill or attack button: its bonus, its preset in words, and
 * where its tap goes. With `unknown` the creature has no numbers here, and
 * the tap goes by the bonus typed (options.ts typedTap).
 */
function D20Cell(props: { ctx: Ctx; test: D20Test; bonus: number; unknown?: { typed: TypedBonus }; text: string; label?: string; critOn?: 18 | 19; rowKey?: string; grow?: boolean; fill?: boolean; common?: readonly string[]; contextVersion?: string }) {
  const { ctx, test } = props;
  const option = useRollOption(ctx.card ? undefined : "dice");
  const liveRoom = useRoomStore();
  const route = routeOf({ state: ctx.dice.view, creature: ctx.creature, test, dm: ctx.dice.you.role === "dm", played: ctx.played, ask: ctx.ask });
  const sourceRoute = route.kind === "answer" ? [route.kind, requestRollSource(route.request, route.target), route.choice] : route;
  const tap = props.unknown ? typedTap(route.kind, props.unknown.typed) : { bonus: props.bonus, waits: null };
  // An answer rolls the request's own test, with its `spell`, so the button shows the preset its tap sends.
  const presetOf = (t: D20Test) => presetFor(ctx.dice, ctx.creature, t, { rolls: ctx.rolls });
  const preset = presetOf(routedTest(route, test));
  const row = `${ctx.key}|${props.rowKey ?? JSON.stringify(test)}`;
  const label = props.label ?? testLabel(test);
  const words = presetWords(preset);
  const how = route.kind === "answer" ? "answers the DM's request" : route.kind === "ask" ? "asks the player" : "";
  // What bears on every attack of its group, a condition's, its group's line says, so the button shows only what its own weapon brings, as strong wind's Disadvantage on a bow.
  const said = test.kind === "attack" ? presetTag(presetOf(test.spell ? { kind: "attack", spell: true } : { kind: "attack" })).split(" ") : (props.common ?? []);
  const own = presetTag(preset)
    .split(" ")
    .filter((part) => part && !said.includes(part));
  const tag = [route.kind === "answer" ? "Asked" : "", ...own].filter(Boolean).join(" ");
  const level = marksTest(test) ? creatureProficiency(ctx.dice, ctx.creature, test) : undefined;
  return (
    <OptionCell
      creature={ctx.creature}
      mode={route.kind === "ask" ? undefined : { d20: true, visibility: route.kind === "answer" ? "request" : "selectable" }}
      source={JSON.stringify([row, sourceRoute, test, tap, preset, ctx.creature, ctx.ask, props.contextVersion])}
      valid={() => {
        const now = liveRoom.getState();
        return now.view !== null && now.connection === "open" && JSON.stringify(routeOf({ state: now.view, creature: ctx.creature, test, dm: ctx.dice.you.role === "dm", played: ctx.played, ask: ctx.ask })) === JSON.stringify(route);
      }}
      text={props.text}
      level={level}
      nowrap={test.kind === "check" && test.skill !== undefined}
      tag={tag || undefined}
      name={[`${label}${level ? spokenProficiency(level) : ""}`, how, words].filter(Boolean).join(", ")}
      row={row}
      disabled={ctx.blocked ?? tap.waits}
      grow={props.grow}
      fill={props.fill}
      onTap={(override) =>
        option.d20({
          override,
          creature: ctx.creature,
          test,
          bonus: tap.bonus,
          ...(props.unknown ? { typed: true } : {}),
          preset,
          presetOf,
          label,
          row,
          played: ctx.played,
          ask: ctx.ask,
          ...(ctx.tokenId ? { tokenId: ctx.tokenId } : {}),
          ...(props.critOn ? { critOn: props.critOn } : {}),
        })
      }
    />
  );
}

/** Every save, check and skill a creature lists, for whether any tap of one rolls here. */
const TESTS: readonly D20Test[] = [
  ...ABILITY_KEYS.map((ability): D20Test => ({ kind: "save", ability })),
  ...ABILITY_KEYS.map((ability): D20Test => ({ kind: "check", ability })),
  ...SKILL_KEYS.map((skill): D20Test => ({ kind: "check", ability: SKILLS[skill].ability, skill })),
];

/**
 * Initiative (4.2, 4.3): "Initiative +2" with what its tap does to the
 * tracker as its tag ("sets row", "replaces 15 · −4"), across the card
 * (docs/design/design-v1-dice-pass.md 5.1), and a monster in a room that uses
 * scores "Score 12" beside "Roll instead". The value is written only to a row that still holds what
 * it held at the tap, by the room's listener, so the cell may close first.
 */
function InitiativeCell(props: { ctx: Ctx; bonus: number; bonusText: string }) {
  const { ctx } = props;
  const option = useRollOption("dice");
  const watch = useWatchInitiative();
  const row = `${ctx.key}|initiative`;
  const landed = useRowResult(row);
  const changed = useInitiativeChanged(landed.tag);
  const state = ctx.dice.view;
  const entry = initiativeRow(state, ctx.dice.you, ctx.creature);
  const dm = ctx.dice.you.role === "dm";
  // A score set without a roll is a typed value to the server, which a player's room may have off (shared/permissions.ts playersTypeTotals).
  const score = entry && (dm || playersTypeTotals(state.meta.settings)) ? scoreOf(state, entry, ctx.dice.you.memberId) : null;
  const test: D20Test = { kind: "initiative" };
  const preset = presetFor(ctx.dice, ctx.creature, test, { rolls: ctx.rolls });
  const roll = (override?: RollModeOverride) => {
    const sent = option.d20({ override, creature: ctx.creature, test, bonus: props.bonus, preset, label: "Initiative", row, played: false, ask: false });
    if (sent !== null && sent !== "asked" && entry) watch(sent, entry.id);
  };
  const bonus = props.bonusText;
  const scored = score !== null && entry !== undefined;
  const does = scored ? "replaces the score" : entry ? (entry.value === null ? "sets its row" : `replaces ${entry.value}`) : "";
  const tag = initiativeTag(scored ? null : (entry ?? null), preset);
  const text = scored ? "Roll instead" : `Initiative ${bonus}`;
  return (
    <div style={{ display: "grid", gap: theme.space(1) }}>
      <div style={{ display: "grid", gridTemplateColumns: scored ? "repeat(2, minmax(0, 1fr))" : "minmax(0, 1fr)", gap: theme.space(1) }}>
        {scored ? (
          <SmallButton wrap disabled={ctx.blocked !== null} onClick={() => option.setInitiative(entry.id, score, dm)} label={`Score ${score}, sets its row`}>
            {`Score ${score}`}
          </SmallButton>
        ) : null}
        <div style={{ minWidth: 0 }}>
          <OptionCell
            creature={ctx.creature}
            mode={{ d20: true, visibility: "selectable" }}
            source={JSON.stringify([row, entry, props.bonus, preset])}
            text={text}
            tag={tag || undefined}
            name={[scored ? "Initiative" : text, does, presetWords(preset)].filter(Boolean).join(", ")}
            row={row}
            disabled={ctx.blocked}
            onTap={roll}
          />
        </div>
      </div>
      {changed ? <Note>{changed}</Note> : null}
    </div>
  );
}

/**
 * The death save, rolled by the server with the creature's own numbers. Where this viewer holds none of them its bonus goes unsaid.
 * While its turn's death save is open it settles it, as every death save Roll does, and it waits while this device shows the
 * creature's Regeneration open (docs/design/design-v1-combat-controls.md 2.3).
 */
function DeathSaveCell(props: { ctx: Ctx; bonus: number | null }) {
  const { ctx } = props;
  const option = useRollOption("dice");
  const waits = useDeathSaveWaits(ctx.creature);
  const turnWait = useTurnWait();
  const test: D20Test = { kind: "deathSave" };
  const preset = presetFor(ctx.dice, ctx.creature, test, { rolls: ctx.rolls });
  const row = `deathSave:${"tokenId" in ctx.creature ? ctx.creature.tokenId : ctx.creature.characterId}`;
  // Across the card, above Initiative (docs/design/design-v1-dice-pass.md 5.1).
  return (
    <OptionCell
      creature={ctx.creature}
      mode={{ d20: true, visibility: "creature" }}
      source={JSON.stringify([row, ctx.creature, preset, ctx.actor?.deathSaves, ctx.dice.view.encounter?.round])}
      text={props.bonus === null ? "Death Save" : `Death Save ${signedText(props.bonus)}`}
      tag={presetTag(preset) || undefined}
      name={["Death Save", presetWords(preset)].filter(Boolean).join(", ")}
      row={row}
      disabled={ctx.blocked ?? (waits ? WAITS_FOR_REGENERATION : null)}
      turnWait={turnWait}
      onTap={(override) => option.deathSave(ctx.creature, preset, row, openRecord(ctx.dice.view.encounter, ctx.actor, "deathSave", turnWait.waits), override)}
    />
  );
}

/**
 * A row's own use ops (docs/design/design-v1-combat-controls.md 6): Used and an
 * X/Day ability's Use, each busy while its op is out and deaf to a second
 * tap, and a refusal said on the row, where it was tapped.
 */
function useRowUse() {
  const actions = useRoomActions();
  const [sent, setSent] = useState<{ what: string; n: number } | null>(null);
  const pending = useAnyPending(sent === null ? [] : [sent.n]);
  const [status, setStatus] = useState<{ text: string; refused: boolean } | null>(null);
  return {
    busy: pending ? (sent?.what ?? null) : null,
    status,
    send(what: string, op: ClientOp) {
      if (pending) return;
      const n = actions.dispatch(op, { quiet: true, onAnswer: (answer, refusal) => setStatus(answer === "refused" ? { text: reasonText(refusal), refused: true } : null) });
      if (n === null) setStatus({ text: "That could not be sent.", refused: true });
      else {
        setSent({ what, n });
        setStatus(null);
      }
    },
    /** Why a control that is off cannot act now, for a touch that never hears its described reason, as the uses list says it (combat/CombatUses.tsx). */
    why(text: string) {
      setStatus({ text, refused: false });
    },
    /** A roll's mark of a recharge it went with (markOnRoll): never a refusal to show, so nothing waits on it. */
    mark(op: ClientOp) {
      actions.dispatch(op, { quiet: true });
    },
  };
}

/**
 * One named roll (4.2), in two lines (docs/design/design-v1-dice-ui.md 4.3): its
 * header, the name with its uses and recharge, Used, and its numbers as a
 * stat block reads them ("+6 to hit, 1d8+3 Slashing", "DC 14 DEX, 2d8
 * Radiant"), then one line of controls that wraps only where the panel is
 * too narrow: Attack, Damage, Critical, each rider, Heal, a plain roll, a
 * group save, Recharge and a spell's slot level.
 *
 * Used and an X/Day ability's count are room state (docs/design/design-v1-combat-controls.md
 * 6): Used marks a recharge used or ready, Use spends one X/Day use, and a
 * roll that spends a recharge marks it only where this row shows it ready.
 * A roll never spends an X/Day use, since a reroll is not a second use.
 */
function NamedRow(props: { ctx: Ctx; named: NamedRoll }) {
  const { ctx } = props;
  const option = useRollOption(ctx.card ? undefined : "dice");
  const store = useOptionStore();
  const rowKey = `${ctx.key}|${props.named.key}`;
  const critRule = useRoomView((s) => critRuleOf(s.view?.meta.settings ?? {}));
  const riders = useOption((s) => s.riders[rowKey]);
  const slotPicked = useOption((s) => s.slots[rowKey]);
  const rowUse = useRowUse();
  const turnWait = useTurnWait();
  const noneId = useId();
  const character = slotCaster(ctx);
  const slots = character && props.named.section === "spells" ? pcSlots(character, props.named.key) : null;
  // Where Pact Magic is the only pool that covers the spell, its level starts at the Pact level (docs/design/design-v1-slots.md 3.2, D-261127-401).
  const slot = slots ? Math.max(slots.from, Math.min(9, slotPicked ?? pactStart(character?.classes, slots.from) ?? slots.from)) : null;
  const named = slots && slot !== null ? slots.at(slot) : props.named;
  // An attack known by its name alone could be of either of two weapons whose names a roll's label cuts to the same.
  const nameKey = namedAttackKey(ctx.key, props.named.name);
  const twin = ctx.rolls.named.some((r) => r.attack !== undefined && r.key !== props.named.key && namedAttackKey(ctx.key, r.name) === nameKey);
  const { on: crit, press: pressCrit, take: takeCrit } = useRowCritical({ key: rowKey, attack: attackRow(ctx.key, props.named.key), named: twin ? null : nameKey });
  const on = useMemo(() => new Set(riders ?? []), [riders]);
  const rechargeUse = ctx.spends ? rechargeUseOf(props.named, ctx.uses) : null;
  const used = rechargeUse !== null && markOf(ctx.marks, rechargeUse.key, "recharge") !== undefined;
  const dayUse = ctx.spends ? dayUseOf(props.named, ctx.uses) : null;
  const day = dayUse && props.named.uses !== undefined ? dayCount(props.named.uses, dayUse, markOf(ctx.marks, dayUse.key, "day")) : null;
  /** Marks the row's recharge used after a roll that spends it, hidden from players after a secret roll (8). */
  const markRecharge = (quiet: boolean) => {
    const use = markOnRoll(rechargeUse, ctx.marks);
    if (use) rowUse.mark(abilityOp(ctx.creature, use, { ifReady: true, quiet }));
  };
  const toggleRider = (i: number) =>
    store.setState((s) => {
      const list = s.riders[rowKey] ?? [];
      return { riders: { ...s.riders, [rowKey]: list.includes(i) ? list.filter((x) => x !== i) : [...list, i] } };
    });

  const recharge = named.recharge === undefined ? null : named.recharge === 6 ? "Recharge 6" : `Recharge ${named.recharge}–6`;
  const meta = [day?.text ?? named.uses ?? null, recharge].filter(Boolean).join(", ");
  const summary = rowSummary(named);
  const damageRow = `${rowKey}|damage`;
  const healRow = `${rowKey}|heal`;
  const diceRow = `${rowKey}|dice`;
  // The combat uses' Roll recharge rolls on this row too, so each shows the other's roll (combat/CombatUses.tsx).
  const rechargeRow = `${rowKey}|recharge`;
  // Only an attack roll scores a Critical Hit (SRD 5.2.1), so a save action's damage, such as Fire Breath's, never doubles (W7B-P-13).
  const canCrit = named.attack !== undefined;
  const hasDamage = named.damage.length > 0;
  const player = ctx.dice.you.role === "player";
  const askRef = useRef<HTMLButtonElement>(null);
  return (
    <div style={{ ...ROW, display: "grid", gap: theme.space(1) }}>
      <div style={{ display: "flex", alignItems: "center", gap: theme.space(2) }}>
        {/*
         * One run of text: the name, then its uses and numbers after it on the same line, wrapping as words where the name is long.
         * Its own type is the numbers' smaller size, so a wrapped line of numbers alone is as tall as its words. At the panel's 16 px
         * that line stood taller than its words, which sat high in the box the Used chip is centered on, 1.1 px off at 200%.
         */}
        <div style={{ flex: 1, minWidth: 0, fontSize: theme.font.small, lineHeight: theme.leading.tight, overflowWrap: "anywhere" }}>
          <span style={{ fontSize: theme.font.input, fontWeight: theme.weight.strong, marginRight: theme.space(2) }}>{named.name}</span>
          {meta || summary ? <span style={{ fontSize: theme.font.small, color: theme.color.textMuted }}>{[meta, summary].filter(Boolean).join(" · ")}</span> : null}
        </div>
        {rechargeUse ? (
          // Mark ready gives the mark back, and settles the turn's open prompt for it in the same op on the server (3.1).
          <Chip
            pressed={used}
            onClick={() => rowUse.send("used", abilityOp(ctx.creature, rechargeUse, { back: used }))}
            aria-label={used ? `${named.name} is used. ${pointerWords("Tap when it recharges")}` : `Mark ${named.name} used`}
          >
            {rowUse.busy === "used" ? "Used…" : "Used"}
          </Chip>
        ) : null}
        {dayUse && day ? (
          <>
            <Chip
              unavailable={day.left === 0}
              onUnavailable={() => rowUse.why(NO_USES_LEFT)}
              describedBy={day.left === 0 ? noneId : undefined}
              title={day.left === 0 ? NO_USES_LEFT : undefined}
              onClick={() => rowUse.send("day", abilityOp(ctx.creature, dayUse))}
              aria-label={`Use ${dayUse.name}, ${day.left} of ${dayUse.max} left`}
            >
              {rowUse.busy === "day" ? "Use…" : "Use"}
            </Chip>
            <span id={noneId} hidden>
              {NO_USES_LEFT}
            </span>
          </>
        ) : null}
      </div>
      <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: theme.space(1) }}>
        {named.attack !== undefined ? (
          <D20Cell
            ctx={ctx}
            contextVersion={JSON.stringify([crit, [...on], slot])}
            test={attackTest(named)}
            bonus={named.attack}
            text="Attack"
            label={named.name}
            rowKey={`${props.named.key}|attack`}
            fill
            {...(named.critOn ? { critOn: named.critOn } : {})}
          />
        ) : null}
        {named.save && ctx.dice.you.role === "dm" ? <GroupSaveButton ctx={ctx} named={named} spend={rechargeUse ? markRecharge : null} /> : null}
        {named.save && player ? (
          <Fill>
            <AskForSavesButton ref={askRef} spec={{ key: ctx.key, creature: ctx.creature, spell: props.named.name, roll: props.named.key }} />
          </Fill>
        ) : null}
        {hasDamage ? (
          <OptionCell
            creature={ctx.creature}
            text="Damage"
            mode={{ d20: false, damage: true, visibility: "selectable" }}
            source={JSON.stringify([damageRow, ctx.creature, named, crit, [...on]])}
            name={`Damage, ${named.name}${canCrit && crit ? `, ${CRIT_WORDS[critRule]}` : ""}`}
            row={damageRow}
            disabled={ctx.blocked}
            fill
            onTap={(override) => {
              const rolls = damageRolls(named, { on, critical: canCrit && crit, creature: ctx.creature });
              const tag = option.rolls(rolls.map((roll) => ({ ...roll, modeEligible: false })), damageRow, override);
              if (tag !== null) {
                if (crit) takeCrit();
                markRecharge(option.wentSecret(tag));
              }
            }}
          />
        ) : null}
        {hasDamage && canCrit ? (
          <Fill>
            <Chip pressed={crit} onClick={() => pressCrit(!crit)} aria-label={`Critical Hit for ${named.name}'s next damage`} title={CRIT_WORDS[critRule]}>
              Critical
            </Chip>
          </Fill>
        ) : null}
        {named.damage.map((part, i) =>
          part.optional ? (
            <Fill key={i}>
              <Chip wrap pressed={on.has(i)} onClick={() => toggleRider(i)} aria-label={riderToggleName(part)}>
                {cutLabel(riderText(part))}
              </Chip>
            </Fill>
          ) : null,
        )}
        {named.heal ? (
          <OptionCell
            creature={ctx.creature}
            text="Heal"
            mode={{ d20: false, visibility: "selectable" }}
            source={JSON.stringify([healRow, ctx.creature, named.heal, slot])}
            name={`${named.name} healing`}
            row={healRow}
            disabled={ctx.blocked}
            fill
            onTap={(override) => option.rolls([namedRoll(named.heal!.formula, `${named.name} healing`, ctx.creature)], healRow, override)}
          />
        ) : null}
        {named.dice ? (
          <OptionCell text="Roll" creature={ctx.creature} mode={{ d20: acceptsRollMode(named.dice), visibility: "selectable" }} source={JSON.stringify([diceRow, ctx.creature, named.dice, slot])} name={`${named.name}, ${named.dice}`} title={`${named.name} ${named.dice}`} row={diceRow} disabled={ctx.blocked} fill onTap={(override) => option.rolls([namedRoll(named.dice!, named.name, ctx.creature)], diceRow, override)} />
        ) : null}
        {rechargeUse ? (
          <OptionCell
            text="Recharge"
            name={`Recharge, ${named.name}, 1d6`}
            row={rechargeRow}
            disabled={ctx.blocked}
            fill
            turnWait={turnWait}
            // Rolled on the server, where a success gives the mark back, and settling the turn's open prompt for it (2.3).
            onTap={() => option.recharge(ctx.creature, rechargeUse, rechargeRow, openRecord(ctx.dice.view.encounter, ctx.actor, `recharge:${rechargeUse.key}`, turnWait.waits))}
          />
        ) : null}
        {slots && slot !== null ? (
          <Fill>
            <SlotStepper name={named.name} value={slot} min={slots.from} onChange={(n) => store.setState((s) => ({ slots: { ...s.slots, [rowKey]: n } }))} />
          </Fill>
        ) : null}
      </div>
      {rowUse.status ? (
        <p role="status" style={{ margin: 0, fontSize: theme.font.small, lineHeight: theme.leading.body, color: rowUse.status.refused ? theme.color.dangerText : theme.color.textMuted, overflowWrap: "anywhere" }}>
          {rowUse.status.text}
        </p>
      ) : null}
      {ctx.card ? <CardResults attackRow={named.attack !== undefined ? `${ctx.key}|${props.named.key}|attack` : null} damageRow={hasDamage ? damageRow : null} after={ctx.card.after} creature={ctx.creature} name={named.name} others={ctx.rolls.named.filter((r) => r.key !== props.named.key)} critical={crit} /> : null}
      {player ? (
        <RowCast
          dice={ctx.dice}
          creatureKey={ctx.key}
          creature={ctx.creature}
          name={ctx.name}
          blocked={ctx.blocked}
          named={named}
          rowSlot={slots && slot !== null ? slot : null}
          riders={on}
          opener={askRef}
          blockHere={ctx.castRow === props.named.key}
          // A recharge action is marked used once its ask goes, as its Damage tap marks it (3.1). A player's roll is never secret.
          onSent={() => markRecharge(false)}
        />
      ) : null}
      {player && props.named.section === "spells" ? <SlotOffers creatureKey={ctx.key} spell={props.named.name} /> : null}
    </div>
  );
}

/**
 * A spell's slot level in the row's line (4.4): the level as words between
 * two 44 px steps, where the shared stepper's number field made it too wide
 * to share a line. Slot levels are 1 to 9, so steps alone reach any of them
 * in a few taps.
 */
function SlotStepper(props: { name: string; value: number; min: number; onChange(n: number): void }) {
  const set = (n: number) => props.onChange(Math.max(props.min, Math.min(9, n)));
  return (
    <span role="group" {...KEY_REPEATS} aria-label={`Slot level for ${props.name}`} style={{ display: "flex", alignItems: "center", gap: theme.space(1) }}>
      <SmallButton icon="minus" label={`Slot level for ${props.name}, lower`} disabled={props.value <= props.min} onClick={() => set(props.value - 1)} />
      <span aria-live="polite" style={{ flex: 1, minWidth: 48, textAlign: "center", fontSize: theme.font.body14, fontWeight: theme.weight.strong, whiteSpace: "nowrap", fontVariantNumeric: "tabular-nums" }}>
        Level {props.value}
      </span>
      <SmallButton icon="plus" label={`Slot level for ${props.name}, higher`} disabled={props.value >= 9} onClick={() => set(props.value + 1)} />
    </span>
  );
}

/**
 * A save action's "Group save, DC 21 DEX" (5.6): the group save's setup
 * filled from the action, its rows the selection less the acting creature
 * as it changes until the roll (5.1). The button shows with one creature
 * selected, so the page opens saying to select the creatures it hits, and
 * the DM's next selection fills it. `spend` marks its recharge used.
 */
function GroupSaveButton(props: { ctx: Ctx; named: NamedRoll; spend: ((quiet: boolean) => void) | null }) {
  const { ctx, named, spend } = props;
  const save = named.save!;
  const start = useStartGroupSave();
  const groupSaves = useGroupSaveStore();
  const selected = useRoomView((s) => s.local.selectedIds);
  const [pending, setPending] = useState(false);
  const others = selected.filter((id) => id !== ctx.tokenId);
  const filled = actionFill(ctx.dice, named, { key: ctx.key, ...(ctx.tokenId ? { tokenId: ctx.tokenId } : {}) })!;
  const source = { kind: "selection" as const, tokenIds: others, live: true as const, ...(ctx.tokenId ? { except: ctx.tokenId } : {}) };
  const input = { source, ...filled, panel: "dice" as const };
  // A recharge action is spent once its group save starts, as its Damage tap is once its roll goes, and not when the DM keeps the open one instead.
  // Its mark is hidden from players where the page hides the damage it will roll (plan.ts damageTo), read from the page the start made.
  const spendStarted = spend
    ? () => {
        const page = groupSaves.getState().page;
        spend(page !== null && damageTo(page, ctx.dice.view) === "dm");
      }
    : null;
  const go = (replace: boolean) => spendOnStart(() => start(input, { replace }), spendStarted);
  return (
    <>
      <Fill>
        <Button
          size="sm"
          disabled={ctx.blocked !== null}
          onClick={() => !go(false) && setPending(true)}
          aria-label={`Group save, DC ${save.dc} ${ABILITY_SHORT[save.ability]}`}
          title={`Group save, DC ${save.dc} ${ABILITY_SHORT[save.ability]}`}
          // It acts beside Attack and Damage, so it wears their outline, not the raised look's dim one (docs/design/design-v1-dice-pass.md 7.3).
          style={{ border: OPTION_OUTLINE, minWidth: 0, maxWidth: "100%", whiteSpace: "normal", textAlign: "center" }}
        >
          Group save
        </Button>
      </Fill>
      {pending ? (
        <div style={{ flexBasis: "100%" }}>
          <ReplaceConfirm onDiscard={() => go(true) && setPending(false)} onKeep={() => setPending(false)} />
        </div>
      ) : null}
    </>
  );
}

/**
 * A creature's attacks on its turn card (QOL audit Q1, D-261106-100): its
 * named rolls with an attack bonus in Actions and Bonus Actions
 * (combat/alerts.ts cardAttacks), drawn as the Dice panel's own rows, so
 * each has the same name and numbers ("+4 to hit · 1d6+2 Slashing"),
 * Attack, Damage, Critical, riders, Used and the one-roll menu, and its
 * rolls start secret where the panel's do. Each row shows its newest
 * result since `after`, the room seq its turn started at, with a damage
 * result's Apply to chips. The attacks wait for the stat block as the
 * card's uses do, "Loading attacks…" after 200 ms.
 */
export function AttackRows(props: { creature: ActorTarget; tokenId?: string | undefined; name: string; after: number | undefined; quietWait?: boolean }) {
  const loaded = useCreatureRolls(props.creature);
  // `quietWait`: the card's uses already say they load, or failed to, for the same block.
  if (loaded.failed) return props.quietWait ? null : <SrdLoadFailed what="The attacks" inline />;
  if (!loaded.dice || !loaded.rolls) return props.quietWait ? null : <Loading text="Loading attacks…" style={{ minHeight: theme.touch }} />;
  return <CardAttacks dice={loaded.dice} rolls={loaded.rolls} creature={props.creature} tokenId={props.tokenId} name={props.name} card={{ after: props.after }} />;
}

function CardAttacks(props: Shown) {
  const { ctx } = useCtx(props);
  const rows = cardAttacks(ctx.rolls.named);
  if (rows.length === 0) return null;
  return (
    <div role="group" aria-label={`${props.name}'s attacks`} data-card-attacks="" style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr)" }}>
      {rows.map((r) => (
        <NamedRow key={r.key} ctx={ctx} named={r} />
      ))}
    </div>
  );
}

/**
 * One row's newest roll as a card shows it, with its voice: the card sent
 * it, so the card says it. A page reloaded mid-turn keeps no tag it sent,
 * so where this page sent none for the row, its newest roll this turn is
 * read back from the log instead (loggedRowTag, LP32-B-CARD-2), with its
 * lines as they stand there. A tag this page sent before the turn began
 * still hides the row's result, as it did. A roll read back is said by
 * nobody and toasts nowhere, since it was said as it landed.
 */
function useCardResult(row: string | null, after: number | undefined, of: { creature: ActorTarget; name: string; others: readonly string[]; kind: "attack" | "damage" }) {
  const result = useRowResult(row ?? "", after);
  const live = row === null ? null : result.tag;
  const shown = usePanelShown();
  const me = useRoomView((s) => s.you?.memberId ?? null);
  const { creature, name, others, kind } = of;
  const sent = useOption((s) => row !== null && s.tags[row] !== undefined);
  const logged = useRoomView((s) => (row === null || sent || !shown || after === undefined || me === null ? null : loggedRowTag(s.view?.log ?? [], { by: me, creature, name, others, kind, after })));
  const log = useRoomView((s) => s.view?.log);
  const loggedReceipt = useMemo<ReceiptState | null>(() => {
    const lines = logged === null ? [] : findRolls(log ?? [], logged);
    return lines.length > 0 ? { state: "committed", lines } : null;
  }, [log, logged]);
  const tag = live ?? logged;
  const receipt = live !== null ? result.receipt : loggedReceipt;
  const speaks = useReceiptVoice(live, true);
  const committed = useCommittedRoll(tag === null ? null : receipt);
  const rolls = useMemo(() => (live !== null ? result.rolls : loggedReceipt?.state === "committed" ? rollsOf(loggedReceipt.lines) : []), [live, result.rolls, loggedReceipt]);
  return { tag, receipt, rolls, waiting: live !== null && result.waiting, speaks, committed, readBack: live === null && logged !== null };
}

type CardResult = ReturnType<typeof useCardResult>;

/** "17 to hit", "6 Slashing damage": a settled result's number, then its words. `critical` is whether the row's Critical is on, so an attack never announces a critical damage the row no longer rolls. */
function resultLine(kind: "attack" | "damage", result: CardResult, critical: boolean): ReactNode {
  const { receipt, waiting, committed } = result;
  if (result.tag === null || !receipt) return null;
  if (waiting) return <Loading small text="Rolling…" active live={false} />;
  if (receipt.state === "refused") return <span style={{ color: theme.color.dangerText }}>{receipt.text || receipt.message}</span>;
  if (receipt.state === "unknown") return <span style={{ color: theme.color.textMuted }}>This may have happened. Check the log.</span>;
  if (receipt.state !== "committed" || !committed.first || !committed.head) return <span style={{ color: theme.color.textMuted }}>Rolled. Its result is no longer in the log.</span>;
  // "Normal" says nothing a plain number does not, and resultWords already says an Advantage and a Disadvantage that cancelled. Advantage, Disadvantage and Secret stay.
  const mode = effectiveRollMode(committed.first, committed.secret).split(", ").filter((part) => part !== "" && !part.startsWith("Normal"));
  let words: string;
  if (kind === "attack") {
    // resultWords leads with the total, which the number before these words already says.
    const [, ...more] = resultWords(result.rolls, "attack", { mode, critical }).split(", ");
    words = ["to hit", ...more].join(", ");
  } else {
    const chip = rollChip(receipt.lines);
    // One type reads "6 Slashing damage" after its number, several "9 damage (6 Slashing damage + 3 Fire damage)".
    words = [!chip?.parts ? "damage" : chip.parts.length > 1 ? `damage (${chipWords(chip)})` : chipWords(chip).replace(/^\d+ /, ""), ...mode].join(", ");
  }
  return (
    <span style={{ minWidth: 0 }}>
      <span style={{ fontWeight: theme.weight.bold, fontVariantNumeric: "tabular-nums", marginRight: theme.space(1) }}>{committed.head.total.toLocaleString("en-US")}</span>
      <span style={{ color: theme.color.textMuted }}>{words}</span>
    </span>
  );
}

/**
 * A turn card row's newest attack and damage results (QOL audit Q1),
 * under its controls, "17 to hit  6 Slashing damage", each "Rolling…"
 * while it waits or its refusal's words, then Apply to under a damage
 * result. What the attack means (against.ts) takes a line of its own
 * between the two, so it never reads as part of the damage. The live
 * regions stay mounted, so each result is said once as it lands, the
 * attack's with its line.
 */
function CardResults(props: { attackRow: string | null; damageRow: string | null; after: number | undefined; creature: ActorTarget; name: string; others: readonly NamedRoll[]; critical: boolean }) {
  const attack = useCardResult(props.attackRow, props.after, { creature: props.creature, name: props.name, others: props.others.filter((r) => r.attack !== undefined).map((r) => r.name), kind: "attack" });
  const damage = useCardResult(props.damageRow, props.after, { creature: props.creature, name: props.name, others: props.others.filter((r) => r.damage.length > 0).map((r) => r.name), kind: "damage" });
  const attackLine = resultLine("attack", attack, props.critical);
  const damageLine = resultLine("damage", damage, props.critical);
  const against = useAttackLine("card", attack.receipt?.state === "committed" ? attack.receipt.lines : null);
  const dm = useRoomView((s) => s.you?.role === "dm");
  const damageLines = damage.receipt?.state === "committed" && cardOffersApplyTo(damage.readBack, dm) ? damage.receipt.lines : null;
  const result = useRef<HTMLDivElement>(null);
  // A press on a row near the card's foot lands its result under the fold, where the card scrolls. The newest result, and the chips under it, come into view as they land. Only a roll this page sent moves anything: one read back after a reload stays where it was.
  const sent = (attack.tag !== null && !attack.readBack ? attack.tag : "") + (damage.tag !== null && !damage.readBack ? damage.tag : "");
  const landed = `${sent}|${attack.receipt?.state ?? ""}|${damage.receipt?.state ?? ""}|${damageLines !== null}`;
  useEffect(() => {
    if (sent === "") return;
    const box = result.current;
    if (!box) return;
    const chips = box.nextElementSibling instanceof HTMLElement && box.nextElementSibling.matches("[data-apply-to]") ? box.nextElementSibling : null;
    // The chips' end first, then the result's top, so the number stays in view whenever both fit.
    (chips ?? box).scrollIntoView({ block: "nearest" });
    box.scrollIntoView({ block: "nearest" });
  }, [landed]);
  return (
    <>
      {attackLine || damageLine ? (
        <div ref={result} data-card-result="" style={{ display: "flex", flexWrap: "wrap", alignItems: "center", columnGap: theme.space(3), rowGap: 0, minHeight: theme.touch, fontSize: theme.font.body14, overflowWrap: "anywhere" }}>
          {attackLine}
          {against.line ? (
            <span data-attack-line="" style={{ flex: "none", width: "100%", fontSize: theme.font.small, lineHeight: theme.leading.body, color: theme.color.textMuted }}>
              {against.line}
            </span>
          ) : null}
          {damageLine}
        </div>
      ) : null}
      {damageLines ? <ApplyTo lines={damageLines} /> : null}
      <span role="status" aria-live="polite" style={VISUALLY_HIDDEN}>
        {attack.speaks ? withLine(attack.committed.said, against.said) : ""}
      </span>
      <span role="status" aria-live="polite" style={VISUALLY_HIDDEN}>
        {damage.speaks ? damage.committed.said : ""}
      </span>
    </>
  );
}
