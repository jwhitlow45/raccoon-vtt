import { pointerWords } from "../lib/pointerWords.ts";
import type { OwnIcon } from "../components/kinds/signs.ts";
import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import type { Actor, Character, CreatureSize, HpVisibility, Token, TokenKind } from "#shared/model.ts";
import { coveredToken } from "#shared/players.ts";
import type { ActorPatch, ClientOp, TokenPatch } from "#shared/protocol.ts";
import type { NextSize } from "#shared/rules/resize.ts";
import { isCompanion } from "../canvas/barButtons.ts";
import { DismissRow } from "../canvas/TokenActionBar.tsx";
import { NumberField, Select, TextField } from "../components/DraftField.tsx";
import { AttachButton } from "../features/attach/AttachButton.tsx";
import { DetachButton, DetachNote, GroupLine, useAttachSlots, useDetach, type AttachFocus } from "../features/attach/BarParts.tsx";
import { attachControls } from "../features/attach/detach.ts";
import { SteerControl, usePanelLinkTags } from "../features/attach/SteerControl.tsx";
import { useUsesPresence, useUsesWords } from "../features/combat/CombatUses.tsx";
import { useModule } from "../features/modules/Gate.tsx";
import { UsesAsks, UsesSection } from "../features/combat/UsesSection.tsx";
import { ReactionSection, reactionFor } from "../features/encounter/ReactionSection.tsx";
import { Empty } from "../components/Empty.tsx";
import { FieldRow } from "../components/Field.tsx";
import { Act, Line, Step, TickBox, TurnOn } from "../components/kinds/index.ts";
import { Help, Section } from "../components/Panel.tsx";
import { QuickStartLink } from "../features/guide/GuideLink.tsx";
import { tokenSizeLabel } from "../features/grid/words.ts";
import { DotLabel } from "../components/Row.tsx";
import { ViewAsEye } from "../features/dm/viewAs.tsx";
import { PanelHere, usePanelHere, usePanelShown, type PanelProps } from "../features/panels.ts";
import { ImageField } from "../features/images/ImageField.tsx";
import { RangeRingsSection } from "../features/measure/RangeRingsSection.tsx";
import { GroundNotice } from "../features/movement/GroundNotice.tsx";
import { ownsCharacter, tokenAccess, tokenOwnerIds, type TokenAccess } from "../features/tokens/access.ts";
import { useAltImages } from "../features/tokens/AltImages.tsx";
import { AwayRow } from "../features/tokens/AwayRow.tsx";
import { CompanionOwners, CompanionSection, MakeCompanion, followsPartyHp } from "../features/tokens/CompanionsSection.tsx";
import { characterPageSlot, leaveCharacterPage, openCharacterPage } from "../features/tokens/characterPage.ts";
import { CREATURE_HEADING, CreatureHeader, Unbroken, type HeaderRename, type HeaderTag } from "../features/tokens/CreatureHeader.tsx";
import { tokenNameNote, tokenRename } from "../features/tokens/characterRename.ts";
import { kindLine, sizeText, tokenKind } from "../features/tokens/creatureKind.ts";
import { EffectsSection } from "../features/tokens/EffectsSection.tsx";
import { shownRowOps } from "../features/tokens/groupEdit.ts";
import { HpSection, LifeTag } from "../features/tokens/HpSection.tsx";
import { FightParts, HpPart, PanelFold } from "../features/tokens/PanelFold.tsx";
import { relationKey, type FoldKey } from "../features/tokens/panelFolds.ts";
import { offersMakeCompanion, panelRelation, type PanelGroupId, type PanelSectionId } from "../features/tokens/panelOrder.ts";
import { panelHolds, tokenPanelDraws } from "../features/tokens/panelDraws.ts";
import { backTo, baseSize, customWords, SIZE_WORDS } from "../features/tokens/resize.ts";
import { RestSection } from "../features/tokens/RestSection.tsx";
import { StatBlockSection } from "../features/tokens/StatBlockSection.tsx";
import { BlockHeaderHost } from "../features/dice/BlockHeader.tsx";
import { CardNotesField, SheetUrlField, StatsFields } from "../features/tokens/StatsSection.tsx";
import { useSrdList } from "../features/tokens/StatSummary.tsx";
import { useDuplicate, type DuplicateFocus } from "../features/tokens/useDuplicate.ts";
import { useResize } from "../features/tokens/useResize.ts";
import { useFold } from "../features/tokens/useFold.ts";
import { characterUsesWords, usesWords } from "../features/tokens/usesWords.ts";
import { vitals } from "../features/tokens/statSummary.ts";
import { QuickBand, useBandWaits } from "../features/tokens/QuickBand.tsx";
import { QuickNumbers } from "../features/tokens/QuickNumbers.tsx";
import { TokenNotes } from "../features/tokens/TokenNotes.tsx";
import { TokenSight } from "../features/vision/TokenSight.tsx";
import { displayName, footprint } from "../lib/scene.ts";
import { theme } from "../lib/theme.ts";
import { DISPOSITION_RING, elevationBadge, initials, initialsOf } from "../lib/tokenView.ts";
import { labelSpoken, namesFull, numberHelp } from "../lib/labels.ts";
import { useLabel, useLabels } from "../state/labels.ts";
import { dispatchGesture } from "../state/actions.ts";
import { useRoomScope } from "../state/scope.ts";
import { fightAhead } from "../state/store.ts";
import { handFocusOn, handFocusWhenFound } from "../lib/handFocus.ts";
import { asksFirst, DraftRegistry, type Asker } from "../lib/drafts.ts";
import { DraftScope, useDrafts } from "../lib/sheetSwipe.ts";
import { nearestHome } from "../lib/opener.ts";
import { useRoomActions, useRoomStore, useRoomUi, useRoomView } from "../state/view.ts";

