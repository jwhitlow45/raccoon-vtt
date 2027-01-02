import { pointerWords } from "../../lib/pointerWords.ts";
import type { JournalAccess, JournalPage, Member, Pin, RoomState } from "#shared/model.ts";
import { pinReaders } from "#shared/project.ts";
import { playersSee } from "#shared/rules/floors.ts";
import { MAX_NAME, type OpOf, type PinInput } from "#shared/protocol.ts";
import { viewToScreen, type Camera, type Point } from "../../lib/camera.ts";
import { TOP_DOWN, toView, type View, type ViewPoint } from "../../lib/view.ts";
import { TAP_SLOP_PX } from "../../lib/gestures.ts";
import type { OpAnswer, OpRefusal } from "../../state/types.ts";
import { cleanLabelText } from "../builder/labelEdit.ts";
import { placeKind } from "../floors/words.ts";

/**
 * Map pins on this side (docs/design/design-v1-dm-tools.md 3.8): the marker's
 * shape and its tap target, what a tap with the Pin tool does, who will see
 * a pin, and the pane's draft with its one safety rule. Plain functions, so
 * they run under node --test.
 */

/** The marker's height on screen, tip to top, at any zoom. */
export const PIN_HEIGHT_PX = 28;
const HEAD_RADIUS_PX = 9;
/** From the tip up to the head's center. */
export const HEAD_CENTER_PX = PIN_HEIGHT_PX - HEAD_RADIUS_PX;
/** The marker answers a finger within this much of its middle: a 44 px target around a 28 px marker. */
const HIT_RADIUS_PX = 22;
/** A pin's label shows under it from this zoom up, where it reads as part of the map rather than clutter. */
export const LABEL_MIN_CELL_PX = 24;

/**
 * The marker's outline in screen pixels, the tip at the origin: a round
 * head over a point, as one closed line so its outline has no seam.
 */
export function pinOutline(steps = 20): number[] {
  const r = HEAD_RADIUS_PX;
  const h = HEAD_CENTER_PX;
  // The two points where lines from the tip touch the head.
  const alpha = Math.acos(r / h);
  const start = Math.PI / 2 + alpha;
  const sweep = 2 * Math.PI - 2 * alpha;
  const points: number[] = [];
  for (let i = 0; i <= steps; i++) {
    const a = start + (sweep * i) / steps;
    points.push(Math.round(r * Math.cos(a) * 100) / 100, Math.round((-h + r * Math.sin(a)) * 100) / 100);
  }
  points.push(0, 0);
  return points;
}

/**
 * Where pins stand in the board's view: the view, and the drawn ground
 * under a point in cells of height (docs/design/design-v1-isometric-view.md 5.3,
 * a pin upright at its drawn ground). Top-down's when left out.
 */
export type PinView = { view: View; ground: (x: number, y: number) => number };

const FLAT: PinView = { view: TOP_DOWN, ground: () => 0 };

/** A pin's tip in view units: on its point, at the drawn ground under it in Isometric. */
export function pinTip(pin: Pick<Pin, "x" | "y">, shown: PinView = FLAT): ViewPoint {
  return toView(shown.view, pin, shown.view.kind === "isometric" ? shown.ground(pin.x, pin.y) : 0);
}

/** The pin under a screen point, the nearest when two overlap, or null. Pins are drawn at a fixed screen size, so this works in pixels. */
export function pinAt<P extends Pick<Pin, "id" | "x" | "y">>(pins: readonly P[], camera: Camera, screen: Point, shown: PinView = FLAT): P | null {
  let best: P | null = null;
  let bestDist = HIT_RADIUS_PX;
  for (const pin of pins) {
    const tip = viewToScreen(camera, pinTip(pin, shown));
    const d = Math.hypot(screen.x - tip.x, screen.y - (tip.y - PIN_HEIGHT_PX / 2));
    if (d <= bestDist) {
      best = pin;
      bestDist = d;
    }
  }
  return best;
}

/**
 * The pin of a scene under a screen point, as a tap with the Select tool
 * finds it (PinController.ts useTapPin), or null. The height readout yields to
 * it, since the pin answers that tap itself.
 */
