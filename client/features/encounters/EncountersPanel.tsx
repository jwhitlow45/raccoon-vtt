import { pointerWords } from "../../lib/pointerWords.ts";
import { Fragment, useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState, type MouseEvent, type RefObject } from "react";
import { useStore } from "zustand";
import type { CustomMonster, PartyGroup, SavedEncounter, SavedEncounterMonster } from "#shared/model.ts";
import { LIMITS } from "#shared/limits.ts";
import { MAX_ENCOUNTER_CREATURES, MAX_ENCOUNTER_KINDS, MAX_PARTY_GROUPS, savedEncounterInputSchema } from "#shared/protocol.ts";
import type { StatBlockMonster } from "#shared/srd/monsters.ts";
import { MAX_LEVEL, MIN_LEVEL } from "#shared/srd/xp-budget.ts";
import { usePanelHeader, type PanelClose, type PanelProps } from "../panels.ts";
import { Button } from "../../components/Button.tsx";
import { Checkbox } from "../../components/Checkbox.tsx";
import { Empty } from "../../components/Empty.tsx";
import { ErrorText, Input, Select } from "../../components/Field.tsx";
import { Icon } from "../../components/Icon.tsx";
import { Loading } from "../../components/Loading.tsx";
import { Notice } from "../../components/Notice.tsx";
import { Help, Section } from "../../components/Panel.tsx";
import { Row } from "../../components/Row.tsx";
import { usePressGuard } from "../../components/rowsInPlace.ts";
import { VISUALLY_HIDDEN } from "../../lib/a11y.ts";
import { canFocus, focusThere } from "../../lib/opener.ts";
import { nearInScrollBox } from "../../lib/reveal.ts";
import { useSaid } from "../../lib/said.ts";
import { useUnsavedInput, useUnsavedSince } from "../../lib/sheetSwipe.ts";
import { theme } from "../../lib/theme.ts";
import { useRoomScope, useScoped } from "../../state/scope.ts";
import { fightAhead } from "../../state/store.ts";
import type { RoomView } from "../../state/types.ts";
import { useRoomActions, useRoomStore, useRoomUi, useRoomView } from "../../state/view.ts";
import { effectiveZoom } from "../device/layout.ts";
import type { AnchorScroller } from "../dice/headerAnchor.ts";
import { useFightAhead } from "../encounter/hooks.ts";
import { viewOf } from "../monsters/draft.ts";
import type { Placed } from "../placing/placers.ts";
import { clearMiddle, howStarted } from "../placing/start.ts";
import type { Point } from "../tokens/factory.ts";
import { focusPlaced, startPlacing, stopPlacing, type Pending } from "../tokens/placement.ts";
import { lairHelp } from "../tokens/factory.ts";
import { useMonsterFilters } from "../tokens/filterState.ts";
import { filterCount } from "../tokens/monsterFilters.ts";
import { MonsterFilterBar } from "../tokens/MonsterFilters.tsx";
import { monsterMatcher } from "../tokens/monsterSearch.ts";
import { RoomBadge } from "../monsters/MonsterList.tsx";
import { ConfirmButton, Stepper } from "../tokens/ui.tsx";
import { DIFFICULTY_LABEL, difficultyOf, encounterXp, partyBudgets, partyFromCharacters, partySize, xpText } from "./budget.ts";
import { BudgetView } from "./Budget.tsx";
import { dropPlan, placeDrop, planTokens, type DropOptions, type DropPlan } from "./drop.ts";
import {
  addedWords,
  addGroup,
  addMonster,
  countOf,
  creatureCount,
  encounterInput,
  encounterPatch,
  lineKey,
  lineXp,
  monsterXps,
  removeLine,
  resolveLine,
  roomLeft,
  setCount,
  setGroup,
  setLair,
  type Draft,
  type MonsterRef,
} from "./draft.ts";
import { editDraft, elsewhereWords, hasChanges, savedAs, saveLabel, savePressed } from "./editing.ts";
import { HoldStill } from "./holdStill.ts";
import { changeKept, choosePlacing, openKept, renameKept, savedKept } from "./keep.ts";
import { keptEncounterSlot, leaveKept, type OpenEncounter, type PlaceChoices } from "./kept.ts";
import { useSrdMonsters, type SrdList } from "./useSrd.ts";
import { SrdLoadFailed } from "../monsters/SrdLoadFailed.tsx";
import { PartyEditor } from "./PartyEditor.tsx";

