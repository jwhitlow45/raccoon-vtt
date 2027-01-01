import type { Character, InitEntry, MemberId, RoomState, Scene, Token } from "#shared/model.ts";
import { coveredToken, tokenOpenness } from "#shared/players.ts";
import { floorsOf, sameScene } from "#shared/rules/floors.ts";
import { creatureKey } from "#shared/rules/initiative.ts";
import { cutCreature } from "../../lib/boardText.ts";
import { labelOf, labelText, type Label, type Labels } from "../../lib/labels.ts";
import { sceneGate, type SceneGate } from "../../lib/scene.ts";
import { labelsOf } from "../../state/labels.ts";
import type { You } from "../../state/types.ts";
import { SHORT_LANDSCAPE_MAX } from "../encounter/band.ts";
import { staysAway, type JoinsAway } from "../encounter/joinAway.ts";
import { entryActor, hasStarted, isDefeated, ownCandidates, ownsEntry } from "../encounter/logic.ts";
import { nextOwnToken } from "../find/findToken.ts";
import { ownsCharacter, ownsToken } from "../tokens/access.ts";
import { sizeFootprint } from "../tokens/factory.ts";
import { ownSpotRefusal } from "../tokens/ownSpot.ts";
import { newCharacterState, placementScene } from "../tokens/playerCharacters.ts";
import { mapIsBlack, needsLight, sensesOf } from "../vision/blackMap.ts";
import { lightOf } from "../vision/settings.ts";
import { visionOn } from "../vision/sightMode.ts";

/*
 * What a player who has just arrived does next: make a character, put it on
 * the map, or join the fight. Nothing on the map said so, and new players
 * found the way only by opening every panel. One step at a time, the first
 * that holds, for the notice over the map, Find my token with nothing to
 * find, and the name menu. Last of all, a map that is all black says why,
 * since a new player took it for a page that had not loaded.
 *
 * Everything is read from the player's own copy of the room, so a step
 * tells them nothing their panels do not.
 */

/** What this player's copy of the room holds, as sent or with this device's own edits on top. */
export type StepView = RoomState;

export type StepKind = "make" | "ask" | "place" | "dmPlaces" | "join" | "black";

/** A step's button. `text` is drawn, its name cut, and `whole` is the same words for a screen reader and the tooltip. */
export type StepButton = {
  does: { t: "create" } | { t: "place"; characterId: string } | { t: "join"; tokenId: string };
  text: string;
  whole: string;
  /** The same two where no words stand beside the button (noticeForm `row`), so it names the creature itself. */
  row: { text: string; whole: string };
};

export type NextStep = {
  kind: StepKind;
  /** What a Dismiss keeps away: the player's want of a character, their tokens on the players' scene, one creature (creatureKey) for the fight, or one reason for one scene's black map. */
  subject: string;
  /** Said and described, with whole names. */
  words: string;
  /** Drawn, with names cut. */
  shown: string;
  buttons: readonly StepButton[];
};

/** The panel that holds the step's own action, which the notice gives way to while it is on screen, or null where no panel does. */
export function panelOf(kind: StepKind): "characters" | "tracker" | null {
  if (kind === "black") return null;
  return kind === "join" ? "tracker" : "characters";
}

/** Whether a step says that the player has no token here, as Find my token does with none to find. The fight's and a black map's say something else. */
export function saysNoToken(step: Pick<NextStep, "kind"> | null): boolean {
  return step !== null && panelOf(step.kind) === "characters";
}

/** Characters of a name that the notice and the toast draw. */
export const NAME_CHARS = 24;
/** Place buttons that stand at once. The rest are in Characters. */
const PLACE_MOST = 3;

/**
 * A creature's name in NAME_CHARS characters, cut as the board cuts one, so
 * its number stays ("Goblin of the Windswe… 2"). The board gives up on a
 * cut that keeps too few letters of a name, and a button must say
 * something, so then the text is cut wherever it ends.
 */
export function shortLabel(label: Label): string {
  const whole = labelText(label);
  if (lengthOf(whole) <= NAME_CHARS) return whole;
  return cutCreature(label.name, label, NAME_CHARS, 1, lengthOf) ?? `${[...whole].slice(0, NAME_CHARS - 1).join("").trimEnd()}…`;
}

const lengthOf = (text: string) => [...text].length;

type StepInput = {
  view: StepView | null;
  memberId: MemberId;
  role: You["role"];
  /** View as a player, or a table's display, where nobody is there to take the step. */
  preview: boolean;
  gate: SceneGate;
  labels: Labels;
  /** Subjects dismissed on this page. */
  dismissed: ReadonlySet<string>;
  away: JoinsAway;
};

