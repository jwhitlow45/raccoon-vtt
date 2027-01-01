import { useId, useMemo, useState, type ReactNode } from "react";
import { SIZE_CELLS, type Character, type CreatureSize, type Member, type RoomState } from "#shared/model.ts";
import { playsAlone } from "#shared/permissions.ts";
import type { ActorPatch, CharacterPatch } from "#shared/protocol.ts";
import { NumberField, Select, TextField } from "../../components/DraftField.tsx";
import { FieldRow } from "../../components/Field.tsx";
import { Act, TickBox, TurnOn } from "../../components/kinds/index.ts";
import { Help, Note, Section } from "../../components/Panel.tsx";
import { usePressInPlace } from "../../components/pressInPlace.ts";
import { DotLabel } from "../../components/Row.tsx";
import { theme } from "../../lib/theme.ts";
import { initials } from "../../lib/tokenView.ts";
import { useRoomScope } from "../../state/scope.ts";
import { useRoomActions, useRoomStore, useRoomUi, useRoomView } from "../../state/view.ts";
import { UsesAsks, UsesSection } from "../combat/UsesSection.tsx";
import { NoteField } from "../edits/NoteField.tsx";
import { useAnyPending } from "../encounter/hooks.ts";
import { ReactionSection, reactionFor } from "../encounter/ReactionSection.tsx";
import { ImageField, type ImageRef } from "../images/ImageField.tsx";
import { useModule } from "../modules/Gate.tsx";
import { PartyHelp, useMarkWarnings } from "../party/PartyHelp.tsx";
import { BlockHeaderHost } from "../dice/BlockHeader.tsx";
import { useBlockRoller } from "../monsters/AbilityGrid.tsx";
import { PcStatBlock } from "../pcstats/PcStatBlock.tsx";
import { characterAccess } from "./access.ts";
import { AwayRow } from "./AwayRow.tsx";
import { deleteWarning, sharedNote } from "./characterDelete.ts";
import { dispatchGesture } from "../../state/actions.ts";
import { characterPictureOps, pagePictureNote } from "./characterPicture.ts";
import { characterRename, pageNameNote } from "./characterRename.ts";
import { CharacterCompanions } from "./CompanionsSection.tsx";
import { CreatureHeader } from "./CreatureHeader.tsx";
import { characterKind, kindLine, sizeText } from "./creatureKind.ts";
import { EffectsSection } from "./EffectsSection.tsx";
import { HpSection, LifeTag } from "./HpSection.tsx";
import { characterPageDraws, dmOwners, offersParty } from "./panelDraws.ts";
import { FightParts, HpPart, PanelFold } from "./PanelFold.tsx";
import { headerActions, playersPlace, type CardPartId } from "./panelOrder.ts";
import { howStarted } from "../placing/start.ts";
import { startPlacing } from "./placement.ts";
import { sizeFootprint } from "./factory.ts";
import { ownSpotRefusal } from "./ownSpot.ts";
import { notPlacedWords, placeMine } from "./placeMine.ts";
import { onSceneFloors, placementScene } from "./playerCharacters.ts";
import { QuickBand, useBandWaits } from "./QuickBand.tsx";
import { QuickNumbers } from "./QuickNumbers.tsx";
import { RestSection } from "./RestSection.tsx";
import { SETUP_MARK, SetupGroup, useSetupSteps } from "./SetupGroup.tsx";
import { setupOpen } from "./setupSteps.ts";
import { vitals } from "./statSummary.ts";
import { CardNotesField, SheetUrlField, StatsFields } from "./StatsSection.tsx";
import { useFold } from "./useFold.ts";
import { characterUsesWords } from "./usesWords.ts";
import type { PanelClose } from "../panels.ts";


export const SIZE_OPTIONS: { value: CreatureSize; label: string }[] = [
  { value: "tiny", label: "Tiny" },
  { value: "small", label: "Small" },
  { value: "medium", label: "Medium" },
  { value: "large", label: "Large" },
  { value: "huge", label: "Huge" },
  { value: "gargantuan", label: "Gargantuan" },
];

/** The disk a character wears on its card, its initials the ones the board draws. */
export function characterPicture(character: Pick<Character, "name" | "defaultImage">) {
  return { image: character.defaultImage, shape: "circle" as const, aspect: 1, ring: theme.color.ally, initials: initials(character.name) };
}

