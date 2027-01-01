import { createContext, useContext, useEffect, useId, useRef, useState, type ComponentProps, type CSSProperties, type ReactNode } from "react";
import { LIMITS } from "#shared/limits.ts";
import { cellWord, isHex, sceneGrid, type Grid } from "#shared/rules/grid.ts";
import { ABILITY_KEYS, CONDITION_KEYS, MIN_HEIGHT_FT, type AbilityKey, type BuildChunk, type ConditionKey, type SkillKey, type Trap, type TrapAction, type TrapArea, type TrapCheck, type TrapRig, type TrapSound } from "#shared/model.ts";
import { MAX_NAME, TRAP_SOUNDS, type TrapPatch } from "#shared/protocol.ts";
import { DAMAGE_TYPES, damageTypeName, type DamageType } from "#shared/rules/damage.ts";
import { ABILITY_NAMES, choiceText, SKILLS } from "#shared/rules/skills.ts";
import { pitOpen, trapCreature, zoneHexes } from "#shared/rules/traps.ts";
import { floorBelow } from "#shared/rules/floorLinks.ts";
import { CONDITIONS } from "#shared/srd/conditions.ts";
import { useDraft } from "../../components/DraftField.tsx";
import { ErrorText, FieldRow } from "../../components/Field.tsx";
import { Help, Note } from "../../components/Panel.tsx";
import { PaneHeader } from "../../components/SheetHeader.tsx";
import { useSavedField } from "../../components/useSavedField.ts";
import type { Camera, Insets, Size } from "../../lib/camera.ts";
import { isComposing } from "../../lib/composing.ts";
import { displayName } from "../../lib/scene.ts";
import { Act, ActionRow, Acts, Add, ChooseLong, ChooseOne, Fold, Foot, Leave, Line, Main, PickAny, Pill, Remove, TickBox, Together, TurnOn, TypeAlone } from "../../components/kinds/index.ts";
import { SAVED_VALUE_ATTR, useSheetSwipe, type SheetControls } from "../../lib/sheetSwipe.ts";
import { GAPS } from "../../lib/kindLooks.ts";
import { boardTheme, theme } from "../../lib/theme.ts";
import { paneDockFits, useAlertsLane, usePublishPaneLane } from "../../pages/fold.ts";
import { PaneDockRow, usePaneDock } from "../../pages/RoomDock.tsx";
import { useRoomScope } from "../../state/scope.ts";
import { useRoomActions, useRoomStore, useRoomUi, useRoomView } from "../../state/view.ts";
import { aimTrapArea } from "../areas/AreaTool.tsx";
import { draftFromTemplate, newDraft, type AreaDraft, type AreaTokens } from "../areas/placement.ts";
import { paneEscape, panePlacement, sheetPanAnchor, SHEET_BELOW_PX } from "../builder/labelEdit.ts";
import { useReturnOnClose } from "../../lib/opener.ts";
import { heightAsSheet, PANE_HEIGHT_UNMEASURED } from "../builder/labelPaneFrame.ts";
import { scrollingPaneFrame } from "../builder/PaneFrames.tsx";
import { usePaneBack } from "../builder/usePaneBack.ts";
import { usePaneHeight } from "../builder/usePaneHeight.ts";
import { findDoor } from "../doors/doors.ts";
import { NoteField } from "../edits/NoteField.tsx";
import { useEdits } from "../edits/useEdits.ts";
import { playTrapSound } from "../encounter/alerts.ts";
import { useRows, type Likeness } from "../encounters/rows.ts";
import { requestPan } from "../encounter/pan.ts";
import { ChoiceRows, type RowOption } from "../measure/controls.tsx";
import { openAsk } from "../rolls/open.ts";
import { NumberInput } from "../scenes/controls.tsx";
import { diceLeft, diceRested, diceTyped, lineLeft, lineRested, lineTyped, NOTE_REST_MS, type DiceState, type LineState } from "./fieldNote.ts";
import { trapScreenBox } from "./paneBox.ts";
import { TRAP_INTO_ATTR } from "../floors/ids.ts";
import { Pair, PartRow, Words } from "./PartRow.tsx";
import {
  afterSummary,
  A_PIT,
  alsoSummary,
  boxCenter,
  checkText,
  cleanNote,
  disarmFill,
  findSummary,
  floorWord,
  hitsSummary,
  INTO_GROUP,
  intoHelp,
  intoOf,
  intoPatch,
  opensPitPatch,
  noFloorUnder,
  noteSummary,
  openedLine,
  pitFloor,
  presetLine,
  readSummary,
  saveSummary,
  searchFill,
  tokensOn,
  TRIGGER_ORDER,
  triggerSummary,
  zoneBox,
  zoneGround,
  zoneKind,
} from "./rules.ts";
import { trapSlot } from "./store.ts";
import { useLabels } from "../../state/labels.ts";

const EFFECTS_FULL = `A trap has at most ${LIMITS.trapActions} map effects. Remove one to add another.`;
const NO_CHUNKS: Readonly<Record<string, BuildChunk>> = {};

/**
 * A trap's pane (docs/design/design-v1-traps.md 4.1), for the DM: where it started,
 * then its nine parts folded to one line each, and at its foot Armed and
 * Found, the asks for rolls, Set it off and Delete. It hangs over the map
 * beside the trap where the map is 600 px wide or more, and is a bottom
 * sheet below that, as on a phone held upright, as a pin's pane is.
 *
 * Each change sends `trap.update` with only the fields it changed, so two
 * DM devices editing different fields never undo each other, and an edit
 * never overwrites what the server wrote on the trap (its uses, its found
 * mark, its waiting springings). Text is sent when its field is left. The
 * DM note also says what it was made from, so two DMs' notes are both kept
 * (docs/design/design.md 7.8). A note or a message typed as another DM deletes
 * the trap is under Unsaved writing (features/edits).
 */
