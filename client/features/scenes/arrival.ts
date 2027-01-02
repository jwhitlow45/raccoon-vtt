import { createStore, type StoreApi } from "zustand/vanilla";
import { LIMITS } from "#shared/limits.ts";
import type { Character, RoomState, Scene, Token } from "#shared/model.ts";
import type { TokenInput } from "#shared/protocol.ts";
import { ownEntry } from "#shared/records.ts";
import { mainFloorId, sameScene } from "#shared/rules/floors.ts";
import { shownLife } from "#shared/rules/hp.ts";
import { labelOf, labelsFor, labelText } from "../../lib/labels.ts";
import { renamed } from "../../state/ids.ts";
import { scopeSlot, type RoomScope, type ScopeSlot } from "../../state/scope.ts";
import type { RoomUi } from "../../state/store.ts";
import type { RoomActions, RoomView } from "../../state/types.ts";
import { roomPasteSlot } from "../images/roomPaste.ts";
import { moduleShown } from "../modules/gate.ts";
import { placeOnGround } from "../movement/ground.ts";
import { partyBarCharacters } from "../party/party.ts";
import type { Placed } from "../placing/placers.ts";
import { NEW_SCENE_PAGE, openAt } from "../search/route.ts";
import { characterToken, occupiedBoxes, sizeFootprint, type Point } from "../tokens/factory.ts";
import type { Pending } from "../tokens/placement.ts";
import { onSceneFloors } from "../tokens/playerCharacters.ts";
import { noRoomFor, spotsRound } from "../tokens/spots.ts";
import type { ConfirmedRoom } from "./movePlayers.ts";

/*
 * What a DM is told after making a scene: that the players are not there
 * yet, and once they are, who of the party has no token there. A new scene
 * stays private until the players are moved, and nothing else on the
 * screen says so. These are the record the notice (ArrivalNotice.tsx)
 * reads and the rules that keep it, as plain functions for node --test.
 *
 * It is all on the DM's own device and in memory. Nothing here is sent,
 * kept or undone.
 */

/**
 * The companions left on the scene the players came from. `on` is that
 * scene's main floor and `character` whose companion it is, both by id, so
 * the notice reads their names as they are now and drops what has gone.
 * `companion` is the name the DM's board showed, since the token leaves this
 * device with its scene.
 */
export type Left = { on: string; names: readonly { character: string; companion: string }[] };

/**
 * One notice belongs to one occurrence: a scene made, or a press that moves
 * the players. Not now, a Place press, or leaving a scene that was on
 * screen ends it for good, so an answer that comes late, after a reconnect
 * too, never brings a notice back. Scene ids are main floors, since another
 * floor of a scene is the same scene to be on.
 */
export type ArrivalRecord = {
  /** Counts every scene made and every press. */
  gen: number;
  /** The last main floor on screen. A moment with nothing on screen keeps it. */
  shown: string | null;
  /** Scenes whose notice is over: left, or answered with Not now or Place. */
  over: ReadonlySet<string>;
  /** Presses waiting for their answer. One that is not live only ends its own wait. */
  out: readonly { gen: number; sceneId: string; live: boolean }[];
  /** At most one of `made` and `moved` is set. */
  made: { gen: number; sceneId: string; left: Left | null } | null;
  moved: { gen: number; sceneId: string; left: Left | null } | null;
};

export type ArrivalEvent =
  | { t: "made"; sceneId: string; left: Left | null }
  | { t: "pressed"; sceneId: string }
  | { t: "answered"; gen: number; there: boolean; left: Left | null }
  /** The room changed. `players` is where the server has them, `exists` whether the scene last on screen is still in the view, and `missing` how many of the party have no token on the scene on screen. */
  | { t: "room"; shown: string | null; players: string | null; exists: boolean; missing: number }
  /** Not now, or a Place press. */
  | { t: "dismissed" }
  /** A scene made here goes by a fresh id, old to new (state/types.ts OnRemint). */
  | { t: "renamed"; ids: ReadonlyMap<string, string> };

