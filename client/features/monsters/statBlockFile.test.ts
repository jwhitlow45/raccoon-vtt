import assert from "node:assert/strict";
import { describe, test } from "node:test";
import fc from "fast-check";
import { STAT_BLOCK_FILE_BYTES, STAT_BLOCK_FILE_FORMAT, STAT_BLOCK_FILE_VERSION } from "#core/rules/dnd5e/statBlockFile.ts";
import { STAT_BLOCK_SCHEMA_VERSION } from "#core/rules/dnd5e/statBlock.ts";
import { sampleStatBlock } from "#core/testing/statBlock.ts";
import type { StatBlock } from "#shared/model.ts";
import { holds } from "#shared/propertyTestutil.ts";
import { emptyStatBlock } from "#shared/statBlock.ts";
import { markSent, openSave, planSave, answerSave, saveHeld, type BlockSave } from "./blockSave.ts";
import {
  DRAG_EVENTS,
  dropRead,
  fieldLines,
  finishRead,
  guardDrops,
  LEAVE_MS,
  NO_READS,
  ONE_FILE,
  outcomeOf,
  readable,
  readFile,
  saveWaits,
  sizeText,
  startRead,
  type DragLike,
  type DropClock,
  type DropWindow,
  type FileLike,
  type FileOutcome,
  type ReadGate,
  type Reads,
} from "./statBlockFile.ts";

const encoder = new TextEncoder();
/** Written out, not imported, so a change to the words fails here. */
const FIELDS_TEXT = "Its stat block has lines this app cannot take:";

/** A whole file around core's sample block, with what `over` replaces. */
function envelope(over: Record<string, unknown> = {}): Record<string, unknown> {
  return { format: STAT_BLOCK_FILE_FORMAT, version: STAT_BLOCK_FILE_VERSION, system: "dnd5e", schemaVersion: STAT_BLOCK_SCHEMA_VERSION, statBlock: sampleStatBlock(), ...over };
}

/** A file the test hands the read, counting the reads of its bytes. */
function fileOf(content: string | Uint8Array, size?: number): FileLike & { reads: number } {
  const bytes = typeof content === "string" ? encoder.encode(content) : content;
  const file = {
    size: size ?? bytes.byteLength,
    reads: 0,
    arrayBuffer: async () => {
      file.reads++;
      return bytes.slice().buffer;
    },
  };
  return file;
}

const lines = (outcome: FileOutcome) => (outcome.kind === "refused" ? outcome.lines : [outcome.text, ...(outcome.srd ? [outcome.srd] : [])]);
const readText = async (text: string) => lines(await readFile(fileOf(text)));

