import assert from "node:assert/strict";
import { test } from "node:test";
import { ALREADY_APPLIED, creatureSeen, ROLL_TOO_OLD } from "#shared/landings.ts";
import type { LogEntry, RoomState, Token, Viewer } from "#shared/model.ts";
import { projectState, type ProjectedState } from "#shared/project.ts";
import type { Op, OpOf } from "#shared/protocol.ts";
import { actor, chance, character, member, pick, rng, room, token } from "#shared/testutil.ts";
import { PRESS_AGAIN_MS } from "../../lib/pressAgain.ts";
import { hpTargets, type HpTarget } from "../tokens/groupHp.ts";
import { answerEntry, applyEntry, editEntry, fillByUse, startEntry, type HpEntryState } from "../tokens/hpDraft.ts";
import { appliedNow, applyNow, onItsWay, pressChip, rollApplied, rowLine } from "./apply.ts";
import { newPage, type Page } from "./groupSave/chain.ts";
import { groupRows } from "./groupSave/rows.ts";
import { RollTable, saveOn, type RollPage } from "./rollTable.testutil.ts";
import { chipKey, rollChip } from "./targets.ts";

/*
 * Random tables of two DM devices, a player and a player's older page in
 * one real room (docs/design/design-v1-one-roll-once.md 9): chips, a toast's
 * buttons, HP entries and group saves pressed on what each page last heard,
 * go-aheads, answers in and lost, pages that hear nothing for a while,
 * reloads, Undo and Redo, creatures hidden, disguised and killed, and full
 * logs. The presses and the steps after an answer are the ones a room runs.
 *
 * The account the test keeps is its own. It reads the lines of a page's log
 * as somebody reading it would, knows which presses came back and how, and
 * which creatures each control's last words named. From those it says what
 * the next press must do. And no press is silent: it is on its way, or the
 * control says why not, and so once its answer is in.
 */

const SEEDS = Number(process.env.ONE_ROLL_SEEDS ?? 300);
const STEPS = 60;
const DM: Viewer = { memberId: "dm1", role: "dm" };
const DM2: Viewer = { memberId: "dm2", role: "dm" };
const PAT: Viewer = { memberId: "p1", role: "player" };
const OLDER: Viewer = { memberId: "p2", role: "player" };
const MONSTERS = ["g1", "g2", "g3", "g4"];
const TOKENS = [...MONSTERS, "thorn", "cloak"];

function start(): RoomState {
  const base = room({
    members: { dm1: member("dm1", "dm"), dm2: member("dm2", "dm"), p1: member("p1"), p2: member("p2") },
    characters: { "c-thorn": character("c-thorn", { name: "Thorn", ownerIds: ["p1"], actor: actor({ hp: { cur: 900, max: 900, temp: 0 } }) }) },
    tokens: {
      ...Object.fromEntries(MONSTERS.map((id, i) => [id, token(id, { name: id, x: i, actor: { inline: actor({ hp: { cur: 900, max: 900, temp: 0 } }) } })])),
      thorn: token("thorn", { kind: "pc", name: "Thorn", x: 8, ownerIds: ["p1"], actor: { ref: "c-thorn" } }),
      // Thorn's second token, whose disguise comes off and goes on again.
      cloak: token("cloak", { kind: "pc", name: "Cloak", x: 9, nameHidden: true, actor: { ref: "c-thorn" } }) as Token,
    },
  });
  return { ...base, meta: { ...base.meta, settings: { ...base.meta.settings, playersApplyDamage: true } } };
}

/** A roll's hits on a creature as this copy of the log shows them, those that stand or all of them. */
function hitsOn(held: ProjectedState, batch: string, holder: string, all = false): string[] {
  return held.log.flatMap(({ id, data }) => (data?.type === "hp" && data.batch === batch && (all || (data.undone === undefined && !data.back)) && creatureSeen(held.tokens, data) === holder ? [id] : []));
}