export function pinUnder(view: { pins: Readonly<Record<string, Pin | undefined>> } | null, sceneId: string, camera: Camera, screen: Point, shown: PinView = FLAT): Pin | null {
  if (!view) return null;
  const pins = Object.values(view.pins).filter((pin): pin is Pin => !!pin && pin.sceneId === sceneId);
  return pinAt(pins, camera, screen, shown);
}

/**
 * Whether a lifted press is a tap on a pin with the Select tool: one finger
 * that lifts within the tap slop of where it landed, so a pan or a pinch
 * that starts on a pin does nothing, and one not held until the
 * hold-to-ping fired (features/pings/hold.ts), so a ping on a pin does not
 * open it.
 */
export function pinTapCounts(input: { start: Point; end: Point; several: boolean; held: boolean }): boolean {
  if (input.several || input.held) return false;
  return Math.hypot(input.end.x - input.start.x, input.end.y - input.start.y) <= TAP_SLOP_PX;
}

/** The marker's box on screen, for placing the pane beside it: its tip where the board stands it (`pinTip`), at the drawn ground in Isometric. */
export function pinScreenBox(pin: Pick<Pin, "x" | "y">, camera: Camera, shown: PinView = FLAT): { x0: number; y0: number; x1: number; y1: number } {
  const tip = viewToScreen(camera, pinTip(pin, shown));
  return { x0: tip.x - HEAD_RADIUS_PX, y0: tip.y - PIN_HEIGHT_PX, x1: tip.x + HEAD_RADIUS_PX, y1: tip.y };
}

export type PinToolTap =
  /** "Pin to the map" waits for this tap: place the pin linked to its page. */
  | { kind: "placeLinked"; pageId: string }
  | { kind: "open"; pinId: string }
  /** A tap away from the open pane closes it, placing nothing, as a label's pane does. */
  | { kind: "close" }
  | { kind: "place" };

/** What a tap with the Pin tool does. */
export function pinToolTap(input: { placing: { pageId: string } | null; hit: string | null; paneOpen: boolean }): PinToolTap {
  if (input.placing) return { kind: "placeLinked", pageId: input.placing.pageId };
  if (input.hit !== null) return { kind: "open", pinId: input.hit };
  return input.paneOpen ? { kind: "close" } : { kind: "place" };
}

type Pages = RoomState["journal"];
type Members = Readonly<Record<string, Pick<Member, "name">>>;

/** Who will see the pin, once Done saves it. The fog and the scene can still hide it, which the pane says apart. */
const draftReaders = ({ dmOnly, pageId }: Pick<PinDraft, "dmOnly" | "pageId">, pages: Pages): JournalAccess => pinReaders({ visibility: dmOnly ? "dm" : "all", pageId: pageId ?? undefined }, pages);

/** The same in words. */
export function pinAudience(draft: Pick<PinDraft, "dmOnly" | "pageId">, pages: Pages, members: Members): string {
  const readers = draftReaders(draft, pages);
  if (readers === "dm") return "Only the DM";
  if (readers === "all") return "Every player";
  return `Players who can read ${pages[draft.pageId!]!.title}: ${members[readers.member]?.name ?? "a player"}`;
}

const sameReaders = (a: JournalAccess, b: JournalAccess): boolean => (typeof a === "object" && typeof b === "object" ? a.member === b.member : a === b);

export type PinDraft = {
  label: string;
  pageId: string | null;
  color: string;
  dmOnly: boolean;
  /**
   * Why DM only was turned on for the DM rather than by them, so the pane
   * names the real reason: a change away from a restricted page (withPage),
   * or the linked page's deletion on another device (withPageGone).
   */
  autoDmOnly: false | "restricted" | "deleted";
};

export function pinDraftOf(pin: Pin): PinDraft {
  return { label: pin.label ?? "", pageId: pin.pageId ?? null, color: pin.color, dmOnly: pin.visibility === "dm", autoDmOnly: false };
}

/**
 * The draft with its linked page changed. A pin linked to a page that is
 * DM only or private to one player reaches at most that page's readers, so
 * dropping that link, or moving it to another page, could show the pin to
 * people who never saw it. Such a change turns DM only on in the same save,
 * and the DM can turn it off again before saving. Going back to the stored
 * page undoes what this did.
 */