describe("a stat block file's words (docs/design/design-v1-stat-block-file.md 2.2)", () => {
  test("a whole file fills every field but the image, with its read-back, and an SRD mark adds its line", async () => {
    const outcome = await readFile(fileOf(JSON.stringify(envelope())));
    assert.equal(outcome.kind, "read");
    assert.deepEqual(outcome.kind === "read" && outcome.block, sampleStatBlock());
    assert.deepEqual(lines(outcome), ["Read Hedge Raccoon from the file. Check every field below before you save."]);
    for (const version of ["5.2.1", "5.1"]) {
      assert.deepEqual(await readText(JSON.stringify(envelope({ srd: { version, id: "goblin-warrior" } }))), [
        "Read Hedge Raccoon from the file. Check every field below before you save.",
        `The file marks it as a creature from the SRD ${version}.`,
      ]);
    }
  });

  test("each of the reader's refusals, through core's real reader, has its own line", async () => {
    const block = sampleStatBlock();
    const cases: Array<[string, string | Uint8Array]> = [
      ["The file is empty.", ""],
      ["It is not a stat block file.", new Uint8Array([0x7b, 0xff, 0x7d])],
      ["It is not a stat block file, or its JSON is broken.", '{"format": "raccoon-stat-block",'],
      ["It is not a stat block file.", JSON.stringify({ format: "other" })],
      ["It is not a stat block file.", JSON.stringify(envelope({ statBlock: null }))],
      ["It was saved in a newer format than this app reads. An update to the app may read it.", JSON.stringify(envelope({ version: 2 }))],
      ["It was saved in a newer format than this app reads. An update to the app may read it.", JSON.stringify(envelope({ schemaVersion: STAT_BLOCK_SCHEMA_VERSION + 1 }))],
      ["It holds a stat block for another game. This app reads D&D 5e stat blocks.", JSON.stringify(envelope({ system: "pf2e" }))],
      ["Its text holds half a character, which a stat block cannot hold.", JSON.stringify(envelope({ statBlock: { ...block, name: "Hedge\ud800" } }))],
      ["Its SRD mark is not one this app can read.", JSON.stringify(envelope({ srd: { version: "5.0", id: "goblin" } }))],
      ["It holds fields a stat block file does not have.", JSON.stringify(envelope({ statBlock: { ...block, defaultImage: { icon: "lorc/goblin-head", color: "#336699" } } }))],
    ];
    for (const [line, content] of cases) {
      assert.deepEqual(lines(await readFile(fileOf(content))), [line], typeof content === "string" ? content.slice(0, 80) : "bytes");
    }
  });

  test("the reader's tooBig, from bytes longer than the file said, words the bytes it read", () => {
    assert.deepEqual(lines(outcomeOf({ ok: false, problem: "tooBig" }, 66_560)), ["The file is 65 KiB, and a stat block file is at most 64 KiB."]);
  });

  test("a file the browser cannot hand over asks to try again", async () => {
    const lost: FileLike = { size: 10, arrayBuffer: () => Promise.reject(new Error("NotReadableError")) };
    assert.deepEqual(lines(await readFile(lost)), ["The file could not be opened. Try again."]);
  });

  test("a read that throws after the browser handed the bytes over asks to try again too, and never rejects", async () => {
    const bytes = encoder.encode(JSON.stringify(envelope())).slice().buffer;
    // Bytes whose length cannot be read, standing in for anything that throws past the browser's read.
    Object.defineProperty(bytes, "byteLength", {
      get() {
        throw new Error("detached");
      },
    });
    const odd: FileLike = { size: 10, arrayBuffer: async () => bytes };
    assert.deepEqual(lines(await readFile(odd)), ["The file could not be opened. Try again."]);
  });

  test("a file's size in KiB rounded up, and in MiB past 1,024 KiB", () => {
    assert.equal(sizeText(66_560), "65 KiB");
    assert.equal(sizeText(65_537), "65 KiB");
    assert.equal(sizeText(921_600), "900 KiB");
    assert.equal(sizeText(1_048_576), "1,024 KiB");
    assert.equal(sizeText(1_048_577), "1.0 MiB");
    assert.equal(sizeText(50 * 1024 * 1024), "50.0 MiB");
  });

  test("a file over 64 KiB is refused by its size, and none of its bytes is read", async () => {
    for (const [size, words] of [
      [66_560, "65 KiB"],
      [921_600, "900 KiB"],
      [50 * 1024 * 1024, "50.0 MiB"],
      [STAT_BLOCK_FILE_BYTES + 1, "65 KiB"],
    ] as const) {
      const file = fileOf(JSON.stringify(envelope()), size);
      assert.deepEqual(lines(await readFile(file)), [`The file is ${words}, and a stat block file is at most 64 KiB.`]);
      assert.equal(file.reads, 0, `${size} bytes: arrayBuffer never called`);
    }
    const full = JSON.stringify(envelope());
    const atCap = fileOf(full + " ".repeat(STAT_BLOCK_FILE_BYTES - encoder.encode(full).byteLength));
    assert.equal(atCap.size, STAT_BLOCK_FILE_BYTES);
    assert.equal((await readFile(atCap)).kind, "read", "exactly 64 KiB is read");
    assert.equal(atCap.reads, 1);
  });
});

