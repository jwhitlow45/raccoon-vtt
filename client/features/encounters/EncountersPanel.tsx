import { pointerWords } from "../../lib/pointerWords.ts";
import { useCallback, useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type MouseEvent, type RefObject } from "react";
import { useStore } from "zustand";
import type { CustomMonster, PartyGroup, SavedEncounter, SavedEncounterMonster } from "#shared/model.ts";
import { LIMITS } from "#shared/limits.ts";
import { MAX_ENCOUNTER_CREATURES, MAX_ENCOUNTER_KINDS, savedEncounterInputSchema } from "#shared/protocol.ts";
import type { StatBlockMonster } from "#shared/srd/monsters.ts";
import { usePanelHeader, type PanelClose, type PanelProps } from "../panels.ts";
import { Empty } from "../../components/Empty.tsx";
import { ErrorText } from "../../components/Field.tsx";
import { Icon } from "../../components/Icon.tsx";
import { aboutOf, Act, ActionRow, Acts, Fold, Foot, GoRow, Line, Main, Part, Parts, Remove, Step, TickBox, Together, TurnOn, TypeAlone } from "../../components/kinds/index.ts";
import { Loading } from "../../components/Loading.tsx";
import { Notice } from "../../components/Notice.tsx";
import { Help } from "../../components/Panel.tsx";
import { Row } from "../../components/Row.tsx";
import { usePressGuard } from "../../components/rowsInPlace.ts";
import { VISUALLY_HIDDEN } from "../../lib/a11y.ts";
import { questionSlot } from "../../lib/drafts.ts";
import { canFocus, focusThere } from "../../lib/opener.ts";
import { nearInScrollBox } from "../../lib/reveal.ts";
import { useSaid } from "../../lib/said.ts";
import { useFolds } from "../../lib/folds.ts";
import { useUnsavedInput, useUnsavedSince } from "../../lib/sheetSwipe.ts";
import { theme } from "../../lib/theme.ts";
import { useRoomScope, useScoped } from "../../state/scope.ts";
import { fightAhead } from "../../state/store.ts";
import type { RoomView } from "../../state/types.ts";
import { useRoomActions, useRoomStore, useRoomUi, useRoomView } from "../../state/view.ts";
import { draftsEdits, isGone, settleEdit, type SaveHow } from "../edits/kept.ts";
import { encounterParts, idOf, madeParts, type MakeOp } from "../edits/parts.ts";
import { useEdits } from "../edits/useEdits.ts";
import { useFightAhead } from "../encounter/hooks.ts";
import { wholeWords } from "../encounter/rowBuild.ts";
import { viewOf } from "../monsters/draft.ts";
import type { Placed } from "../placing/placers.ts";
import { clearMiddle, howStarted } from "../placing/start.ts";
import type { Point } from "../tokens/factory.ts";
import { focusPlaced, startPlacing, stopPlacing, type Pending } from "../tokens/placement.ts";
import { lairHelp } from "../tokens/factory.ts";
import { useMonsterFilters } from "../tokens/filterState.ts";
import { filterChips, filterCount } from "../tokens/monsterFilters.ts";
import { MonsterFilterBar } from "../tokens/MonsterFilters.tsx";
import { monsterMatcher } from "../tokens/monsterSearch.ts";
import { budgetWords, DIFFICULTY_LABEL, difficultyOf, encounterXp, footWords, partyBudgets, partyFromCharacters, partyWords, xpText, type Party } from "./budget.ts";
import { BudgetView } from "./Budget.tsx";
import { dropPlan, placeDrop, planTokens, type DropOptions, type DropPlan } from "./drop.ts";
import {
  addedWords,
  addMonster,
  countOf,
  creatureCount,
  encounterInput,
  encounterPatch,
  lineKey,
  lineXp,
  monsterXps,
  resolveLine,
  roomLeft,
  setCount,
  setLair,
  type Draft,
  type MonsterRef,
} from "./draft.ts";
import { editDraft, elsewhereWords, hasChanges, savedAs, saveLabel, savePressed } from "./editing.ts";
import { encounterFoldsSlot } from "./folds.ts";
import { holdInPane } from "./holdInPane.ts";
import { changeKept, choosePlacing, openKept, savedKept } from "./keep.ts";
import { keptEncounterSlot, leaveKept, type OpenEncounter, type PlaceChoices } from "./kept.ts";
import { useSrdMonsters, type SrdList } from "./useSrd.ts";
import { SrdLoadFailed } from "../monsters/SrdLoadFailed.tsx";
import { useGoneFocus } from "../../components/movedFocus.ts";
import { PartyEditor } from "./PartyEditor.tsx";
import { useRows, type Likeness } from "./rows.ts";

