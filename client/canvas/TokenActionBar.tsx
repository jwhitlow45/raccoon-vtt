import { createContext, useCallback, useContext, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent, type ReactElement, type ReactNode, type Ref, type RefObject } from "react";
import { useStore } from "zustand";
import { healRevivesDead } from "#shared/migrate.ts";
import { CONDITION_KEYS, STATUS_KEYS, type Actor, type Effect } from "#shared/model.ts";
import { stopFootprint } from "#shared/rules/footprint.ts";
import { tokenOpenness } from "#shared/players.ts";
import { creatureKey } from "#shared/rules/initiative.ts";
import { hpLess, shownLife } from "#shared/rules/hp.ts";
import { reshapeLeg } from "#shared/rules/path.ts";
import { SIX_SIZES } from "#shared/rules/resize.ts";
import { isHex, sceneGrid } from "#shared/rules/grid.ts";
import type { ClientOp } from "#shared/protocol.ts";
import { RETURN_RANK, useSheetReturnFocus } from "../components/sheetFocus.ts";
import { Icon } from "../components/Icon.tsx";
import { asked, asQuestion } from "../components/kinds/asking.ts";
import { aboutOf, Act, Go, Line, Open, Step, Together, TurnOn, TurnOnInBar } from "../components/kinds/index.ts";
import { LOOKS, wear } from "../components/kinds/look.ts";
import { useAsking } from "../components/kinds/useAsking.ts";
import { ACCENT_FILL } from "../components/looks.ts";
import { Help } from "../components/Panel.tsx";
import { inPopoverBox } from "../components/Popover.tsx";
import { usePressInPlace } from "../components/pressInPlace.ts";
import { SCROLL_FADE_ATTR, SCROLL_FOR_MORE_PX, SCROLL_LINE_PX, ScrollForMore } from "../components/ScrollForMore.tsx";
import { useSwapGuard } from "../components/swapGuard.ts";
import { Term } from "../components/Term.tsx";
import { useTooltip } from "../components/Tooltip.tsx";
import { GRIP_ATTR, PaneHeader, STICKY_HEADER_ATTR, type PaneHandle } from "../components/SheetHeader.tsx";
import { effectiveZoom, useLayoutSize } from "../features/device/layout.ts";
import { useUiScale } from "../features/device/settings.ts";
import { useOptionStore } from "../features/dice/optionState.ts";
import { UsesDrawer, useUsesPresence } from "../features/combat/CombatUses.tsx";
import { useFightJoin } from "../features/combat/state.ts";
import { SrdLoadFailed } from "../features/monsters/SrdLoadFailed.tsx";
import { useGroupSaveStore } from "../features/dice/groupSave/store.ts";
import { ReplaceConfirm } from "../features/dice/groupSave/ReplaceConfirm.tsx";
import { useStartGroupSave, type StartInput } from "../features/dice/groupSave/start.ts";
import { usePreview } from "../features/dm/previewContext.ts";
import { tokenSizeLabel } from "../features/grid/words.ts";
import { useFightAhead, useRowFacts, useSend, useSortedEntries } from "../features/encounter/hooks.ts";
import { useEndTurn } from "../features/encounter/InitiativeStrip.tsx";
import { playersSee, turnStatus, type CreatureOf } from "../features/encounter/logic.ts";
import { EndTurnPill } from "../features/encounter/parts.tsx";
import { tokenAccess } from "../features/tokens/access.ts";
import { AltImagesRow } from "../features/tokens/AltImages.tsx";
import { AwayRow } from "../features/tokens/AwayRow.tsx";
import { useKeyed, type Keyed } from "../features/tokens/keyed.ts";
import { usePanelFolds } from "../features/tokens/panelFolds.ts";
import { DoorButton, useDoorInReach } from "../features/doors/DoorButton.tsx";
import { ClimbButton, ClimbNote, useClimbOffer } from "../features/floors/ClimbButton.tsx";
import { GroundNotice, useBelowGround } from "../features/movement/GroundNotice.tsx";
import { LightChip, type LightShows } from "../features/vision/LightChip.tsx";
import { AttachButton } from "../features/attach/AttachButton.tsx";
import { DetachButton, DetachNote, GroupLine, useAttachSlots, useDetach } from "../features/attach/BarParts.tsx";
import { offersRequest } from "../features/rolls/logic.ts";
import { openAsk } from "../features/rolls/open.ts";
import type { TermId } from "../features/help/terms.ts";
import { EffectIcon } from "../features/tokens/EffectIcon.tsx";
import { DefenseLines, MoreStats, SavesLine, useLinkedBlock, VitalsLine } from "../features/tokens/StatSummary.tsx";
import { SHIELD_LINE } from "../features/tokens/QuickNumbers.tsx";
import { openStatBlock } from "../features/tokens/statBlockOpen.ts";
import { MOVE_TO_FLOOR, MoveToFloorList, useOffersMoveToFloor } from "../features/tokens/MoveToFloor.tsx";
import { shortSplit, vitals, unitText, type VitalItem } from "../features/tokens/statSummary.ts";
import { opensStatBlock, statBlockShown, tokenStatBlock } from "../features/monsters/statBlockLink.ts";
import { visionOn } from "../features/vision/sightMode.ts";
import {
  conditionLit,
  conditionOps,
  deleteManyOps,
  elevationOps,
  fightCandidates,
  fightOps,
  flagLit,
  flagPatch,
  groupCreatures,
  groupOffers,
  sharedElevation,
  shownRowOps,
  updateManyOps,
  type Lit,
} from "../features/tokens/groupEdit.ts";
import { deadHealLine } from "../features/tokens/groupHp.ts";
import { noteConditionUsed, recentConditions } from "../features/tokens/recentConditions.ts";
import { GroupHpEntry, useGroupHp } from "../features/tokens/GroupHpEntry.tsx";
import { GroupMoreSheet } from "../features/tokens/GroupMoreSheet.tsx";
import { DeathSaves, HpCardHead, HpEntry, oneTarget } from "../features/tokens/HpSection.tsx";
import { conditionLoss } from "../features/tokens/conditionLoss.ts";
import { pathNow } from "../features/measure/movement.ts";
import { customWords } from "../features/tokens/resize.ts";
import { useDuplicate, type DuplicateFocus } from "../features/tokens/useDuplicate.ts";
import { useResize } from "../features/tokens/useResize.ts";
import { REVIVE_NOTE, offersRevive } from "../features/tokens/Revive.tsx";
import { barTokenIds, lastMoveSlot, offered, offersMarkUndo, offersUndo, undoOf } from "../features/tokens/undoMove.ts";
import { VISUALLY_HIDDEN } from "../lib/a11y.ts";
import { ESCAPE_FIRST } from "../lib/escapeFirst.ts";
import { handFocusOn } from "../lib/handFocus.ts";
import { KEY_REPEATS } from "../lib/heldKey.ts";
import { PRESS_AGAIN_MS } from "../lib/pressAgain.ts";
import { holdMapPress, useReturnOnClose } from "../lib/opener.ts";
import { bodyHoldsField, useTypingWithin } from "../lib/keyboardInset.ts";
import type { Point, Size } from "../lib/camera.ts";
import { TAP_SLOP_PX } from "../lib/gestures.ts";
import { actionsName, displayName, footprint, type ViewToken } from "../lib/scene.ts";
import { theme } from "../lib/theme.ts";
import { effectChip, elevationBadge } from "../lib/tokenView.ts";
import { dockSlot, foldsUnderSheet, sideSheetRoom, usePublishBar } from "../pages/fold.ts";
import { dispatchGesture } from "../state/actions.ts";
import { useRoomScope, useScoped } from "../state/scope.ts";
import { fightAhead, placeFreelySlot } from "../state/store.ts";
import { barKeysSlot } from "../state/shortcuts.ts";
import { allOfKindText, sameKind } from "../state/selection.ts";
import { sheetOpen } from "../state/types.ts";
import { anchoredSpot, arrowStep, barDockSlot, barChrome, clampMove, clearShift, DEFAULT_SPOT, expandedRoom, expandOffered, freeArea, handleCorner, hangBox, hasSize, headerLayout, heldOrOpenMode, heldPlace, isDefaultSpot, keySize, keySpot, laneLeft, limitMet, NO_SIZE, placeBar, releaseSize, releaseSpot, fadeHeight, RESET_WORDS, RESIZE_BAND, resizeBox, resizeLimits, REST_HEIGHT, REST_TIGHT, WAYS_ROW, rowsGoOver, sizeWords, toastFootSlot, spotWords, stripSqueezed, writeSize, writeSpot, type BarFacts, type BarMode, type BarSize, type Box, type Corner, type HeaderLayout, type HeaderSummary, type ResizeLimits, type ResizePart, type RestState, type Spot, topStays, NOTE_INSET, REST_UNDER_TOP } from "./barDock.ts";
import { OPENER_ROW_ATTR, SecondPress, showListWithOpener } from "./openerRow.ts";
import { barButtons, barShort, CLIMB_ICON, END_TURN_STACKED, isCompanion, moreHolds, type BarButtonId, groupRestButtons, restButtons, headHoldsConditionsAlone, headHoldsCrit, restHeadButtons, restStatus, waysForm, cardWaysForm, type WaysForm, type EntryStatus, type RestFit, type RestStatus } from "./barButtons.ts";
import { CARD_GAP, CardMenu, CardMore, CardWays, HIDE_OR_SHOW } from "./CardParts.tsx";
import { RestRow, type RestItem } from "./RestRow.tsx";
import type { HpRest } from "../features/tokens/HpSection.tsx";
import { useRoomActions, useRoomStore, useRoomUi, useRoomView } from "../state/view.ts";
import { labelsOf, useLabels } from "../state/labels.ts";
import { CutName, titleNeeds } from "../components/CutName.tsx";
import { useBoardFontEpoch } from "./boardFont.ts";
import { labelOf, type Label } from "../lib/labels.ts";

const NO_CHARACTERS = {};

/**
 * Whether a row that comes with a step of the elevation stands over the
 * stepper. Settled as the row comes and held while it `stands`, since the
 * room it takes, or a drawer opened later, would else move it to the other
 * side and the stepper with it.
 */
export function useStandsOver(stands: boolean, coming: FrameControls["comingRows"]): boolean {
  const settled = useRef<FrameControls["comingRows"] | null>(null);
  if (!stands) settled.current = null;
  else if (!settled.current?.measured) settled.current = coming;
  return settled.current?.over === true;
}

/** How long after a step of the elevation a row that comes is one it brought: a slow room's answer, and no longer. */
const STEP_BRINGS_MS = 3_000;
/** A row that no step brought has the pointer on no stepper: the buttons stand over More, and the switch of the last move under the steppers in it. */
const BY_A_MOVE: FrameControls["comingRows"] = { over: true, measured: true };
const LEG_BY_A_MOVE: FrameControls["comingRows"] = { over: false, measured: true };
/** The narrowest the switch of the last move stands beside Undo move, its name on one line. A narrower card gives it the next line whole. */
const LEG_MIN = 232;
/** The narrowest phone card that holds Stat block, Roll and Details on one line. In a narrower one, as at a large interface size, Details stands behind the header's dots rather than alone on a line. */
const THREE_GOES_MIN = 296;

type Drawer = "conditions" | "uses" | "floor" | null;

/** The bar's frame, which holds one token's or a group's bar at a time and takes focus from script. */
const BAR_FRAME = '[role="dialog"][data-bar-mode]';

/** Where focus goes once Duplicate replaced the bar with the copy's: the frame that stands then, a new one. */
const DUPLICATE_FOCUS_IN_BAR: DuplicateFocus = { scope: "body", to: [BAR_FRAME] };

/**
 * The card of a tapped token, in the order a turn uses it
 * (docs/design/controls-layout.md): the header, whose menu holds Details and
 * View as, the stat summary's vitals (AC, HP, speed, Passive Perception),
 * the HP entry right after them, death saves, a line with Stat block and
 * Roll, a row with Conditions, Uses and Hide, what the creature has on it,
 * the answers to the move just made while they show, a linked block's saves
 * and defenses, what it rides or carries, and then behind More what a night
 * needs a few times, with Delete on its last line.
 *
 * The vitals and the HP rows never move while the card stands: whatever
 * opens does so under them, and they stay at the top while the rest scrolls
 * (CardTop). Two hits in a row are typed and applied on one spot.
 *
 * What a step of the elevation brings, such as Undo move and "Last move uses
 * no Speed", stands under the steppers where the card grows downward and over
 * them where it grows upward, so quick presses on + all land there
 * (useStandsOver).
 *
 * On a short card (barButtons.ts barShort) the vitals keep to AC and HP,
 * and "More stats" holds the rest. There the line "Hit Points" would push
 * the HP rows out of view, so the line with the HP names them and Mark dead
 * ends it (useBesideHp). The frame of the ways would do the same, so one box
 * before the field holds them (barButtons.ts cardWaysForm).
 *
 * It lists every effect with its full name, since the chips on the token
 * itself overflow into "+N".
 */
export function TokenActionBar(props: {
  token: ViewToken;
  anchor: Point;
  /** The map's size in the chrome's own pixels. */
  viewport: Size;
  fullAccess: boolean;
  /** The viewer may drag the token now (dragRights.ts), so it may drop between squares. */
  drags?: boolean;
  onDetails(): void;
  onClose(): void;
  /** How far the token's top stands above `anchor` as drawn, in the chrome's pixels (barDock.ts clearShift's `tokenHeight`). */
  tokenHeight: number;
  /**
   * Has the map clear an upright phone's bar. `shiftAt` says how far it
   * moves down, or up when negative, in the chrome's pixels, were it first
   * to stand `down` px lower than now (barDock.ts clearShift). `dropped` is
   * whether a drop asked.
   */
  onShift?(shiftAt: (down: number) => number, dropped: boolean): void;
  /** Moves the map so this token stands clear of the window that opened for it, on every other layout. */
  onClearWindow?(tokenId: string): void;
}) {
  const labels = useLabels();
  const { token } = props;
  const { access, character } = useTokenAccess(token);
  return (
    <BarFrame
      hpAccess={entryAccess("inline" in token.actor ? token.actor.inline : character?.actor, token, access)}
      anchor={props.anchor}
      viewport={props.viewport}
      tokenHeight={props.tokenHeight}
      opening={token.id}
      onShift={props.onShift}
      onClearWindow={props.onClearWindow}
      label={actionsName(token, labels)}
      dock={{ text: displayName(token, labels), who: labelOf(labels, token), show: `Show ${displayName(token, labels)} actions`, closeLabel: "Close", close: props.onClose }}
    >
      <TokenBarBody token={token} fullAccess={props.fullAccess} drags={props.drags === true} onDetails={props.onDetails} onClose={props.onClose} />
    </BarFrame>
  );
}

/** What this viewer may do to the token, and the character it stands for. */
function useTokenAccess(token: ViewToken) {
  const you = useRoomView((s) => s.you);
  const character = useRoomView((s) => ("ref" in token.actor ? s.floorView?.characters[token.actor.ref] : undefined));
  const playersApplyDamage = useRoomView((s) => s.floorView?.meta.settings.playersApplyDamage ?? false);
  const access = useMemo(
    () =>
      tokenAccess({
        role: you?.role ?? "player",
        memberId: you?.memberId,
        view: { characters: character ? { [character.id]: character } : {}, meta: { settings: { playersApplyDamage } } },
        token,
      }),
    [you, character, playersApplyDamage, token],
  );
  return { access, character };
}

/** The ways that the token's HP entry has, or null where it has no entry. What an HP-less token stores underneath takes no change (docs/design/design-v1-combat-flow.md 3.6.6). */
function entryAccess(actor: Partial<Actor> | undefined, token: ViewToken, access: { hp: "all" | "relative" | "none" }): "all" | "relative" | null {
  return hpLess(actor, token) || access.hp === "none" ? null : access.hp;
}