const SIZE_OPTIONS: { value: CreatureSize; label: string }[] = [
  { value: "tiny", label: "Tiny" },
  { value: "small", label: "Small" },
  { value: "medium", label: "Medium" },
  { value: "large", label: "Large" },
  { value: "huge", label: "Huge" },
  { value: "gargantuan", label: "Gargantuan" },
  { value: "custom", label: "Custom" },
];

const KIND_OPTIONS: { value: TokenKind; label: string }[] = [
  { value: "pc", label: "Player character" },
  { value: "npc", label: "NPC" },
  { value: "monster", label: "Monster" },
  { value: "object", label: "Object or marker" },
];

const HP_VISIBILITY_OPTIONS: { value: HpVisibility; label: string }[] = [
  { value: "hidden", label: "Nothing" },
  { value: "label", label: "Healthy, Bloodied, Dying, Dead" },
  { value: "bar", label: "A bar" },
  { value: "exact", label: "Exact numbers" },
];

/**
 * The selected token's panel (features sections 5, 7, 8 and 15), grouped
 * by use (docs/design/design-v1-token-panel-groups.md, panelOrder.ts): the name
 * with its picture and quick numbers, the quick band, the stat block, what
 * else a fight changes, then the Uses and rest, Notes, Position and Image groups,
 * and the setup groups folded at the foot, each as this device last left it (panelFolds.ts). The DM and the token's owners, directly or through its
 * character, get its full stat card and the controls their role allows.
 * Everyone else sees the public view: the name the projection gave them,
 * the HP the DM allows, conditions with their rules text, and the
 * elevation.
 */
export default function TokenPanel(props: PanelProps) {
  const shown = props.selectedTokenId ?? "";
  // The tokens whose form holds something, each drawn on behind the one selected.
  const [holding, setHolding] = useState<readonly string[]>([]);
  const onHolds = useCallback((id: string, holds: boolean) => setHolding((was) => (was.includes(id) === holds ? was : holds ? [...was, id] : was.filter((other) => other !== id))), []);
  // One instance per token, so an armed Delete or a half-typed field never carries over to the next token selected.
  // The box around it stays, so a press that selects another token hands focus on inside it (PANEL_BOX).
  return (
    <div data-token-panel="">
      {[shown, ...holding.filter((id) => id !== shown)].map((id) => (
        <KeptToken key={id} id={id} selected={shown} onHolds={onHolds}>
          <TokenDetails {...props} selectedTokenId={id || null} />
        </KeptToken>
      ))}
    </div>
  );
}

/**
 * One token's page, which a tap on another token never throws away: while a
 * form on it holds something it stays, out of sight, and shows as it was
 * left once its token is selected again. What closes the panel then selects
 * it, so the question stands where the changes are, and Discard gives the
 * selection back.
 */
function KeptToken(props: { id: string; selected: string; onHolds(id: string, holds: boolean): void; children: ReactNode }) {
  const { id, selected, onHolds } = props;
  const ui = useRoomUi();
  const store = useRoomStore();
  const panel = useDrafts();
  const here = usePanelHere();
  const panelShown = usePanelShown();
  const [drafts] = useState(() => new DraftRegistry());
  useEffect(() => {
    const key = Symbol(id);
    const asker: Asker = {
      stands: () => drafts.askers().some((a) => a.stands()),
      ask(go) {
        // A Delete that closes the panel has taken the token, and what was typed about it, with it.
        if (store.getState().view?.tokens[id] === undefined) return false;
        // As the press finds it: the Discard before may have given the selection back in this very press, with no render since.
        const was = store.getState().local.selectedId;
        if (was === id) return asksFirst(() => drafts.askers(), go);
        ui.select(id);
        const asked = asksFirst(() => drafts.askers(), () => {
          ui.select(was);
          go();
        });
        if (!asked) ui.select(was);
        return asked;
      },
    };
    const report = () => {
      const asks = drafts.askers().length > 0;
      panel?.report(key, drafts.any(), asks ? asker : null);
      onHolds(id, asks);
    };
    report();
    const unsubscribe = drafts.subscribe(report);
    return () => {
      unsubscribe();
      panel?.report(key, false);
    };
  }, [id, drafts, panel, ui, store, onHolds]);
  const shown = id === selected;
  return (
    <div hidden={!shown} style={shown ? { display: "contents" } : undefined}>
      <DraftScope value={drafts}>
        <PanelHere id={here ?? "token"} shown={panelShown && shown}>
          {props.children}
        </PanelHere>
      </DraftScope>
    </div>
  );
}

/** The panel's own box, which stays while the panel remounts for another token. */
const PANEL_BOX = "[data-token-panel]";

/** Position's attach controls, for a press there that takes its button away to find the nearest one that stays. */
const ATTACH_CONTROLS = "[data-attach-controls]";

/**
 * Where focus goes once Let go, Put down or Get off took its button away
 * (D-261024-42): the attach controls that stay, else the name heading.
 */
const ATTACH_FOCUS: AttachFocus = { scope: PANEL_BOX, to: [`${ATTACH_CONTROLS} button`, CREATURE_HEADING] };

/**
 * A press that selects another token remounts the panel for it, so focus
 * goes to that creature's name, read first: Duplicate's copy, and a name in
 * Position's group line (docs/design/design-v1-token-sections.md 7, D-261024-47).
 */
const TO_NAME: AttachFocus & DuplicateFocus = { scope: PANEL_BOX, to: [CREATURE_HEADING] };

