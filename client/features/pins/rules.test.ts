import assert from "node:assert/strict";
import { describe, test } from "node:test";
import fc from "fast-check";
import type { JournalPage, Pin } from "#shared/model.ts";
import { holds } from "#shared/propertyTestutil.ts";
import { clientOpSchema, type PinInput } from "#shared/protocol.ts";
import { pinReaders } from "#shared/project.ts";
import { room, scene } from "#shared/testutil.ts";
import { editDraft, saveAnswered, saveSent, saveState } from "../journal/pendingSave.ts";
import { pointerWords } from "../../lib/pointerWords.ts";
import { isometric, toView } from "../../lib/view.ts";
import { viewToScreen } from "../../lib/camera.ts";
import { askPin, changePin, dmOnlyPin, followPin, PIN_HEIGHT_PX, pinAsked, pinAt, pinTip, pinAudience, pinCommit, pinDraftOf, pinEditOf, pinOutline, pinQuestion, pinSaveAnswer, pinTapCounts, pinToolTap, pinUnder, withDmOnly, withPage, withPageGone, playersAwayFrom, type PinAsked, type PinDraft, type PinEdit } from "./rules.ts";

const page = (id: string, title: string, access: JournalPage["access"]): JournalPage => ({ id, rev: 0, title, access, blocks: [] });
const PAGES = { all: page("all", "Tavern", "all"), dm: page("dm", "Villain plans", "dm"), thorn: page("thorn", "Old Map", { member: "m1" }), mira: page("mira", "Letter", { member: "m2" }) };
const MEMBERS = { m1: { name: "Thorn" }, m2: { name: "Mira" } };
const pin = (extra: Partial<Pin> = {}): Pin => ({ id: "p1", rev: 2, sceneId: "s1", x: 4.5, y: 3.25, color: "#f7df00", visibility: "all", ...extra });