/** The single token's bar inside its frame, which tells it whether it is short and whether it docks. */
function TokenBarBody(props: { token: ViewToken; fullAccess: boolean; drags: boolean; onDetails(): void; onClose(): void }) {
  const labels = useLabels();
  const { token } = props;
  const frame = useContext(FrameContext);
  const actions = useRoomActions();
  const room = useRoomStore();
  const ui = useRoomUi();
  const you = useRoomView((s) => s.you);
  const scene = useRoomView((s) => s.floorView?.scenes[token.sceneId]);
  const tokens = useRoomView((s) => s.floorView?.tokens);
  const multi = useRoomView((s) => s.local.multi);
  const encounter = useRoomView((s) => s.floorView?.encounter);
  const monsters = useRoomView((s) => s.floorView?.monsters);
  const blocks = useRoomView((s) => s.floorView?.companionBlocks);
  const [drawer, setDrawer] = useState<Drawer>(null);
  const [light, setLight] = useState<LightShows>("button");
  const scope = useRoomScope();
  const openRolls = useOpenRollOptions();
  const undoOffer = useStore(useScoped(lastMoveSlot), offered);
  const rest = frame.rest;
  const resting = rest?.resting === true;
  const scrolls = resting && rest.scrolls;
  const [entry, setEntry] = useState<EntryStatus>(QUIET_ENTRY);
  // The ids the quick row drew (RestRow's fit), null until it first fits.
  const [drawn, setDrawn] = useState<readonly string[] | null>(null);
  const drawers = useRestDrawers(rest, drawer, setDrawer);
  const multiToggle = useMultiToggle(rest, multi);
  const attachSlots = useAttachSlots(token);
  const detach = useDetach(token, attachSlots.includes("detach"));
  const placing = useScoped(placeFreelySlot);
  const placingThis = useStore(placing, (s) => s.tokenId === token.id);
  const dockStore = useScoped(barDockSlot);
  const { folds } = usePanelFolds();

  const { access, character } = useTokenAccess(token);
  const actor: Partial<Actor> | undefined = "inline" in token.actor ? token.actor.inline : character?.actor;
  const effects = actor?.effects ?? [];
  const badge = elevationBadge(token.elevation);
  const target = { tokenId: token.id };
  // What an HP-less token stores underneath shows nowhere and takes no life control (docs/design/design-v1-combat-flow.md 3.6.6).
  const life = shownLife(actor, token) ?? "alive";
  const atZero = actor?.hp?.cur === 0 && (life === "dying" || life === "stable");
  const short = frame.short;
  const items = vitals({ actor, token, fullAccess: props.fullAccess || access.full, place: "bar" });
  const split = shortSplit(items);
  const block = useLinkedBlock(token, actor, access, character);
  // A creature companion's players read its block here too, as the DM does a monster's (docs/design/design-v1-companion-stat-blocks.md 6.6),
  // and a player character's DM and players its own stat block (docs/design/design-v1-pc-stats.md 7.4).
  const shown = statBlockShown({ dm: access.dm, owner: access.owner, kind: token.kind, actor, companion: token.companion !== undefined, character: character !== undefined });
  const statBlock = (shown && character?.stats !== undefined) || opensStatBlock(shown, tokenStatBlock(actor, monsters, blocks));
  // A dead creature's bar offers the DM Revive after the Dead tag, and tells a player who may heal it what healing will do (docs/design/design-v1-combat-flow.md 3.5).
  // An HP-less token shows no life tag, so it has neither (docs/design/design-v1-token-panel.md 3.2).
  const noHp = hpLess(actor, token);
  const revives = useRoomView((s) => healRevivesDead(s.floorView?.meta.settings ?? {}));
  const deadLineId = useId();
  const revive = access.life && !noHp && offersRevive(life, token.kind);
  const healingSaid = !revive && life === "dead" && !noHp && !access.dm && access.hp !== "none";
  const deadLine = revive ? REVIVE_NOTE : healingSaid ? deadHealLine(displayName(token, labels), revives) : null;

  const toggleEffect = (key: Effect["key"]) => {
    const existing = effects.find((e) => e.key === key);
    if (existing) actions.dispatch({ t: "actor.effect.remove", target, effectId: existing.id });
    else actions.dispatch({ t: "actor.effect.add", target, effect: { id: actions.newId(), key, ...(key === "exhaustion" ? { level: 1 } : {}) } });
  };

  const duplicate = useDuplicate(token, DUPLICATE_FOCUS_IN_BAR);
  const offersFloors = useOffersMoveToFloor(useMemo(() => [token], [token]));
  const climb = useClimbOffer(token);
  const keyed = useKeyed();
  const door = useDoorInReach(token);
  const below = useBelowGround(token);

  const path = pathNow(encounter, token, you?.role ?? "player");
  const undoIds = barTokenIds(tokens, token);
  const yourTurn = useYourTurn();
  const endTurn = useEndTurn();
  // The DM's "All 4 Goblin Warriors" (docs/design/design-v1-qol.md 3, Q7): every living token of this one's kind on its scene, hidden ones too.
  const kin = useMemo(() => (access.dm && tokens ? sameKind(Object.values(tokens), token, labels) : []), [access.dm, tokens, token, labels]);
  // Its combat uses (docs/design/design-v1-combat-controls.md 6), for the DM on any creature with one and for owners on theirs.
  const usesPresence = useUsesPresence(access.dm || access.owner ? target : null);
  const buttonInput = {
    dm: access.dm,
    owner: access.owner,
    undoMove: offersUndo(undoOffer, undoIds),
    movedThisTurn: lastLeg(path, token) !== null,
    // A player's own token: the door button finds the nearest door in reach itself, and shows nothing without one.
    door: true,
    light: light !== "button" || (scene !== undefined && visionOn(scene)) || (token.light !== undefined && (token.light.bright > 0 || token.light.dim > 0)),
    companion: isCompanion(token),
    attach: attachSlots,
    uses: usesPresence,
    // Snap off for a drag, on square scenes only (docs/design/design-v1-snap-off.md 4). A locked token's placement changes only by the DM.
    placeFreely: props.drags && scene !== undefined && !isHex(sceneGrid(scene)),
    snapToGrid: token.nudge !== undefined && (access.dm || (access.owner && !token.locked)),
    allOfKind: kin.length > 1,
    floors: access.dm && offersFloors,
    // On an upright phone only, where the strip's End turn is out of the thumb's reach (docs/design/design-v1-qol.md 3, Q6). Kept while it waits, so a press shows busy to its answer.
    endTurn: rest !== null && (yourTurn || endTurn.waiting),
    climb: climb !== null,
  };
  const rows = barButtons(buttonInput);
  useConditionsKey(rows.play.includes("conditions") && !frame.folded, drawers.openByKey);
  const hiding = token.visibility === "dm";
  // What a tap opens, shuts or swaps here moves what stands under it, so the second tap of a double tap does nothing there.
  const guard = drawers.guard(useSwapGuard([drawer, folds["card.more"], hiding, life, resting, light, rows.deeds].join()));
  const elevates = access.canEditToken("elevation");
  const moreFolds = frame.rest === null && (access.dm || access.owner);
  const steppedAt = useRef(Number.NEGATIVE_INFINITY);
  // Only a step puts the pointer on the stepper. What a move on the map brings stands in its place over More.
  const stepped = performance.now() - steppedAt.current < STEP_BRINGS_MS;
  const coming = stepped ? frame.comingRows : BY_A_MOVE;
  const groundOver = useStandsOver(below !== null, coming);
  const buttonsOver = useStandsOver(rows.passing.some((id) => id !== "countLeg" && (id !== "door" || door !== null)), coming);
  // Apart from the buttons, which may stand there already as a step brings it.
  const legOver = useStandsOver(rows.passing.includes("countLeg"), stepped ? frame.comingRows : LEG_BY_A_MOVE) && elevates;
  const underStepper = elevates && (!moreFolds || folds["card.more"]);
  const lead = access.hp !== "none" && !noHp;
  // The strip's quick row: the HP entry's lead and its own candidates, then these (docs/design/design-v1-bar-compact.md 3.3).
  const restIds = rest ? restButtons({ ...buttonInput, lead }).filter((id) => id !== "mode") : [];
  const button = (id: BarButtonId): ReactNode => {
    switch (id) {
      case "undoMove":
        return <UndoMoveButton key={id} tokenIds={undoIds} />;
      case "countLeg":
        return <CountLeg key={id} token={token} />;
      case "door":
        return <DoorButton key={id} token={token} door={door} />;
      case "climb":
        return climb ? <ClimbButton key={id} token={token} offer={climb} /> : null;
      case "conditions":
        return (
          <Open key={id} ref={drawers.ref("play", id)} open={drawer === "conditions"} {...keyed.on("conditions", "Conditions")} onClick={() => drawers.toggle("conditions")}>
            Conditions
          </Open>
        );
      case "roll":
        return (
          <Go key={id} onClick={openRolls}>
            Roll
          </Go>
        );
      // The group's card takes this one's place, so focus goes to its frame once it is drawn, as Actions in the Multi-select bar sends it.
      case "allOfKind":
        return (
          <Act
            key={id}
            icon="group"
            onClick={() => {
              dockStore.setState({ focusFrame: true });
              ui.select(null);
              ui.selectMany(kin);
            }}
          >
            {allOfKindText(kin.length, token.name)}
          </Act>
        );
      // Held while its block loads, then dropped if the block lists no use, so the buttons after it do not jump.
      case "uses":
        return (
          <Open key={id} ref={drawers.ref("play", id)} open={drawer === "uses"} disabled={usesPresence === "loading"} onClick={() => drawers.toggle("uses")}>
            Uses
          </Open>
        );
      case "hidden":
        return (
          <HideOrShow
            key={id}
            hidden={hiding}
            onChange={() => {
              const change: ClientOp = { t: "token.update", tokenId: token.id, patch: { visibility: hiding ? "all" : "dm" } };
              dispatchGesture(actions, hiding ? [change, ...shownRowOps(fightAhead(room.getState()), [token.id])] : [change]);
            }}
          />
        );
      case "light":
        return <LightChip key={id} token={token} shows={light} onShows={setLight} />;
      case "attach":
        return <AttachButton key={id} token={token} onOpen={frame.raiseAttach} />;
      case "detach":
        return <DetachButton key={id} token={token} detach={detach} />;
      // For the next drag of this token alone, then it lets go by itself (canvas/Stage.tsx).
      case "placeFreely":
        return (
          <TurnOnInBar key={id} once on={placingThis} onChange={(on) => placing.setState({ tokenId: on ? token.id : null })}>
            Place freely once
          </TurnOnInBar>
        );
      // Not a move: nothing walks or pays, so it is a token update, which Undo move takes back.
      case "snapToGrid":
        return (
          <Act key={id} onClick={() => actions.dispatch({ t: "token.update", tokenId: token.id, patch: { drawnAt: null } })}>
            Snap to grid
          </Act>
        );
      case "multiSelect":
        return (
          <TurnOn key={id} ref={multiToggle.ref} on={multi} onChange={multiToggle.toggle}>
            Multi-select
          </TurnOn>
        );
      case "locked":
        return (
          <TurnOn key={id} on={token.locked} keys={keyed.of("lock", "Locked")} onChange={(locked) => actions.dispatch({ t: "token.update", tokenId: token.id, patch: { locked } })}>
            Locked
          </TurnOn>
        );
      case "moveToFloor":
        return (
          <Open key={id} ref={drawers.ref("play", "floor")} open={drawer === "floor"} onClick={() => setDrawer((d) => (d === "floor" ? null : "floor"))}>
            {MOVE_TO_FLOOR}
          </Open>
        );
      case "duplicate":
        return (
          <Act key={id} icon="duplicate" onClick={duplicate}>
            Duplicate
          </Act>
        );
      case "delete":
        return (
          <AwayRow
            key={id}
            about={token.id}
            lost={"inline" in token.actor ? "Its HP, conditions and notes go too." : "The character and its HP stay."}
            question={`Delete ${displayName(token, labels)}?`}
            shortcut="delete"
            onRemove={() => {
              actions.dispatch({ t: "token.delete", tokenId: token.id });
              props.onClose();
            }}
          >
            Delete
          </AwayRow>
        );
      // A companion's owners who are not the DM dismiss it in Delete's place (docs/design/design-v1-combat-flow.md 3.6.9).
      case "dismiss":
        return <DismissRow key={id} tokenId={token.id} name={displayName(token, labels)} />;
      // The turn strip's End turn shares its one wait (InitiativeStrip.tsx endTurnWaitSlot), so a press on either shows both busy and sends one Next. It keeps the row's right end.
      case "endTurn":
        return (
          <span key={id} style={{ display: "flex", justifyContent: "flex-end", flex: "1 0 auto" }}>
            <EndTurnPill waiting={endTurn.waiting} onClick={endTurn.end} />
          </span>
        );
    }
  };

  // What the quick row had no room for and the strip's header has.
  const head = useRestHead(restIds, drawn, scrolls, entry);
  const headIds = head.ids;
  // The strip's own buttons. Conditions and Uses expand the card with their drawer open, and Undo move draws as the undo arrow (3.3, 5.3, R13).
  const restButton = (id: string): ReactNode => {
    switch (id) {
      case "undoMove":
        return <UndoMoveButton tokenIds={undoIds} arrow="boxed" />;
      case "conditions":
        return <RestConditions ref={headIds.includes(id) ? undefined : drawers.ref("rest", id)} open={drawer === id} onClick={() => drawers.fromRest(id)} />;
      case "uses":
        return (
          <Open ref={drawers.ref("rest", id)} open={drawer === id} disabled={usesPresence === "loading"} onClick={() => drawers.fromRest(id)}>
            Uses
          </Open>
        );
      case "multiSelect":
        return (
          <TurnOnInBar on={multi} onChange={multiToggle.toggle}>
            Multi-select
          </TurnOnInBar>
        );
      case "details":
        return <Go onClick={props.onDetails}>Details</Go>;
      case END_TURN_STACKED:
        return <EndTurnPill waiting={endTurn.waiting} stack onClick={endTurn.end} />;
      case CLIMB_ICON:
        return climb ? <ClimbButton token={token} offer={climb} icon="boxed" /> : null;
      default:
        return button(id as BarButtonId);
    }
  };
  const headButton = (id: string): ReactNode => {
    switch (id) {
      case "conditions":
        return <RestConditions key={id} icon ref={drawers.ref("rest", id)} open={drawer === id} onClick={() => drawers.fromRest(id)} />;
      case "undoMove":
        return <UndoMoveButton key={id} tokenIds={undoIds} arrow="bare" />;
      case "crit":
        return head.critPlace;
      case CLIMB_ICON:
        return climb ? <ClimbButton key={id} token={token} offer={climb} icon="bare" /> : null;
      default:
        return button(id as BarButtonId);
    }
  };
  const restItems: RestItem[] = restIds.map((id) => ({ id, node: restButton(id) }));
  // What the quick row drew is out of the scrolling strip's rows below it. Before its first fit, every candidate counts as drawn. End turn drawn in either form is drawn.
  const inStrip = (id: string) => scrolls && (drawn ?? restIds).some((at) => at === id || (id === "endTurn" && at === END_TURN_STACKED) || (id === "climb" && at === CLIMB_ICON));
  const status = useRestStatus({ entry: lead ? entry : QUIET_ENTRY, idle: vitalsWords(split.line), critInRow: drawn === null || drawn.includes("crit") || head.holdsCrit, active: resting });

  const savesAndDefenses = short ? (
    <MoreStats more={split.more} block={block} />
  ) : (
    <>
      <SavesLine block={block} />
      <DefenseLines block={block} clamp />
    </>
  );

  const badgeText = badge ? <span style={{ flex: "none", color: theme.color.accentSoft, fontWeight: theme.weight.bold, fontVariantNumeric: "tabular-nums" }}>{badge} ft</span> : null;
  // A card too narrow for the badge in its header's one row shows it under the name instead (docs/design/design-v1-token-window.md 7.1). The strip has no such line.
  const badgeInHeader = resting || frame.header.badge;
  const menu = !resting && frame.header.menu;
  const headUnder = resting && scrolls;
  const joined = short && !resting;
  const hpAccess = entryAccess(actor, token, access);
  const topRef = useRef<HTMLDivElement>(null);
  const beside = useBesideHp(topRef, joined);
  const headAfter = joined && !beside;
  const hpLineId = useId();
  const hpNamed = joined && hpAccess !== null && split.line.some((item) => item.key === "hp");
  const hpHead = noHp ? null : <HpCardHead access={access} token={token} actor={actor} target={target} describedBy={deadLine ? deadLineId : undefined} alone={joined || headUnder} style={headAfter ? ON_ITS_OWN_ROW : joined ? besideHp() : undefined} />;
  const deadNote = deadLine ? <Help id={deadLineId}>{deadLine}</Help> : null;
  const passing = rows.passing.filter((id) => !inStrip(id) && (id !== "door" || door !== null));
  const play = rows.play.filter((id) => !inStrip(id));
  const goes = [
    ...(statBlock ? [<Go key="statBlock" onClick={() => openStatBlock(scope, ui, token.id)}>Stat block</Go>] : []),
    ...play.filter(leaves).map(button),
  ];
  // On a phone it stands where the strip has it, last in its row, so growing the bar takes nothing off it. The card of a creature that isn't the viewer's holds next to nothing else, so there it has the room at every size.
  const detailsHere = (rest !== null || (!access.dm && !access.owner)) && !inStrip("details") && (goes.length < 2 || (frame.strip?.width ?? 0) >= THREE_GOES_MIN);
  if (detailsHere) goes.push(<Go key="details" onClick={props.onDetails}>Details</Go>);
  const ways = { token, name: displayName(token, labels), details: !detailsHere && !inStrip("details"), onDetails: props.onDetails };
  const switches = rows.switches.filter((id) => !inStrip(id));

  const groundNotice = <GroundNotice token={token} />;
  /** The passing row over More, or what of it stands under the steppers: the switch of the last move, and the buttons a step brought. */
  const passingRow = (under: boolean) => {
    const here = passing.filter((id) => (id === "countLeg" ? under && !legOver : (underStepper && !buttonsOver) === under));
    if (here.length === 0) return null;
    const buttons = here.filter((id) => id !== "countLeg");
    const leg = here.length > buttons.length ? <div style={{ flex: `1 1 ${LEG_MIN}px`, minWidth: 0 }}>{button("countLeg")}</div> : null;
    // Go up's note stands right under its button, so there the switch comes after it, on a line of its own.
    const climbs = here.includes("climb");
    return (
      <div data-bar-row="passing">
        <Together dense>
          <Line dense>
            {buttons.map(button)}
            {climbs ? null : leg}
          </Line>
          {climbs ? <ClimbNote offer={climb} /> : null}
          {climbs ? leg : null}
        </Together>
      </div>
    );
  };

  return (
    <div style={{ display: "contents" }} {...guard}>
      <BarHeader
        // Two lines of the name at most: the frame's name holds all of it, and the token's plate shows it on the map.
        title={displayName(token, labels)}
        label={labelOf(labels, token)}
        status={resting ? status.node : undefined}
        hidden={hiding ? HIDDEN_WORDS : null}
        sentence={resting ? status.status.sentence : null}
        kept={headIds.map(headButton)}
        actions={badgeInHeader ? badgeText : null}
        menu={menu ? <CardMenu {...ways} onOpen={frame.raiseViewAs} /> : null}
        onClose={props.onClose}
      />
      {resting ? status.probe : null}
      <CardTop ref={topRef} resting={resting} joined={joined}>
        {/* The strip's status line holds the vitals while it rests. The entry after them keeps its place either way, so its field carries over (5.3). */}
        {resting ? null : <VitalsLine id={hpLineId} items={short ? split.line : items} end={badgeInHeader ? undefined : badgeText} style={headAfter ? ON_ITS_OWN_ROW : undefined} />}
        <CardGroup resting={resting} joined={joined}>
          {/* Mark dead has two fixed places, before the rows and after them, so Tab reaches it where it stands and the rows are never the ones that move: a field moved in the page loses its focus, and a phone its keyboard. */}
          {resting || headAfter ? null : hpHead}
          <div role={hpNamed ? "group" : undefined} aria-labelledby={hpNamed ? hpLineId : undefined} style={resting || !hpAccess ? { display: "contents" } : { minWidth: 0, gridColumn: joined ? WHOLE_ROW : undefined }}>
            {hpAccess ? (
              <HpEntry
                targets={[oneTarget(target, hpAccess, atZero, { name: displayName(token, labels), dead: life === "dead", max: actor?.hp?.max }, token)]}
                access={hpAccess}
                place="bar"
                onHolds={frame.onHpHolds}
                ways={frame.ways}
                healingSaid={healingSaid && !resting}
                describedBy={healingSaid && !resting ? deadLineId : undefined}
                rest={rest ? { resting, scrolls, items: restItems, shown: drawn, onFit: setDrawn, onStatus: setEntry, ...head.rest } : undefined}
              />
            ) : resting ? (
              <RestRow items={restItems} onFit={setDrawn} />
            ) : null}
          </div>
          {resting || !headAfter ? null : hpHead}
          {/* Under the rows, so a creature that dies moves none of them. */}
          {resting || !deadNote ? null : joined ? <div style={ON_ITS_OWN_ROW}>{deadNote}</div> : deadNote}
        </CardGroup>
      </CardTop>

      {/* The scrolling strip holds the rest of the card under its quick row, in the open card's order (5.4). */}
      {resting && !scrolls ? null : (
        <>
          {headUnder && (hpHead || deadNote) ? (
            <Together dense>
              {hpHead}
              {deadNote}
            </Together>
          ) : null}
          {life === "dying" && access.deathSaves && actor?.deathSaves ? (
            <DeathSaves
              saves={actor.deathSaves}
              canEdit
              target={target}
              onChange={(ok, fail) => actions.dispatch({ t: "actor.deathSave", target, ok, fail })}
            />
          ) : null}

          {goes.length > 0 || play.length > 0 || effects.length > 0 || drawer === "conditions" || drawer === "uses" ? (
            <Together dense>
              <PlayRow goes={goes} acts={play.filter((id) => !leaves(id) && id !== "hidden").map(button)} end={play.includes("hidden") ? button("hidden") : null} opened={drawer === "conditions" || drawer === "uses"} />
              {drawer === "conditions" ? <QuickConditions lit={(key) => (effects.some((e) => e.key === key) ? "all" : "none")} loses={access.dm ? undefined : (key) => conditionLoss(effects.filter((e) => e.key === key))} onToggle={toggleEffect} {...drawers.grid} /> : null}
              {drawer === "uses" && rows.play.includes("uses") ? <UsesDrawer target={target} name={displayName(token, labels)} onClose={drawers.close} folded={frame.rest !== null} /> : null}
              {/* Under the row and what it opened: a condition put on or taken off there moves no button and no tile. */}
              <OnIt effects={effects} />
            </Together>
          ) : null}

          {passingRow(false)}
          {groundOver || !underStepper ? groundNotice : null}

          {savesAndDefenses}

          {/* What it rides or carries, each a tap away, so a phone reaches a rider that hides its mount (docs/design/design-v1-attach.md 4.4). */}
          <GroupLine token={token} />

          {menu ? null : <CardWays {...ways} />}

          {/* The DM's and an owner's list is long. On another's token it is two or three things, which stand open. */}
          <CardMore folds={moreFolds} holds={moreHolds(rows, elevates)}>
            {legOver && passing.includes("countLeg") ? <div data-bar-row="passing">{button("countLeg")}</div> : null}
            {elevates || access.dm || access.owner ? (
              <Together dense>
                {elevates ? (
                  <StepperRow label="Elevation" term="elevation">
                    <Step
                      label="Elevation"
                      value={token.elevation ?? 0}
                      by={5}
                      unit="ft"
                      fill
                      min={-MAX_FEET}
                      max={MAX_FEET}
                      keys={keyed.step("elevation", "Down 5 feet", "Up 5 feet")}
                      onChange={(elevation) => {
                        steppedAt.current = performance.now();
                        actions.dispatch({ t: "token.update", tokenId: token.id, patch: { elevation } });
                      }}
                    />
                  </StepperRow>
                ) : null}
                {access.dm || (access.owner && !token.locked) ? <SizeRow token={token} owner={access.owner} canResize={access.resize} /> : null}
                {access.canEditToken("altImages") ? (
                  <AltImagesRow token={token} aspect={footprint(token).w / footprint(token).h} onPatch={(patch) => actions.dispatch({ t: "token.update", tokenId: token.id, patch })} />
                ) : null}
              </Together>
            ) : null}
            {passingRow(true)}
            {underStepper && !groundOver ? groundNotice : null}
            {switches.length > 0 ? <div>{switches.map(button)}</div> : null}
            {rows.deeds.length > 0 ? (
              <Together dense>
                <DeedsRow ids={rows.deeds} button={button} />
                {rows.deeds.includes("detach") ? <DetachNote detach={detach} /> : null}
                {drawer === "floor" ? <MoveToFloorList tokens={[token]} onMoved={() => setDrawer(null)} reveal /> : null}
              </Together>
            ) : null}
            {rows.away ? button(rows.away) : null}
          </CardMore>
        </>
      )}
    </div>
  );
}