/** The empty panel's line, which takes focus from script when what had it went with its token. */
const EMPTY_LINE = "[data-token-empty]";

/** Stats' Size field, which stays when Back to Medium goes. */
const SIZE_FIELD = 'select[aria-label="Size"]';

function TokenDetails(props: PanelProps) {
  const tokenId = props.selectedTokenId;
  const token = useRoomView((s) => (tokenId ? s.view?.tokens[tokenId] : undefined));
  const you = useRoomView((s) => s.you);
  const character = useRoomView((s) => (token && "ref" in token.actor ? s.view?.characters[token.actor.ref] : undefined));
  const playersApplyDamage = useRoomView((s) => s.view?.meta.settings.playersApplyDamage ?? false);
  const feetPerCell = useRoomView((s) => s.view?.meta.settings.feetPerCell ?? 5);
  const nameNote = useRoomView((s) => (s.view && token ? tokenNameNote(s.view, token) : null));
  const actions = useRoomActions();
  const store = useRoomStore();
  const fold = useFold();
  const { waits: bandWaits, onLone } = useBandWaits();

  const access = useMemo(
    () =>
      token && you
        ? tokenAccess({
            role: you.role,
            memberId: you.memberId,
            view: { characters: character ? { [character.id]: character } : {}, meta: { settings: { playersApplyDamage } } },
            token,
          })
        : null,
    [token, you, character, playersApplyDamage],
  );
  const self = useMemo(() => (tokenId ? { tokenId } : null), [tokenId]);
  const labels = useLabels();
  // Its uses, for the DM on any creature with one and for owners on theirs, as the bar's Uses button reads them.
  const usesPresence = useUsesPresence(access?.full ? self : null);
  const creatureUses = useUsesWords(access?.full ? self : null);
  // Hidden class resources leave the rest's words, as their rows leave Uses (docs/design/design-v1-features.md 3).
  const resourcesShown = useModule("classResources");
  const diceShown = useModule("hitDice");
  // Each a yes or no, so the panel draws again only when one changes, not on every change to the room.
  const reaction = useRoomView((s) => (self && s.view ? reactionFor(s.view, s.you, self) !== null : false));
  const attach = useRoomView((s) => {
    const t = tokenId ? s.view?.tokens[tokenId] : undefined;
    return t && s.view ? attachControls(s.view, { role: s.you?.role ?? "player", memberId: s.you?.memberId ?? null }, t) : false;
  });

  if (!token || !access)
    return (
      <Empty action={you?.role === "dm" ? <QuickStartLink /> : undefined}>
        {/* Focusable from script, not by Tab, for a press that took the panel's token away (DismissSection). */}
        <span tabIndex={-1} data-token-empty="">
          {pointerWords("Tap a token to see it here.")}
        </span>
      </Empty>
    );

  const actor: Partial<Actor> | undefined = "inline" in token.actor ? token.actor.inline : character?.actor;
  const name = displayName(token, labels);
  const update = (patch: TokenPatch) => actions.dispatch({ t: "token.update", tokenId: token.id, patch });
  const patchActor = (patch: ActorPatch) => {
    if (access.actorVia === "character" && character) actions.dispatch({ t: "character.update", characterId: character.id, patch: { actor: patch } });
    else update({ actor: patch });
  };
  // The quick numbers stand under the name (docs/design/design-v1-dice-ui.md 5.1).
  const quickNumbers = vitals({ actor, token, fullAccess: access.full, place: "panel" });
  // The room search reads the same rule, so it offers only what this panel draws.
  const { parts, band, statCard, noAc, fromBlock, classResources, ...draws } = tokenPanelDraws({ access, memberId: you?.memberId, token, character, uses: usesPresence, reaction, attach, bandWaits });
  const noteTarget = { t: "token.update", tokenId: token.id } as const;
  // The actor's notes are saved where patchActor saves the rest of it.
  const actorNote = { name: `Card notes of ${name}`, target: access.actorVia === "character" && character ? ({ t: "character.update", characterId: character.id } as const) : noteTarget };
  const cardNotes = draws.cardNotes && actor ? <CardNotesField of={{ ...actorNote, part: "actor.notes" }} actor={actor} editable={access.canEditActor("notes")} /> : null;
  const relation = panelRelation(access);
  // Hit Points stand once: whole in one section, or their line and entry in the quick band and the rest under it. The search lands on whichever holds the entry.
  const hitPoints = { actor, hpVisibility: token.hpVisibility, target: { tokenId: token.id }, access, name, token, search: "token.hp" };

  const section = (id: PanelSectionId): ReactNode => {
    switch (id) {
      case "name":
        return (
          <NameBlock
            key={id}
            token={token}
            name={name}
            actor={actor}
            character={character}
            feetPerCell={feetPerCell}
            state={band && actor?.hp ? <LifeTag hp={actor.hp} life={actor.life ?? "alive"} /> : null}
            // Token settings' own rule for its Name row.
            rename={access.canEditToken("name") ? { value: token.name, label: "Token name", note: nameNote, onRename: (next) => tokenRename(store, actions, token.id, next) } : null}
          >
            <QuickNumbers items={quickNumbers} actor={actor} character={character} token={token} />
          </NameBlock>
        );
      case "band":
        return <QuickBand key={id} {...hitPoints} character={classResources ? character : undefined} />;
      case "image":
        return <ImageRow key={id} token={token} name={name} access={access} update={update} />;
      case "statBlock":
        return <StatBlockSection key={id} search="token.stat-block" token={token} actor={actor} access={access} patchActor={patchActor} />;
      case "hp":
        return <HpSection key={id} {...hitPoints} rest={band} onLone={onLone} />;
      case "conditions":
        return <EffectsSection key={id} effects={actor?.effects ?? []} target={{ tokenId: token.id }} self={{ tokenId: token.id }} selfLabel={name} canEdit={access.effects} search="token.conditions" />;
      case "uses":
        return <UsesSection key={id} target={{ tokenId: token.id }} name={name} character={classResources ? character : undefined} />;
      case "reaction":
        return <ReactionSection key={id} self={{ tokenId: token.id }} name={name} />;
      case "position":
        return <PositionSection key={id} token={token} access={access} update={update} />;
      case "attach":
        return <AttachControls key={id} token={token} />;
      case "rangeRings":
        return <RangeRingsSection key={id} token={token} canEdit={access.canEditToken("rangeRings")} update={update} />;
      case "notes":
        return (
          <TokenNotes
            key={id}
            notes={token.notes}
            canEdit={access.canEditToken("notes")}
            of={{ name: `Note on ${name}`, target: noteTarget, part: "notes" }}
            card={cardNotes}
            dm={access.dm && actor ? { notes: actor.dmNotes ?? "", of: { ...actorNote, name: `DM notes on ${name}`, part: "actor.dmNotes" } } : null}
          />
        );
      case "rest":
        return <RestSection key={id} actor={actor?.hp && actor.life ? { hp: actor.hp, life: actor.life } : undefined} target={{ tokenId: token.id }} resources={resourcesShown ? character?.resources : undefined} character={classResources ? character : undefined} />;
      case "sight":
        return <TokenSight key={id} token={token} actor={actor} access={access} update={update} />;
      case "stats":
        // A player lent only a character's token holds no card, so its Stats is the bar's Size alone (docs/design/design-v1-token-sections.md 3).
        return (
          <PanelFold key={id} title="Stats" icon="stats" search="token.stats" fold={fold("stats")}>
            {statCard && actor ? (
              <>
                <SizeField token={token} actor={actor} access={access} feetPerCell={feetPerCell} />
                <StatsFields
                  actor={actor}
                  canEdit={access.canEditActor}
                  onPatch={patchActor}
                  dm={access.dm}
                  noAc={noAc}
                  fromBlock={fromBlock}
                  search={{ ac: "token.ac", walk: "token.walk", pp: "token.pp", senses: "token.senses" }}
                />
                {access.canEditActor("sheetUrl") ? (
                  <FieldRow label="Sheet link" fill>
                    <SheetUrlField value={actor.sheetUrl ?? ""} onPatch={patchActor} />
                  </FieldRow>
                ) : null}
              </>
            ) : (
              <SizeField token={token} actor={actor ?? {}} access={access} feetPerCell={feetPerCell} />
            )}
          </PanelFold>
        );
      case "settings":
        return (
          <PanelFold key={id} title="Token settings" icon="settings" search="token.settings" fold={fold("settings")}>
            {access.dm ? <DmSettings token={token} feetPerCell={feetPerCell} update={update} /> : <OwnerNames token={token} access={access} update={update} />}
          </PanelFold>
        );
      // docs/design/design-v1-combat-flow.md 3.6.9's section, a group folded through this panel's folds with its character beside its name.
      case "companion":
        return <CompanionSection key={id} token={token} access={access} group={fold("companion")} />;
      case "owners":
        return <Owners key={id} token={token} update={update} group={fold("owners")} />;
      case "remove":
        return access.dm ? (
          <DmActions key={id} token={token} name={name} onDeleted={props.close} />
        ) : (
          <DismissSection key={id} tokenId={token.id} name={name} />
        );
    }
  };

  // A group's one line, shown while it is folded.
  const usesValue = character && classResources ? characterUsesWords(character, { hitDice: diceShown, classResources: resourcesShown }) : resourcesShown && character?.resources?.length ? usesWords(character.resources) : (creatureUses ?? undefined);
  const rings = token.rangeRings ?? [];
  const height = elevationBadge(token.elevation);
  const noteCount = [token.notes, actor?.notes, access.dm ? actor?.dmNotes : undefined].filter((n) => typeof n === "string" && n.trim() !== "").length;
  const groups: Record<Exclude<PanelGroupId, "hp" | "fight">, { title: string; icon: OwnIcon; key: FoldKey; value?: string; search: string }> = {
    uses: { title: "Uses and rest", icon: "uses", key: "uses", value: usesValue, search: "token.uses" },
    notes: { title: "Notes", icon: "notes", key: relationKey("notes", relation), value: noteCount === 0 ? "None yet" : `${noteCount} ${noteCount === 1 ? "note" : "notes"}`, search: "token.notes" },
    position: { title: "Position", icon: "position", key: "position", value: [height ? `Elevation ${height} ft` : "On the ground", token.rotation ? `facing ${token.rotation}°` : "", rings.length > 0 ? `rings ${rings.join(", ")} ft` : ""].filter(Boolean).join(", "), search: "token.position" },
    image: { title: "Image", icon: "image", key: "image", search: "token.image" },
  };
  // The stat block's roll header heads the whole panel, and goes with this token's details (docs/design/design-v1-token-roll-header.md 1.3).
  return (
    <BlockHeaderHost>
      <div style={{ fontSize: theme.font.body14 }}>
        {parts.map((part) => {
          if (part.group === null) return section(part.id);
          if (part.group === "hp") return <HpPart key={part.group}>{part.sections.map(section)}</HpPart>;
          if (part.group === "fight")
            return (
              <FightParts key={part.group} line={panelHolds(parts, "statBlock")}>
                {part.sections.map(section)}
              </FightParts>
            );
          const { key, ...line } = groups[part.group];
          const asked = part.group === "uses" && classResources ? character : undefined;
          return (
            <PanelFold key={part.group} above={asked ? <UsesAsks character={asked} /> : undefined} usesOf={asked?.id} {...line} fold={fold(key)}>
              {part.sections.map(section)}
            </PanelFold>
          );
        })}
      </div>
    </BlockHeaderHost>
  );
}

