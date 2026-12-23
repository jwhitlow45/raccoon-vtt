import { useEffect, useRef, useState, type Ref } from "react";
import type { RollNumbers } from "#shared/dice/bonus.ts";
import { ABILITY_KEYS, type AbilityKey, type Character } from "#shared/model.ts";
import { pcShape } from "#shared/rules/pcStats.ts";
import { signed } from "#shared/statBlock.ts";
import { Loading } from "../../components/Loading.tsx";
import { GROUP_BOX, GROUP_FOLD, Group, Help } from "../../components/Panel.tsx";
import { handFocusNow, handFocusOn, pressedControl } from "../../lib/handFocus.ts";
import { theme } from "../../lib/theme.ts";
import { useRoomActions, useRoomView } from "../../state/view.ts";
import { editsPcStats } from "../tokens/access.ts";
import { SrdLoadFailed } from "../monsters/SrdLoadFailed.tsx";
import { StatBlockView } from "../monsters/StatBlockView.tsx";
import { pcBlockSummary, takeShapeWords } from "../tokens/creatureKind.ts";
import { setupAction } from "../tokens/setupSteps.ts";
import { useSrdList } from "../tokens/StatSummary.tsx";
import { saveUnitsOf } from "../tokens/statSummary.ts";
import { Note, SmallButton } from "../tokens/ui.tsx";
import { useOpenPcStats, useOpenResync } from "./open.ts";
import { lastSyncedLine, resyncNumber } from "./resync.ts";
import type { BlockRoller } from "../dice/blockRolls.ts";
import { ddbCharacterId } from "#core/rules/dnd5e/ddbLink.ts";
import { PcStatsView } from "./PcStatsView.tsx";
import { END_SHAPE, shapeNote } from "./shape.ts";
import { useCharacterRollNumbers } from "./useRollNumbers.ts";
import { ShapePicker } from "./ShapePicker.tsx";
import { HiddenHere, Module } from "../modules/Gate.tsx";

/**
 * A player character's "Stat block" section (docs/design/design-v1-pc-stats.md
 * 7.1 and 7.3), for the DM and the character's players, in its token's
 * panel under the image and on its card. It is always the fold "Stat block",
 * on the panel's one remembered state. Without a block or a shape the fold
 * reads "None yet" and opens on a line of help with "Add a stat block" and
 * "Take a shape". With a block or a shape, "Take a shape" sits on the fold's
 * row, and the opened group says what it is for. A shape shows what it
 * does, the numbers the character rolls with in it, the creature's block
 * and "End the shape". Without one, the block's view and Edit. Edit has "Re-sync from D&D Beyond" beside it, in a shape
 * too, for a character synced from D&D Beyond or linked to it, and when it
 * last synced under them (docs/design/design-v1-resync.md 1.1). A Druid's known
 * forms live in the Take a shape picker, which the button opens in no shape
 * or in Wild Shape (docs/design/design-v1-known-forms.md 5.3, D-261024-29).
 * D&D Beyond hidden on this device takes Re-sync and the last sync's line,
 * and its way back stands where Re-sync stood (docs/design/design-v1-features.md 6,
 * the statBlock home).
 */
export function PcStatBlock(props: {
  character: Character;
  /** The room search's anchor id, on the "Stat block" heading. */
  search?: string;
  fold: { open: boolean; onToggle(): void; foldRef?: Ref<HTMLButtonElement> };
  /** Whom its boxes roll for, from the mount it stands in: its token's panel or the character's page (docs/design/design-v1-stat-block-rolls.md 2). The mount computes it once. */
  roll: BlockRoller | null;
}) {
  const { character, fold } = props;
  const { roll } = props;
  const openStats = useOpenPcStats();
  const openSync = useOpenResync();
  const you = useRoomView((s) => s.you);
  // A token's owner who does not own its character gets no section at all (statBlockShown), and never the buttons that change it.
  const edits = editsPcStats(you, character);
  const [picking, setPicking] = useState(false);
  const shaped = pcShape(character) !== "none";
  // In another shape, such as Polymorph, the button is hidden: End the shape first. In Wild Shape it stays, as the way to change form or forms.
  // The count lives on the button, not in the folded summary, which would crowd the row (D-261024-26, D-261024-27).
  const words = takeShapeWords(character.knownForms?.length ?? 0);
  const shapeOpener = useFoldAfterDialog(picking);
  const take = !edits || pcShape(character) === "other" ? null : (
    <SmallButton
      wrap
      ariaLabel={words.name}
      onClick={() => {
        shapeOpener();
        setPicking(true);
      }}
    >
      {words.text}
    </SmallButton>
  );
  const add = () =>
    edits ? (
      <SmallButton wrap action={setupAction("statBlock", character.id)} onClick={() => openStats(character.id)}>
        Add a stat block
      </SmallButton>
    ) : null;
  const picker = picking ? <ShapePicker character={character} onClose={() => setPicking(false)} /> : null;
  // Folded, the row says what the block holds, so it reads without opening (docs/design/design-v1-look-pass.md 3.3).
  const summary = pcBlockSummary(character);
  if (!character.stats && !shaped) {
    return (
      <>
        <Group label="Stat block" icon="statBlock" search={props.search} open={fold.open} onToggle={fold.onToggle} foldRef={fold.foldRef} summary={summary}>
          {edits ? (
            <>
              <Help>Add this character's stat block, or take a shape such as Wild Shape.</Help>
              <div key={BUTTONS} style={{ display: "flex", flexWrap: "wrap", gap: theme.space(2) }}>
                {add()}
                {take}
              </div>
            </>
          ) : null}
        </Group>
        {picker}
      </>
    );
  }
  return (
    <>
      <Group label="Stat block" icon="statBlock" search={props.search} open={fold.open} onToggle={fold.onToggle} foldRef={fold.foldRef} summary={summary} action={take}>
        {take ? <Help>{TAKE_SHAPE_HELP}</Help> : null}
        {shaped ? <ShapeBody character={character} edits={edits} roll={roll} /> : <PcStatsView character={character} roll={roll} />}
        {edits ? (
          <div key={BUTTONS} style={{ display: "flex", flexWrap: "wrap", gap: theme.space(2) }}>
            {character.stats ? <SmallButton onClick={() => openStats(character.id)}>Edit</SmallButton> : add()}
            {/* Re-sync needs a block and a D&D Beyond number to fetch, the sheet link's or the last sync's (docs/design/design-v1-resync.md 1.1). */}
            {character.stats && resyncNumber(character, ddbCharacterId) ? (
              <Module id="ddb">
                <SmallButton wrap onClick={() => openSync(character.id)}>
                  Re-sync from D&amp;D Beyond
                </SmallButton>
              </Module>
            ) : null}
            <HiddenHere home="statBlock" holder={character} />
          </div>
        ) : null}
        {edits && character.stats && character.ddbSync ? (
          <Module id="ddb">
            <Help>{lastSyncedLine(character.ddbSync.at)}</Help>
          </Module>
        ) : null}
      </Group>
      {picker}
    </>
  );
}