/** The furthest a token stands above or below the ground (shared/protocol.ts). */
const MAX_FEET = 100_000;

/**
 * The vitals and the HP rows at the top of an open card. They stay under
 * the header while the rest scrolls, where the card is tall enough for both
 * (FrameControls.pinTop), so they are in the same place at every moment.
 * Several rolled amounts under the field leave the rest too little room, and
 * then all of it scrolls (barDock.ts topStays). At
 * rest the box is not there for the layout, and the HP field inside it keeps
 * what was typed through Expand and Collapse. `joined`, on a short card, its
 * first line has a second column for Mark dead.
 */
function CardTop(props: { ref?: Ref<HTMLDivElement>; resting: boolean; joined?: boolean; children: ReactNode }) {
  const { pinTop } = useContext(FrameContext);
  if (props.resting) return <div ref={props.ref} style={{ display: "contents" }}>{props.children}</div>;
  const pinned: CSSProperties | null = pinTop === null ? null : { position: "sticky", top: pinTop, zIndex: 1, background: theme.color.surface, paddingBottom: theme.space(2), marginBottom: -theme.space(2) };
  return (
    <div
      ref={props.ref}
      {...{ [CARD_TOP_ATTR]: pinned ? "stays" : "" }}
      style={{ display: "grid", gridTemplateColumns: props.joined ? "minmax(0, 1fr) auto" : "minmax(0, 1fr)", columnGap: theme.space(2), rowGap: props.joined ? CARD_GAP : theme.space(2), ...pinned }}
    >
      {props.children}
    </div>
  );
}

const WHOLE_ROW = "1 / -1";
/** Mark dead at the end of the numbers' line: its tap area reaches into the gaps over and under the line, which stays as low as its words. */
const besideHp = (): CSSProperties => ({ marginBlock: -(theme.touch - SHIELD_LINE) / 2 });
const ON_ITS_OWN_ROW: CSSProperties = { gridColumn: WHOLE_ROW };

/**
 * Whether a short card's line with the HP has the room for Mark dead at its
 * end. Without it Mark dead stands under the HP rows, since a second line
 * over them would push them down. The line is read at the width its words
 * take in one line, so where Mark dead stands never changes the answer.
 *
 * Mark dead is drawn anew as it changes places, so focus on it goes along.
 */
function useBesideHp(top: RefObject<HTMLDivElement | null>, joined: boolean): boolean {
  const [beside, setBeside] = useState(true);
  const focused = useRef(false);
  const read = () => {
    const box = top.current;
    const line = box?.querySelector<HTMLElement>("[data-vitals]");
    const dead = box?.querySelector<HTMLElement>("[data-dead-or-back]");
    if (!joined || !box || box.offsetWidth === 0) return;
    // A viewer who has no such button has the whole row for the numbers.
    if (!line || !dead) return setBeside(false);
    line.style.width = "max-content";
    const words = line.offsetWidth;
    line.style.width = "";
    focused.current = dead.contains(document.activeElement);
    setBeside(words + theme.space(2) + dead.offsetWidth <= box.offsetWidth);
  };
  // Before the next reading, which finds the new button without focus. Whoever has gone on to another control meanwhile keeps it.
  useLayoutEffect(() => {
    if (focused.current && document.activeElement === document.body) top.current?.querySelector<HTMLElement>("[data-dead-or-back] button")?.focus();
  }, [top, beside]);
  useLayoutEffect(read);
  useEffect(() => {
    const box = top.current;
    if (!joined || !box) return;
    const observer = new ResizeObserver(read);
    observer.observe(box);
    return () => observer.disconnect();
  }, [top, joined]);
  return beside;
}

/** Marks the card's top, "stays" while it does, so what scrolls into view keeps clear of it (BarFrame's measure). */
const CARD_TOP_ATTR = "data-card-top";

/** The line "Hit Points" over the rows that change them, as far apart as any section label and its content. It is no box at all while the strip rests, nor on a short card, where the rows stand under the line with the HP. */
function CardGroup(props: { resting: boolean; joined: boolean; children: ReactNode }) {
  return <div style={props.resting || props.joined ? { display: "contents" } : { display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: theme.space(2) }}>{props.children}</div>;
}

/** What takes the panel to another page, and does nothing here. */
const leaves = (id: BarButtonId) => id === "roll";

/**
 * What a turn needs, on two lines: what goes to a page, words with an arrow,
 * over what opens or acts here, in boxes. On one line the gaps can't be
 * equal, since the words carry their tap area where a box draws its edge.
 * `end` stands at the right end, apart from what opens a list. A card too
 * narrow for all the boxes keeps those after the first together, so none is
 * left alone on a second line.
 *
 * While one of the boxes has its list open under the row (`opened`), the row
 * stays in view as the list scrolls, so what closes the list is always there.
 */
function PlayRow(props: { goes: ReactNode[]; acts: ReactNode[]; end: ReactNode; opened: boolean }) {
  const [first, ...others] = props.acts;
  const end = props.end ? <div style={{ marginInlineStart: "auto" }}>{props.end}</div> : null;
  const { openerRow } = useContext(FrameContext);
  const row = useRef<HTMLDivElement>(null);
  const wasOpened = useRef(props.opened);
  // Scrolled down its list, the row would leave with the press that closes the list.
  useLayoutEffect(() => {
    if (wasOpened.current && !props.opened) row.current?.scrollIntoView({ block: "nearest" });
    wasOpened.current = props.opened;
  }, [props.opened]);
  // The scroll padding still counts the row then, so it lands where it stood.
  const style: CSSProperties | undefined = openerRow === null ? undefined : { scrollMarginTop: -openerRow.height, ...(props.opened ? { position: "sticky", top: openerRow.top, zIndex: 1, background: theme.color.surface } : null) };
  return (
    <>
      {props.goes.length > 0 ? (
        <div data-bar-row="goes">
          <Line dense>{props.goes}</Line>
        </div>
      ) : null}
      {props.acts.length > 0 || end ? (
        <div ref={row} data-bar-row="play" {...(props.opened ? { [OPENER_ROW_ATTR]: "" } : null)} style={style}>
          <Line dense>
            {first}
            {others.length > 0 ? (
              <div style={{ flex: "1 1 auto", minWidth: 0 }}>
                <Line dense>
                  {others}
                  {end}
                </Line>
              </div>
            ) : (
              end
            )}
          </Line>
        </div>
      ) : null}
    </>
  );
}

/**
 * What is done to a token a few times a night, two by two from the last
 * button back, so a card too narrow for one line never leaves one alone on
 * its second. What most cards don't have stands on lines of its own under
 * them: it moves no other button as it comes and goes.
 */
function DeedsRow(props: { ids: readonly BarButtonId[]; button(id: BarButtonId): ReactNode }) {
  const usual = props.ids.filter((id) => id !== "allOfKind" && id !== "snapToGrid");
  const pairs: BarButtonId[][] = [];
  for (let end = usual.length; end > 0; end -= 2) pairs.unshift(usual.slice(Math.max(0, end - 2), end));
  return (
    <div data-bar-row="deeds">
      <Together dense>
        {pairs.length > 0 ? (
          <Line dense>
            {pairs.map((pair) => (
              <Line key={pair.join()} dense>
                {pair.map(props.button)}
              </Line>
            ))}
          </Line>
        ) : null}
        {props.ids.includes("allOfKind") ? <Line dense>{props.button("allOfKind")}</Line> : null}
        {props.ids.includes("snapToGrid") ? <Line dense>{props.button("snapToGrid")}</Line> : null}
      </Together>
    </div>
  );
}

/** What a token has on it, each by its icon and its full name. */
function OnIt(props: { effects: readonly Effect[] }) {
  if (props.effects.length === 0) return null;
  return (
    <ul aria-label="On it" style={{ listStyle: "none", padding: 0, margin: 0, display: "flex", flexWrap: "wrap", gap: `${theme.space(1)}px ${theme.space(3)}px` }}>
      {props.effects.map((effect) => (
        <li key={effect.id} style={{ display: "inline-flex", alignItems: "center", gap: theme.space(1.5), minHeight: 24, fontSize: theme.font.small, fontVariantNumeric: "tabular-nums" }}>
          <EffectIcon effect={effect} size={20} />
          {effectChip(effect).label}
          {effect.hiddenFromPlayers ? <span style={{ color: theme.color.textMuted }}>(hidden)</span> : null}
        </li>
      ))}
    </ul>
  );
}

function HideOrShow(props: { hidden: boolean; onChange(): void }) {
  const keyed = useKeyed();
  const face = HIDE_OR_SHOW[props.hidden ? 1 : 0];
  const name = props.hidden ? "Show to players" : "Hide from players";
  return (
    <Act players={face.players} faces={HIDE_OR_SHOW} aria-label={name} title={name} {...keyed.on("hide", name)} onClick={props.onChange}>
      {face.words}
    </Act>
  );
}

/**
 * The bar for several selected tokens (features sections 5 and 10, and
 * docs/design/design-v1-dm-tools.md 3.5): who is in the group, one HP entry for
 * all of them, dragging any of them moves the group (lib/group.ts), and the
 * edits that make sense for a group, in the order one token's card has
 * them: conditions, and for the DM Roll, Hide, Save and Add to the fight, and
 * behind More elevation, Multi-select, Locked and Delete. The header's dots
 * hold what is set up for a group. An action shows only
 * when the viewer may apply it to every selected token, so nothing here is
 * refused. Each tap is one undo step.
 */
export function GroupActionBar(props: {
  tokens: readonly ViewToken[];
  /** How many of them this member may move: a drag moves only those. */
  movable: number;
  anchor: Point;
  viewport: Size;
  tokenHeight: number;
  onClose(): void;
  onShift?(shiftAt: (down: number) => number, dropped: boolean): void;
  onClearWindow?(tokenId: string): void;
}) {
  const { tokens } = props;
  const { access } = useGroupHp(tokens);
  return (
    <BarFrame
      hpAccess={access === "none" ? null : access}
      anchor={props.anchor}
      viewport={props.viewport}
      tokenHeight={props.tokenHeight}
      // One opening while the group grows and shrinks, which keeps this bar mounted.
      opening="group"
      onShift={props.onShift}
      onClearWindow={props.onClearWindow}
      label={`${tokens.length} selected tokens`}
      dock={{ text: `${tokens.length} selected`, show: `Show actions for ${tokens.length} selected tokens`, closeLabel: "Deselect all", close: props.onClose }}
    >
      <GroupBarBody tokens={tokens} movable={props.movable} onClose={props.onClose} />
    </BarFrame>
  );
}

/** The group's bar inside its frame, which tells it whether it rests as an upright phone's strip. */
function GroupBarBody(props: { tokens: readonly ViewToken[]; movable: number; onClose(): void }) {
  const labels = useLabels();
  const { tokens } = props;
  const frame = useContext(FrameContext);
  const ui = useRoomUi();
  const actions = useRoomActions();
  const multi = useRoomView((s) => s.local.multi);
  const you = useRoomView((s) => s.you);
  const characters = useRoomView((s) => s.floorView?.characters ?? NO_CHARACTERS);
  const playersApplyDamage = useRoomView((s) => s.floorView?.meta.settings.playersApplyDamage ?? false);
  // A start still waiting for its answer counts, so the fight's button adds behind it rather than starting another, and Hidden shows the rows it sent.
  const fight = useFightAhead();
  // A creature with a row by any token is in the fight (D-261128-039): the DM's rows name theirs, and a row still on its way, of a token the selection on this floor offered, is read off the floor's copy.
  const floorTokens = useRoomView((s) => s.floorView?.tokens);
  const creatureOf = useMemo((): CreatureOf => (entry) => creatureKey({ tokens: floorTokens ?? {} }, entry), [floorTokens]);
  const members = useRoomView((s) => s.floorView?.members);
  const floorView = useRoomView((s) => s.floorView);
  const openness = useCallback(({ id }: { id: string }) => {
    const token = floorTokens?.[id];
    return token !== undefined && members !== undefined ? tokenOpenness({ members, characters }, token) : 0;
  }, [floorTokens, members, characters]);
  const seen = useCallback(({ id }: { id: string }) => {
    const token = floorView?.tokens[id];
    return floorView != null && token !== undefined && playersSee(floorView, token);
  }, [floorView]);
  const [drawer, setDrawer] = useState<Drawer>(null);
  const [more, setMore] = useState(false);
  const moreButton = useRef<HTMLButtonElement>(null);
  const offers = useMemo(
    () => groupOffers(tokens, { role: you?.role ?? "player", memberId: you?.memberId, characters, playersApplyDamage }),
    [tokens, you, characters, playersApplyDamage],
  );
  const creatures = useMemo(() => groupCreatures(tokens, characters), [tokens, characters]);
  const elevation = sharedElevation(tokens);
  const ids = tokens.map((t) => t.id);
  const send = (ops: readonly ClientOp[]) => {
    if (ops.length > 0) dispatchGesture(actions, ops);
  };
  const hidden = flagLit(tokens, "hidden");
  const locked = flagLit(tokens, "locked");
  // The rows join by the rule every path into a fight shares (combat/state.ts useFightJoin), reading their blocks for the DM only.
  const joining = useMemo(() => (offers.dm ? fightCandidates(tokens, fight, creatureOf, openness, seen) : []), [offers.dm, tokens, fight, creatureOf, openness, seen]);
  const join = useFightJoin(joining);
  const joinState = join.stateOf(joining);
  const outOfFight = fightCandidates(tokens, fight, creatureOf).length;
  const scope = useRoomScope();
  const anyPlayed = useRoomView((s) => (s.floorView ? offersRequest(s.floorView, tokens, labels) : false));
  const openRolls = useOpenRollOptions();
  const undoOffer = useStore(useScoped(lastMoveSlot), offered);
  const rest = frame.rest;
  const resting = rest?.resting === true;
  const scrolls = resting && rest.scrolls;
  const drawers = useRestDrawers(rest, drawer, setDrawer);
  const multiToggle = useMultiToggle(rest, multi);
  useConditionsKey(offers.conditions && !frame.folded, drawers.openByKey);
  const [entry, setEntry] = useState<EntryStatus>(QUIET_ENTRY);
  // The ids the quick row drew (RestRow's fit), null until it first fits.
  const [drawn, setDrawn] = useState<readonly string[] | null>(null);
  const lead = useGroupHp(tokens).access !== "none";
  // The group's strip (docs/design/design-v1-bar-compact.md 9.4): its entry as the lead, then these.
  const restIds = rest ? groupRestButtons({ dm: offers.dm, lead, conditions: offers.conditions, undoMove: offersUndo(undoOffer, ids) }).filter((id) => id !== "mode") : [];
  const inStrip = (id: string) => scrolls && (drawn ?? restIds).includes(id);
  const head = useRestHead(restIds, drawn, scrolls, entry);
  const headIds = head.ids;
  const names = tokens.map((t) => displayName(t, labels)).join(", ");
  // With nothing else to say, the status line names who is selected, as the line under the expanded bar's header does.
  const status = useRestStatus({ entry, idle: [names], critInRow: drawn === null || drawn.includes("crit") || head.holdsCrit, active: resting });

  const keyed = useKeyed();
  const { folds } = usePanelFolds();
  const allHidden = hidden === "all";
  const guard = drawers.guard(useSwapGuard([drawer, folds["card.more"], hidden, outOfFight > 0, resting].join()));
  const hiddenButton = (
    <HideOrShow
      key="hidden"
      hidden={allHidden}
      onChange={() => {
        const patch = flagPatch(tokens, "hidden");
        send([...updateManyOps(ids, patch), ...(patch.visibility === "all" ? shownRowOps(fight, ids) : [])]);
      }}
    />
  );
  const rollButton = (
    <Go key="roll" onClick={openRolls}>
      Roll
    </Go>
  );
  const groupSave = useGroupSaveStart(ids);
  const restItems: RestItem[] = restIds.map((id) => ({
    id,
    node:
      id === "conditions" ? (
        <RestConditions ref={headIds.includes(id) ? undefined : drawers.ref("rest", id)} open={drawer === "conditions"} onClick={() => drawers.fromRest("conditions")} />
      ) : id === "undoMove" ? (
        <UndoMoveButton tokenIds={ids} arrow="boxed" />
      ) : id === "roll" ? (
        rollButton
      ) : id === "hidden" ? (
        hiddenButton
      ) : (
        <TurnOnInBar on={multi} onChange={multiToggle.toggle}>
          Multi-select
        </TurnOnInBar>
      ),
  }));
  const menu = offers.dm ? (
    <Open ref={moreButton} sign="dots" menu="dialog" open={more} onClick={() => setMore(true)}>
      {`More for ${tokens.length} tokens`}
    </Open>
  ) : null;
  const menuInHeader = !resting && frame.header.menu;
  const count = (flag: (t: ViewToken) => boolean) => tokens.filter(flag).length;

  return (
    <div style={{ display: "contents" }} {...guard}>
      <BarHeader title={`${tokens.length} selected`} status={resting ? status.node : undefined} hidden={hidden === "none" ? null : allHidden ? HIDDEN_WORDS : `${count((t) => t.visibility === "dm")} of ${tokens.length} hidden from players`} sentence={resting ? status.status.sentence : null} kept={headIds.map((id) => (id === "crit" ? head.critPlace : id === "undoMove" ? <UndoMoveButton key={id} tokenIds={ids} arrow="bare" /> : id === "conditions" ? <RestConditions key={id} icon ref={drawers.ref("rest", id)} open={drawer === "conditions"} onClick={() => drawers.fromRest("conditions")} /> : rollButton))} menu={menuInHeader ? menu : null} onClose={props.onClose} closeLabel="Deselect all" />
      {resting ? status.probe : null}
      <CardTop resting={resting}>
        {/* The names stand in the strip's status line while it rests, so they are hidden there, and the entry after them keeps its place. */}
        <div hidden={resting} style={{ color: theme.color.textMuted, overflowWrap: "anywhere" }}>
          {names}
        </div>
        {lead ? <GroupBarHp tokens={tokens} rest={rest ? { resting, scrolls, items: restItems, shown: drawn, onFit: setDrawn, onStatus: setEntry, ...head.rest } : undefined} /> : resting ? (
          <>
            <GroupBarHp tokens={tokens} rest={{ resting, scrolls, items: restItems, shown: drawn, onFit: setDrawn, onStatus: setEntry, ...head.rest }} />
            <RestRow items={restItems} onFit={setDrawn} />
          </>
        ) : (
          <GroupBarHp tokens={tokens} />
        )}
      </CardTop>
      {resting && !scrolls ? null : (
        <>
          {offers.conditions || offers.dm ? (
            <Together dense>
              <PlayRow
                opened={drawer === "conditions"}
                goes={
                  offers.dm
                    ? [
                        ...(inStrip("roll") ? [] : [rollButton]),
                        <Go key="save" onClick={groupSave.start}>
                          Save
                        </Go>,
                        ...(anyPlayed
                          ? [
                              <Go key="ask" onClick={() => openAsk(scope, { kind: "selection", tokenIds: ids })}>
                                Request a roll
                              </Go>,
                            ]
                          : []),
                      ]
                    : []
                }
                acts={[
                  ...(offers.conditions && !inStrip("conditions")
                    ? [
                        <Open key="conditions" ref={drawers.ref("play", "conditions")} open={drawer === "conditions"} {...keyed.on("conditions", "Conditions")} onClick={() => drawers.toggle("conditions")}>
                          Conditions
                        </Open>,
                      ]
                    : []),
                ]}
                end={offers.dm && !inStrip("hidden") ? hiddenButton : null}
              />
              {drawer === "conditions" && offers.conditions ? (
                <QuickConditions lit={(key) => conditionLit(creatures, key)} loses={offers.dm ? undefined : (key) => conditionLoss(creatures.flatMap((c) => c.effects.filter((e) => e.key === key)))} onToggle={(key) => send(conditionOps(creatures, key, actions.newId))} {...drawers.grid} />
              ) : null}
            </Together>
          ) : null}
          {offers.dm && (groupSave.confirm !== null || outOfFight > 0) ? (
            <Together dense>
              {groupSave.confirm}
              {outOfFight > 0 ? (
                <Line dense>
                  <Act icon="combat" busy={joinState === "loading"} busyWords="Loading their numbers" why={joinState === "failed" ? "The stat blocks did not load." : undefined} onClick={() => send(fightOps(tokens, fight, actions.newId, join.mark, creatureOf, openness, seen))}>
                    {fight ? "Add to the fight" : "Start a fight"}
                  </Act>
                </Line>
              ) : null}
              {outOfFight > 0 && joinState === "failed" ? <SrdLoadFailed what="The stat blocks" inline /> : null}
            </Together>
          ) : null}
          {/* Under what play needs, so none of it moves as this comes and goes. */}
          {inStrip("undoMove") || !offersUndo(undoOffer, ids) ? null : (
            <Line dense>
              <UndoMoveButton tokenIds={ids} />
            </Line>
          )}
          {menu !== null && !menuInHeader ? <Line dense>{menu}</Line> : null}
          <CardMore folds={frame.rest === null && offers.dm} holds={offers.elevation ? "Elevation, lock, delete" : "Lock, delete"}>
            {offers.elevation ? (
              <StepperRow label="Elevation" term="elevation">
                <GroupSteps now={elevation} keys={keyed.step("elevation", "All down 5 feet", "All up 5 feet")} onStep={(by) => send(elevationOps(tokens, by))} />
              </StepperRow>
            ) : null}
            <div>
              {inStrip("multiSelect") ? null : (
                <TurnOn ref={multiToggle.ref} on={multi} help={props.movable < 2 ? undefined : props.movable === tokens.length ? "Drag any of them to move them all." : `A drag moves the ${props.movable} of them you may move.`} onChange={multiToggle.toggle}>
                  Multi-select
                </TurnOn>
              )}
              {offers.dm ? (
                <TurnOn on={locked === "all"} keys={keyed.of("lock", "Locked")} help={locked === "some" ? `${count((t) => t.locked)} of ${tokens.length} are locked.` : undefined} onChange={() => send(updateManyOps(ids, flagPatch(tokens, "locked")))}>
                  Locked
                </TurnOn>
              ) : null}
            </div>
            {offers.dm ? (
              <AwayRow
                about={aboutOf([...ids].sort())}
                lost="Their HP, conditions and notes go too. Characters stay."
                question={`Delete ${tokens.length} tokens?`}
                shortcut="delete"
                onRemove={() => {
                  send(deleteManyOps(ids));
                  props.onClose();
                }}
              >
                Delete
              </AwayRow>
            ) : null}
          </CardMore>
        </>
      )}
      {more ? <GroupMoreSheet tokens={tokens} opener={moreButton} onClose={() => setMore(false)} /> : null}
    </div>
  );
}

