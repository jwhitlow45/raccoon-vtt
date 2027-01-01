import { useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState, type RefObject } from "react";
import { GROUND_FLOOR } from "#shared/reducer/floors.ts";
import type { PartyGroup, Scene } from "#shared/model.ts";
import type { ClientOp } from "#shared/protocol.ts";
import { partyFromCharacters } from "../encounters/budget.ts";
import { PartyEditor } from "../encounters/PartyEditor.tsx";
import { SrdLoadFailed } from "../monsters/SrdLoadFailed.tsx";
import { BODY_PAD, Dialog, DiscardQuestion, PINNED_FOOT } from "../../components/Dialog.tsx";
import { ErrorText } from "../../components/Field.tsx";
import { aboutOf, Act, ActionRow, Leave, Line, Main, Remove, Step, TurnOnInBar } from "../../components/kinds/index.ts";
import { Loading } from "../../components/Loading.tsx";
import { Help, Note } from "../../components/Panel.tsx";
import { fitSlot, grownWithin } from "../../canvas/fitSlot.ts";
import { uiScale } from "../device/settings.ts";
import { ON_BOARD, theme } from "../../lib/theme.ts";
import { useRoomScope, useScoped, type RoomScope } from "../../state/scope.ts";
import { useReloadHold } from "../../state/reloadHold.ts";
import { useRoomActions, useRoomStore, useRoomUi, useRoomView } from "../../state/view.ts";
import { DiscardFoot } from "../clock/DiscardFoot.tsx";
import { useDiscard } from "../clock/useDiscard.ts";
import { companionsNow, sceneMade, type Left } from "../scenes/arrival.ts";
import { builderScene, cleanName, pickNow, type NewSceneIntent, type SceneInput } from "../scenes/create.ts";
import { floorAddRefusal, floorCreateOf, type FloorTarget } from "../scenes/floorSource.ts";
import { CHECK_MS } from "../uvtt/rules.ts";
import { EndRow } from "../dm/EndRow.tsx";
import { Choice, Choices as ChoiceRows, LimitLine } from "./Choices.tsx";
import type { RoomEdit } from "./edits.ts";
import { closePreviews, preview, warmPreviews, type Preview } from "./client.ts";
import { counted, drawable, editedRooms, editsStep, flowStep, lastAnswered, readiness, startEdits, startFlow, type EditsEvent, type EditsState, type Flow, type FlowEvent } from "./flow.ts";
import { keyOverfills } from "./keyHold.ts";
import type { KeyInput, KeyStock } from "./keyPage.ts";
import { LookCloser } from "./LookCloser.tsx";
import { SCENE_PLACEHOLDER, withIds } from "./ops.ts";
import { roomBox } from "./marks.ts";
import { DungeonPreview, topCornerFits, type Drawn } from "./Preview.tsx";
import { RoomPanel } from "./RoomPanel.tsx";
import {
  bandFollows,
  followedBand,
  keptSize,
  loadChoices,
  monstersHeld,
  partyBand,
  partyLevel,
  restocked,
  rowChanged,
  saveChoices,
  settingsOf,
  sideCap,
  sidesOf,
  startChoices,
  stockedShare,
  stockOf,
  withSize,
  type Choices,
} from "./remembered.ts";
import { overLimitBy, stockKey, stockRequest, tokensLeftNow, useStockSource, useTokensLeft } from "./stockSource.ts";
import { formatSeed, newSeed, parseSeed } from "./seed.ts";
import { CHOICE_NAMES, isHexGrid, MIN_SIDE, type DungeonSettings, type GridKind, type SizeChoice, type StockChoices } from "./settings.ts";
import { sendDungeon, warmOpChecks, type SendRoom } from "./send.ts";
import {
  bandLines,
  BRING_BACK,
  DROP_EDITS,
  EDIT_OVER_WALLS,
  EDIT_ROOMS,
  editedLine,
  EDITS_DROPPED,
  entranceSide,
  FIT_NONE,
  FIT_NONE_HEX,
  fitLine,
  floorKeyName,
  floorOutcomeText,
  floorTitle,
  lightLine,
  LONGEST_STATUS,
  MAKE_FLOOR,
  MAKE_SCENE,
  makingLine,
  MAKING_FLOOR,
  MONSTERS_LOADING,
  fogLine,
  NOT_MADE,
  outcomeText,
  PICTURE_FAILED,
  previewName,
  sizeLine,
  startScene,
  statusLine,
  TOO_MANY_HEX,
  WAITING,
} from "./words.ts";

/** A change of choice or seed draws a new preview after this much quiet (4.3). */
const QUIET_MS = 150;
/** The entrance room is framed with this many squares round it (D-261102-387). */
const FRAME_MARGIN = 4;
/** From this card width the preview takes the left half (4.7). */
const TWO_COLUMNS_PX = 640;

/** A preview on screen, with the stock it was drawn with, which the key's journal check reads as Make would send it (D-261127-336). */
type Shown = { result: Extract<Preview, { ok: true }>; drawn: Drawn; keyStock: KeyStock | null };
/** What Bring them back restores beside the edits: the choices with their band and stock, the seed as typed, and the edited party (D-261127-219). */
type Before = { choices: Choices; seedText: string; party: PartyGroup[] | null };
type Sending = { answered: number; total: number };

