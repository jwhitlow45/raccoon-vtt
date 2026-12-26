import assert from "node:assert/strict";
import { mock, test } from "node:test";
import fc from "fast-check";
import { revealExpect, type EditTarget } from "#shared/edits.ts";
import type { JournalPage, RoomState, Viewer } from "#shared/model.ts";
import type { ClientOp, JournalBlockInput } from "#shared/protocol.ts";
import { MAX_OP_AGE_MS } from "#shared/pendingOps.ts";
import { runSettings } from "#shared/propertyTestutil.ts";
import { emptyStatBlock } from "#shared/statBlock.ts";
import { DM, P1, member } from "#shared/testutil.ts";
import { askWords, CHOICES, choicesOf, draftsEdits, isGone, saveEdit, settleEdit, whyUnsaved, type KeptEdit, type KeptParts } from "./kept.ts";
import { idOf, joinPart, madeParts, makeOp, partNow, samePart, type MakeOp, type SavedPart } from "./parts.ts";
import { pageSeen, type PageSeen } from "./readers.ts";
import { Device, MONSTER, NOTES, PAGE, Server, Window } from "./testing.ts";

/**
 * Two windows of a DM and one of a player on one device, and another DM
 * elsewhere, write on the same things in any order while connections drop,
 * windows sleep and storage fills. Every line, name and track a person adds
 * is a word used once, so each can be followed: from the save on it is in
 * the room or in the hands of its writer, until a person lets it go. A
 * player reads one only once its writer, or whoever let them, was shown so:
 * by the page as it stood in their editor, or by the words that the dialog
 * drew for the button they pressed.
 */

const DM2: Viewer = { memberId: "dm2", role: "dm" };
const PLAYLIST: EditTarget = { t: "playlist.update", id: "night" };
const DM_NOTES = { target: NOTES, parts: ["actor.dmNotes"] } as const;
const THINGS: readonly { target: EditTarget; parts: readonly SavedPart[] }[] = [{ target: NOTES, parts: ["actor.notes"] }, DM_NOTES, { target: PAGE, parts: ["title", "access", "blocks"] }, { target: MONSTER, parts: ["name", "ac", "actions"] }, { target: PLAYLIST, parts: ["name", "sounds"] }, { target: { t: "savedEncounter.update", encounterId: "ford" }, parts: ["name", "monsters"] }];
const PLAYERS = ["p1", "p2"];
const TRACKS = 60;

const wordsOf = (value: unknown): string[] => (JSON.stringify(value ?? null).match(/w\d+/g) as string[] | null) ?? [];
const without = (words: readonly string[], ...from: unknown[]): string[] => {
  const there = new Set(from.flatMap(wordsOf));
  return words.filter((w) => !there.has(w));
};
/** The entry a thing is in the room, for Undo and for what is written there. */
const PLACES = [
  ["characters", "bree"],
  ["journal", "crypt"],
  ["monsters", "m1"],
  ["playlists", "night"],
  ["savedEncounters", "ford"],
] as const;
type Entity = (typeof PLACES)[number];
const entityIn = (state: RoomState, [map, id]: Entity): unknown => (state[map] as Record<string, unknown>)[id];
/** What an edit brings: a new thing whole, with what was typed on it before. */
const carried = ({ make, parts }: { make?: MakeOp | undefined; parts: KeptParts }): unknown[] => {
  const values = Object.fromEntries(Object.entries(parts).map(([part, p]) => [part, p.mine]));
  return make ? [makeOp(make, values)] : Object.values(values);
};
const partsThere = (room: RoomState, { target, parts }: KeptEdit): boolean => Object.keys(parts).every((part) => partNow(room, target, part as SavedPart) !== undefined);
const written = (state: RoomState): string[] => wordsOf([state.characters.bree?.actor.notes, state.characters.bree?.actor.dmNotes, state.journal, state.monsters, state.playlists, state.savedEncounters.ford?.name, state.savedEncounters.ford?.monsters.map((m) => ("srdId" in m ? m.srdId : ""))]);

const reads = (access: JournalPage["access"]): string[] => PLAYERS.filter((p) => access === "all" || (typeof access === "object" && access.member === p));
type Shown = Pick<JournalPage, "title" | "access" | "blocks">;
/** What readers of a page read there. */
const readable = (page: Shown): string[] => wordsOf([page.title, page.blocks.filter((b) => b.secret?.revealed !== false).map((b) => b.text)]);

type Editor = { target: EditTarget; make?: MakeOp; base: Record<string, unknown>; value: Record<string, unknown>; draft: string; page?: JournalPage; seen?: PageSeen; dialog: boolean };
type Save = { window: Window; ends: number; words: string[] };
type Step = readonly [number, number, number, number];
/** What a person asked for, and whether the save that carries it has ended. */
type Asked = { window?: Window; over: boolean };

const START = Date.UTC(2026, 0, 1);
const HOUR = 60 * 60_000;

mock.timers.enable({ apis: ["Date"], now: START });

const met = { joined: 0, chose: 0, exposed: 0, undone: 0, woke: 0, lost: 0, expired: 0, topped: 0, gone: 0, made: 0, vanished: 0, loose: 0, fresh: 0, greeted: 0, renamed: 0, late: 0, midst: 0, corrected: 0, crossed: 0, restored: 0, recovered: 0 };

