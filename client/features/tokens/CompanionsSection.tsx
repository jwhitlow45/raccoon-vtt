import { useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { useStore } from "zustand";
import type { Character, CompanionTurn, CreatureSize, Token } from "#shared/model.ts";
import { hpSettingIdle } from "#shared/dmCharacters.ts";
import { playersToken } from "#shared/project.ts";
import { SIX_SIZES } from "#shared/rules/resize.ts";
import type { ClientOp, TokenPatch } from "#shared/protocol.ts";
import { ErrorText } from "../../components/Field.tsx";
import { aboutOf, Act, Acts, Add, ChooseOne, Go, GoRow, Leave, Line, Main, TypeAlone } from "../../components/kinds/index.ts";
import { Spinner } from "../../components/Loading.tsx";
import { GROUP_BOX, Help } from "../../components/Panel.tsx";
import { useLeaveAsk } from "../../components/useLeaveAsk.tsx";
import { useSwapGuard } from "../../components/swapGuard.ts";
import { Tag } from "../../components/Tag.tsx";
import { SOURCE_TAG_PX } from "../monsters/MonsterList.tsx";
import { layoutSize } from "../device/layout.ts";
import { uiScale } from "../device/settings.ts";
import { requestPan } from "../encounter/pan.ts";
import { useSend } from "../encounter/hooks.ts";
import { ImageField } from "../images/ImageField.tsx";
import { ImagePreview } from "../images/IconDisk.tsx";
import { partMark } from "../modules/gate.ts";
import { HiddenHere, Module, useModule } from "../modules/Gate.tsx";
import { clearMiddle } from "../placing/start.ts";
import type { Stops } from "../../lib/drafts.ts";
import { displayName, footprint } from "../../lib/scene.ts";
import { handFocusOn } from "../../lib/handFocus.ts";
import { useUnsavedSince } from "../../lib/sheetSwipe.ts";
import { GAPS } from "../../lib/kindLooks.ts";
import { theme } from "../../lib/theme.ts";
import { initials } from "../../lib/tokenView.ts";
import { useRoomScope, useScoped } from "../../state/scope.ts";
import type { OpAnswer, OpRefusal } from "../../state/types.ts";
import { fightAhead } from "../../state/store.ts";
import { useRoomActions, useRoomStore, useRoomUi, useRoomView } from "../../state/view.ts";
import { usePanelHeader } from "../panels.ts";
import type { TokenAccess } from "./access.ts";
import { characterPageSlot, DISCARD, patchForm, useKeepDraft, useKeptDraft, useLeaveForm, usePendingNumbers, type LeaveFor } from "./characterPage.ts";
import { ChooseBlockDialog } from "./CompanionBlocks.tsx";
import { characterBlocks, fromTheBlock, srdTitle, whose, type PickerRow } from "./companionBlocks.ts";
import {
  NEW_COMPANION,
  blockHpHelp,
  companionInput,
  companionWhat,
  companionsOf,
  dmPlacement,
  draftError,
  draftWith,
  joinFightOp,
  lateCompanionText,
  linkPatch,
  makeCompanionPatch,
  playerPlacement,
  turnChoices,
  turnLabel,
  withBlock,
  type ChosenBlock,
  type CompanionDraft,
  type CompanionWhat,
} from "./companions.ts";
import { creatureStops, seatStops } from "./formStops.ts";
import { LeaveRow } from "./LeaveRow.tsx";
import { FOLD_LINE, PanelFold } from "./PanelFold.tsx";
import { SIZE_WORDS } from "./resize.ts";
import { FieldRow, NumberField, Select } from "./ui.tsx";
import { useLabels } from "../../state/labels.ts";
import { useInitials } from "../../state/labels.ts";

/**
 * Companions in the interface (docs/design/design-v1-combat-flow.md 3.6.3, 3.6.9
 * and 3.7.5): the list and "Add a companion" in a character's page, the
 * form it opens as a subpage of the Characters panel, the Companion section of a
 * companion's token panel, and the DM's "Make a companion" in Token
 * settings. Every change of what a companion is waits for the server
 * (shared/reads.ts), so each control shows busy until it answers.
 */

// A companion's size is one of the six, never Custom, which only the DM sets on a token.
const SIZE_OPTIONS = SIX_SIZES.map((value) => ({ value, label: SIZE_WORDS[value] }));

const WHAT_OPTIONS: { value: CompanionWhat; label: string }[] = [
  { value: "creature", label: "A creature" },
  { value: "effect", label: "An effect" },
];

/** A companion's picture: its token's image, or its initials, square for an effect as the map draws it. */
function CompanionPortrait(props: { token: Token; size: number }) {
  const fp = footprint(props.token);
  return (
    <ImagePreview
      image={props.token.image}
      shape={props.token.kind === "object" ? "square" : "circle"}
      aspect={fp.w / fp.h}
      width={props.size}
      ring={theme.color.ally}
      initials={useInitials(props.token)}
    />
  );
}

/**
 * The Companions group of a character's page, after Uses and rest: in play a
 * player opens the page more often for companions than to edit stats
 * (docs/design/design-v1-combat-flow.md 3.7.5). It lists the companions on the
 * scene this device holds, each a button that shows it on the map with
 * its bar, as a party bar tap does. Folded, it names them. With none it
 * starts as one line and has a fold of its own (`fold(false)`), since an
 * open part would hold only its Add. While Companions
 * hides on this device its place holds the way back instead
 * (docs/design/design-v1-features.md 6, the companions home).
 */
export function CharacterCompanions(props: { search?: string; character: Character; canAdd: boolean; onAdd(): void; onBlocks?(): void; close(): void; fold(has: boolean): { open: boolean; onToggle(): void } }) {
  const shown = useModule("companions");
  const labels = useLabels();
  const tokens = useRoomView((s) => s.view?.tokens);
  const blocks = useRoomView((s) => s.view?.companionBlocks);
  const monsters = useRoomView((s) => s.view?.monsters);
  const ui = useRoomUi();
  const scope = useRoomScope();
  const list = tokens ? companionsOf({ tokens }, props.character.id) : [];
  const kept = characterBlocks({ companionBlocks: blocks ?? {} }, props.character.id).length;
  if (!shown) return <HiddenHere home="companions" />;
  if (list.length === 0 && !props.canAdd) return null;
  // Each companion's block, before its turn (docs/design/design-v1-companion-stat-blocks.md 6.4). An effect has none to name.
  const blockName = (t: Token): string | null => {
    if (t.kind === "object" || !("inline" in t.actor)) return null;
    const a = t.actor.inline;
    if (a.blockId !== undefined) return blocks?.[a.blockId]?.name ?? "Stat block deleted";
    if (a.monsterId !== undefined) return monsters?.[a.monsterId]?.name ?? "Stat block deleted";
    return a.srdId !== undefined ? srdTitle(a.srdId) : null;
  };
  const show = (token: Token) => {
    ui.tap(token.id);
    props.close();
    requestPan(scope, { sceneId: token.sceneId, how: "showIfHidden", tokenId: token.id, by: "hand" });
  };
  return (
    <Module id="companions">
      <PanelFold title="Companions" icon="companion" search={props.search} fold={props.fold(list.length > 0)} value={list.length > 0 ? list.map((t) => displayName(t, labels)).join(", ") : "None yet"}>
        {list.length > 0 ? (
          // The role, since Safari drops a list with no markers from what VoiceOver reads.
          <ul role="list" aria-label={`${props.character.name}'s companions`} style={{ listStyle: "none", margin: 0, padding: 0 }}>
            {list.map((t) => (
              <li key={t.id}>
                <GoRow
                  leading={<CompanionPortrait token={t} size={28} />}
                  detail={t.companion ? [blockName(t), turnLabel(props.character.name, t.companion.turn)].filter(Boolean).join(" · ") : undefined}
                  label={`${displayName(t, labels)}. Show it on the map with its actions`}
                  onClick={() => show(t)}
                >
                  {displayName(t, labels)}
                </GoRow>
              </li>
            ))}
          </ul>
        ) : null}
        {props.canAdd ? (
          <Line>
            <Add onClick={props.onAdd} data-opener={`companion:${props.character.id}`}>
              Add a companion
            </Add>
            {props.onBlocks ? (
              <Go onClick={props.onBlocks} data-opener={`blocks:${props.character.id}`}>
                {`Stat blocks (${kept})`}
              </Go>
            ) : null}
          </Line>
        ) : null}
      </PanelFold>
    </Module>
  );
}

/**
 * The form a character's "Add a companion" opens, a subpage of the
 * Characters panel as New character is: "Add a companion for Bree" with
 * "Back to Bree" in the header, and Cancel at its foot beside Add and place
 * (docs/design/design-v1-look-pass.md 3.1). A player's companion goes only next to
 * the character's token on the players' scene, at the first free spot
 * within 5 ft with a clear line, which the server checks again. The button
 * says why when there is none. The DM's goes on the scene in view, beside
 * the character's token when it stands there, else in the middle of the
 * view. It is busy until the server answers, and a refusal keeps the form
 * open with the reason.
 */
export function CompanionForm(props: {
  /** This opening of the form, which a remount keeps (characterPage.ts PanelForm). */
  formId: string;
  /** The count of outside opens when it opened (useLeaveForm). */
  since: number;
  character: Character;
  /** Whether the panel holding the form is on screen (PanelProps.shown). */
  shown: boolean;
  close(): void;
  /** `back` once added, or left by Back or Cancel, and `page` for a page opened from outside the panel (characterPage.ts). */
  onDone(to: LeaveFor): void;
  /** The Characters panel's count of pages opened from outside it (characterPage.ts openCharacterPage). */
  opened: number;
}) {
  const { character } = props;
  const view = useRoomView((s) => s.view);
  const sceneId = useRoomView((s) => s.sceneId);
  const selectedIds = useRoomView((s) => s.local.selectedIds);
  const dm = useRoomView((s) => s.you?.role === "dm");
  const actions = useRoomActions();
  const room = useRoomStore();
  const ui = useRoomUi();
  const scope = useRoomScope();
  const pageStore = useScoped(characterPageSlot);
  const { formId } = props;
  const { initial, start } = useKeptDraft<CompanionDraft>(formId, () => NEW_COMPANION);
  const [draft, setDraft] = useState<CompanionDraft>(initial);
  const { typed, pending } = usePendingNumbers(draft, draftWith);
  // Only Add sends it, so a sheet's swipe springs back once anything in it changed (docs/design/design-v1-sheet-swipe.md 4.5), a number still being typed too.
  useUnsavedSince(typed);
  useKeepDraft(formId, typed, start);
  const [error, setError] = useState<string | null>(null);
  // Kept with the form instance, so a form a remount opened again stays busy until its Add is answered.
  const waiting = useStore(pageStore, (s) => s.form?.id === formId && s.form.kind === "companion" && s.form.sending === true);
  const setWaiting = (on: boolean) =>
    patchForm(pageStore, formId, (form) => {
      if (form.kind !== "companion") return form;
      if (on) return { ...form, sending: true };
      const { sending: _sent, ...rest } = form;
      return rest;
    });
  const [choosing, setChoosing] = useState(false);
  const [blockGone, setBlockGone] = useState(false);
  const blocks = useRoomView((s) => s.view?.companionBlocks);
  const changeRef = useRef<HTMLButtonElement>(null);
  const focusChange = useRef(false);
  // Typed changes ask first, but not once Add sent them: then leaving throws nothing away.
  const leave = useLeaveForm(formId, typed, !waiting && JSON.stringify(typed) !== start, props.onDone, props.opened, props.since);
  usePanelHeader({
    title: `Add a companion for ${character.name}`,
    parent: character.name,
    id: `companion:${character.id}`,
    onBack: () => leave.press("back"),
    armed: leave.asking === "back" ? DISCARD : null,
    onStay: leave.stay,
    backTo: [`companion:${character.id}`],
  });
  /*
   * An answer moves the screen only while this form is still open and in
   * sight. After Cancel, or with another panel opened since, a late one may
   * not select the new token or close what the user has moved on to, and
   * Cancel cannot take back an op the server may already hold.
   */
  const mounted = useRef(true);
  const inSight = useRef(props.shown);
  inSight.current = props.shown;
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  // The line over the buttons stays until the next press on Add, as in New character: a number is saved as its field is left, and a line that went by then would move Add from under that very press.
  const set = (patch: Parameters<typeof draftWith>[1]) => setDraft((d) => draftWith(d, patch));
  /*
   * A chosen block of the character's that leaves the view, deleted by a
   * co-owner or the DM, is chosen no more, and the numbers it filled stay
   * (docs/design/design-v1-companion-stat-blocks.md 6.3).
   */
  const chosenBlockId = draft.block && "blockId" in draft.block.link ? draft.block.link.blockId : undefined;
  const chosenLeft = chosenBlockId !== undefined && blocks !== undefined && blocks[chosenBlockId] === undefined;
  useEffect(() => {
    if (!chosenLeft) return;
    setDraft((d) => withBlock(d, null));
    setBlockGone(true);
  }, [chosenLeft]);
  // Choosing hands focus back to the field's Change, which takes Choose's place.
  useEffect(() => {
    if (!focusChange.current || choosing) return;
    focusChange.current = false;
    changeRef.current?.focus();
  });
  const choose = (row: PickerRow) => {
    const chosen: ChosenBlock = { link: row.link, view: row.view, source: row.source, ...(row.picture ? { picture: row.picture } : {}) };
    setDraft((d) => withBlock(d, chosen));
    setBlockGone(false);
    setError(null);
    focusChange.current = true;
    setChoosing(false);
  };
  const name = character.name;
  // Worked out anew as Add is pressed: the map may have moved since the form was last drawn, and the line promises the middle of the view.
  const spotNow = () => {
    if (!view) return null;
    if (!dm) return playerPlacement(view, character, { size: draft.size }, sceneId, selectedIds);
    const center = clearMiddle(scope, sceneId ? view.scenes[sceneId]?.bounds : undefined);
    return dmPlacement(view, character, { size: draft.size }, { sceneId, center }, selectedIds);
  };
  const placement = spotNow();
  const choices = turnChoices(name, draft.what);
  const chosen = choices.find((c) => c.value === draft.turn) ?? choices[0]!;
  const besideHere = dm && sceneId !== null && Object.values(view?.tokens ?? {}).some((t) => t?.sceneId === sceneId && "ref" in t.actor && t.actor.ref === character.id);
  const where = !placement?.ok ? placement?.reason : dm && !besideHere ? "Goes in the middle of your view." : `Goes next to ${name} on the map.`;

  const add = () => {
    // With a number still being typed, whose field Safari on an iPhone leaves in focus as Add is tapped.
    const problem = draftError(typed);
    if (problem) {
      setError(problem);
      return;
    }
    const spot = spotNow();
    if (!spot?.ok || waiting) return;
    const id = actions.newId();
    const op: ClientOp = { t: "token.create", token: companionInput(typed, { id, sceneId: spot.sceneId, x: spot.x, y: spot.y, elevation: spot.elevation }, character) };
    const sentName = op.token.name;
    const onAnswer = (answer: OpAnswer, refusal?: OpRefusal) => {
      if (!mounted.current || !inSight.current) {
        const text = lateCompanionText(sentName, answer, refusal);
        if (text) ui.notify(text, "error");
        // A remount opened this form instance again, busy (characterPage.ts): once added it goes, so the companion is never added twice, else it takes Add again. An instance closed or replaced meanwhile is left alone.
        if (!mounted.current) {
          if (answer === "taken") patchForm(pageStore, formId, () => null);
          else setWaiting(false);
          return;
        }
        // Still open out of sight: done once added, else showing why for when the user comes back.
        setWaiting(false);
        if (answer === "taken") props.onDone("back");
        else setError(answer === "refused" && refusal?.message ? capitalized(refusal.message) : "It may not have been added. Check the map before trying again.");
        return;
      }
      setWaiting(false);
      if (answer === "taken") {
        // Selected with its bar open on the map, as a tap on it does, and the sheet gets out of the way so the player can drag it on.
        ui.tap(id);
        props.close();
        props.onDone("back");
      } else if (answer === "refused") setError(refusal?.message ? capitalized(refusal.message) : "The server refused it.");
      else setError("It may not have been added. Check the map before trying again.");
    };
    // An own-turn companion made mid-fight joins it in the same undo step. Its row's answer stays quiet: refused, as when the fight ended meanwhile, the companion waits in Join the fight.
    const join = view ? joinFightOp({ tokens: view.tokens, encounter: fightAhead(room.getState()) }, op.token, actions.newId()) : null;
    const together = join ? { group: actions.newId() } : null;
    if (actions.dispatch(op, { onAnswer, quiet: true, ...together }) !== null) {
      setError(null);
      setWaiting(true);
      if (join) actions.dispatch(join, { quiet: true, ...together });
    }
  };

  return (
    // One column no wider than the pane, so a long turn label shortens its Select rather than widening the form, and a character's long unbroken name wraps in the lines that name it.
    <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: theme.space(2), fontSize: theme.font.body14, overflowWrap: "anywhere" }}>
      <FieldRow label="Name" fill>
        <TypeAlone aria-label="Name" value={draft.name} maxLength={80} error={error !== null && !draft.name.trim()} onChange={(e) => set({ name: e.target.value })} />
      </FieldRow>
      <FieldRow label="It is" fixed>
        <ChooseOne<CompanionWhat> label="What it is" value={draft.what} choices={WHAT_OPTIONS} onChange={(what) => set({ what })} />
      </FieldRow>
      {draft.what === "creature" ? (
        <BlockField
          character={character}
          chosen={draft.block}
          gone={blockGone}
          changeRef={changeRef}
          onChoose={() => setChoosing(true)}
          onRemove={() => {
            setDraft((d) => withBlock(d, null));
            setBlockGone(false);
          }}
        />
      ) : null}
      <TurnField>
        <Select<CompanionTurn> label="Turn" value={chosen.value} options={choices} onChange={(turn) => set({ turn })} />
      </TurnField>
      <Help>{chosen.help}</Help>
      <FieldRow label="Size" fill>
        <Select<CreatureSize> label="Size" value={draft.size} options={SIZE_OPTIONS} onChange={(size) => set({ size })} />
      </FieldRow>
      {draft.what === "creature" ? (
        <>
          <FieldRow label="HP">
            <NumberField label="HP" value={draft.hp ?? undefined} min={1} max={100_000} nullable onCommit={(hp) => set({ hp })} onPending={pending("hp")} />
          </FieldRow>
          {draft.block ? <Help>{blockHpHelp(draft.block.view)}</Help> : null}
          <FieldRow label="AC" hint="Optional">
            <NumberField label="AC" value={draft.ac ?? undefined} min={0} max={100} nullable onCommit={(ac) => set({ ac })} onPending={pending("ac")} />
          </FieldRow>
        </>
      ) : null}
      <ImageField
        about={formId}
        value={draft.image ?? undefined}
        onChange={(image) => set({ image })}
        shape={draft.what === "effect" ? "square" : "circle"}
        aspect={1}
        canEdit
        ring={theme.color.ally}
        initials={initials(draft.name || "?")}
      />
      <ErrorText>{error}</ErrorText>
      <LeaveRow
        leave={leave}
        main={
          <Main busy={waiting} busyWords="Adding" disabled={!placement?.ok} aria-describedby="companion-where" onClick={add}>
            Add and place
          </Main>
        }
      />
      {where ? <Help id="companion-where">{where}</Help> : null}
      {choosing ? <ChooseBlockDialog character={character} name={draft.name} onChoose={choose} onClose={() => setChoosing(false)} /> : null}
    </div>
  );
}