/**
 * The DM's encounter builder (features section 10, v1): fights built ahead
 * from the SRD 5.2.1 monsters and the room's own, each with a count, weighed
 * against the party's 2024 XP budget, and saved in the room for later.
 * Players never receive a saved encounter (design 7.3), only the tokens it
 * places.
 */

/** The same line when it holds the same, and else when it is of the same monster, whose count another device changed. */
const SAME_LINE: Likeness<SavedEncounterMonster> = [(m) => `${m.count} ${lineKey(m)}`, lineKey];

/** Search results shown at once. More than this and the DM types more or filters. */
const MAX_RESULTS = 30;

export default function EncountersPanel(props: PanelProps) {
  const srd = useSrdMonsters();
  const kept = useScoped(keptEncounterSlot);
  const room = useRoomStore();
  const open = useStore(kept.store, (s) => s.open);
  return (
    // The panel keeps the scrollbar's room, or a fold that makes the page taller than the panel would move everything to the side (globals.css).
    <div data-holds-scrollbar="">
      {open ? <Builder key={open.key} open={open} srd={srd} close={props.close} /> : <EncounterList srd={srd} onOpen={(id) => openKept(kept, room, id)} />}
    </div>
  );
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
    <Part>
      <Together>
        {/* The editor's openers carry ids, so Back finds the one pressed even after a save renames its row and moves it in the list (features/panels.ts useSubpageFocus). */}
        <Acts>
          <Act onClick={() => props.onOpen(null)} disabled={full} data-opener="encounter-new">
            New encounter…
          </Act>
        </Acts>
        {full ? <Help>This room holds at most {LIMITS.savedEncountersPerRoom} encounters. Delete one to build another.</Help> : null}
      </Together>
      {list.length === 0 ? (
        <Empty>
          Build a fight ahead from the SRD monsters and this room's own, see it against the party's XP budget, and place it on any map when the time comes. Players never see these, only the tokens placed.
        </Empty>
      ) : null}
      <SrdStatus srd={props.srd} />
      {list.length > 0 ? (
        <ul style={ROWS}>
          {list.map((e) => (
            <li key={e.id}>
              <GoRow onClick={() => props.onOpen(e.id)} detail={summary(e, props.srd, monsters, party.groups)} opener={`encounter-${e.id}`}>
                {e.name}
              </GoRow>
            </li>
          ))}
        </ul>
      ) : null}
    </Part>
  );
}

const ROWS: CSSProperties = { listStyle: "none", margin: 0, padding: 0, display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: theme.space(2) };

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

/** Every face of the two buttons in the editor's foot, so neither changes its width as the solid look moves between them. */
const SAVE_FACES = [{ words: "Save" }, { words: "Saved" }] as const;
const PLACE_FACES = [{ words: "Place on the map", players: "show" }, { words: "Place on the map" }] as const;

/**
 * The editor of the encounter kept open (kept.ts). Its foot says what the
 * monsters cost and has the two steps, Save and then Place on the map: the
 * one whose turn it is stands solid. Exported for its test.
 */