export default function TrapPane(props: { trap: Trap; hidden: boolean; camera: Camera; viewport: Size; insets: Insets; onClose(): void }) {
  const { trap, camera, hidden } = props;
  const paneRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef(props.onClose);
  closeRef.current = props.onClose;
  // While the map picks something for the trap, Back and Escape belong to that pick, which its Done ends.
  usePaneBack(paneRef, () => closeRef.current(), !hidden);
  const chunks = useRoomView((s) => s.view?.buildChunks ?? NO_CHUNKS);
  const shape = useRoomView((s) => s.view?.scenes[trap.sceneId]?.gridShape);
  const grid = sceneGrid({ gridShape: shape });
  useReturnOnClose(paneRef, !hidden);

  useEffect(() => {
    if (hidden) return;
    const onKey = (e: KeyboardEvent) => {
      const target = e.target instanceof HTMLElement ? e.target : null;
      const editing = target !== null && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName));
      const escape = paneEscape({
        key: e.key,
        handled: e.defaultPrevented,
        dialogOpen: document.querySelector('[aria-modal="true"]') !== null,
        editingElsewhere: editing && !paneRef.current?.contains(target),
        composing: isComposing(e),
      });
      if (!escape) return;
      e.preventDefault();
      closeRef.current();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [hidden]);

  const height = usePaneHeight(paneRef);

  const box = trapScreenBox(grid, trap, chunks, camera);
  // As a bottom sheet it folds the alerts column, so its header and Close stay in reach, and their summary row docks on its top edge in room kept free under the top bars, and a toast that shows meanwhile starts under its header (pages/RoomDock.tsx usePaneDock).
  // As a card it keeps left of the column's cards, or under the summary row it has the column show where the lane leaves it no room (labelEdit.ts panePlacement).
  const sheet = props.viewport.width < SHEET_BELOW_PX;
  const dock = usePaneDock(sheet && !hidden, paneDockFits({ viewport: props.viewport, insets: props.insets }), paneRef);
  const insets = dock.reserve > 0 ? { ...props.insets, top: props.insets.top + dock.reserve } : props.insets;
  const lane = useAlertsLane(props.viewport);
  const place = panePlacement({ viewport: props.viewport, insets, box, height: height ?? PANE_HEIGHT_UNMEASURED, lane });
  // Hidden while the map picks for it, it stands over nothing.
  usePublishPaneLane(place.kind === "card" && !hidden ? (place.lane ?? null) : null, () => closeRef.current());

  // A bottom sheet brings its trap into view above it, once per trap.
  const scope = useRoomScope();
  const pannedFor = useRef<string | null>(null);
  useEffect(() => {
    if (place.kind !== "sheet" || height === null || hidden || pannedFor.current === trap.id) return;
    pannedFor.current = trap.id;
    const anchor = sheetPanAnchor({ viewport: props.viewport, insets, sheetHeight: heightAsSheet(paneRef.current, height), box });
    const world = zoneBox(grid, trap, chunks);
    if (anchor && world) requestPan(scope, { sceneId: trap.sceneId, how: "anchor", ...boxCenter(world), anchor });
  });

  const room = useRoomStore();
  const asDrawn = () => room.getState().view?.traps[trap.id]?.rig === trap.rig;

  // As a bottom sheet it swipes down to close. Each choice is sent as it is made and text when its field is left, so the focus rule alone holds it.
  const swipe = useSheetSwipe(paneRef, { enabled: sheet && !hidden, onClose: () => closeRef.current(), item: trap.id, clip: "foot", riders: dock.riders });

  return (
    <>
      <div
        ref={paneRef}
        role="dialog"
        aria-label="Edit trap"
        data-map-pane=""
        data-pane-body=""
        hidden={hidden}
        style={{ ...scrollingPaneFrame(place), ...(hidden ? { display: "none" } : null) }}
      >
        {/* Keyed by trap, so a half-typed field or a Delete that asks never carries over to the next trap tapped. */}
        <AsDrawn value={asDrawn}>
          <TrapEditor key={trap.id} trap={trap} sheet={sheet} onClose={props.onClose} controls={swipe.controls} />
        </AsDrawn>
      </div>
      {dock.summary && place.kind === "sheet" && !hidden ? <PaneDockRow ref={dock.row} pane={paneRef} bottom={place.bottom} summary={dock.summary} onClose={() => closeRef.current()} /> : null}
    </>
  );
}

type RigPatch = NonNullable<TrapPatch["rig"]>;

/**
 * Whether the trap is as the pane last drew it. A field that goes with the
 * pane or its fold saves what is typed in it, but one that goes as another DM
 * took its check, its damage or the whole trap away would put that back.
 */
const AsDrawn = createContext<() => boolean>(() => true);

/** A number of the trap's. */
function TrapNumber(props: Omit<ComponentProps<typeof NumberInput>, "stands">) {
  return <NumberInput {...props} stands={useContext(AsDrawn)} />;
}
type Part = "name" | "when" | "after" | "hits" | "save" | "read" | "also" | "find" | "note";