describe("map pins", () => {
  test("the marker is 28 px from tip to head, and its tap target is 44 px across", () => {
    const pts = pinOutline();
    const ys = pts.filter((_, i) => i % 2 === 1);
    assert.equal(Math.min(...ys), -PIN_HEIGHT_PX);
    assert.equal(Math.max(...ys), 0);
    const camera = { x: 0, y: 0, scale: 40 };
    const pins = [pin()];
    // The tip is at (180, 130) on screen.
    assert.equal(pinAt(pins, camera, { x: 180, y: 116 })?.id, "p1");
    assert.equal(pinAt(pins, camera, { x: 180 + 21, y: 116 })?.id, "p1");
    assert.equal(pinAt(pins, camera, { x: 180 + 23, y: 116 }), null);
    assert.equal(pinAt(pins, { x: 0, y: 0, scale: 4 }, { x: 18, y: 13 - 14 })?.id, "p1", "one size on screen at any zoom");
  });

  test("the nearer of two overlapping pins takes the tap", () => {
    const pins = [pin({ id: "a", x: 1 }), pin({ id: "b", x: 1.5 })];
    assert.equal(pinAt(pins, { x: 0, y: 0, scale: 40 }, { x: 58, y: 116 })?.id, "b");
  });

  test("a Select tap on a pin is one finger lifted where it landed, and never a hold that pinged", () => {
    const start = { x: 180, y: 116 };
    assert.equal(pinTapCounts({ start, end: { x: 186, y: 120 }, several: false, held: false }), true);
    assert.equal(pinTapCounts({ start, end: { x: 186, y: 120 }, several: false, held: true }), false, "a hold-to-ping on a pin does not open it");
    assert.equal(pinTapCounts({ start, end: { x: 190, y: 116 }, several: false, held: false }), false, "a pan");
    assert.equal(pinTapCounts({ start, end: start, several: true, held: false }), false, "a pinch");
    const view = { pins: { p1: pin(), p2: pin({ id: "p2", sceneId: "s2" }) } };
    const camera = { x: 0, y: 0, scale: 40 };
    assert.equal(pinUnder(view, "s1", camera, start)?.id, "p1");
    assert.equal(pinUnder(view, "s3", camera, start), null, "a pin on another scene");
    assert.equal(pinUnder(null, "s1", camera, start), null);
  });

  test("in Isometric a pin stands at the drawn ground under it, and a tap finds it there, not where Top-down drew it", () => {
    const camera = { x: 300, y: 200, scale: 40 };
    const raised = { view: isometric(1), ground: (x: number, y: number) => (Math.floor(x) === 4 && Math.floor(y) === 3 ? 2 : 0) };
    const p = pin();
    const tip = pinTip(p, raised);
    assert.deepEqual(tip, toView(isometric(1), p, 2));
    const atTip = viewToScreen(camera, tip);
    const head = { x: atTip.x, y: atTip.y - PIN_HEIGHT_PX / 2 };
    assert.equal(pinAt([p], camera, head, raised)?.id, "p1");
    assert.equal(pinUnder({ pins: { p1: p } }, "s1", camera, head, raised)?.id, "p1");
    // The same press finds nothing where the flat ground would put the pin, 2 cells of height lower.
    assert.equal(pinAt([p], camera, head, { view: isometric(1), ground: () => 0 }), null);
    assert.deepEqual(pinTip(p), { x: p.x, y: p.y }, "Top-down's tip is the pin's point");
  });

  test("a tap with the Pin tool: a waiting page places a linked pin, a pin opens, away closes, else a new pin", () => {
    assert.deepEqual(pinToolTap({ placing: { pageId: "pg" }, hit: "p1", paneOpen: true }), { kind: "placeLinked", pageId: "pg" });
    assert.deepEqual(pinToolTap({ placing: null, hit: "p1", paneOpen: false }), { kind: "open", pinId: "p1" });
    assert.deepEqual(pinToolTap({ placing: null, hit: null, paneOpen: true }), { kind: "close" });
    assert.deepEqual(pinToolTap({ placing: null, hit: null, paneOpen: false }), { kind: "place" });
  });

  test("who will see a pin follows the projection's rule", () => {
    assert.equal(pinAudience({ dmOnly: true, pageId: "all" }, PAGES, MEMBERS), "Only the DM");
    assert.equal(pinAudience({ dmOnly: false, pageId: null }, PAGES, MEMBERS), "Every player");
    assert.equal(pinAudience({ dmOnly: false, pageId: "all" }, PAGES, MEMBERS), "Every player");
    assert.equal(pinAudience({ dmOnly: false, pageId: "dm" }, PAGES, MEMBERS), "Only the DM");
    assert.equal(pinAudience({ dmOnly: false, pageId: "thorn" }, PAGES, MEMBERS), "Players who can read Old Map: Thorn");
  });

  test("dropping or changing the link of a pin on a restricted page turns DM only on in the same save", () => {
    for (const from of ["dm", "thorn"]) {
      const stored = pin({ pageId: from });
      for (const to of [null, "all", "mira", "dm", "thorn"].filter((p) => p !== from)) {
        const next = withPage(stored, pinDraftOf(stored), to, PAGES);
        assert.equal(next.dmOnly, true, `${from} to ${to}`);
        assert.equal(next.autoDmOnly, "restricted");
        const commit = pinCommit(stored, next);
        assert.ok(commit.kind === "put" && commit.pin.visibility === "dm");
      }
    }
  });

  test("the DM may turn DM only off again before saving, and the line says who will see it then", () => {
    const stored = pin({ pageId: "thorn" });
    const moved = withPage(stored, pinDraftOf(stored), "mira", PAGES);
    const off = withDmOnly(moved, false);
    assert.equal(off.dmOnly, false);
    assert.equal(pinAudience({ dmOnly: false, pageId: off.pageId }, PAGES, MEMBERS), "Players who can read Letter: Mira");
    const commit = pinCommit(stored, off);
    assert.ok(commit.kind === "put" && commit.pin.visibility === "all" && commit.pin.pageId === "mira");
  });

  test("a pin from a page for everyone, or with no page, changes its link freely, and going back undoes the switch", () => {
    for (const from of [undefined, "all"]) {
      const stored = pin(from ? { pageId: from } : {});
      const next = withPage(stored, pinDraftOf(stored), "thorn", PAGES);
      assert.equal(next.dmOnly, false);
    }
    const stored = pin({ pageId: "dm" });
    const away = withPage(stored, pinDraftOf(stored), null, PAGES);
    const back = withPage(stored, away, "dm", PAGES);
    assert.deepEqual(back, pinDraftOf(stored));
  });

  test("Done sends one valid pin.put, or nothing when nothing changed", () => {
    const stored = pin({ label: "Door", pageId: "all" });
    assert.deepEqual(pinCommit(stored, pinDraftOf(stored)), { kind: "unchanged" });
    const commit = pinCommit(stored, { ...pinDraftOf(stored), label: "  Secret\tdoor " , pageId: null });
    assert.deepEqual(commit, { kind: "put", pin: { id: "p1", sceneId: "s1", x: 4.5, y: 3.25, color: "#f7df00", visibility: "all", label: "Secret door" }, only: ["label", "pageId"] });
    assert.ok(commit.kind === "put" && clientOpSchema.safeParse({ t: "pin.put", pin: commit.pin }).success);
    assert.deepEqual(pinCommit(stored, { ...pinDraftOf(stored), label: "x".repeat(81) }), { kind: "tooLong" });
    const spaced = pin({ label: " Door " });
    assert.deepEqual(pinCommit(spaced, pinDraftOf(spaced)), { kind: "unchanged" }, "a label not touched is not trimmed");
    const empty = pin({ label: "" });
    assert.deepEqual(pinCommit(empty, pinDraftOf(empty)), { kind: "unchanged" }, "nor an empty one from an import taken away");
  });

  test("the DM's map fades a pin no player can receive", () => {
    assert.equal(dmOnlyPin({ visibility: "dm" }, PAGES), true);
    assert.equal(dmOnlyPin({ visibility: "all", pageId: "dm" }, PAGES), true);
    assert.equal(dmOnlyPin({ visibility: "all", pageId: "thorn" }, PAGES), false);
    assert.equal(dmOnlyPin({ visibility: "all" }, PAGES), false);
  });

  test("the pane closes only once the server took the pin, and keeps the draft with the reason otherwise", () => {
    assert.deepEqual(pinSaveAnswer("taken"), { kind: "closed" });
    const full = pinSaveAnswer("refused", { code: "quota", message: "this scene already has 200 pins", text: "Not saved. This scene already has 200 pins." });
    assert.deepEqual(full, { kind: "kept", problem: "Not saved. This scene already has 200 pins." });
    const gone = pinSaveAnswer("refused", { code: "gone", message: "page", text: "Not saved. Page." });
    assert.ok(gone.kind === "kept" && /page it links to was deleted/.test(gone.problem));
    const unknown = pinSaveAnswer("unknown");
    assert.ok(unknown.kind === "kept" && /may not be saved/.test(unknown.problem));
  });

  // W5-DATA-03: a change made after Done, before the acknowledgment, was lost when the acknowledgment closed the pane.
  test("a change while Done is pending is refused, and the acknowledgment closes with the pin as sent", () => {
    const stored = pin({ label: "Door" });
    let state = saveState(withDmOnly({ ...pinDraftOf(stored), label: "Secret door" }, true));
    const sent = pinCommit(stored, state.draft);
    assert.ok(sent.kind === "put");
    state = saveSent(state);
    assert.equal(editDraft(state, (d) => ({ ...d, label: "Trapdoor" })), state, "the change is refused while Done is pending");
    assert.equal(editDraft(state, (d) => withDmOnly(d, false)), state);
    const answered = saveAnswered(state, pinSaveAnswer("taken"));
    assert.equal(answered.close, true);
    assert.deepEqual(pinCommit(stored, answered.state.draft), sent, "what closes is what was sent");
    const refused = saveAnswered(state, pinSaveAnswer("refused", { code: "quota", message: "x", text: "Not saved. This scene already has 200 pins." }));
    assert.equal(refused.close, false);
    assert.equal(editDraft(refused.state, (d) => ({ ...d, label: "Trapdoor" })).draft.label, "Trapdoor", "editable again after a refusal");
  });

  // LP5-NOTES-1: the pane kept naming a page deleted on another DM device, so Done was refused, and a save made by
  // picking around it published a pin the deletion had made DM only.
  test("a linked page deleted while the pane is open leaves the draft with no page and DM only on, as the deletion left the pin", () => {
    const stored = pin({ pageId: "thorn", label: "Old well" });
    const typed = { ...pinDraftOf(stored), label: "Older well", color: "#3b82f6" };
    const { thorn: _deleted, ...left } = PAGES;
    const next = withPageGone(typed, left);
    assert.deepEqual(next, { label: "Older well", color: "#3b82f6", pageId: null, dmOnly: true, autoDmOnly: "deleted" });
    assert.equal(pinAudience({ dmOnly: true, pageId: next.pageId }, left, MEMBERS), "Only the DM");

    // The server unlinked the pin and made it DM only (shared/reducer/journal.ts), so nothing typed means nothing to send.
    const afterDelete = pin({ label: "Old well", visibility: "dm" });
    assert.deepEqual(pinCommit(afterDelete, withPageGone(pinDraftOf(stored), left)), { kind: "unchanged" });
    const commit = pinCommit(afterDelete, next);
    assert.ok(commit.kind === "put" && commit.pin.visibility === "dm" && commit.pin.pageId === undefined && commit.pin.label === "Older well");

    // Picking "No page" again keeps DM only on, and only the DM's own switch turns it off.
    assert.equal(withPage(afterDelete, next, null, left).dmOnly, true);
    assert.equal(withDmOnly(next, false).dmOnly, false);
  });

  // POSTW5-OPUS-1: the hint said the page was not for every player, though a deletion hides the pin whatever its page's access.
  test("a deleted page names the deletion as the reason, whatever its access, and a pin already DM only names none", () => {
    const { all: _deleted, ...left } = PAGES;
    const gone = withPageGone(pinDraftOf(pin({ pageId: "all" })), left);
    assert.equal(gone.dmOnly, true);
    assert.equal(gone.autoDmOnly, "deleted");

    // Linking another page keeps the reason, since the deletion is still what turned DM only on.
    const afterDelete = pin({ visibility: "dm" });
    for (const to of ["dm", "thorn", "mira"]) assert.equal(withPage(afterDelete, gone, to, left).autoDmOnly, "deleted", to);

    // DM only turned on by leaving a restricted page takes the deletion as its reason once the new page goes.
    const onOldMap = pin({ pageId: "thorn" });
    const movedToTavern = withPage(onOldMap, pinDraftOf(onOldMap), "all", PAGES);
    assert.equal(movedToTavern.autoDmOnly, "restricted");
    assert.equal(withPageGone(movedToTavern, left).autoDmOnly, "deleted");

    assert.equal(withPageGone(pinDraftOf(pin({ pageId: "all", visibility: "dm" })), left).autoDmOnly, false);
  });

  test("a draft whose page still exists, or that links none, is left as it is", () => {
    const linked = pinDraftOf(pin({ pageId: "thorn" }));
    assert.equal(withPageGone(linked, PAGES), linked);
    const none = pinDraftOf(pin());
    assert.equal(withPageGone(none, {}), none);
  });
});