/**
 * The add form's Stat block field (6.3), its label above it as Turn's is,
 * so a long name shortens rather than widening the form: "Choose a stat
 * block" with none, else its name, its source, Change, Remove and what the
 * companion takes from it besides the form's own fields.
 */
function BlockField(props: {
  character: Character;
  chosen: ChosenBlock | null;
  gone: boolean;
  changeRef: RefObject<HTMLButtonElement | null>;
  onChoose(): void;
  onRemove(): void;
}) {
  const { chosen } = props;
  return (
    // A character's name of any length, unbroken too, wraps in the help line rather than run out of the form.
    <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: theme.space(1), fontSize: theme.font.body14, overflowWrap: "anywhere" }}>
      <span>Stat block</span>
      {chosen ? (
        <>
          <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: theme.space(2) }}>
            <strong style={{ minWidth: 0, overflowWrap: "anywhere" }}>{chosen.view.name}</strong>
            <Tag tone="muted" cut={SOURCE_TAG_PX}>
              {chosen.source === "srd" ? "SRD" : whose(props.character.name)}
            </Tag>
          </div>
          <Help style={{ overflowWrap: "anywhere" }}>{fromTheBlock(chosen.view)}</Help>
          <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "space-between", gap: GAPS.group }}>
            <Act ref={props.changeRef} onClick={props.onChoose}>
              Change…
            </Act>
            {/* Only the choice goes, and the stat block stays where it was chosen from, so no bin and no red. */}
            <Act onClick={props.onRemove}>Remove</Act>
          </div>
        </>
      ) : (
        <>
          <Acts>
            <Act onClick={props.onChoose}>Choose a stat block…</Act>
          </Acts>
          <Help>{props.gone ? "The chosen stat block was deleted." : `Optional: an SRD creature, one of ${whose(props.character.name)}, or one you paste.`}</Help>
        </>
      )}
    </div>
  );
}