function TrapEditor(props: { trap: Trap; sheet: boolean; onClose(): void; controls: SheetControls | null }) {
  const { trap } = props;
  const rig = trap.rig;
  const shape = useRoomView((s) => s.view?.scenes[trap.sceneId]?.gridShape);
  const grid = sceneGrid({ gridShape: shape });
  const actions = useRoomActions();
  const edits = useEdits();
  const scope = useRoomScope();
  const room = useRoomStore();
  const chunks = useRoomView((s) => s.view?.buildChunks ?? NO_CHUNKS);
  const selected = useRoomView((s) => s.local.selectedIds);
  const [open, setOpen] = useState<ReadonlySet<Part>>(() => new Set());
  const [askUses, setAskUses] = useState(false);
  const setOffId = useId();
  const whoId = useId();
  const intoId = useId();
  if (!rig) return null;
  const effectsFull = rig.actions.length >= LIMITS.trapActions;

  const update = (patch: TrapPatch) => actions.dispatch({ t: "trap.update", trapId: trap.id, patch });
  const setRig = (patch: RigPatch) => update({ rig: patch });
  const pick = (what: "squares" | "hits" | "action", fresh = false) => scope.get(trapSlot).store.setState({ picking: { trapId: trap.id, what, ...(fresh ? { fresh: true } : {}) } });
  const fold = (part: Part) => ({
    open: open.has(part),
    onToggle: () =>
      setOpen((was) => {
        const next = new Set(was);
        if (next.has(part)) next.delete(part);
        else next.add(part);
        return next;
      }),
  });

  const squares = "cells" in trap.zone;
  const ground = "cells" in trap.zone ? zoneGround(chunks, trap.sceneId, trap.zone.cells) : 0;
  // An open pit's squares stand at its floor, so the ground there says nothing of its depth (4.2): it reads Opened, and its depth stays.
  const opened = rig.pit !== undefined && "cells" in trap.zone && pitOpen(chunks, trap.sceneId, trap.zone.cells, rig.pit);
  const pitDepth = rig.pit && !opened ? ground - rig.pit.floor : null;
  // A trapdoor drops to the floor just below (docs/design/design-v1-floors.md phase 4, 4.6), which the DM's copy holds with every floor of the scene shown.
  const below = useRoomView((s) => (s.view ? (floorBelow(s.view, trap.sceneId)?.floor?.name ?? null) : null));
  const floorName = useRoomView((s) => (s.view ? floorWord(s.view, trap.sceneId) : ""));
  const into = intoOf(rig);
  const from = presetLine(rig);
  const doorGone = "door" in trap.zone && findDoor(chunks, trap.sceneId, trap.zone.door) === null;

  const arm = (on: boolean) => {
    if (!on) {
      update({ state: "disarmed" });
      return;
    }
    if (rig.usesLeft === 0) setAskUses(true);
    else update({ state: "armed" });
  };

  // Set it off (4.2): the selected creatures on its scene, else those on it now. Read at the tap, so the pane never redraws as tokens move.
  const setOff = () => {
    const view = room.getState().view;
    if (!view) return;
    const chosen = selected.filter((id) => {
      const t = view.tokens[id];
      return t?.sceneId === trap.sceneId && trapCreature(view, t);
    });
    const ids = chosen.length > 0 ? chosen : tokensOn(grid, trap, view);
    actions.dispatch({ t: "trap.spring", trapId: trap.id, tokenIds: ids.slice(0, LIMITS.trapSpringTokens) });
  };

  const ask = (fill: ReturnType<typeof searchFill>) => {
    if (!fill) return;
    openAsk(scope, selected.length > 0 ? { kind: "selection", tokenIds: selected, fill } : { kind: "party", fill });
  };
  const search = searchFill(rig);
  const disarm = disarmFill(rig);

  return (
    // One column that never grows past the card, whatever a line inside asks for (LabelPane.tsx, PinPane.tsx).
    <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: theme.space(2) }}>
      <PaneHeader title={trap.name} onClose={props.onClose} grab={props.sheet} controls={props.controls} />
      {from ? <Help>{from}</Help> : null}
      {doorGone ? <Note>Its door is gone, so it cannot go off. Delete it, or put a door back.</Note> : null}

      {/* The groups stack as the token panel's do, their lines doing the parting (docs/design/design-v1-look-pass-2.md 2.6). */}
      <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr)" }}>
        {/* No summary: the pane's title already shows the name. */}
        <Fold title="Name" {...fold("name")}>
          <Together>
            <TextField label="Name" value={trap.name} max={MAX_NAME} required="A trap needs a name." onSave={(name) => name && update({ name })} />
            <Help>Players see this name once the trap is found.</Help>
          </Together>
        </Fold>

        <Fold title="Trigger" value={triggerSummary({ zone: trap.zone, rig })} {...fold("when")}>
          <Together>
            {squares ? (
              <div role="group" aria-label="Trigger" style={{ display: "grid", gap: theme.space(1) }}>
                {TRIGGER_ORDER.map((t) => {
                  const on = rig.on.includes(t);
                  const last = on && rig.on.length === 1;
                  return (
                    <TickBox
                      key={t}
                      label={TRIGGER_LABELS[t]}
                      checked={on}
                      // The last way it goes off keeps its tick and its place in the focus order, with the reason (docs/design/design-v1-look-pass-2.md 2.7).
                      aria-disabled={last}
                      help={last ? `A trap on ${cellWord(grid, true)} goes off at least one way.` : undefined}
                      onChange={(next) => setRig({ on: TRIGGER_ORDER.filter((o) => (o === t ? next : rig.on.includes(o))) })}
                    />
                  );
                })}
              </div>
            ) : (
              <Help>{zoneKind(trap.zone) === "wire" ? "A creature crosses it." : "A creature opens it."}</Help>
            )}
            {squares ? (
              <Line>
                <Add onClick={() => pick("squares")}>{`Add ${cellWord(grid, true)}`}</Add>
              </Line>
            ) : null}
            <div style={DESCRIBED}>
              <ChooseOne<TrapRig["who"]>
                label="Who"
                value={rig.who}
                fill
                choices={(["party", "others", "any"] as const).map((w) => ({ value: w, label: WHO_CHOICES[w] }))}
                describedBy={whoId}
                onChange={(who) => setRig({ who })}
              />
              <Help id={whoId}>{WHO_HELP[rig.who]}</Help>
            </div>
            <TurnOn on={rig.minSize === "small"} onChange={(on) => setRig({ minSize: on ? "small" : null })}>
              Small or larger only
            </TurnOn>
            <TurnOn help="Leaves out fliers, burrowers and riders." on={rig.floor} onChange={(floor) => setRig({ floor })}>
              Only creatures on the floor
            </TurnOn>
          </Together>
        </Fold>

        <Fold title="Aftermath" value={afterSummary(rig, pitDepth, opened, below)} {...fold("after")}>
          <Together>
            {/* Off is the plain case, a trap that goes off once (docs/design/design-v1-look-pass-2.md 2.7). */}
            <TurnOn on={rig.resets === "nextTurn"} onChange={(on) => setRig({ resets: on ? "nextTurn" : "never" })}>
              Arms again at the start of the next turn
            </TurnOn>
            <UsesField value={rig.usesLeft ?? null} onChange={(usesLeft) => setRig({ usesLeft })} />
            <TurnOn help="A silent trap should not stop the creature: its player would notice." on={rig.stops} onChange={(stops) => setRig({ stops })}>
              Stops the creature where it goes off
            </TurnOn>
            <TurnOn on={rig.foundOnSpring} onChange={(foundOnSpring) => setRig({ foundOnSpring })}>
              Marks itself found when players see it go off
            </TurnOn>
            {squares ? (
              // An opened pit cannot be undone, so its switch stays off to a tap, with the line that says where its floor is.
              <TurnOn why={opened && rig.pit ? openedLine(rig.pit) : undefined} on={into !== null} onChange={(on) => setRig(opensPitPatch(on, ground, rig))}>
                Opens a pit
              </TurnOn>
            ) : null}
            {/* Into shows only where there is a floor to drop to, and never once a pit has opened, since its ground is already lowered. */}
            {squares && into !== null && !opened && below !== null ? (
              <div {...{ [TRAP_INTO_ATTR]: into }} style={DESCRIBED}>
                <ChooseOne<"pit" | "below">
                  label={INTO_GROUP}
                  value={into}
                  fill
                  choices={[
                    { value: "pit", label: A_PIT },
                    { value: "below", label: below },
                  ]}
                  describedBy={into === "below" ? intoId : undefined}
                  onChange={(choice) => setRig(intoPatch(choice, ground, rig))}
                />
                {into === "below" ? <Help id={intoId}>{intoHelp(below)}</Help> : null}
              </div>
            ) : null}
            {squares && rig.below === true && below === null ? <Note>{noFloorUnder(floorName)}</Note> : null}
            {squares && pitDepth !== null ? (
              <PartRow>
                <Pair>
                  <TrapNumber label="Pit depth, feet" value={pitDepth} min={1} max={ground - MIN_HEIGHT_FT} onChange={(depth) => setRig({ pit: { floor: pitFloor(ground, depth) } })} />
                  <Words>ft deep</Words>
                </Pair>
              </PartRow>
            ) : null}
          </Together>
        </Fold>

        <Fold title="Targets" value={hitsSummary(grid, rig)} {...fold("hits")}>
          <Together>
            <HitsChoice trap={trap} rig={rig} chunks={chunks} grid={grid} setRig={setRig} pick={pick} />
          </Together>
        </Fold>

        <Fold title="Save and damage" value={saveSummary(rig)} {...fold("save")}>
          <Together>
            <SaveFields rig={rig} setRig={setRig} />
          </Together>
        </Fold>

        <Fold title="Message" value={readSummary(rig)} {...fold("read")}>
          <Together>
            <TextField label="What players read" placeholder="The floor gives way!" value={rig.message ?? ""} max={LIMITS.trapMessageChars} keeps onSave={(message) => edits.save({ name: `Message of ${trap.name}`, target: { t: "trap.update", trapId: trap.id }, parts: { "rig.message": { base: rig.message ?? "", mine: message ?? "" } } })} />
            {/* Play acts on the sound it follows, so it stands beside it rather than at the row's end, where a remove stands. */}
            <PartRow>
              <ChooseLong aria-label="Sound" value={rig.sound ?? ""} onChange={(e) => setRig({ sound: e.target.value === "" ? null : (e.target.value as TrapSound) })}>
                <option value="">No sound</option>
                {TRAP_SOUNDS.map((s) => (
                  <option key={s} value={s}>
                    {SOUND_NAMES[s]}
                  </option>
                ))}
              </ChooseLong>
              {rig.sound ? <Act onClick={() => playTrapSound(rig.sound!, true)}>Play</Act> : null}
            </PartRow>
            <Help>Players read the line, and hear the sound where their sound is on, when they see it go off.</Help>
          </Together>
        </Fold>

        <Fold title="Map effects" value={alsoSummary(rig)} {...fold("also")}>
          <Together>
            <ActionList trap={trap} rig={rig} setRig={setRig} />
            {/* The tool's options say what to tap once the pick starts (TrapTool.tsx pickLine). */}
            <Line>
              <Add why={effectsFull ? EFFECTS_FULL : undefined} onClick={() => pick("action")}>
                Add an effect
              </Add>
            </Line>
            {effectsFull ? <Help>{EFFECTS_FULL}</Help> : null}
          </Together>
        </Fold>

        <Fold title="Finding and disarming" value={findSummary(rig)} {...fold("find")}>
          <Together>
            <FindFields rig={rig} setRig={setRig} />
          </Together>
        </Fold>

        <Fold title="DM note" value={noteSummary(rig)} {...fold("note")}>
          <Together>
            <NoteField of={{ name: `DM note of ${trap.name}`, target: { t: "trap.update", trapId: trap.id }, part: "rig.note" }} label="DM note" value={rig.note ?? ""} maxLength={LIMITS.trapNoteChars} clean={cleanNote} />
            <Help>Shown on the card when it goes off.</Help>
          </Together>
        </Fold>
      </div>

      <div style={{ display: "grid", gap: theme.space(2), borderTop: `${theme.line.border}px solid ${theme.color.border}`, paddingTop: theme.space(2) }}>
        <TurnOn help={trap.state === "sprung" ? "Sprung. Arm it to set it again." : undefined} on={trap.state === "armed"} onChange={arm}>
          Armed
        </TurnOn>
        {askUses ? (
          <UsesPrompt
            onArm={(usesLeft) => {
              setAskUses(false);
              update({ state: "armed", rig: { usesLeft } });
            }}
            onCancel={() => setAskUses(false)}
          />
        ) : null}
        <TurnOn help="Players see a found trap's name and where it lies." on={trap.found} onChange={(found) => update({ found })}>
          Found
        </TurnOn>
        <Acts>
          {search ? <Act onClick={() => ask(search)}>Ask to search</Act> : null}
          {disarm ? <Act onClick={() => ask(disarm)}>Ask to disarm</Act> : null}
          <Act aria-describedby={setOffId} onClick={setOff}>
            Set it off
          </Act>
        </Acts>
        <Help id={setOffId}>With Set it off, {selected.length > 0 ? "the selected creatures" : "the creatures on it now"} set it off.</Help>
      </div>
      <Foot card>
        <ActionRow
          act={<Leave onClick={props.onClose}>Done</Leave>}
          away={
            <Remove
              about={trap.id}
              title="Delete this trap"
              onRemove={() => {
                actions.dispatch({ t: "trap.delete", trapId: trap.id });
                props.onClose();
              }}
            >
              Delete
            </Remove>
          }
        />
      </Foot>
    </div>
  );
}