class World {
  readonly server = new Server();
  readonly here = new Device();
  readonly there = new Device();
  windows: Window[] = [];
  readonly editors = new Map<Window, Editor>();
  readonly saves: Save[] = [];
  /** Windows whose storage events have not arrived. */
  readonly behind = new Set<Window>();
  /** The room as it was last looked at. */
  #was: RoomState = this.server.state;
  #word = 0;
  #track = 0;
  #draft = 0;
  /** Each word that was saved and whom its writer, or whoever shared the page, was shown as its readers. */
  readonly readers = new Map<string, Set<string>>();
  readonly author = new Map<string, string>();
  readonly saved = new Set<string>();
  readonly landed = new Set<string>();
  /** Let go by its writer, and of these the ones no op held by then. */
  readonly gone = new Set<string>();
  readonly never = new Set<string>();
  /** What a person took out of the room's version, in a save or a choice. */
  readonly removed = new Set<string>();
  /** How many presses may still bring a word to the room. */
  readonly brought = new Map<string, number>();
  /** What stood in both versions as a person asked for both, so it may stand twice from then on, until it no longer does. */
  readonly doubled = new Map<string, Asked>();
  /** The tracks a person moved, while that change is on its way. */
  moves: (Asked & { tracks: readonly string[] })[] = [];
  /** The edits a person let go, or settled by a press that changed all that was on its way. */
  readonly decided = new Set<string>();
  /** What Unsaved writing drew for a person who presses only later. */
  readonly drawn = new Map<Window, { edit: KeptEdit; room: RoomState }>();
  /** The new monsters a person let go, or lost with the only page that had them, which an encounter may still name. */
  readonly unmade = new Set<string>();
  wasFull = false;
  readonly past: { by: string; at: Entity; before: unknown; after: unknown; undone: boolean }[] = [];
  readonly log: string[] = [];

  /** Every DM writes on the page and nothing else. */
  readonly pageOnly: boolean;

  constructor(pageOnly: boolean) {
    this.pageOnly = pageOnly;
    const s = this.server.state;
    const sounds = Object.fromEntries(Array.from({ length: TRACKS }, (_, i) => [`w${9000 + i}`, { id: `w${9000 + i}`, rev: 1, name: `Track ${i}`, assetId: "a", ms: 60_000, use: "music" as const }]));
    this.#was = this.server.state = { ...s, members: { ...s.members, dm2: member("dm2", "dm") }, savedEncounters: { ford: { id: "ford", rev: 1, name: "Ford", monsters: [{ srdId: "wolf", count: 2 }] } }, sounds: { ...s.sounds, ...sounds } } as RoomState;
    for (const [device, who] of [[this.here, DM], [this.here, DM], [this.here, P1], [this.there, DM2]] as const) this.windows.push(new Window(this.server, device, who));
  }

  word(): string {
    return `w${++this.#word}`;
  }
  note(text: string): void {
    this.log.push(text);
  }
  name(w: Window): string {
    return `${w.who.memberId}${w.who === DM ? (this.windows[0] === w ? "a" : "b") : ""}`;
  }

  // ---------------------------------------------------------- the person