/** The dice of a roll that a page reads, and whether the room could still check a press of it. */
function diceOf(held: ProjectedState, batch: string): LogEntry[] {
  return held.log.filter(({ data }) => data?.type === "dice" && data.batch === batch && data.rolls.length > 0);
}
const old = (held: ProjectedState, batch: string) => {
  const first = held.log.find(({ data }) => data?.type === "dice" && data.batch === batch)?.data;
  return first?.type !== "dice" || first.rolls.length === 0 || (first.part ?? 0) > 0;
};

/** One press of a roll that is out: whom it went to, and what came back. */
type Out = { batch: string; holders: string[]; ops: number[]; answers: Map<number, "taken" | "refused" | "unknown">; then: Map<string, string[]>; by: "chip" | "entry" | "save" };
/** What a control's last words told of: the hits on each creature, and those named with none to show. */
type Words = { ids: Set<string>; bare: Set<string>; old?: readonly string[] };
type Entry = { picks: string[]; state: HpEntryState; batch: string | null; words: Words | null; out: Out | null; /** When its words came. */ at: number };
type Saving = { on: ReturnType<typeof saveOn>; batch: string; words: Words | null; out: Out | null; /** The outcome whose answer came last, until its words are read or the next one goes. */ answered: OpOf<"actor.outcome"> | null };

const met: Record<string, number> = {};
const count = (what: string) => (met[what] = (met[what] ?? 0) + 1);

/** One device of a viewer, with what the test itself knows of it. */
class Device {
  readonly page: RollPage;
  readonly who: Viewer;
  entries: Entry[] = [];
  save: Saving | null = null;
  outs: Out[] = [];
  taken = new Map<string, Set<string>>();
  /** Whose answer was lost, with the lines that were there at the press, until a press was told so. */
  lost = new Map<string, string[]>();

  constructor(page: RollPage) {
    this.page = page;
    this.who = page.who;
    this.reset();
  }
  /** A reload keeps nothing of the page. */
  reset(): void {
    this.save?.on.stop();
    this.page.onHeard = () => undefined;
    this.page.applies.setState({ rolls: {} }, true);
    this.entries = [["g1"], ["g1", "g2"], ["g2", "g3", "thorn"]].map((picks) => ({ picks, state: startEntry(), batch: null, words: null, out: null, at: 0 }));
    this.save = null;
    this.outs = [];
    this.taken.clear();
    this.lost.clear();
  }
  get held(): ProjectedState {
    return this.page.held;
  }
  holder(tokenId: string): string {
    return creatureSeen(this.held.tokens, { tokenId });
  }
  targets(picks: readonly string[]): HpTarget[] {
    const view = this.held as unknown as RoomState;
    return hpTargets(picks.flatMap((id) => view.tokens[id] ?? []), { role: this.who.role, memberId: this.who.memberId, characters: view.characters, playersApplyDamage: true, labels: new Map() });
  }