/** A field for a few digits or dice, which shares its line. */
const SHORT_FIELD: CSSProperties = { flex: "none", width: theme.layout.options.field };

/** A choice with the line that says what the pick means under it, as near as a label is to its field. */
const DESCRIBED: CSSProperties = { display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: GAPS.label };

/** Who's options in a word each, so the three share a row at any width. The summaries keep rules.ts WHO_WORDS, as they are sentences. */
const WHO_CHOICES: Record<TrapRig["who"], string> = { party: "Party", others: "Others", any: "Any" };

/** What the chosen Who means, the choice's description. */
const WHO_HELP: Record<TrapRig["who"], string> = {
  party: "Creatures a player owns and characters in the party set it off.",
  others: "Every other creature sets it off.",
  any: "Any creature sets it off.",
};

const TRIGGER_LABELS: Record<TrapRig["on"][number], string> = {
  enter: "A creature steps onto it",
  turnStart: "A creature starts its turn on it",
  turnEnd: "A creature ends its turn on it",
  leave: "A creature steps off it",
};

const SOUND_NAMES: Record<TrapSound, string> = { click: "Click", rumble: "Rumble", crash: "Crash", whoosh: "Whoosh", hiss: "Hiss" };

/**
 * A line of text sent when its field is left or Enter is pressed, never
 * letter by letter. Empty sends null, unless the line is `required`: then
 * the field goes back to the saved text, so an empty field never stands for
 * a name the trap still has. It says why in those words, as the label pane
 * does, once typing rests or on Enter, never on the blur (fieldNote.ts).
 *
 * What is typed stays as someone else changes the same line, and a field that
 * goes with the pane or its fold saves it (components/DraftField.tsx useDraft). With `keeps` it
 * saves as its trap goes too, for an `onSave` that finds its words a place.
 */