export function withPage(stored: Pick<Pin, "pageId" | "visibility">, draft: PinDraft, pageId: string | null, pages: Pages): PinDraft {
  const old = stored.pageId === undefined ? undefined : pages[stored.pageId];
  const restricted = old !== undefined && old.access !== "all";
  const leaving = pageId !== (stored.pageId ?? null);
  if (leaving && restricted && !draft.dmOnly) return { ...draft, pageId, dmOnly: true, autoDmOnly: "restricted" };
  if (!leaving && draft.autoDmOnly === "restricted") return { ...draft, pageId, dmOnly: stored.visibility === "dm", autoDmOnly: false };
  return { ...draft, pageId };
}

/**
 * The draft once its linked page is gone, deleted on another DM device
 * while the pane was open. The deletion unlinked the stored pin and made it
 * DM only (shared/reducer/journal.ts), so the draft takes that state and
 * keeps the label and color typed. Otherwise the page picker would show "No
 * page" while the draft still named the deleted page, Done would be refused,
 * and a save made by picking around it would publish a pin the deletion had
 * hidden (LP5-NOTES-1). A draft whose page still exists comes back as it was.
 * The deletion hides the pin whatever the page's access, so the reason is
 * the deletion, and a draft the DM had already made DM only names none.
 */
export function withPageGone(draft: PinDraft, pages: Readonly<Record<string, unknown>>): PinDraft {
  if (draft.pageId === null || pages[draft.pageId] !== undefined) return draft;
  const turnedOn = !draft.dmOnly || draft.autoDmOnly !== false;
  return { ...draft, pageId: null, dmOnly: true, autoDmOnly: turnedOn ? "deleted" : false };
}

export function withDmOnly(draft: PinDraft, dmOnly: boolean): PinDraft {
  return { ...draft, dmOnly, autoDmOnly: false };
}

/**
 * What Done asks about before it saves: who sees the pin, what it says (its
 * label and its page), or both. Or the room refused the save, since another
 * change came first ("crossed"), which asks the same.
 */
export type PinQuestion = "readers" | "pin" | "both" | "crossed";

/**
 * A pin in its open pane. Other DMs may change the pin and its page
 * meanwhile, so what the DM has not touched follows the room, and Done sends
 * back no older value of it. By itself that could show players words not
 * meant for them: the DM's own, typed on a DM only pin that another DM then
 * shows, or another DM's label or page on a pin that this DM is about to
 * show. So the pane keeps what the DM last agreed to show and to whom, and
 * Done asks once before it saves anything else that a player would see.
 */
export type PinEdit = {
  draft: PinDraft;
  /** The fields that stand as the DM set them. The others follow the room. */
  touched: Readonly<Record<"label" | "pageId" | "color" | "dmOnly", boolean>>;
  /** Who would see the pin, and its label, page and DM only, at opening and as the DM chose since. What the DM writes while fewer would see it is for those alone. */
  agreed: PinSays & { readers: JournalAccess; dmOnly: boolean };
  /** Another DM had changed who sees the pin as this one picked a page. Such a pick agrees to no more players, until the DM sets DM only or Done asks. */
  unasked: boolean;
  /** What the last Done asked about, until the DM changes who sees the pin. */
  asked: PinQuestion | null;
};

type PinSays = Pick<PinDraft, "label" | "pageId">;

const sameSays = (a: PinSays, b: PinSays): boolean => a.label === b.label && a.pageId === b.pageId;

/** The readers that both hold. */
const bothRead = (a: JournalAccess, b: JournalAccess): JournalAccess => (a === "all" ? b : b === "all" || sameReaders(a, b) ? a : "dm");

/** All that the draft would show, and to whom, agreed to. */
const agreeing = (draft: PinDraft, pages: Pages): Pick<PinEdit, "agreed" | "unasked"> => ({ agreed: { readers: draftReaders(draft, pages), label: draft.label, pageId: draft.pageId, dmOnly: draft.dmOnly }, unasked: false });

export function pinEditOf(pin: Pin, pages: Pages): PinEdit {
  const draft = pinDraftOf(pin);
  return { draft, touched: { label: false, pageId: false, color: false, dmOnly: false }, ...agreeing(draft, pages), asked: null };
}

/**
 * The DM's own change. A field put back as the room has it follows the room
 * again. Setting DM only agrees to all that the pane shows then. Picking a
 * page agrees to that page and its readers, and writing a label to the
 * label, but neither to what another DM has changed meanwhile.
 */