/**
 * Elevation for several creatures, each of which goes up or down from where
 * it stands. Their one height stands between the two, or "Mixed", and since
 * no typed number would mean that, there is no field.
 */
function GroupSteps(props: { now: number | null; keys: { down: Keyed; up: Keyed } | undefined; onStep(by: number): void }) {
  const { keys } = props;
  return (
    <div {...KEY_REPEATS} style={{ display: "flex", alignItems: "center", gap: theme.space(1) }}>
      <Act aria-label="All down 5 feet" title={keys?.down.title} aria-keyshortcuts={keys?.down.aria} onClick={() => props.onStep(-5)}>
        {"\u22125"}
      </Act>
      <span role="status" style={{ minWidth: 56, textAlign: "center", fontWeight: theme.weight.bold, fontVariantNumeric: "tabular-nums" }}>
        {props.now === null ? "Mixed" : `${props.now} ft`}
      </span>
      <Act aria-label="All up 5 feet" title={keys?.up.title} aria-keyshortcuts={keys?.up.aria} onClick={() => props.onStep(5)}>
        +5
      </Act>
    </div>
  );
}

/**
 * A bar's Roll (docs/design/design-v1-roll-options.md 4.1): the Dice panel, asked
 * to scroll to the roll options. A bar shows only for a selection, so the
 * options already name its tokens or group. A player's earlier pick of
 * another of their creatures gives way, so the options are this token's. A
 * group save shown in the panel steps back to the first page, where its
 * row still opens it, so the Roll never lands on another page.
 */
function useOpenRollOptions(): () => void {
  const ui = useRoomUi();
  const options = useOptionStore();
  const groupSave = useGroupSaveStore();
  return () => {
    options.setState((s) => ({ focus: s.focus + 1, picked: null }));
    if (groupSave.getState().shownIn === "dice") groupSave.setState({ shownIn: null });
    ui.openPanel("dice");
  };
}

/** Whether the turn is the viewer's own, as the strip's End turn reads it (InitiativeStrip.tsx EndTurnButton): never the DM's. */
function useYourTurn(): boolean {
  const entries = useSortedEntries();
  const activeEntryId = useRoomView((s) => s.floorView?.encounter?.activeEntryId ?? null);
  const facts = useRowFacts();
  return turnStatus({ entries, activeEntryId, mine: facts.mine }) === "yours";
}

/**
 * The group bar's Save (docs/design/design-v1-qol.md 3, Q8, QD-OPUS-27): the group
 * save page for the selection, as the Dice panel's "Set up a group save"
 * opens it, with its own ability picker, its rows following the selection
 * until the roll. A page that already holds work asks first, here where
 * Save was pressed, as every start does (ReplaceConfirm).
 */
function useGroupSaveStart(tokenIds: readonly string[]): { start(): void; confirm: ReactNode } {
  const startSave = useStartGroupSave();
  const [pending, setPending] = useState<StartInput | null>(null);
  const start = () => {
    const input: StartInput = { source: { kind: "selection", tokenIds: [...tokenIds], live: true }, test: { kind: "save", ability: "dex" }, dc: null, panel: "dice" };
    setPending(startSave(input) ? null : input);
  };
  const confirm = pending ? (
    <ReplaceConfirm
      onDiscard={() => {
        if (startSave(pending, { replace: true })) setPending(null);
      }}
      onKeep={() => setPending(null)}
    />
  ) : null;
  return { start, confirm };
}

/** The group's HP entry, and the strip's lead on an upright phone. */
function GroupBarHp(props: { tokens: readonly ViewToken[]; rest?: HpRest }) {
  const { onHpHolds, ways } = useContext(FrameContext);
  return <GroupHpEntry tokens={props.tokens} place="bar" rest={props.rest} ways={ways} onHolds={onHpHolds} />;
}

/**
 * What the resting strip's header holds of what its row left out
 * (barButtons.ts restHeadButtons), and the place in it that the HP entry
 * draws Crit into, so the toggle keeps the entry's own state wherever it
 * stands. The alerts' summary takes the whole of the header's room.
 */
function useRestHead(restIds: readonly string[], drawn: readonly string[] | null, scrolls: boolean, entry: EntryStatus) {
  const { strip } = useContext(FrameContext);
  const [place, setPlace] = useState<HTMLElement | null>(null);
  const holds = strip !== null && !scrolls;
  const ids = holds ? restHeadButtons(entry.critOffered ? ["crit", ...restIds] : restIds, drawn, strip.width) : [];
  const free = holds && strip.summary === null;
  const critInHead = free && headHoldsCrit(strip.width);
  return {
    ids,
    holdsCrit: critInHead && ids.includes("crit"),
    rest: { critInHead, conditionsInHead: free && headHoldsConditionsAlone(strip.width), critPlace: place, ways: strip?.ways ?? "frame" },
    critPlace: <span key="crit" ref={setPlace} style={{ flex: "none", display: "flex" }} />,
  };
}

/** The strip's Conditions, which expands the card with its drawer open: in its quick row, or its icon alone in its header where the row has no room (barButtons.ts restHeadButtons). */
function RestConditions(props: { ref?: Ref<HTMLButtonElement>; open: boolean; onClick(): void; icon?: boolean }) {
  const own = { ref: props.ref, open: props.open, onClick: props.onClick, ...useKeyed().on("conditions", "Conditions") };
  return props.icon ? (
    <Open {...own} icon="conditions" alone="bare">
      Conditions
    </Open>
  ) : (
    <Open {...own}>Conditions</Open>
  );
}

/**
 * A player's way to take back the moves they just made with a finger
 * (features 13), newest first, shown while the move is the newest change of
 * theirs this device knows of (undoMove.ts). The server answers with what
 * it undid, or that the move is no longer the newest step when another
 * device changed the stack meanwhile.
 */
function UndoMoveButton(props: { tokenIds: readonly string[]; arrow?: "boxed" | "bare" }) {
  const actions = useRoomActions();
  const offer = useStore(useScoped(lastMoveSlot), offered);
  const unavailable = useRoomView((s) => s.connection !== "open" || !!s.history?.pending);
  const preview = usePreview() !== null;
  const blocked = unavailable || preview;
  if (!offer || !offersUndo(offer, props.tokenIds)) return null;
  // The button goes with the move it took back, Roll taking the strip's place, so focus moves to the bar's frame, as Revive's does (D-261024-42).
  const undo = (event?: { detail: number }) => {
    const pressed = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    actions.undo({ ...undoOf(offer), control: "token-undo", detail: event?.detail });
    handFocusOn(pressed?.closest<HTMLElement>(BAR_FRAME), [":scope"]);
  };
  // The strip's is the undo arrow alone, named and tipped "Undo move" as the top bar's Undo is, so it fits Roll's place (docs/design/design-v1-bar-compact.md R13) or the header, where it is plain as the buttons beside it.
  return (
    <Act icon="undo" alone={props.arrow} disabled={blocked} onClick={undo}>
      Undo move
    </Act>
  );
}

/** The stop its last move of the turn went to. A resize's leg, or a squeeze's in place, is no move, so it has nothing to stop counting (docs/design/design-v1-token-window.md 8.7). */
function lastLeg(path: ReturnType<typeof pathNow>, token: ViewToken) {
  const [before, last] = path?.stops.slice(-2) ?? [];
  return before && last && !reshapeLeg(before, last, stopFootprint(token)) ? last : null;
}

/**
 * "Last move uses no Speed" (features section 4), for the DM and the
 * creature's owners, on the active creature once it has moved this turn: its
 * last move, such as a shove, Misty Step or a teleport, stops counting against
 * its speed and the trail draws it faint. On while it does not count, and
 * turned off it counts again. A player's own mark, while this
 * device knows it is their newest change, is taken back with an undo
 * instead, so the move's own "Undo move" is offered again after it.
 */
function CountLeg(props: { token: ViewToken }) {
  const actions = useRoomActions();
  const role = useRoomView((s) => s.you?.role ?? "player");
  const encounter = useRoomView((s) => s.floorView?.encounter);
  const slot = useScoped(lastMoveSlot);
  const offer = useStore(slot, offered);
  const undoing = useStore(slot, (s) => s.undoing !== null);
  const historyBlocked = useRoomView((s) => s.connection !== "open" || !!s.history?.pending);
  const preview = usePreview() !== null;
  const last = lastLeg(pathNow(encounter, props.token, role), props.token);
  if (!last) return null;
  const off = last.uncounted === true;
  const press = () => {
    // The card's undo waits for the server, and a second press meanwhile would act on a mark about to change.
    if (undoing || historyBlocked || preview) return;
    if (offer && offersMarkUndo(offer, props.token.id)) actions.undo({ ...undoOf(offer), control: "token-count-undo" });
    else actions.dispatch({ t: "token.countLeg", tokenId: props.token.id, counts: off });
  };
  return (
    <TurnOn on={off} help="For a shove or a teleport." disabled={undoing || historyBlocked || preview} onChange={press}>
      Last move uses no Speed
    </TurnOn>
  );
}

/**
 * What a bar's frame hands its header and its rows: the header's handle,
 * with its grip, and stickiness, Reset while the window docks away from
 * its default (docs/design/design-v1-token-window.md 4.4), an upright phone's
 * resting strip and its Expand and Collapse (docs/design/design-v1-bar-compact.md
 * 9.2), the narrow header's grip and badge (7.1), and whether the bar is
 * short.
 */
type FrameControls = {
  handle: PaneHandle | null;
  sticky: boolean;
  place: { moved: boolean; reset(): void; closeRef: RefObject<HTMLButtonElement | null>; onResetFocus(focused: boolean): void } | null;
  /**
   * The bar spans an upright phone: it rests as the strip or is expanded,
   * and the button left of Close switches. `scrolls` is the strip where
   * Expand is not offered, which holds the whole bar under its quick row
   * and scrolls (5.4). `words` is a strip wide enough for Expand's and
   * Collapse's words beside the chevron. Null where the bar docks or opens
   * compact.
   */
  rest: { resting: boolean; scrolls: boolean; expand(): void; collapse(): void; words: boolean } | null;
  /** The grip a button, its dots or nothing, whether the header holds the menu, and where an elevation badge goes, by the card's width (barDock.ts headerLayout). */
  header: HeaderLayout;
  /** How far from the card's top its vitals and HP rows stay while the rest scrolls, or null where the card is too short for that. */
  pinTop: number | null;
  /** How far from the card's top the row whose button opened a list stays while the list scrolls (PlayRow), and its height, or null with no list open or where that leaves the list too little room. */
  openerRow: { top: number; height: number } | null;
  /** The bar has under 300 px where it stands (barButtons.ts barShort), whatever its content. */
  short: boolean;
  /** How the open card's HP entry shows its ways (barButtons.ts cardWaysForm). */
  ways: WaysForm;
  /** Hears whether the HP field holds something (HpEntry's onHolds). */
  onHpHolds(holds: boolean): void;
  /** Stands the bar over the notices while a popover of its own is open (docs/design/design-v1-tool-options.md 7.6). */
  raiseAttach(on: boolean): void;
  raiseViewAs(on: boolean): void;
  /** The strip's own controls for its header, while the bar spans an upright phone. */
  strip: StripControls | null;
  /** The frame is folded under a portrait sheet, its controls out of reach, so no key opens anything in it. */
  folded: boolean;
  /** Whether a row that comes with a step of the elevation goes over the stepper (barDock.ts rowsGoOver). `measured` once the bar's own height says so, not the last bar's. */
  comingRows: { over: boolean; measured: boolean };
};

/**
 * What the strip's header needs of its frame (docs/design/design-v1-bar-compact.md
 * 3.5 and 5.4): Scroll for more and the way back to the top in the
 * scrolling strip, and the alerts' summary row while it stands in the
 * header for want of a spot over the band. `width` is the strip's, in layout
 * px, which says how much of the quick row's rest the header takes
 * (barButtons.ts restHeadButtons). `ways` is how the HP entry shows its ways
 * at rest (barButtons.ts waysForm).
 */
type StripControls = { scrollMore(): void; toTop(): void; summary: HeaderSummary | null; width: number; ways: WaysForm };

/** The header outside a frame. */
const WHOLE_HEADER: HeaderLayout = { grip: "button", menu: true, badge: true };

const NO_RAISE = () => {};

const FrameContext = createContext<FrameControls>({ handle: null, sticky: false, place: null, rest: null, header: WHOLE_HEADER, pinTop: null, openerRow: null, short: false, ways: "frame", onHpHolds: () => {}, raiseAttach: NO_RAISE, raiseViewAs: NO_RAISE, strip: null, folded: false, comingRows: { over: false, measured: false } });

/**
 * The strip's width, in layout px, from which Expand and Collapse show
 * their words beside the chevron (docs/design/design-v1-icons-2.md 8): 374, the
 * strip of a 390 x 844 phone at 100%, and the 57 the words add to the
 * button. From there the title keeps the 252 px it has on that phone with
 * the chevron alone, the room the bar design fits the HP entry's sentences
 * to, so the words never send a sentence such as "7 damage, not Goblin 1,
 * Goblin 2" from its line to the title's two lines. That leaves the words
 * to a phone at 85%, such as 390 x 844 (443 px).
 */
const EXPAND_WORDS_MIN = 431;

/** Reset's name and tooltip, on every device. */
const RESET_LABEL = "Reset window position and size";

/**
 * A sentence of the HP entry's that the strip shows over its title or in
 * its note (docs/design/design-v1-bar-compact.md 3.3): the content measures it,
 * decides where it goes, and cuts it for the note.
 */
type RestSentence = { text: string; error: boolean; place: "title" | "note" };

/**
 * The bar's header: the grip while it docks, its name on at most two
 * lines, the elevation badge, the menu's dots, Reset while the window is away from its
 * default, Expand or Collapse while it spans an upright phone, and Close.
 * Sticky while it docks or is expanded.
 *
 * While the strip rests (docs/design/design-v1-bar-compact.md 3.3) the name takes
 * one line, where a cut keeps the creature's number (`label` is the name in
 * parts), as it does on the second of two lines, and `status`, which the content passes, the line under it. A
 * `sentence` placed "title" takes both lines in their place, and one
 * placed "note" stands on the strip's top edge, its words the field's
 * description already, so the note itself is hidden from screen readers.
 * Where Expand is not offered the header scrolls with the strip, and
 * Scroll for more takes Expand's place (5.4). The alerts' summary row,
 * where no spot is left for it over the band, stands left of that button
 * (3.5), and else what the quick row had no room for (`kept`,
 * barButtons.ts restHeadButtons).
 */