export const NO_ARRIVAL: ArrivalRecord = { gen: 0, shown: null, over: new Set(), out: [], made: null, moved: null };

/** The record after an event, the same object where nothing changed. */
export function stepArrival(record: ArrivalRecord, e: ArrivalEvent): ArrivalRecord {
  switch (e.t) {
    case "made": {
      // An import opens its scene early to check a lost answer, so the DM may have left it, or moved the players, before it is known to be made.
      if (record.over.has(e.sceneId) || record.moved?.sceneId === e.sceneId) return record;
      const gen = record.gen + 1;
      return { ...record, gen, out: record.out.map((m) => (m.live && m.sceneId !== e.sceneId ? { ...m, live: false } : m)), made: { gen, sceneId: e.sceneId, left: e.left }, moved: null };
    }
    case "pressed": {
      const gen = record.gen + 1;
      const over = new Set(record.over);
      over.delete(e.sceneId);
      return { ...record, gen, over, out: [...record.out, { gen, sceneId: e.sceneId, live: true }] };
    }
    case "answered": {
      const press = record.out.find((m) => m.gen === e.gen);
      if (press === undefined) return record;
      const next = { ...record, out: record.out.filter((m) => m !== press) };
      if (!press.live || !e.there) return next;
      // Pressed from the new scene, this device no longer holds the old one's tokens, so the names taken as it was made stand.
      const left = e.left ?? (record.made?.sceneId === press.sceneId ? record.made.left : null);
      return { ...next, made: null, moved: { gen: press.gen, sceneId: press.sceneId, left } };
    }
    case "room":
      return cleared(onScreen(record, e), e);
    case "dismissed": {
      const sceneId = record.made?.sceneId ?? record.moved?.sceneId;
      return sceneId === undefined ? record : ended(record, sceneId);
    }
    case "renamed": {
      const held = { ...record, over: [...record.over] };
      const next = renamed(held, e.ids);
      return next === held ? record : { ...next, over: new Set(next.over) };
    }
  }
}

/** The scene's occurrence is over: its record goes, and its moves still out go dead. */
function ended(record: ArrivalRecord, sceneId: string): ArrivalRecord {
  return {
    ...record,
    over: new Set(record.over).add(sceneId),
    out: record.out.map((m) => (m.live && m.sceneId === sceneId ? { ...m, live: false } : m)),
    made: record.made?.sceneId === sceneId ? null : record.made,
    moved: record.moved?.sceneId === sceneId ? null : record.moved,
  };
}

type RoomEvent = Extract<ArrivalEvent, { t: "room" }>;

/** Leaving is a step from one scene to another, whoever made the switch, or the scene on screen gone from the room. */
function onScreen(record: ArrivalRecord, e: RoomEvent): ArrivalRecord {
  if (record.shown === null) return e.shown === null ? record : { ...record, shown: e.shown };
  if (e.shown === record.shown || (e.shown === null && e.exists)) return record;
  return { ...ended(record, record.shown), shown: e.shown };
}

/** Drops a record the room has answered: the players are on the scene made without a move of this device, or have left the one they were moved to, or all of the party stand there. */
function cleared(record: ArrivalRecord, e: RoomEvent): ArrivalRecord {
  const { made, moved } = record;
  if (made && e.players === made.sceneId && !movingTo(record, made.sceneId)) return { ...record, made: null };
  if (moved && (e.players !== moved.sceneId || (e.shown === moved.sceneId && e.missing === 0))) return { ...record, moved: null };
  return record;
}

/** Whether a move of this device to the scene waits for an answer its notice still counts. */
function movingTo(record: ArrivalRecord, sceneId: string): boolean {
  return record.out.some((m) => m.live && m.sceneId === sceneId);
}

// ---------------------------------------------------------------- the record in a Room