function TextField(props: { label: string; value: string; max: number; placeholder?: string; required?: string; keeps?: true; onSave(value: string | null): void }) {
  const asDrawn = useContext(AsDrawn);
  const [text, setText, focus, leave, box] = useDraft(props.value);
  const [refused, setRefused] = useState(false);
  const noteId = useId();
  const rest = useRest();
  const required = props.required !== undefined;
  const show = (next: LineState) => {
    setText(next.text);
    setRefused(next.refused);
  };
  // Enter keeps the field focused, so it may say why at once: no press waits below it.
  const save = (entered: boolean) => {
    rest.stop();
    const next = lineLeft(entered ? lineRested({ text, refused }, props.max, required) : { text, refused }, props.value, props.max, required);
    show(next.state);
    if (next.send !== undefined) props.onSave(next.send);
  };
  leave.current = () => {
    if (props.keeps || asDrawn()) save(false);
  };
  return (
    <>
      <TypeAlone
        ref={box}
        type="text"
        aria-label={props.label}
        aria-describedby={refused ? noteId : undefined}
        placeholder={props.placeholder}
        maxLength={props.max}
        value={text}
        {...{ [SAVED_VALUE_ATTR]: props.value }}
        onFocus={focus.onFocus}
        onChange={(e) => {
          const typed = lineTyped(e.target.value);
          focus.onType();
          show(typed);
          rest.start(() => setRefused(lineRested(typed, props.max, required).refused));
        }}
        onBlur={() => {
          if (focus.onBlur()) save(false);
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter" && !isComposing(e.nativeEvent)) {
            focus.onBlur();
            save(true);
          }
          if (focus.onKeyDown(e)) rest.stop();
        }}
      />
      {refused ? <Note id={noteId}>{props.required}</Note> : null}
    </>
  );
}

/** Its uses left, the word the summary and the prompt use: empty is no limit. Each springing spends one, so it reads what is left. */
function UsesField(props: { value: number | null; onChange(value: number | null): void }) {
  const id = useId();
  const { field } = useSavedField(
    props.value === null ? "" : String(props.value),
    (typed) => {
      const raw = typed.trim();
      const n = raw === "" ? null : Math.round(Number(raw));
      if (Number.isNaN(n) || n === Infinity) return;
      const next = n === null ? null : Math.max(1, Math.min(99, n));
      if (next !== props.value) props.onChange(next);
    },
    { number: true, stands: useContext(AsDrawn) },
  );
  return (
    <FieldRow label="Uses left" htmlFor={id} hint="Each time it goes off spends one. Empty for no limit.">
      <div style={SHORT_FIELD}>
        <TypeAlone id={id} inputMode="numeric" placeholder="No limit" {...field} />
      </div>
    </FieldRow>
  );
}

/** Arming a trap with no uses left asks for its uses first (4.1), so it never arms only to stay spent. */
function UsesPrompt(props: { onArm(uses: number | null): void; onCancel(): void }) {
  const [uses, setUses] = useState(1);
  return (
    <div role="group" aria-label="Give it uses" style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: theme.space(2) }}>
      <Help>It has no uses left. How many more times can it go off?</Help>
      <Line>
        <NumberInput label="Uses" value={uses} min={1} max={99} onChange={setUses} />
      </Line>
      <ActionRow act={<Act onClick={() => props.onArm(null)}>No limit</Act>} leave={<Leave onClick={props.onCancel}>Cancel</Leave>} main={<Main onClick={() => props.onArm(uses)}>Arm</Main>} />
    </div>
  );
}

type HitsKind = "trigger" | "zone" | "cells" | "area";

function hitsKind(hits: TrapRig["hits"]): HitsKind {
  return typeof hits === "string" ? hits : "cells" in hits ? "cells" : "area";
}

/**
 * The color a trap's area wears while the area tool aims it: the trap red
 * the board draws traps in. The draft draws on Konva, which cannot read a
 * CSS variable, so it is the board's plain hex in either scheme
 * (client/canvas/boardColors.test.ts).
 */
export const trapDraftColor = boardTheme.color.danger;

/** What the area tool aims for a trap: the area it hits, or a 15 ft cone at `point`, the trap's middle. */
export function trapAreaDraft(input: { grid: Grid; trapId: string; sceneId: string; area: TrapArea | null; point: { x: number; y: number; z: number }; tokens: AreaTokens; feetPerCell: number }): AreaDraft {
  const id = `trap-area-${input.trapId}`;
  if (!input.area) return { ...newDraft(id, "cone", trapDraftColor), point: input.point };
  return draftFromTemplate(input.grid, { ...input.area, id, rev: 0, sceneId: input.sceneId, color: trapDraftColor, visibility: "dm", ownerId: "" }, id, input.tokens, input.feetPerCell);
}

/**
 * Who it hits (4.1): the creature that set it off, everyone on the trap
 * (squares only), everyone in squares drawn on the map, or everyone in an
 * area aimed with the area tool. A choice of longer names, so rows with a
 * check (docs/design/design-v1-look-pass-2.md 2.7). An arrow key both moves and
 * chooses in a radio group, so choosing writes only what needs no map:
 * drawn squares start as the trap's own, and an area is written once
 * "Place the area" saves one, the choice held here until then. The map's
 * pick and the area tool start from the buttons that follow the choice.
 */