function BarHeader(props: { title: string; label?: Label; status?: ReactNode; hidden?: string | null; sentence?: RestSentence | null; kept?: ReactNode; actions?: ReactNode; menu?: ReactElement | null; onClose(): void; closeLabel?: string }) {
  const frame = useContext(FrameContext);
  const { place, rest, strip } = frame;
  const resting = rest?.resting === true;
  // An error or a refusal brings the scrolling strip's header and quick row back into view as it comes, and leaves the strip to the viewer after (5.4, review BB-OPUS-1).
  const error = resting && props.sentence?.error === true ? props.sentence.text : null;
  const errorWas = useRef<string | null>(null);
  useLayoutEffect(() => {
    const came = error !== null && error !== errorWas.current;
    errorWas.current = error;
    if (came && rest?.scrolls) strip?.toTop();
  }, [error, rest?.scrolls, strip]);
  const summary = resting && strip?.summary ? <HeaderSummaryButton summary={strip.summary} /> : null;
  const sizeName = rest?.resting ? "Expand" : "Collapse";
  // The name on hover, keyboard focus and a long press, while the chevron stands alone.
  const sizeTip = useTooltip(sizeName);
  const nameRef = useRef<HTMLSpanElement>(null);
  const wordsRef = useRef<HTMLSpanElement>(null);
  // Whether this token's name fits whole beside Expand's words, read on the strip for each name. Unread, as for a name that changed while expanded, the chevron stands alone.
  const [nameFit, setNameFit] = useState<{ title: string; fits: boolean } | null>(null);
  const nameFits = nameFit !== null && nameFit.title === props.title && nameFit.fits;
  // Expand and Collapse change the whole bar, so they say so in words beside the chevron where the strip is wide enough, the name still fits whole and no summary stands beside them, else the chevron alone names itself (D-261024-37 amended, D-261024-46).
  const restWords = rest !== null && rest.words && nameFits && summary === null;
  useLayoutEffect(() => {
    const name = nameRef.current;
    const words = wordsRef.current;
    const button = words?.parentElement;
    if (!name || !words || !button || !rest?.words) return;
    // Text widths by ranges, which an ellipsis or a clip leaves whole, all in the screen's px.
    const textWidth = (el: Element) => {
      const range = document.createRange();
      range.selectNodeContents(el);
      return range.getBoundingClientRect().width;
    };
    const zoom = button.offsetWidth > 0 ? button.getBoundingClientRect().width / button.offsetWidth : 1;
    const nameWidth = textWidth(name);
    const room = name.getBoundingClientRect().width;
    /*
     * Shown, the words keep their place while the name is whole. Hidden,
     * they come back only where the name keeps a pixel to spare beside the
     * room they would take: their width, the small chevron, the gap, the
     * button's padding and border, less what the chevron alone draws. The
     * pixel apart is what keeps a name right at the edge from flipping the
     * look on every render.
     */
    const fits = restWords
      ? nameWidth <= room + 0.5
      : nameWidth <= room - (textWidth(words) + (theme.icon.sm + theme.space(2) + 2 * theme.space(3) + 2 * theme.line.border) * zoom - button.getBoundingClientRect().width) - zoom;
    if (nameFit === null || nameFit.title !== props.title || nameFit.fits !== fits) setNameFit({ title: props.title, fits });
  });
  const { style: sizeLook, ...sizeMarks } = wear(restWords ? "actQuiet" : "actIcon");
  const sizeButton = !rest ? null : rest.scrolls ? (
    <Act alone="bare" icon="scrollMore" onClick={() => strip?.scrollMore()}>
      Scroll for more
    </Act>
  ) : (
    // One button in both looks, its words hidden from sight but kept as its name while the chevron stands alone, so focus stays on it as they come and go (D-261024-46).
    <>
      <button
        type="button"
        data-bar-size=""
        {...sizeMarks}
        {...(restWords ? null : sizeTip.anchor())}
        onClick={rest.resting ? rest.expand : rest.collapse}
        style={{ ...sizeLook, ...SIZE_BUTTON, padding: restWords ? `0 ${theme.space(3)}px` : 0 }}
      >
        <Icon name={rest.resting ? "chevronUp" : "chevronDown"} size={restWords ? "sm" : "md"} />
        <span ref={wordsRef} style={restWords ? undefined : VISUALLY_HIDDEN}>
          {sizeName}
        </span>
      </button>
      {restWords ? null : sizeTip.tip}
    </>
  );
  // Reset shows only while the window docks, and the size only while the bar spans, so the two never stand together.
  const beforeClose = (
    <>
      {props.menu}
      {place?.moved ? (
        <Act alone="bare" icon="windowHome" onClick={place.reset} onFocus={() => place.onResetFocus(true)} onBlur={() => place.onResetFocus(false)}>
          {RESET_LABEL}
        </Act>
      ) : (
        <>
          {summary ?? (resting ? props.kept : null)}
          {sizeButton}
        </>
      )}
    </>
  );
  const { grip } = frame.header;
  const handle = frame.handle && grip !== "button" ? { ...frame.handle, grip: { ...frame.handle.grip, drawn: grip } } : frame.handle;
  const sentence = resting ? (props.sentence ?? null) : null;
  const status = resting && props.status !== undefined ? props.status : null;
  const name = { label: props.label ?? { name: props.title }, fontPx: theme.font.input, weight: theme.weight.bold };
  const title =
    sentence?.place === "title" ? (
      <span style={{ ...SENTENCE_LINES, fontSize: theme.font.small, fontWeight: theme.weight.regular, color: sentence.error ? theme.color.dangerText : theme.color.text }}>{sentence.text}</span>
    ) : status !== null ? (
      <>
        <CutName ref={nameRef} {...name} />
        <span style={{ ...UNDER_NAME, color: theme.color.textMuted, fontSize: theme.font.small, fontWeight: theme.weight.regular }}>{status}</span>
      </>
    ) : props.hidden && !resting ? (
      // The name keeps to one line over it, so hiding a creature moves nothing under the head.
      <>
        <CutName {...name} />
        <span style={{ ...UNDER_NAME, color: theme.color.textMuted, fontSize: theme.font.small, fontWeight: theme.weight.regular }}>{props.hidden}</span>
      </>
    ) : props.label ? (
      <CutName {...name} lines={2} />
    ) : (
      props.title
    );
  return (
    <>
      <PaneHeader
        title={title}
        actions={props.actions}
        beforeClose={beforeClose}
        onClose={props.onClose}
        closeLabel={props.closeLabel}
        closeRef={place?.closeRef}
        handle={handle ?? undefined}
        sticky={frame.sticky}
        lines={status === null && sentence?.place !== "title" ? 2 : undefined}
      />
      {sentence?.place === "note" ? (
        <div aria-hidden data-rest-note="" style={{ ...NOTE_BOX, color: sentence.error ? theme.color.dangerText : theme.color.text }}>
          <span style={SENTENCE_LINES}>{sentence.text}</span>
        </div>
      ) : null}
    </>
  );
}

const SIZE_BUTTON: CSSProperties = { flex: "none", position: "relative", display: "inline-flex", alignItems: "center", justifyContent: "center", gap: theme.space(2) };

/** Under the name in the card's head while players don't see the creature. */
const HIDDEN_WORDS = "Hidden from players";