/** The Room page's record. */
export const arrivalSlot: ScopeSlot<StoreApi<ArrivalRecord>> = scopeSlot(() => createStore<ArrivalRecord>(() => NO_ARRIVAL));

/** What the DM's Room lends the record: the room as it stands, and the way to say a line that needs no notice. */
export type ArrivalRoom = {
  read(): Pick<RoomView, "view" | "sceneId" | "confirmed">;
  /**
   * The players came to a scene where nobody is missing. `toast` where
   * companions stayed behind, which the DM may want to do something about.
   * `read` is the line as the room stands when it is called, or null once
   * the players are not there, since a line is said a moment after this.
   */
  settled(line: { gen: number; text: string; toast: boolean; read(): string | null }): void;
};

/**
 * The DM's Room, set while it shows, and null in "view as a player" and on
 * a table display, where nothing is recorded or said. `noticed` is the last
 * move whose placement notice was up, so placing its last character says
 * nothing more.
 */
export const arrivalRoomSlot = scopeSlot<{ room: ArrivalRoom | null; noticed: number }>(() => ({ room: null, noticed: 0 }));

function step(scope: RoomScope, e: ArrivalEvent): ArrivalRecord {
  const store = scope.get(arrivalSlot);
  const next = stepArrival(store.getState(), e);
  if (next !== store.getState()) store.setState(next, true);
  return next;
}

/** Where the room on this device stands for the record, read before the record is stepped. */
function roomEvent(record: ArrivalRecord, s: ReturnType<ArrivalRoom["read"]>): RoomEvent {
  const { view } = s;
  // Before the first snapshot nothing is known to be gone.
  if (!view) return { t: "room", shown: null, players: null, exists: true, missing: 0 };
  const shown = shownScene(view, s.sceneId);
  return {
    t: "room",
    shown,
    players: playersScene(s.confirmed ?? null),
    exists: record.shown !== null && ownEntry(view.scenes, record.shown) !== undefined,
    // Counted only where a record asks, since the room changes at every drag on the board.
    missing: shown !== null && record.moved?.sceneId === shown ? missingParty(view, shown).length : 0,
  };
}

/** Steps the record with the room as it stands. `useArrival` calls it at each change of the room, and a press's answer calls it once more. */
export function arrivalRoomChanged(scope: RoomScope): void {
  const slot = scope.get(arrivalRoomSlot);
  const room = slot.room;
  if (!room) return;
  const s = room.read();
  if (!s.view) return;
  const record = scope.get(arrivalSlot).getState();
  const e = roomEvent(record, s);
  step(scope, e);
  const moved = record.moved;
  if (!moved || e.shown !== moved.sceneId || e.players !== moved.sceneId) return;
  if (e.missing > 0) slot.noticed = moved.gen;
  else if (slot.noticed !== moved.gen) {
    room.settled({
      gen: moved.gen,
      text: settledLine(s.view, moved),
      toast: leftSentence(s.view, moved) !== "",
      read() {
        const now = room.read();
        return now.view && ownEntry(now.view.scenes, moved.sceneId) && playersScene(now.confirmed ?? null) === moved.sceneId ? settledLine(now.view, moved) : null;
      },
    });
  }
}

/** Records that this device made a scene and opens it. `left` is what `companionsHere` said before the switch, which takes the old scene's tokens away. */
export function sceneMade(scope: RoomScope, sceneId: string, left: Left | null = null): void {
  step(scope, { t: "made", sceneId, left });
  arrivalRoomChanged(scope);
}

/** Keeps the record of a scene made here once the store gives it a fresh id: every create whose scene opens before its answer passes this as `onRemint`. */
export function sceneRenamed(scope: RoomScope, ids: ReadonlyMap<string, string>): void {
  step(scope, { t: "renamed", ids });
  arrivalRoomChanged(scope);
}