  going(batch: string, holder: string): boolean {
    return this.outs.some((o) => o.batch === batch && o.holders.includes(holder));
  }
  /** Taken without a line of the roll there, one that was taken back included. */
  bare(batch: string, holder: string): boolean {
    return this.taken.get(batch)?.has(holder) === true && hitsOn(this.held, batch, holder, true).length === 0;
  }
  isLost(batch: string, holder: string): boolean {
    const then = this.lost.get(`${batch} ${holder}`);
    return then !== undefined && hitsOn(this.held, batch, holder, true).every((id) => then.includes(id));
  }
  /** What a press that was told `words` must do about a creature. */
  stands(batch: string, holder: string, words: Words | null): "free" | "going" | "landed" | "lost" {
    const hits = hitsOn(this.held, batch, holder);
    if (this.going(batch, holder)) return "going";
    if (hits.some((id) => !words?.ids.has(id)) || (hits.length === 0 && this.bare(batch, holder) && !words?.bare.has(holder))) return "landed";
    return this.isLost(batch, holder) && !words?.bare.has(holder) ? "lost" : "free";
  }
  /** What words that name these creatures tell of, after `was`. One that a hit is on is named for that, whatever else may have happened to it. */
  told(batch: string, holders: readonly string[], was: Words | null, before: Words | null = null): Words {
    const ids = new Set([...(before?.ids ?? []), ...holders.flatMap((h) => hitsOn(this.held, batch, h))]);
    const bare = new Set([...(before?.bare ?? []), ...holders.filter((h) => this.stands(batch, h, was) === "lost" || hitsOn(this.held, batch, h).length === 0)]);
    return { ids, bare };
  }
  press(by: Out["by"], batch: string, holders: string[], from: number): Out {
    const ops = this.page.sent.slice(from).map((_, i) => from + i);
    const out: Out = { by, batch, holders, ops, answers: new Map(), then: new Map(holders.map((h) => [h, hitsOn(this.held, batch, h, true)])) };
    this.outs.push(out);
    return out;
  }
  /** An answer came. Once a press has all of its own, it is no longer on its way, and the test knows what became of each. */
  answered(i: number, what: "taken" | "refused" | "unknown"): Out | null {
    const out = this.outs.find((o) => o.ops.includes(i));
    if (!out) return null;
    out.answers.set(i, what);
    if (out.answers.size < out.ops.length) return null;
    this.outs = this.outs.filter((o) => o !== out);
    out.holders.forEach((holder, n) => {
      const answer = out.answers.get(out.ops[out.by === "save" ? 0 : n]!)!;
      const shown = hitsOn(this.held, out.batch, holder, true).some((id) => !out.then.get(holder)!.includes(id));
      if (answer === "taken" || (answer === "unknown" && shown)) {
        this.taken.set(out.batch, (this.taken.get(out.batch) ?? new Set()).add(holder));
        this.lost.delete(`${out.batch} ${holder}`);
      } else if (answer === "unknown") this.lost.set(`${out.batch} ${holder}`, out.then.get(holder)!);
    });
    return out;
  }
  check(at: string, batches: readonly string[]): void {
    for (const batch of batches) {
      const chip = rollChip(diceOf(this.held, batch));
      if (!chip) continue;
      const applied = appliedNow(this.page.env, chipKey(chip));
      const record = rollApplied(this.page.applies, chipKey(chip));
      for (const holder of new Set(TOKENS.filter((id) => this.held.tokens[id]).map((id) => this.holder(id)))) {
        assert.equal(applied.has(holder), hitsOn(this.held, batch, holder).length > 0 || this.bare(batch, holder), `${at}: ${this.who.memberId}'s chip for ${holder} is checked by its log, or by what it was taken for without a line`);
        assert.equal(onItsWay(record, holder), this.going(batch, holder), `${at}: ${this.who.memberId}'s chip for ${holder} waits while a press is out`);
      }
    }
    if (this.who.role === "dm") return;
    for (const { data } of this.held.log) if (data?.type === "hp" && data.batch !== undefined) assert.ok(diceOf(this.held, data.batch).length > 0, `${at}: ${this.who.memberId} is told a roll they read no die of`);
  }
}