/**
 * The token's header (CreatureHeader.tsx): its picture as the image field
 * previews it, the name, the kind line and the tags. A companion names its
 * character in the tracker's words (docs/design/design-v1-combat-flow.md 3.6.7),
 * and wears its portrait, for whoever's copy holds the link. The DM's View
 * as is not here: it stands beside each player in the Owners group.
 */
function NameBlock(props: { token: Token; name: string; actor: Partial<Actor> | undefined; character: Character | undefined; feetPerCell: number; state: ReactNode; rename: HeaderRename | null; children?: ReactNode }) {
  const { token } = props;
  const keeper = useRoomView((s) => (token.companion ? s.view?.characters[token.companion.of] : undefined));
  const you = useRoomView((s) => s.you);
  const label = useLabel(token);
  // A yes or no on the scene's register, so the header draws again only when it changes.
  const capped = useRoomView((s) => (s.you?.role === "dm" && s.view ? namesFull(s.view, token) : false));
  const ui = useRoomUi();
  const scope = useRoomScope();
  const here = usePanelHere();
  // "Companion of Thorn" opens Thorn's page where the viewer has one to open: the DM, and Thorn's players (docs/design/design-v1-look-pass.md 2.11).
  const openKeeper =
    keeper && (you?.role === "dm" || ownsCharacter(you?.memberId, keeper))
      ? () => {
          leaveCharacterPage(scope, keeper.id, () => {
            openCharacterPage(scope.get(characterPageSlot), keeper.id);
            ui.openPanel("characters", here ? { from: here } : undefined);
          });
        }
      : null;
  const fp = footprint(token);
  // What carries it and what it carries, from the links in this copy (docs/design/design-v1-attach.md 4.5).
  const linkTags = usePanelLinkTags(token);
  // The card's words for the same state. They are the whole sentence, so no eye stands beside them.
  const tags: (string | HeaderTag)[] = [];
  if (token.visibility === "dm") tags.push("Hidden from players");
  if (token.locked) tags.push({ text: "Locked", icon: "locked" });
  if (token.nameHidden) tags.push("Name hidden");
  tags.push(...linkTags);
  const kind = tokenKind({ token, companionOf: keeper?.name, character: props.character, cr: props.actor?.cr });
  return (
    <CreatureHeader
      picture={{ image: token.image, shape: token.kind === "object" ? "square" : "circle", aspect: fp.w / fp.h, ring: DISPOSITION_RING[token.disposition] ?? theme.color.neutral, initials: initialsOf(label) }}
      badge={keeper ? { image: keeper.defaultImage, initials: initials(keeper.name) } : null}
      name={props.name}
      state={props.state}
      spokenName={labelSpoken(label)}
      rename={props.rename}
      nameHelp={numberHelp(label, you?.role === "dm", capped)}
      line={kindLine(kind, sizeText(token.size, fp, props.feetPerCell))}
      onCompanionOf={openKeeper}
      // Focus lands here once a press selected another token and the panel remounted for it, as Duplicate's does.
      focusable
      tags={tags}
      afterTags={<SteerControl token={token} />}
    >
      {props.children}
    </CreatureHeader>
  );
}