/**
 * Generate a dungeon (docs/design/design-v1-dungeon-generator.md 4.2 to 4.5),
 * opened from New scene's Dungeon form with the form's name, grid and
 * Players see, or from Add a wing (WingDungeonDialog.tsx). The worker plans the dungeon and runs its ops through a
 * scratch room (client.ts `preview`), and the picture is that room, so
 * what shows is what Make sends. Nothing is sent before Make.
 *
 * The seed lives only in this dialog: it is never stored or sent, and the
 * device keeps only the choices (remembered.ts). Make gives every op a
 * fresh id, so a second Make of one preview is a second dungeon.
 *
 * Once Make has sent, closing only hides the dialog. The answers still
 * end in the new scene or a toast, and a DM who went to another scene
 * meanwhile is not pulled back (the import's `movedOn`).
 *
 * Aimed at a floor (docs/design/design-v1-floors.md phase 3, 3.7), it makes
 * a floor just above or below the floor beside, named for the theme: it
 * opens on Custom at that floor's size, leaves the remembered size alone,
 * starts the light as an untouched New scene form starts a generated scene,
 * and sends the key page once the floor's create is taken. Until then no
 * close goes through, the browser's own included, so no op of this device
 * splits the floor's Undo setup step from its key (D-261110-183).
 */