describe("a refused block's field lines", () => {
  test("a missing name, a name of the wrong kind and a null name, through core's real reader, by the editor's name for the field", async () => {
    const missing: Record<string, unknown> = sampleStatBlock();
    delete missing.name;
    assert.deepEqual(await readText(JSON.stringify(envelope({ statBlock: missing }))), [FIELDS_TEXT, "Name is missing."]);
    assert.deepEqual(await readText(JSON.stringify(envelope({ statBlock: { ...sampleStatBlock(), name: 7 } }))), [FIELDS_TEXT, "Name holds the wrong kind of value."]);
    assert.deepEqual(await readText(JSON.stringify(envelope({ statBlock: { ...sampleStatBlock(), name: null } }))), [FIELDS_TEXT, "Name holds the wrong kind of value."]);
  });

  test("a choice outside its list, and issueText's words for the rest, deeper paths included", async () => {
    const block = sampleStatBlock();
    const text = await readText(
      JSON.stringify(
        envelope({
          statBlock: { ...block, size: "colossal", cr: "99", ac: 101, abilities: { ...block.abilities, dex: { score: 14 } }, actions: [{ name: "Bite", text: "a\u0000b" }] },
        }),
      ),
    );
    assert.deepEqual(text, [
      FIELDS_TEXT,
      "Size is not one of the choices it can take.",
      "AC is too high (at most 100).",
      "Ability scores, DEX, save is missing.",
      "CR is not a challenge rating.",
      "Actions, entry 1, text has a line break or a hidden character it cannot hold.",
    ]);
  });

  test("five lines show from a real file, and the lines left are counted", async () => {
    const block = sampleStatBlock();
    // Eleven distinct lines: seven fields of the wrong kind, and two entries in each of two sections.
    const bad = { ...block, type: 7, alignment: 7, speed: 7, skills: 7, senses: 7, languages: 7, gear: 7, traits: [7, 7], actions: [{ name: 7, text: "" }, { name: 7, text: "" }] };
    assert.deepEqual(await readText(JSON.stringify(envelope({ statBlock: bad }))), [
      FIELDS_TEXT,
      "Type holds the wrong kind of value.",
      "Alignment holds the wrong kind of value.",
      "Speed holds the wrong kind of value.",
      "Skills holds the wrong kind of value.",
      "Gear holds the wrong kind of value.",
      "And 6 more.",
    ]);
    const exactly = await readText(JSON.stringify(envelope({ statBlock: { ...block, type: 7, alignment: 7, speed: 7, skills: 7, gear: 7 } })));
    assert.equal(exactly.length, 6, "five lines and no And 0 more");
  });

  test("repeated words count once, among the five shown and among those left", () => {
    const wrong = (field: string) => ({ code: "invalid_type", path: ["statBlock", field], message: "Invalid input", input: 7 });
    const issues = ["type", "type", "alignment", "speed", "skills", "gear", "senses", "senses", "languages"].map(wrong);
    assert.deepEqual(lines(outcomeOf({ ok: false, problem: "fields", issues: issues as never }, 10)), [
      FIELDS_TEXT,
      "Type holds the wrong kind of value.",
      "Alignment holds the wrong kind of value.",
      "Speed holds the wrong kind of value.",
      "Skills holds the wrong kind of value.",
      "Gear holds the wrong kind of value.",
      "And 2 more.",
    ]);
  });

  test("only issues under statBlock that name a field are worded, with statBlock cut", () => {
    const issue = (path: PropertyKey[], code = "invalid_type", input?: unknown) => ({ code, path, message: "Invalid input", input });
    assert.deepEqual(fieldLines([issue([]), issue(["statBlock"]), issue(["srd", "id"]), issue(["name"]), issue(["statBlock", "name"], "invalid_type", 7)]), ["Name holds the wrong kind of value."]);
    assert.deepEqual(fieldLines([issue(["statBlock", "hp", "formula"])]), ["HP, Hit Point Dice is missing."]);
    assert.deepEqual(outcomeOf({ ok: false, problem: "fields", issues: [] }, 10), { kind: "refused", lines: ["It is not a stat block file."] });
  });

  test("an issue's refused value never reaches the words, even one nested far down", () => {
    let deep: unknown = "secret";
    for (let i = 0; i < 32_000; i++) deep = [deep];
    const words = fieldLines([{ code: "invalid_type", path: ["statBlock", "traits"], message: "Invalid input", input: deep }]);
    assert.deepEqual(words, ["Traits holds the wrong kind of value."]);
  });
});

const open: ReadGate = { open: true, held: false, leaving: false, gone: false, preview: false };

/** A promise the test settles when it chooses, as a slow read or a save's late answer. */
function deferred<T>(): { promise: Promise<T>; resolve(value: T): void } {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}