/** The image's buttons and the other images, in the Image group (docs/design/design-v1-dice-ui.md 5.2): the picture itself stands beside the name. */
function ImageRow(props: { token: Token; name: string; access: TokenAccess; update(patch: TokenPatch): void }) {
  const { token, access, update } = props;
  const label = useLabel(token);
  const fp = footprint(token);
  const shape = token.kind === "object" ? "square" : "circle";
  const ring = DISPOSITION_RING[token.disposition] ?? theme.color.neutral;
  const alts = useAltImages({ token, shape, aspect: fp.w / fp.h, ring, onPatch: update });
  // No padding of its own: the Image group's body pads it, as a section in a group has none.
  return (
    <div>
      <ImageField
        about={token.id}
        value={token.image}
        onChange={(image) => update({ image })}
        shape={shape}
        aspect={fp.w / fp.h}
        canEdit={access.canEditToken("image")}
        ring={ring}
        initials={initialsOf(label)}
        previewSize={48}
        extra={access.canEditToken("altImages") ? alts : { beside: null }}
      />
    </div>
  );
}

function PositionSection(props: { token: Token; access: TokenAccess; update(patch: TokenPatch): void }) {
  const { token, access, update } = props;
  const canElevate = access.canEditToken("elevation");
  const canRotate = access.canEditToken("rotation");
  const rotation = (((token.rotation ?? 0) % 360) + 360) % 360;
  if (!canElevate && !canRotate) {
    const badge = elevationBadge(token.elevation);
    // No label of their own: the Position group's heading names them.
    return (
      <Section>
        <Help>{badge ? `Elevation ${badge} ft` : "On the ground"}</Help>
      </Section>
    );
  }
  return (
    <Section>
      {canElevate ? (
        <FieldRow label="Elevation" hint="Feet. Negative is below ground." fixed>
          <Step label="Elevation" value={token.elevation ?? 0} by={5} min={-100_000} max={100_000} onChange={(elevation) => update({ elevation })} />
        </FieldRow>
      ) : null}
      <GroundNotice token={token} />
      {canRotate ? (
        <FieldRow label="Facing" hint="Degrees clockwise" fixed>
          <Step label="Facing" value={rotation} by={45} min={-360} max={360} onChange={(r) => update({ rotation: ((r % 360) + 360) % 360 })} />
        </FieldRow>
      ) : null}
    </Section>
  );
}