export function changePin(edit: PinEdit, pin: Pin, pages: Pages, change: (draft: PinDraft) => PinDraft): PinEdit {
  const { draft: was, agreed } = edit;
  const draft = change(was);
  const room = pinDraftOf(pin);
  const touched = (field: keyof PinEdit["touched"]) => (draft[field] === was[field] ? edit.touched[field] : draft[field] !== room[field]);
  const next = { ...edit, draft, touched: { label: touched("label"), pageId: touched("pageId"), color: touched("color"), dmOnly: touched("dmOnly") } };
  const readers = draftReaders(draft, pages);
  // Read before DM only, which a picked page may turn on, and back off, by itself (withPage). That is no choice of the DM's.
  if (draft.pageId !== was.pageId) {
    // DM only counts by itself too: a pin that another DM shows has no reader yet while it links a page for the DM alone.
    const unasked = edit.unasked || was.dmOnly !== agreed.dmOnly || !sameReaders(draftReaders(was, pages), agreed.readers);
    return { ...next, agreed: { ...agreed, readers: unasked ? bothRead(agreed.readers, readers) : readers, pageId: draft.pageId, dmOnly: draft.dmOnly }, unasked, asked: null };
  }
  if (draft.dmOnly !== was.dmOnly) return { ...next, ...agreeing(draft, pages), asked: null };
  if (draft.label !== was.label) return { ...next, agreed: { ...agreed, readers: bothRead(agreed.readers, readers), label: draft.label, dmOnly: agreed.dmOnly || draft.dmOnly } };
  return next;
}

/** The edit as the room's pin and pages stand now. */
export function followPin(edit: PinEdit, pin: Pin, pages: Pages): PinEdit {
  const { draft: was } = edit;
  const room = pinDraftOf(pin);
  const gone = withPageGone(was, pages);
  // Deleting a page that only this draft links hides no pin in the room, so the DM only it turns on here is the draft's own.
  const touched = gone !== was && edit.touched.pageId ? { ...edit.touched, dmOnly: true } : edit.touched;
  const dmOnly = touched.dmOnly ? gone.dmOnly : room.dmOnly;
  const draft: PinDraft = {
    label: touched.label ? was.label : room.label,
    pageId: touched.pageId ? gone.pageId : room.pageId,
    color: touched.color ? was.color : room.color,
    dmOnly,
    autoDmOnly: dmOnly && gone.autoDmOnly,
  };
  return { ...edit, draft, touched };
}

/**
 * What Done must ask about before it sends this edit, or null. A new color
 * alone shows nobody anything new. Who sees the pin counts once it is not
 * who the DM agreed to and a player is among them.
 * The label and the page count once another DM has changed one and this save
 * would show it to players who don't get it from the room already.
 */
export function pinQuestion(edit: PinEdit, pin: Pin, pages: Pages): PinQuestion | null {
  const readers = draftReaders(edit.draft, pages);
  const commit = pinCommit(pin, edit.draft);
  if (readers === "dm" || commit.kind !== "put" || !tellsPlayers(commit.only)) return null;
  const shown = pinReaders(pin, pages);
  const says = !sameSays(edit.draft, edit.agreed) && shown !== "all" && !sameReaders(shown, readers);
  if (sameReaders(readers, edit.agreed.readers)) return says ? "pin" : null;
  return says ? "both" : "readers";
}

/** The edit once Done has asked, which the next Done answers. */
export function askPin(edit: PinEdit, pages: Pages, asked: PinQuestion): PinEdit {
  return { ...edit, ...agreeing(edit.draft, pages), asked };
}

/**
 * The edit once the room has refused its save, since another change to the
 * pin came first (docs/design/design-v1-two-at-once.md 6.1). The refusal
 * stands for the pane's own question: what the pane shows with that change
 * in it counts as agreed to, so the next Done goes and one crossing asks
 * once.
 */
export const crossedPin = (edit: PinEdit, pin: Pin, pages: Pages): PinEdit => askPin(followPin(edit, pin, pages), pages, "crossed");

const QUESTIONS: Readonly<Record<PinQuestion, string>> = {
  readers: "Who can see this pin has changed. ",
  pin: "This pin has changed. ",
  both: "This pin and who can see it have changed. ",
  // The room's refusal stands before it.
  crossed: "",
};

/** What the pane says after a Done that asked, in three parts, since the label in the middle changes as the DM types it. */
export type PinAsked = { before: string; label: string; after: string };