function HitsChoice(props: { trap: Trap; rig: TrapRig; chunks: Readonly<Record<string, BuildChunk>>; grid: Grid; setRig(patch: RigPatch): void; pick(what: "hits", fresh?: boolean): void }) {
  const { trap, rig, chunks, grid } = props;
  const scope = useRoomScope();
  const ui = useRoomUi();
  const view = useRoomView((s) => s.view);
  const kind = hitsKind(rig.hits);
  // A choice that wrote nothing yet: an area before it is placed, or squares for a trap with no place of its own.
  const [held, setHeld] = useState<HitsKind | null>(null);
  useEffect(() => setHeld(null), [kind]);
  const shown = held ?? kind;
  const squares = "cells" in trap.zone;
  const box = zoneBox(grid, trap, chunks);
  const center = box ? boxCenter(box) : { x: 0, y: 0 };
  const choose = (next: HitsKind) => {
    if (next === kind) return setHeld(null);
    if (next === "trigger" || next === "zone") return props.setRig({ hits: next });
    if (next === "cells") {
      const own = "cells" in trap.zone ? trap.zone.cells : isHex(grid) ? hexKeysAround(zoneHexes(grid, { buildChunks: chunks }, trap.sceneId, trap.zone)) : box ? [{ x: Math.floor(box.x0), y: Math.floor(box.y0), w: Math.max(1, Math.min(LIMITS.trapRectSide, Math.ceil(box.x1) - Math.floor(box.x0))), h: Math.max(1, Math.min(LIMITS.trapRectSide, Math.ceil(box.y1) - Math.floor(box.y0))) }] : [];
      if (own.length > 0) return props.setRig({ hits: { cells: own.map((r) => ({ ...r })) } });
    }
    setHeld(next);
  };
  const aim = () => {
    if (!view) return;
    const area = typeof rig.hits === "object" && "area" in rig.hits ? rig.hits.area : null;
    const draft = trapAreaDraft({ grid, trapId: trap.id, sceneId: trap.sceneId, area, point: { x: center.x, y: center.y, z: zoneGroundAt(chunks, trap.sceneId, center) }, tokens: view.tokens, feetPerCell: view.meta.settings.feetPerCell });
    aimTrapArea(scope, ui, trap.id, draft);
  };
  const options: RowOption<HitsKind>[] = [
    { value: "trigger", label: "The creature that set it off" },
    ...(squares ? [{ value: "zone" as const, label: "Everyone on the trap" }] : []),
    { value: "cells", label: `Everyone in these ${cellWord(grid, true)}` },
    { value: "area", label: "Everyone in an area" },
  ];
  return (
    <>
      {/* Its names wrap, so a narrow pane never scrolls sideways for them (docs/design/design-v1-look-pass-2.md D2). */}
      <ChoiceRows<HitsKind> label="Targets" value={shown} options={options} onChange={choose} wrap />
      {shown === "cells" ? (
        <Line>
          <Act onClick={() => props.pick("hits", true)}>Draw them again</Act>
          {/* Named apart from Trigger's Add squares, which grows the trap itself. */}
          <Add aria-label={`Add ${cellWord(grid, true)} it hits`} onClick={() => props.pick("hits")}>
            {`Add ${cellWord(grid, true)}`}
          </Add>
        </Line>
      ) : null}
      {shown === "area" ? (
        <Line>
          <Act onClick={aim}>Place the area</Act>
        </Line>
      ) : null}
    </>
  );
}

/** The keys round some hexes as one rectangle of at most 20 a side, or none: a wire's or a door's hexes to draw hits from. */
function hexKeysAround(hexes: readonly { col: number; row: number }[]): { x: number; y: number; w: number; h: number }[] {
  if (hexes.length === 0) return [];
  const x0 = Math.max(0, Math.min(...hexes.map((h) => h.col)));
  const y0 = Math.max(0, Math.min(...hexes.map((h) => h.row)));
  const w = Math.max(...hexes.map((h) => h.col)) + 1 - x0;
  const h = Math.max(...hexes.map((h) => h.row)) + 1 - y0;
  return [{ x: x0, y: y0, w: Math.max(1, Math.min(LIMITS.trapRectSide, w)), h: Math.max(1, Math.min(LIMITS.trapRectSide, h)) }];
}

/** The ground at a point, for a new area's height. */
function zoneGroundAt(chunks: Readonly<Record<string, BuildChunk>>, sceneId: string, p: { x: number; y: number }): number {
  return zoneGround(chunks, sceneId, [{ x: Math.floor(p.x), y: Math.floor(p.y), w: 1, h: 1 }]);
}

const LASTS_OPTIONS = [
  { value: "", label: "Until removed" },
  { value: "turnStart", label: "Until the start of its next turn" },
  { value: "turnEnd", label: "Until the end of its next turn" },
  { value: "rounds", label: "For a number of rounds" },
] as const;

type DamageOf = NonNullable<TrapRig["damage"]>[number];
const NO_DAMAGE: DamageOf[] = [];

/** The same part when it reads the same, and else when it is of the same type, whose dice another DM changed. Of two alike neither is told from the other, and one that goes takes what was typed in both. */
const SAME_PART: Likeness<DamageOf> = [(p) => `${p.type} ${p.formula}`, (p) => p.type];

/** The same check when it reads the same, and else when it asks for the same skill. */
const SAME_CHECK: Likeness<TrapCheck> = [(c) => JSON.stringify([checkValue(c), c.dc, c.what ?? ""]), (c) => checkValue(c)];