/**
 * The DM's encounter builder (features section 10, v1): fights built ahead
 * from the SRD 5.2.1 monsters and the room's own, each with a count, weighed
 * against the party's 2024 XP budget, and saved in the room for later.
 * Players never receive a saved encounter (design 7.3), only the tokens it
 * places.
 */

/** Search results shown at once. More than this and the DM types more or filters. */
const MAX_RESULTS = 30;

export default function EncountersPanel(props: PanelProps) {
  const srd = useSrdMonsters();
  const kept = useScoped(keptEncounterSlot);
  const room = useRoomStore();
  const open = useStore(kept.store, (s) => s.open);
  const foot = useRef<HTMLDivElement>(null);
  if (open) {
    return (
      <Fragment key={open.key}>
        <Builder open={open} srd={srd} close={props.close} foot={foot} />
        {/* Room at the editor's foot for the scroll that keeps a pressed Add one row still where the content is too short (holdStill.ts). Its height is set there, never by React. Outside the editor's grid, whose gap an empty row would still take. */}
        <div ref={foot} aria-hidden="true" data-encounter-foot="" />
      </Fragment>
    );
  }
  return <EncounterList srd={srd} onOpen={(id) => openKept(kept, room, id)} />;
}

function useRoomMonsters(): Readonly<Record<string, CustomMonster>> | undefined {
  return useRoomView((s) => s.view?.monsters);
}

/** The party a saved encounter's budget is for: its own, or the room's characters as they are now. */
function useDefaultParty(): ReturnType<typeof partyFromCharacters> {
  const characters = useRoomView((s) => s.view?.characters);
  return useMemo(() => partyFromCharacters(Object.values(characters ?? {})), [characters]);
}

function SrdStatus(props: { srd: SrdList }) {
  if (props.srd.failed) {
    return (
      <SrdLoadFailed what="The SRD monster list" reopen={{ panel: "encounters" }} />
    );
  }
  return props.srd.list ? null : <Loading text="Loading the monsters…" />;
}

function EncounterList(props: { srd: SrdList; onOpen(id: string | null): void }) {
  const saved = useRoomView((s) => s.view?.savedEncounters);
  const monsters = useRoomMonsters();
  const party = useDefaultParty();
  const list = useMemo(() => Object.values(saved ?? {}).sort((a, b) => a.name.localeCompare(b.name)), [saved]);
  const full = list.length >= LIMITS.savedEncountersPerRoom;
  return (
    <div style={{ display: "grid", gap: theme.space(2), fontSize: theme.font.body14 }}>
      {/* The editor's openers carry ids, so Back finds the one pressed even after a save renames its row and moves it in the list (features/panels.ts useSubpageFocus). */}
      <Button variant="primary" size="sm" block icon="plus" onClick={() => props.onOpen(null)} disabled={full} data-opener="encounter-new">
        New encounter
      </Button>
      {full ? <Help>This room holds at most {LIMITS.savedEncountersPerRoom} encounters. Delete one to build another.</Help> : null}
      {list.length === 0 ? (
        <Empty>
          Build a fight ahead from the SRD monsters and this room's own, see it against the party's XP budget, and place it on any map when the time comes. Players never see these, only the tokens placed.
        </Empty>
      ) : null}
      <SrdStatus srd={props.srd} />
      <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "grid", gap: theme.space(1) }}>
        {list.map((e) => (
          <li key={e.id}>
            <Row onClick={() => props.onOpen(e.id)} title={e.name} detail={summary(e, props.srd, monsters, party.groups)} opener={`encounter-${e.id}`} />
          </li>
        ))}
      </ul>
    </div>
  );
}

/** "7 creatures · 1,250 XP · Moderate", once every stat block is at hand. */
function summary(e: SavedEncounter, srd: SrdList, monsters: Readonly<Record<string, CustomMonster>> | undefined, roomParty: PartyGroup[]): string {
  const count = creatureCount(e.monsters);
  const parts = [count === 1 ? "1 creature" : `${count} creatures`];
  const xp = encounterXp(monsterXps(e.monsters, (m) => resolveLine(m, srd.byId, monsters)));
  if (xp.unknown === 0) {
    parts.push(xpText(xp.total));
    const fits = difficultyOf(xp.total, partyBudgets(e.party ?? roomParty));
    if (fits) parts.push(fits === "over" ? "over High" : DIFFICULTY_LABEL[fits]);
  }
  return parts.join(" · ");
}