/**
 * A player character's page in the Characters panel (features section 15,
 * docs/design/design-v1-look-pass.md 3.1), for the DM and the character's players.
 * The character lives at room level and every token of it points here, so
 * HP and conditions follow the PC from scene to scene. It opens as the token
 * panel does, with the creature's header, the quick band, a new
 * character's First steps, the stat block and what else a fight changes, then
 * the token panel's groups by use (panelOrder.ts cardGroups), each as this
 * device last left it (panelFolds.ts). Only the stat block's fold is shared
 * with the token panel. It holds nothing of a token on a map: no position,
 * sight, range rings or token settings.
 *
 * The DM edits everything. The owning player edits the fields design 8.1
 * allows: name, image, level, HP and the stat card's numbers, senses,
 * notes, the sheet link and the stat block (docs/design/design-v1-pc-stats.md 7.1).
 */
export function CharacterPage(props: { character: Character; close: PanelClose; onAddCompanion(): void; onBlocks(): void; onDelete(): number | null }) {
  const { character } = props;
  const { waits: bandWaits, onLone } = useBandWaits();
  const actions = useRoomActions();
  const store = useRoomStore();
  const you = useRoomView((s) => s.you);
  const tokens = useRoomView((s) => s.view?.tokens);
  const members = useRoomView((s) => s.view?.members);
  const feetPerCell = useRoomView((s) => s.view?.meta.settings.feetPerCell ?? 5);
  const access = useMemo(
    () => characterAccess({ role: you?.role ?? "player", memberId: you?.memberId, character }),
    [you, character],
  );
  const self = useMemo(() => ({ characterId: character.id }), [character.id]);
  // The page's stat block rolls for the character itself (docs/design/design-v1-stat-block-rolls.md 2).
  const blockRoll = useBlockRoller(self);
  // Each a yes or no, so the page draws again only when one changes, not on every change to the room.
  const reaction = useRoomView((s) => (s.view ? reactionFor(s.view, s.you, self) !== null : false));
  const placeMine = useRoomView((s) => (s.view ? playersPlace(s.view) : false));
  // Hidden class resources leave the rest's words, as their rows leave Uses (docs/design/design-v1-features.md 3).
  const resourcesShown = useModule("classResources");
  const diceShown = useModule("hitDice");
  const steps = useSetupSteps(character);
  const fold = useFold();
  // As the page opened, so the step that adds the block leaves the list open under it.
  const [opened, setOpened] = useState({ id: character.id, withBlock: character.stats !== undefined });
  if (opened.id !== character.id) setOpened({ id: character.id, withBlock: character.stats !== undefined });
  const update = (patch: CharacterPatch) => actions.dispatch({ t: "character.update", characterId: character.id, patch });
  const patchActor = (patch: ActorPatch) => update({ actor: patch });
  const noteTarget = { t: "character.update", characterId: character.id } as const;
  /** Stats holds the name, and renames the character with its tokens that go by it. */
  const rename = (name: string) => characterRename(store, actions, character.id, name);
  const nameNote = members ? pageNameNote({ members }, character) : null;

  const setImage = (image: ImageRef | null) => {
    const { view } = store.getState();
    if (view) dispatchGesture(actions, characterPictureOps(view, character.id, image));
  };
  const pictureNote = members && tokens ? pagePictureNote({ members, tokens, characters: { [character.id]: character } }, character) : null;

  const { actor } = character;
  // A character's size is one of the six: Custom is a token's alone.
  const cells = character.size === "custom" ? 1 : SIZE_CELLS[character.size];
  // The room search reads the same rule, so it offers only what this page draws.
  const { parts, band, noAc, fromBlock } = characterPageDraws({ access, character, setup: setupOpen(steps), bandWaits });
  // As the token panel's: Hit Points stand once, whole in one section or parted between the quick band and the section under it.
  const hitPoints = {
    actor,
    hpVisibility: undefined,
    target: { characterId: character.id },
    access: { full: access.full, hp: access.full ? ("all" as const) : ("none" as const), deathSaves: access.full, life: access.dm },
    name: character.name,
    search: "character.hp",
  };
  const headerRow = headerActions({ dm: access.dm, plays: access.owner, playersPlace: placeMine }).flatMap((id) =>
    id === "place" ? [<PlaceToken key={id} character={character} close={props.close} />] : id === "placeMine" ? [<PlaceMine key={id} character={character} close={props.close} />] : [],
  );

  // A group's one line, shown while it is folded, in the token panel's words.
  const noteCount = [actor.notes, access.dm ? actor.dmNotes : undefined].filter((n) => typeof n === "string" && n.trim() !== "").length;

  const part = (id: CardPartId): ReactNode => {
    switch (id) {
      case "header":
        return (
          <CreatureHeader
            key={id}
            picture={characterPicture(character)}
            name={character.name}
            state={band && actor.hp ? <LifeTag hp={actor.hp} life={actor.life ?? "alive"} /> : null}
            line={kindLine(characterKind(character), sizeText(character.size, { w: cells, h: cells }, feetPerCell))}
            focusable
            // The panel's title says it, on a wide window and in a phone's sheet.
            nameAbove
            tags={[]}
            actions={headerRow}
          >
            <QuickNumbers items={vitals({ actor, token: { kind: "pc" }, fullAccess: access.full, place: "panel" })} actor={actor} character={character} token={{ kind: "pc", elevation: 0 }} />
          </CreatureHeader>
        );
      case "band":
        return <QuickBand key={id} {...hitPoints} character={character} />;
      case "setup":
        return <SetupGroup key={id} character={character} steps={steps} fold={fold(opened.withBlock ? "page.setupRest" : "page.setup")} />;
      case "statBlock":
        // The one fold the page shares with the token panel.
        return <PcStatBlock key={id} search="character.stat-block" shape={{ search: "character.shape" }} character={character} roll={blockRoll} fold={fold("statBlock")} />;
      case "hp":
        return (
          <HpPart key={id}>
            <HpSection {...hitPoints} rest={band} onLone={onLone} />
          </HpPart>
        );
      case "fight":
        return (
          <FightParts key={id} line={parts.includes("statBlock")}>
            <EffectsSection effects={actor.effects ?? []} target={{ characterId: character.id }} self={{ characterId: character.id }} selfLabel={character.name} canEdit={access.full} search="character.conditions" />
            {reaction ? <ReactionSection self={{ characterId: character.id }} name={character.name} /> : null}
          </FightParts>
        );
      case "uses":
        return (
          <PanelFold key={id} above={<UsesAsks character={character} />} usesOf={character.id} title="Uses and rest" icon="uses" search="character.uses" fold={fold("page.uses")} value={characterUsesWords(character, { hitDice: diceShown, classResources: resourcesShown })}>
            <UsesSection target={{ characterId: character.id }} name={character.name} character={character} search={{ classes: "character.classes", slots: "character.slots" }} />
            <RestSection actor={actor} target={{ characterId: character.id }} resources={resourcesShown ? character.resources : undefined} character={character} search={{ short: "character.rest.short", long: "character.rest.long", hitDice: "character.hit-dice" }} />
          </PanelFold>
        );
      case "companions":
        return <CharacterCompanions key={id} search="character.companions" character={character} canAdd onAdd={props.onAddCompanion} onBlocks={props.onBlocks} close={props.close} fold={(has) => fold(has ? "page.companions" : "page.companionsNone")} />;
      case "notes":
        return (
          <PanelFold key={id} title="Notes" icon="notes" search="character.notes" fold={fold("page.notes")} value={noteCount === 0 ? "None yet" : `${noteCount} ${noteCount === 1 ? "note" : "notes"}`}>
            <Labeled label="On the card" hint="The DM and this character's players read it.">
              <CardNotesField of={{ name: `Card notes of ${character.name}`, target: noteTarget, part: "actor.notes" }} actor={actor} editable={access.canEditActor("notes")} />
            </Labeled>
            {access.dm ? (
              <Labeled label="For DMs only" hint="Never sent to players, this character's players included.">
                <NoteField of={{ name: `DM notes on ${character.name}`, target: noteTarget, part: "actor.dmNotes" }} label="Note for DMs only" rows={2} value={actor.dmNotes ?? ""} maxLength={4000} placeholder="Only DMs see this" />
              </Labeled>
            ) : null}
          </PanelFold>
        );
      case "image":
        return (
          <PanelFold key={id} title="Image" icon="image" search="character.image" fold={fold("page.image")}>
            <ImageField
              about={character.id}
              value={character.defaultImage}
              onChange={setImage}
              shape="circle"
              aspect={1}
              canEdit={access.canEdit("defaultImage")}
              ring={theme.color.ally}
              initials={characterPicture(character).initials}
              previewSize={48}
            />
            {pictureNote !== null ? <Help>{pictureNote}</Help> : null}
          </PanelFold>
        );
      case "stats":
        return (
          <PanelFold key={id} title="Stats" icon="stats" search="character.stats" fold={fold("page.stats")}>
            {access.canEdit("name") ? (
              <FieldRow label="Name" fill hint={nameNote ?? undefined}>
                <TextField label="Character name" value={character.name} maxLength={80} onCommit={rename} />
              </FieldRow>
            ) : null}
            {access.dm ? (
              <FieldRow label="Size" fill>
                <Select<CreatureSize> label="Size" value={character.size} options={SIZE_OPTIONS} onChange={(size) => update({ size })} />
              </FieldRow>
            ) : null}
            {access.canEdit("level") ? (
              <FieldRow label="Level" hint={access.dm ? "The encounter builder's XP budget counts it. Sets the Proficiency Bonus too." : "Sets the Proficiency Bonus too."}>
                <NumberField label="Character level" value={character.level} min={1} max={20} nullable placeholder="Not set" onCommit={(level) => update({ level })} />
              </FieldRow>
            ) : null}
            <StatsFields
              actor={actor}
              canEdit={access.canEditActor}
              onPatch={patchActor}
              dm={access.dm}
              noAc={noAc}
              fromBlock={fromBlock}
              search={{ ac: "character.ac", walk: "character.walk", pp: "character.pp", senses: "character.senses" }}
            />
            {access.canEditActor("sheetUrl") ? (
              <FieldRow label="Sheet link" fill>
                <SheetUrlField value={actor.sheetUrl ?? ""} onPatch={patchActor} />
              </FieldRow>
            ) : null}
          </PanelFold>
        );
      case "owners":
        return <CharacterOwners key={id} character={character} members={members} update={update} group={fold("page.owners")} />;
      case "remove":
        return you && (access.dm || playsAlone(you.memberId, character)) ? (
          <RemoveCharacter key={id} character={character} dm={access.dm} onDelete={props.onDelete} />
        ) : you && members ? (
          <Section key={id} label="Remove">
            {/* The name may be one unbroken word as long as the protocol allows, so it breaks anywhere, as the delete line does. */}
            <Help style={{ overflowWrap: "anywhere" }}>{sharedNote(you.memberId, character, members)}</Help>
          </Section>
        ) : null;
    }
  };

  // The stat block's roll header heads the page. Keyed by the character, since the panel keeps this page mounted as it switches to another's, which must not show this one's roll (D-261101-095) or take over anything half done here: a Delete pressed once, an open picker, a typed field.
  return (
    <BlockHeaderHost key={character.id}>
      {/* A column and no grid: a sticky grid item could not move outside its own row, and the quick band sticks over the whole page. */}
      <div {...{ [SETUP_MARK.page]: character.id }} style={{ display: "flex", flexDirection: "column", fontSize: theme.font.body14 }}>
        {parts.map(part)}
      </div>
    </BlockHeaderHost>
  );
}