/** The line under the name in the header's title, cut with an ellipsis. */
const UNDER_NAME: CSSProperties = { display: "block", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" };

/** A sentence over the title's two lines, or the note's: never more than two, on the status line's 18 px lines. */
const SENTENCE_LINES: CSSProperties = { display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical", overflow: "hidden", whiteSpace: "normal", lineHeight: "18px", overflowWrap: "anywhere" };

/**
 * The strip's note (3.3): on its top edge across the frame, its words
 * barDock.ts NOTE_INSET in from each side and 8 px from its top and foot, so two
 * lines take the 52 px the band and the gap hold above the strip. Its
 * containing block is the frame, so the scroller never clips it.
 */
const NOTE_BOX: CSSProperties = {
  position: "absolute",
  left: -theme.line.border,
  right: -theme.line.border,
  bottom: "100%",
  boxSizing: "border-box",
  padding: `${theme.space(2)}px ${NOTE_INSET}px`,
  background: theme.color.surface,
  border: `${theme.line.border}px solid ${theme.color.border}`,
  borderRadius: theme.radius.lg,
  boxShadow: theme.shadow.pane,
  fontSize: theme.font.small,
  pointerEvents: "none",
};

/** The alerts' summary row standing in the strip's header (3.5): its count, named and tipped by its words, with the row's own tap. */
function HeaderSummaryButton(props: { summary: HeaderSummary }) {
  const tip = useTooltip(props.summary.name);
  return (
    <>
      <button
        type="button"
        data-rest-summary=""
        aria-label={props.summary.name}
        onClick={props.summary.press}
        {...tip.anchor()}
        style={{
          flex: "none",
          width: theme.touch,
          height: theme.touch,
          borderRadius: theme.radius.md,
          border: `${theme.line.border}px solid ${theme.color.warning}`,
          background: theme.color.warningFill,
          color: theme.color.text,
          fontFamily: theme.font.body,
          fontSize: theme.font.body14,
          fontWeight: theme.weight.bold,
          cursor: "pointer",
        }}
      >
        {props.summary.count}
      </button>
      {tip.tip}
    </>
  );
}

/** The least room in which a card keeps its vitals and HP rows in place: their 236 px with the header, and about as much again under them for the rest. */
const PIN_ROOM = 464;

/** How long the window's keys rest before its status speaks. */
const KEYS_REST_MS = 500;

/**
 * A drag in progress: a move of the window by its header or grip, or a
 * resize by its handle or a band, with the pointer, where it went down,
 * the box the window had then and has now, and the limits a resize meets.
 */
type Drag = { kind: "move" | ResizePart; pointerId: number; el: HTMLElement; x: number; y: number; start: Box; box: Box | null; limits: ResizeLimits };

/**
 * Where a bar sits (docs/design/design-v1-bar-dock.md). From 600 layout px up, and
 * on a phone on its side, it docks in the map's free area as the token
 * window, at the top right unless the viewer moved it there by its
 * header, its grip or the grip's arrow keys, and this device remembers
 * the spot (`rvtt.tokenBarSpot`, barDock.ts). Reset in its header brings
 * it home (docs/design/design-v1-token-window.md 4). A
 * phone held upright rests it as a strip at the foot of the map's free
 * area, 114 px tall, or 162 with a row for the HP entry's ways, which never
 * follows its token, and Expand grows it up
 * from the same foot (docs/design/design-v1-bar-compact.md). Where Expand would
 * add less than a header, the strip scrolls to the rest of the bar instead.
 * A screen too short for either opens it compact: a taller overlay over
 * the Multi-select bar, and over the toolbar when even that is short,
 * which scrolls as a whole and does not move. In each, a bar that meets
 * the fight alerts column across shares the right lane with it
 * (barDock.ts shareLane), and once it is drawn it publishes its box for
 * the column, the notices and the camera.
 *
 * It scrolls inside when its content outgrows its room, with a "Scroll
 * for more" fade at the bottom while anything is hidden, so Duplicate or
 * Delete never sit out of view without a hint. The fade keeps off the HP
 * rows, lower where they leave it less room (barDock.ts fadeHeight), and
 * once a number is typed the card shows every button that takes it. While it docks or is
 * expanded its header sticks to the top, so the handle and Close never
 * scroll away. The resting strip draws no fade, and its scrolling form's
 * header scrolls with it, Scroll for more in Expand's place.
 *
 * The strip clears its own token once, by moving the map, as the viewer
 * opens it or shows another token in it, and as it comes back after a
 * drop: it consumes the dock store's `clearRequest`, which Stage sets for
 * those alone (3.6). Expand clears the expanded bar's token the same way.
 *
 * Under a portrait sheet it folds (pages/fold.ts, docs/design/design-v1-visual.md
 * 3.2.1): the frame takes the `hidden` attribute, which the global
 * `[hidden]` rule keeps over the body's inline `display: grid`, so its
 * controls leave the focus order and the accessibility tree while the body
 * stays mounted. A half-typed HP entry, an open Conditions drawer and an
 * armed Delete all survive the fold. Meanwhile the dock on the sheet's edge shows the bar's name with Show and Close
 * (`dock`), and once the sheet closes the frame is where focus returns,
 * after a roll card the sheet was hiding (components/sheetFocus.ts).
 */
function BarFrame(props: {
  /** The ways that the bar's HP entry has, or null where it has no entry. */
  hpAccess: "all" | "relative" | null;
  anchor: Point;
  viewport: Size;
  /** How far the token's top stands above `anchor` as drawn (barDock.ts clearShift's `tokenHeight`). */
  tokenHeight: number;
  /** What the bar opened for: the token's id, or "group". */
  opening: string;
  onShift?(shiftAt: (down: number) => number, dropped: boolean): void;
  onClearWindow?(tokenId: string): void;
  label: string;
  dock: { text: string; who?: Label; show: string; closeLabel: string; close(): void };
  children: ReactNode;
}) {
  const layout = useLayoutSize();
  const zoom = useUiScale();
  const anySheet = useRoomView((s) => sheetOpen(s.local));
  const foldDock = useScoped(dockSlot);
  const full = useStore(foldDock, (s) => s.sheetFull);
  // "View as a player" reads this device's spot and size and keeps its own changes to itself, since nothing done there is saved.
  const preview = usePreview() !== null;
  const dockStore = useScoped(barDockSlot);
  const measured = useStore(dockStore, (s) => s.chrome);
  const lasting = useStore(dockStore, (s) => s.lasting);
  const chrome = useMemo(() => barChrome({ chrome: measured, lasting }), [measured, lasting]);
  // While someone types with the on-screen keyboard up, the bar is placed over it (barDock.ts Typing).
  const typing = useStore(dockStore, (s) => s.typing);
  // Beside a sideways sheet that leaves it too little room for its header, the window folds into the sheet's header (docs/design/design-v1-token-window.md 7.1).
  const folded = foldsUnderSheet({ ...layout, sheetOpen: anySheet, full, sideRoom: sideSheetRoom(props.viewport, chrome) });
  const spot = useStore(dockStore, (s) => s.spot);
  const size = useStore(dockStore, (s) => s.size);
  const finePointer = useStore(dockStore, (s) => s.finePointer);
  const width = useStore(dockStore, (s) => s.defaultWidth);
  const column = useStore(dockStore, (s) => s.column);
  const foot = useStore(dockStore, (s) => s.foot);
  const heldMode = useStore(dockStore, (s) => s.heldMode);
  const cardAt = useStore(dockStore, (s) => s.cardAt);
  const expanded = useStore(dockStore, (s) => s.expanded);
  const expandedHeight = useStore(dockStore, (s) => s.expandedHeight);
  const clearRequest = useStore(dockStore, (s) => s.clearRequest);
  const headerSummary = useStore(dockStore, (s) => s.headerSummary);
  /*
   * An upright phone's strip (docs/design/design-v1-bar-compact.md 2 and 3): its
   * mode as held or as the opening rule gives it, the foot it stands on (a
   * roll card that would take the free area under 148 folds into the
   * alerts instead, stripSqueezed), whether Expand is offered there, and
   * whether it rests, is expanded or scrolls where Expand is not offered.
   * A bar expanded when Expand stops being offered keeps `expanded` and
   * scrolls until it is offered again.
   */
  const spans = heldOrOpenMode({ layout, free: freeArea(props.viewport, chrome, foot), foot, cardAt, heldMode }) === "span";
  const restFoot = spans && stripSqueezed({ viewport: props.viewport, chrome, foot, held: true }) ? 0 : foot;
  const stripFree = freeArea(props.viewport, chrome, restFoot);
  const offered = spans && expandOffered({ layout, free: stripFree });
  const waysAs = props.hpAccess === null ? null : waysForm({ layout, free: stripFree, access: props.hpAccess });
  const ways = waysAs === "frame";
  const restState: RestState = spans && expanded && offered ? "expanded" : "rest";
  const scrolls = spans && !offered;
  const barRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const [barHeight, setBarHeight] = useState(() => dockStore.getState().lastHeight);
  // The content has been measured, not taken from the last bar's height.
  const [contentMeasured, setContentMeasured] = useState(false);
  const [clipped, setClipped] = useState(false);
  const [pad, setPad] = useState({ header: 0, top: 0, row: 0, bottom: 0 });
  const [stays, setStays] = useState(true);
  /** The HP field holds something, so the buttons under it take a press. */
  const [typed, setTyped] = useState(false);
  const typedNow = useRef(typed);
  typedNow.current = typed;
  /** How tall the fade may stand without lying over an HP row that takes a press, or 0. */
  const [fade, setFade] = useState(SCROLL_FOR_MORE_PX);
  const [status, setStatus] = useState("");
  const statusSeq = useRef(0);
  const handleDescription = useId();
  // The handle is an icon alone on a computer, so it names itself in the shared tooltip, on hover and on keyboard focus (docs/design/design-v1-icons.md 3.2).
  const handleTip = useTooltip("Resize window");
  /*
   * What the window's status says after its keys or Reset. It is cleared,
   * then set on the next frame, so the same words twice are spoken again
   * rather than heard as no change. A drop clears it, so it never names a
   * place the window has left.
   */
  const say = (text: string) => {
    const id = ++statusSeq.current;
    setStatus("");
    if (!text) return;
    requestAnimationFrame(() => {
      if (statusSeq.current === id) setStatus(text);
    });
  };
  // Spoken once the keys rest, so a held key is heard once, from where they left the window.
  const restTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const sayAtRest = (words: () => string) => {
    if (restTimer.current !== null) clearTimeout(restTimer.current);
    restTimer.current = setTimeout(() => {
      restTimer.current = null;
      say(words());
    }, KEYS_REST_MS);
  };
  useEffect(
    () => () => {
      if (restTimer.current !== null) clearTimeout(restTimer.current);
    },
    [],
  );
  const [dragBox, setDragBox] = useState<Box | null>(null);
  const dragRef = useRef<Drag | null>(null);
  // A closed sibling can mount or unmount while a popover is open. It must clear only its own raise.
  const [attachRaised, setAttachRaised] = useState(false);
  const [viewAsRaised, setViewAsRaised] = useState(false);
  useSheetReturnFocus(barRef, RETURN_RANK.tokenBar);
  // Closed with focus inside, by Close, Escape or a selection let go of, focus goes back to what opened the window, else the map. The next token's window takes it in place of this one (D-261222-092).
  useReturnOnClose(barRef, { successor: () => foldDock.getState().bar?.frame.current ?? null });
  usePublishBar({ label: props.label, ...props.dock, frame: barRef });
  useHpDigits(barRef, folded);
  /*
   * The content's whole height, whether anything is cut off below, and the
   * scroll padding that keeps a control scrolled into view clear of what
   * stays above, the header and the HP rows, and the "Scroll for more" fade
   * below (5.7).
   */
  const measure = () => {
    const scroller = scrollRef.current;
    const content = contentRef.current;
    // Folded, the bar has no size: it keeps the last one it had, for where it unfolds.
    if (!scroller || !content || content.offsetHeight === 0) return;
    const height = content.offsetHeight + 2;
    setBarHeight(height);
    setContentMeasured(true);
    if (dockStore.getState().lastHeight !== height || dockStore.getState().stripWays !== ways) dockStore.setState({ lastHeight: height, stripWays: ways });
    const cut = scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop > 4;
    setClipped(cut);
    const header = content.querySelector<HTMLElement>(`[${STICKY_HEADER_ATTR}]`);
    // The fade is the scroller's last child where it draws, a zero-height row whose one child is the drawn fade.
    const last = scroller.lastElementChild;
    const drawnFade = cut && last instanceof HTMLElement && last.hasAttribute(SCROLL_FADE_ATTR) ? (last.firstElementChild as HTMLElement | null) : null;
    const headerHeight = header?.offsetHeight ?? 0;
    const top = content.querySelector<HTMLElement>(`[${CARD_TOP_ATTR}]`);
    const pinned = top?.getAttribute(CARD_TOP_ATTR) === "stays";
    // Less the room it keeps under its rows while it stays, so its height is the same either way.
    const topHeight = top ? top.offsetHeight - (pinned ? theme.space(2) : 0) : 0;
    setStays((was) => topStays(was, { scrolled: scroller.scrollTop, top: headerHeight + topHeight, room: scroller.clientHeight }));
    const above = headerHeight + (pinned ? top.offsetHeight : 0);
    const opener = content.querySelector<HTMLElement>(`[${OPENER_ROW_ATTR}]`)?.offsetHeight ?? 0;
    const next = { header: headerHeight, top: above, row: scroller.clientHeight - above - opener >= REST_UNDER_TOP ? opener : 0, bottom: drawnFade?.offsetHeight ?? 0 };
    setPad((prev) => (prev.header === next.header && prev.top === next.top && prev.row === next.row && prev.bottom === next.bottom ? prev : next));
    // The buttons under the field take nothing until it holds something, so till then the fade keeps off the field's own row alone.
    const rows = content.querySelector<HTMLElement>("[data-hp-rows]");
    const pressed = typedNow.current ? rows : rows?.firstElementChild;
    if (!pressed) return setFade(SCROLL_FOR_MORE_PX);
    const [box, own] = [scroller.getBoundingClientRect(), pressed.getBoundingClientRect()];
    const by = effectiveZoom(scroller, box.width);
    setFade(fadeHeight({ top: (own.top - box.top) / by, bottom: (own.bottom - box.top) / by }, { room: scroller.clientHeight, fade: SCROLL_FOR_MORE_PX, least: SCROLL_LINE_PX }));
  };
  // One wrapper holds every section, so a section that opens after the bar does (the conditions drawer, death saves) resizes it too.
  useLayoutEffect(() => {
    const scroller = scrollRef.current;
    const content = contentRef.current;
    if (!scroller || !content) return;
    const observer = new ResizeObserver(measure);
    observer.observe(scroller);
    observer.observe(content);
    return () => observer.disconnect();
  }, []);
  // Every mode places a bar, so a placement always comes back. While someone types in it, it keeps its mode: a page a browser shrinks for its keyboard would turn it compact under the field (docs/design/design.md 14.4).
  const typingHere = useTypingWithin(barRef);
  const lastMode = useRef<BarMode | null>(null);
  /*
   * Where its body under the bars is too short for the field typed in and
   * what goes with it, as a window on a phone held sideways at 130%, it
   * takes the visible area from its top, over the bars, until the keyboard
   * closes: never as focus moves on to Spend, which a tap would miss.
   */
  const [overBars, setOverBars] = useState(false);
  const placed = placeBar({ layout, viewport: props.viewport, chrome, foot, spot, height: barHeight, column, width, size, resizable: finePointer, heldMode, cardAt, state: restState, expandedHeight, restFoot, ways, typing, keepMode: typingHere ? lastMode.current : null, overBars: overBars && typing !== null })!;
  lastMode.current = placed.mode;
  const { free, mode, resizable } = placed;
  // Over the keyboard the room is the field's: no "Scroll for more" lies over it or what goes with it.
  const fades = clipped && fade > 0 && !(mode === "span" && restState === "rest") && !(typingHere && typing !== null);
  // The fade's height, once it shows or goes, what the top covers, once it stays or scrolls, and the HP rows the fade keeps off.
  useLayoutEffect(measure, [fades, fade, stays, typed]);
  useLayoutEffect(() => {
    if (typing === null) setOverBars(false);
    // Once the scroll padding has dropped the fade that went, as bodyHoldsField reads it.
    else if (!overBars && !(pad.bottom > 0 && !fades) && scrollRef.current && bodyHoldsField(scrollRef.current, theme.space(2)) === false) setOverBars(true);
  });
  /*
   * A number just typed, with no keyboard over the page, brings the buttons
   * under the field up where the card's foot cuts them, and so does a change
   * of the card's room. Over a keyboard the field's own scroll does
   * (lib/keyboardInset.ts).
   */
  const bare = typed && typing === null && !(mode === "span" && restState === "rest");
  useLayoutEffect(() => {
    const scroller = scrollRef.current;
    const rows = scroller?.querySelector("[data-hp-rows]");
    if (!bare || !scroller || !rows) return;
    const [box, own] = [scroller.getBoundingClientRect(), rows.getBoundingClientRect()];
    const by = effectiveZoom(scroller, box.width);
    const cut = (own.bottom - box.top) / by + theme.space(1) - scroller.clientHeight;
    if (cut > 0) scroller.scrollTop += Math.min(cut, Math.max(0, (own.top - box.top) / by - pad.header));
  }, [bare, placed.hang.room]);
  // The strip and the expanded bar draw exactly their room, never their content's height (3.1).
  const drawnHeight = mode === "span" ? placed.hang.room : barHeight;

  // Actions in the Multi-select bar shows the bar and focuses its frame, once it is drawn.
  useLayoutEffect(() => {
    if (!dockStore.getState().focusFrame) return;
    dockStore.setState({ focusFrame: false });
    if (!folded) barRef.current?.focus({ preventScroll: true });
  }, [folded, dockStore]);

  /*
   * The box the bar draws, for the column, the notices and the camera. A
   * drag or a resize publishes nothing new until it ends, so the column does
   * not jump as the bar passes under it. Only a drag that moved holds it
   * back: a plain press on the header publishes as ever, and the end of a
   * drag, dropped, put back by Escape or cancelled, publishes the latest,
   * alerts that arrived meanwhile included.
   */
  const facts: BarFacts | null = folded ? null : { box: hangBox(placed.hang, drawnHeight), mode, lane: placed.lane, laneLeft: laneLeft(free), freeRight: free.left + free.width, ...(mode === "span" && restState === "rest" ? { rests: true } : null), ...(resizable ? { resizes: true } : null) };
  const factsKey = facts ? JSON.stringify(facts) : "";
  const dragging = dragBox !== null;
  useLayoutEffect(() => {
    if (dragging) return;
    dockStore.setState({ bar: facts });
    // The facts are read through factsKey, which changes exactly when they do.
  }, [factsKey, dockStore, dragging]);
  useLayoutEffect(() => () => dockStore.setState({ bar: null }), [dockStore]);

  const setSpot = (next: Spot) => {
    dockStore.setState({ spot: next });
    if (!preview) writeSpot(next);
  };
  const setSize = (next: BarSize) => {
    dockStore.setState({ size: next });
    if (!preview) writeSize(next);
  };

  /*
   * The strip's mode is held from the moment it shows (2), so a free area
   * that shrinks later never turns it compact. Stage lets it go as the
   * selection goes, the screen turns or the interface size changes.
   */
  useLayoutEffect(() => {
    if (mode === "span" && dockStore.getState().heldMode !== "span") dockStore.setState({ heldMode: "span" });
  }, [mode, dockStore]);

  /*
   * Expand and Collapse (5.3). The expanded bar's height is worked out at
   * Expand, for each new token (each token's bar is a frame of its own)
   * and on a change of the map's frame, from its content then, and frozen
   * otherwise (5.1, review BC-OPUS-8): a stat block that loads late or a
   * drawer opened inside scrolls under Scroll for more. The dock store
   * keeps what it was worked out for, since a drag unmounts the frame
   * and the bar it shows again is the same token's (3.6). Collapse moves
   * nothing (R3). Expand moves the map once, as a clear request does, for
   * the expanded bar's top (5.2).
   */
  const expand = () => {
    shiftOnExpand.current = true;
    dockStore.setState({ expanded: true, expandedHeight: null, expandedFor: null });
  };
  const collapse = () => dockStore.setState({ expanded: false, expandedHeight: null, expandedFor: null });
  const shiftOnExpand = useRef(false);
  // The column's content counts, since a card that comes after the first changes the room it leaves (barDock.ts firstFoot).
  const frozenKey = JSON.stringify([props.opening, layout.width, layout.height, props.viewport.width, props.viewport.height, chrome, restFoot, ways, column ? [column.top, column.first, column.content] : null]);
  useLayoutEffect(() => {
    if (restState !== "expanded") return;
    const content = contentRef.current;
    if (dockStore.getState().expandedFor === frozenKey || !content || content.offsetHeight === 0) return;
    const height = expandedRoom({ layout, free: stripFree, column, content: content.offsetHeight + 2 * theme.line.border, ways });
    dockStore.setState({ expandedHeight: height, expandedFor: frozenKey });
  });

  /*
   * The clearing move (3.6, 5.2): once for each clear request this frame
   * can use, as the viewer opens the bar, shows another token in it or
   * drops a token, and once at the Expand press, after the expanded bar's
   * height is known and before paint. The move clears the token's label
   * of the bar's top and goes through Stage, which bounds it by the
   * camera's limits (lib/camera.ts barShift). An expanded bar clears the
   * token of its own top, its frozen height, and stays expanded, a drop
   * included (5.3, D-261024-22). Any other window stands beside the map or
   * over a side of it, so once its height is known Stage moves the map
   * clear of it (`onClearWindow`), except after a drop. A folded one drops
   * a request. A request for another token is not this frame's.
   */
  const toasts = useScoped(toastFootSlot);
  const [waited, setWaited] = useState<typeof clearRequest>(null);
  useLayoutEffect(() => {
    const request = clearRequest;
    if (request === null && !shiftOnExpand.current) return;
    const wait = request !== null && request !== waited ? clearWaitMs() : 0;
    if (wait > 0) {
      const timer = setTimeout(() => setWaited(request), wait);
      return () => clearTimeout(timer);
    }
    const mine = request !== null && (props.opening === "group" || request.tokenId === props.opening);
    if (request !== null && mine && mode !== "span" && !folded && request.drop !== true) {
      if (!contentMeasured) return;
      dockStore.setState({ clearRequest: null });
      props.onClearWindow?.(request.tokenId);
      return;
    }
    const usable = mode === "span" && !folded;
    if (usable && restState === "expanded" && expandedHeight === null) return;
    const asked = usable && (shiftOnExpand.current || mine);
    shiftOnExpand.current = false;
    if (request !== null) dockStore.setState({ clearRequest: null });
    if (!asked) return;
    const top = hangBox(placed.hang, placed.hang.room).top;
    const { anchor, tokenHeight } = props;
    const toastFoot = toasts.foot;
    props.onShift?.((down) => clearShift({ anchor: { ...anchor, y: anchor.y + down }, tokenHeight, free: stripFree, barTop: top, toastFoot }), request?.drop === true);
    // Read as the request comes, from the frame as it stands then.
  }, [clearRequest, restState, expandedHeight, mode, folded, waited, contentMeasured]);

  // A request left when the frame goes is for a bar no longer shown: a close, a switch away from Select, a drag's start or a blackout.
  useLayoutEffect(
    () => () => {
      if (dockStore.getState().clearRequest !== null) dockStore.setState({ clearRequest: null });
    },
    [dockStore],
  );
  /*
   * Escape or a cancelled pointer during a drag or a resize puts the window
   * back as the drag began and keeps it open, storing nothing. A press on
   * the header focuses the frame, so the header never sees the key: a
   * capture listener on the window, there only while a drag is under way,
   * takes it first, and its preventDefault leaves Room's Escape
   * (RoomChrome.tsx useEscape) alone.
   */
  const endDrag = useRef(() => {});
  const onEscape = useRef((e: KeyboardEvent) => {
    if (e.key !== "Escape") return;
    e.preventDefault();
    endDrag.current();
  });
  endDrag.current = () => {
    const drag = dragRef.current;
    dragRef.current = null;
    window.removeEventListener("keydown", onEscape.current, true);
    if (drag?.el.hasPointerCapture(drag.pointerId)) drag.el.releasePointerCapture(drag.pointerId);
    setDragBox(null);
  };
  useEffect(() => () => window.removeEventListener("keydown", onEscape.current, true), []);
  // A rotation that changes how the window opens ends a drag under way, storing nothing (5.4).
  useEffect(() => {
    if (dragRef.current) endDrag.current();
  }, [mode, resizable]);
  const layerBox = (el: HTMLElement): Box | null => {
    const layer = el.offsetParent;
    if (!layer) return null;
    const r = el.getBoundingClientRect();
    const l = layer.getBoundingClientRect();
    return { left: (r.left - l.left) / zoom, top: (r.top - l.top) / zoom, width: r.width / zoom, height: r.height / zoom };
  };

  /** A press that may become a move of the window, or a resize by its handle or a band. */
  const startDrag = (e: ReactPointerEvent<HTMLElement>, kind: Drag["kind"]) => {
    const frame = barRef.current;
    const start = frame ? layerBox(frame) : null;
    if (!start) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const limits = resizeLimits({ box: start, corner: spot.corner, room: placed.room, defaultWidth: width, content: barHeight });
    dragRef.current = { kind, pointerId: e.pointerId, el: e.currentTarget, x: e.clientX, y: e.clientY, start, box: null, limits };
  };
  const dragMove = (e: ReactPointerEvent<HTMLElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    const dx = e.clientX - drag.x;
    const dy = e.clientY - drag.y;
    // A short press moves and resizes nothing: the window changes once the pointer passes the slop a tap on the map has.
    if (!drag.box && Math.hypot(dx, dy) <= TAP_SLOP_PX) return;
    if (!drag.box) window.addEventListener("keydown", onEscape.current, true);
    drag.box =
      drag.kind === "move"
        ? clampMove({ ...drag.start, left: drag.start.left + dx / zoom, top: drag.start.top + dy / zoom }, free, resizable)
        : resizeBox({ start: drag.start, corner: spot.corner, part: drag.kind, dx: dx / zoom, dy: dy / zoom, limits: drag.limits });
    setDragBox(drag.box);
  };
  const dragUp = (e: ReactPointerEvent<HTMLElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    if (drag.box && drag.kind === "move") {
      setSpot(releaseSpot(drag.box, free));
      say("");
    } else if (drag.box) {
      // The anchored edges keep the spot's corner, and the far edges store the new size (5.4).
      setSize(releaseSize({ stored: size, start: drag.start, box: drag.box, defaultWidth: width, tallest: drag.limits.maxHeight }));
      setSpot(anchoredSpot(drag.box, free, spot.corner));
      revealFocusSoon.current = true;
    }
    endDrag.current();
  };
  const dragCancel = (e: ReactPointerEvent<HTMLElement>) => {
    if (dragRef.current?.pointerId === e.pointerId) endDrag.current();
  };
  /*
   * After a resize ends, a focused control the new size hides scrolls into
   * view, inside the scroll padding (5.8). It runs after the render that
   * draws the new size.
   */
  const revealFocusSoon = useRef(false);
  useLayoutEffect(() => {
    if (!revealFocusSoon.current) return;
    revealFocusSoon.current = false;
    const active = document.activeElement;
    if (active instanceof HTMLElement && scrollRef.current?.contains(active)) active.scrollIntoView({ block: "nearest" });
  });

  const handle: PaneHandle | null =
    mode === "dock"
      ? {
          dragging: dragBox !== null,
          onPointerDown(e: ReactPointerEvent<HTMLDivElement>) {
            if (e.button !== 0 || dragRef.current) return;
            // The grip is a button that takes the drag too. The header's other buttons keep their presses, and so does the open menu of its dots, whose lines are no buttons.
            if (e.target instanceof Element && (inPopoverBox(e.target) || (e.target.closest("button, a, input, select, textarea") && !e.target.closest(`[${GRIP_ATTR}]`)))) return;
            startDrag(e, "move");
          },
          onPointerMove: dragMove,
          onPointerUp: dragUp,
          onPointerCancel: dragCancel,
          grip: {
            label: "Move window",
            description: "Drag to move the window. With this focused, the arrow keys move it, and Shift moves it faster. Reset, beside Close, puts it back.",
            onKeyDown: moveByKeys,
          },
        }
      : null;
  /*
   * The grip's arrow keys (docs/design/design-v1-token-window.md 4.3): each step
   * starts from the box as drawn, so a step the lane took back starts from
   * where the lane put the window, is clamped into its room, and is stored
   * at once as the nearest corner's spot, unsnapped. The handled key's
   * default is prevented, so the room's shortcuts pass over it and no
   * selected token moves. Escape is left to close the bar.
   */
  function moveByKeys(e: ReactKeyboardEvent<HTMLButtonElement>) {
    const step = arrowStep(e.key, e.shiftKey);
    if (!step || e.altKey || e.ctrlKey || e.metaKey) return;
    e.preventDefault();
    const frame = barRef.current;
    const box = frame ? layerBox(frame) : null;
    if (!box) return;
    setSpot(keySpot(clampMove({ ...box, left: box.left + step.dx, top: box.top + step.dy }, free, resizable), free));
    sayAtRest(() => spotWords(dockStore.getState().spot));
  }
  /*
   * The handle's arrow keys (5.5) move its corner 8 px, or 64 with Shift,
   * with the sense of a drag of it, and store each press at once, unsnapped.
   * A press against a limit changes nothing, and the status says which.
   */
  function resizeByKeys(e: ReactKeyboardEvent<HTMLButtonElement>) {
    const step = arrowStep(e.key, e.shiftKey);
    if (!step || e.altKey || e.ctrlKey || e.metaKey) return;
    e.preventDefault();
    const frame = barRef.current;
    const box = frame ? layerBox(frame) : null;
    if (!box) return;
    const limits = resizeLimits({ box, corner: spot.corner, room: placed.room, defaultWidth: width, content: barHeight });
    const next = resizeBox({ start: box, corner: spot.corner, part: "corner", dx: step.dx, dy: step.dy, limits });
    const limit = limitMet({ start: box, box: next, dx: step.dx, dy: step.dy, corner: spot.corner, limits });
    if (Math.abs(next.width - box.width) > 0.5 || Math.abs(next.height - box.height) > 0.5) {
      setSize(keySize({ stored: size, start: box, box: next, defaultWidth: width, tallest: limits.maxHeight }));
      setSpot(anchoredSpot(next, free, spot.corner));
      revealFocusSoon.current = true;
    }
    sayAtRest(() => sizeWords(next, limit));
  }
  // A size stored on a device whose window does not resize counts as none (4.4).
  const moved = !isDefaultSpot(spot) || (finePointer && hasSize(size));
  /*
   * Reset leaves with the press that brings the window home, or with a drag
   * back to its default. Whatever takes it away while it has focus, focus
   * goes to Close rather than to the page (4.4).
   */
  const resetFocused = useRef(false);
  useLayoutEffect(() => {
    if (moved || !resetFocused.current) return;
    resetFocused.current = false;
    const active = document.activeElement;
    if (active === null || active === document.body) closeRef.current?.focus();
  }, [moved]);
  const place: FrameControls["place"] =
    mode === "dock"
      ? {
          moved,
          closeRef,
          onResetFocus: (focused) => {
            resetFocused.current = focused;
          },
          reset: () => {
            // Reset goes away with the press, so focus moves to Close first.
            resetFocused.current = false;
            closeRef.current?.focus();
            setSpot(DEFAULT_SPOT);
            setSize(NO_SIZE);
            say(RESET_WORDS);
          },
        }
      : null;
  // Read from where the bar stands at rest, never from its content or a drag under way, so the short layout, an opened "More stats" and a resize never flip it mid-gesture.
  const room = { layout, viewport: props.viewport, chrome, foot, restFoot, anchor: props.anchor, spot, column, width, size, resizable: finePointer, heldMode, cardAt };
  const short = barShort(room);
  // Its font arrives after the first draw, and the widths with it.
  useBoardFontEpoch();
  const header = headerLayout(placed.hang.width, finePointer, props.dock.who && titleNeeds(props.dock.who, theme.font.input, theme.weight.bold));
  const scrollsWhole = mode === "compact" || scrolls;
  const pinTop = scrollsWhole || placed.hang.room < PIN_ROOM || !stays ? null : pad.header;
  const rest: FrameControls["rest"] = mode === "span" ? { resting: restState === "rest", scrolls, expand, collapse, words: placed.hang.width >= EXPAND_WORDS_MIN } : null;
  /*
   * The scrolling strip (5.4): Scroll for more brings the row at its foot
   * to its top, its window less a quick row, and the header and quick row
   * come back as the HP field takes focus or an error shows.
   */
  const toTop = () => {
    const scroller = scrollRef.current;
    if (scroller) scroller.scrollTop = 0;
  };
  const strip: StripControls | null =
    mode === "span"
      ? {
          scrollMore: () => {
            const scroller = scrollRef.current;
            if (scroller) scroller.scrollBy({ top: Math.max(0, scroller.clientHeight - theme.touch) });
          },
          toTop,
          summary: headerSummary,
          width: placed.hang.width,
          ways: waysAs ?? "frame",
        }
      : null;
  const controls: FrameControls = { handle, sticky: mode === "dock" || (mode === "span" && !scrolls), place, rest, header, pinTop, openerRow: pad.row > 0 ? { top: pad.top, height: pad.row } : null, short, ways: cardWaysForm({ short, width: placed.hang.width }), onHpHolds: setTyped, raiseAttach: setAttachRaised, raiseViewAs: setViewAsRaised, strip, folded, comingRows: { over: rowsGoOver(placed.hang, mode, barHeight), measured: contentMeasured } };

  const { hang } = placed;
  // Placed on the page as it is while someone types, which a browser may have made shorter than the room it keeps (barDock.ts Typing).
  const pageHeight = typing ? typing.page : props.viewport.height;
  const where = dragBox
    ? heldPlace(dragBox, spot.corner, props.viewport)
    : mode === "span"
      ? { left: hang.left, bottom: pageHeight - hang.at, width: hang.width, height: hang.room }
      : hang.anchor === "top"
        ? { left: hang.left, top: hang.at, width: hang.width, maxHeight: hang.room }
        : { left: hang.left, bottom: pageHeight - hang.at, width: hang.width, maxHeight: hang.room };
  // The resting strip's paddings and gap, which give way in that order where the free area makes it shorter than it is with all its room (3.1).
  const pads = mode === "span" && restState === "rest" ? stripPads(hang.room, ways) : null;
  // The handle stands at the corner opposite the spot's, and its bands along the two edges that meet there (5.3).
  const handleAt = handleCorner(spot.corner);
  const resizeHandlers = (kind: ResizePart) => ({
    onPointerDown(e: ReactPointerEvent<HTMLElement>) {
      if (e.button !== 0 || dragRef.current) return;
      startDrag(e, kind);
    },
    onPointerMove: dragMove,
    onPointerUp: dragUp,
    onPointerCancel: dragCancel,
  });
  const corner = resizeHandlers("corner");
  return (
    <div
      ref={barRef}
      role="dialog"
      aria-label={props.label}
      hidden={folded}
      data-bar-mode={mode}
      data-bar-state={mode === "span" ? (scrolls ? "scrolls" : restState) : undefined}
      // Focusable from script, not by Tab: the dock's Show, a closing sheet and Actions move focus here, which announces the bar and opens no keyboard. The home Escape from a field in it goes to (lib/opener.ts homeOf).
      tabIndex={-1}
      data-focus-home=""
      style={{
        position: "absolute",
        ...where,
        // The frame keeps the box, and a scroller inside it scrolls, so the handle and its bands stand outside what scrolls and clips (5.7).
        display: "flex",
        flexDirection: "column",
        background: theme.color.surface,
        border: `${theme.line.border}px solid ${theme.color.border}`,
        borderRadius: theme.radius.lg,
        boxShadow: theme.shadow.pane,
        color: theme.color.text,
        fontSize: theme.font.body14,
        // The group bar often stands over the tokens it names, so a mouse drag that starts on it selects none of its words (LP53).
        ...(props.opening === "group" ? { userSelect: "none" as const, WebkitUserSelect: "none" as const } : {}),
        zIndex: attachRaised || viewAsRaised ? theme.z.popover : overBars && typing !== null ? theme.z.overBars : mode === "compact" ? theme.z.barOverlay : theme.z.pane,
      }}
    >
      <div
        ref={scrollRef}
        data-bar-scroll=""
        onScroll={measure}
        onFocus={(e) => {
          // The HP field taking focus brings the scrolling strip's header and quick row back into view (5.4).
          if (scrolls && e.target instanceof Element && e.target.closest("[data-rest-row]") && e.target.matches("input")) toTop();
        }}
        style={{
          flex: "1 1 auto",
          minHeight: 0,
          overflowY: "auto",
          overscrollBehavior: "contain",
          borderRadius: theme.radius.lg - theme.line.border,
          scrollbarWidth: "thin",
          scrollPaddingTop: pad.top + pad.row,
          // At least the foot's own room, so a button scrolled to at either end of its row stands clear of the round corners. Over a keyboard a field and its buttons need all there is.
          scrollPaddingBottom: typing !== null ? pad.bottom : Math.max(pad.bottom, theme.space(3)),
        }}
      >
        <FrameContext.Provider value={controls}>
          <div
            ref={contentRef}
            style={{
              padding: pads ? `${pads.top}px ${theme.space(3)}px ${pads.bottom}px` : `${theme.space(1)}px ${theme.space(3)}px ${theme.space(3)}px`,
              display: "grid",
              // One column no wider than the bar: an auto column grows to its widest unbreakable child, such as a long name, and pushes the buttons out of view.
              gridTemplateColumns: "minmax(0, 1fr)",
              gap: pads ? pads.gap : CARD_GAP,
            }}
          >
            {props.children}
          </div>
        </FrameContext.Provider>
        {fades ? <ScrollForMore height={fade} /> : null}
      </div>
      {resizable && !folded ? (
        <>
          <div aria-hidden data-resize-band="" {...resizeHandlers("height")} style={bandStyle(handleAt, "height")} />
          <div aria-hidden data-resize-band="" {...resizeHandlers("width")} style={bandStyle(handleAt, "width")} />
          <button
            type="button"
            aria-label="Resize window"
            data-resize-handle=""
            // A press that starts a drag closes the tooltip, as any mouse press on a control does.
            {...handleTip.anchor({ onPointerDown: corner.onPointerDown, onPointerUp: corner.onPointerUp, onPointerCancel: corner.onPointerCancel, "aria-describedby": handleDescription })}
            onPointerMove={corner.onPointerMove}
            onKeyDown={resizeByKeys}
            style={handleStyle(handleAt, dragBox !== null)}
          >
            <Icon name="resize" size={16} style={handleAt === "tr" || handleAt === "bl" ? { transform: "rotate(90deg)" } : undefined} />
          </button>
          {handleTip.tip}
          <span id={handleDescription} style={VISUALLY_HIDDEN}>
            Drag to resize the window. With this focused, the arrow keys resize it, and Shift resizes it faster. Reset, beside Close, puts it back.
          </span>
        </>
      ) : null}
      <div role="status" style={VISUALLY_HIDDEN}>
        {status}
      </div>
    </div>
  );
}

/**
 * The bar's HP field for the keys 1 to 9 (docs/design/design-v1-qol.md 3, Q3): the
 * entry's field (`data-rest-field`, the one input every HP entry marks),
 * while the frame shows unfolded and the field is drawn.
 */
function useHpDigits(barRef: RefObject<HTMLDivElement | null>, folded: boolean): void {
  const keys = useScoped(barKeysSlot);
  const foldedNow = useRef(folded);
  foldedNow.current = folded;
  useLayoutEffect(() => {
    const field = () => {
      const el = foldedNow.current ? null : barRef.current?.querySelector<HTMLInputElement>("input[data-rest-field]");
      return el && el.getClientRects().length > 0 ? el : null;
    };
    const hp = {
      ready: () => field() !== null,
      start: (digit: string) => {
        const el = field();
        if (el) startHpEntry(el, digit);
      },
    };
    keys.hp = hp;
    return () => {
      if (keys.hp === hp) keys.hp = null;
    };
  }, [keys, barRef]);
}

/**
 * A digit pressed outside any field starts the bar's HP change
 * (docs/design/design-v1-qol.md 3, Q3, QD-OPUS-26). The field takes focus,
 * its caret at the end, and the press keeps its default, so the browser types
 * the digit there. A browser that types nothing into a field focused during
 * the key's own event gets the digit here once the event is done, by an input
 * event as typing sends one, so the entry's own state takes it and hpDraft is
 * never touched. Enter then sends it, and once the field has emptied, which
 * the change being taken does, focus goes back to where it was, so N, H and
 * the next digit work again, and a last press on the map stands as before
 * (holdMapPress), so the bar still closes to the map. A refused change keeps
 * its text and focus. An entry started any other way keeps the field's Enter
 * as it is.
 */
function startHpEntry(field: HTMLInputElement, digit: string): void {
  const active = document.activeElement;
  const before = active instanceof HTMLElement && active !== document.body && active !== field ? active : null;
  const mapPress = holdMapPress();
  field.focus();
  const end = field.value.length;
  field.setSelectionRange(end, end);
  /*
   * The browser's typing comes as an input event. Without one by the time
   * the key's event is done, or by the next key in the field, whichever
   * comes first (a test's or a fast typist's Enter can come before a
   * timer), the digit goes in here. Never after: a field that a press just
   * emptied must not get the digit back.
   */
  let open = true;
  const typed = () => {
    open = false;
    field.removeEventListener("input", typed);
  };
  const settle = () => {
    if (!open) return;
    typed();
    if (document.activeElement !== field) return;
    field.setRangeText(digit, field.selectionStart ?? field.value.length, field.selectionEnd ?? field.value.length, "end");
    field.dispatchEvent(new Event("input", { bubbles: true }));
  };
  field.addEventListener("input", typed);
  setTimeout(settle, 0);
  const stop = () => {
    settle();
    field.removeEventListener("keydown", onKey, true);
    field.removeEventListener("blur", stop);
  };
  const onKey = (e: KeyboardEvent) => {
    settle();
    if (e.key !== "Enter" || e.isComposing) return;
    // After the form's own submit and the render it brings.
    setTimeout(() => {
      if (document.activeElement !== field || field.value !== "") return;
      stop();
      if (before?.isConnected) before.focus({ preventScroll: true });
      else {
        // The page, not the map's focus target: focus there after a key draws its ring around the whole map.
        field.blur();
        mapPress();
      }
    }, 0);
  };
  field.addEventListener("keydown", onKey, true);
  field.addEventListener("blur", stop);
}

/**
 * The resting strip's top padding, the gap between its header and quick
 * row, and its bottom padding (3.1): 4, 8 and 8 at its 114 px, given up in
 * that order as the strip shortens, so its header and quick row stay whole
 * down to 94. With a row of `ways` over the quick row both are 48 more.
 */
function stripPads(height: number, ways: boolean): { top: number; gap: number; bottom: number } {
  let short = Math.max(0, Math.min(REST_HEIGHT - REST_TIGHT, REST_HEIGHT + (ways ? WAYS_ROW : 0) - height));
  const give = (pad: number) => {
    const given = Math.min(pad, short);
    short -= given;
    return pad - given;
  };
  const top = give(theme.space(1));
  const gap = give(theme.space(2));
  return { top, gap, bottom: give(theme.space(2)) };
}

/** The resize handle's disc. Its center sits on the frame's outer corner, so half of it lies past the window, inside the handle's reach (barDock.ts HANDLE_REACH). */
const HANDLE_PX = 24;

function handleStyle(at: Corner, dragging: boolean): CSSProperties {
  const off = -(HANDLE_PX / 2) - theme.line.border;
  return {
    position: "absolute",
    [at[0] === "t" ? "top" : "bottom"]: off,
    [at[1] === "l" ? "left" : "right"]: off,
    width: HANDLE_PX,
    height: HANDLE_PX,
    padding: 0,
    display: "grid",
    placeItems: "center",
    borderRadius: theme.radius.pill,
    background: theme.color.surface,
    border: `${theme.line.border}px solid ${theme.color.border}`,
    color: theme.color.textMuted,
    cursor: at === "tl" || at === "br" ? "nwse-resize" : "nesw-resize",
    touchAction: "none",
    zIndex: 2,
    ...(dragging ? { color: theme.color.accent } : null),
  };
}

/** A band along the edge at the handle's side: across the top or bottom for the height, down the left or right for the width. */
function bandStyle(at: Corner, part: "width" | "height"): CSSProperties {
  const off = -RESIZE_BAND - theme.line.border;
  const band: CSSProperties =
    part === "height"
      ? { left: 0, right: 0, height: RESIZE_BAND, [at[0] === "t" ? "top" : "bottom"]: off, cursor: "ns-resize" }
      : { top: 0, bottom: 0, width: RESIZE_BAND, [at[1] === "l" ? "left" : "right"]: off, cursor: "ew-resize" };
  return { position: "absolute", touchAction: "none", zIndex: 1, ...band };
}

/** One of the drawer's tiles. A condition used of late has two, one in each row, and only the one that was tapped asks. */
type Tile = `${"recent" | "all"} ${Effect["key"]}`;

/** What taps on a condition's tile that asks do. */
const TAKE_OFF = "Remove";

/**
 * One tap adds or removes. Each button shows its name under the icon,
 * since a touch screen has no hover to read a title from. Levels, spells,
 * durations and the rules text live in Details, so the bar, which loads
 * with the map for everyone, carries no SRD text. `loses` says what goes
 * with a condition that this viewer cannot undo (conditionLoss.ts): its
 * tile turns into the question, and the second tap takes it off.
 */
export function QuickConditions(props: { lit(key: Effect["key"]): Lit; loses?(key: Effect["key"]): string | null; onToggle(key: Effect["key"]): void } & GridKeys) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (ref.current) showListWithOpener(ref.current);
  }, []);
  /*
   * The three this device used last first (docs/design/design-v1-qol.md 3, Q13), as they
   * stood when the drawer opened: a row that reordered as a tile was
   * tapped would put another condition under the finger for the next tap.
   */
  const [recent] = useState(() => recentConditions());
  const preview = usePreview() !== null;
  /** What a tap on this condition's tile asks about, null where it acts at once. */
  const question = (key: Effect["key"]) => (props.lit(key) === "all" ? (props.loses?.(key) ?? null) : null);
  const asking = useAsking<Tile>(
    (tile) => question(tile.slice(tile.indexOf(" ") + 1) as Effect["key"]),
    (_, target) => ref.current?.querySelector(`[${ESCAPE_FIRST}]`)?.contains(target) === true,
  );
  const toggle = (key: Effect["key"]) => {
    // Put on, not taken off. "View as a player" changes nothing on this device.
    if (props.lit(key) !== "all" && !preview) noteConditionUsed(key);
    props.onToggle(key);
  };
  // C asks for the first cell (docs/design/design-v1-qol.md 7), as the drawer opens or while it is open already.
  const { focusFirst, onFocused } = props;
  useLayoutEffect(() => {
    if (!focusFirst) return;
    ref.current?.querySelector<HTMLButtonElement>("button")?.focus();
    onFocused();
  }, [focusFirst, onFocused]);
  // What a condition adds stands under the tiles, so they keep still. In a card that hangs from a bottom corner it moves them all up.
  const guard = usePressInPlace();
  // A double tap on a tile is one press, or its second half would take off what the first put on. A key presses each time it is meant to.
  const turned = useRef<{ tile: Tile; at: number } | null>(null);
  // The first group needs no line of its own where the button right over it says the same.
  const group = (title: string, row: "recent" | "all", keys: readonly Effect["key"][], underItsButton = false) => (
    <div role="group" aria-label={title} style={{ display: "grid", gap: theme.space(1) }}>
      {underItsButton ? null : <div style={{ fontSize: theme.font.small, color: theme.color.textMuted }}>{title}</div>}
      {/* Three across leaves room for the longest names ("Incapacitated") on one line at the bar's 304 px. Two-word names such as "Heroic Inspiration" can still take two lines, so every row is as tall as the tallest (QE2-OLD). */}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(84px, 1fr))", gridAutoRows: "1fr", gap: theme.space(1) }}>
        {keys.map((key) => {
          const lit = props.lit(key);
          const active = lit === "all";
          // Half lit: some of a group have it. A dashed edge, so it never reads as on or off by color alone.
          const some = lit === "some";
          const name = effectChip({ key }).label;
          const tile: Tile = `${row} ${key}`;
          const armed = asking.asks === tile;
          return (
            <button
              key={key}
              type="button"
              aria-pressed={some ? "mixed" : active}
              aria-label={armed ? `${name}. ${asQuestion(TAKE_OFF)}` : undefined}
              {...{ [ESCAPE_FIRST]: armed ? "" : undefined }}
              onBlur={armed ? asking.letGo : undefined}
              onKeyDown={(e) => {
                if (!armed || e.key !== "Escape") return;
                // Takes the question back and nothing else: the drawer stays open.
                e.preventDefault();
                e.stopPropagation();
                asking.letGo();
              }}
              onClick={(e) => {
                if (e.detail !== 0 && turned.current?.tile === tile && e.timeStamp - turned.current.at < PRESS_AGAIN_MS) return;
                if (question(key) !== null) {
                  // iOS Safari gives a tapped button no focus, and the question goes as the focus leaves.
                  e.currentTarget.focus({ preventScroll: true });
                  if (asking.tap(tile, e.timeStamp, e.detail === 0 ? "key" : "pointer") !== "remove") return;
                }
                turned.current = { tile, at: e.timeStamp };
                toggle(key);
              }}
              style={{
                minHeight: 50,
                display: "grid",
                justifyItems: "center",
                alignContent: "center",
                gap: theme.space(0.5),
                padding: `${theme.space(1)}px ${theme.space(0.5)}px`,
                borderRadius: theme.radius.sm,
                border: `${theme.line.strong}px ${some ? "dashed" : "solid"} ${armed ? LOOKS.remove.armed.borderColor : active || some ? theme.color.accent : "transparent"}`,
                background: armed ? LOOKS.remove.armed.backgroundColor : active ? theme.color.accentTint : theme.color.surfaceRaised,
                color: armed ? LOOKS.remove.armed.color : active || some ? theme.color.text : theme.color.textMuted,
                fontSize: theme.font.tiny,
                fontWeight: theme.weight.strong,
                lineHeight: 1.15,
                cursor: "pointer",
                ...(active || some ? ACCENT_FILL : null),
              }}
            >
              <EffectIcon effect={{ key }} size={22} />
              {armed ? asQuestion(TAKE_OFF) : name}
            </button>
          );
        })}
      </div>
    </div>
  );
  return (
    <div
      {...guard}
      ref={ref}
      // Escape closes the drawer back on its button and leaves the bar open, so the room's Escape, which listens after, stands aside.
      onKeyDown={(e) => {
        if (e.key !== "Escape" || e.defaultPrevented) return;
        e.preventDefault();
        props.onEscape();
      }}
      style={{ display: "grid", gap: theme.space(2) }}
    >
      {recent.length > 0 ? group("Recent", "recent", recent) : null}
      {group("Conditions", "all", CONDITION_KEYS, recent.length === 0)}
      {group("Other statuses", "all", STATUS_KEYS)}
      <span role="status" style={VISUALLY_HIDDEN}>
        {asking.asks === null ? "" : asked(TAKE_OFF)}
      </span>
    </div>
  );
}

