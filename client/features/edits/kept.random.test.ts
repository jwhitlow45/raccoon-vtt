import assert from "node:assert/strict";
import { test } from "node:test";
import fc from "fast-check";
import { revealExpect, type EditTarget } from "#shared/edits.ts";
import type { JournalPage, RoomState, Viewer } from "#shared/model.ts";
import type { ClientOp, JournalBlockInput } from "#shared/protocol.ts";
import { runSettings } from "#shared/propertyTestutil.ts";
import { emptyStatBlock } from "#shared/statBlock.ts";
import { DM, P1, member } from "#shared/testutil.ts";
import { chosen, draftsEdits, isGone, saveEdit, settleEdit, type KeptEdit, type KeptParts } from "./kept.ts";
import { madeParts, partNow, samePart, type MakeOp, type SavedPart } from "./parts.ts";
import { exposed, pageSeen, wider, type PageSeen } from "./readers.ts";
import { Device, MONSTER, NOTES, PAGE, Server, Window } from "./testing.ts";

/**
 * Two windows of a DM and one of a player on one device, and another DM
 * elsewhere, write on the same things in any order while connections drop,
 * windows sleep and storage fills. Every line, name and track a person adds
 * is a word used once, so each can be followed: from the save on it is in
 * the room or in the hands of its writer, until a person lets it go.
 */

const DM2: Viewer = { memberId: "dm2", role: "dm" };
const PLAYLIST: EditTarget = { t: "playlist.update", id: "night" };
const DM_NOTES = { target: NOTES, parts: ["actor.dmNotes"] } as const;
const THINGS: readonly { target: EditTarget; parts: readonly SavedPart[] }[] = [{ target: NOTES, parts: ["actor.notes"] }, DM_NOTES, { target: PAGE, parts: ["title", "access", "blocks"] }, { target: MONSTER, parts: ["name", "ac", "actions"] }, { target: PLAYLIST, parts: ["name", "sounds"] }];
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
] as const;
type Entity = (typeof PLACES)[number];
const entityIn = (state: RoomState, [map, id]: Entity): unknown => (state[map] as Record<string, unknown>)[id];
const written = (state: RoomState): string[] => wordsOf([state.characters.bree?.actor.notes, state.characters.bree?.actor.dmNotes, state.journal, state.monsters, state.playlists]);

const reads = (access: JournalPage["access"]): string[] => PLAYERS.filter((p) => access === "all" || (typeof access === "object" && access.member === p));
type Shown = Pick<JournalPage, "title" | "access" | "blocks">;
/** What readers of a page read there. */
const readable = (page: Shown): string[] => wordsOf([page.title, page.blocks.filter((b) => b.secret?.revealed !== false).map((b) => b.text)]);

type Editor = { target: EditTarget; make?: MakeOp; base: Record<string, unknown>; value: Record<string, unknown>; draft: string; page?: JournalPage; seen?: PageSeen; dialog: boolean };
type Save = { window: Window; ends: number; words: string[] };
type Step = readonly [number, number, number, number];