/** The companions beside the party on the scene in view, as `companionsHere` reads this device's room now. */
export function companionsNow(scope: RoomScope): Left | null {
  const s = scope.get(arrivalRoomSlot).room?.read();
  return s?.view ? companionsHere(s.view, s.sceneId, s.confirmed?.meta.playerSceneId ?? null) : null;
}

/** Opens a scene this device just made, and records it: every path that makes a new scene and shows it goes through here. `left` is given where the scene may be open already, as after a check of lost answers. */
export function openMadeScene(scope: RoomScope, actions: Pick<RoomActions, "switchScene">, sceneId: string, left: Left | null = companionsNow(scope)): void {
  actions.switchScene(sceneId, "floor");
  sceneMade(scope, sceneId, left);
}

/** Records a press that moves the players, and gives back what to call with its answer, once: whether they are there (movePlayers.ts MoveRoom). */
export function movePressed(scope: RoomScope, sceneId: string): (there: boolean) => void {
  const view = scope.get(arrivalRoomSlot).room?.read().view;
  const left = companionsNow(scope);
  const { gen } = step(scope, { t: "pressed", sceneId: view ? mainFloorId(view, sceneId) : sceneId });
  return (there) => {
    step(scope, { t: "answered", gen, there, left });
    // The store tells an answer after the change it brought, so the room is to be read again for the record it made.
    arrivalRoomChanged(scope);
  };
}

/** The notice of the occurrence `gen` as the room stands now, for a line that is said a moment after it was drawn. Null once that notice is gone or the Room has ended. */
export function arrivalNow(scope: RoomScope, gen: number): ArrivalShown {
  const s = scope.get(arrivalRoomSlot).room?.read();
  const record = scope.get(arrivalSlot).getState();
  if (!s?.view || (record.made ?? record.moved)?.gen !== gen) return null;
  return arrivalShown(record, s.view, s.confirmed ?? null, s.sceneId);
}

/** Not now, or a Place press: the notice on screen is over for good. */
export function dismissArrival(scope: RoomScope): void {
  step(scope, { t: "dismissed" });
}

// ---------------------------------------------------------------- who is missing, and who stays

/** The main floor on screen, or null with none that is still in the room. */
function shownScene(view: Pick<RoomState, "scenes">, shownId: string | null): string | null {
  return shownId !== null && ownEntry(view.scenes, shownId) !== undefined ? mainFloorId(view, shownId) : null;
}

/** The main floor of the scene the server has the players on. */
function playersScene(confirmed: ConfirmedRoom | null): string | null {
  const on = confirmed?.meta.playerSceneId ?? null;
  // The helper reads only a scene's floor, which the narrower record holds.
  return on === null ? null : mainFloorId({ scenes: confirmed!.scenes as RoomState["scenes"] }, on);
}

/** The party with no token on any floor of the scene, in the Party bar's order. The dead stay where they fell, and a token the DM hid counts as there. */
export function missingParty(view: Pick<RoomState, "members" | "characters" | "tokens" | "scenes">, sceneId: string): Character[] {
  return partyBarCharacters(view).filter((c) => shownLife(c.actor) !== "dead" && !onSceneFloors(view, c.id, sceneId));
}

type Companion = { token: Token; character: Character };

/** The creatures the party brought that stand on the scene. A spell's object, such as a Spiritual Weapon, is no one to leave behind. */
function companionsOn(view: RoomState, sceneId: string): Companion[] {
  const party = new Map(partyBarCharacters(view).map((c) => [c.id, c]));
  return Object.values(view.tokens).flatMap((token) => {
    const character = token?.companion && token.kind !== "object" ? party.get(token.companion.of) : undefined;
    return token && character && sameScene(view, token.sceneId, sceneId) ? [{ token, character }] : [];
  });
}

function companionNames(view: RoomState, sceneId: string): Left["names"] {
  const labels = labelsFor(view, "dm");
  return companionsOn(view, sceneId).map(({ token, character }) => ({ character: character.id, companion: labelText(labelOf(labels, token)) }));
}