async function play(seed: number): Promise<void> {
  const r = rng(seed);
  const table = new RollTable(start());
  const devices = [DM, DM2, PAT].map((who) => new Device(table.page(who)));
  const older = table.page(OLDER);
  const batches: string[] = [];
  /** Presses on a toast's button that came to an end with no words and nothing sent. */
  const silent: string[] = [];
  let now = 1_000;
  /** What a roll's row of chips says on this device. */
  const rowOf = (device: Device, key: string) => rowLine(rollApplied(device.page.applies, key), appliedNow(device.page.env, key), device.held as unknown as RoomState, new Map()).text;
  const heardOf = (device: Device, i: number, what: "taken" | "refused" | "unknown") => {
    const out = device.answered(i, what);
    if (!out) return;
    // One that an Undo took back before its answer came leaves the chip free again, with nothing to say.
    const undone = device.taken.get(out.batch)?.has(out.holders[0]!) === true && !appliedNow(device.page.env, out.batch).has(out.holders[0]!);
    if (out.by === "chip" && !undone) assert.notEqual(rowOf(device, out.batch), "", `seed ${seed}: a chip's row says what its press came to`);
    const entry = device.entries.find((e) => e.out === out);
    if (entry) {
      entry.out = null;
      entry.at = now;
      const anyone = out.holders.some((h, n) => out.answers.get(out.ops[n]!) === "taken" || (out.answers.get(out.ops[n]!) === "unknown" && !device.isLost(out.batch, h)));
      if (anyone) {
        entry.batch = entry.words = null;
        assert.equal(entry.state.text, "", "an entry clears once any creature took its amount");
      } else {
        assert.notEqual(entry.state.text, "", "and keeps its number where none did");
        // Its words name whom it left out at the press, whom the room said was hit, and whom it was lost on.
        entry.words = entry.state.told?.covers ? { ids: new Set(entry.state.told.covers.ids), bare: new Set(entry.state.told.covers.bare), ...(entry.state.told.covers.old ? { old: entry.state.told.covers.old } : {}) } : null;
        for (const h of entry.words?.old ?? []) assert.ok(out.holders.includes(h), "a retry as a typed amount is for whom the press tried");
        for (const id of entry.words?.ids ?? []) assert.ok(out.holders.concat(entry.picks.map((p) => device.holder(p))).some((h) => hitsOn(device.held, out.batch, h).includes(id)), "its words tell of hits on its own creatures");
      }
    }
    if (device.save?.out === out) {
      device.save.out = null;
      device.save.answered = device.page.sent[i]!.op as OpOf<"actor.outcome">;
    }
  };
  /** The words of a refused outcome come with the page that hears of it, which may be a while after: whom it met, and those its go-ahead was for. */
  const refusedWords = ({ save, held }: Device) => {
    const ask = save?.on.ask();
    if (!save?.answered || !ask) return;
    save.words = { ids: new Set(ask.told!.ids), bare: new Set(ask.told!.bare), ...(ask.told!.old ? { old: ask.told!.old } : {}) };
    if (!ask.told!.old) {
      for (const id of save.answered.landed!) assert.ok(save.words.ids.has(id), "a go-ahead that was refused over another creature still stands");
      const rows = save.on.page().rows.flatMap((row) => hitsOn(held, save.batch, row.holder, true));
      for (const id of save.words.ids) assert.ok(rows.includes(id) || save.answered.landed!.includes(id), "and its words tell of hits on its own creatures");
    }
    save.answered = null;
  };
  /** The room takes a page's oldest waiting op, as its socket would bring it. */
  const deliver = (device: Device, lost = false) => {
    const i = device.page.sent.findIndex((s) => s.waits);
    if (i < 0) return;
    const op = device.page.sent[i]!.op as OpOf<"actor.hp"> | OpOf<"actor.outcome">;
    const before = table.state;
    const history = table.t.stacks.peek(device.who.memberId, "undo", "play")?.id;
    const copy = projectState(before, device.who, { sceneId: "s1" });
    const reached = !lost || chance(r, 0.5);
    const refusal = reached ? table.take(device.who, op as Op) : null;
    if (reached && refusal) {
      assert.equal(table.state, before, `seed ${seed}: a refusal changes no byte`);
      assert.equal(table.t.stacks.peek(device.who.memberId, "undo", "play")?.id, history, "nor the history");
      count(refusal.message === ALREADY_APPLIED ? "refused: already applied" : refusal.message === ROLL_TOO_OLD ? "refused: too old" : "refused: other");
    } else if (reached && op.roll !== undefined) {
      // No press lands beside a hit that its sender could see as the room took it, and was not told of.
      const batch = (copy.log.find((l) => l.id === op.roll)!.data as { batch: string }).batch;
      const wrote = table.t.last!.applied.log.flatMap(({ data, copyOf }) => (data?.type === "hp" && copyOf === undefined ? [creatureSeen(copy.tokens, data)] : []));
      const on = op.t === "actor.hp" ? [creatureSeen(copy.tokens, op.target)] : wrote;
      for (const holder of on) assert.deepEqual(hitsOn(copy, batch, holder).filter((id) => !op.landed!.includes(id)), [], `seed ${seed}: a second hit its sender was not told of`);
      if (op.landed!.length > 0) count("go-ahead landed");
      if (op.t === "actor.outcome") {
        assert.ok(!(op.closes ?? []).some((id) => id in table.state.rolls), "an outcome closes its requests");
        count("save landed");
      }
    }
    const answer = lost ? "unknown" : refusal ? "refused" : "taken";
    device.page.answer(i, answer, refusal ?? undefined);
    heardOf(device, i, answer);
    if (lost) count(reached ? "lost, and it landed" : "lost on its way out");
    if (!lost) table.tell();
  };

  for (let step = 0; step < STEPS; step++) {
    const at = `seed ${seed}, step ${step}`;
    now += PRESS_AGAIN_MS + Math.floor(r() * 2_000);
    const device = pick(r, devices);
    const batch = batches.length > 0 ? pick(r, batches.slice(-3)) : null;
    const chip = batch === null ? null : rollChip(diceOf(device.held, batch));
    const x = r();
    if (batch === null || x < 0.06) {
      const by = pick(r, [DM, PAT, PAT]);
      const made = `r${String(seed).padStart(5, "0")}x${String(batches.length).padStart(4, "0")}`.padEnd(16, "0");
      const die = (tokenId?: string) => ({ total: 3, label: "Mace damage, Bludgeoning", type: "bludgeoning" as const, ...(tokenId ? { tokenId } : {}) });
      const who = by === PAT ? pick(r, ["thorn", undefined]) : pick(r, ["g4", undefined]);
      const parts = chance(r, 0.25) ? 2 : 1;
      for (let part = 0; part < parts; part++) table.roll({ by, tag: `t${batches.length}`, batch: made, to: chance(r, 0.85) ? "all" : "dm", rolls: [die(who)], ...(parts > 1 ? { part } : {}) });
      batches.push(made);
    } else if (x < 0.24) {
      // A chip or a toast's button.
      if (!chip) continue;
      const tokenId = pick(r, TOKENS);
      if (!device.held.tokens[tokenId]) continue;
      const holder = device.holder(tokenId);
      const to = { tokenId, holder, name: tokenId };
      const stands = device.stands(batch, holder, null);
      const waits = device.outs.some((o) => o.batch === batch && o.by === "chip");
      const from = device.page.sent.length;
      let filled = false;
      if (device.who.role === "dm" && chance(r, 0.4)) {
        let went = false;
        void applyNow(device.page.env, chip, to).then((words) => (words === null ? went : words !== "") || silent.push(at));
        went = device.page.sent.length > from;
      } else {
        pressChip(device.page.env, chip, to, () => (filled = true), now);
        assert.ok(filled || onItsWay(rollApplied(device.page.applies, chipKey(chip)), holder) || rowOf(device, chipKey(chip)) !== "", `${at}: a press on a chip is on its way, or its row says why not`);
      }
      const sent = device.page.sent.length - from;
      const goes = stands === "free" && !(waits && device.who.role === "dm");
      if (stands === "lost" && !(waits && device.who.role === "dm")) {
        assert.deepEqual([sent, filled], [0, false], `${at}: a lost answer is said first`);
        device.lost.delete(`${batch} ${holder}`);
        count("warned of a lost answer");
      } else if (device.who.role === "player") {
        assert.deepEqual([sent, filled], [0, goes], `${at}: a player's chip fills their entry where the roll is free to land`);
        if (filled) {
          device.entries[0] = { picks: [tokenId], state: fillByUse(startEntry(), chip, device.targets([tokenId])), batch, words: null, out: null, at: 0 };
          count("filled");
        }
      } else {
        assert.equal(sent, goes && !old(device.held, batch) ? 1 : 0, `${at}: ${device.who.memberId}'s chip on ${holder}, which is ${stands}`);
        if (sent) {
          assert.deepEqual((device.page.sent[from]!.op as OpOf<"actor.hp">).landed, [], `${at}: a first press was told of nothing`);
          device.press("chip", batch, [holder], from);
          count("chip");
        }
      }
    } else if (x < 0.32) {
      // Use, or an edit.
      const entry = pick(r, device.entries);
      if (entry.out && chance(r, 0.7)) continue;
      if (entry.out) count("moved on");
      entry.out = entry.words = null;
      if (chip && chance(r, 0.9)) {
        entry.state = fillByUse(entry.state, chip, device.targets(entry.picks));
        entry.batch = batch;
      } else {
        entry.state = editEntry(entry.state, "2");
        entry.batch = null;
      }
    } else if (x < 0.5) {
      const entry = pick(r, device.entries.filter((e) => e.state.text !== "" && !e.out).concat(device.entries.slice(0, 1)));
      const targets = device.targets(entry.picks);
      if (entry.state.text === "" || targets.length === 0) continue;
      const holders = [...new Set(targets.map((t) => t.holder))];
      const from = device.page.sent.length;
      const was = entry.state;
      const next = applyEntry(entry.state, { env: device.page.env, targets, access: "relative", key: entry.picks.join(), at: now, heard: (press, heard) => {
        // The store says why a typed amount was refused, and it has no roll that a lost answer could be read from.
        assert.ok(press.held === null || heard.taken || heard.ask !== null || heard.refusals.length > 0, `${at}: an entry hears whom its rolled amount went to, or why to nobody`);
        entry.state = answerEntry(entry.state, press, heard, now);
      } });
      entry.state = next.state;
      assert.ok(entry.state.waits !== null || entry.state.told !== null || entry.state.error !== null, `${at}: a press on Apply is on its way, or the entry says why not`);
      const sent = device.page.sent.slice(from).map((s) => s.op as OpOf<"actor.hp">);
      if (entry.out) {
        assert.equal(sent.length, 0, `${at}: an entry waits for its answers`);
        continue;
      }
      if (entry.batch === null || entry.words?.old) {
        assert.deepEqual([sent.map((op) => device.holder((op.target as { tokenId: string }).tokenId)), sent.some((op) => op.roll !== undefined)], [entry.words?.old ? holders.filter((h) => entry.words!.old!.includes(h)) : holders, false], `${at}: a typed amount goes to everyone, and one whose roll was too old to those its words were of, with no roll`);
        if (entry.words?.old) count("too old, sent as typed");
        entry.batch = entry.words = null;
        continue;
      }
      if (old(device.held, entry.batch)) {
        assert.deepEqual([sent.length, entry.state.text], [0, was.text], `${at}: too old, and the number stays`);
        // Those the roll is free to land on, with the others named and left out, or else those its words name. One it is on its way to waits.
        const free = holders.filter((h) => device.stands(entry.batch!, h, entry.words) === "free");
        const to = free.length > 0 ? free : holders.filter((h) => device.stands(entry.batch!, h, entry.words) !== "going");
        if (free.length > 0 && free.length < holders.length) count("too old, some left out");
        entry.words = to.length > 0 ? { ids: new Set(), bare: new Set(), old: to } : null;
        assert.deepEqual([...(entry.state.told!.covers?.old ?? [])].sort(), [...to].sort(), `${at}: its words are of those`);
        count("too old");
        continue;
      }
      const to = holders.filter((h) => device.stands(entry.batch!, h, entry.words) === "free");
      assert.deepEqual(sent.map((op) => device.holder((op.target as { tokenId: string }).tokenId)), to, `${at}: an entry sends to whom the roll is free to land on, or its words told of`);
      for (const op of sent) assert.deepEqual([...op.landed!].sort(), hitsOn(device.held, entry.batch, device.holder((op.target as { tokenId: string }).tokenId)).sort(), `${at}: and names exactly the hits it was told of`);
      if (sent.length > 0) {
        if (sent.some((op) => op.landed!.length > 0)) count("entry went ahead");
        entry.words = null;
        entry.out = device.press("entry", entry.batch, to, from);
        assert.equal(entry.state.text, "", `${at}: the field is empty from the press on`);
      } else {
        const named = holders.filter((h) => device.stands(entry.batch!, h, entry.words) !== "going");
        entry.words = named.length > 0 ? device.told(entry.batch, named, entry.words) : null;
        assert.equal(entry.state.told?.covers != null, named.length > 0, `${at}: a go-ahead is offered where there is one to give`);
        count("entry asked");
      }
    } else if (x < 0.62) {
      // A group save, on one of the two DM devices.
      if (device.who.role !== "dm" || !chip) continue;
      if (!device.save || device.save.on.page().phase === "applied" || chance(r, 0.1)) {
        if (device.save?.out) continue;
        device.save?.on.stop();
        const roller = (diceOf(device.held, batch)[0]!.data as { by: string; tag: string });
        const ids = ["g1", "g2", "g3", "thorn"].filter((id) => device.held.tokens[id] && chance(r, 0.6));
        if (ids.length === 0) continue;
        const dice = { view: device.held as unknown as RoomState, you: device.who, srd: { monsters: [], rolls: {} } };
        const asks = chance(r, 0.4) && Object.keys(table.state.rolls).length < 10 ? `ask-${seed}-${step}` : null;
        if (asks) {
          assert.equal(table.take(device.who, { t: "roll.ask", reason: "savePage", request: { id: asks, test: { kind: "save", choices: [{ ability: "dex" }] }, dcShown: true, resultShown: true, targets: [{ characterId: "c-thorn" }] } } as Op), null);
          table.tell();
        }
        const page: Page = {
          ...newPage({ id: `save-${step}`, sceneId: "s1", source: { kind: "selection", tokenIds: ids }, test: { kind: "none" }, dc: null, secret: false, spell: false, switches: { dcShown: false, resultShown: false }, outcome: { damage: "1d8 bludgeoning" } }),
          rows: groupRows(dice, ids, { kind: "none" }, false, new Map()),
          damage: { tag: roller.tag, state: "committed", amounts: [3], ...(roller.by === device.who.memberId ? {} : { imported: true as const, by: roller.by }) },
          requests: asks ? [{ rollId: asks, holders: ["character:c-thorn"], state: "open" }] : [],
        };
        device.save = { on: saveOn(device.page, page), batch, words: null, out: null, answered: null };
      }
      const save = device.save;
      const from = device.page.sent.length;
      const was = save.on.ask();
      if (was === null) save.words = null;
      const open = save.on.page().requests.map((q) => q.rollId).filter((id) => id in device.held.rolls);
      const came = save.on.apply(now);
      if (typeof came !== "string") continue;
      save.answered = null;
      const alive = [...new Set(save.on.page().rows.filter((row) => {
        const t = (device.held as unknown as RoomState).tokens[row.tokenId];
        return t && (("inline" in t.actor ? t.actor.inline : (device.held as unknown as RoomState).characters[t.actor.ref]?.actor)?.life !== "dead");
      }).map((row) => row.holder))];
      if (save.words?.old) {
        assert.ok(came === "sent" && (device.page.sent[from]!.op as OpOf<"actor.outcome">).roll === undefined, `${at}: a save told that its roll is too old sends its amounts with none`);
        save.words = null;
        continue;
      }
      if (old(device.held, save.batch)) {
        assert.equal(came, "asked", at);
        save.words = { ids: new Set(), bare: new Set(), old: [] };
        continue;
      }
      const left = alive.filter((h) => device.stands(save.batch, h, save.words) !== "free");
      assert.equal(came, left.length === 0 ? "sent" : "asked", `${at}: a save goes whole, where every creature it hits is free or was told of (${left.join()})`);
      if (came === "asked") {
        const named = left.filter((h) => device.stands(save.batch, h, save.words) !== "going");
        assert.equal(save.on.ask()!.told !== null, named.length > 0);
        save.words = named.length > 0 ? device.told(save.batch, named, save.words, save.words) : null;
        count("save asked");
        continue;
      }
      const op = device.page.sent[from]!.op as OpOf<"actor.outcome">;
      assert.deepEqual([...op.landed!].sort(), alive.flatMap((h) => hitsOn(device.held, save.batch, h)).sort(), `${at}: a save names exactly the hits its words told of`);
      assert.deepEqual([...(op.closes ?? [])].sort(), open.sort(), `${at}: and closes the requests the room has open`);
      if (op.landed!.length > 0) count("save went ahead");
      save.words = null;
      save.out = device.press("save", save.batch, alive, from);
    } else if (x < 0.78) deliver(device);
    else if (x < 0.81) {
      // The connection drops: nothing on its way is ever answered.
      while (device.page.sent.some((s) => s.waits)) deliver(device, true);
      device.page.away = false;
      await new Promise((resolve) => setImmediate(resolve));
      table.tell();
    } else if (x < 0.84) {
      if (chance(r, 0.6) || device.page.sent.some((s) => s.waits)) device.page.away = !device.page.away;
      else {
        device.reset();
        count("reload");
      }
      device.page.hear();
    } else if (x < 0.9) {
      const who = pick(r, [DM, DM2]);
      if ((chance(r, 0.65) ? table.undo(who) : table.redo(who)) === "ok") count("undone or redone");
    } else if (x < 0.93) {
      const id = pick(r, [...MONSTERS, "cloak"]);
      const patch = id === "cloak" ? { nameHidden: chance(r, 0.5) } : { visibility: chance(r, 0.6) ? "all" : "dm" };
      assert.equal(table.take(DM, { t: "token.update", tokenId: id, patch } as Op), null);
      table.tell();
    } else if (x < 0.94) {
      table.set((state) => ({ ...state, tokens: { ...state.tokens, g3: { ...state.tokens.g3!, actor: { inline: actor({ life: "dead", hp: { cur: 0, max: 900, temp: 0 } }) } } } }));
      count("killed");
    } else if (x < 0.95) {
      for (let i = 0; i < 120; i++) assert.equal(table.take(DM, { t: "log.chat", text: `c${i}` } as Op), null);
      table.tell();
      count("full log");
    } else {
      // An older page's press says nothing of what it was told, and lands as it always did.
      const line = pick(r, diceOf(older.held, batch).concat(older.held.log.filter((l) => l.data?.type === "dice").slice(-1)));
      const tokenId = pick(r, TOKENS);
      if (!line || !older.held.tokens[tokenId]) continue;
      if (table.take(OLDER, { t: "actor.hp", target: { tokenId }, change: { kind: "damage", amount: 3 }, roll: line.id } as Op) === null) count("older page");
      table.tell();
    }
    for (const d of devices) {
      refusedWords(d);
      d.check(at, batches.slice(-3));
    }
  }
  for (const device of devices) device.save?.on.stop();
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(silent, [], `seed ${seed}: a toast's button says why it sent nothing`);
}

test(`one roll lands on a creature once, over ${SEEDS} random tables of two DM devices, a player and an older page`, async (t) => {
  for (let seed = 1; seed <= SEEDS; seed++) await play(seed).catch((error: Error) => {
    error.message = `seed ${seed}: ${error.message}`;
    throw error;
  });
  t.diagnostic(JSON.stringify(met));
  for (const what of ["chip", "filled", "entry asked", "entry went ahead", "save asked", "save went ahead", "save landed", "go-ahead landed", "refused: already applied", "refused: too old", "too old", "too old, sent as typed", "lost, and it landed", "lost on its way out", "warned of a lost answer", "moved on", "undone or redone", "reload", "killed", "full log", "older page"]) assert.ok((met[what] ?? 0) >= Math.min(SEEDS, 20) / 4, `${what} came up ${met[what] ?? 0} times`);
});