/** A note's audience above it, since a text box needs the panel's full width, as the token panel's Notes reads (TokenNotes.tsx). */
function Labeled(props: { label: string; hint: string; children: ReactNode }) {
  return (
    <div style={{ display: "grid", gap: theme.space(1) }}>
      <div style={{ display: "grid", gap: theme.space(0.5) }}>
        <div style={{ fontSize: theme.font.body14 }}>{props.label}</div>
        <Help>{props.hint}</Help>
      </div>
      {props.children}
    </div>
  );
}

/**
 * Who plays the character, the DM's to choose, and while no player does,
 * whether it is in the party already (docs/design/design-v1-prepared-party.md 3).
 * A played character is in the party either way, so the switch goes then
 * and the mark stays. Folded, the names or the mark show beside the label.
 * A DM who owns the character is listed too, since that keeps it the
 * party's, and only here can they be taken off. No other DM is offered.
 */
function CharacterOwners(props: { character: Character; members: RoomState["members"] | undefined; update(patch: CharacterPatch): void; group: { open: boolean; onToggle(): void } }) {
  const { character } = props;
  const owners = character.ownerIds ?? [];
  // A DM taken off stays listed until the page goes, so a slip can be ticked again and focus keeps its box.
  const [takenOff, setTakenOff] = useState<readonly string[]>([]);
  const members = Object.values(props.members ?? {}).filter((m): m is Member => !!m);
  const players = members.filter((m) => m.kind === "player");
  const dms = dmOwners(props.members, character);
  const listed = [...players, ...members.filter((m) => m.kind === "dm" && (dms.includes(m) || takenOff.includes(m.id)))];
  const names = [...players.filter((m) => owners.includes(m.id)).map((m) => m.name), ...dms.map((m) => `${m.name} (DM)`)];
  const played = !offersParty(props.members, character);
  const inParty = character.party === true;
  // The first player's box puts the character in the party as the switch does, so what that shows players stands by the boxes too.
  const markWarnings = useMarkWarnings(character);
  const warnings = players.length > 0 ? markWarnings : [];
  const warningsId = useId();
  const setOwner = (m: Member, on: boolean) => {
    if (!on && m.kind === "dm") setTakenOff([...takenOff, m.id]);
    props.update({ ownerIds: on ? [...owners, m.id] : owners.filter((id) => id !== m.id) });
  };
  // The first owner brings the character into the party's strip over the panel and the last one's going takes it out, so the names move under the pointer.
  const guard = usePressInPlace();
  return (
    <PanelFold
      title="Players"
      icon="group"
      search="character.owners"
      fold={props.group}
      value={[names.length > 0 ? names.join(", ") : "No player yet", !played && inParty ? "In the party" : null].filter(Boolean).join(" · ")}
    >
      {players.length === 0 ? <Help>No players have joined yet.</Help> : null}
      {warnings.length > 0 ? (
        <div id={warningsId} style={{ overflowWrap: "anywhere" }}>
          {warnings.map((line) => (
            // The space keeps the sentences apart where a screen reader runs the lines together.
            <Note key={line}>{`${line} `}</Note>
          ))}
        </div>
      ) : null}
      <div {...guard} role="group" aria-label="Played by" aria-describedby={warnings.length > 0 ? warningsId : undefined}>
        {listed.map((m) => (
          <TickBox
            key={m.id}
            checked={owners.includes(m.id)}
            onChange={(on) => setOwner(m, on)}
            label={
              <DotLabel color={m.color}>
                {m.name}
                {m.kind === "dm" ? <span style={{ color: theme.color.textMuted }}>(DM)</span> : null}
              </DotLabel>
            }
          />
        ))}
      </div>
      {played ? null : (
        <TurnOn
          help={<PartyHelp character={character} dms={dms} />}
          on={inParty}
          search="character.party"
          onChange={(party) => props.update({ party })}
        >
          In the party
        </TurnOn>
      )}
    </PanelFold>
  );
}