export function Builder(props: { open: OpenEncounter; srd: SrdList; close: PanelClose }) {
  const actions = useRoomActions();
  const ui = useRoomUi();
  const edits = useEdits();
  const kept = useScoped(keptEncounterSlot);
  const room = useRoomStore();
  const { id, editing, draft: key } = props.open;
  const { draft } = editing;
  const saved = savedAs(editing);
  const monsters = useRoomMonsters();
  const roomParty = useDefaultParty();
  const [error, setError] = useState<string | null>(null);
  const [leaving, setLeaving] = useState(false);
  const fold = useFolds(encounterFoldsSlot);
  const spacer = useRef<HTMLDivElement>(null);
  const placing = usePlacing({ draft, srd: props.srd, close: props.close, choices: props.open.choices });

  const resolve = (m: SavedEncounterMonster) => resolveLine(m, props.srd.byId, monsters);
  const party: Party = draft.party === null ? roomParty : { groups: draft.party, unleveled: [] };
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

  /** `next` is made from the draft as it is by then, since a number still being typed is sent as its field leaves the page. */
  const edit = (next: (draft: Draft) => Draft) => {
    changeKept(kept, (e) => editDraft(e, next(e.draft)));
    setError(null);
    setLeaving(false);
  };

  const save = () => {
    if (!named) return;
    // Saving answers the back button's question, so it stops asking until the next tap on it.
    setLeaving(false);
    // The page keeps the encounter with its panel shut, so what is shown there is asked of the page.
    const here = () => kept.store.getState().open?.draft === key;
    const how: SaveHow = {
      draft: key,
      shows: here,
      onEnd: (end) => {
        if (end.kind !== "unsaved" || !here()) return false;
        // Its own words say what someone else changed, and that it was deleted.
        const now = edits.host.room.getState().confirmed;
        if (end.edit.why && !(now && isGone(now, end.edit))) ui.notify(end.edit.why, "error");
        return true;
      },
    };
    if (saved && id !== null) {
      const patch = encounterPatch(saved, draft);
      if (!patch) return;
      changeKept(kept, savePressed);
      edits.save({ name: `Encounter ${saved.name}`, target: { t: "savedEncounter.update", encounterId: id }, parts: encounterParts(saved, patch) }, how);
      return;
    }
    // A new one, or one deleted while it was open here, which saving makes again.
    const { asks } = draftsEdits(edits.kept, key);
    const input = encounterInput(asks?.make ? idOf(asks.target) : actions.newId(), draft);
    const checked = savedEncounterInputSchema.safeParse(input);
    if (!checked.success) {
      setError(`This encounter could not be saved: ${checked.error.issues[0]?.message ?? "it is not valid"}.`);
      return;
    }
    const make: MakeOp = { t: "savedEncounter.create", encounter: input };
    edits.save({ name: `Encounter ${input.name}`, ...madeParts(make), make }, how);
    const { out } = draftsEdits(edits.kept, key);
    if (out) savedKept(kept, room, idOf(out.target));
  };

  // The header's back button. With unsaved changes the first tap stays and asks "Discard changes?", the second leaves, and any edit in between disarms it.
  const question = useScoped(questionSlot);
  const stay = useCallback(() => setLeaving(false), []);
  const back = () => {
    if (changed && !leaving) {
      question.put(stay);
      setLeaving(true);
      return;
    }
    const { asks } = draftsEdits(edits.kept, key);
    if (asks) settleEdit(edits.kept, edits.host, asks, "discard");
    leaveKept(kept);
  };

  const lines = useRows(draft.monsters, SAME_LINE, (next) => edit((d) => ({ ...d, monsters: next })));
  const lineIds = lines.rows.map((row) => row.id);
  // Remove brings the next monster's Remove up under the finger.
  const guard = usePressGuard(lineIds);
  const { list, going } = useGoneFocus<HTMLDivElement>(lineIds, '[data-kind="removeIcon"]', 'button[aria-haspopup="dialog"]');

  const label = saveLabel(editing);
  const saveWhy = label === "Saved" ? "Every change is saved." : named ? undefined : "Name it to save it.";
  const budget = footWords(xp.total, xp.unknown, party);

  usePanelHeader({
    title: draft.name.trim() || editing.base?.name || "New encounter",
    parent: "Encounters",
    id: id ?? "new",
    // For an editor the panel opened onto, whose row was not pressed since.
    backTo: id === null ? ["encounter-new"] : [`encounter-${id}`, "encounter-new"],
    onBack: back,
    armed: leaving ? "Discard changes?" : null,
    onStay: stay,
    menu:
      saved && id !== null
        ? { label: "More for this encounter", items: [{ id: "delete", kind: "remove", title: "Delete encounter", about: id }], onPick: () => void (actions.dispatch({ t: "savedEncounter.delete", encounterId: id }) !== null && leaveKept(kept)) }
        : null,
  });

  return (
    <Parts>
      <Part>
        <TypeAlone
          type="text"
          aria-label="Encounter name"
          placeholder="Name: Ambush at the ford"
          maxLength={80}
          value={draft.name}
          enterKeyHint="done"
          onChange={(e) => {
            const name = e.target.value;
            edit((d) => ({ ...d, name }));
          }}
        />
        {news ? <Notice>{news}</Notice> : null}
        {/* The notice's words, spoken from a region that stood empty before them: a status that comes with its words is often not read out. It is not the adding list's region, since one press can change both and each would wipe the other. */}
        <div role="status" style={VISUALLY_HIDDEN}>
          <span key={heard.key}>{heard.text}</span>
        </div>
      </Part>

      <Part title={`Monsters (${creatureCount(draft.monsters)})`} about={draft.monsters.length === 0 ? <Help tapWords>Add monsters below. Each tap adds one more.</Help> : null}>
        {/* With the last line gone, the focus goes on to Filters: in the search field it would bring up a phone's keyboard. */}
        <div ref={list} style={{ display: "contents" }}>
          {draft.monsters.length === 0 ? null : (
            <div {...guard}>
              <Together>
                {lines.rows.map(({ id: line, value: m }, i) => (
                  <MonsterLine
                    key={line}
                    id={line}
                    line={m}
                    view={resolve(m)?.view ?? null}
                    loading={"srdId" in m && !props.srd.list}
                    maxCount={m.count + roomLeft(draft)}
                    onCount={(n) => lines.change(line, (monsters, at) => setCount({ ...draft, monsters }, at, n).monsters)}
                    onLair={(on) => lines.change(line, (monsters, at) => setLair({ ...draft, monsters }, at, on).monsters)}
                    onRemove={() => {
                      going(i);
                      lines.remove(line);
                    }}
                  />
                ))}
              </Together>
            </div>
          )}
          {placing.deleted > 0 ? <Notice>{placing.deleted === 1 ? "1 creature" : `${placing.deleted} creatures`} of a monster deleted from this room will be left out.</Notice> : null}
          <AddMonsters srd={props.srd} monsters={monsters} draft={draft} foot={spacer} onAdd={(next) => edit(() => next)} />
        </div>
      </Part>

      <div>
        <Fold title="Placement" value={placing.words} {...fold("placement")}>
          <Placement placing={placing} choices={props.open.choices} onChoose={(next) => choosePlacing(kept, next)} />
        </Fold>
        <Fold title="Party" value={partyWords(party)} {...fold("party")}>
          <PartyEditor party={draft.party} roomParty={roomParty} onChange={(next) => edit((d) => ({ ...d, party: next }))} />
        </Fold>
        <Fold title="XP budget" value={budgetWords(xp.total, xp.unknown, party)} {...fold("budget")}>
          <BudgetView
            party={party.groups}
            total={xp.total}
            unknown={xp.unknown}
            unknownWhy={missingRoomMonster ? "a monster of this room was deleted since. Remove its line." : "the SRD monsters are still loading."}
          />
          <Help>From the SRD 5.2.1 XP Budget per Character table: each character adds its level's budget, and the monsters' XP from their stat blocks must stay within it.</Help>
        </Fold>
        {/* Room at the end for the scroll that keeps a pressed Add one row still where the content is too short (holdStill.ts). Its height is set there, never by React. In here, since a gap of the page's would open around an empty part, and over the foot, which must end the page to stay where it is. */}
        <div ref={spacer} aria-hidden="true" data-encounter-foot="" />
      </div>

      <Foot
        line={
          error ? (
            <ErrorText>{error}</ErrorText>
          ) : (
            <>
              <strong style={{ color: theme.color.text }}>{xpText(xp.total)}</strong>
              {budget.verdict ? ` · ${budget.verdict}` : null}
              {budget.counted ? <strong style={{ color: theme.color.text, whiteSpace: "nowrap" }}> · {budget.counted}</strong> : null}
              {!named && draft.monsters.length > 0 ? <div>Name it to save it.</div> : null}
            </>
          )
        }
      >
        <ActionRow
          turn={label === "Saved" ? "first" : "second"}
          main={[
            <Main key="place" faces={PLACE_FACES} players={props.open.choices.hidden ? undefined : "show"} title={pointerWords("Place where I tap")} why={placing.why} onClick={placing.atTap}>
              Place on the map
            </Main>,
            <Main key="save" faces={SAVE_FACES} why={saveWhy} onClick={save}>
              {label}
            </Main>,
          ]}
        />
      </Foot>
    </Parts>
  );
}