const CREATE: StepButton = { does: { t: "create" }, text: "Make your character", whole: "Make your character", row: { text: "Make your character", whole: "Make your character" } };

/**
 * The step now, or null. The token kinds hold while Find my token finds none
 * (nextOwnToken), so the two never disagree, and for the character that
 * takes over from a dead one (takesOver). With no scene shown a player can
 * still make a character, and nothing else.
 */
export function nextStep(input: StepInput): NextStep | null {
  const { view, memberId, gate } = input;
  if (!view || input.role !== "player" || input.preview || gate.kind === "blackout" || gate.kind === "wait") return null;
  const scene = gate.kind === "ready" ? gate.scene : null;
  const over = scene !== null && takesOver(view, memberId, scene);
  const placed = scene !== null && !over && nextOwnToken({ view, sceneId: scene.id, memberId, lastId: null }) !== null;
  const kept = (step: NextStep | null) => (step && !input.dismissed.has(step.subject) ? step : null);
  return (placed ? joinStep(input, view, scene) : kept(characterStep(view, memberId, scene, over))) ?? kept(scene && blackStep(input, view, scene));
}

/**
 * The map is all black, and why as far as the player's own copy tells. On a
 * Dark scene it names the first character of theirs there that a light would
 * help. Anything else, such as a wall, a blindfold or a darkness the DM laid,
 * gets the same words, so they never tell which it is.
 *
 * A Dismiss holds for what these words said and not for the scene, so once
 * the DM turns a map they were showing by hand into a dark one, the player
 * hears of it. The subject is therefore no finer than the words: it would
 * come back as one hidden cause gave way to another, and tell so.
 */
function blackStep(input: StepInput, view: StepView, scene: Scene): NextStep | null {
  if (!mapIsBlack(view, scene)) return null;
  const about = (words: "reveal" | "dark" | "other") => `black:${words}:${scene.id}`;
  if (!visionOn(scene)) return plain("black", about("reveal"), "You can't see any of this map yet. The DM shows it as you go.");
  const inDark = lightOf(scene) === "dark" ? Object.values(view.tokens).filter((t) => t.sceneId === scene.id && ownCharacter(view, input.memberId, t) && helpedByLight(view, t)) : [];
  const [first] = inDark.map((t) => ({ id: t.id, label: labelOf(input.labels, t) })).sort((a, b) => labelText(a.label).localeCompare(labelText(b.label)) || (a.id < b.id ? -1 : 1));
  if (first) return named("black", about("dark"), first.label, (name) => `It's too dark for ${name} to see. To carry a light, open ${name}'s action bar in full and choose Light.`, []);
  return plain("black", about("other"), "You can't see any of this map yet. If that seems wrong, ask the DM.");
}

/**
 * A character awake and with open eyes that carries no light and has no
 * sense for the dark. Not one the DM has hidden from the players: it sees
 * nothing for them, with a light or without (shared/rules/vision.ts), and it
 * gets the same words as any other cause.
 */
function helpedByLight(view: StepView, token: Token): boolean {
  if (token.visibility !== "all") return false;
  const actor = entryActor(view, { tokenId: token.id });
  if (!actor || actor.life !== "alive" || actor.effects?.some((e) => e.key === "unconscious" || e.key === "blinded")) return false;
  return needsLight({ light: token.light, senses: sensesOf(actor) });
}

/**
 * Whether every character of theirs on the scene is dead while a living one
 * of theirs is off it, the one made to go on playing (D-261222-988). A
 * lent creature still on the map does not stand in for a character.
 */
function takesOver(view: StepView, memberId: MemberId, scene: Scene): boolean {
  const here = Object.values(view.tokens).filter((t) => sameScene(view, t.sceneId, scene.id) && ownCharacter(view, memberId, t));
  const living = Object.values(view.characters).some((c) => ownsCharacter(memberId, c) && !isDefeated(c.actor));
  return living && here.length > 0 && here.every((t) => isDefeated(entryActor(view, { tokenId: t.id })));
}