/** What the Conditions drawer takes from the bar's keys: C's request for its first cell, and Escape's way back. */
type GridKeys = { focusFirst: boolean; onFocused(): void; onEscape(): void };

/**
 * C opens the bar's Conditions (docs/design/design-v1-qol.md 3, Q13) while the bar
 * offers them and is not folded. The latest `open` is read at the press,
 * so the key always acts on the drawer as it is then.
 */
function useConditionsKey(offered: boolean, open: () => void): void {
  const keys = useScoped(barKeysSlot);
  const latest = useRef(open);
  latest.current = open;
  useLayoutEffect(() => {
    if (!offered) return;
    const press = () => latest.current();
    keys.conditions = press;
    return () => {
      if (keys.conditions === press) keys.conditions = null;
    };
  }, [keys, offered]);
}

/**
 * Dismiss, for a companion's owners who are not the DM, in Delete's place
 * (docs/design/design-v1-combat-flow.md 3.6.9): it asks as Delete does, and
 * is busy until the server answers, since it can take a row out of the fight
 * and pass a turn on. The token, and with it this card, goes when it does.
 *
 * The Token panel, which stays, passes `handOff`, told of the confirming
 * press while the button still stands, to hand focus on once it has gone
 * (D-261024-47). A refusal leaves the question, and focus on it.
 */