/** The editor of the encounter kept open (kept.ts). Exported for its test. */
export function Builder(props: { open: OpenEncounter; srd: SrdList; close: PanelClose; foot: RefObject<HTMLDivElement | null> }) {
  const actions = useRoomActions();
  const kept = useScoped(keptEncounterSlot);
  const room = useRoomStore();
  const { id, editing } = props.open;
  const { draft } = editing;
  const saved = savedAs(editing);
  const monsters = useRoomMonsters();
  const roomParty = useDefaultParty();
  const [error, setError] = useState<string | null>(null);
  const [leaving, setLeaving] = useState(false);

  const resolve = (m: SavedEncounterMonster) => resolveLine(m, props.srd.byId, monsters);
  const party = draft.party ?? roomParty.groups;
  const xp = encounterXp(monsterXps(draft.monsters, resolve));
  const missingRoomMonster = draft.monsters.some((m) => "monsterId" in m && !monsters?.[m.monsterId]);
  const changed = hasChanges(editing);
  const news = editing.gone
    ? "This encounter was deleted. Saving makes it again."
    : elsewhereWords(editing, (m) => resolve(m)?.view.name ?? ("srdId" in m ? "a monster" : "a monster deleted from this room"));
  const [heard, say] = useSaid();
  useEffect(() => say(news ?? ""), [say, news]);
  // A sheet's swipe springs back while the editor holds changes, and its Back still asks (docs/design/design-v1-sheet-swipe.md 4.5).
  useUnsavedInput(changed);
  const named = draft.name.trim() !== "";

  const edit = (next: Draft) => {
    changeKept(kept, (e) => editDraft(e, next));
    setError(null);
    setLeaving(false);
  };

  const save = () => {
    if (!named) return;
    // Saving answers the back button's question, so it stops asking until the next tap on it.
    setLeaving(false);
    if (saved && id !== null) {
      const patch = encounterPatch(saved, draft);
      if (!patch) return;
      changeKept(kept, savePressed);
      if (actions.dispatch({ t: "savedEncounter.update", encounterId: id, patch }) === null) setError("This encounter could not be saved.");
      return;
    }
    // A new one, or one deleted while it was open here, which saving makes again.
    const input = encounterInput(actions.newId(), draft);
    const checked = savedEncounterInputSchema.safeParse(input);
    if (!checked.success) {
      setError(`This encounter could not be saved: ${checked.error.issues[0]?.message ?? "it is not valid"}.`);
      return;
    }
    let made = input.id;
    const onRemint = (ids: ReadonlyMap<string, string>) => {
      made = ids.get(made) ?? made;
      renameKept(kept, room, ids);
    };
    if (actions.dispatch({ t: "savedEncounter.create", encounter: input }, { onRemint }) !== null) savedKept(kept, room, made);
    else setError("This encounter could not be saved.");
  };

  // The header's back button. With unsaved changes the first tap stays and asks "Discard changes?", the second leaves, and any edit in between disarms it.
  const back = () => {
    if (changed && !leaving) {
      setLeaving(true);
      return;
    }
    leaveKept(kept);
  };

  // Remove brings the next monster's Remove up under the finger.
  const guard = usePressGuard(draft.monsters.map((_, i) => `${i}`));

  usePanelHeader({
    title: draft.name.trim() || editing.base?.name || "New encounter",
    parent: "Encounters",
    id: id ?? "new",
    // For an editor the panel opened onto, whose row was not pressed since.
    backTo: id === null ? ["encounter-new"] : [`encounter-${id}`, "encounter-new"],
    onBack: back,
    armed: leaving ? "Discard changes?" : null,
  });

  return (
    // One column no wider than the panel, as Section's: an auto column grew to the name field's own width, 20 characters of its font, which Chrome on Linux draws a third wider, so the whole editor ran past a phone's sheet at 320 x 568 at 130% (ENC-LINE-320).
    <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: theme.space(2), fontSize: theme.font.body14 }}>
      <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: theme.space(2) }}>
        <Input
          type="text"
          aria-label="Encounter name"
          placeholder="Name: Ambush at the ford"
          maxLength={80}
          value={draft.name}
          enterKeyHint="done"
          onChange={(e) => edit({ ...draft, name: e.target.value })}
          style={{ flex: "1 1 180px" }}
        />
        <Button variant="primary" size="sm" onClick={save} disabled={!changed || !named} style={{ flex: "none" }}>
          {saveLabel(editing)}
        </Button>
      </div>
      {!named && draft.monsters.length > 0 ? <Help>Name it to save it.</Help> : null}
      {news ? <Notice>{news}</Notice> : null}
      {/* The notice's words, spoken from a region that stood empty before them: a status that comes with its words is often not read out. It is not the adding list's region, since one press can change both and each would wipe the other. */}
      <div role="status" style={VISUALLY_HIDDEN}>
        <span key={heard.key}>{heard.text}</span>
      </div>
      <ErrorText>{error}</ErrorText>

      <Section label={`Monsters (${creatureCount(draft.monsters)})`}>
        {draft.monsters.length === 0 ? <Help tapWords>Add monsters below. Each tap adds one more.</Help> : null}
        <div {...guard} style={{ display: "contents" }}>
          {draft.monsters.map((m, i) => (
            <MonsterLine
              key={`${i}:${lineKey(m)}`}
              line={m}
              view={resolve(m)?.view ?? null}
              loading={"srdId" in m && !props.srd.list}
              room={"monsterId" in m}
              maxCount={m.count + roomLeft(draft)}
              onCount={(n) => edit(setCount(draft, i, n))}
              onLair={(on) => edit(setLair(draft, i, on))}
              onRemove={() => edit(removeLine(draft, i))}
            />
          ))}
        </div>
        <AddMonsters srd={props.srd} monsters={monsters} draft={draft} foot={props.foot} onAdd={edit} />
      </Section>

      <PlaceSection draft={draft} srd={props.srd} close={props.close} choices={props.open.choices} onChoose={(next) => choosePlacing(kept, next)} />

      <Section label="Party">
        <PartyEditor party={draft.party} roomParty={roomParty} onChange={(next) => edit({ ...draft, party: next })} />
      </Section>

      <Section label="XP budget">
        <BudgetView
          party={party}
          total={xp.total}
          unknown={xp.unknown}
          unknownWhy={missingRoomMonster ? "a monster of this room was deleted since. Remove its line." : "the SRD monsters are still loading."}
        />
        <Help>From the SRD 5.2.1 XP Budget per Character table: each character adds its level's budget, and the monsters' XP from their stat blocks must stay within it.</Help>
      </Section>

      {saved && id !== null ? (
        <Section label="Remove">
          <ConfirmButton icon="delete" confirm="Tap again to delete" onConfirm={() => actions.dispatch({ t: "savedEncounter.delete", encounterId: id }) !== null && leaveKept(kept)}>
            Delete encounter
          </ConfirmButton>
        </Section>
      ) : null}
    </div>
  );
}