/**
 * The companions a move from this scene would leave behind. A DM's device
 * holds only the tokens of the scene it shows, so it can tell only while
 * that is the players' scene. Null where it cannot, or where there are none.
 */
export function companionsHere(view: RoomState, shownId: string | null, playersId: string | null): Left | null {
  const scene = playersId === null ? undefined : ownEntry(view.scenes, playersId);
  if (scene === undefined || shownId === null || !sameScene(view, shownId, scene.id)) return null;
  const names = companionNames(view, scene.id);
  return names.length === 0 ? null : { on: mainFloorId(view, scene.id), names };
}

/**
 * " Thistle's companion Wolf stays on Battle mat.", or nothing. It names the
 * companions still left behind: those whose character has none of that name
 * on the scene the players came to, while the old scene is in the room.
 */
function leftSentence(view: RoomState, { sceneId, left }: { sceneId: string; left: Left | null }): string {
  const on = left === null ? undefined : ownEntry(view.scenes, left.on);
  if (left === null || on === undefined) return "";
  const here = companionNames(view, sceneId);
  const names = left.names.flatMap(({ character, companion }) => {
    const owner = ownEntry(view.characters, character);
    return owner === undefined || here.some((h) => h.character === character && h.companion === companion) ? [] : [{ owner: owner.name, companion }];
  });
  if (names.length === 0) return "";
  if (names.length === 1) return ` ${names[0]!.owner}'s companion ${names[0]!.companion} stays on ${nameOf(on)}.`;
  return ` The companions ${partyNames(names.map((n) => n.companion))} stay on ${nameOf(on)}.`;
}

// ---------------------------------------------------------------- what the notice shows

/**
 * `scene` is the main floor, whose name the line says, and `floor` the one
 * on screen, where a move starts the players, as in the Scenes list.
 * `coDm` while the room has another DM, who sees the scene as well. `left`
 * is the sentence on the companions left behind, "" for none.
 */
export type ArrivalShown =
  | { t: "made"; scene: Scene; floor: Scene; playersOn: string | null; blackout: boolean; busy: boolean; coDm: boolean }
  | { t: "arrived"; scene: Scene; missing: Character[]; left: string; blackout: boolean }
  | null;

/**
 * The notice for the scene on screen, or null. Where the players are comes
 * from `confirmed`, never from `view`, which has them on the scene from the
 * press on, before the server answers.
 */
export function arrivalShown(record: ArrivalRecord, view: RoomState, confirmed: ConfirmedRoom | null, shownId: string | null): ArrivalShown {
  const floor = shownId === null ? undefined : ownEntry(view.scenes, shownId);
  const scene = floor && ownEntry(view.scenes, mainFloorId(view, floor.id));
  if (confirmed === null || scene === undefined) return null;
  const players = playersScene(confirmed);
  const blackout = view.meta.view?.blackout === true;
  if (record.made?.sceneId === scene.id) {
    const busy = movingTo(record, scene.id);
    if (players === scene.id && !busy) return null;
    const on = players === null || players === scene.id ? undefined : ownEntry(confirmed.scenes, players);
    return { t: "made", scene, floor: floor!, playersOn: on ? nameOf(on) : null, blackout, busy, coDm: hasCoDm(view) };
  }
  if (record.moved?.sceneId !== scene.id || players !== scene.id) return null;
  const missing = missingParty(view, scene.id);
  return missing.length === 0 ? null : { t: "arrived", scene, missing, left: leftSentence(view, record.moved), blackout };
}

/** What a DM hears whose page came back on a scene the players are not on (pages/placeKeeper.ts): the same words with no notice, or null once the players are there. */
export function aloneLine(view: RoomState, confirmed: ConfirmedRoom | null, shownId: string | null): string | null {
  const sceneId = shownScene(view, shownId);
  const shown = sceneId === null ? null : arrivalShown({ ...NO_ARRIVAL, made: { gen: 0, sceneId, left: null } }, view, confirmed, shownId);
  return shown === null ? null : arrivalLine(shown);
}