export function DismissRow(props: { tokenId: string; name: string; handOff?(from: HTMLElement): void }) {
  const { send, waiting } = useSend();
  return (
    <AwayRow
      about={props.tokenId}
      sign="door"
      lost="It leaves the map and the fight."
      question={`Dismiss ${props.name}?`}
      busy={waiting}
      busyWords="Dismissing"
      onRemove={(row) => {
        if (row) props.handOff?.(row);
        send({ t: "token.delete", tokenId: props.tokenId });
      }}
    >
      Dismiss
    </AwayRow>
  );
}

/**
 * The creature's size on the map (docs/design/design-v1-token-window.md 8.9): one
 * size a press, Reduce and Enlarge being one size, in a slot as wide as
 * "Gargantuan", so the buttons never move under the thumb. A Custom size
 * is shown, set by the DM in Stats. A refusal is the room's toast, and the
 * size stays.
 */
export function SizeRow(props: { token: ViewToken; owner: boolean; canResize: boolean }) {
  const { token } = props;
  const resize = useResize();
  const gridShape = useRoomView((s) => s.floorView?.scenes[token.sceneId]?.gridShape);
  if (token.size === "custom" || !props.canResize) {
    return (
      <StepperRow label="Size">
        <span style={{ minHeight: theme.touch, display: "flex", alignItems: "center", fontWeight: theme.weight.bold, overflowWrap: "anywhere" }}>{token.size === "custom" ? customWords(token, props.owner) : tokenSizeLabel(token.size, gridShape)}</span>
      </StepperRow>
    );
  }
  return (
    <StepperRow label="Size">
      <Step
        label="Size"
        value={SIX_SIZES.indexOf(token.size)}
        min={0}
        max={SIX_SIZES.length - 1}
        words={(at) => tokenSizeLabel(SIX_SIZES[at] ?? "medium", gridShape)}
        fill
        onChange={(at) => {
          const size = SIX_SIZES[at];
          if (size !== undefined) resize(token, { size });
        }}
      />
    </StepperRow>
  );
}

/** Room for the longest size's name, so Elevation's frame and Size's under it end and start alike. The narrowest card gives all it has, since a least width goes before a most one and the card would scroll sideways. */
const STEP_WIDTH = "min(188px, 100%)";

/**
 * A label and its step on one line, or the step under the label,
 * right-aligned, where the window is too narrow for both, as beside a
 * phone's sideways sheet or on the narrowest phone's spanning card
 * (docs/design/design-v1-token-window.md 8.9). With `term` the label opens
 * what the word means, and is as tall as a button: its press reaches past
 * its line, which would lie over the button above it where the step wraps.
 */
function StepperRow(props: { label: string; term?: TermId; children: ReactNode }) {
  return (
    <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: theme.space(1) }}>
      <span style={{ flex: "1 1 auto", color: theme.color.textMuted, ...(props.term ? { display: "flex", alignItems: "center", minHeight: theme.touch } : null) }}>{props.term ? <Term term={props.term} word={props.label} /> : props.label}</span>
      <div style={{ flex: "none", minWidth: STEP_WIDTH, maxWidth: "100%", marginInlineStart: "auto" }}>{props.children}</div>
    </div>
  );
}

// ------------------------------------------------------------ an upright phone's resting strip (docs/design/design-v1-bar-compact.md 3.3)

/** The entry with nothing to say: the status line shows the vitals. */
const QUIET_ENTRY: EntryStatus = { error: null, dead: null, preview: null, typed: false, crit: false, reach: 1, left: [], standing: null };

/** The vitals the short layout keeps, as the status line's parts: "AC 14", then "HP 24/24" or a player's "Healthy". */
function vitalsWords(items: readonly VitalItem[]): string[] {
  return items.flatMap((item) => {
    if (item.key === "ac") return item.units.flatMap((u) => (u.kind === "ac" ? [`AC ${u.ac}`] : []));
    if (item.key === "hp") return [item.units.map(unitText).join(" ")];
    return [];
  });
}

/** The widths a status text is measured against: the title's, drawn and in the chrome's own px, and the note's text. */
type StatusBox = { lineDrawn: number; line: number; note: number };

/** The status line's and the header's sentences' lines (TokenActionBar.tsx BarHeader's SENTENCE_LINES). */
const STATUS_LINE_PX = 18;

/**
 * The strip's status line (barButtons.ts restStatus), measured where it
 * draws: the line under the name, the title's two lines and the note's
 * two lines, each by the drawn width of its text in the status font,
 * inside the chrome's zoom. `node` is what the header draws under the
 * name, `probe` the hidden measure the bar draws once in its content,
 * and `status.sentence` what the header draws over its title or in its
 * note. All three are measured against the header's title, which stands
 * whatever fills it (the name and the line, or a sentence), so a width
 * that changes while a sentence holds the title is still read, and the
 * choice never flips back and forth.
 *
 * The note goes as the field empties, a change is taken (which empties it)
 * or focus leaves the strip, and comes back as focus returns or the
 * sentence changes (3.3). The title's line shows the vitals meanwhile,
 * as it does under the note, and the field keeps the entry's whole
 * sentence as its description.
 */
function useRestStatus(input: { entry: EntryStatus; idle: readonly string[]; critInRow: boolean; active: boolean }): { status: RestStatus; node: ReactNode; probe: ReactNode } {
  // State, not a ref, so a probe drawn afresh as the strip rests again finds its frame and title again.
  const [host, setHost] = useState<HTMLSpanElement | null>(null);
  const probeRef = useRef<HTMLSpanElement>(null);
  const [box, setBox] = useState<StatusBox | null>(null);
  const key = JSON.stringify([input.entry, input.idle, input.critInRow]);
  const [measured, setMeasured] = useState<RestStatus>(() => restStatus({ ...input.entry, idle: input.idle, critInRow: input.critInRow, fit: FITS_ALL }));
  // The whole sentence that stood as focus left the strip, which keeps its note away until focus comes back or the sentence changes.
  const [away, setAway] = useState<string | null>(null);
  const full = useRef(measured.full);
  useLayoutEffect(() => {
    full.current = measured.full;
    if (away !== null && away !== measured.full) setAway(null);
  }, [measured.full, away]);
  // Read again as the frame or the title changes width: a turn, a new interface size, a header button.
  useLayoutEffect(() => {
    const frameEl = host?.closest<HTMLElement>('[role="dialog"]');
    // The header's title (SheetHeader.tsx PaneHeader's), the frame's first strong, ahead of everything the content draws.
    const title = frameEl?.querySelector<HTMLElement>("strong");
    if (!input.active || !frameEl || !title) return;
    const read = () => {
      // The note's words stand NOTE_INSET in from its edges, and the note is as wide as the frame (BarHeader's NOTE_BOX).
      const next = { lineDrawn: title.getBoundingClientRect().width, line: title.clientWidth, note: frameEl.offsetWidth - 2 * theme.line.border - 2 * NOTE_INSET };
      setBox((now) => (now && now.lineDrawn === next.lineDrawn && now.line === next.line && now.note === next.note ? now : next));
    };
    read();
    const watch = new ResizeObserver(read);
    watch.observe(title);
    watch.observe(frameEl);
    const leave = (event: FocusEvent) => {
      if (!(event.relatedTarget instanceof Node && frameEl.contains(event.relatedTarget))) setAway(full.current);
    };
    const enter = () => setAway(null);
    frameEl.addEventListener("focusout", leave);
    frameEl.addEventListener("focusin", enter);
    return () => {
      watch.disconnect();
      frameEl.removeEventListener("focusout", leave);
      frameEl.removeEventListener("focusin", enter);
    };
  }, [input.active, host]);
  useLayoutEffect(() => {
    const [entry, idle, critInRow] = JSON.parse(key) as [EntryStatus, string[], boolean];
    const probe = probeRef.current;
    const fit = input.active && probe && box ? measuredFit(probe, box) : FITS_ALL;
    const next = restStatus({ ...entry, idle, critInRow, fit });
    setMeasured((now) => (JSON.stringify(now) === JSON.stringify(next) ? now : next));
  }, [key, input.active, box]);
  const noteGone = measured.sentence?.place === "note" && (!input.entry.typed || (away !== null && away === measured.full));
  const status = noteGone ? { ...measured, sentence: null } : measured;
  const node = (
    <span style={{ display: "block", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", ...(status.line.error ? { color: theme.color.dangerText } : null) }}>
      {status.line.text}
    </span>
  );
  /*
   * A box of no size that clips what it holds, so a long text measured in
   * it never widens what scrolls. It is drawn whenever the strip rests,
   * so it also carries what the status shows, wherever the header draws
   * it, for tests to read. Its text wraps as the title's and the note's
   * sentences do (SENTENCE_LINES), unclamped so its lines can be counted.
   */
  const probe = (
    <span
      ref={setHost}
      aria-hidden
      data-rest-status=""
      data-rest-line={status.line.text}
      data-rest-sentence={status.sentence?.text}
      data-rest-place={status.sentence?.place}
      style={{ position: "absolute", left: 0, top: 0, width: 0, height: 0, overflow: "hidden", visibility: "hidden", pointerEvents: "none" }}
    >
      <span ref={probeRef} style={{ ...SENTENCE_LINES, display: "block", WebkitLineClamp: "none", position: "absolute", left: 0, top: 0, fontSize: theme.font.small, fontWeight: theme.weight.regular }} />
    </span>
  );
  return { status, node, probe };
}

/** How many renders a focus moved to a strip's or an expanded bar's button waits for it to show. */
const FOCUS_TRIES = 3;

/**
 * How long the frame holds a clear request before it uses it: none, or
 * the page's `rvttClearWaitMs` where a run sets it. A test hook, so
 * e2e/barrest.e2e.ts can put a finger down on the map before the clearing
 * move, which Stage then cancels (3.6, review BB-OPUS-5). Nothing in the
 * app sets it.
 */
function clearWaitMs(): number {
  const hook = (globalThis as { rvttClearWaitMs?: unknown }).rvttClearWaitMs;
  return typeof hook === "number" && hook > 0 ? hook : 0;
}

/** Before the first measure: every text fits, so nothing is cut that may not need it. */
const FITS_ALL: RestFit = { line: () => true, title: () => true, note: () => true };

/**
 * Fits by the probe: one line against the line's drawn width, so a text
 * the browser would end in an ellipsis for under a pixel does not fit,
 * and the title's and the note's two lines by the probe's height at
 * their widths in the chrome's own px. A text wider than those widths
 * does not fit either, whatever its height, since the sentence would cut
 * what overflows.
 */
function measuredFit(probe: HTMLElement, box: StatusBox): RestFit {
  const measure = (text: string, width: number | null) => {
    probe.textContent = text;
    probe.style.whiteSpace = width === null ? "nowrap" : "normal";
    probe.style.width = width === null ? "auto" : `${width}px`;
    const drawn = probe.getBoundingClientRect().width;
    const lines = Math.round(probe.offsetHeight / STATUS_LINE_PX);
    const overflows = probe.scrollWidth > probe.clientWidth;
    probe.textContent = "";
    return { drawn, lines, overflows };
  };
  const twoLines = (text: string, width: number) => {
    const drawn = measure(text, width);
    return drawn.lines <= 2 && !drawn.overflows;
  };
  return {
    line: (text) => measure(text, null).drawn <= box.lineDrawn + 0.01,
    title: (text) => twoLines(text, box.line),
    note: (text) => twoLines(text, box.note),
  };
}

/**
 * Multi-select's press. Turning it on in an upright phone's expanded bar
 * also rests the bar, moving nothing (R3), so the map is free for the
 * taps that gather (docs/design/design-v1-bar-compact.md 5.3, D-261024-22).
 * Turning it off leaves the bar as it is. It reads the dock store's
 * `expanded`, not the state drawn, so a press in the scrolling strip a
 * roll card made of the expanded bar ends the state too, and the bar
 * rests once the card goes (review BB-OPUS-11). Drawn expanded, the body
 * the button stands in goes as the bar rests, so focus moves to Expand,
 * where Collapse leaves it. In the scrolling strip the button stays, and
 * so does focus.
 */
function useMultiToggle(rest: FrameControls["rest"], multi: boolean): { ref: RefObject<HTMLButtonElement | null>; toggle(): void } {
  const ui = useRoomUi();
  const ref = useRef<HTMLButtonElement>(null);
  const expanded = useStore(useScoped(barDockSlot), (s) => s.expanded);
  const toggle = () => {
    ui.setMultiSelect(!multi);
    if (multi || !rest || !expanded) return;
    const frame = ref.current?.closest<HTMLElement>('[role="dialog"]') ?? null;
    rest.collapse();
    if (rest.resting) return;
    // Found by its mark, since Expand in words carries no aria-label.
    requestAnimationFrame(() => frame?.querySelector<HTMLElement>("button[data-bar-size]")?.focus({ preventScroll: true }));
  };
  return { ref, toggle };
}

/**
 * Conditions and Uses from the strip (5.3): the bar expands with that
 * drawer open and focus on its button there, and closing the drawer by
 * its button rests the bar again, focus back on the strip's button.
 * Where Expand is not offered, the drawer opens inside the scrolling
 * strip instead. The drawer opened from the strip closes as the bar's
 * expanded state ends, by Collapse or by Multi-select turned on, and not
 * as a roll card turns the expanded bar into the scrolling strip with the
 * state kept (5.4). Closed there by either button, it ends the state
 * too, so the bar rests once the card goes (review BB-OPUS-4).
 */
function useRestDrawers(rest: FrameControls["rest"], drawer: Drawer, setDrawer: (d: Drawer) => void) {
  const [opened, setOpened] = useState<Drawer>(null);
  const [focus, setFocus] = useState<{ place: "rest" | "play"; id: string; tries: number } | null>(null);
  const buttons = useRef(new Map<string, HTMLButtonElement>());
  const resting = rest?.resting === true;
  const expanded = useStore(useScoped(barDockSlot), (s) => s.expanded);
  const wasExpanded = useRef(expanded);
  useLayoutEffect(() => {
    const collapsed = wasExpanded.current && !expanded;
    wasExpanded.current = expanded;
    if (collapsed && opened !== null) {
      setDrawer(null);
      setOpened(null);
    }
  }, [expanded, opened, setDrawer]);
  /*
   * The strip's button may draw a render late: its row fits the candidates
   * the bar just gave it before it shows them. So the focus waits a few
   * renders for its button to take it, and then gives up, never to steal
   * focus later.
   */
  useLayoutEffect(() => {
    if (!focus || (focus.place === "rest") !== resting) return;
    const button = buttons.current.get(`${focus.place}:${focus.id}`);
    button?.focus();
    if (button && button.ownerDocument.activeElement === button) setFocus(null);
    else setFocus(focus.tries >= FOCUS_TRIES ? null : { ...focus, tries: focus.tries + 1 });
  });
  /*
   * Whether the strip drew the opened drawer's button as the bar grew. C
   * opens Conditions from a strip that may not show them, as on its own
   * turn, where HP, Roll and End turn take the strip, and resting the bar
   * then would leave the focus on nothing.
   */
  const backOnStrip = useRef(false);
  const close = () => {
    setDrawer(null);
    if (opened !== null && rest && expanded) {
      setOpened(null);
      // With no button of its own on the strip the bar stays grown, and Escape puts focus on its Conditions, as on a computer.
      if (!backOnStrip.current) return false;
      setFocus({ place: "rest", id: opened, tries: 0 });
      rest.collapse();
      return true;
    }
    return false;
  };
  /** Closes the drawer, focus back on the button that opened it: the strip's, which close already moves it to, or else whichever is drawn, the scrolling strip's quick row's or the bar's own. */
  const shut = () => {
    if (close()) return true;
    for (const place of ["rest", "play"]) {
      const button = buttons.current.get(`${place}:${drawer}`);
      button?.focus();
      if (button && button.ownerDocument.activeElement === button) return true;
    }
    return false;
  };
  const [presses] = useState(() => new SecondPress());
  // C's request for the grid's first cell, until the open drawer takes it.
  const [gridFocus, setGridFocus] = useState(false);
  const focused = useCallback(() => setGridFocus(false), []);
  return {
    grid: {
      focusFirst: gridFocus,
      onFocused: focused,
      onEscape: shut,
    } satisfies GridKeys,
    /**
     * The card's guard, `swaps` first. Where the card grows upward or grows
     * out of the strip, an open drawer puts another control under the
     * finger, and a second press there, meant for the button that opened
     * it, closes the drawer (openerRow.ts SecondPress).
     */
    guard: (swaps: ReturnType<typeof useSwapGuard>) => ({
      onClickCapture(e: ReactMouseEvent) {
        swaps.onClickCapture(e);
        // By a key or a screen reader: no spot on the screen. One that `swaps` refused is no press.
        if (e.detail === 0 || e.isPropagationStopped()) return;
        const again = presses.closes({ x: e.clientX, y: e.clientY, at: e.timeStamp }, drawer);
        if (!again || (e.target instanceof Element && e.target.closest('[aria-expanded="true"]'))) return;
        e.preventDefault();
        e.stopPropagation();
        if (!shut()) e.currentTarget.closest<HTMLElement>(BAR_FRAME)?.focus();
      },
    }),
    /**
     * C: the Conditions drawer, opened rather than toggled, its first cell
     * focused. On the resting strip it expands the bar with the drawer
     * open, as the strip's Conditions does, but focus goes to the grid.
     */
    openByKey() {
      setGridFocus(true);
      setDrawer("conditions");
      if (rest && rest.resting && !rest.scrolls) {
        // The strip keeps every candidate in its row and hides those it cannot fit.
        const strip = buttons.current.get("rest:conditions");
        backOnStrip.current = strip !== undefined && strip.getClientRects().length > 0 && getComputedStyle(strip).visibility !== "hidden";
        setOpened("conditions");
        rest.expand();
      }
    },
    ref: (place: "rest" | "play", id: string) => (el: HTMLButtonElement | null) => {
      if (el) buttons.current.set(`${place}:${id}`, el);
      else buttons.current.delete(`${place}:${id}`);
    },
    fromRest(id: "conditions" | "uses") {
      if (!rest || rest.scrolls) {
        if (drawer === id) close();
        else setDrawer(id);
        return;
      }
      setDrawer(id);
      setOpened(id);
      backOnStrip.current = true;
      setFocus({ place: "play", id, tries: 0 });
      rest.expand();
    },
    toggle(id: "conditions" | "uses") {
      if (drawer === id) close();
      else {
        setDrawer(id);
        setOpened(null);
      }
    },
    close,
  };
}