type Placing = ReturnType<typeof usePlacing>;

/**
 * Placing the encounter on the scene this DM views: around the spot tapped
 * next with the Add token tool, or around the middle of the view at once.
 * It places what the builder shows, saved or not, and one undo takes it all
 * back. `why` says why it can't be placed now.
 */
function usePlacing(props: { draft: Draft; srd: SrdList; close: PanelClose; choices: PlaceChoices }) {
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
    // An earlier Place on the map still waits for its tap, which would place the encounter a second time.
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

  const why = waiting ? "The monsters are still loading." : count === 0 ? "Add monsters to place them." : sceneName === undefined ? "There is no scene to place them on." : undefined;
  return { why, words: `${hidden ? "Hidden" : "Shown"}${options.addToFight ? ", in the fight" : ""}`, fighting, deleted, count, sceneName, atTap, atMiddle };
}

/** How the encounter goes down on the map, and the second way to place it. */
function Placement(props: { placing: Placing; choices: PlaceChoices; onChoose(next: PlaceChoices): void }) {
  const { why, fighting, count, sceneName, atMiddle } = props.placing;
  const { hidden, addToFight } = props.choices;
  return (
    <>
      <Together>
        <TurnOn on={hidden} onChange={(next) => props.onChoose({ hidden: next, addToFight })} help="Reveal them later from their tokens.">
          Hidden from players
        </TurnOn>
        {fighting ? (
          <TurnOn on={addToFight} onChange={(next) => props.onChoose({ hidden, addToFight: next })} help="Each gets a row, grouped with the same monsters for one Initiative value.">
            Add them to the fight
          </TurnOn>
        ) : null}
      </Together>
      <Together>
        <Acts>
          <Act faces={MIDDLE_FACES} players={hidden ? undefined : "show"} why={why} onClick={atMiddle}>
            Place in the middle of the view
          </Act>
        </Acts>
        <Help>
          {why ?? (
            <>
              {count === 1 ? "1 creature goes" : `${count} creatures go`} on {sceneName}, the scene you are viewing, with {count === 1 ? "its monster's image" : "their monsters' images"}. One undo takes {count === 1 ? "it" : "them"} back off the map.
            </>
          )}
        </Help>
      </Together>
    </>
  );
}