/**
 * Position's attach controls (docs/design/design-v1-token-sections.md 3.3), each
 * as the token's bar offers it: the group line whole, its names with Let
 * go or Put down beside each token it holds, then Get off, Put down or Let
 * go on a carried token and Attach, with Get off's note when there is no
 * room. A viewer who is neither the DM nor an owner gets these alone, so a
 * Let go always stands beside the name of what it releases (SECTIONS-R3-16).
 * A phone opens Attach's list in a sheet over the panel's own, as the bar
 * does, and a wide screen in a pop-up.
 */
function AttachControls(props: { token: Token }) {
  const { token } = props;
  const slots = useAttachSlots(token);
  const detach = useDetach(token, slots.includes("detach"));
  return (
    <Section>
      <div data-attach-controls="" style={{ display: "grid", gap: theme.space(2) }}>
        <GroupLine token={token} focusTo={ATTACH_FOCUS} nameFocusTo={TO_NAME} />
        {slots.length > 0 ? (
          <Line>{slots.map((slot) => (slot === "detach" ? <DetachButton key={slot} token={token} detach={detach} focusTo={ATTACH_FOCUS} /> : <AttachButton key={slot} token={token} />))}</Line>
        ) : null}
        {slots.includes("detach") ? <DetachNote detach={detach} /> : null}
      </div>
    </Section>
  );
}

/**
 * Where focus goes once a press took the panel's token away, Dismiss or
 * the DM's Delete (D-261024-47): what the panel shows next, the creature
 * still selected, by its name, or else the empty line. The panel first
 * shows its empty state while a dismissed companion is still selected,
 * until the map lets go of it (Stage's keepSelected), so the target is read
 * from the selection, and the hand-off waits until the panel draws it.
 * `from` is the pressed control or a box around it, inside the panel. A
 * panel that closed with the press, as a phone's sheet does, holds nothing
 * to focus.
 */
function useHandOffToNext(): (from: HTMLElement) => void {
  const store = useRoomStore();
  return useCallback(
    (from: HTMLElement) => {
      const scope = from.closest<HTMLElement>(PANEL_BOX);
      const find = () => (scope?.isConnected ? scope.querySelector<HTMLElement>(store.getState().local.selectedIds.length > 0 ? CREATURE_HEADING : EMPTY_LINE) : null) ?? null;
      handFocusWhenFound(find, undefined, nearestHome(from));
    },
    [store],
  );
}

/** A companion's player dismisses it in Delete's place, with the bar's own button (docs/design/design-v1-combat-flow.md 3.6.9). */
function DismissSection(props: { tokenId: string; name: string }) {
  const handOff = useHandOffToNext();
  return (
    <Section>
      <DismissRow tokenId={props.tokenId} name={props.name} handOff={handOff} />
    </Section>
  );
}

/** An owner's Name and, on a PC, "Name others see", for a token they may rename: a PC's or a companion's (docs/design/design-v1-combat-flow.md 3.6.4). */
function OwnerNames(props: { token: Token; access: TokenAccess; update(patch: TokenPatch): void }) {
  const { token, update } = props;
  return (
    <>
      <FieldRow label="Name" fill>
        <TextField label="Name" value={token.name} maxLength={80} onCommit={(v) => v.trim() && update({ name: v.trim() })} />
      </FieldRow>
      {props.access.canEditToken("publicName") ? (
        <FieldRow label="Name others see" fill hint="Used when the DM hides the name">
          <TextField label="Name others see" value={token.publicName ?? ""} maxLength={80} onCommit={(v) => update({ publicName: v.trim() || null })} />
        </FieldRow>
      ) : null}
    </>
  );
}