describe("reads and saves never overlap", () => {
  test("a read pending holds Save, which then saves the filled fields", async () => {
    const bytes = deferred<ArrayBuffer>();
    const started = startRead(NO_READS, open);
    assert.ok(started);
    assert.equal(saveWaits(started.reads), true, "Save waits while the read runs");
    assert.equal(startRead(started.reads, open), null, "a second pick is ignored");
    const outcome = readFile({ size: 100, arrayBuffer: () => bytes.promise });
    bytes.resolve(encoder.encode(JSON.stringify(envelope())).slice().buffer);
    assert.equal((await outcome).kind, "read");
    const done = finishRead(started.reads, started.ticket, open);
    assert.equal(done.fill, true);
    assert.equal(saveWaits(done.reads), false, "Save takes a press again");
  });

  test("a companion save pending holds a pick and a drop, and its answer frees them", () => {
    const draft: StatBlock = { ...emptyStatBlock(), name: "Moth Spirit" };
    const planned = planSave(openSave(null), draft, { stored: undefined, snapshots: 1 });
    assert.ok(planned.intent.kind === "create");
    const sent: BlockSave = markSent(planned.save, planned.intent);
    const gate = (save: BlockSave): ReadGate => ({ ...open, held: saveHeld(save) });
    assert.equal(startRead(NO_READS, gate(sent)), null, "a pick waits out the save");
    const win = new FakeWindow();
    const picked: File[] = [];
    let save = sent;
    guardDrops(win, { inside: () => true, takes: () => readable(gate(save)), dragging: () => {}, pick: (f) => picked.push(f), refuse: () => assert.fail("refused") });
    assert.equal(win.fire(dropEvent([new File(["{}"], "a.statblock.json")])).prevented, true);
    assert.deepEqual(picked, [], "a drop waits out the save too, and the browser does not open it");
    save = answerSave(sent, { answer: "taken" }, draft, { stored: draft, snapshots: 1 }, "Bree").save;
    assert.ok(startRead(NO_READS, gate(save)), "once answered, a pick reads");
    win.fire(dropEvent([new File(["{}"], "a.statblock.json")]));
    assert.equal(picked.length, 1);
  });

  test("a read is thrown away when the editor goes to its preview, asks to discard, is gone or is cancelled before it answers", () => {
    for (const change of [{ preview: true }, { leaving: true }, { gone: true }, { held: true }, { open: false }] satisfies Partial<ReadGate>[]) {
      const started = startRead(NO_READS, open);
      assert.ok(started);
      assert.equal(finishRead(started.reads, started.ticket, { ...open, ...change }).fill, false, JSON.stringify(change));
      // Dropped as the editor left, then back where it may read by the time the read answers.
      assert.equal(finishRead(dropRead(started.reads), started.ticket, open).fill, false, `${JSON.stringify(change)}, then back`);
      assert.equal(startRead(started.reads, { ...open, ...change }), null, `no read starts while ${JSON.stringify(change)}`);
    }
  });

  test("an old read's answer never fills, nor ends a newer read", () => {
    const first = startRead(NO_READS, open)!;
    const second = startRead(dropRead(first.reads), open)!;
    const late = finishRead(second.reads, first.ticket, open);
    assert.equal(late.fill, false);
    assert.equal(late.reads.reading, second.ticket);
    assert.equal(finishRead(late.reads, second.ticket, open).fill, true);
  });

  test("randomized: any order of picks, answers, drops and state changes keeps the read rules", () => {
    type Step = { t: "pick" } | { t: "answer"; which: number } | { t: "drop" } | { t: "gate"; key: keyof ReadGate; on: boolean };
    const step: fc.Arbitrary<Step> = fc.oneof(
      fc.constant({ t: "pick" as const }),
      fc.record({ t: fc.constant("answer" as const), which: fc.nat(6) }),
      fc.constant({ t: "drop" as const }),
      fc.record({ t: fc.constant("gate" as const), key: fc.constantFrom<keyof ReadGate>("held", "leaving", "gone", "preview", "open"), on: fc.boolean() }),
    );
    holds(
      fc.property(fc.array(step, { maxLength: 40 }), (steps) => {
        let reads: Reads = NO_READS;
        let gate: ReadGate = open;
        const pending: number[] = [];
        // Tickets whose read the editor left a readable state during, or dropped: none of them may ever fill.
        const spoiled = new Set<number>();
        for (const s of steps) {
          if (s.t === "pick") {
            const started = startRead(reads, gate);
            // Invariant: a read starts only when none runs and the editor may read.
            assert.equal(started !== null, reads.reading === null && readable(gate));
            if (started) {
              reads = started.reads;
              pending.push(started.ticket);
            }
          } else if (s.t === "drop") {
            if (reads.reading !== null) spoiled.add(reads.reading);
            reads = dropRead(reads);
          } else if (s.t === "gate") {
            // A closed editor never opens again.
            gate = { ...gate, [s.key]: s.key === "open" ? s.on && gate.open : s.on };
            // The editor drops the read in progress as it leaves a state that may take one.
            if (!readable(gate) && reads.reading !== null) {
              spoiled.add(reads.reading);
              reads = dropRead(reads);
            }
          } else {
            const ticket = pending.splice(s.which % Math.max(1, pending.length), 1)[0];
            if (ticket === undefined) continue;
            const before = reads.reading;
            const done = finishRead(reads, ticket, gate);
            // Invariant: an answer fills only for the read in progress, never a spoiled one, and only while the editor may read.
            if (done.fill) {
              assert.equal(before, ticket);
              assert.ok(!spoiled.has(ticket));
              assert.ok(readable(gate));
            }
            // Invariant: an answer ends only its own read.
            assert.equal(done.reads.reading, before === ticket ? null : before);
            reads = done.reads;
          }
          // Invariant: Save waits exactly while a read runs, and at most one runs.
          assert.equal(saveWaits(reads), reads.reading !== null);
          assert.ok(reads.reading === null || reads.reading === reads.last);
        }
      }),
      500,
    );
  });
});