const met = { joined: 0, chose: 0, exposed: 0, undone: 0, woke: 0, lost: 0, expired: 0, topped: 0, gone: 0, made: 0, vanished: 0, loose: 0, fresh: 0 };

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
  /** What a device has held, and holds until the room has it or its writer lets it go. */
  readonly stored = new Set<string>();
  /** A person asked for both versions, so what stood in both may stand twice. */
  both = false;
  moved = false;
  wasFull = false;
  readonly past: { by: string; at: Entity; before: unknown; after: unknown; undone: boolean }[] = [];
  readonly log: string[] = [];

  constructor() {
    const s = this.server.state;
    const sounds = Object.fromEntries(Array.from({ length: TRACKS }, (_, i) => [`w${9000 + i}`, { id: `w${9000 + i}`, rev: 1, name: `Track ${i}`, assetId: "a", ms: 60_000, use: "music" as const }]));
    this.#was = this.server.state = { ...s, members: { ...s.members, dm2: member("dm2", "dm") }, sounds: { ...s.sounds, ...sounds } } as RoomState;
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
    if (ed.target.t === "journal.update") {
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
    if (w.who.role === "dm" && a % 11 === 10) {
      const make = { t: "monster.create", monster: { ...emptyStatBlock(), id: w.store.newId(), name: "New" } } as MakeOp;
      const { target, parts } = madeParts(make);
      const value = Object.fromEntries(["name", "ac", "actions"].map((part) => [part, structuredClone(parts[part as SavedPart]!.mine)]));
      met.made++;
      return void this.editors.set(w, { target, make, base: {}, value, draft: `d${++this.#draft}`, dialog: true });
    }
    const own = Object.keys(room.monsters).filter((id) => id !== "m1");
    const thing = w.who.role === "player" ? THINGS[0]! : (THINGS[a % THINGS.length] as (typeof THINGS)[number]);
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
    for (const word of words) this.#takenUp(word);
    if (ed.page) {
      const shown = this.#showsAs(ed.page, value);
      this.#shownTo(readable(shown), reads(shown.access));
    }
    if (target.t === "playlist.update" && parts.sounds) {
      const [was, is] = [parts.sounds.base as string[], parts.sounds.mine as string[]];
      if (!samePart(was.filter((s) => is.includes(s)), is.filter((s) => was.includes(s)))) this.moved = true;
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
    this.stored.delete(word);
    const onItsWay = this.windows.some((w) => wordsOf(w.waiting).includes(word));
    if (!typedOver && !onItsWay && !this.landed.has(word)) this.never.add(word);
  }

  settle(w: Window, [, , a, b]: Step): void {
    const all = w.unsaved();
    const theirs = all.filter((e) => e.by !== w.kept.me);
    const asks = theirs.length > 0 && a % 2 === 0 ? theirs : all;
    const edit = asks[a % (asks.length || 1)];
    if (!edit) return;
    const room = w.room.getState().view!;
    const mine = wordsOf(Object.values(edit.parts).map((p) => p.mine));
    const choice = (["mine", "both", "theirs", "discard"] as const)[b % 4]!;
    this.note(`  ${choice} of ${JSON.stringify(edit.parts)}`);
    met.chose++;
    if (choice === "discard" || isGone(room, edit)) {
      settleEdit(w.kept, w, edit, "discard");
      // Another edit may hold it too. One that sleeps in its window and is settled by now does not count.
      const left = new Set(this.windows.flatMap((x) => {
        const there = new Set(x.device.edits(x.who.memberId).map((e) => e.id));
        return [...x.kept.own.values()].flatMap((o) => (o.stored === null || there.has(o.edit.id) ? wordsOf(Object.values(o.edit.parts).map((p) => p.mine)) : []));
      }));
      for (const word of mine) if (!left.has(word)) this.#letGo(word);
      return;
    }
    const parts = chosen(room, edit, choice);
    if (!parts) return;
    if (choice === "both") this.both = true;
    this.moved ||= edit.target.t === "playlist.update";
    const becomes = Object.values(parts).map((p) => p.mine);
    if (edit.target.t === "journal.update" && exposed(room, edit)) {
      met.exposed++;
      const page = room.journal[edit.target.pageId]!;
      const as = this.#showsAs(page, Object.fromEntries(Object.entries(parts).map(([part, p]) => [part, p.mine])));
      this.#shownTo([...readable(as), ...readable(page)], reads(as.access));
    }
    for (const word of without(mine, becomes, written(room as RoomState))) this.#letGo(word);
    // What the page shows already is no answer of theirs: it may be on its way, and thrown away in the other window.
    const added = new Set(without(wordsOf(becomes), Object.values(parts).map((p) => p.base)));
    for (const word of wordsOf(becomes)) {
      if (!this.saved.has(word)) continue;
      if (added.has(word)) this.#takenUp(word);
      else this.#brings(word);
    }
    for (const [part, p] of Object.entries(parts)) for (const out of without(wordsOf(partNow(room, edit.target, part as SavedPart)), p.mine)) this.removed.add(out), this.#letGo(out, true);
    settleEdit(w.kept, w, edit, choice);
  }

  /** Reveal, Hide, or a page shared from its own menu, none of which this device keeps. */
  share(w: Window, [, , a, b]: Step): void {
    const page = w.room.getState().view!.journal.crypt;
    const secrets = page?.blocks.filter((x) => x.secret) ?? [];
    const block = secrets[a % (secrets.length || 1)];
    if (w.who.role !== "dm" || !page || !block) return;
    const revealed = b % 3 > 0;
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
    this.moved ||= map === "playlists";
    last.undone = !again;
    this.server.state = { ...this.server.state, [map]: { ...this.server.state[map], [id]: { ...(to as object), rev: now.rev + 1 } } } as RoomState;
  }

  lands(w: Window): void {
    if (w.waiting.length === 0) return;
    this.#roomIs();
    const before = this.server.state;
    w.lands();
    const after = this.server.state;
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
        if (a % 3 === 0 && w.kept.own.size > 0) met.expired++, w.expire();
        w.connect();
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
      if (!w.frozen) {
        met.woke++;
        if (b % 2) w.hear();
        w.shows();
        this.behind.delete(w);
      }
      // The person takes up the other window, which finds this one silent.
      const other = this.windows.find((x) => x !== w && x.who === w.who);
      if (w.frozen && other && !other.frozen && b % 3 > 0) {
        other.shows();
        other.waited();
        this.behind.delete(other);
        if (b % 3 === 1) this.settle(other, step);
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
    // Some of what is on the wire arrives still.
    for (let i = a % 3; i > 0; i--) this.lands(w);
    this.#lose(w);
    this.editors.delete(w);
    const fresh = w.reload();
    met.fresh++;
    this.windows = this.windows.map((x) => (x === w ? fresh : x));
    return "reloads";
  }
  /** What only the page had goes with it, and the page said so. */
  #lose(w: Window): void {
    for (const { id, parts } of w.kept.store.getState().edits) if (w.kept.store.getState().loose.has(id)) for (const word of wordsOf(Object.values(parts).map((p) => p!.mine))) if (!this.stored.has(word)) this.gone.add(word);
    for (const save of this.saves) if (save.window === w) save.ends = 1;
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
    if (!this.both) assert.deepEqual(words.filter((w, i) => words.indexOf(w) !== i), [], "nothing stands twice");
    if (after.monsters.m1 || !before.monsters.m1) for (const word of written(before)) assert.ok(now.has(word) || this.removed.has(word), `nobody took ${word} out of the room`);
    const fresh = words.filter((w) => !this.landed.has(w));
    for (const word of without(words, written(before))) {
      assert.ok(!this.saved.has(word) || this.brought.get(word)! > 0, `${word} came back to the room with no press`);
      this.#brings(word, -1);
    }
    const records = this.windows.flatMap((w) => [...w.kept.own.values()].map((o) => wordsOf(Object.values(o.edit.parts).map((p) => p.mine))));
    for (const save of this.saves) {
      const came = save.words.filter((w) => fresh.includes(w));
      // Or it came by an earlier save, and stands with the rest of this one in an edit that asks.
      const whole = (word: string) => now.has(word) || this.landed.has(word) || this.gone.has(word) || records.some((words) => words.includes(word) && words.includes(came[0]!));
      if (came.length > 0) for (const word of save.words) assert.ok(whole(word), `${word} was saved with ${save.words} and did not come with it`);
    }
    for (const word of words) this.landed.add(word);
    const [was, is] = [before.playlists!.night?.sounds ?? [], after.playlists!.night?.sounds ?? []];
    if (!this.moved) assert.deepEqual(is.filter((s) => was.includes(s)), was.filter((s) => is.includes(s)), "the order is as it was");
    const page = after.journal.crypt!;
    for (const reader of reads(page.access)) for (const word of readable(page)) assert.ok(!this.readers.has(word) || this.readers.get(word)!.has(reader), `${reader} reads ${word}, and nobody was told so`);
  }

  check(): void {
    const mine = (edits: readonly KeptEdit[]) => edits.flatMap((e) => wordsOf(Object.values(e.parts).map((p) => p!.mine)));
    const devices = [...mine(this.here.edits("dm1")), ...mine(this.here.edits("p1")), ...mine(this.there.edits("dm2"))];
    for (const word of devices) this.stored.add(word);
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
      all((w) => {
        for (let i = 0; w.waiting.length > 0 && i < 50; i++) {
          this.lands(w);
          w.hear();
        }
      });
      if (round === 0) for (const save of this.saves) assert.equal(save.ends, 1, `a save of ${save.words} ends`);
      this.editors.clear();
      all((w) => this.settle(w, [0, 0, round, round % 4]));
      if (round > 3 && this.windows.every((w) => w.kept.own.size === 0 && w.unsaved().length === 0)) break;
    }
    all((w) => w.hear());
    all((w) => w.look());
    this.check();
    assert.deepEqual([[...this.here.items], [...this.there.items]], [[], []], "nothing is left on the devices");
    for (const w of this.windows) {
      assert.deepEqual(w.says().filter((text) => /not saved/i.test(text)), [], "no message tells of what is settled");
      const shown = w.room.getState().view!;
      assert.deepEqual([shown.characters.bree!.actor.notes, w.who.role === "dm" && shown.journal.crypt], [this.server.state.characters.bree!.actor.notes, w.who.role === "dm" && this.server.state.journal.crypt], "each page shows the room");
    }
  }
}

function run(steps: readonly Step[]): void {
  const world = new World();
  try {
    for (const step of steps) world.step(step);
    world.ends();
  } catch (error) {
    throw new Error(`${(error as Error).message}\n${world.log.join("\n")}`, { cause: error });
  } finally {
    for (const w of world.windows) w.close();
  }
}

test("what a person saved is in the room or in their hands, in any order of events", () => {
  const { seed, runs } = runSettings(process.env);
  const small = fc.nat(60);
  fc.assert(
    fc.property(fc.array(fc.tuple(fc.nat(99), fc.nat(3), small, small), { minLength: 1, maxLength: 90, size: "max" }), (steps) => run(steps)),
    { seed, numRuns: runs ?? 600 },
  );
  if (runs === undefined) for (const [what, n] of Object.entries(met)) assert.ok(n >= 5, `the runs hardly met ${what}: ${n}`);
});