/** `over` says a dead character of theirs is on the map, so the words speak of the others alone. */
function characterStep(view: StepView, memberId: MemberId, scene: Scene | null, over: boolean): NextStep | null {
  const owned = Object.values(view.characters).filter((c) => c && ownsCharacter(memberId, c));
  if (owned.length === 0) {
    if (newCharacterState(view, memberId).allowed) return plain("make", "char", "You have no character yet. Make one here, or ask the DM to give you one.", [CREATE]);
    return plain("ask", "char", "You have no character yet. Ask the DM to give you one.");
  }
  const start = view.meta.playerSceneId;
  if (!scene || start === null) return null;
  const living = owned.filter((c) => !isDefeated(c.actor)).sort(byName);
  const [first, second] = living;
  if (!first) return null;
  // The start floor's id, which stays the same on every floor the player looks at.
  const subject = `token:${start}`;
  // Only the DM can place one that no press of the player's would, as any on a black map with nobody of the party on it (tokens/ownSpot.ts).
  const on = view.meta.settings.playersCreateCharacters === true ? placementScene(view, scene.id) : undefined;
  const buttons = on ? living.filter((c) => ownSpotRefusal(view, on, sizeFootprint(c.size)) === null).slice(0, PLACE_MOST).map(placeButton) : [];
  const placed = buttons.length > 0;
  const several = `Your ${over ? "other " : ""}characters are not on the map yet.`;
  if (second) return plain(placed ? "place" : "dmPlaces", subject, placed ? several : `${several} The DM puts them there.`, buttons);
  return named(placed ? "place" : "dmPlaces", subject, first, (name) => (placed ? `${name} is not on the map yet.` : `${name} is not on the map yet. The DM puts it there.`), buttons);
}

/**
 * The one creature the player is asked to bring in (D-261222-756): their
 * own character before anything lent to them, and only until a living one of
 * theirs is in the order. One that stays away offers nobody else in its place,
 * since a Dismiss for Thistle is no question about the mule. Every floor
 * of the scene counts, lowest first, so the one asked stays the same as the
 * player looks at another floor. A fight the DM has not started asks nobody
 * (D-261222-987).
 */
function joinStep(input: StepInput, view: StepView, scene: Scene): NextStep | null {
  const { memberId, labels } = input;
  if (!view.encounter || !hasStarted(view.encounter)) return null;
  const rows = view.encounter.entries;
  const candidates = floorsOf(view, scene.id)
    .flatMap((floor) => ownCandidates(view, memberId, floor.id, labels))
    .filter((t) => !isDefeated(entryActor(view, { tokenId: t.id })));
  const owned = candidates.filter((t) => ownCharacter(view, memberId, t));
  const own = owned.find((t) => !coveredToken(view, t)) ?? owned[0];
  const first = own ?? candidates[0];
  const inAlready = rows.some((e) => !isDefeated(entryActor(view, e)) && (own ? ownCharacterRow(view, memberId, e) : ownsEntry(view, memberId, e)));
  if (!first || inAlready) return null;
  const keyOf = (t: Token) => creatureKey(view, { tokenId: t.id });
  const creature = keyOf(first);
  if (creature === undefined || staysAway(input.away, creature)) return null;
  // Each floor offers a creature by the token that says most of whose it is (ownCandidates), and another floor may have one that says more.
  const token = candidates.filter((t) => keyOf(t) === creature).reduce((best, t) => (tokenOpenness(view, t) > tokenOpenness(view, best) ? t : best), first);
  const label = labelOf(labels, token);
  const join: StepButton = {
    does: { t: "join", tokenId: token.id },
    text: "Join the fight",
    whole: "Join the fight",
    row: { text: `Join with ${shortLabel(label)}`, whole: `Join with ${labelText(label)}` },
  };
  return named("join", creature, label, (name) => `A fight is on, and ${name} is not in it yet.`, [join]);
}

/** A character the player plays, or a player character's token that has none behind it. One the DM lent through its token alone is somebody else's. */
function ownCharacter(view: StepView, memberId: MemberId, token: Token): boolean {
  if ("ref" in token.actor) {
    const character = view.characters[token.actor.ref];
    return character !== undefined && ownsCharacter(memberId, character);
  }
  return token.kind === "pc" && ownsToken(view, memberId, token);
}

function ownCharacterRow(view: StepView, memberId: MemberId, row: InitEntry): boolean {
  const token = row.tokenId !== undefined ? view.tokens[row.tokenId] : undefined;
  if (token) return ownCharacter(view, memberId, token);
  const character = row.characterId !== undefined ? view.characters[row.characterId] : undefined;
  return character !== undefined && ownsCharacter(memberId, character);
}

function placeButton(character: Character): StepButton {
  const button = { text: `Place ${shortLabel({ name: character.name })}`, whole: `Place ${character.name}` };
  return { does: { t: "place", characterId: character.id }, ...button, row: button };
}

const byName = (a: Character, b: Character) => a.name.localeCompare(b.name) || (a.id < b.id ? -1 : 1);

function plain(kind: StepKind, subject: string, words: string, buttons: readonly StepButton[] = []): NextStep {
  return { kind, subject, words, shown: words, buttons };
}

