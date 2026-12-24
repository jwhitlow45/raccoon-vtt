import { useId, useMemo, useState, type ReactNode } from "react";
import { SIZE_CELLS, type Character, type CreatureSize, type Member, type RoomState } from "#shared/model.ts";
import { playsAlone } from "#shared/permissions.ts";
import type { ActorPatch, CharacterPatch } from "#shared/protocol.ts";
import { Button } from "../../components/Button.tsx";
import { Checkbox } from "../../components/Checkbox.tsx";
import { FieldRow, Select } from "../../components/Field.tsx";
import { Group, Help, Note, Section } from "../../components/Panel.tsx";
import { usePressInPlace } from "../../components/pressInPlace.ts";
import { Switch } from "../../components/Switch.tsx";
import { DotLabel } from "../../components/Row.tsx";
import { theme } from "../../lib/theme.ts";
import { initials } from "../../lib/tokenView.ts";
import { useRoomScope } from "../../state/scope.ts";
import { useRoomActions, useRoomStore, useRoomUi, useRoomView } from "../../state/view.ts";
import { UsesSection } from "../combat/UsesSection.tsx";
import { usePreview } from "../dm/previewContext.ts";
import { useAnyPending } from "../encounter/hooks.ts";
import { ReactionSection, reactionFor } from "../encounter/ReactionSection.tsx";
import { ImageField, type ImageRef } from "../images/ImageField.tsx";
import { useModule } from "../modules/Gate.tsx";
import { PartyHelp, useMarkWarnings } from "../party/PartyHelp.tsx";
import { BlockHeaderHost } from "../dice/BlockHeader.tsx";
import { useBlockRoller } from "../monsters/AbilityGrid.tsx";
import { PcStatBlock } from "../pcstats/PcStatBlock.tsx";
import { characterAccess } from "./access.ts";
import { deleteWarning, sharedNote } from "./characterDelete.ts";
import { characterRename, pageNameNote } from "./characterRename.ts";
import { CharacterCompanions } from "./CompanionsSection.tsx";
import { CreatureHeader } from "./CreatureHeader.tsx";
import { characterKind, kindLine, sizeText } from "./creatureKind.ts";
import { EffectsSection } from "./EffectsSection.tsx";
import { HpSection } from "./HpSection.tsx";
import { characterPageDraws, dmOwners, offersParty } from "./panelDraws.ts";
import { usePanelFolds, type FoldKey } from "./panelFolds.ts";
import { cardCombat, combatSummary, headerActions, playersPlace, reactionSpent, type CardCombatId, type CardPartId } from "./panelOrder.ts";
import { howStarted } from "../placing/start.ts";
import { startPlacing } from "./placement.ts";
import { placeMine } from "./placeMine.ts";
import { onSceneFloors, placementScene } from "./playerCharacters.ts";
import { QuickBand, useBandWaits } from "./QuickBand.tsx";
import { QuickNumbers } from "./QuickNumbers.tsx";
import { RestSection } from "./RestSection.tsx";
import { SETUP_MARK, SetupGroup, useSetupSteps } from "./SetupGroup.tsx";
import { setupOpen } from "./setupSteps.ts";
import { hpUnits, unitText, vitals } from "./statSummary.ts";
import { CardNotesField, SheetUrlField, StatsFields } from "./StatsSection.tsx";
import { ConfirmButton, NumberField, TextField } from "./ui.tsx";
import { isAssetImage } from "#shared/imageRef.ts";
import type { PanelClose } from "../panels.ts";