/** The DM's "Place a token", in the header's actions row: the place tool, holding this character. */
function PlaceToken(props: { character: Character; close: PanelClose }) {
  const { character } = props;
  const ui = useRoomUi();
  const scope = useRoomScope();
  return (
    <Act
      onClick={(e) => {
        startPlacing(scope, ui, { kind: "character", characterId: character.id, name: character.name }, howStarted(e));
        props.close({ placing: true });
      }}
    >
      Place a token
    </Act>
  );
}

/**
 * "Place my token" for a player's own character, in the header's actions
 * row, when the room lets players place them (panelOrder.ts playersPlace).
 * Once the character is on the map, the row says so in its place, and where
 * no press could place a creature of its size, why.
 */
function PlaceMine(props: { character: Character; close(): void }) {
  const { character } = props;
  const view = useRoomView((s) => s.view);
  const you = useRoomView((s) => s.you);
  const actions = useRoomActions();
  const ui = useRoomUi();
  const scope = useRoomScope();
  const shownId = useRoomView((s) => s.sceneId);
  // On the floor they show, when that is one of the players' scene (design-v1-floors.md 8.3).
  const scene = view ? placementScene(view, shownId, you?.role === "dm") : undefined;
  if (!view || !you || !scene || view.meta.settings.playersCreateCharacters !== true) return null;
  if (onSceneFloors(view, character.id, scene.id)) return <Help style={{ overflowWrap: "anywhere" }}>{character.name} is on the map.</Help>;
  const refusal = ownSpotRefusal(view, scene, sizeFootprint(character.size));
  if (refusal) return <Help style={{ overflowWrap: "anywhere" }}>{notPlacedWords(refusal, character.name)}</Help>;
  return (
    <Act
      onClick={() => {
        if (placeMine(scope, actions, ui, { view, you, shownId, character })) props.close();
      }}
    >
      Place my token
    </Act>
  );
}

/**
 * Delete at the foot of a character's page: the DM's for every character,
 * and a player's for one they play alone. What goes with it stands beside
 * the button before anyone asks. The delete waits for the server, since
 * only it holds every token of the character on every scene, so the button
 * is busy until the answer, and a refusal is the store's toast. A player's
 * delete is on no undo stack (shared/permissions.ts playsAlone), so their
 * line says it cannot be undone.
 */
function RemoveCharacter(props: { character: Character; dm: boolean; onDelete(): number | null }) {
  const { character } = props;
  const tokens = useRoomView((s) => s.view?.tokens);
  const encounter = useRoomView((s) => s.view?.encounter ?? null);
  const [sent, setSent] = useState<number | null>(null);
  const waiting = useAnyPending(sent === null ? [] : [sent]);
  return (
    <Section>
      <AwayRow key={character.id} about={character.id} lost={deleteWarning({ tokens: tokens ?? {}, encounter }, character, props.dm)} question={`Delete ${character.name}?`} busy={waiting} busyWords="Deleting" onRemove={() => setSent(props.onDelete())}>
        Delete
      </AwayRow>
    </Section>
  );
}