/**
 * Placing the encounter on the scene this DM views: around the spot tapped
 * next with the Add token tool, or around the middle of the view at once.
 * It places what the builder shows, saved or not, and one undo takes it all
 * back.
 */
function PlaceSection(props: { draft: Draft; srd: SrdList; close: PanelClose; choices: PlaceChoices; onChoose(next: PlaceChoices): void }) {
  const actions = useRoomActions();
  const ui = useRoomUi();
  const scope = useRoomScope();
  const store = useRoomStore();
  const sceneName = useRoomView((s) => (s.sceneId ? s.view?.scenes[s.sceneId]?.name : undefined));
  // A start still waiting for its answer counts, so the creatures join it behind the start.
  const fighting = useFightAhead() !== null;
  const monsters = useRoomMonsters();
  const { hidden, addToFight } = props.choices;
  // Only Place sends the choices, so a sheet's swipe springs back once either changed (docs/design/design-v1-sheet-swipe.md 4.5).
  // A side panel stays open after either Place, whose choices went with it and hold nothing any more.
  const restart = useUnsavedSince({ hidden, addToFight });
  const lines = props.draft.monsters;
  const waiting = lines.some((m) => "srdId" in m) && !props.srd.list;
  const deleted = lines.filter((m) => "monsterId" in m && !monsters?.[m.monsterId]).reduce((n, m) => n + m.count, 0);
  const count = creatureCount(lines) - deleted;
  const options: DropOptions = { hidden, addToFight: fighting && addToFight };
  const srdById = props.srd.byId;
  const named = props.draft.name.trim();
  const name = named || "this encounter";

  /** The plan from the room as it is when the tokens go down, so a monster's image set in between is the one placed. */
  const planAt = (room: RoomView, scene: { id: string; bounds: { w: number; h: number } } | undefined, center: Point): DropPlan | null => {
    const view = room.view;
    if (!view || !scene) return null;
    const state = { ...view, encounter: fightAhead(room) };
    return dropPlan({ monsters: lines, resolve: (m) => resolveLine(m, srdById, state.monsters), state, scene, center, options, newId: actions.newId });
  };
  const place = (...at: Parameters<typeof planAt>): Placed => placeDrop(planAt(...at), named || "This encounter", actions);

  const atTap = (e: MouseEvent) => {
    const pending: Pending = {
      kind: "batch",
      what: hidden ? `${name}, hidden` : name,
      place: (world, ctx) => place(ctx.getState(), ctx.scene, world),
      preview: (world, ctx) => {
        const plan = planAt(ctx.getState(), ctx.scene, world);
        return plan ? planTokens(plan) : [];
      },
    };
    startPlacing(scope, ui, pending, howStarted(e));
    restart();
    props.close({ placing: true });
  };

  const atMiddle = (e: MouseEvent<HTMLElement>) => {
    const button = e.currentTarget;
    const s = store.getState();
    const scene = s.sceneId ? s.view?.scenes[s.sceneId] : undefined;
    if (!scene) return;
    // An earlier Place where I tap still waits for its tap, which would place the encounter a second time.
    stopPlacing(scope, ui, { restore: false });
    const out = place(s, scene, clearMiddle(scope, scene.bounds));
    if (out.placed === null) {
      if (out.why !== null) ui.notify(out.why);
      return;
    }
    ui.select(out.placed, { opens: true });
    restart();
    props.close();
    // A phone's sheet took this button with it, so focus goes to what was placed. The side panel stays, and focus with it.
    setTimeout(() => {
      if (!canFocus(button)) focusPlaced(scope);
    }, 0);
  };

  const ready = count > 0 && !waiting && sceneName !== undefined;
  return (
    <Section label="Placement">
      {count === 0 && !waiting ? <Help>Add monsters to place them.</Help> : null}
      {waiting ? <Loading text="Loading the monsters…" /> : null}
      {deleted > 0 ? <Notice>{deleted === 1 ? "1 creature" : `${deleted} creatures`} of a monster deleted from this room will be left out.</Notice> : null}
      <div>
        <Checkbox checked={hidden} onChange={(next) => props.onChoose({ hidden: next, addToFight })} label="Hidden from players" help="Reveal them later from their tokens." />
        {fighting ? <Checkbox checked={addToFight} onChange={(next) => props.onChoose({ hidden, addToFight: next })} label="Add them to the fight" help="Each gets a row, grouped with the same monsters for one Initiative value." /> : null}
      </div>
      {/* One above the other: side by side, the longer label runs past a 360 px side panel. */}
      <div style={{ display: "grid", gap: theme.space(2) }}>
        <Button variant="primary" size="sm" disabled={!ready} onClick={atTap}>
          {pointerWords("Place where I tap")}
        </Button>
        <Button size="sm" disabled={!ready} onClick={atMiddle}>
          Place in the middle of the view
        </Button>
      </div>
      {ready ? (
        <Help>
          {count === 1 ? "1 creature goes" : `${count} creatures go`} on {sceneName}, the scene you are viewing, with {count === 1 ? "its monster's image" : "their monsters' images"}. One undo takes {count === 1 ? "it" : "them"} back off the map.
        </Help>
      ) : null}
    </Section>
  );
}