  /** What a person sees as they type on this page, `changed` by them. */
  #showsAs(page: JournalPage, value: Record<string, unknown>): Shown {
    const was = new Map(page.blocks.map((b) => [b.id, b]));
    const blocks = ((value.blocks ?? page.blocks) as (JournalBlockInput & { secret?: unknown })[]).map((b) => ({ id: b.id, text: b.text, ...(b.secret ? { secret: { revealed: was.get(b.id)?.secret?.revealed ?? false } } : {}) }));
    return { title: (value.title as string) ?? page.title, access: (value.access as JournalPage["access"]) ?? page.access, blocks: blocks as JournalPage["blocks"] };
  }
  #shownTo(words: readonly string[], members: readonly string[]): void {
    for (const w of words) for (const m of members) this.readers.get(w)?.add(m);
  }
  /** Who says who may read the page says it of all they have on its way there too. */
  #setsReaders(w: Window, target: EditTarget, access: KeptParts["access"]): void {
    if (!access) return;
    for (const { edit } of w.kept.own.values()) if (edit.sent !== null && samePart(edit.target, target)) this.#shownTo(wordsOf(Object.values(edit.parts).map((p) => p.mine)), reads(access.mine as JournalPage["access"]));
  }
  #lines(text: string, [, , a, b]: Step, word: () => string): string {
    const lines = text.split("\n");
    const i = a % lines.length;
    if (b % 5 === 0) lines[i] = word();
    else if (b % 5 === 1) lines.splice(i, 1);
    else if (b % 11 === 2) return "";
    else lines.splice(i + (b % 2), 0, word());
    return lines.join("\n");
  }
  #type(ed: Editor, step: Step, w: Window): void {
    const [, , a, b] = step;
    const word = () => {
      const made = this.word();
      this.author.set(made, w.who.memberId);
      return made;
    };
    // The newest title or name of a playlist stands (parts.ts), so another may take its place unasked.
    const short = () => {
      const made = word();
      this.removed.add(made);
      return made;
    };
    const v = ed.value;
    if (ed.target.t === "character.update") for (const part of Object.keys(v)) v[part] = this.#lines(v[part] as string, step, word);
    if (ed.target.t === "monster.update") {
      if (a % 4 === 0) v.name = word();
      else if (a % 4 === 1) v.ac = 1 + (b % 29);
      if (a % 4 > 0) v.actions = b % 3 === 0 ? [...(v.actions as object[]), { name: word(), text: word() }] : (v.actions as { name: string; text: string }[]).map((e, i) => (i === 0 ? { ...e, text: this.#lines(e.text, step, word) } : e));
    }
    if (ed.target.t === "playlist.update") {
      const list = [...(v.sounds as string[])];
      if (a % 5 === 0) v.name = short();
      if (b % 4 === 0) list.splice(a % (list.length + 1), 1);
      else if (b % 7 === 1) list.push(...list.splice(a % (list.length + 1), 1));
      else if (this.#track < TRACKS) {
        const track = `w${9000 + this.#track++}`;
        this.author.set(track, w.who.memberId);
        list.splice(a % (list.length + 1), 0, track);
      }
      v.sounds = list;
    }
    if (ed.target.t === "savedEncounter.update") {
      const list = [...(v.monsters as object[])];
      const own = Object.keys(w.room.getState().view!.monsters).filter((id) => id !== "m1" && !list.some((m) => "monsterId" in m && m.monsterId === id));
      if (a % 4 === 0) v.name = short();
      if (own.length > 0 && b % 4 > 0) list.push({ monsterId: own[a % own.length], count: 1 + (b % 3) });
      else if (b % 3 === 0) list.splice(a % (list.length + 1), 1);
      else list.push({ srdId: word(), count: 1 });
      v.monsters = list;
    }
    if (ed.target.t === "journal.update") {
      // Who may read it goes with what is written there, as often as not.
      if (a % 4 === 0) v.access = (["dm", "all", { member: "p1" }] as const)[b % 3];
      const blocks = [...(v.blocks as JournalBlockInput[])];
      const i = a % (blocks.length || 1);
      const one = blocks[i];
      if (b % 6 === 0) v.title = short();
      else if (b % 6 === 1) v.access = (["dm", "all", { member: "p1" }] as const)[a % 3];
      else if (b % 6 === 2 || !one) blocks.push({ id: `new${word().padEnd(9, "_")}`, text: word(), ...(a % 2 ? { secret: true as const } : {}) });
      else if (b % 13 === 3) blocks[i] = one.secret ? { id: one.id, text: one.text } : { ...one, secret: true };
      else blocks[i] = { ...one, text: this.#lines(one.text, step, word) };
      v.blocks = blocks;
    }
  }

  open(w: Window, [, , a, b]: Step): void {
    const room = w.room.getState().view!;
    if (w.who.role === "dm" && !this.pageOnly && a % 7 === 6) {
      const make = { t: "monster.create", monster: { ...emptyStatBlock(), id: w.store.newId(), name: "New" } } as MakeOp;
      const { target, parts } = madeParts(make);
      const value = Object.fromEntries(["name", "ac", "actions"].map((part) => [part, structuredClone(parts[part as SavedPart]!.mine)]));
      met.made++;
      return void this.editors.set(w, { target, make, base: {}, value, draft: `d${++this.#draft}`, dialog: true });
    }
    const own = Object.keys(room.monsters).filter((id) => id !== "m1");
    const thing = w.who.role === "player" ? THINGS[0]! : this.pageOnly ? THINGS[2]! : (THINGS[a % THINGS.length] as (typeof THINGS)[number]);
    const target: EditTarget = thing.target === MONSTER && own.length > 0 && b % 3 === 0 ? { t: "monster.update", monsterId: own[0]! } : thing.target;
    const base: Record<string, unknown> = {};
    for (const part of thing.parts) {
      const now = partNow(room, target, part);
      if (now === undefined) return;
      base[part] = now;
    }
    const page = target.t === "journal.update" ? room.journal[target.pageId] : undefined;
    this.editors.set(w, { target, base, value: structuredClone(base), draft: `d${++this.#draft}`, ...(page ? { page, seen: pageSeen(page) } : {}), dialog: b % 2 === 0 });
  }
  type(w: Window, step: Step): void {
    const ed = this.editors.get(w);
    if (ed) this.#type(ed, step, w);
  }

  /** Puts back what stood there before the last save. */
  regrets(w: Window, step: Step): void {
    const last = w.kept.store.getState().edits.findLast((e) => e.by === w.kept.me);
    this.open(w, step);
    const ed = this.editors.get(w);
    if (!ed || ed.make || !last || !samePart(last.target, ed.target)) return;
    for (const [part, p] of Object.entries(last.parts)) if (part in ed.value && p.base !== null) ed.value[part] = structuredClone(p.base);
    this.save(w);
  }

  save(w: Window): void {
    const ed = this.editors.get(w);
    // Save waits while one is on its way.
    if (!ed || draftsEdits(w.kept, ed.draft).out) return;
    const { target, make, base, value } = ed;
    const of = make ? madeParts({ ...make, monster: { ...(make as { monster: object }).monster, ...value } } as MakeOp).parts : undefined;
    const parts = (of ?? Object.fromEntries(Object.entries(value).flatMap(([part, mine]) => (samePart(base[part], mine) ? [] : [[part, { base: base[part], mine }]])))) as KeptParts;
    if (Object.keys(parts).length === 0) return void this.editors.delete(w);
    const before = draftsEdits(w.kept, ed.draft).asks;
    const words = without(wordsOf(Object.values(parts).map((p) => p.mine)), base);
    // Typed over, in the asking edit of this editor or in what stood in the field.
    for (const gone of without(wordsOf([before && Object.values(before.parts).map((p) => p.mine), Object.values(parts).map((p) => p.base)]), value)) this.#letGo(gone, true);
    for (const p of Object.values(parts)) for (const out of without(wordsOf(p.base), p.mine)) this.removed.add(out);
    const out = [...w.kept.own.values()].filter((o) => o.edit.sent !== null && samePart(o.edit.target, target));
    const began = wordsOf(out.flatMap((o) => Object.values(o.edit.parts).map((p) => p.base)));
    for (const word of words) {
      // What stood there as the edit began is no change once it is put back, so what others make of it stands.
      if (!began.includes(word)) this.#takenUp(word);
      else this.#brings(word), this.never.delete(word);
    }
    if (ed.page) {
      const shown = this.#showsAs(ed.page, value);
      this.#shownTo(readable(shown), reads(shown.access));
      this.#setsReaders(w, target, parts.access);
    }
    const asked: Asked = { window: w, over: false };
    if (target.t === "playlist.update" && parts.sounds) {
      const [was, is] = [parts.sounds.base as string[], parts.sounds.mine as string[]];
      if (!samePart(was.filter((s) => is.includes(s)), is.filter((s) => was.includes(s)))) this.moves.push(Object.assign(asked, { tracks: was }));
    }
    const save: Save = { window: w, ends: 0, words };
    this.saves.push(save);
    const sent = structuredClone(value);
    if (w.waiting.length > 0) met.topped++;
    saveEdit(
      w.kept,
      w,
      { name: `${target.t} of ${this.name(w)}`, target, parts, ...(make ? { make: of ? ({ ...make, monster: { ...(make as { monster: object }).monster, ...value } } as MakeOp) : make } : {}), ...(ed.seen ? { seen: ed.seen } : {}) },
      {
        draft: ed.draft,
        onEnd: (end) => {
          save.ends++;
          asked.over = true;
          if (end.kind === "saved" && end.joined) met.joined++;
          if (end.kind === "elsewhere") met.vanished++;
          if (this.editors.get(w) !== ed) return false;
          if (end.kind === "unsaved") return true;
          // What was typed since the press stays, and is a change of what was saved.
          if (samePart(ed.value, sent)) this.editors.delete(w);
          else this.#goesOn(ed, sent);
          return false;
        },
      },
    );
    // A field is left with the save. A dialog stays until the room has answered.
    if (!ed.dialog && draftsEdits(w.kept, ed.draft).asks === null) this.editors.delete(w);
  }
  #goesOn(ed: Editor, sent: Record<string, unknown>): void {
    delete ed.make;
    ed.base = sent;
    if (ed.page) ed.page = { ...ed.page, ...this.#showsAs(ed.page, sent) };
    if (ed.page) ed.seen = pageSeen(ed.page);
  }
  #brings(word: string, presses = 1): void {
    this.brought.set(word, (this.brought.get(word) ?? 0) + presses);
  }
  #takenUp(word: string): void {
    this.saved.add(word);
    this.#brings(word);
    this.gone.delete(word);
    this.never.delete(word);
    if (!this.readers.has(word)) this.readers.set(word, new Set());
  }
  #letGo(word: string, typedOver = false): void {
    if (!this.saved.has(word)) return;
    this.gone.add(word);
    const onItsWay = this.windows.some((w) => wordsOf(w.waiting).includes(word));
    if (!typedOver && !onItsWay && !this.landed.has(word)) this.never.add(word);
  }

  /** What a press on a button shows to readers, as far as the words drawn for that button said so. */
  #consents(room: RoomState, edit: KeptEdit, parts: KeptParts, choice: keyof typeof CHOICES): void {
    if (edit.target.t !== "journal.update") return;
    const page = room.journal[edit.target.pageId]!;
    const as = this.#showsAs(page, Object.fromEntries(Object.entries(parts).map(([part, p]) => [part, p.mine])));
    const secrets = new Set(page.blocks.filter((b) => b.secret?.revealed === false).map((b) => b.id));
    const sentences = askWords(room, edit).split(/(?<=[.]) (?=[A-Z])/);
    for (const [i, said] of sentences.entries()) {
      if (!said.startsWith("Saving") || (said.startsWith("Saving with") && !said.includes(CHOICES[choice]))) continue;
      met.exposed++;
      const mine = new Set(wordsOf(Object.values(edit.parts).map((p) => p.mine)));
      if (said.includes("what you wrote")) this.#shownTo(readable(as).filter((word) => mine.has(word)), reads(as.access));
      if (!said.includes("as it is now")) continue;
      if (sentences[i - 1]!.startsWith("This page")) this.#shownTo([...readable(as), ...readable(page)], reads(as.access));
      else this.#shownTo(readable({ ...as, title: "", blocks: as.blocks.filter((b) => secrets.has(b.id)) }), reads(as.access));
    }
  }

  /** Chooses for one that asks, `of` them all or of those that are this. */
  settle(w: Window, [, , a, b]: Step, of: (edit: KeptEdit) => boolean = () => true): void {
    const all = w.unsaved().filter(of);
    const before = this.drawn.get(w);
    this.drawn.delete(w);
    // Drawn for an earlier step, and pressed as it stood then: what the room said since came in the same moment.
    const still = before && all.find((e) => e.id === before.edit.id && samePart(e.parts, before.edit.parts));
    const theirs = all.filter((e) => e.by !== w.kept.me);
    const asks = theirs.length > 0 && a % 2 === 0 ? theirs : all;
    const edit = still ?? asks[a % (asks.length || 1)];
    if (!edit) return;
    const room = still ? before!.room : (w.room.getState().view! as RoomState);
    if (still) met.late++;
    else if (b % 5 === 4) return void this.drawn.set(w, { edit, room });
    const mine = wordsOf(Object.values(edit.parts).map((p) => p.mine));
    const choice = (["mine", "both", "theirs", "discard"] as const)[b % 4]!;
    this.note(`  ${choice} of ${JSON.stringify(edit.parts)}`);
    const stored = w.kept.others.find((e) => e.edit.id === edit.id) ?? w.kept.own.get(edit.id)?.stored;
    // Another window settled it by now, or wrote on, so the press only shows what is there.
    if (stored && ![...w.device.items.keys()].some((key) => key.endsWith(`${edit.id}.${stored.rev}`))) return void (met.crossed++, settleEdit(w.kept, w, edit, choice, {}, room));
    met.chose++;
    // Another edit may hold it too, or this one as its window went on with it. One that sleeps in its window and is settled by now does not count.
    const letsGo = (words: readonly string[], here = false) => {
      const left = this.windows.flatMap((x) => {
        const there = new Set(x.device.edits(x.who.memberId).map((e) => e.id));
        return [...x.kept.own.values()].flatMap((o) => (there.has(o.edit.id) || (o.stored === null && o.edit.id !== edit.id) ? wordsOf([o.edit.sent, Object.values(o.edit.parts).map((p) => p.mine)]) : []));
      });
      for (const word of words) if (here || !left.includes(word)) this.#letGo(word, left.includes(word));
    };
    if (choice === "discard" || isGone(room, edit)) {
      if (edit.make) this.unmade.add(idOf(edit.target));
      this.decided.add(edit.id);
      settleEdit(w.kept, w, edit, "discard");
      return letsGo(mine);
    }
    // Where the two do not meet, Save yours stands alone.
    const parts = choice === "mine" || whyUnsaved(room, edit) === null ? choicesOf(room, edit).find(([prefer]) => prefer === choice)?.[1] : undefined;
    if (!parts) return;
    const asked: Asked = { window: w, over: false };
    if (choice === "both") for (const [part, p] of Object.entries(edit.parts)) for (const word of wordsOf(p.mine)) if (wordsOf(partNow(room, edit.target, part as SavedPart)).includes(word)) this.doubled.set(word, asked);
    // Where the room refuses the id both made it with, each makes it under one of its own: the window that slept hears of the choice only after it typed on, and on a full device not at all.
    if (edit.make && edit.by !== w.kept.me && (w.device.full || this.server.refusesIds)) for (const word of mine) this.doubled.set(word, asked);
    if (parts.sounds) this.moves.push(Object.assign(asked, { tracks: [parts.sounds.base, edit.parts.sounds?.base].flat() as string[] }));
    const was = w.kept.others.find((e) => e.edit.id === edit.id)?.edit;
    const corrected = Object.entries(was?.sent ?? {}).filter(([part, sent]) => !samePart(sent, was!.parts[part as SavedPart]!.mine));
    if (corrected.every(([part]) => part in parts)) this.decided.add(edit.id);
    const becomes = carried(partsThere(room, edit) ? { parts } : { make: edit.make, parts });
    this.#consents(room, edit, parts, choice);
    this.#setsReaders(w, edit.target, parts.access);
    // What the page shows already is no answer of theirs: it may be on its way, and thrown away in the other window.
    const added = new Set(without(wordsOf(becomes), Object.values(parts).map((p) => p.base)));
    for (const word of wordsOf(becomes)) {
      if (!this.saved.has(word)) continue;
      if (added.has(word)) this.#takenUp(word);
      else this.#brings(word);
    }
    for (const [part, p] of Object.entries(parts)) for (const out of without(wordsOf(partNow(room, edit.target, part as SavedPart)), p.mine)) this.removed.add(out), this.#letGo(out, true);
    settleEdit(w.kept, w, edit, choice, { onEnd: () => void (asked.over = true) }, room);
    letsGo(without(mine, becomes, written(room)), true);
  }

  /** Reveal and Hide, which this device does not keep, and another DM who shares the page as it is or takes it back. */
  share(w: Window, [, , a, b]: Step): void {
    if (b % 2 === 0) {
      const now = this.server.state.journal.crypt!;
      const access = (["all", "dm", { member: "p1" }] as const)[a % 3]!;
      this.#shownTo(readable(now), reads(access));
      return this.server.change({ t: "journal.update", pageId: "crypt", patch: { access } } as ClientOp);
    }
    const page = w.room.getState().view!.journal.crypt;
    const secrets = page?.blocks.filter((x) => x.secret) ?? [];
    const block = secrets[a % (secrets.length || 1)];
    if (w.who.role !== "dm" || !page || !block) return;
    const revealed = b % 3 !== 1;
    if (revealed) this.#shownTo(wordsOf(block.text), reads(page.access));
    w.actions.dispatch({ t: "journal.reveal", pageId: "crypt", blockId: block.id, revealed, ...(revealed ? { expect: revealExpect(page, block.id) } : {}) } as ClientOp, { quiet: true });
  }

  /** The room takes back or does again what someone did, where nothing came after it. */
  turnBack(w: Window, again: boolean): void {
    const last = this.past.findLast((p) => p.by === w.who.memberId && p.undone === again);
    if (!last) return;
    const [from, to] = again ? [last.before, last.after] : [last.after, last.before];
    const [map, id] = last.at;
    const now = entityIn(this.server.state, last.at) as { rev: number } | undefined;
    const bare = (x: unknown) => ({ ...(x as object), rev: 0 });
    if (!now || !from || !to || !samePart(bare(now), bare(from))) return;
    met.undone++;
    for (const out of without(wordsOf(from), to)) this.removed.add(out);
    for (const word of without(wordsOf(to), from)) this.#brings(word);
    const asked = { window: w, over: false, tracks: map === "playlists" ? (from as { sounds: string[] }).sounds : [] };
    this.moves.push(asked);
    last.undone = !again;
    this.server.state = { ...this.server.state, [map]: { ...this.server.state[map], [id]: { ...(to as object), rev: now.rev + 1 } } } as RoomState;
    this.#roomIs();
    asked.over = true;
  }

  lands(w: Window): void {
    if (w.waiting.length === 0) return;
    this.#roomIs();
    const before = this.server.state;
    const { n } = w.waiting[0]!;
    const own = [...w.kept.own.values()].find((o) => o.n === n);
    w.lands();
    const after = this.server.state;
    if (before !== after && own?.edit.sent) {
      const { id, sent, parts } = own.edit;
      const typedOn = Object.entries(parts).some(([part, { mine }]) => !(part in sent && samePart(sent[part as SavedPart], mine)));
      if (typedOn) met.corrected++;
      if (typedOn && own.stored?.edit === own.edit && !this.decided.has(id)) assert.ok(w.device.edits(w.who.memberId).some((e) => e.id === id), "what was typed on top of an op is there as the op lands");
    }
    for (const at of PLACES) if (entityIn(before, at) !== entityIn(after, at)) this.past.push({ by: w.who.memberId, at, before: entityIn(before, at), after: entityIn(after, at), undone: false });
    this.#roomIs();
  }

  // ---------------------------------------------------------- one step

  step(step: Step): void {
    const [kind, who, a, b] = step;
    const w = this.windows[who % this.windows.length]!;
    const kept = JSON.stringify([...this.here.items]);
    const awake = !w.frozen;
    const name = this.name(w);
    const did = this.#act(kind, w, awake, step);
    this.note(`${did} ${name} ${a} ${b}`);
    this.#roomIs();
    // One that asks who lives is answered by windows that then write too.
    if (JSON.stringify([...this.here.items]) !== kept) for (const x of this.windows) if ((x !== w || kind >= 80) && x.device === this.here) this.behind.add(x);
    this.check();
  }
  #act(kind: number, w: Window, awake: boolean, step: Step): string {
    const [, , a, b] = step;
    if (kind < 12) {
      if (awake) this.open(w, step), this.type(w, step);
      return "opens";
    }
    if (kind < 20) {
      if (awake) this.type(w, step);
      return "types";
    }
    if (kind < 36) {
      if (awake) this.save(w);
      return "saves";
    }
    if (kind < 42) {
      // The whole of it at once, as people do.
      if (awake) this.open(w, step), this.type(w, step), this.save(w);
      if (awake && b % 5 === 4) this.regrets(w, step);
      return "writes";
    }
    if (kind < 50) {
      this.lands(w);
      return "lands";
    }
    if (kind < 58) {
      if (awake) w.hear();
      return "hears";
    }
    if (kind < 64) {
      this.lands(w);
      if (awake) w.hear();
      return "answered";
    }
    if (kind < 72) {
      if (awake) this.settle(w, step);
      return "settles";
    }
    if (kind < 77) {
      if (awake) this.share(w, step);
      return "reveals or hides";
    }
    if (kind < 80) {
      this.turnBack(w, a % 3 === 0);
      return "undoes or redoes";
    }
    if (kind < 84) {
      if (awake) {
        met.lost++;
        if (w.online) w.drop();
        if (b % 2) w.connect(), this.behind.delete(w);
      }
      return "drops";
    }
    if (kind < 87) {
      if (awake && !w.online) {
        if (a % 3 === 0 && w.kept.own.size > 0) met.expired++, this.#passes(MAX_OP_AGE_MS + 1);
        else if (a % 3 === 1) this.#passes(HOUR);
        if (b % 3 === 0 && !w.greeted) {
          met.greeted++;
          w.greets();
          return "greets";
        }
        const ids = w.room.getState().view!.monsters;
        w.connect();
        if (Object.keys(ids).some((id) => id !== "m1" && !(id in w.room.getState().view!.monsters))) met.renamed++;
        this.behind.delete(w);
      }
      return "connects";
    }
    if (kind < 91) {
      // The last words before the sleep are ones the device has no room for.
      if (awake && a % 4 === 0) {
        const again: Step = [0, step[1], a, b + 1];
        for (const full of [false, true]) {
          w.device.full = full;
          this.wasFull ||= full;
          this.open(w, again), this.type(w, again), this.save(w);
        }
        w.device.full = false;
      }
      w.frozen = !w.frozen;
      const other = this.windows.find((x) => x !== w && x.who === w.who);
      const more: Step = [0, step[1], a + 1, b + 2];
      if (!w.frozen) {
        met.woke++;
        // It writes before it hears of anything, and as its words are on the device the other one settles what it knew.
        if (a % 5 === 0 && other && !other.frozen) {
          w.device.written = () => void (met.midst++, other.look(), this.settle(other, [0, 0, 0, a % 4]));
          this.open(w, more), this.type(w, more), this.save(w);
          w.device.written = null;
        }
        if (b % 2) w.hear();
        w.shows();
        this.behind.delete(w);
      }
      // The person takes up the other window, which finds this one silent.
      if (w.frozen && other && !other.frozen && b % 3 > 0) {
        other.shows();
        // Or it wakes and is typed in just as the other one takes an entry away.
        if (a % 3 === 0) {
          w.device.removes = () => {
            met.midst++;
            w.frozen = false;
            this.open(w, more), this.type(w, more), this.save(w);
          };
        }
        other.waited();
        this.behind.delete(other);
        if (b % 3 === 1) this.settle(other, step);
        w.device.removes = null;
        if (!w.frozen) w.shows(), this.behind.delete(w);
      }
      return w.frozen ? "sleeps" : "wakes";
    }
    if (kind < 94) {
      if (awake) w.shows(), w.waited(), this.behind.delete(w);
      return "looks";
    }
    if (kind < 95) {
      if (awake) w.look(), this.behind.delete(w);
      return "hears of the device";
    }
    if (kind < 97) {
      w.device.full = !w.device.full;
      this.wasFull = true;
      return w.device.full ? "full" : "free";
    }
    if (kind === 97 && a % 3 > 0) {
      this.server.refusesIds = !this.server.refusesIds;
      return "the room takes no new id, or does again";
    }
    if (kind === 97) {
      this.server.refuses = this.server.refuses ? null : "this room is full";
      return "the room refuses, or no longer";
    }
    if (kind === 98 && a % 4 === 0) {
      const { m1: _gone, ...monsters } = this.server.state.monsters;
      met.gone++;
      this.server.state = { ...this.server.state, monsters };
      return "someone deletes the monster";
    }
    if (kind === 100) {
      if (awake) this.#restores(w, step);
      return "puts back what it sent and closes, and another writes there";
    }
    if (kind === 101) {
      if (awake && !this.pageOnly) this.#recovers(w, step);
      return "leaves a new monster and its encounter to another window";
    }
    // Some of what is on the wire arrives still.
    for (let i = a % 3; i > 0; i--) this.lands(w);
    this.#reloads(w);
    return "reloads";
  }
  #reloads(w: Window): Window {
    this.#lose(w);
    this.editors.delete(w);
    const fresh = w.reload();
    met.fresh++;
    this.behind.delete(w);
    this.windows = this.windows.map((x) => (x === w ? fresh : x));
    return fresh;
  }
  /** The same person's other window, where it is awake and in the room. */
  #other(w: Window): Window | undefined {
    return this.windows.find((x) => x !== w && x.who === w.who && !x.frozen && x.online && !x.greeted);
  }
  #landsAll(w: Window): void {
    for (let i = 0; w.waiting.length > 0 && i < 50; i++) this.lands(w), !w.frozen && w.hear();
  }
  #looksAgain(w: Window): void {
    w.shows();
    w.waited();
    this.behind.delete(w);
  }

  /**
   * A window closes as it has put back what the op on its way takes out. The
   * other one sees that op land, before it knows of the closing or after, and
   * offers what was put back. It does so whatever others write there, read
   * again and after a reload, until the room holds it.
   */
  #restores(w: Window, step: Step): void {
    const [, who, a, b] = step;
    let other = this.#other(w);
    const dm2 = this.windows[3]!;
    if (!other || !w.online || w.greeted || dm2.frozen || !dm2.online || dm2.greeted) return;
    this.#landsAll(w);
    // A line less, and it stands there again.
    const takesOut: Step = [0, who, a, 1];
    this.open(w, takesOut), this.type(w, takesOut), this.save(w);
    this.regrets(w, takesOut);
    const on = w.device.edits(w.who.memberId).filter((e) => {
      const own = w.kept.own.get(e.id);
      return own !== undefined && samePart(e, own.edit) && w.waiting.some(({ n }) => n === own.n);
    });
    w.frozen = true;
    if (a % 2) this.#looksAgain(other);
    else other.shows();
    this.#landsAll(w);
    other.hear();
    // What was put back, where the room holds now all that was sent.
    const left = on.flatMap(({ id, target, parts, sent }) => {
      const out = Object.entries(sent!) as [SavedPart, unknown][];
      const back = out.flatMap(([part, base]) => (samePart(parts[part]!.mine, base) ? [] : [[part, { base, mine: parts[part]!.mine }] as const]));
      return back.length > 0 && out.every(([part, value]) => samePart(partNow(this.server.state, target, part), value)) ? [{ id, target, parts: Object.fromEntries(back) }] : [];
    });
    const there: Step = [0, 3, a, 5 * (1 + (b % 2))];
    this.#landsAll(dm2);
    this.open(dm2, there), this.type(dm2, there), this.save(dm2);
    this.#landsAll(dm2);
    other.hear();
    if (b % 3 === 0) other = this.#reloads(other);
    this.#looksAgain(other);
    for (const edit of left) {
      const taken = Object.entries(edit.parts).every(([part, p]) => {
        const now = partNow(this.server.state, edit.target, part as SavedPart);
        return now !== undefined && samePart(joinPart(part as SavedPart, p.base, now, p.mine)?.value, now);
      });
      if (!taken) met.restored++;
      assert.ok(taken || other.unsaved().some((e) => e.id === edit.id), "what was put back is offered until the room holds it");
    }
  }

  /** A window closes with a new monster and an encounter that names it, neither in the room, which takes their ids no more. The other one saves both, with a reload between the two. */
  #recovers(w: Window, step: Step): void {
    const [, who, a, b] = step;
    let other = this.#other(w);
    if (!other) return;
    if (w.online) w.drop();
    const monster: Step = [0, who, 6, b];
    this.open(w, monster), this.type(w, [0, who, 0, b]), this.save(w);
    const encounter: Step = [0, who, 5, 1 + (b % 3)];
    this.open(w, encounter), this.type(w, encounter), this.save(w);
    const names = JSON.stringify(w.device.edits().filter((e) => e.by === w.kept.me && e.target.t === "savedEncounter.update").map((e) => e.parts.monsters?.mine));
    w.frozen = true;
    this.#looksAgain(other);
    for (const t of ["monster.update", "savedEncounter.update"] as const) {
      const was = this.server.refusesIds;
      this.server.refusesIds = a % 3 > 0;
      this.settle(other, [0, who, 0, 0], (e) => e.by === w.kept.me && e.target.t === t && (!("monsterId" in e.target) || (e.make !== undefined && names.includes(e.target.monsterId))));
      this.lands(other);
      this.server.refusesIds = was;
      // The fresh id comes as the device has no room for it.
      const { full } = other.device;
      if (a % 4 === 1) other.device.full = this.wasFull = true;
      other.hear();
      other.device.full = full;
      this.#landsAll(other);
      if (t === "monster.update" && !names.includes("monsterId")) return;
      met.recovered++;
      if (b % 2) other = this.#reloads(other);
      this.#looksAgain(other);
    }
  }
  /** Nobody has a connection for so long. */
  #passes(ms: number): void {
    for (const w of this.windows) w.away(ms);
    mock.timers.tick(ms);
  }
  /** What only the page had goes with it, and the page said so. */
  #lose(w: Window): void {
    const kept = w.device.edits(w.who.memberId);
    const there = new Set(wordsOf(kept.map((e) => Object.values(e.parts).map((p) => p!.mine))));
    const { edits, loose } = w.kept.store.getState();
    for (const { id, target, parts, make } of edits.filter((e) => loose.has(e.id))) {
      if (make && !kept.some((e) => e.id === id)) this.unmade.add(idOf(target));
      for (const word of wordsOf(Object.values(parts).map((p) => p!.mine))) if (!there.has(word)) this.gone.add(word);
    }
    for (const save of this.saves) if (save.window === w) save.ends = 1;
    for (const asked of [...this.moves, ...this.doubled.values()]) if (asked.window === w) asked.over = true;
    this.drawn.delete(w);
  }

  // ---------------------------------------------------------- what always holds

  /** What the room came to hold with this step. */
  #roomIs(): void {
    const [before, after] = [this.#was, this.server.state];
    if (before === after) return;
    this.#was = after;
    const words = written(after);
    const now = new Set(words);
    for (const word of words) assert.ok(!this.never.has(word), `${word} was let go before anything carried it, and is in the room`);
    const twice = new Set(words.filter((w, i) => words.indexOf(w) !== i));
    for (const word of twice) assert.ok(this.doubled.has(word), `${word} stands twice`);
    const comes = new Set(wordsOf(this.windows.map((w) => [w.waiting, [...w.kept.own.values()].map((o) => o.edit)])));
    for (const [word, { over }] of this.doubled) if (over && !twice.has(word) && !comes.has(word)) this.doubled.delete(word);
    if (after.monsters.m1 || !before.monsters.m1) for (const word of written(before)) assert.ok(now.has(word) || this.removed.has(word), `nobody took ${word} out of the room`);
    const fresh = words.filter((w) => !this.landed.has(w));
    for (const word of without(words, written(before))) {
      assert.ok(!this.saved.has(word) || this.brought.get(word)! > 0, `${word} came back to the room with no press`);
      this.#brings(word, -1);
    }
    const records = this.windows.flatMap((w) => [...w.device.edits(w.who.memberId), ...[...w.kept.own.values()].map((o) => o.edit)]).map((e) => ({ asks: e.sent === null, words: wordsOf(Object.values(e.parts).map((p) => p.mine)) }));
    for (const save of this.saves) {
      const came = save.words.filter((w) => fresh.includes(w));
      // Or it came by an earlier save, and stands with the rest of this one in an edit on its way. Or its writer is asked about it, in this edit or in another.
      const whole = (word: string) => now.has(word) || this.landed.has(word) || this.gone.has(word) || records.some(({ asks, words }) => words.includes(word) && (asks || words.includes(came[0]!)));
      if (came.length > 0) for (const word of save.words) assert.ok(whole(word), `${word} was saved with ${save.words} and did not come with it`);
    }
    for (const word of words) this.landed.add(word);
    const [was, is] = [before.playlists!.night?.sounds ?? [], after.playlists!.night?.sounds ?? []];
    const moved = new Set(this.moves.flatMap((m) => m.tracks));
    const order = (list: readonly string[], other: readonly string[]) => list.filter((s) => other.includes(s) && !moved.has(s));
    assert.deepEqual(order(is, was), order(was, is), "the order is as it was");
    this.moves = this.moves.filter((m) => !m.over);
    const page = after.journal.crypt!;
    for (const reader of reads(page.access)) for (const word of readable(page)) assert.ok(!this.readers.has(word) || this.readers.get(word)!.has(reader), `${reader} reads ${word}, and nobody was told so`);
  }

  check(): void {
    const mine = (edits: readonly KeptEdit[]) => edits.flatMap((e) => wordsOf(carried(e)));
    const devices = [...mine(this.here.edits("dm1")), ...mine(this.here.edits("p1")), ...mine(this.there.edits("dm2"))];
    const held = new Set([...devices, ...this.windows.flatMap((w) => mine([...w.kept.own.values()].map((o) => o.edit)))]);
    for (const word of this.saved) assert.ok(this.landed.has(word) || this.gone.has(word) || held.has(word), `${word} was saved, and is nowhere`);
    for (const save of this.saves) assert.ok(save.ends <= 1, "a save ends once");
    for (const w of this.windows) {
      const { edits, loose } = w.kept.store.getState();
      if (loose.size > 0) met.loose++;
      if (w.who.role === "player") for (const edit of [...edits, ...w.device.edits("p1")]) assert.ok(edit.target.t === "character.update" && !("actor.dmNotes" in edit.parts), "a player has nothing of the DM's");
      const out = [...w.kept.own.values()].filter((o) => o.edit.sent !== null).map(({ edit: { target, parts } }) => JSON.stringify([target, target.t === "character.update" && Object.keys(parts)]));
      assert.equal(new Set(out).size, out.length, `one op at a time for a thing: ${out}`);
      if (!w.frozen && !this.behind.has(w)) {
        const device = new Map(w.device.edits(w.who.memberId).map((e) => [e.id, e]));
        for (const { edit } of w.kept.own.values()) assert.ok(loose.has(edit.id) || samePart(device.get(edit.id), edit), "only on this page, or on the device");
        if (!this.wasFull) assert.equal(loose.size, 0, "the device has it, and the page says so");
      }
      for (const other of this.windows) if (other !== w && !other.frozen && !w.frozen) assert.ok(!edits.some((e) => e.by === other.kept.me), "nothing of a window that lives is shown in another");
    }
  }

  /** Everyone comes back to a room that answers, and settles what asks. */
  ends(): void {
    this.note("the end");
    this.server.refuses = null;
    this.server.refusesIds = false;
    for (const device of [this.here, this.there]) device.full = false;
    const all = (does: (w: Window) => void) => {
      for (const w of this.windows) {
        does(w);
        this.#roomIs();
      }
    };
    for (const w of this.windows) w.frozen = false;
    all((w) => (w.online ? w.hear() : w.connect()));
    for (let round = 0; round < 40; round++) {
      all((w) => w.shows());
      all((w) => w.waited());
      this.behind.clear();
      this.check();
      all((w) => this.#landsAll(w));
      all((w) => w.hear());
      if (round === 0) for (const save of this.saves) assert.equal(save.ends, 1, `a save of ${save.words} ends`);
      this.editors.clear();
      all((w) => this.settle(w, [0, 0, round, round % 4]));
      if (round > 3 && this.windows.every((w) => w.kept.own.size === 0 && w.unsaved().length === 0)) break;
    }
    // What a closed window sent under a correction may land for so long.
    this.#passes(MAX_OP_AGE_MS + 1);
    all((w) => w.connect());
    // A page puts a new monster's fresh id in an encounter by itself, also where the person let that go as a change of theirs.
    all((w) => this.#landsAll(w));
    all((w) => w.hear());
    all((w) => w.look());
    this.check();
    assert.deepEqual([[...this.here.items], [...this.there.items]], [[], []], "nothing is left on the devices");
    const { monsters, savedEncounters } = this.server.state;
    for (const m of savedEncounters.ford!.monsters) assert.ok(!("monsterId" in m) || m.monsterId in monsters || this.unmade.has(m.monsterId), "an encounter names monsters that are there");
    for (const w of this.windows) {
      assert.deepEqual(w.says().filter((text) => /not saved/i.test(text)), [], "no message tells of what is settled");
      const shown = w.room.getState().view!;
      assert.deepEqual([shown.characters.bree!.actor.notes, w.who.role === "dm" && shown.journal.crypt], [this.server.state.characters.bree!.actor.notes, w.who.role === "dm" && this.server.state.journal.crypt], "each page shows the room");
    }
  }
}

function run(steps: readonly Step[], pageOnly = false): void {
  mock.timers.setTime(START);
  const world = new World(pageOnly);
  try {
    for (const step of steps) world.step(step);
    world.ends();
  } catch (error) {
    throw new Error(`${(error as Error).message}\n${world.log.join("\n")}`, { cause: error });
  } finally {
    for (const w of world.windows) w.close();
  }
}

const small = fc.nat(60);
const STEPS = fc.array(fc.tuple(fc.nat(101), fc.nat(3), small, small), { minLength: 1, maxLength: 90, size: "max" });

test("what a person saved is in the room or in their hands, in any order of events", () => {
  const { seed, runs } = runSettings(process.env);
  fc.assert(fc.property(STEPS, (steps) => run(steps)), { seed, numRuns: runs ?? 600 });
  if (runs === undefined) for (const [what, n] of Object.entries(met)) assert.ok(n >= 3, `the runs hardly met ${what}: ${n}`);
});

test("and no player reads what was not saved for them, however DMs write on one page and change who reads it", () => {
  const { seed, runs } = runSettings(process.env);
  fc.assert(fc.property(STEPS, (steps) => run(steps, true)), { seed, numRuns: runs ?? 300 });
});