/**
 * The words after a Done that asked, or null once what it asked about has
 * changed again. They name what players will see, since the label and the
 * linked page may be scrolled out of view above them.
 */
export function pinAsked({ draft, agreed, asked }: PinEdit, pages: Pages, members: Members): PinAsked | null {
  const { readers } = agreed;
  if (asked === null || readers === "dm" || !sameSays(draft, agreed) || !sameReaders(readers, draftReaders(draft, pages))) return null;
  const who = typeof readers === "object" ? (members[readers.member]?.name ?? "One player") : "Every player";
  const label = cleanLabelText(draft.label);
  const page = asked !== "readers" && draft.pageId !== null ? pages[draft.pageId]?.title : undefined;
  return {
    before: `${QUESTIONS[asked]}${who} will see `,
    label: label === "" ? "it" : `“${label}”`,
    after: pointerWords(`${page === undefined ? "" : " and its page {page}"}. Tap Done again to save it.`, { page: page ?? "" }),
  };
}

/** `only` is the fields that the save changes. */
export type PinCommit = { kind: "put"; pin: PinInput; only: PinFields } | { kind: "unchanged" } | { kind: "tooLong" };

type PinFields = NonNullable<OpOf<"pin.put">["only"]>;

/** Whether a save of these fields can show players something new: the pin's words and who reads it can, and its color can't. */
const tellsPlayers = (only: PinFields): boolean => only.some((field) => field !== "color");

/** What Done sends (shared/pinReaders.ts pinDone): the pin as it stands now with the draft's fields, and which of them it changes. */
export function pinCommit(stored: Pin, draft: PinDraft): PinCommit {
  const label = draft.label === stored.label ? draft.label : cleanLabelText(draft.label);
  if (label.length > MAX_NAME) return { kind: "tooLong" };
  const pin: PinInput = { id: stored.id, sceneId: stored.sceneId, x: stored.x, y: stored.y, color: draft.color, visibility: draft.dmOnly ? "dm" : "all" };
  if (label !== "") pin.label = label;
  if (draft.pageId !== null) pin.pageId = draft.pageId;
  // An empty label, as an import can bring one, is none.
  const only = (["label", "pageId", "color", "visibility"] as const).filter((field) => pin[field] !== (stored[field] || undefined));
  return only.length === 0 ? { kind: "unchanged" } : { kind: "put", pin, only };
}

/** What the pane does once the server has answered its Done. */
export type PinSaveAnswer = { kind: "closed" } | { kind: "kept"; problem: string };

/**
 * The pane closes only once the server has taken the pin. A refused put
 * snaps the pin back on the map, so closing at once would drop what was
 * typed. A refusal, or an answer lost with the connection, keeps the pane
 * open with its draft and the reason.
 */
export function pinSaveAnswer(answer: OpAnswer, refusal?: OpRefusal): PinSaveAnswer {
  if (answer === "taken") return { kind: "closed" };
  if (answer === "unknown") return { kind: "kept", problem: "The connection dropped before the server answered, so this pin may not be saved. Your changes are still here. " + pointerWords("Tap Done to save them again.") };
  if (refusal?.code === "gone") return { kind: "kept", problem: "Not saved. The page it links to was deleted while you edited. Pick another page, or none." };
  return { kind: "kept", problem: refusal?.text ?? "Not saved. Your changes are still here." };
}

/** A pin players can never receive, which the DM's map draws faded: DM only, or linked to a page only the DM reads. */
export function dmOnlyPin(pin: Pick<Pin, "visibility" | "pageId">, pages: Readonly<Record<string, Pick<JournalPage, "access">>>): boolean {
  if (pin.visibility === "dm") return true;
  return pin.pageId !== undefined && pages[pin.pageId]?.access === "dm";
}

/**
 * What the pin's pane tells the DM when players cannot see the pin's place:
 * the kind of place they are on instead, or null when they see it. On a
 * scene with floors, players see a pin only on a floor they see now (floors
 * design 8.3), else only on the players' scene.
 */
export function playersAwayFrom(room: RoomState, sceneId: string): "floor" | "scene" | null {
  const seen = room.scenes[sceneId]?.floor !== undefined ? playersSee(room, sceneId) : room.meta.playerSceneId === sceneId;
  return seen ? null : placeKind(room, room.meta.playerSceneId ?? "", sceneId);
}