/** A window that keeps its listeners, so a test can fire events at them and count what is left. */
class FakeWindow implements DropWindow {
  readonly listeners = new Map<string, Set<(event: DragLike) => void>>();
  addEventListener(type: string, listener: (event: DragLike) => void): void {
    if (!this.listeners.has(type)) this.listeners.set(type, new Set());
    this.listeners.get(type)!.add(listener);
  }
  removeEventListener(type: string, listener: (event: DragLike) => void): void {
    this.listeners.get(type)?.delete(listener);
  }
  count(): number {
    return [...this.listeners.values()].reduce((n, set) => n + set.size, 0);
  }
  fire(event: Omit<DragLike, "preventDefault">): { prevented: boolean; dropEffect: string | undefined } {
    let prevented = false;
    const e: DragLike = { ...event, preventDefault: () => void (prevented = true) };
    for (const listener of this.listeners.get(event.type) ?? []) listener(e);
    return { prevented, dropEffect: e.dataTransfer?.dropEffect };
  }
}

/** Timers the test runs by hand. */
class FakeClock implements DropClock {
  private now = 0;
  private next = 1;
  private readonly timers = new Map<number, { at: number; run: () => void }>();
  setTimeout(run: () => void, ms: number): unknown {
    const id = this.next++;
    this.timers.set(id, { at: this.now + ms, run });
    return id;
  }
  clearTimeout(timer: unknown): void {
    this.timers.delete(timer as number);
  }
  pending(): number {
    return this.timers.size;
  }
  advance(ms: number): void {
    this.now += ms;
    for (const [id, t] of [...this.timers].sort((a, b) => a[1].at - b[1].at)) {
      if (t.at > this.now || !this.timers.has(id)) continue;
      this.timers.delete(id);
      t.run();
    }
  }
}

const inDialog = { where: "dialog" };
const elsewhere = { where: "another dialog" };

function dragEvent(type: string, files: File[] | null, target: unknown = inDialog, relatedTarget: unknown = null): Omit<DragLike, "preventDefault"> {
  const types = files === null ? ["text/plain"] : ["Files"];
  return { type, target, relatedTarget, dataTransfer: { types, files: files ?? [], dropEffect: "none" } };
}
const dropEvent = (files: File[] | null, target: unknown = inDialog) => dragEvent("drop", files, target);