/**
 * Whether a scene made here stands with its notice, or is still on its way
 * to the screen, for the page's own reload to wait for (ArrivalNotice.tsx
 * keepArrival): a reload takes the notice, with its Move players here. A
 * scene the server refused, or one left before it opened, shows no notice to
 * answer.
 */
export function madeStands(record: ArrivalRecord, s: Pick<RoomView, "view" | "sceneId" | "sceneLoad">): boolean {
  const id = record.made?.sceneId;
  if (id === undefined || !s.view || ownEntry(s.view.scenes, id) === undefined) return false;
  return shownScene(s.view, s.sceneId) === id || s.sceneLoad?.requested === id;
}

/** Whether a DM besides this one is in the room, online or not. Two devices of one DM are one member. */
function hasCoDm(view: Pick<RoomState, "members">): boolean {
  return Object.values(view.members).filter((m) => m?.kind === "dm").length > 1;
}

const nameOf = (scene: Pick<Scene, "name">) => scene.name || "Untitled";

/** "Thistle", "Thistle and Bree", "Thistle, Bree and Pip", then "Thistle, Bree and 2 others", so a line of a large party stays one line. */
export function partyNames(names: readonly string[]): string {
  if (names.length <= 2) return names.join(" and ");
  return names.length === 3 ? `${names[0]}, ${names[1]} and ${names[2]}` : `${names[0]}, ${names[1]} and ${names.length - 2} others`;
}

const BLACKOUT = " Players see black until you end the blackout.";

/** The notice's line in parts, since it shows the scene's name in bold. */
export function arrivalWords(shown: NonNullable<ArrivalShown>): { lead: string; name: string; rest: string } {
  const name = nameOf(shown.scene);
  const end = shown.blackout ? BLACKOUT : "";
  if (shown.t === "made") return { lead: shown.coDm ? "Only DMs see " : "Only you see ", name, rest: `. ${shown.playersOn === null ? "Players have no map now." : `Players are on ${shown.playersOn}.`}${end}` };
  const names = partyNames(shown.missing.map((c) => c.name));
  return { lead: "Players are on ", name, rest: `. ${names} ${shown.missing.length === 1 ? "has" : "have"} no token here.${shown.left}${end}` };
}

/** The same line as it is said. */
export function arrivalLine(shown: NonNullable<ArrivalShown>): string {
  const { lead, name, rest } = arrivalWords(shown);
  return `${lead}${name}${rest}`;
}

function settledLine(view: RoomState, moved: { sceneId: string; left: Left | null }): string {
  return `Players are on ${nameOf(view.scenes[moved.sceneId]!)}.${leftSentence(view, moved)}${view.meta.view?.blackout === true ? BLACKOUT : ""}`;
}

/** The Place button's words: the one character's name, or all of them at once. */
export function placeLabel(missing: readonly Pick<Character, "name">[]): string {
  return missing.length === 1 ? `Place ${missing[0]!.name}` : "Place their tokens";
}

// ---------------------------------------------------------------- placing the party

/**
 * The tokens one tap puts down for the party: each character that still
 * needs one, so one placed, dead, deleted or out of the party since the
 * press is skipped. Each takes the nearest free spot for its own size, on
 * the tap's side of the walls, and one with no room there is left out.
 */
export function partyDrop(view: RoomState, scene: Scene, world: Point, ids: readonly string[], newId: () => string): TokenInput[] {
  const occupied = occupiedBoxes(Object.values(view.tokens), scene.id);
  return stillMissing(missingParty(view, scene.id), ids).flatMap((character) => {
    const footprint = sizeFootprint(character.size);
    const [at] = spotsRound(view, scene, { center: world, footprint, occupied });
    if (!at) return [];
    occupied.push({ ...at, ...footprint });
    return [placeOnGround(view.buildChunks, characterToken(view, character, { id: newId(), sceneId: scene.id, at }))];
  });
}