/** A saved encounter's line: its monster, how many, Remove, and In its lair where its block has a lair, or the line is already in it. */
export function MonsterLine(props: {
  line: SavedEncounterMonster;
  view: StatBlockMonster | null;
  loading: boolean;
  room: boolean;
  maxCount: number;
  onCount(n: number): void;
  onLair(on: boolean): void;
  onRemove(): void;
}) {
  const { line, view } = props;
  const name = view ? view.name : props.loading ? "Loading…" : "A monster deleted from this room";
  const lair = view ? lairHelp(view) : null;
  return (
    <div
      style={{
        display: "grid",
        gap: theme.space(1),
        padding: `${theme.space(2)}px ${theme.space(3)}px`,
        borderRadius: theme.radius.md,
        border: `${theme.line.border}px solid ${theme.color.border}`,
        background: theme.color.surfaceRaised,
      }}
    >
      {/* The name takes the room it needs, and where "This room" and the CR do not fit beside it they go on the next line together, the CR under the tag where even they do not fit side by side. Kept on one line, they ran past the sheet at 320 x 568 at 130% (ENC-LINE-320). */}
      <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", columnGap: theme.space(2), rowGap: theme.space(1) }}>
        <span style={{ flex: "1 1 auto", minWidth: 0, overflowWrap: "anywhere", fontSize: theme.font.input, fontWeight: theme.weight.strong, color: view ? theme.color.text : theme.color.textMuted }}>{name}</span>
        {props.room || view ? (
          <span style={{ display: "flex", flexWrap: "wrap", alignItems: "center", columnGap: theme.space(2), rowGap: theme.space(1), minWidth: 0 }}>
            {props.room ? <RoomBadge /> : null}
            {view ? (
              <span style={{ fontSize: theme.font.small, color: theme.color.textMuted, whiteSpace: "nowrap" }}>
                CR {view.cr} · {xpText(lineXp(line, view))} each
              </span>
            ) : null}
          </span>
        ) : null}
      </div>
      <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: theme.space(2) }}>
        <Stepper label={`How many ${view?.name ?? "of this monster"}`} value={line.count} step={1} min={1} max={props.maxCount} onChange={props.onCount} />
        <span style={{ flex: 1 }} />
        <Button variant="danger" size="sm" onClick={props.onRemove} aria-label={`Remove ${view?.name ?? "this monster"}`} title={`Remove ${view?.name ?? "this monster"}`}>
          Remove
        </Button>
      </div>
      {/* As on the Monsters place card (factory.ts lairHelp). A line ticked before its block lost its lair keeps the box that takes it out, and its tick reaches no token (factory.ts monsterToken). */}
      {view && (lair !== null || line.inLair === true) ? (
        <Checkbox checked={line.inLair === true} onChange={props.onLair} label="In its lair" help={lair ?? "Its stat block changes nothing in its lair."} />
      ) : null}
    </div>
  );
}