const words = (asked: PinAsked | null): string | null => asked && asked.before + asked.label + asked.after;

/** One DM's open pane over a pin that another DM changes meanwhile, as PinPane.tsx drives it. */
class Pane {
  pin: Pin;
  pages: Record<string, JournalPage>;
  edit: PinEdit;
  /** The fields the last Done that sent something changed. */
  only: readonly string[] = [];
  constructor(stored: Partial<Pin> = {}, pages: Record<string, JournalPage> = PAGES) {
    this.pin = pin(stored);
    this.pages = pages;
    this.edit = pinEditOf(this.pin, pages);
  }
  get draft(): PinDraft {
    return this.edit.draft;
  }
  /** What the pane says over Done. */
  get says(): string | null {
    return words(pinAsked(this.edit, this.pages, MEMBERS));
  }
  /** Another DM's change reaches the pane. A `pageId` of undefined takes the link away, and an empty label the label. */
  room(change: Partial<Pin>, pages = this.pages): this {
    const { pageId, label, ...rest } = { ...this.pin, ...change };
    this.pin = { ...rest, ...(pageId === undefined ? {} : { pageId }), ...(label ? { label } : {}) };
    this.pages = pages;
    this.edit = followPin(this.edit, this.pin, this.pages);
    return this;
  }
  access(id: string, access: JournalPage["access"]): this {
    return this.room({}, { ...this.pages, [id]: { ...this.pages[id]!, access } });
  }
  /** Deletes a page as shared/reducer/journal.ts does. */
  deletes(id: string): this {
    const { [id]: _gone, ...left } = this.pages;
    return this.room(this.pin.pageId === id ? { pageId: undefined, visibility: "dm" } : {}, left);
  }
  #change(change: (d: PinDraft) => PinDraft): this {
    this.edit = changePin(this.edit, this.pin, this.pages, change);
    return this;
  }
  types(label: string): this {
    return this.#change((d) => ({ ...d, label }));
  }
  paints(color: string): this {
    return this.#change((d) => ({ ...d, color }));
  }
  links(pageId: string | null): this {
    // The list tells of no pick of the page it shows.
    return pageId === this.draft.pageId ? this : this.#change((d) => withPage(this.pin, d, pageId, this.pages));
  }
  dmOnly(on: boolean): this {
    return this.#change((d) => withDmOnly(d, on));
  }
  done(): PinInput | "closes" | "asks" {
    const commit = pinCommit(this.pin, this.draft);
    if (commit.kind !== "put") return "closes";
    const question = pinQuestion(this.edit, this.pin, this.pages);
    if (question === null) {
      this.only = commit.only;
      return commit.pin;
    }
    this.edit = askPin(this.edit, this.pages, question);
    return "asks";
  }
  saved(): PinInput {
    const put = this.done();
    assert.ok(typeof put === "object", `Done ${put}`);
    return put;
  }
}