describe("drops on an open editor", () => {
  function editor(takes = () => true) {
    const seen = { dragging: [] as boolean[], picked: [] as string[], refused: [] as FileOutcome[] };
    const win = new FakeWindow();
    const clock = new FakeClock();
    const remove = guardDrops(win, { inside: (t) => t === inDialog, takes, dragging: (over) => seen.dragging.push(over), pick: (f) => seen.picked.push(f.name), refuse: (o) => seen.refused.push(o) }, clock);
    return { win, seen, remove, clock };
  }
  const goblin = () => new File(["{}"], "goblin.statblock.json");

  test("a file dropped in the editor's dialog is read as a pick, and the browser never opens it", () => {
    const { win, seen } = editor();
    assert.deepEqual(win.fire(dragEvent("dragover", [])), { prevented: true, dropEffect: "copy" }, "a drag over the dialog offers the drop");
    assert.deepEqual(win.fire(dropEvent([goblin()])), { prevented: true, dropEffect: "none" });
    assert.deepEqual(seen.picked, ["goblin.statblock.json"]);
    assert.deepEqual(seen.dragging, [true, false], "the outline shows while dragged over, and clears on the drop");
  });

  test("a file dropped in another dialog, or while the editor may not read, is stopped and ignored", () => {
    const outside = editor();
    assert.deepEqual(outside.win.fire(dragEvent("dragover", [], elsewhere)), { prevented: true, dropEffect: "none" });
    assert.equal(outside.win.fire(dropEvent([goblin()], elsewhere)).prevented, true);
    assert.equal(outside.win.fire(dropEvent([goblin(), goblin()], elsewhere)).prevented, true);
    assert.deepEqual([outside.seen.picked, outside.seen.refused], [[], []]);
    assert.deepEqual(outside.seen.dragging, [false, false, false]);
    const held = editor(() => false);
    assert.equal(held.win.fire(dropEvent([goblin()])).prevented, true);
    assert.deepEqual([held.seen.picked, held.seen.refused], [[], []]);
  });

  test("two or more files dropped are refused whole: drop one file at a time", () => {
    const { win, seen } = editor();
    win.fire(dropEvent([goblin(), new File(["{}"], "wolf.statblock.json")]));
    assert.deepEqual(seen.picked, []);
    assert.deepEqual(seen.refused, [ONE_FILE]);
    assert.deepEqual(lines(ONE_FILE), ["Drop one file at a time."]);
  });

  test("a drag holding no files, such as text into a field, passes untouched", () => {
    const { win, seen } = editor();
    for (const type of ["dragenter", "dragover", "drop"]) assert.deepEqual(win.fire(dragEvent(type, null)), { prevented: false, dropEffect: "none" }, type);
    assert.deepEqual([seen.picked, seen.dragging], [[], []]);
  });

  test("the outline clears on dragend at once, and on leaving the window once no drag event follows for 100 ms", () => {
    const { win, seen, clock } = editor();
    win.fire(dragEvent("dragenter", []));
    win.fire(dragEvent("dragleave", [], inDialog, { where: "a field" }));
    clock.advance(LEAVE_MS * 2);
    assert.deepEqual(seen.dragging, [true], "a leave into another part of the page keeps it");
    win.fire(dragEvent("dragleave", [], inDialog, null));
    clock.advance(LEAVE_MS - 1);
    assert.deepEqual(seen.dragging, [true], "not yet");
    clock.advance(1);
    assert.deepEqual(seen.dragging, [true, false], "nothing followed the leave: the drag left the window");
    win.fire(dragEvent("dragenter", []));
    win.fire(dragEvent("dragleave", [], inDialog, null));
    win.fire(dragEvent("dragend", []));
    assert.deepEqual(seen.dragging, [true, false, true, false], "dragend clears it at once");
    clock.advance(LEAVE_MS);
    assert.deepEqual(seen.dragging, [true, false, true, false], "and the leave before it clears nothing more");
  });

  test("a leave with no related target that a drag event follows within 100 ms, as Safari sends between the editor's parts, keeps the outline", () => {
    const { win, seen, clock } = editor();
    win.fire(dragEvent("dragenter", []));
    for (const next of ["dragenter", "dragover"]) {
      win.fire(dragEvent("dragleave", [], inDialog, null));
      clock.advance(LEAVE_MS - 10);
      win.fire(dragEvent(next, []));
      clock.advance(LEAVE_MS * 3);
    }
    assert.deepEqual(seen.dragging, [true, true, true], "the outline never cleared");
    // Two leaves in a row: the outline clears 100 ms after the last.
    win.fire(dragEvent("dragleave", [], inDialog, null));
    clock.advance(LEAVE_MS - 10);
    win.fire(dragEvent("dragleave", [], inDialog, null));
    clock.advance(LEAVE_MS - 10);
    assert.deepEqual(seen.dragging, [true, true, true]);
    clock.advance(10);
    assert.deepEqual(seen.dragging, [true, true, true, false]);
  });

  test("a drop within 100 ms of a leave reads, and the leave clears nothing after it", () => {
    const { win, seen, clock } = editor();
    win.fire(dragEvent("dragenter", []));
    win.fire(dragEvent("dragleave", [], inDialog, null));
    win.fire(dropEvent([goblin()]));
    assert.deepEqual(seen.picked, ["goblin.statblock.json"]);
    assert.deepEqual(seen.dragging, [true, false]);
    assert.equal(clock.pending(), 0);
  });

  test("closing the editor leaves no listener on the window, and no leave waiting to clear the outline", () => {
    const { win, remove, seen, clock } = editor();
    assert.equal(win.count(), DRAG_EVENTS.length);
    win.fire(dragEvent("dragenter", []));
    win.fire(dragEvent("dragleave", [], inDialog, null));
    remove();
    assert.equal(win.count(), 0);
    assert.equal(clock.pending(), 0);
    clock.advance(LEAVE_MS);
    assert.deepEqual(seen.dragging, [true], "an editor gone sets nothing");
  });
});