/** Only the name is ever cut, never the words around it. */
function named(kind: StepKind, subject: string, label: Label, say: (name: string) => string, buttons: readonly StepButton[]): NextStep {
  return { kind, subject, words: say(labelText(label)), shown: say(shortLabel(label)), buttons };
}

// ---------------------------------------------------------------- the page's own reads

/** What this page keeps from the notice: what the player dismissed and the creatures it no longer offers for the fight. */
export type Kept = { dismissed: ReadonlySet<string>; away: JoinsAway };

/** Nothing kept away, for Find my token and the name menu, which answer a press and so say the step whatever was dismissed. */
const NOTHING_KEPT: Kept = { dismissed: new Set(), away: new Map() };

/** The step of the page this state is, or of its confirmed copy passed as `view`. */
export function stepOf(s: { view: StepView | null; you: You | null; sceneId: string | null }, preview: boolean, kept: Kept = NOTHING_KEPT): NextStep | null {
  if (!s.you) return null;
  const { role, memberId } = s.you;
  return nextStep({ view: s.view, memberId, role, preview, gate: sceneGate({ view: s.view, sceneId: s.sceneId, role }), labels: labelsOf({ view: s.view, you: s.you }), ...kept });
}

// ---------------------------------------------------------------- its forms and its toast

/**
 * The notice's form in a room `height` layout px tall. Under 360 the map
 * between the bars has no room for words over buttons, so the button says
 * what the words would. Under SHORT_LANDSCAPE_MAX one Place button stands,
 * the first by name.
 */
export function noticeForm(height: number): { row: boolean; places: number } {
  if (height < ONE_ROW_UNDER) return { row: true, places: 1 };
  return { row: false, places: height < SHORT_LANDSCAPE_MAX ? 1 : PLACE_MOST };
}

const ONE_ROW_UNDER = 360;

/** What Find my token says when the player has no token here: the step that gets them one, with its button where one press does it. */
export function findNoneToast(step: NextStep | null): { text: string; button: StepButton | null } {
  switch (step?.kind) {
    case "make":
      return { text: "You have no character yet.", button: CREATE };
    case "place": {
      const [only, another] = step.buttons;
      if (another) return { text: `${step.shown} Place one from Characters.`, button: null };
      return { text: step.shown, button: only ?? null };
    }
    case "ask":
    case "dmPlaces":
      return { text: step.shown, button: null };
    default:
      return { text: "You have no token on this scene.", button: null };
  }
}

/** What a press of Find my token would say of the page this state is, or null while it has a token to go to or nothing to look in. */
export function findNone(s: { view: StepView | null; you: You | null; sceneId: string | null }, preview: boolean): { text: string; button: StepButton | null } | null {
  const { view, you, sceneId } = s;
  if (!view || !you || !sceneId || nextOwnToken({ view, sceneId, memberId: you.memberId, lastId: null })) return null;
  return findNoneToast(stepOf(s, preview));
}

// ---------------------------------------------------------------- its speech

/**
 * Which step the page has said, and how many times it offered one to the
 * room's voice. The voice says each key once, so every offer has its own.
 */
export type Voice = { readonly said: string | null; readonly offers: number };

export const SILENT: Voice = { said: null, offers: 0 };

const idOf = (step: Pick<NextStep, "kind" | "subject">) => `${step.kind} ${step.subject}`;

/**
 * The voice after the page heard `confirmed`, the step of what the server
 * has taken. The step said is let go once another holds or none, so one
 * that comes back after a Dismiss is said again. Behind a blackout or a
 * load no step holds and nothing is known, so nothing is let go.
 */
export function letGo(voice: Voice, confirmed: NextStep | null, gate: SceneGate["kind"]): Voice {
  if (voice.said === null || gate !== "ready" || (confirmed && idOf(confirmed) === voice.said)) return voice;
  return { ...voice, said: null };
}

/**
 * What to say now, or null. `drawn` may hold this device's own unanswered
 * edits. Only the confirmed step's words are spoken, and only while the box
 * shows that same step: a rename or a token the server may still refuse is
 * never read out as fact.
 */
export function toSay(voice: Voice, drawn: NextStep | null, confirmed: NextStep | null): { id: string; key: string; words: string } | null {
  if (!confirmed) return null;
  const id = idOf(confirmed);
  const words = id === voice.said ? null : saysStill(id, drawn, confirmed);
  return words === null ? null : { id, key: `next:${id}:${voice.offers}`, words };
}

/** The words of the step `id` as they are now, or null once the box shows it no longer, whatever took the box away, or the server holds another. */
export function saysStill(id: string, drawn: NextStep | null, confirmed: NextStep | null): string | null {
  return drawn && confirmed && idOf(drawn) === id && idOf(confirmed) === id ? confirmed.words : null;
}