/**
 * The Turn field, its Select under its label at the pane's full width: its
 * choices name the character twice ("On Bree's turn, listed under Bree"),
 * which beside the label would cut off on a phone.
 */
function TurnField(props: { children: ReactNode }) {
  return (
    <label style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: theme.space(1), fontSize: theme.font.body14, color: theme.color.text }}>
      Turn
      {props.children}
    </label>
  );
}

/** A refusal's words as a line of the form. */
function capitalized(text: string): string {
  return text.length > 0 ? text[0]!.toUpperCase() + text.slice(1) : text;
}

/**
 * The Companion section of a companion's token panel, for the DM and its
 * owners (3.6.9): whose it is, what it is and its turn. A player's change
 * of what it is or its turn waits for the server, busy until it answers.
 * Making it an effect waits until it acts on its character's turn, since
 * an effect takes no turn of its own.
 */
export function CompanionSection(props: {
  token: Token;
  access: TokenAccess;
  /** The token panel's fold for this group, which names its character while folded (docs/design/design-v1-token-panel.md 3.5). */
  group: { open: boolean; onToggle(): void };
}) {
  const { token, access } = props;
  const shown = useModule("companions");
  const companion = token.companion;
  const characters = useRoomView((s) => s.view?.characters);
  const blockId = "inline" in token.actor ? token.actor.inline.blockId : undefined;
  const stored = useRoomView((s) => (blockId !== undefined ? s.view?.companionBlocks[blockId] !== undefined : false));
  const relink = useSend();
  const kind = useSend();
  const detach = useSend();
  if (!companion || !access.companion) return null;
  // Hidden on this device, the group's place holds the way back (docs/design/design-v1-features.md 6, the companions home).
  if (!shown) return <HiddenHere home="companions" />;
  const owner = characters?.[companion.of];
  const name = owner?.name ?? "its character";
  const what = companionWhat(token.kind);
  const choices = turnChoices(name, what);
  const chosen = choices.find((c) => c.value === companion.turn) ?? choices[0]!;
  const send = (patch: TokenPatch) => relink.send({ t: "token.update", tokenId: token.id, patch });
  const list = Object.values(characters ?? {})
    .filter((c): c is Character => !!c)
    .sort((a, b) => a.name.localeCompare(b.name));
  // A stored block is its character's, so giving the companion away or letting it go leaves the block behind (docs/design/design-v1-companion-stat-blocks.md 5.5).
  const staysLine = stored ? <Help style={{ overflowWrap: "anywhere" }}>{`Its stat block is ${name}'s and stays with ${name}.`}</Help> : null;
  return (
    // A group as Owners beside it is, which names its character while folded as Owners names its players.
    <Module id="companions">
      <PanelFold title="Companion" icon="companion" fold={props.group} value={name}>
        {access.dm ? (
          <>
            <FieldRow label="Belongs to" fill>
              <Select<string>
                label="Belongs to"
                value={companion.of}
                disabled={relink.waiting}
                options={list.map((c) => ({ value: c.id, label: c.name }))}
                onChange={(of) => send(linkPatch(companion, { of }))}
              />
            </FieldRow>
            {staysLine}
          </>
        ) : (
          <Help>
            Belongs to {name}. Whoever plays {name} controls it.
          </Help>
        )}
        <FieldRow label="It is" fixed>
          <ChooseOne<CompanionWhat>
            label="What it is"
            value={what}
            disabled={kind.waiting}
            choices={WHAT_OPTIONS.map((o) => (o.value === "effect" && companion.turn === "own" ? { ...o, disabled: true } : o))}
            onChange={(next) => next !== what && kind.send({ t: "token.update", tokenId: token.id, patch: { kind: next === "effect" ? "object" : "npc" } })}
          />
        </FieldRow>
        {companion.turn === "own" ? <Help>Choose one of {name}'s turns first.</Help> : null}
        <TurnField>
          <Select<CompanionTurn> label="Turn" value={chosen.value} disabled={relink.waiting} options={choices} onChange={(turn) => send(linkPatch(companion, { turn }))} />
        </TurnField>
        <Help>{chosen.help}</Help>
        {relink.waiting || kind.waiting ? (
          <span style={{ display: "inline-flex", alignItems: "center", gap: theme.space(1), color: theme.color.textMuted, fontSize: theme.font.small }}>
            <Spinner label="Saving" /> Saving…
          </span>
        ) : null}
        {access.dm ? (
          <>
            <Acts>
              <Act busy={detach.waiting} busyWords="Saving" onClick={() => detach.send({ t: "token.update", tokenId: token.id, patch: { companion: null } })}>
                Stop being a companion
              </Act>
            </Acts>
            {staysLine}
          </>
        ) : null}
      </PanelFold>
    </Module>
  );
}

const mayBecomeCompanion = (token: Token): boolean => token.kind !== "pc" && !token.companion && !("ref" in token.actor);

const makeStops =
  (tokenId: string): Stops =>
  (s) => {
    const token = s.view?.tokens[tokenId];
    return seatStops(s) ?? creatureStops({ tokenId })(s) ?? (token && !mayBecomeCompanion(token) ? "It was changed meanwhile and can't become one." : null);
  };

/** The empty choice "Belongs to" starts at, which no character id can be. */
const NO_CHARACTER = "";

/**
 * The DM's "Make a companion" in Token settings, on any token that is not
 * a PC, has stats of its own and is not yet a companion (3.6.9): it opens
 * whose it is and its turn in place, with no character chosen and the turn
 * listed under its character (docs/design/design-v1-token-panel.md 3.8), and
 * sends nothing until its own button, which waits for a character. Cancel
 * starts the form again from there. The one update also gives a hostile
 * token the ally ring.
 */
export function MakeCompanion(props: { token: Token }) {
  const { token } = props;
  const shown = useModule("companions");
  const characters = useRoomView((s) => s.view?.characters);
  const [open, setOpen] = useState(false);
  const list = Object.values(characters ?? {})
    .filter((c): c is Character => !!c)
    .sort((a, b) => a.name.localeCompare(b.name));
  const [of, setOf] = useState<string>(NO_CHARACTER);
  const [turn, setTurn] = useState<CompanionTurn>("shared");
  const make = useSend();
  /*
   * The opener and the form take each other's place, so focus moves with
   * them: into the form's first field on opening, back to the opener on
   * Cancel. Done, the token is a companion and all of this goes, so focus
   * moves to its section's label.
   */
  const opener = useRef<HTMLButtonElement>(null);
  const form = useRef<HTMLDivElement>(null);
  const focusOpener = useRef(false);
  useEffect(() => {
    if (open) (form.current?.querySelector<HTMLElement>("select") ?? form.current)?.focus();
    else if (focusOpener.current) opener.current?.focus();
    focusOpener.current = false;
  }, [open]);
  const guard = useSwapGuard(open ? "form" : "opener");
  // A companion has stats of its own, so a token that reads a character's cannot be one.
  const cannot = !mayBecomeCompanion(token);
  const cancel = () => {
    focusOpener.current = true;
    setOpen(false);
    setOf(NO_CHARACTER);
    setTurn("shared");
  };
  // Only its button sends the choices, so a sheet's swipe springs back while the form shows them changed (docs/design/design-v1-sheet-swipe.md 4.5), and every other way out asks.
  const leaving = useLeaveAsk({ unsaved: shown && open && !cannot && list.length > 0 && !make.waiting && (of !== NO_CHARACTER || turn !== "shared"), about: aboutOf(token.id, of, turn), leave: cancel, of: `${token.name} as a companion`, stops: makeStops(token.id) });
  // Companions hidden on this device takes Make a companion with it (docs/design/design-v1-features.md 3).
  if (cannot || !shown) return null;
  // One box around whichever stands, since the second tap of a double tap on the opener lands on the form's first field.
  const box = (inside: ReactNode) => (
    <div {...guard} {...partMark("companions")}>
      {inside}
    </div>
  );
  if (!open) {
    return box(
      <Acts>
        <Act ref={opener} onClick={() => setOpen(true)}>
          Make a companion…
        </Act>
      </Acts>,
    );
  }
  if (list.length === 0) {
    return box(
      <div ref={form} tabIndex={-1}>
        <Help>A companion belongs to a character. Make a character first.</Help>
      </div>,
    );
  }
  const character = list.find((c) => c.id === of);
  const choices = turnChoices(character?.name ?? "its character", companionWhat(token.kind));
  const chosen = choices.find((c) => c.value === turn) ?? choices[0]!;
  const confirm = () => {
    if (!character) return;
    make.send({ t: "token.update", tokenId: token.id, patch: makeCompanionPatch(token, character.id, chosen.value) });
    // To Token settings' fold, the group the form sits in.
    handFocusOn(form.current?.closest<HTMLElement>(GROUP_BOX), [FOLD_LINE]);
  };
  return box(
    <div ref={form} style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: theme.space(2) }}>
      <FieldRow label="Belongs to" fill>
        <Select<string>
          label="Belongs to"
          value={character ? character.id : NO_CHARACTER}
          options={[...(character ? [] : [{ value: NO_CHARACTER, label: "Choose a character" }]), ...list.map((c) => ({ value: c.id, label: c.name }))]}
          onChange={setOf}
        />
      </FieldRow>
      <TurnField>
        <Select<CompanionTurn> label="Turn" value={chosen.value} options={choices} onChange={setTurn} />
      </TurnField>
      <Help>{chosen.help}</Help>
      <LeaveRow
        leave={leaving}
        main={
          <Main busy={make.waiting} busyWords="Saving" disabled={!character} onClick={confirm}>
            Make a companion
          </Main>
        }
      />
    </div>,
  );
}

/** The Owners section's line for a companion, whose owners are its character's (3.6.9). */
export function CompanionOwners(props: { token: Token }) {
  const characters = useRoomView((s) => s.view?.characters);
  const members = useRoomView((s) => s.view?.members);
  const companion = props.token.companion;
  if (!companion) return null;
  const character = characters?.[companion.of];
  const players = (character?.ownerIds ?? []).map((id) => members?.[id]?.name).filter(Boolean);
  const name = character?.name ?? "its character";
  return (
    <Help>
      Played by whoever plays {name}: {players.length > 0 ? players.join(", ") : "no one yet"}.
    </Help>
  );
}

/**
 * Whether a token's HP follows the party's rule rather than its own
 * setting (shared/project.ts hpAccess), so "Players see HP as" reads so in
 * place of the Select: a token of one of the party's characters that shows
 * its name, and a creature companion a player plays
 * (docs/design/design-v1-combat-flow.md 3.6.5).
 */
export function followsPartyHp(view: Parameters<typeof playersToken>[0] | null | undefined, token: Token): boolean {
  if (!view) return false;
  return hpSettingIdle(view, token) || (token.companion !== undefined && token.kind !== "object" && playersToken(view, token));
}