/** The DM's setup for a token: its name, kind, size, ring, layer, HP view, hiding, lock, fog and height. */
function DmSettings(props: { token: Token; feetPerCell: number; update(patch: TokenPatch): void }) {
  const { token, update } = props;
  const fp = footprint(token);
  const autoHeight = Math.max(fp.w, fp.h) * props.feetPerCell;
  const followsParty = useRoomView((s) => followsPartyHp(s.view, token));
  const actions = useRoomActions();
  const store = useRoomStore();
  return (
    <>
      <FieldRow label="Name" fill>
        <TextField label="Name" value={token.name} maxLength={80} onCommit={(v) => v.trim() && update({ name: v.trim() })} />
      </FieldRow>
      <TurnOn on={token.nameHidden} onChange={(nameHidden) => update({ nameHidden })}>
        Hide the name from players
      </TurnOn>
      {token.nameHidden ? (
        <FieldRow label="Name players see" fill hint="Empty shows “Unknown creature”">
          <TextField
            label="Name players see"
            value={token.publicName ?? ""}
            maxLength={80}
            placeholder="Unknown creature"
            onCommit={(v) => update({ publicName: v.trim() || null })}
          />
        </FieldRow>
      ) : null}
      <FieldRow label="Kind" fill>
        <Select<TokenKind> label="Kind" value={token.kind} options={KIND_OPTIONS} onChange={(kind) => update({ kind })} />
      </FieldRow>
      <FieldRow label="Ring" fill>
        <Select<Token["disposition"]>
          label="Disposition"
          value={token.disposition}
          options={[
            { value: "ally", label: "Ally (blue)" },
            { value: "neutral", label: "Neutral (gray)" },
            { value: "hostile", label: "Hostile (red)" },
          ]}
          onChange={(disposition) => update({ disposition })}
        />
      </FieldRow>
      <FieldRow label="Layer" fill>
        <Select<Token["layer"]>
          label="Layer"
          value={token.layer}
          options={[
            { value: "token", label: "Creatures" },
            { value: "object", label: "Objects, under creatures" },
          ]}
          onChange={(layer) => update({ layer })}
        />
      </FieldRow>
      <FieldRow label="Players see HP as" fill>
        {followsParty ? (
          <span style={{ flex: 1, color: theme.color.textMuted }}>Follows Players see the party's HP</span>
        ) : (
          <Select<HpVisibility> label="Players see HP as" value={token.hpVisibility} options={HP_VISIBILITY_OPTIONS} onChange={(hpVisibility) => update({ hpVisibility })} />
        )}
      </FieldRow>
      <TurnOn
        on={token.visibility === "dm"}
        onChange={(hidden) => {
          const change: ClientOp = { t: "token.update", tokenId: token.id, patch: { visibility: hidden ? "dm" : "all" } };
          dispatchGesture(actions, hidden ? [change] : [change, ...shownRowOps(fightAhead(store.getState()), [token.id])]);
        }}
        help="Never sent to players while hidden."
        search="token.hidden"
      >
        Hidden from players
      </TurnOn>
      <TurnOn on={token.locked} onChange={(locked) => update({ locked })} help="Nobody can drag it.">
        Locked
      </TurnOn>
      <TurnOn on={token.fogExempt} onChange={(fogExempt) => update({ fogExempt })} help="When off, players lose sight of it while it stands fully in the fog.">
        Always visible, even under fog
      </TurnOn>
      <FieldRow label="Height" hint={`Feet. Empty uses the size: ${autoHeight} ft.`}>
        <NumberField label="Height" value={token.height} min={0} max={10_000} nullable placeholder={`${autoHeight}`} onCommit={(height) => update({ height })} />
      </FieldRow>
      {offersMakeCompanion({ dm: true, kind: token.kind, companion: isCompanion(token) }) ? <MakeCompanion token={token} /> : null}
      <DuplicateButton token={token} />
    </>
  );
}

/** The bar's Duplicate, worded, last in the DM's Token settings (docs/design/design-v1-token-sections.md 3.4). */
function DuplicateButton(props: { token: Token }) {
  const duplicate = useDuplicate(props.token, TO_NAME);
  return (
    <div>
      <Act icon="duplicate" onClick={duplicate}>
        Duplicate
      </Act>
    </div>
  );
}

/**
 * The creature's size on the map, first in Stats (docs/design/design-v1-token-window.md
 * 8.10), the one place that edits it: for the DM the six sizes and Custom
 * with its width by height, for an owner who may resize the six, and
 * read-only for an owner of a locked or a Custom token. "Back to Medium"
 * follows where the creature's own size is known and the token is neither
 * of it (8.8). Every change goes through the one resize patch
 * (features/tokens/resize.ts), so the panel and the window place the
 * footprint alike, and a refusal's words show under the field.
 */
export function SizeField(props: { token: Token; actor: Partial<Actor>; access: TokenAccess; feetPerCell: number }) {
  const { token, access } = props;
  const resize = useResize();
  const [refused, setRefused] = useState<string | null>(null);
  const characters = useRoomView((s) => s.view?.characters);
  const monsters = useRoomView((s) => s.view?.monsters);
  const blocks = useRoomView((s) => s.view?.companionBlocks);
  const gridShape = useRoomView((s) => s.view?.scenes[token.sceneId]?.gridShape);
  // A companion's stored block or a room monster's comes first, so the SRD loads only when it is the link (statBlockLink.ts tokenStatBlock).
  const srd = useSrdList(props.actor.srdId !== undefined && props.actor.monsterId === undefined && props.actor.blockId === undefined);
  // A refusal belongs to the size it was about: a new size, or a new token, clears it.
  useEffect(() => setRefused(null), [token.id, token.size, token.w, token.h]);
  const fp = footprint(token);
  const send = (next: NextSize) => setRefused(resize(token, next, { toast: false }));
  if (!access.dm && token.size === "custom") return <FieldRow label="Size">{customWords(token, true)}</FieldRow>;
  if (!access.dm && (token.locked || !access.resize)) {
    return (
      <FieldRow label="Size">
        {/*
         * The words in one span, so the row takes them as one part rather than each run of text as its own, which stood out
         * of line. The size stays whole, and the DM with its article, so no unit or word stands alone on a wrapped last
         * line (FU32-FT-ALONE).
         */}
        <span>
          {gridShape ? <span>{tokenSizeLabel(token.size, gridShape).replace(" hex", "\u00a0hex")},</span> : <Unbroken>{`${SIZE_WORDS[token.size]} (${fp.w * props.feetPerCell} ft),`}</Unbroken>} locked by <Unbroken>the DM</Unbroken>
        </span>
      </FieldRow>
    );
  }
  const base = backTo(token.size, baseSize({ token, actor: props.actor, characters, monsters, blocks, srd: srd.list }));
  const options = (access.dm ? SIZE_OPTIONS : SIZE_OPTIONS.filter((o) => o.value !== "custom")).map((o) => ({ ...o, label: tokenSizeLabel(o.value, gridShape) }));
  return (
    <>
      <FieldRow label="Size" fill hint={refused ? <span role="alert">{refused}</span> : undefined}>
        <Select<CreatureSize>
          label="Size"
          value={token.size}
          options={options}
          onChange={(size) => send(size === "custom" ? { size, w: fp.w, h: fp.h } : { size })}
        />
      </FieldRow>
      {access.dm && token.size === "custom" ? (
        <FieldRow label="Width by height" hint="Squares, 0.5 to 20">
          <CellsField label="Width in squares" value={token.w ?? fp.w} onCommit={(w) => send({ size: "custom", w, h: token.h ?? fp.h })} />
          <span style={{ color: theme.color.textMuted }}>by</span>
          <CellsField label="Height in squares" value={token.h ?? fp.h} onCommit={(h) => send({ size: "custom", w: token.w ?? fp.w, h })} />
        </FieldRow>
      ) : null}
      {base ? (
        <div>
          <Act
            onClick={(e) => {
              // It goes with its own press, so focus moves to the Size field, which reads the size now (LP22-SECT-3).
              handFocusOn(e.currentTarget.closest<HTMLElement>(PANEL_BOX), [SIZE_FIELD]);
              send({ size: base });
            }}
          >
            {`Back to ${SIZE_WORDS[base]}`}
          </Act>
        </div>
      ) : null}
    </>
  );
}