const question = (news: string, what = "it", who = "Every player") => pointerWords(`${news} ${who} will see ${what}. Tap Done again to save it.`);

describe("a pin's pane while another DM changes the pin", () => {
  const theirs: Partial<Pin> = { label: "Theirs", pageId: "all", color: "#3b82f6", visibility: "dm" };
  const followed: PinDraft = { label: "Theirs", pageId: "all", color: "#3b82f6", dmOnly: true, autoDmOnly: false };

  test("with nothing touched it follows every field, and Done closes it and sends nothing", () => {
    const pane = new Pane({ label: "Door" }).room(theirs);
    assert.deepEqual(pane.draft, followed);
    assert.equal(pane.done(), "closes");
    assert.equal(pane.room({ visibility: "all" }).done(), "closes", "a pin shown meanwhile, with nothing of the DM's own in it");
  });

  test("a field the DM changed stays, and the others follow", () => {
    const stored = { label: "Door", visibility: "dm" } as const;
    const shown = { ...theirs, visibility: "all" } as const;
    const all = { ...followed, dmOnly: false };
    assert.deepEqual(new Pane(stored).types("Mine").room(shown).draft, { ...all, label: "Mine" });
    assert.deepEqual(new Pane(stored).links("mira").room(shown).draft, { ...all, pageId: "mira" });
    assert.deepEqual(new Pane(stored).paints("#ef4444").room(shown).draft, { ...all, color: "#ef4444" });
    assert.deepEqual(new Pane(stored).dmOnly(false).room(theirs).draft, all);
  });

  test("a new color alone is saved at once, and sends nothing else, whatever another DM has changed", () => {
    const theirs: Partial<Pin>[] = [{ visibility: "all" }, { visibility: "all", label: "Vault" }, { visibility: "all", pageId: "mira" }];
    for (const change of theirs) {
      const pane = new Pane({ label: "Door", visibility: "dm" }).paints("#ef4444").room(change);
      assert.equal(pane.saved().color, "#ef4444");
      assert.deepEqual(pane.only, ["color"]);
      assert.equal(pane.types("Mine").done(), "asks", "and the DM's own words beside it ask");
    }
  });

  test("a field stays the DM's when another DM sets it the same and then otherwise, and follows again once the DM puts it back", () => {
    const pane = new Pane({ label: "Door" }).dmOnly(true).types("Gate");
    pane.room({ visibility: "dm", label: "Gate" }).paints("#ef4444").room({ visibility: "all", label: "Arch" });
    assert.equal(pane.draft.dmOnly, true);
    assert.equal(pane.draft.label, "Gate");
    pane.types("Arch").dmOnly(false).room({ visibility: "dm", label: "Hatch" });
    assert.equal(pane.draft.dmOnly, true);
    assert.equal(pane.draft.label, "Hatch");
  });

  test("a pin hidden while the DM renames it is saved hidden, at once", () => {
    const pane = new Pane({ label: "Door" }).types("Secret door").room({ visibility: "dm" });
    assert.equal(pane.draft.autoDmOnly, false, "another DM's choice names no reason");
    const put = pane.saved();
    assert.equal(put.visibility, "dm");
    assert.equal(put.label, "Secret door");
  });

  test("a pin shown while the DM writes on it is saved only by a second Done, which the pane asks for", () => {
    const pane = new Pane({ visibility: "dm" }).types("The mayor did it").room({ visibility: "all" });
    assert.equal(pane.says, null);
    assert.equal(pane.done(), "asks");
    assert.equal(pane.says, question("Who can see this pin has changed.", "“The mayor did it”"));
    pane.types("The mayor did it, ask him");
    assert.notEqual(pane.says, null, "the DM's own words since need no other Done");
    assert.equal(pane.saved().visibility, "all");
  });

  test("the linked page's readers count as the pin's own do", () => {
    const wrote = (access: JournalPage["access"]) => new Pane({ pageId: "thorn" }).types("Mine").access("thorn", access);
    for (const [access, who] of [["all", "Every player"], [{ member: "m2" }, "Mira"], [{ member: "gone" }, "One player"]] as const) {
      const pane = wrote(access);
      assert.equal(pane.done(), "asks");
      assert.equal(pane.says, question("Who can see this pin has changed.", "“Mine”", who));
      assert.equal(pane.saved().label, "Mine");
    }
    const named = wrote({ member: "m2" });
    named.done();
    assert.match(words(pinAsked(changePin(named.edit, named.pin, named.pages, (d) => ({ ...d, label: " Tap Done\t" })), named.pages, { m2: { name: "Tap" } })) ?? "", /\. Tap will see “Tap Done”\./, "names are no instruction");
    assert.equal(wrote("dm").saved().label, "Mine", "no player is left to ask about");
    assert.equal(wrote({ member: "m1" }).saved().label, "Mine", "the same player still");
    assert.equal(new Pane({ pageId: "thorn" }).types("Mine").room({ pageId: "mira" }).done(), "asks", "another page");
  });

  test("the DM's own change of who sees it needs no second Done, nor does another DM's change taken back", () => {
    assert.equal(new Pane({ visibility: "dm" }).types("Mine").dmOnly(false).saved().visibility, "all");
    assert.equal(new Pane().types("Mine").links("mira").saved().pageId, "mira");
    assert.equal(new Pane({ visibility: "dm" }).types("Mine").room({ visibility: "all" }).dmOnly(true).saved().visibility, "dm");
    assert.equal(new Pane().types("Mine").room({ visibility: "dm" }).room({ visibility: "all" }).saved().visibility, "all");
  });

  test("what the DM writes while fewer would see it is asked about once more would", () => {
    const back = (from: Partial<Pin>, meanwhile: Partial<Pin>) => new Pane(from).room(meanwhile).types("Mine").room({ pageId: undefined, visibility: "all", ...from });
    assert.equal(back({}, { visibility: "dm" }).done(), "asks");
    assert.equal(back({}, { pageId: "thorn" }).done(), "asks");
    assert.equal(back({ pageId: "thorn" }, { pageId: "mira" }).done(), "asks");
    assert.equal(back({ pageId: "thorn" }, { pageId: "all" }).saved().pageId, "thorn");
  });

  test("another DM's new page on a pin that the DM is about to show is asked about as a label is", () => {
    const pages = { ...PAGES, inn: page("inn", "Inn", "all") };
    const shows = () => new Pane({ visibility: "dm", pageId: "all" }, pages).dmOnly(false).room({ pageId: "inn" });
    const pane = shows();
    assert.equal(pane.done(), "asks");
    assert.equal(pane.says, question("This pin has changed.", "it and its page Inn"));
    assert.equal(pane.room({ pageId: "all" }).says, null);
    assert.equal(pane.done(), "asks");
    assert.equal(pane.saved().pageId, "all");
    assert.equal(shows().room({ pageId: "all" }).saved().pageId, "all", "taken back");
    assert.equal(shows().types("Mine").done(), "asks", "a label of the DM's own says nothing of the page");
    assert.equal(new Pane({ visibility: "dm", pageId: "all" }, pages).room({ pageId: "inn" }).dmOnly(false).saved().pageId, "inn", "a page that stood there as the DM showed the pin");
    assert.equal(shows().links("all").saved().pageId, "all", "the DM's own pick");
    assert.equal(new Pane({ pageId: "all" }, pages).paints("#ef4444").room({ pageId: "inn" }).saved().pageId, "inn", "players have it from the room");
  });

  test("picking a page agrees to it and its readers, and not to what another DM changed meanwhile", () => {
    const shown = () => new Pane({ visibility: "dm" }).types("Secret").room({ visibility: "all" });
    for (const id of ["all", "mira"]) assert.equal(shown().links(id).done(), "asks", id);
    assert.equal(new Pane({ visibility: "dm", pageId: "all" }).room({ visibility: "all" }).links(null).room({ pageId: "dm" }).done(), "asks", "a pin that the room hides");
    const behind = (pane: Pane) => pane.links("dm").room({ visibility: "all" }).links(null);
    assert.equal(behind(new Pane({ visibility: "dm" }).types("Secret")).done(), "asks", "shown behind a page for the DM alone");
    assert.equal(behind(new Pane().links("dm").room({ visibility: "dm" }).types("Secret")).done(), "asks", "and hidden only while the DM wrote");
    assert.equal(new Pane({ visibility: "dm" }).links("dm").room({ visibility: "all" }).types("Secret").links(null).done(), "asks", "and shown as the DM wrote");
    assert.equal(shown().links("mira").dmOnly(true).dmOnly(false).links("all").saved().pageId, "all", "DM only set by the DM");
    const asked = shown().links("mira");
    asked.done();
    assert.equal(asked.links("all").saved().pageId, "all", "a pick once Done has asked");

    const label = new Pane({ label: "Door", pageId: "all" }).room({ label: "Vault" }).links("mira").access("all", "dm");
    assert.equal(label.done(), "asks");
    assert.equal(label.says, question("This pin has changed.", "“Vault” and its page Letter", "Mira"));
    assert.equal(new Pane({ label: "Door", visibility: "dm" }).dmOnly(false).room({ label: "Vault" }).links("all").done(), "asks");
  });

  test("a page picked away and back, which turns DM only on and off by itself, agrees to no more than before", () => {
    const thorns = (visibility: Pin["visibility"]) => new Pane({ visibility, pageId: "thorn" }).types("Secret");
    const back = thorns("dm").room({ visibility: "all" }).links(null);
    assert.equal(back.draft.autoDmOnly, "restricted");
    assert.equal(back.links("mira").links("thorn").draft.dmOnly, false);
    assert.equal(back.done(), "asks");
    assert.equal(thorns("all").links(null).dmOnly(false).links("mira").links("thorn").saved().pageId, "thorn", "nobody else changed anything");
  });

  test("the question goes once its answer would be another, and a later change asks anew", () => {
    const pane = new Pane({ visibility: "dm" }).types("Mine").room({ visibility: "all" });
    pane.done();
    assert.equal(pane.room({ visibility: "dm" }).says, null, "hidden again");
    assert.notEqual(pane.room({ visibility: "all" }).says, null);
    pane.room({ pageId: "mira" });
    assert.equal(pane.says, null, "words about every player no longer hold");
    assert.equal(pane.done(), "asks");
    assert.equal(pane.links(null).says, null, "the DM picked who sees it");
    assert.equal(pane.room({ visibility: "dm" }).saved().visibility, "dm");

    const hides = new Pane({ visibility: "dm" }).types("Mine").room({ visibility: "all" });
    hides.done();
    assert.equal(hides.dmOnly(true).says, null, "the DM hid it");
  });

  test("another DM's new label on a pin that the DM is about to show is asked about too", () => {
    const shows = () => new Pane({ label: "Door", visibility: "dm" }).dmOnly(false).room({ label: "The mayor's vault" });
    const pane = shows();
    assert.equal(pane.done(), "asks");
    assert.equal(pane.says, question("This pin has changed.", "“The mayor's vault”"));
    assert.equal(pane.room({ label: "The vault" }).says, null);
    assert.equal(pane.done(), "asks");
    assert.equal(pane.saved().label, "The vault");
    assert.equal(shows().types("Vault").saved().label, "Vault", "the DM's own words");
    assert.equal(shows().room({ label: "Door" }).saved().label, "Door");
    assert.equal(new Pane({ label: "Door", visibility: "dm" }).room({ label: "Vault" }).dmOnly(false).saved().label, "Vault", "a label that stood there as the DM showed the pin");

    const both = new Pane({ label: "Door", pageId: "all", visibility: "dm" }).dmOnly(false).room({ label: "Hers", pageId: "mira" });
    both.done();
    assert.equal(both.says, question("This pin and who can see it have changed.", "“Hers” and its page Letter", "Mira"));
    const had = [new Pane({ label: "Door" }).paints("#ef4444"), new Pane({ label: "Door", pageId: "thorn" }).paints("#ef4444"), new Pane({ label: "Door" }).links("thorn")];
    for (const pane of had) assert.equal(pane.room({ label: "Gate" }).saved().label, "Gate", "its players read that label already");
  });

  test("a page deleted under the draft turns DM only on, and that stays where the DM had picked the page or the switch", () => {
    const followsIt = new Pane({ pageId: "all" }).types("Mine").deletes("all");
    assert.deepEqual(followsIt.draft, { label: "Mine", color: "#f7df00", pageId: null, dmOnly: true, autoDmOnly: "deleted" });
    followsIt.room({ pageId: "all", visibility: "all" }, PAGES);
    assert.deepEqual(followsIt.draft, { label: "Mine", color: "#f7df00", pageId: "all", dmOnly: false, autoDmOnly: false }, "the deletion undone");

    for (const pane of [new Pane({ visibility: "dm", pageId: "all" }).dmOnly(false), new Pane().links("all")]) {
      pane.deletes("all").room({ color: "#3b82f6" }).room({ visibility: "all" });
      assert.deepEqual(pane.draft, { label: "", color: "#3b82f6", pageId: null, dmOnly: true, autoDmOnly: "deleted" });
    }
  });

  test("while Done is pending the draft does not follow, and it does once the answer unlocks it", () => {
    const stored = pin({ label: "Door" });
    const sent = saveSent(saveState(changePin(pinEditOf(stored, PAGES), stored, PAGES, (d) => ({ ...d, label: "Gate" }))));
    const hidden = pin({ label: "Door", visibility: "dm" });
    const follow = (e: PinEdit) => followPin(e, hidden, PAGES);
    assert.equal(editDraft(sent, follow), sent);
    const refused = saveAnswered(sent, pinSaveAnswer("refused")).state;
    assert.deepEqual(editDraft(refused, follow).draft.draft, { ...pinDraftOf(hidden), label: "Gate" });
  });

  test("in any order of changes, a save shows players only what its DM was told they would see", () => {
    const labels = fc.constantFrom("", "A", "B", "C");
    const ids = fc.constantFrom(undefined, "all", "dm", "thorn", "mira");
    const colors = fc.constantFrom("#f7df00", "#3b82f6");
    const access = fc.constantFrom<JournalPage["access"]>("dm", "all", { member: "m1" }, { member: "m2" });
    const step = fc.oneof(
      fc.record({ t: fc.constant("room" as const), label: labels, pageId: ids, color: colors, visibility: fc.constantFrom<Pin["visibility"]>("dm", "all"), only: fc.constantFrom("label", "pageId", "color", "visibility", "all") }),
      fc.record({ t: fc.constant("access" as const), id: fc.constantFrom("all", "dm", "thorn", "mira"), access }),
      fc.record({ t: fc.constant("deletes" as const), id: fc.constantFrom("all", "thorn") }),
      fc.record({ t: fc.constant("types" as const), label: labels }),
      fc.record({ t: fc.constant("links" as const), id: ids }),
      fc.record({ t: fc.constant("paints" as const), color: colors }),
      fc.record({ t: fc.constant("dmOnly" as const), on: fc.boolean() }),
      fc.record({ t: fc.constant("done" as const) }),
    );
    holds(
      fc.property(fc.constantFrom<Pin["visibility"]>("dm", "all"), ids, fc.array(step, { minLength: 1, maxLength: 14 }), (visibility, pageId, steps) => {
        const pane = new Pane({ label: "Door", visibility, ...(pageId === undefined ? {} : { pageId }) });
        /** The players who get a pin, where m3 stands for every other one. */
        const readers = (p: { visibility: Pin["visibility"]; pageId?: string | null }) => {
          const access = pinReaders({ visibility: p.visibility, pageId: p.pageId ?? undefined }, pane.pages);
          return access === "dm" ? [] : access === "all" ? ["m1", "m2", "m3"] : [access.member];
        };
        const inDraft = () => readers({ visibility: pane.draft.dmOnly ? "dm" : "all", pageId: pane.draft.pageId });
        const says = () => ({ label: pane.draft.label, pageId: pane.draft.pageId });
        /** What this DM knows that players will get: at opening, by their own hand, and as Done told them. `news` is another DM's change of who that is, which a picked page does not answer. */
        let told = { readers: inDraft(), ...says(), dmOnly: pane.draft.dmOnly, news: false };
        /** The pin was DM only at opening, and this DM has neither set that nor been asked. */
        let knownHidden = visibility === "dm";
        const own = new Set<string>();
        let alone = true;
        for (const s of [...steps, { t: "done" as const }]) {
          const before = { ...pane.draft, readers: inDraft() };
          alone &&= s.t !== "room" && s.t !== "access" && s.t !== "deletes";
          if (s.t === "room") {
            const change = { label: s.label, pageId: s.pageId !== undefined && pane.pages[s.pageId] ? s.pageId : undefined, color: s.color, visibility: s.visibility };
            pane.room(s.only === "all" ? change : { [s.only]: change[s.only] });
          } else if (s.t === "access") {
            if (pane.pages[s.id]) pane.access(s.id, s.access);
          } else if (s.t === "deletes") pane.deletes(s.id);
          else if (s.t === "types") pane.types(s.label), own.add("label");
          else if (s.t === "paints") pane.paints(s.color), own.add("color");
          else if (s.t === "dmOnly") pane.dmOnly(s.on), own.add("who");
          else if (s.t === "links") {
            if (s.id === undefined || pane.pages[s.id]) pane.links(s.id ?? null), own.add("who");
          } else {
            const put = pane.done();
            if (typeof put === "object" && pane.only.join() !== "color") {
              const now = readers(put);
              const had = readers(pane.pin);
              assert.ok(!knownHidden || now.length === 0, "players get a pin this DM only knew as hidden");
              if (now.length > 0) assert.deepEqual(now, told.readers, "players the DM was not told of");
              if ((put.label ?? "") !== told.label || (put.pageId ?? null) !== told.pageId) assert.ok(now.every((p) => had.includes(p)), "another DM's label or page for players who did not have it");
            } else if (put === "asks") {
              assert.ok(!alone, "a question with no other DM's change");
              assert.ok(own.has("label") || own.has("who"), "a question about a color");
              assert.match(pane.says ?? "", /Done again to save it\.$/);
              told = { readers: inDraft(), ...says(), dmOnly: pane.draft.dmOnly, news: false };
              knownHidden = false;
              assert.equal(typeof pane.done(), "object", "one question, then the save");
            }
          }
          const both = () => told.readers.filter((p) => inDraft().includes(p));
          if (s.t === "dmOnly" && pane.draft.dmOnly !== before.dmOnly) {
            told = { readers: inDraft(), ...says(), dmOnly: pane.draft.dmOnly, news: false };
            knownHidden = false;
          }
          if (s.t === "links" && pane.draft.pageId !== before.pageId) {
            const news = told.news || told.dmOnly !== before.dmOnly || told.readers.join() !== before.readers.join();
            told = { ...told, readers: news ? both() : inDraft(), pageId: pane.draft.pageId, dmOnly: pane.draft.dmOnly, news };
          }
          if (s.t === "types" && pane.draft.label !== before.label) told = { ...told, readers: both(), label: pane.draft.label, dmOnly: told.dmOnly || pane.draft.dmOnly };
          const now = pinDraftOf(pane.pin);
          if (!own.has("label")) assert.equal(pane.draft.label, now.label);
          if (!own.has("color")) assert.equal(pane.draft.color, now.color);
          if (!own.has("who")) assert.deepEqual([pane.draft.dmOnly, pane.draft.pageId], [now.dmOnly, now.pageId]);
          if (own.size === 0) assert.equal(pane.done(), "closes");
          assert.ok(pane.draft.pageId === null || pane.pages[pane.draft.pageId], "no link to a deleted page");
          assert.ok(pane.draft.dmOnly || pane.draft.autoDmOnly === false, "a reason only while DM only is on");
        }
      }),
      2000,
    );
  });
});

describe("when players are away from a pin", () => {
  function table() {
    const state = room();
    state.scenes.s1 = scene("s1", { floor: { of: "s1", level: 0, name: "Ground floor" } });
    state.scenes.up = scene("up", { floor: { of: "s1", level: 1, name: "Upper floor" } });
    state.scenes.s2 = scene("s2");
    state.meta.playerSceneId = "s1";
    return state;
  }

  test("names a floor when the players are on another floor of the pin's scene, else a scene", () => {
    const state = table();
    assert.equal(playersAwayFrom(state, "s1"), null);
    assert.equal(playersAwayFrom(state, "up"), "floor", "a floor not reached");
    assert.equal(playersAwayFrom(state, "s2"), "scene");
    state.openFloors = { up: { sceneId: "up", rev: 0 } };
    assert.equal(playersAwayFrom(state, "up"), null, "an opened floor");
  });

  test("a scene without floors keeps the players' scene rule, a blackout included", () => {
    const state = room();
    state.meta.playerSceneId = "s1";
    state.meta.view = { ...state.meta.view, blackout: true };
    assert.equal(playersAwayFrom(state, "s1"), null);
    assert.equal(playersAwayFrom(state, "s2"), "scene");
  });
});