/** The key of the buttons' row with a block and without one, so Add a stat block stays the same button as its Save turns it into Edit, and the editor finds it to give focus back to. */
const BUTTONS = "buttons";

const TAKE_SHAPE_HELP = "A shape gives the character a creature's AC, Speed and attacks, for Wild Shape or Polymorph. HP stay the character's own.";

/**
 * Focus for a dialog the section opens whose work can take its opener
 * away. A shape taken can take Take a shape with it: Polymorph hides the
 * button, and with no block it moves from the help to the fold's row, a
 * new button. The dialog then finds no opener to hand focus back to, and
 * focus moves to the group's fold, which reads the section as it now
 * stands, as End the shape's does. Call the returned function as the
 * opener is pressed. As lib/handFocus.ts's hand-offs, it moves nothing
 * after a press that focused nothing, a tap on a phone.
 */
function useFoldAfterDialog(open: boolean): () => void {
  const opener = useRef<{ control: HTMLElement; group: HTMLElement | null } | null>(null);
  useEffect(() => {
    if (open) return;
    const was = opener.current;
    opener.current = null;
    if (was) handFocusNow(was.group, was.control, [GROUP_FOLD]);
  }, [open]);
  return () => {
    const control = pressedControl();
    opener.current = control instanceof HTMLElement ? { control, group: control.closest<HTMLElement>(GROUP_BOX) } : null;
  };
}

/** A shape's part of the section: what it does, the numbers rolled with, the creature's block and "End the shape". */
function ShapeBody(props: { character: Character; edits: boolean; roll: BlockRoller | null }) {
  const { character } = props;
  const actions = useRoomActions();
  const srdId = character.actor.srdId!;
  const { list, failed } = useSrdList(true);
  const monster = list?.find((m) => m.srdId === srdId);
  // The numbers its rolls get, read from the SRD table as the server reads them.
  const { numbers } = useCharacterRollNumbers(character.id);
  const endBox = useRef<HTMLDivElement>(null);
  // End the shape goes with the shape, so focus moves to the group's fold, which reads the section as it now stands, as Make a companion's does.
  const endShape = () => {
    actions.dispatch({ t: "character.update", characterId: character.id, patch: { actor: END_SHAPE } });
    handFocusOn(endBox.current?.closest<HTMLElement>(GROUP_BOX), [GROUP_FOLD]);
  };
  const end = props.edits ? (
    <div ref={endBox} style={{ display: "flex", flexWrap: "wrap", gap: theme.space(2) }}>
      <SmallButton onClick={endShape}>End the shape</SmallButton>
    </div>
  ) : null;
  if (failed) {
    return (
      <>
        <SrdLoadFailed what="The creature's stat block" inline />
        {end}
      </>
    );
  }
  if (!list) return <Loading text="Loading the creature's stat block…" />;
  return (
    <>
      <Note tone="info">{shapeNote(character, monster?.name ?? srdId, props.edits)}</Note>
      {numbers ? (
        <p data-shape-numbers="" style={{ margin: 0, fontSize: theme.font.body14 }}>
          <span style={{ color: theme.color.textMuted }}>Rolls now: saves </span>
          {saveUnitsOf(savesOf(numbers)).join(", ")}
          <span style={{ color: theme.color.textMuted }}>, Perception </span>
          {signed(numbers.skills.perception ?? numbers.abilities.wis.mod)}
        </p>
      ) : null}
      {end}
      {monster ? <StatBlockView view={monster} source="srd" credit roll={props.roll} /> : <Note>This character takes the shape of an SRD creature this app does not have.</Note>}
    </>
  );
}

function savesOf(numbers: RollNumbers): Record<AbilityKey, number> {
  const saves = {} as Record<AbilityKey, number>;
  for (const a of ABILITY_KEYS) saves[a] = numbers.abilities[a].save;
  return saves;
}