function CellsField(props: { label: string; value: number; onCommit(value: number): void }) {
  return (
    <TextField
      label={props.label}
      number
      value={String(props.value)}
      onCommit={(v) => {
        const n = Math.round(Number(v) * 2) / 2;
        if (Number.isFinite(n)) props.onCommit(Math.min(20, Math.max(0.5, n)));
      }}
      style={{ maxWidth: 72, textAlign: "center" }}
    />
  );
}

/**
 * Who controls the token. A PC token is also owned through its character, which the character card sets. Folded, the names show beside its label.
 * Where the token does not say which character it plays, giving it to a player tells that player, so a line above the boxes says so.
 */
function Owners(props: { token: Token; update(patch: TokenPatch): void; group: { open: boolean; onToggle(): void } }) {
  const { token, update } = props;
  const members = useRoomView((s) => s.view?.members);
  const owners = token.ownerIds ?? [];
  const list = Object.values(members ?? {}).sort((a, b) =>
    a.kind === b.kind ? a.name.localeCompare(b.name) : a.kind === "player" ? -1 : 1,
  );
  const character = useRoomView((s) => ("ref" in token.actor ? s.view?.characters[token.actor.ref] : undefined));
  const covered = useRoomView((s) => (s.view ? coveredToken(s.view, token) : false));
  const through = (character?.ownerIds ?? []).map((id) => members?.[id]?.name).filter(Boolean);
  const names = owners.map((id) => members?.[id]?.name).filter((n): n is string => !!n);
  if (token.companion) {
    // A companion's owners are its character's, kept in step by the server (docs/design/design-v1-combat-flow.md 3.6.4).
    return (
      <OwnersGroup group={props.group} names={names}>
        <CompanionOwners token={token} />
      </OwnersGroup>
    );
  }
  const everyone = tokenOwnerIds({ characters: character ? { [character.id]: character } : {} }, token)
    .map((id) => members?.[id]?.name)
    .filter((n): n is string => !!n);
  return (
    <OwnersGroup group={props.group} names={everyone}>
      <Help>Owners can move it and edit what their role allows.</Help>
      {covered && character ? (
        <Help>
          {/* A name may be one unbroken word as long as the protocol allows. */}
          <span style={{ overflowWrap: "anywhere" }}>An owner sees that it is {character.name}, by name and picture. Everyone else sees only this token.</span>
        </Help>
      ) : null}
      <div style={{ display: "grid" }}>
        {/* Each player's eye shows what that player sees, owner or not, so the DM can check who sees this token at all. */}
        {list.map((m) => (
          <div key={m.id} style={{ display: "flex", alignItems: "center", gap: theme.space(1) }}>
            <div style={{ flex: "1 1 auto", minWidth: 0 }}>
              <TickBox
                checked={owners.includes(m.id)}
                onChange={(on) => update({ ownerIds: on ? [...owners, m.id] : owners.filter((id) => id !== m.id) })}
                label={
                  <DotLabel color={m.color}>
                    {m.name}
                    {m.kind === "dm" ? <span style={{ color: theme.color.textMuted }}>(DM)</span> : null}
                  </DotLabel>
                }
              />
            </div>
            {m.kind === "player" ? <ViewAsEye player={m} /> : null}
          </div>
        ))}
      </div>
      {through.length > 0 ? (
        <Help>
          Also owned through {character?.name}: {through.join(", ")}.
        </Help>
      ) : null}
    </OwnersGroup>
  );
}

/** The Owners group, one element for a companion's form and every other token's so the room search anchors it once. Folded, the names show beside its label. */
function OwnersGroup(props: { group: { open: boolean; onToggle(): void }; names: readonly string[]; children: ReactNode }) {
  return (
    <PanelFold title="Owners" icon="group" search="token.owners" fold={props.group} value={props.names.length > 0 ? props.names.join(", ") : "None"}>
      {props.children}
    </PanelFold>
  );
}

/**
 * The DM's Delete, which hands focus on as a companion's Dismiss does
 * (D-261024-47): the panel stays on a wide layout and shows its empty line,
 * which takes focus. On a phone the sheet closes with it, and nothing is
 * there to take focus.
 */
function DmActions(props: { token: Token; name: string; onDeleted(): void }) {
  const actions = useRoomActions();
  const ui = useRoomUi();
  const handOff = useHandOffToNext();
  return (
    <Section>
      <AwayRow
        about={props.token.id}
        lost="Takes it off the map, with its notes. Undo brings it back."
        question={`Delete ${props.name}?`}
        shortcut="delete"
        onRemove={(row) => {
          if (row) handOff(row);
          actions.dispatch({ t: "token.delete", tokenId: props.token.id });
          ui.select(null);
          props.onDeleted();
        }}
      >
        Delete
      </AwayRow>
    </Section>
  );
}