export { myToken } from "./placeMine.ts";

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
 * character's First steps and the stat block under it, then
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
  const spent = useRoomView((s) => (s.view ? reactionSpent(s.view, self) : false));
  const placeMine = useRoomView((s) => (s.view ? playersPlace(s.view) : false));
  // Hidden class resources leave the rest's words, as their rows leave Uses (docs/design/design-v1-features.md 3).
  const resourcesShown = useModule("classResources");
  const steps = useSetupSteps(character);
  const { folds, slot } = usePanelFolds();
  const preview = usePreview() !== null;
  // A viewer's tap is what this device remembers. "View as a player" reads what is stored and never writes it.
  const fold = (key: FoldKey) => ({ open: folds[key], onToggle: () => slot.tap(key, !folds[key], !preview) });
  const update = (patch: CharacterPatch) => actions.dispatch({ t: "character.update", characterId: character.id, patch });
  const patchActor = (patch: ActorPatch) => update({ actor: patch });
  /** The page's head and Stats each hold the name, and both rename the character with its tokens that go by it. */
  const rename = (name: string) => characterRename(store, actions, character.id, name);
  const nameNote = members ? pageNameNote({ members }, character) : null;

  /**
   * A new portrait also goes on this character's tokens in view that still
   * show the old one, so the map changes with the page. Tokens given their
   * own image (a disguise) keep it.
   */
  const setImage = (image: ImageRef | null) => {
    const old = character.defaultImage;
    update({ defaultImage: image });
    for (const token of Object.values(tokens ?? {})) {
      if (!token || !("ref" in token.actor) || token.actor.ref !== character.id) continue;
      if (token.image && !samePicture(token.image, old)) continue;
      actions.dispatch({ t: "token.update", tokenId: token.id, patch: { image } });
    }
  };

  const { actor } = character;
  // A character's size is one of the six: Custom is a token's alone.
  const cells = character.size === "custom" ? 1 : SIZE_CELLS[character.size];
  // The room search reads the same rule, so it offers only what this page draws.
  const { parts, band, noAc, fromBlock } = characterPageDraws({ access, character, setup: setupOpen(steps), bandWaits });
  // As the token panel's: Hit Points stand once, whole in Combat or parted between the quick band and Combat.
  const hitPoints = {
    actor,
    hpVisibility: undefined,
    target: { characterId: character.id },
    access: { full: access.full, hp: access.full ? ("all" as const) : ("none" as const), deathSaves: access.full, life: access.dm },
    name: character.name,
    search: "character.hp",
  };
  const headerRow = headerActions({ dm: access.dm, on: "page", plays: access.owner, playersPlace: placeMine }).flatMap((id) =>
    id === "place" ? [<PlaceToken key={id} character={character} close={props.close} />] : id === "placeMine" ? [<PlaceMine key={id} character={character} close={props.close} />] : [],
  );

  // A group's one-line summary, shown while it is folded, in the token panel's words.
  const effects = actor.effects?.length ?? 0;
  const hpWords = hpUnits({ actor, hpVisibility: undefined, fullAccess: access.full }).map(unitText).join(" ");
  const noteCount = [actor.notes, access.dm ? actor.dmNotes : undefined].filter((n) => typeof n === "string" && n.trim() !== "").length;

  // Combat in the token panel's order, with no rings (panelOrder.ts cardCombat).
  const combatPart = (id: CardCombatId): ReactNode => {
    switch (id) {
      case "hp":
        return <HpSection key={id} {...hitPoints} rest={band} onLone={onLone} />;
      case "conditions":
        return <EffectsSection key={id} effects={actor.effects ?? []} target={{ characterId: character.id }} self={{ characterId: character.id }} selfLabel={character.name} canEdit={access.full} search="character.conditions" />;
      case "uses":
        return <UsesSection key={id} target={{ characterId: character.id }} name={character.name} character={character} search={{ classes: "character.classes", slots: "character.slots" }} />;
      case "reaction":
        return <ReactionSection key={id} self={{ characterId: character.id }} name={character.name} />;
      case "rest":
        return <RestSection key={id} actor={actor} target={{ characterId: character.id }} resources={resourcesShown ? character.resources : undefined} character={character} search={{ short: "character.rest.short", long: "character.rest.long", hitDice: "character.hit-dice" }} />;
    }
  };

  const part = (id: CardPartId): ReactNode => {
    switch (id) {
      case "header":
        return (
          <CreatureHeader
            key={id}
            picture={characterPicture(character)}
            name={character.name}
            rename={access.canEdit("name") ? { value: character.name, label: "Character name", note: nameNote, onRename: rename } : null}
            line={kindLine(characterKind(character), sizeText(character.size, { w: cells, h: cells }, feetPerCell))}
            focusable
            tags={[]}
            actions={headerRow}
          >
            <QuickNumbers items={vitals({ actor, token: { kind: "pc" }, fullAccess: access.full, place: "panel" })} actor={actor} character={character} token={{ kind: "pc", elevation: 0 }} />
          </CreatureHeader>
        );
      case "band":
        return <QuickBand key={id} {...hitPoints} character={character} />;
      case "setup":
        return <SetupGroup key={id} character={character} steps={steps} fold={fold("page.setup")} />;
      case "statBlock":
        // The one fold the page shares with the token panel: the `own` relation's, as every viewer of the page plays or runs the character.
        return <PcStatBlock key={id} search="character.stat-block" character={character} roll={blockRoll} fold={fold("statBlock")} />;
      case "combat":
        return (
          <Group key={id} label="Combat" icon="combat" search="character.combat" {...fold("page.combat")} summary={combatSummary({ hp: hpWords, effects, reactionUsed: spent })} holds="sections">
            {cardCombat({ reaction }).map(combatPart)}
          </Group>
        );
      case "companions":
        return <CharacterCompanions key={id} search="character.companions" character={character} canAdd onAdd={props.onAddCompanion} onBlocks={props.onBlocks} close={props.close} group={fold("page.companions")} />;
      case "notes":
        return (
          <Group key={id} label="Notes" icon="notes" search="character.notes" {...fold("page.notes")} summary={noteCount === 0 ? "None yet" : `${noteCount} ${noteCount === 1 ? "note" : "notes"}`}>
            <Labeled label="On the card" hint="The DM and this character's players read it.">
              <CardNotesField actor={actor} editable={access.canEditActor("notes")} onPatch={patchActor} label="Card notes" rows={2} />
            </Labeled>
            {access.dm ? (
              <Labeled label="For DMs only" hint="Never sent to players, this character's players included.">
                <TextField label="Note for DMs only" multiline rows={2} value={actor.dmNotes ?? ""} maxLength={4000} placeholder="Only DMs see this" onCommit={(dmNotes) => patchActor({ dmNotes })} />
              </Labeled>
            ) : null}
          </Group>
        );
      case "image":
        return (
          <Group key={id} label="Image" icon="image" search="character.image" {...fold("page.image")}>
            <ImageField
              value={character.defaultImage}
              onChange={setImage}
              shape="circle"
              aspect={1}
              canEdit={access.canEdit("defaultImage")}
              ring={theme.color.ally}
              initials={characterPicture(character).initials}
              previewSize={48}
            />
          </Group>
        );
      case "stats":
        return (
          <Group key={id} label="Stats" icon="stats" search="character.stats" {...fold("page.stats")}>
            {access.canEdit("name") ? (
              <FieldRow label="Name" fill hint={nameNote ?? undefined}>
                <TextField label="Character name" value={character.name} maxLength={80} onCommit={rename} />
              </FieldRow>
            ) : null}
            {access.dm ? (
              <FieldRow label="Size" fill>
                <Select aria-label="Size" value={character.size} onChange={(e) => update({ size: e.target.value as CreatureSize })} style={{ flex: 1, maxWidth: "100%" }}>
                  {SIZE_OPTIONS.map((o) => (
                    <option key={o.value} value={o.value}>
                      {o.label}
                    </option>
                  ))}
                </Select>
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
          </Group>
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
    <Group
      label="Players"
      icon="group"
      search="character.owners"
      {...props.group}
      summary={[names.length > 0 ? names.join(", ") : "No player yet", !played && inParty ? "In the party" : null].filter(Boolean).join(" · ")}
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
          <Checkbox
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
        <Switch
          label="In the party"
          help={<PartyHelp character={character} dms={dms} />}
          checked={inParty}
          search="character.party"
          onChange={(party) => props.update({ party })}
        />
      )}
    </Group>
  );
}

/** The DM's "Place a token", in the header's actions row: the place tool, holding this character. */
function PlaceToken(props: { character: Character; close: PanelClose }) {
  const { character } = props;
  const ui = useRoomUi();
  const scope = useRoomScope();
  return (
    <Button
      size="sm"
      onClick={(e) => {
        startPlacing(scope, ui, { kind: "character", characterId: character.id, name: character.name }, howStarted(e));
        props.close({ placing: true });
      }}
    >
      Place a token
    </Button>
  );
}

/**
 * "Place my token" for a player's own character, in the header's actions
 * row, when the room lets players place them (panelOrder.ts playersPlace).
 * Once the character is on the map, the row says so in its place.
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
  return (
    <Button
      size="sm"
      onClick={() => {
        if (placeMine(scope, actions, ui, { view, you, shownId, character })) props.close();
      }}
    >
      Place my token
    </Button>
  );
}

/**
 * Delete at the foot of a character's page: the DM's for every character,
 * and a player's for one they play alone. The line above it says what goes
 * with it, and is the button's description in both of its states. The
 * delete waits for the server, since only it holds every token of the
 * character on every scene, so the button is busy until the answer, and a
 * refusal is the store's toast. A player's delete is on no undo stack
 * (shared/permissions.ts playsAlone), so their line says it cannot be
 * undone, in the warning tone.
 */
function RemoveCharacter(props: { character: Character; dm: boolean; onDelete(): number | null }) {
  const { character } = props;
  const tokens = useRoomView((s) => s.view?.tokens);
  const encounter = useRoomView((s) => s.view?.encounter ?? null);
  const [sent, setSent] = useState<number | null>(null);
  const waiting = useAnyPending(sent === null ? [] : [sent]);
  const id = useId();
  const warning = deleteWarning({ tokens: tokens ?? {}, encounter }, character, props.dm);
  // A long name breaks anywhere, as the button's label does.
  const wraps = { overflowWrap: "anywhere" } as const;
  return (
    <Section label="Remove">
      {props.dm ? (
        <Help id={id} style={wraps}>
          {warning}
        </Help>
      ) : (
        <Note id={id} style={wraps}>
          {warning}
        </Note>
      )}
      <ConfirmButton icon="delete" confirm="Tap again to delete" busy={waiting} describedBy={id} wrap onConfirm={() => setSent(props.onDelete())}>
        {waiting ? "Deleting…" : `Delete ${character.name}`}
      </ConfirmButton>
    </Section>
  );
}

/** Whether a token still shows the old portrait's picture, whatever its crop: the same upload, or the same icon. */
function samePicture(image: ImageRef, old: ImageRef | undefined): boolean {
  if (!old) return false;
  return isAssetImage(image) ? isAssetImage(old) && image.assetId === old.assetId : !isAssetImage(old) && image.icon === old.icon;
}