export function GenerateDialog(props: {
  roomId: string;
  name: string;
  /** Where Custom starts: a builder scene's own start, which the Dungeon form has no field for. */
  form: { w: number; h: number };
  intent: NewSceneIntent;
  opener: RefObject<HTMLElement | null>;
  /** `made` when a Make was sent and did not end with no scene: hidden mid-send or after a partial one, the form must not make another. */
  onClose(made: boolean): void;
  /** Make ended complete with the dialog open: whoever opened it opens the scene. `left` is the companions the old scene keeps, read before a check of lost answers could open the new one. */
  onMade(sceneId: string, left: Left | null): void;
  /** Make's ops are out. The promise ends once every answer is in and lost ones are checked, however it went and whether the dialog still stands. */
  onSent?(ended: Promise<unknown>): void;
  /** Make ended complete behind the hidden dialog and its scene opened, which it does only for a DM who did not go elsewhere. */
  onMadeHidden?(): void;
  /** Make a floor here in place of a scene. `form` is then the floor beside's size, and `name` its scene's. */
  floor?: FloorTarget;
  /** The new scene's grid. A hex dungeon is wall lines on hexes (phase 3, section 2). */
  grid?: GridKind;
  /** The view the new scene suggests, where it stands in for an empty scene that suggests one (WingDungeonDialog.tsx). */
  view?: Scene["suggestedView"];
}) {
  const grid: GridKind = props.grid ?? "squares";
  const hex = isHexGrid(grid);
  const actions = useRoomActions();
  const scope = useRoomScope();
  const store = useRoomStore();
  const ui = useRoomUi();
  const frames = useScoped(fitSlot);
  const feetPerCell = useRoomView((s) => s.view?.meta.settings.feetPerCell ?? 5);
  const offline = useRoomView((s) => s.connection !== "open");
  const journal = useRoomView((s) => s.view?.journal);
  const myColor = useRoomView((s) => s.view?.members[s.you?.memberId ?? ""]?.color ?? null);
  /** The DM's tap of Keep it lit. Held until the dialog closes, and a Lit rooms change keeps it (the import's rule). */
  const [keptLit, setKeptLit] = useState(false);
  const [looking, setLooking] = useState(false);
  const [lookFailed, setLookFailed] = useState<string | null>(null);
  // The party the Monsters rows budget for: the room's characters, live, or the dialog's edit, kept until close (D-261127-062).
  const characters = useRoomView((s) => s.view?.characters);
  const roomParty = useMemo(() => partyFromCharacters(Object.values(characters ?? {}).flatMap((c) => (c ? [c] : []))), [characters]);
  const [editedParty, setEditedParty] = useState<PartyGroup[] | null>(null);
  const groups = editedParty ?? roomParty.groups;
  // A floor opens at its own size and leaves the remembered size as it was when the dialog opened (D-261110-185).
  // The band follows the party as the dialog opens, before any edit stands (D-261127-219).
  const [start] = useState(() => {
    const saved = loadChoices(props.roomId);
    const opened = startChoices(saved, props.form, props.floor ? props.form : undefined);
    const choices = { ...opened, band: followedBand(opened, roomParty.groups) };
    return { choices, kept: props.floor ? keptSize(saved, choices.rooms) : undefined };
  });
  const [choices, setChoices] = useState<Choices>(start.choices);
  const [seedText, setSeedText] = useState(() => formatSeed(newSeed()));
  const [flow, step] = useReducer((f: Flow<Shown>, e: FlowEvent<Shown>) => flowStep(f, e), undefined, startFlow<Shown>);
  const [edits, editStep] = useReducer((s: EditsState<Before>, e: EditsEvent<Before>) => editsStep(s, e), undefined, startEdits<Before>);
  const editsRef = useRef(edits);
  editsRef.current = edits;
  /** The room whose panel is open, by board index (phase 3, 4.1). */
  const [picked, setPicked] = useState<number | null>(null);
  const editRef = useRef<HTMLButtonElement>(null);
  const focusEdit = useRef(false);
  /** Why the newest hex plan did not fit, as the worker said. */
  const [fitWhy, setFitWhy] = useState<string | null>(null);
  const [sending, setSending] = useState<Sending | null>(null);
  /** How a Make that did not complete ended, said in the dialog. `retry` when no scene was made, so Make may send again. */
  const [failed, setFailed] = useState<{ text: string; retry: boolean } | null>(null);
  const mounted = useRef(true);
  const request = useRef(0);
  /** A Make was sent and did not end with no scene, so a scene may exist: the form starts over when the dialog goes. */
  const sceneMayExist = useRef(false);
  /** A floor's create sent and not yet answered: every close waits, up to CHECK_MS (D-261110-183). */
  const [holding, setHolding] = useState(false);
  const hideRef = useRef<HTMLButtonElement>(null);
  // A scene's one floor takes this name with its first add.
  const besideName = useRoomView((s) => (props.floor ? (s.view?.scenes[props.floor.beside]?.floor?.name ?? GROUND_FLOOR) : GROUND_FLOOR));
  const root = useRef<HTMLDivElement>(null);
  const layout = useBodyLayout(root);

  const parsed = parseSeed(seedText);
  const settings = settingsOf(choices, grid);
  const { w, h } = sidesOf(choices, grid);
  const sceneName = cleanName(props.name, "Dungeon");
  /** A floor is named for its theme, numbered by the reducer while taken (D-261110-076). */
  const floorName = CHOICE_NAMES.theme[choices.theme];
  // The preview's scene: the form's name at the chosen size. Players see goes on at Make, read then.
  const scene: SceneInput = useMemo(() => builderScene({ id: SCENE_PLACEHOLDER, name: props.name, w, h, ...(isHexGrid(grid) ? { gridShape: grid } : {}) }), [props.name, w, h, grid]);
  // Held when the journal has room for nothing more: the preview then lands no key, and the switch reads off.
  const [keyHeld, setKeyHeld] = useState(false);
  // A floor's page is titled again from the stored name once its create is taken (send.ts). The preview's guesses it.
  const keyName = props.floor ? floorKeyName(sceneName, floorName) : sceneName;
  const keyInput: KeyInput | null = choices.key && !keyHeld && myColor ? { name: keyName, color: myColor, feetPerCell } : null;
  // Monsters as stocked: held at None while the party has no level (design 1).
  const held = monstersHeld(groups);
  const share = stockedShare(choices, groups);
  const source = useStockSource(share > 0, choices.theme);
  // A new scene has the whole cap, and a floor its scene's group, floors beside included (D-261127-075).
  const groupScene = props.floor?.beside ?? SCENE_PLACEHOLDER;
  const tokensLeft = useTokensLeft(share > 0, groupScene);
  const stock = stockRequest(choices, share, groups, source.pool, tokensLeft);
  const stocked = stockKey(choices, share, groups, tokensLeft, choices.theme, source.list !== null, source.imagesRev);
  const key = parsed.ok ? JSON.stringify([settings, parsed.seed, keyInput, edits.edits, stocked]) : null;

  // The worker loads as the dialog opens, and closing ends it, dropping any late answer (client.ts).
  useEffect(() => {
    mounted.current = true;
    warmPreviews();
    return () => {
      mounted.current = false;
      closePreviews();
    };
  }, []);

  // Focus starts on Theme (section 11), after the dialog's own first focus.
  useLayoutEffect(() => {
    root.current?.querySelector<HTMLInputElement>('[data-choice="theme"] input:checked')?.focus({ preventScroll: true });
  }, []);

  useEffect(() => saveChoices(props.roomId, choices, undefined, start.kept), [props.roomId, choices, start.kept]);

  // The hold lasts until the create is answered, or CHECK_MS at most, so a create whose answer never comes never traps the DM.
  useEffect(() => {
    if (!holding) return;
    const timer = setTimeout(() => setHolding(false), CHECK_MS);
    return () => clearTimeout(timer);
  }, [holding]);

  // Only the newest answer shows: each request takes a number, and the flow drops an answer to any older one (flow.ts).
  // A seed that stops reading takes a number too, so a request still drawing never replaces the preview kept.
  useEffect(() => {
    const asked = ++request.current;
    if (key === null || !parsed.ok) {
      step({ k: "invalid", id: asked });
      return;
    }
    step({ k: "ask", id: asked });
    const seed = parsed.seed;
    const sent = edits.edits;
    const timer = setTimeout(() => {
      preview(settings, seed, scene, hex ? { feetPerCell, grid } : { feetPerCell }, keyInput, sent, stock).then(
        (result) => {
          if (!mounted.current) return;
          if (!result.ok) {
            // Edits freeze a layout that fit, so a plan with them that does not fit is the newest edit's doing: it is undone, and the plan asked again (4.2).
            if (result.error === "fit" && (result.why === undefined || result.why === "edits") && sent !== null && asked === request.current && editsRef.current.last !== null) return editStep({ k: "overBudget", report: EDIT_OVER_WALLS });
            if (asked === request.current) setFitWhy(result.why ?? null);
            return step({ k: "answer", id: asked, answer: { ok: false, error: result.error } });
          }
          const plan = result.plan;
          const drawn = { plan, room: result.room, name: previewName(result.summary, entranceSide({ w: plan.w, h: plan.h, entrance: roomBox(plan, plan.entrance) })) };
          const keyStock = stock && { choices: stock.choices, party: stock.party };
          step({ k: "answer", id: asked, answer: { ok: true, value: { result, drawn, keyStock } } });
        },
        () => {
          if (mounted.current) step({ k: "answer", id: asked, answer: { ok: false, error: "bug" } });
        },
      );
    }, QUIET_MS);
    return () => clearTimeout(timer);
    // `key` holds the settings and the seed, so the effect runs once per change of either.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, scene, feetPerCell]);

  const busy = sending !== null;
  // Open, it holds a dungeon the DM looks at and may have changed, until Make has made its scene.
  useReloadHold(failed === null || failed.retry);
  /** The choices and Make wait while Make sends, and stay so after a partial or unconfirmed one: a scene exists then, and another Make would be a second dungeon. */
  const locked = busy || (failed !== null && !failed.retry);
  const ready = readiness(flow);
  const current = ready.current?.result ?? null;
  const secretRooms = (counted(flow)?.result.summary.secretRooms ?? 0) > 0;
  /** Lit rooms start the scene dark with party vision on, unless the DM tapped Keep it lit (4.1 row 7). */
  const startsDark = choices.lit > 0 && !keptLit;
  const fogWarning = useRoomView((s) => fogLine(startsDark ? { preset: "explore" } : pickNow(props.intent, s.view, "builder").pick, secretRooms));
  const { problem } = flow;
  const plan = current?.plan ?? null;
  // The hold reads the newest answer, which stays while the next request draws (D-261127-600).
  const judged = lastAnswered(flow);
  const heldPlan = judged?.result.plan ?? null;
  const keyStock = judged?.keyStock ?? null;

  // The key is held only when the live room's journal fits without it and not with it, so another cap the room is
  // already over never blames the journal (D-261107-270). The page is built from the plan, not the preview's ops,
  // because a held key leaves the preview without one.
  useEffect(() => {
    const room = store.getState().view;
    if (!choices.key || !heldPlan || !room || !myColor) {
      setKeyHeld(false);
      return;
    }
    let held = false;
    try {
      held = keyOverfills(room, heldPlan, settings, { name: keyName, color: myColor, feetPerCell }, keyStock, store.getState().you?.memberId ?? "");
    } catch {
      // The key page is not built or the room cannot be read: nothing to hold.
    }
    setKeyHeld(held);
    // The plan and the journal are what the check reads. `settings` and `sceneName` only reshape the page and come with a new plan.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [choices.key, heldPlan, keyStock, journal, myColor, feetPerCell]);
  // The preview's ops parsed once as it lands, in a task of their own, so the press's parse finds zod's checks built (send.ts warmOpChecks).
  useEffect(() => {
    if (!current) return;
    const timer = setTimeout(() => warmOpChecks(current.ops), 0);
    return () => clearTimeout(timer);
  }, [current]);
  // The creature limit is checked on every render, against the plan on screen and the edits now (D-261127-280).
  const overBy = share > 0 && current ? overLimitBy(current.facts, edits.edits?.rooms ?? null, tokensLeft, current.plan.stones.length) : 0;
  const stockWaits = share > 0 && (source.pool === null || overBy > 0);
  const canMake = !locked && parsed.ok && current !== null && current.summary.rooms >= 2 && !stockWaits;

  // While a floor's create waits, Hide, Escape, the backdrop and Back do nothing, so no op of this device lands between the floor and its key.
  const close = () => {
    if (holding) return;
    props.onClose(sceneMayExist.current);
  };
  // The choices are here again on the next open and the seed is a new one anyway, but nothing brings back a room that was edited, nor one that Bring them back still holds. Once it is being made there is nothing left to lose.
  const toLose = edits.edits ?? edits.dropped;
  const unmade = !busy && !(failed && !failed.retry) && toLose !== null;
  const { armed, leave, onClose, stay } = useDiscard(unmade, close, toLose);
  // A changed choice, a Reroll or a new seed drops the edits, keeping what stood before for Bring them back (4.4).
  const dropEdits = () => editStep({ k: "change", before: { choices, seedText, party: editedParty } });
  const set = (patch: Partial<Choices>) => {
    dropEdits();
    setChoices((c) => rowChanged(c, patch, groups));
  };
  /**
   * A change of the Monsters choices or the party (D-261127-063, 219): it
   * keeps the edits, as stocking moves nothing they pin, unless it is a
   * transition that moves the band, which shapes traps and the edits'
   * frozen layout, so it goes through `set` with Bring them back.
   */
  const restock = (next: Choices, now: readonly PartyGroup[], partyEdit: boolean, was: readonly PartyGroup[] = groups) => {
    const changed = restocked(choices, next, was, now, partyEdit);
    if (changed.drop) dropEdits();
    setChoices(changed.next);
  };
  const setStock = (next: StockChoices) => restock({ ...choices, ...next }, groups, false);
  const editParty = (next: PartyGroup[] | null) => {
    setEditedParty(next);
    restock(choices, next ?? roomParty.groups, true);
  };
  // Monsters' Held state changing as the room's characters gain or lose their last level is a transition too.
  const heldWas = useRef(held);
  const groupsWas = useRef(groups);
  useEffect(() => {
    if (heldWas.current !== held) restock(choices, groups, false, groupsWas.current);
    heldWas.current = held;
    groupsWas.current = groups;
    // Only the hold's change is a transition: a level-up in a standing party moves the budget, never the band.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [held]);
  useEffect(() => {
    groupsWas.current = groups;
  }, [groups]);
  const setSize = (patch: Partial<Pick<Choices, "size" | "across" | "down">>) => {
    dropEdits();
    setChoices((c) => withSize(c, patch, grid));
  };
  const setSeed = (text: string) => {
    dropEdits();
    setPicked(null);
    setSeedText(text);
  };
  const bringBack = () => {
    const back = edits.dropped;
    if (!back) return;
    setChoices(back.before.choices);
    setSeedText(back.before.seedText);
    setEditedParty(back.before.party);
    editStep({ k: "bringBack" });
  };

  const make = async () => {
    stay();
    if (!canMake || !current) return;
    // The group's tokens are read again, as a sibling floor's may have changed since the render: past the limit nothing is sent, and the line says so.
    const live = tokensLeftNow(store, groupScene);
    if (share > 0 && live !== null && overLimitBy(current.facts, edits.edits?.rooms ?? null, live, current.plan.stones.length) > 0) return;
    const floor = props.floor;
    // A floor's add asks its refusals on the latest view first, so a change made since the dialog opened stops it with its reason.
    const view = store.getState().view;
    const refused = floor && view ? floorAddRefusal(view, floor) : null;
    if (refused) {
      setFailed({ text: refused, retry: true });
      return;
    }
    const made = withIds(current.ops, actions.newId);
    // Players see as the form says now: Like reads its scene at Make, as the form's own Create does.
    const { pick, gone } = pickNow(props.intent, store.getState().view, "builder");
    if (gone) ui.notify(gone);
    // A floor's light is sent whole, so a floor beside on Time of day never relights it, and its automatic walls are stated (floorSource.ts).
    const created = made.ops.map((op) => (op.t !== "scene.create" ? op : floor ? floorCreateOf(startScene(op.scene, pick, startsDark), floor, floorName, "own") : { ...op, scene: startScene(op.scene, pick, startsDark) }));
    const ops = suggesting(created, made.sceneId, props.view);
    const { plan } = current;
    // Only this device's camera frames the entrance, through its own room scope, and nothing is stored (4.5).
    const entrance = roomBox(plan, plan.entrance);
    frames.frameOnOpen = { sceneId: made.sceneId, rect: grownWithin({ x: entrance.x, y: entrance.y, width: entrance.w, height: entrance.h }, FRAME_MARGIN, { w: plan.w, h: plan.h }) };
    setFailed(null);
    setSending({ answered: 0, total: ops.length });
    sceneMayExist.current = true;
    if (floor) setHolding(true);
    const arrival = arrivalOf(scope, props.onMadeHidden);
    // The send opens the scene once complete, or to compare it when answers were lost, unless a hidden dialog's DM went elsewhere.
    const sent = sendDungeon(
      { ops, sceneId: made.sceneId, room: current.room, ids: made.ids },
      actions,
      (answered, total) => {
        if (mounted.current) setSending({ answered, total });
      },
      // A floor is no new scene, so it raises no arrival notice.
      { store, shown: () => mounted.current, ...(floor ? null : arrival.room) },
      floor
        ? {
            keyName: (stored) => floorKeyName(sceneName, stored),
            sentName: floorName,
            onCreated: () => {
              if (mounted.current) setHolding(false);
            },
          }
        : undefined,
    );
    props.onSent?.(sent);
    const outcome = await sent;
    // The floor's words read the name the server stored once it shows, else the one sent.
    const named = store.getState().view?.scenes[made.sceneId]?.floor?.name ?? floorName;
    const words = (opened: boolean) => (floor ? floorOutcomeText(outcome, named, sceneName, opened) : outcomeText(outcome, sceneName, opened));
    if (outcome.k === "complete" && mounted.current) {
      if (outcome.checked) ui.notify(words(true).text, "info");
      props.onMade(made.sceneId, arrival.left());
      return;
    }
    const opened = (store.getState().sceneLoad?.requested ?? store.getState().sceneId) === made.sceneId;
    const said = words(opened);
    if (!mounted.current) {
      ui.notify(said.text, said.tone);
      return;
    }
    if (outcome.k === "none") sceneMayExist.current = false;
    setSending(null);
    setFailed({ text: said.text, retry: outcome.k === "none" });
  };

  // The foot counts the dungeon on screen, busy while the next one draws, and its words change with the picture.
  // Gone meanwhile, they let Cancel and Make share a row, and the shorter foot grew a phone's preview, sized from
  // the body's height, by about 24 px until the picture landed: Reroll jumped under the finger on every seed.
  const counts = counted(flow)?.result.summary;
  const line = armed ? (
    <DiscardQuestion />
  ) : failed && !failed.retry ? null : busy ? (
    <Loading delay={0} text={offline ? WAITING : makingLine(sending.answered, sending.total)} />
  ) : share > 0 && source.list === null && !source.failed ? (
    <Loading text={MONSTERS_LOADING} />
  ) : counts ? (
    <span aria-live="polite" aria-busy={ready.drawing}>
      {statusLine(counts)}
    </span>
  ) : null;
  // Room for the longest line from the start, before the first dungeon too: a foot that grows shortens the body and the preview in it, and moves Reroll the same way.
  const status = failed && !failed.retry ? null : (
    <span style={{ display: "grid", alignItems: "center" }}>
      <span aria-hidden data-kept="" style={{ gridArea: "1 / 1", visibility: "hidden" }}>
        {LONGEST_STATUS}
      </span>
      {line ? <span style={{ gridArea: "1 / 1" }}>{line}</span> : null}
    </span>
  );

  // Off until the picture on screen is the dungeon Make would send.
  const looksReady = !ready.drawing && !ready.pictureFailed && current !== null;

  // The rooms on screen, as the key numbers them, and the picked room's place among them (4.1).
  const onScreen = counted(flow)?.result ?? null;
  const facts = onScreen?.facts ?? [];
  const pickedFacts = picked === null ? null : (facts.find((f) => f.room === picked) ?? null);
  const stepRoom = (by: -1 | 1) => {
    const at = facts.findIndex((f) => f.room === picked);
    const next = at < 0 ? facts[0] : facts[(at + by + facts.length) % facts.length];
    if (next) setPicked(next.room);
  };
  const done = () => {
    focusEdit.current = true;
    setPicked(null);
  };
  // Done gives focus back to Edit rooms, which a tap on the picture has no focus of its own to take (7).
  useEffect(() => {
    if (picked !== null || !focusEdit.current) return;
    focusEdit.current = false;
    editRef.current?.focus({ preventScroll: true });
  }, [picked]);
  // Edit rooms stands over the preview's top right corner, or above the choices where the preview is too short for it beside Reroll (Preview.tsx topCornerFits).
  const cornerEdit = topCornerFits(layout.height);
  const editButton = (onBoard: boolean) => (
    <TurnOnInBar ref={editRef} {...(onBoard ? ON_BOARD : null)} on={picked !== null} disabled={locked || facts.length === 0} onChange={() => (picked !== null ? done() : setPicked(facts[0]?.room ?? null))}>
      {EDIT_ROOMS}
    </TurnOnInBar>
  );
  const editRoom = (next: RoomEdit | null) => {
    if (picked === null || !parsed.ok || !onScreen) return;
    // The first edit freezes the layout on screen, as its plan read it: the room count it asked for, the seed and the choices (4.2).
    editStep({ k: "edit", room: picked, edit: next, layout: onScreen.layout });
  };

  // Reroll stands in the preview's corner, so the preview and the choices each keep one left edge. Its ring can fall on the picture's stone, so it is the board's two-tone ring (Preview.tsx CORNER_SLOT).
  const previewBox = (
    <DungeonPreview
      drawn={drawable(flow)}
      width={layout.width}
      height={layout.height}
      drawing={ready.drawing || looking}
      drawingNow={looking}
      onPictured={(drawn) => step({ k: "pictured", drawn })}
      onPictureFailed={(drawn) => step({ k: "pictureFailed", drawn })}
      leftCorner={<LookCloser drawn={looksReady ? drawable(flow) : null} name={sceneName} disabled={locked} onDrawing={setLooking} onFailed={setLookFailed} />}
      topCorner={cornerEdit ? <div style={UNDER_EDIT}>{editButton(true)}</div> : null}
      rooms={facts}
      showNumbers={picked !== null}
      picked={picked}
      {...(locked ? null : { onPick: setPicked })}
    >
      <Act {...ON_BOARD} disabled={locked} onClick={() => setSeed(formatSeed(newSeed()))}>
        Reroll
      </Act>
    </DungeonPreview>
  );

  const fit = current ? fitLine(current.summary, grid) : null;
  // Pinned above the foot with the fog warning, so a DM scrolled down sees why Make is off.
  const errorLine = failed ? <ErrorText>{failed.text}</ErrorText> : null;
  const previewError =
    problem === "fit" ? <ErrorText>{hex ? (fitWhy === "tooMany" ? TOO_MANY_HEX : FIT_NONE_HEX) : FIT_NONE}</ErrorText> : problem === "bug" ? <ErrorText>{NOT_MADE}</ErrorText> : ready.pictureFailed ? <ErrorText>{PICTURE_FAILED}</ErrorText> : lookFailed ? <ErrorText>{lookFailed}</ErrorText> : null;
  const choicesBox = (
    <div style={{ display: "grid", gap: theme.space(4), minWidth: 0, alignContent: "start" }}>
      {problem === null && !ready.pictureFailed && fit ? <Note>{fit}</Note> : null}
      {cornerEdit ? null : <Line>{editButton(false)}</Line>}
      <ChoiceRows
        value={settings}
        onChange={(next) => set(changed(settings, next))}
        held={locked}
        grid={grid}
        wing={false}
        keyHeld={keyHeld}
        made={counts}
        size={
          <Choice<SizeChoice>
            name="Size"
            value={choices.size}
            onChange={(size) => setSize({ size })}
            options={[
              { value: "small", label: "Small" },
              { value: "medium", label: "Medium" },
              { value: "large", label: "Large" },
              { value: "custom", label: "Custom" },
            ]}
            help={sizeLine(w, h, feetPerCell, grid)}
          >
            {choices.size === "custom" ? (
              <div style={SIDES}>
                {/* Each control says its own name to a screen reader. */}
                <span aria-hidden>Across</span>
                <Step label="Across" value={Math.min(choices.across, sideCap(grid, "w"))} min={MIN_SIDE} max={sideCap(grid, "w")} onChange={(across) => setSize({ across })} />
                <span aria-hidden>Down</span>
                <Step label="Down" value={Math.min(choices.down, sideCap(grid, "h"))} min={MIN_SIDE} max={sideCap(grid, "h")} onChange={(down) => setSize({ down })} />
              </div>
            ) : null}
          </Choice>
        }
        light={<LightLine kept={keptLit} onToggle={() => setKeptLit((k) => !k)} />}
        stock={{
          value: stockOf(choices),
          onChange: setStock,
          held,
          edited: editedParty !== null,
          groups,
          party: <PartyEditor party={editedParty} roomParty={roomParty} onChange={editParty} />,
          below: (
            <>
              {share > 0 && source.failed ? <SrdLoadFailed what="The monster list" inline /> : null}
              <LimitLine over={overBy} />
            </>
          ),
        }}
        band={{ held: bandFollows(choices, groups), lines: bandLines(choices.band, partyBand(groups), partyLevel(groups)) }}
        seed={{
          text: seedText,
          onChange: setSeed,
          below: edits.edits ? (
            <div data-edits-line="">
              <EndRow
                end={
                  <Remove about={aboutOf(edits.edits)} disabled={locked} onRemove={() => editStep({ k: "drop" })}>
                    {DROP_EDITS}
                  </Remove>
                }
              >
                <Help>{editedLine(editedRooms(edits))}</Help>
              </EndRow>
            </div>
          ) : null,
        }}
      />
    </div>
  );
  // Pinned too: Reroll stands over the scrolled choices, whose top may be out of sight, and so may a choice at their foot.
  const droppedLine = edits.dropped ? (
    <div data-edits-dropped="">
      <EndRow
        // Beside the button on a phone too, where every line of a pinned foot takes one from the choices.
        value
        end={
          <Act disabled={locked} onClick={bringBack}>
            {BRING_BACK}
          </Act>
        }
      >
        <Help>{EDITS_DROPPED}</Help>
      </EndRow>
    </div>
  ) : null;
  // The room panel takes the choices' place while a room is picked (4.1, D-261110-097).
  const panel =
    picked === null ? null : (
      <RoomPanel
        facts={pickedFacts}
        edit={edits.edits?.rooms[picked]}
        onEdit={editRoom}
        onStep={stepRoom}
        onDone={done}
        cave={choices.theme === "cave"}
        held={locked}
        stocking={share > 0}
        limit={share > 0 ? <LimitLine over={overBy} /> : null}
        more={edits.undone[picked] ? [edits.undone[picked]] : []}
      />
    );

  const wayOut = busy ? "Hide" : failed && !failed.retry ? "Close" : "Cancel";
  return (
    <Dialog
      title={props.floor ? floorTitle(props.floor.side, besideName) : "Generate a dungeon"}
      onClose={onClose}
      width="xl"
      phone="fill"
      backClose
      opener={props.opener}
      {...(holding ? { keepOpen: hideRef } : null)}
      status={status}
      statusGrow
      footer={
        <div style={BESIDE_STATUS}>
          <DiscardFoot asking={armed} about={aboutOf(toLose)} onStay={stay} onDiscard={close}>
            <ActionRow
              // A Leave is never busy, and a floor's waits for the server.
              leave={
                props.floor ? (
                  <Act ref={hideRef} busy={holding} busyWords={MAKING_FLOOR} onClick={leave}>
                    {wayOut}
                  </Act>
                ) : (
                  <Leave onClick={leave}>{wayOut}</Leave>
                )
              }
              {...(failed && !failed.retry
                ? null
                : {
                    main: (
                      <Main busy={busy} busyWords="Making" disabled={!canMake && !busy} onClick={() => void make()}>
                        {props.floor ? MAKE_FLOOR : MAKE_SCENE}
                      </Main>
                    ),
                  })}
            />
          </DiscardFoot>
        </div>
      }
    >
      <div ref={root} style={{ position: "relative", display: "grid", gap: theme.space(4), ...(layout.wide ? { paddingLeft: layout.width + theme.space(4), minHeight: layout.height } : null) }}>
        {/*
         * The preview stays in view while the choices scroll: beside them on a
         * wide card, in a column of its own placed at the left, and over them
         * on a narrow one. There its fill reaches up over the body's top
         * padding as a border, so nothing scrolling under it shows above it,
         * while its padding stays even round the preview.
         */}
        <div
          style={
            layout.wide
              ? { position: "absolute", top: 0, left: 0, bottom: 0, width: layout.width }
              : {
                  position: "sticky",
                  top: -BODY_PAD,
                  zIndex: 1,
                  background: theme.color.surface,
                  borderTop: `${BODY_PAD}px solid ${theme.color.surface}`,
                  marginTop: -BODY_PAD,
                  paddingBottom: theme.space(2),
                  marginBottom: -theme.space(2),
                }
          }
        >
          {/* One place in the tree at either width, or crossing the breakpoint remounts the preview empty. */}
          <div style={layout.wide ? { position: "sticky", top: 0 } : undefined}>{previewBox}</div>
        </div>
        {panel ?? choicesBox}
        {/* Above the foot whatever the scroll, so it is read before Make. */}
        {droppedLine || errorLine || previewError || fogWarning ? (
          <div style={{ ...PINNED_FOOT, display: "grid", gap: theme.space(2) }}>
            {droppedLine}
            {errorLine}
            {previewError}
            {fogWarning ? <Note>{fogWarning}</Note> : null}
          </div>
        ) : null}
      </div>
    </Dialog>
  );
}

export default GenerateDialog;

/**
 * The preview's box and whether the card is wide enough for two columns
 * (4.7), from the dialog's body as it lays out. On a wide card the preview
 * is a square (previewSide), never taller than the body. On a narrow
 * one it spans the body and is as tall as it is wide, up to 45% of the
 * body's height, or 40% at a large interface size or on the smallest
 * phones.
 */
function useBodyLayout(root: RefObject<HTMLDivElement | null>): { wide: boolean; width: number; height: number } {
  const [box, setBox] = useState({ width: 0, height: 0, pad: 0 });
  useLayoutEffect(() => {
    const el = root.current;
    const body = el?.parentElement;
    if (!el || !body) return;
    const measure = () => {
      const style = getComputedStyle(body);
      const padY = parseFloat(style.paddingTop) + parseFloat(style.paddingBottom);
      const padX = parseFloat(style.paddingLeft) + parseFloat(style.paddingRight);
      setBox({ width: body.clientWidth - padX, height: body.clientHeight - padY, pad: padX });
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(body);
    return () => observer.disconnect();
  }, [root]);
  const wide = box.width + box.pad >= TWO_COLUMNS_PX;
  if (wide) {
    const side = previewSide(box.width, box.height);
    return { wide, width: side, height: side };
  }
  const share = uiScale() > 1 || box.width + box.pad < 360 ? 0.4 : 0.45;
  return { wide, width: Math.max(0, Math.floor(box.width)), height: Math.max(0, Math.floor(Math.min(box.width, box.height * share))) };
}

/**
 * The wide card's preview side. Half the room is its floor, so the two columns
 * split evenly on a narrow card. The choices keep a side panel's width, the
 * width their rows of choices are designed at, once the room allows it, so a
 * wide card gives the preview the rest. The body's height caps it.
 */
export function previewSide(width: number, height: number): number {
  const room = width - theme.space(4);
  return Math.max(0, Math.floor(Math.min(Math.max(room / 2, room - theme.layout.sidePanelWidth), height)));
}

/**
 * The choices a row change touched, so a field the rows show clamped (Rooms
 * past the size's cap) keeps the DM's own value until they change it, and a
 * later size change still reads it (remembered.ts `withSize`).
 */
export function changed(before: DungeonSettings, after: DungeonSettings): Partial<Choices> {
  const patch: Record<string, unknown> = {};
  for (const k of Object.keys(after) as (keyof DungeonSettings)[]) if (k !== "w" && k !== "h" && after[k] !== before[k]) patch[k] = after[k];
  return patch as Partial<Choices>;
}

/**
 * What a new scene's send tells the arrival record. The companions the old
 * scene keeps are read as the new one opens, which takes the old one's
 * tokens away, and in a check of lost answers that is before the outcome is
 * known. A dialog on screen passes them on with its Make, and one hidden
 * records the scene here and then tells its host.
 */
export function arrivalOf(scope: RoomScope, onMadeHidden?: () => void): { room: Required<Pick<SendRoom, "opening" | "made">>; left(): Left | null } {
  let left: Left | null = null;
  return {
    room: {
      opening: () => void (left = companionsNow(scope)),
      made: (id) => {
        sceneMade(scope, id, left);
        onMadeHidden?.();
      },
    },
    left: () => left,
  };
}

/** Make's ops with the view the scene suggests, set right after its create, which has no field for one. In the send's group it is part of the one Setup step. */
export function suggesting(ops: readonly ClientOp[], sceneId: string, view: Scene["suggestedView"]): ClientOp[] {
  const [create, ...rest] = ops;
  if (create === undefined || view === undefined) return [...ops];
  return [create, { t: "scene.update", sceneId, patch: { suggestedView: view } }, ...rest];
}

/** The two sides of a Custom dungeon, one over the other: beside each other they part on a phone. */
const SIDES = { display: "grid", gridTemplateColumns: "max-content max-content", alignItems: "center", gap: theme.space(2) } as const;

/** The dungeon's counts stand beside its buttons where both fit, and the preview gets the height. As wide as the buttons (fitRows.ts), so the counts leave the line only where there is no room beside them. */
const BESIDE_STATUS = { flex: "1 1 auto", minWidth: 0 } as const;

/** A ground for Edit rooms, whose words and switch have no box of their own, over the picture. */
const UNDER_EDIT = { display: "flex", borderRadius: theme.radius.md, background: theme.color.surface } as const;

const LIGHT_FACES = [true, false].map((kept) => ({ words: lightLine(kept).action }));

/** The light line: what the scene starts as with lights in it, and the one tap that flips it. Focus stays on the button as the words swap. */
function LightLine(props: { kept: boolean; onToggle(): void }) {
  const line = lightLine(props.kept);
  return (
    <div style={{ display: "grid", gap: theme.space(2), minWidth: 0 }}>
      <Help>{line.text}</Help>
      <Line>
        <Act faces={LIGHT_FACES} onClick={props.onToggle}>
          {line.action}
        </Act>
      </Line>
    </div>
  );
}