const MIDDLE_FACES = [{ words: "Place in the middle of the view", players: "show" }, { words: "Place in the middle of the view" }] as const;

/** A saved encounter's line: its monster, how many, Remove, and In its lair where its block has a lair, or the line is already in it. */
export function MonsterLine(props: {
  /** Its row's name (rows.ts). */
  id: string;
  line: SavedEncounterMonster;
  view: StatBlockMonster | null;
  loading: boolean;
  maxCount: number;
  onCount(n: number): void;
  onLair(on: boolean): void;
  onRemove(): void;
}) {
  const { line, view } = props;
  const name = view ? view.name : props.loading ? "Loading…" : "A monster deleted from this room";
  const lair = view ? lairHelp(view) : null;
  const detail = view ? `CR ${view.cr} · ${xpText(lineXp(line, view))}` : "";
  return (
    <div>
      {/* The number and the bin go under the name together where the name has no room beside them (ENC-LINE-320). */}
      <Line>
        <div style={{ flex: "1 1 96px", minWidth: "min-content", lineHeight: theme.leading.tight }}>
          <div style={{ ...wholeWords(name), fontWeight: theme.weight.strong, color: view ? theme.color.text : theme.color.textMuted }}>{name}</div>
          {detail ? <div style={{ fontSize: theme.font.small, color: theme.color.textMuted }}>{detail}</div> : null}
        </div>
        <div style={{ marginInlineStart: "auto", minWidth: 0 }}>
          <Line>
            <Step label={`How many ${view?.name ?? "of this monster"}`} value={line.count} min={1} max={props.maxCount} onChange={props.onCount} />
            <Remove about={aboutOf(props.id, line)} alone onRemove={props.onRemove}>{`Remove ${view?.name ?? "this monster"}`}</Remove>
          </Line>
        </div>
      </Line>
      {/* As on the Monsters place card (factory.ts lairHelp). A line ticked before its block lost its lair keeps the box that takes it out, and its tick reaches no token (factory.ts monsterToken). */}
      {view && (lair !== null || line.inLair === true) ? (
        <TickBox checked={line.inLair === true} onChange={props.onLair} label="In its lair" help={lair ?? "Its stat block changes nothing in its lair."} />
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
  const [hold] = useState(() => holdInPane(foot));
  // Clearing a filter brings the results up, or others in, where the filter stood. Typing does so too, and takes no press: nobody taps twice to type.
  const guard = usePressGuard([...filterChips(filters).map((c) => c.key), "results"]);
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
    <Together>
      <MonsterFilterBar filters={filters} onChange={setFilters} count={props.srd.list ? (searching ? results.length : own.length + srd.length) : null}>
        <TypeAlone type="search" aria-label="Search monsters to add" placeholder="Add: wolf, cr 1-5" value={query} enterKeyHint="search" onChange={(e) => setQuery(e.target.value)} />
      </MonsterFilterBar>
      <div role="status" style={VISUALLY_HIDDEN}>
        <span key={said.key}>{said.text}</span>
      </div>
      {full ? (
        <div ref={limit} tabIndex={-1}>
          <Help>An encounter holds at most {MAX_ENCOUNTER_CREATURES} creatures.</Help>
        </div>
      ) : null}
      {searching || props.draft.monsters.some((m) => "srdId" in m) ? <SrdStatus srd={props.srd} /> : null}
      {!searching && own.length === 0 ? <Help>Search or filter the 330 SRD monsters and this room's own.</Help> : null}
      <ul {...guard} style={ROWS}>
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
    </Together>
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
      trailing={room ? <span style={{ fontSize: theme.font.small, color: theme.color.textMuted }}>This room</span> : undefined}
    />
  );
}