/** The group save's fields (4.4): a save or none, its DC, half or none on a pass, damage, conditions on a fail and how long they last. */
function SaveFields(props: { rig: TrapRig; setRig(patch: RigPatch): void }) {
  const { rig, setRig } = props;
  const conditions = rig.conditions ?? [];
  // A part's typed dice and their error stay with that part as others come and go, here or from another DM.
  const damage = useRows<DamageOf>(rig.damage ?? NO_DAMAGE, SAME_PART, (next) => setRig({ damage: next.length > 0 ? next : null }));
  const setConditions = (next: ConditionKey[]) => setRig(next.length > 0 ? { conditions: next } : { conditions: null, lasts: null });
  return (
    <>
      <PartRow>
        <ChooseLong
          aria-label="Save"
          value={rig.save?.ability ?? ""}
          onChange={(e) => {
            const ability = e.target.value as AbilityKey | "";
            setRig({ save: ability === "" ? null : { ability, dc: rig.save?.dc ?? 13, onPass: rig.save?.onPass ?? "half" } });
          }}
        >
          <option value="">No save</option>
          {ABILITY_KEYS.map((a) => (
            <option key={a} value={a}>
              {ABILITY_NAMES[a]} save
            </option>
          ))}
        </ChooseLong>
      </PartRow>
      {/* The group save's own rows, which these fields fill (features/dice/groupSave/GroupSave.tsx). */}
      {rig.save ? (
        <FieldRow label="DC">
          <TrapNumber label="Save DC" value={rig.save.dc} min={LIMITS.rollDcMin} max={LIMITS.rollDcMax} onChange={(dc) => setRig({ save: { ...rig.save!, dc } })} />
        </FieldRow>
      ) : null}
      {rig.save && damage.rows.length > 0 ? (
        <FieldRow label="On a pass">
          <ChooseOne<"half" | "none">
            label="On a pass"
            value={rig.save.onPass}
            choices={[
              { value: "half", label: "Half" },
              { value: "none", label: "None" },
            ]}
            onChange={(onPass) => setRig({ save: { ...rig.save!, onPass } })}
          />
        </FieldRow>
      ) : null}
      {damage.rows.map(({ id, value: part }) => (
        <DamagePart
          key={id}
          part={part}
          onFormula={(formula) => damage.change(id, (parts, at) => parts.map((p, i) => (i === at ? { ...p, formula } : p)))}
          onType={(type) => damage.change(id, (parts, at) => parts.map((p, i) => (i === at ? { ...p, type } : p)))}
          onRemove={() => damage.remove(id)}
        />
      ))}
      {damage.rows.length < LIMITS.trapDamageParts ? (
        <Line>
          <Act onClick={() => damage.append((parts) => [...parts, { formula: "1d6", type: "bludgeoning" }])}>Add damage</Act>
        </Line>
      ) : null}
      {conditions.length > 0 ? (
        // Removable choices, as the group save's conditions (docs/design/design-v1-look-pass-2.md 2.4).
        <PickAny label="On a fail">
          {conditions.map((c) => (
            <Pill key={c} out onClick={() => setConditions(conditions.filter((o) => o !== c))}>
              {CONDITIONS[c].name}
            </Pill>
          ))}
        </PickAny>
      ) : null}
      <PartRow>
        {conditions.length < LIMITS.trapConditions ? (
          <ChooseLong aria-label="Add a condition on a fail" value="" onChange={(e) => e.target.value && setConditions([...conditions, e.target.value as ConditionKey])}>
            <option value="">{conditions.length === 0 ? "A condition on a fail…" : "Another condition…"}</option>
            {CONDITION_KEYS.filter((c) => !conditions.includes(c)).map((c) => (
              <option key={c} value={c}>
                {CONDITIONS[c].name}
              </option>
            ))}
          </ChooseLong>
        ) : null}
      </PartRow>
      {conditions.length > 0 ? (
        <PartRow>
          <ChooseLong
            aria-label="How long the conditions last"
            value={rig.lasts?.mode ?? ""}
            onChange={(e) => {
              const mode = e.target.value as "" | "turnStart" | "turnEnd" | "rounds";
              setRig({ lasts: mode === "" ? null : mode === "rounds" ? { mode, rounds: rig.lasts?.rounds ?? 1 } : { mode } });
            }}
          >
            {LASTS_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </ChooseLong>
          {rig.lasts?.mode === "rounds" ? (
            <Pair>
              <TrapNumber label="Rounds" value={rig.lasts.rounds ?? 1} min={1} max={1000} onChange={(rounds) => setRig({ lasts: { mode: "rounds", rounds } })} />
              <Words>rounds</Words>
            </Pair>
          ) : null}
        </PartRow>
      ) : null}
    </>
  );
}

/**
 * One part of the damage: its dice, sent when they read as a formula, its
 * type and its remove. Dice that do not read keep the last good ones, and
 * say why in a line under the row once typing rests or on Enter, as every
 * field's error does (docs/design/design-v1-look-pass-2.md 2.9), not only in an
 * outline and a title.
 */
function DamagePart(props: { part: { formula: string; type: DamageType }; onFormula(formula: string): void; onType(type: DamageType): void; onRemove(): void }) {
  const [text, setText, focus, leave, box] = useDraft(props.part.formula);
  const [bad, setBad] = useState(false);
  const errorId = useId();
  const rest = useRest();
  const show = (next: DiceState) => {
    setText(next.text);
    setBad(next.bad);
  };
  // Enter keeps the field focused, so it may say why at once: no press waits below it.
  const save = (entered: boolean) => {
    rest.stop();
    const next = diceLeft(entered ? diceRested({ text, bad }) : { text, bad }, props.part.formula);
    show(next.state);
    if (next.send !== undefined) props.onFormula(next.send);
    // Dice that don't read stand with their error, and are still the person's own.
    if (next.state.bad) focus.onType();
  };
  const asDrawn = useContext(AsDrawn);
  leave.current = () => {
    if (asDrawn()) save(false);
  };
  return (
    <div style={{ display: "grid", gap: theme.space(1) }}>
      <PartRow end={<Remove alone asks="undo" onRemove={props.onRemove}>Remove this damage</Remove>}>
        <div style={SHORT_FIELD}>
          <TypeAlone
            type="text"
            aria-label="Damage dice"
            aria-invalid={bad || undefined}
            aria-describedby={bad ? errorId : undefined}
            error={bad}
            ref={box}
            value={text}
            typedOver={props.part.formula}
            {...{ [SAVED_VALUE_ATTR]: props.part.formula }}
            onFocus={focus.onFocus}
            onChange={(e) => {
              const typed = diceTyped({ text, bad }, e.target.value);
              focus.onType();
              show(typed);
              rest.start(() => setBad(diceRested(typed).bad));
            }}
            onBlur={() => {
              if (focus.onBlur()) save(false);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !isComposing(e.nativeEvent)) {
                focus.onBlur();
                save(true);
              }
              if (focus.onKeyDown(e)) {
                rest.stop();
                setBad(false);
              }
            }}
          />
        </div>
        <ChooseLong aria-label="Damage type" value={props.part.type} onChange={(e) => props.onType(e.target.value as DamageType)}>
          {DAMAGE_TYPES.map((t) => (
            <option key={t} value={t}>
              {damageTypeName(t)}
            </option>
          ))}
        </ChooseLong>
      </PartRow>
      {bad ? (
        <div id={errorId}>
          <ErrorText>Not a dice formula, such as 2d10 or 1d6+2.</ErrorText>
        </div>
      ) : null}
    </div>
  );
}

/**
 * The rest after a field's last keystroke, after which it says what is
 * wrong (fieldNote.ts NOTE_REST_MS). Each keystroke starts it again, and
 * leaving the field stops it, so no note comes on or after a blur. The
 * page's `rvttNoteRestMs`, where a run sets it, stands in for the rest: a
 * test hook, so e2e/traps.e2e.ts can leave a field before the rest on any
 * machine (review FU22B-OP-11). Nothing in the app sets it.
 */
function useRest(): { start(then: () => void): void; stop(): void } {
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const stop = () => {
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = null;
  };
  useEffect(() => stop, []);
  return {
    start(then) {
      stop();
      const hook = (globalThis as { rvttNoteRestMs?: unknown }).rvttNoteRestMs;
      timer.current = setTimeout(
        () => {
          timer.current = null;
          then();
        },
        typeof hook === "number" && hook > 0 ? hook : NOTE_REST_MS,
      );
    },
    stop,
  };
}