type Candidate = { key: string; ref: MonsterRef; view: StatBlockMonster; room: boolean };

/** The search and its results, each adding one of its monster. `foot` is the spacer at the editor's end, and `onAdd` hears the draft a press made. */
export function AddMonsters(props: { srd: SrdList; monsters: Readonly<Record<string, CustomMonster>> | undefined; draft: Draft; foot: RefObject<HTMLDivElement | null>; onAdd(next: Draft): void }) {
  const [query, setQuery] = useState("");
  const deferred = useDeferredValue(query.trim());
  const { filters, setFilters } = useMonsterFilters();
  const deferredFilters = useDeferredValue(filters);
  // With neither a search nor a filter, the list offers only the room's own rather than the first 30 of 330.
  const searching = deferred !== "" || filterCount(deferredFilters) > 0;
  const own = useMemo(
    () =>
      Object.values(props.monsters ?? {})
        .sort((a, b) => a.name.localeCompare(b.name))
        .map((m): Candidate => ({ key: `room:${m.id}`, ref: { monsterId: m.id }, view: viewOf(m), room: true })),
    [props.monsters],
  );
  const srd = useMemo(() => (props.srd.list ?? []).map((m): Candidate => ({ key: `srd:${m.srdId}`, ref: { srdId: m.srdId }, view: m, room: false })), [props.srd.list]);
  const results = useMemo(() => {
    if (!searching) return own;
    const matches = monsterMatcher(deferred, deferredFilters);
    return [...own, ...srd].filter((c) => matches(c.view));
  }, [own, srd, deferred, deferredFilters, searching]);
  const full = roomLeft(props.draft) <= 0;
  const kindsFull = props.draft.monsters.length >= MAX_ENCOUNTER_KINDS;

  const [said, say] = useSaid();
  const { foot } = props;
  const [hold] = useState(
    () =>
      new HoldStill<HTMLElement>({
        top: (row) => row.getBoundingClientRect().top,
        scroller: (row) => row.closest<HTMLElement>("[data-pane-body]") as (HTMLElement & AnchorScroller) | null,
        zoom: (scroller) => effectiveZoom(scroller as unknown as HTMLElement),
        spacer: (px) => {
          if (foot.current) foot.current.style.height = `${px}px`;
        },
      }),
  );
  const limit = useRef<HTMLDivElement>(null);
  const toLimit = useRef(false);
  const add = (c: Candidate, row: HTMLElement) => {
    const next = addMonster(props.draft, c.ref);
    const focused = document.activeElement === row;
    const added = hold.press(row, () => {
      props.onAdd(next);
      return next !== props.draft;
    });
    if (!added) return;
    say(addedWords(props.draft, next, c.ref, c.view.name));
    toLimit.current = focused && roomLeft(next) <= 0;
  };
  useLayoutEffect(() => {
    hold.settle();
    if (!toLimit.current) return;
    toLimit.current = false;
    // The press that filled the encounter turned its own row off, and focus left on it would fall to the page. The line is no text field, so a phone's keyboard stays shut.
    if (!limit.current) return;
    nearInScrollBox(limit.current);
    focusThere(limit.current);
  }, [hold, props.draft]);
  useLayoutEffect(() => hold.letGo(), [hold, query, filters]);
  useLayoutEffect(() => () => hold.unmount(), [hold]);

  return (
    <div style={{ display: "grid", gap: theme.space(2), marginTop: theme.space(1) }}>
      <MonsterFilterBar filters={filters} onChange={setFilters} count={props.srd.list ? (searching ? results.length : own.length + srd.length) : null}>
        <Input
          type="search"
          aria-label="Search monsters to add"
          placeholder="Add: goblin, cr 1-5"
          value={query}
          enterKeyHint="search"
          onChange={(e) => setQuery(e.target.value)}
          style={{ flex: 1, width: "100%" }}
        />
      </MonsterFilterBar>
      <div role="status" style={VISUALLY_HIDDEN}>
        <span key={said.key}>{said.text}</span>
      </div>
      {full ? (
        <div ref={limit} tabIndex={-1}>
          <Help>An encounter holds at most {MAX_ENCOUNTER_CREATURES} creatures.</Help>
        </div>
      ) : null}
      {searching ? <SrdStatus srd={props.srd} /> : null}
      {!searching && own.length === 0 ? <Help>Search or filter the 330 SRD monsters and this room's own.</Help> : null}
      <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "grid", gap: theme.space(1) }}>
        {results.slice(0, MAX_RESULTS).map((c) => {
          const has = props.draft.monsters.some((m) => ("srdId" in c.ref ? "srdId" in m && m.srdId === c.ref.srdId : "monsterId" in m && m.monsterId === c.ref.monsterId) && !m.inLair);
          const blocked = full || (kindsFull && !has);
          return (
            <li key={c.key}>
              <AddRow candidate={c} count={countOf(props.draft, c.ref)} disabled={blocked} onAdd={add} />
            </li>
          );
        })}
      </ul>
      {results.length > MAX_RESULTS ? <Help>{results.length - MAX_RESULTS} more. Type more or add a filter to narrow the list.</Help> : null}
      {searching && results.length === 0 && props.srd.list ? (
        <Help>{deferred === "" ? "No monster matches the filters." : filterCount(deferredFilters) > 0 ? `No monster matches “${deferred}” with the filters.` : `No monster matches “${deferred}”.`}</Help>
      ) : null}
      {kindsFull && !full ? <Help>An encounter holds at most {MAX_ENCOUNTER_KINDS} kinds of monster.</Help> : null}
    </div>
  );
}

/** One result. How many the encounter already holds leads its detail, so a narrow row's ellipsis cuts the XP and never the count. */
export function AddRow(props: { candidate: Candidate; count: number; disabled: boolean; onAdd(candidate: Candidate, row: HTMLElement): void }) {
  const { view, room } = props.candidate;
  const row = useRef<HTMLButtonElement>(null);
  return (
    <Row
      ref={row}
      label={`Add one ${view.name}`}
      disabled={props.disabled}
      onClick={() => {
        if (row.current) props.onAdd(props.candidate, row.current);
      }}
      leading={<Icon name="plus" size="sm" />}
      title={view.name}
      // Under the name, as the encounters' own rows give their count and XP: beside it with "This room" they left a phone at 130% no room for the name (ENC-LINE-320).
      detail={`${props.count > 0 ? `×${props.count} · ` : ""}CR ${view.cr} · ${xpText(view.xp)}`}
      trailing={room ? <RoomBadge /> : undefined}
    />
  );
}