/** Who of those the tap was for has no token among `tokens`, in the words that say so, or null for nobody. */
function partyLeftOut(view: RoomState, scene: Scene, ids: readonly string[], tokens: readonly TokenInput[]): string | null {
  const left = stillMissing(missingParty(view, scene.id), ids).filter((c) => !tokens.some((t) => "ref" in t.actor && t.actor.ref === c.id));
  return left.length === 0 ? null : noRoomFor(partyNames(left.map((c) => c.name)));
}

function stillMissing(missing: readonly Character[], ids: readonly string[]): Character[] {
  return missing.filter((c) => ids.includes(c.id));
}

const NOBODY = "Nobody here needs a token now, so nothing was placed.";

/** What Add token holds for the notice's Place: every character of `ids` at one tap, as one undo step. */
export function partyPending(ids: readonly string[], names: readonly string[]): Extract<Pending, { kind: "batch" }> {
  // The words and the warning ask with the view alone. A DM's device holds only the tokens of the scene it shows, and another scene ends the placing, so a token held is one there.
  const waiting = (view: RoomState): Character[] => {
    const here = new Set(Object.values(view.tokens).flatMap((t) => (t !== undefined && "ref" in t.actor ? [t.actor.ref] : [])));
    return partyBarCharacters(view).filter((c) => ids.includes(c.id) && shownLife(c.actor) !== "dead" && !here.has(c.id));
  };
  return {
    kind: "batch",
    what(view) {
      const now = view ? waiting(view).map((c) => c.name) : [];
      return partyNames(now.length > 0 ? now : names);
    },
    preview(world, ctx) {
      const { view } = ctx.getState();
      return view ? partyDrop(view, ctx.scene, world, ids, ctx.actions.newId) : [];
    },
    place(world, ctx): Placed {
      const { view } = ctx.getState();
      const tokens = view ? partyDrop(view, ctx.scene, world, ids, ctx.actions.newId) : [];
      const leftOut = view ? partyLeftOut(view, ctx.scene, ids, tokens) : null;
      if (tokens.length === 0) return { placed: null, why: leftOut ?? NOBODY };
      const group = ctx.actions.newId();
      let placed: string | null = null;
      for (const token of tokens) if (ctx.actions.dispatch({ t: "token.create", token }, { group }) !== null) placed = token.id;
      return placed === null ? { placed, why: null } : { placed, ...(leftOut !== null ? { leftOut } : {}) };
    },
    party: (view) => waiting(view).map((c) => c.id),
  };
}

// ---------------------------------------------------------------- the New scene form

export type NewSceneKind = "mat" | "map" | "builder" | "dungeon";

/**
 * Opens Scenes at New scene with the kind picked, as a press on its button
 * would. While the form uploads or makes a scene it only opens, since a
 * pick would end that work, and a full room has no kinds to pick, so it
 * goes to the line that says why. False for a kind whose part is
 * hidden on this device.
 */
export function openNewScene(scope: RoomScope, ui: Pick<RoomUi, "openPanel">, kind: NewSceneKind): boolean {
  if ((kind === "builder" || kind === "dungeon") && !moduleShown(kind, "dm")) return false;
  const view = scope.get(arrivalRoomSlot).room?.read().view;
  if (view && Object.keys(view.scenes).length >= LIMITS.scenesPerRoom) return openAt(scope, ui, { panel: "scenes", anchor: "scenes.new" });
  const busy = scope.get(roomPasteSlot).getState().busy.scene;
  return openAt(scope, ui, { panel: "scenes", page: NEW_SCENE_PAGE, anchor: `scenes.new.${kind}`, ...(busy ? {} : { press: true }) });
}