/** "Map effects" (4.1): each thing it does when it goes off, in order, with its choice and a way to take it out. */
function ActionList(props: { trap: Trap; rig: TrapRig; setRig(patch: RigPatch): void }) {
  const labels = useLabels();
  const { trap, rig, setRig } = props;
  const view = useRoomView((s) => s.view);
  if (rig.actions.length === 0) return <Help>Nothing else. Add a door to slam, a light to put out, or a hidden creature or stamp to show.</Help>;
  const put = (i: number, next: TrapAction | null) => setRig({ actions: next === null ? rig.actions.filter((_, j) => j !== i) : rig.actions.map((a, j) => (j === i ? next : a)) });
  return (
    <div style={{ display: "grid", gap: theme.space(2) }}>
      {rig.actions.map((a, i) => {
        let what: ReactNode;
        let choice: ReactNode = null;
        if ("door" in a) {
          const gone = view ? findDoor(view.buildChunks, trap.sceneId, a.door) === null : false;
          what = gone ? "A door that is gone" : "A door";
          choice = (
            <ChooseOne<"closed" | "open" | "locked">
              label="Set the door"
              value={a.state}
              choices={[
                { value: "closed", label: "Close" },
                { value: "open", label: "Open" },
                { value: "locked", label: "Lock" },
              ]}
              onChange={(state) => put(i, { door: a.door, state })}
            />
          );
        } else if ("light" in a) {
          const light = view?.lights[a.light];
          what = light ? (light.label ?? "A light") : "A light that is gone";
          choice = (
            <ChooseOne<"off" | "on">
              label="Set the light"
              value={a.on ? "on" : "off"}
              choices={[
                { value: "off", label: "Put out" },
                { value: "on", label: "Light" },
              ]}
              onChange={(v) => put(i, { light: a.light, on: v === "on" })}
            />
          );
        } else if ("tokenId" in a.show) {
          const token = view?.tokens[a.show.tokenId];
          what = token ? `Show ${displayName(token, labels)}` : "Show a creature that is gone";
        } else {
          what = view?.stamps[a.show.stampId] ? "Show a hidden stamp" : "Show a stamp that is gone";
        }
        return (
          // What it acts on heads the row beside its remove, and its choice takes the row's whole width under them, so the two never share a line at one width and part at another.
          <PartRow key={i} end={<Remove alone asks="undo" onRemove={() => put(i, null)}>Remove this effect</Remove>} under={choice}>
            <span style={{ minWidth: 0, minHeight: theme.touch, display: "flex", alignItems: "center" }}>{what}</span>
          </PartRow>
        );
      })}
    </div>
  );
}

/** Every check a trap can ask for, ability alone then each of its skills: "wis" and "wis:perception". */
const CHECK_CHOICES: { value: string; label: string }[] = ABILITY_KEYS.flatMap((ability) => [
  { value: ability, label: ABILITY_NAMES[ability] },
  ...(Object.keys(SKILLS) as SkillKey[]).filter((k) => SKILLS[k].ability === ability).map((skill) => ({ value: `${ability}:${skill}`, label: choiceText({ ability, skill }) })),
]);

function checkValue(c: Pick<TrapCheck, "ability" | "skill">): string {
  return c.skill ? `${c.ability}:${c.skill}` : c.ability;
}

function checkOf(value: string, rest: Pick<TrapCheck, "dc" | "what">): TrapCheck {
  const [ability, skill] = value.split(":") as [AbilityKey, SkillKey | undefined];
  return { ability, ...(skill ? { skill } : {}), dc: rest.dc, ...(rest.what ? { what: rest.what } : {}) };
}

/** One check: which, its DC, and what it finds. */
function CheckRow(props: { check: TrapCheck; what: boolean; onChange(check: TrapCheck): void; onRemove(): void }) {
  const { check } = props;
  return (
    <PartRow end={<Remove alone asks="undo" onRemove={props.onRemove}>Remove this check</Remove>}>
      <ChooseLong aria-label="Check" value={checkValue(check)} onChange={(e) => props.onChange(checkOf(e.target.value, check))}>
        {CHECK_CHOICES.map((c) => (
          <option key={c.value} value={c.value}>
            {c.label}
          </option>
        ))}
      </ChooseLong>
      <Pair>
        <Words>DC</Words>
        <TrapNumber label="Check DC" value={check.dc} min={LIMITS.rollDcMin} max={LIMITS.rollDcMax} onChange={(dc) => props.onChange({ ...check, dc })} />
      </Pair>
      {props.what ? (
        <div style={{ flex: "1 1 140px" }}>
          <TextField label="What it finds" placeholder="the pressure plate" value={check.what ?? ""} max={LIMITS.trapCheckChars} onSave={(what) => props.onChange(checkOf(checkValue(check), { dc: check.dc, ...(what ? { what } : {}) }))} />
        </div>
      ) : null}
    </PartRow>
  );
}

/** Finding and disarming (4.1): up to two checks to find it, the Passive Perception hint, and how it is disarmed. */
function FindFields(props: { rig: TrapRig; setRig(patch: RigPatch): void }) {
  const { rig, setRig } = props;
  const perception = rig.find.some((c) => c.skill === "perception");
  const find = useRows<TrapCheck>(rig.find, SAME_CHECK, (next) => setRig(next.some((c) => c.skill === "perception") ? { find: next } : { find: next, notice: false }));
  const disarm = rig.disarm;
  const setDisarm = (next: { text?: string; check?: TrapCheck } | null) => setRig({ disarm: next && (next.text || next.check) ? next : null });
  return (
    <>
      {find.rows.map(({ id, value: c }) => (
        <CheckRow key={id} check={c} what onChange={(next) => find.change(id, (checks, at) => checks.map((o, i) => (i === at ? next : o)))} onRemove={() => find.remove(id)} />
      ))}
      {rig.find.length < LIMITS.trapFindChecks ? (
        <Line>
          <Act onClick={() => find.append((checks) => [...checks, { ability: "wis", skill: "perception", dc: 15 }])}>Add a check to find it</Act>
        </Line>
      ) : null}
      <TurnOn why={perception ? undefined : "Needs a Wisdom (Perception) check."} on={rig.notice && perception} onChange={(notice) => setRig({ notice })}>
        Hint when a creature's Passive Perception would notice it
      </TurnOn>
      <TextField label="How it is disarmed" placeholder="Wedging an iron spike under the plate" value={disarm?.text ?? ""} max={LIMITS.trapDisarmChars} onSave={(text) => setDisarm({ ...(text ? { text } : {}), ...(disarm?.check ? { check: disarm.check } : {}) })} />
      <TurnOn on={disarm?.check !== undefined} onChange={(on) => setDisarm({ ...(disarm?.text ? { text: disarm.text } : {}), ...(on ? { check: { ability: "dex", skill: "sleight-of-hand", dc: 15 } } : {}) })}>
        With a check
      </TurnOn>
      {disarm?.check ? <CheckRow check={disarm.check} what={false} onChange={(check) => setDisarm({ ...(disarm.text ? { text: disarm.text } : {}), check })} onRemove={() => setDisarm(disarm.text ? { text: disarm.text } : null)} /> : null}
      {rig.find.length > 0 || disarm?.check ? <Help>{[...rig.find.map(checkText), ...(disarm?.check ? [`Disarm: ${checkText(disarm.check)}`] : [])].join(". ")}.</Help> : null}
    </>
  );
}
