import assert from "node:assert/strict";
import { describe, test } from "node:test";
import fc from "fast-check";
import { STRIP_FACES_FEW, STRIP_NAME_MIN_PX, STRIP_NAME_PX, STRIP_NAME_YOURS_PX } from "../features/encounter/band.ts";
import { barGaps, fitKey, fitStep, fullscreenOnBar, nameSteps, ROOMY_STEPS, ROOM_NAME_PX, roomyBar, sameRecord, shapeOf, stepsFor, WIDE_STEPS, WORD_STEPS, type BarContent, type BarShape, type BarStep, type FitMeasure, type FitRecord } from "./topBarFit.ts";
import { FLOOR_NAME_MAX_PX } from "../features/floors/bar.ts";

/*
 * The top bar's give-way (docs/design/design-v1-qol.md 4, C6 and The give-way): after
 * any run of content changes and widths, the bar shows what a page opened
 * now shows for the same content and width. The row here is a model of
 * TopBar's flex row in whole layout px. Search and Now playing are
 * modelled by their forms' widths, as features/search/SearchSheet.tsx
 * (BAR_FIELD_PX and its 44 px icon) and features/sound/mini/NowChip.tsx
 * draw them, and the speaker by its 44 px (features/sound/device/Speaker.tsx).
 */

/** The widths a bar's words and parts take, which the content's `words` stand for. */
type Words = {
  room: number;
  youName: number;
  clock: number;
  phase: number;
  turnName: number;
  nowPlaying: number;
  timer: number;
  /** The shown floor's name on Floor (features/floors/FloorButton.tsx), before its cap. */
  floor?: number;
};

type Bar = { content: BarContent; words: Words; fight: boolean };

/** What a player's chip draws besides its name, and the least a name may be cut to (a letter and its ellipsis, about 1.5 em at 13 px). */
const CHIP_CHROME = 36;
const LETTER_AND_ELLIPSIS = 20;

/** Find my token, View and Fit the map with their words beside the icon (RoomChrome.tsx IconButton), at 14 px. */
const WORDS_PX = { find: 130, view: 98, fit: 110 };

/** What a drawn row's gaps take, with what the room's name keeps besides at its sides. */
function gapsOf(c: BarContent, shape: BarShape, parts: number): number {
  const { gap, beforeName, afterName } = barGaps({ phone: c.phone, tight: shape.tight });
  return gap * (parts - 1) + beforeName + afterName;
}

/** The row as TopBar draws `shape`: its parts' widths, those that shrink with their least, and the turn chip's name as drawn. */
function drawn(bar: Bar, shape: BarShape): { parts: { w: number; min: number }[]; name: number | null } {
  const { content: c, words } = bar;
  const dm = c.role === "dm";
  const fixed = (w: number) => ({ w, min: w });
  const parts = [fixed(10), { w: words.room, min: Math.min(words.room, 40) }];
  const stripInRow = c.strip === "bar" || (c.strip === "movable" && !shape.band);
  if (dm) parts.push(fixed(shape.eye ? (shape.eyeSlim ? 32 : 40) : shape.dmDot ? 32 : 72));
  else if (c.role === "player") {
    // A phone's player chip keeps its dot while the strip is in the row (Room.tsx chipDot).
    const dot = shape.chipDot || (c.phone ? stripInRow : c.words[2]!.endsWith("true"));
    parts.push(dot ? fixed(32) : { w: words.youName, min: 32 });
  }
  if (shape.blackout) parts.push(fixed(149));
  if (shape.search === "field") parts.push(fixed(240));
  if (shape.search === "icon") parts.push(fixed(44));
  parts.push(fixed(0));
  if (shape.nowPlaying === "full") parts.push(fixed(words.nowPlaying));
  if (shape.nowPlaying === "compact") parts.push(fixed(44));
  if (shape.volume) parts.push(fixed(44));
  if (shape.clock) parts.push(fixed(words.clock));
  if (dm) parts.push(fixed(shape.redo ? 88 : 44));
  if (shape.phase) parts.push(fixed(words.phase));
  let name: number | null = null;
  if (stripInRow) {
    const yours = c.yourTurn;
    const cap = Math.min(yours ? STRIP_NAME_YOURS_PX : STRIP_NAME_PX, shape.nameCap ?? Infinity);
    name = shape.nameCap === 0 ? null : Math.min(words.turnName, cap);
    const timer = c.timerOver ? (shape.timerShort ? 40 : 104) : words.timer;
    const faces = shape.faces > 0 ? shape.faces * 22 + (shape.faces - 1) * 6 : 0;
    const inside = [20, 26, name ?? 0, yours && shape.yourTurn ? 70 : 0, timer, faces].filter((w) => w > 0);
    const chip = 24 + inside.reduce((a, b) => a + b, 0) + 6 * (inside.length - 1) + (shape.turnArrow ? 6 + 16 : 0);
    parts.push(fixed(chip + 8 + (dm ? 72 : yours ? 91 : 0)));
  }
  if (c.find) parts.push(fixed(shape.findWords ? WORDS_PX.find : 44));
  // Floor: its icon and the floor's name up to FLOOR_NAME_MAX_PX, inside 8 px each side, or the 44 px icon.
  if (shape.floor === "name") parts.push(fixed(16 + 20 + 6 + Math.min(words.floor ?? 0, FLOOR_NAME_MAX_PX) + (shape.floorArrow ? 6 + 16 : 0)));
  if (shape.floor === "icon") parts.push(fixed(44));
  if (c.view && !shape.viewFold) parts.push(fixed(shape.viewWords ? WORDS_PX.view : 44));
  if (c.fit) parts.push(fixed(shape.fitWords ? WORDS_PX.fit : 44));
  if (shape.fullscreen) parts.push(fixed(44));
  // Chat's button, which no step takes.
  parts.push(fixed(44));
  return { parts, name };
}

/**
 * What the row overflows its width by, after its shrinking parts have
 * shrunk as far as they go, and what it cuts off the room's name, and off
 * the player's chip. The chip shrinks only once the room name is down to its
 * few letters. As TopBar does, it measures the room's name on a roomy bar
 * and from 900 px up, not on any other phone's, where only a DM's bar asks
 * whether it is short.
 */
function measure(bar: Bar, shape: BarShape, width: number): FitMeasure {
  const { parts, name } = drawn(bar, shape);
  const gaps = gapsOf(bar.content, shape, parts.length);
  const natural = parts.reduce((a, p) => a + p.w, 0) + gaps;
  const least = parts.reduce((a, p) => a + p.min, 0) + gaps;
  const [, room, chip] = parts;
  const lacks = Math.max(0, natural - width);
  const player = bar.content.role === "player" && chip !== undefined;
  const roomCut = Math.min(room!.w - room!.min, lacks);
  const chipCut = player ? Math.max(0, Math.min(chip.w - chip.min, lacks - roomCut)) : 0;
  // The chip's name is what its drawn width leaves after its dot, gaps and caret.
  const chipRoom = chip ? chip.w - chipCut - CHIP_CHROME : 0;
  const chipSliver = chipCut > 0 && chipRoom < LETTER_AND_ELLIPSIS;
  const nameCut = bar.content.roomy || !bar.content.phone ? roomCut : 0;
  const nameShort = bar.content.phone && bar.content.role === "dm" && roomCut > 0 && room!.w - roomCut < ROOM_NAME_PX;
  return { width, overflow: natural <= width ? 0 : Math.max(0, least - width), name, chipCut, chipSliver, nameCut, nameShort };
}

/** Measures and steps until the record stops changing, as TopBar's layout effects do, and how many renders that took. */
function settle(bar: Bar, width: number, start: FitRecord | null): { record: FitRecord | null; shape: BarShape; renders: number } {
  const key = fitKey(bar.content);
  const steps = stepsFor(bar.content);
  let record = start;
  for (let renders = 1; renders < 60; renders++) {
    const m = measure(bar, shapeOf(bar.content, key, record), width);
    const next = fitStep(record, key, m, steps, nameSteps(bar.content));
    if (sameRecord(next, record)) return { record, shape: shapeOf(bar.content, key, record), renders };
    record = next;
  }
  throw new Error("the bar never settled");
}

const words: fc.Arbitrary<Words> = fc.record({
  room: fc.integer({ min: 40, max: 360 }),
  youName: fc.integer({ min: 40, max: 160 }),
  clock: fc.integer({ min: 100, max: 160 }),
  phase: fc.integer({ min: 100, max: 220 }),
  turnName: fc.integer({ min: 20, max: 260 }),
  nowPlaying: fc.integer({ min: 140, max: 250 }),
  timer: fc.integer({ min: 30, max: 48 }),
  floor: fc.integer({ min: 30, max: 220 }),
});

/** A bar's content as TopBar builds it, Search and Now playing among the parts. */
const bars: fc.Arbitrary<Bar> = fc
  .record({
    phone: fc.boolean(),
    landscape: fc.boolean(),
    tall: fc.boolean(),
    role: fc.constantFrom<"dm" | "player">("dm", "player"),
    search: fc.boolean(),
    nowPlaying: fc.boolean(),
    // Off only in View as a player, whose bar has no speaker.
    speaker: fc.boolean(),
    clock: fc.boolean(),
    blackout: fc.boolean(),
    fullscreen: fc.boolean(),
    phase: fc.boolean(),
    iso: fc.boolean(),
    canFit: fc.boolean(),
    floors: fc.boolean(),
    fight: fc.boolean(),
    faces: fc.integer({ min: 0, max: 5 }),
    timer: fc.constantFrom("none", "running", "over"),
    yours: fc.boolean(),
    chipDot: fc.boolean(),
    words,
  })
  .map((r): Bar => {
    const dm = r.role === "dm";
    const shown: Words = { ...r.words, timer: r.timer === "running" ? r.words.timer : 0 };
    const strip = !r.fight ? "none" : !r.phone ? "bar" : r.landscape ? "movable" : "none";
    const roomy = r.phone && r.landscape && r.tall;
    const content: BarContent = {
      phone: r.phone,
      roomy,
      role: r.role,
      search: r.search,
      nowPlaying: dm && r.nowPlaying,
      clock: !r.phone && r.clock,
      blackout: dm && r.blackout,
      fullscreen: (!r.phone || roomy) && r.fullscreen,
      phase: !r.phone && dm && r.phase,
      find: r.canFit && !dm,
      view: r.iso && r.canFit,
      fit: r.canFit,
      volume: r.speaker,
      floor: r.canFit && r.floors,
      strip,
      faces: strip !== "none" && dm ? r.faces : 0,
      timerOver: strip !== "none" && r.timer === "over",
      yourTurn: strip !== "none" && !dm && r.yours,
      // What the words' widths stand for, as RoomTopBar.tsx keys them: any change to one is new content.
      words: [JSON.stringify(shown), String(r.canFit), dm ? "" : `you:${r.phone ? "" : r.chipDot}`],
    };
    return { content, words: shown, fight: r.fight };
  });

/** The steps the room's own name takes: a roomy bar's band and Full screen, and a wide bar's words. */
const forRoomName = (step: BarStep) => ([...ROOMY_STEPS, ...WORD_STEPS] as readonly BarStep[]).includes(step);

/** The row's width in layout px: a phone's whole window, or a computer's map beside the side panel. */
const widthFor = (bar: Bar) => (bar.content.phone ? fc.integer({ min: 240, max: 899 }) : fc.integer({ min: 380, max: 1500 }));

/** A run of bars and widths: each event changes the content, the width, or both. */
const runs = fc.array(fc.tuple(bars, fc.integer({ min: 240, max: 1500 }), fc.constantFrom("content", "width", "both")), { minLength: 1, maxLength: 12 });

describe("the top bar's give-way (topBarFit)", () => {
  test("after any run of content changes and widths, the bar shows what a fresh page shows", () => {
    fc.assert(
      fc.property(bars, runs, (first, events) => {
        let bar = first;
        let width = bar.content.phone ? 390 : 1080;
        let record = settle(bar, width, null).record;
        for (const [next, w, what] of events) {
          // A phone stays a phone and a computer a computer within a run's widths, as the layout width decides both.
          if (what !== "width") bar = next;
          if (what !== "content") width = w;
          width = bar.content.phone ? Math.min(899, Math.max(240, width)) : Math.max(380, width);
          const now = settle(bar, width, record);
          const fresh = settle(bar, width, null);
          assert.deepEqual(now.shape, fresh.shape);
          // React stops a page past 50 renders in a row: the steps and a start over stay well under that.
          assert.ok(now.renders <= stepsFor(bar.content).length + 4, `${now.renders} renders`);
          record = now.record;
        }
      }),
      { numRuns: 2000 },
    );
  });

  // React stops a component that renders again in its layout effects at 50: the whole room page died on a turn with "9+" on Chat (LP122B-BAR-1).
  test("something that sticks out whatever gives way ends the fit within a few passes", () => {
    fc.assert(
      fc.property(
        bars.chain((bar) => fc.tuple(fc.constant(bar), widthFor(bar))),
        fc.integer({ min: 1, max: 9 }),
        ([bar, width], out) => {
          const key = fitKey(bar.content);
          const steps = stepsFor(bar.content);
          let record: ReturnType<typeof fitStep> | null = null;
          for (let pass = 0; ; pass++) {
            const m = measure(bar, shapeOf(bar.content, key, record), width);
            const next = fitStep(record, key, { ...m, overflow: Math.max(0, m.overflow) + out }, steps, nameSteps(bar.content));
            if (sameRecord(next, record)) break;
            record = next;
            assert.ok(pass <= steps.length + 3, `still at it after ${pass} passes with ${steps.length} steps`);
          }
        },
      ),
      { numRuns: 2000 },
    );
  });

  test("the bar takes the fewest steps that fit, in order, and keeps Search from 900 px up", () => {
    fc.assert(
      fc.property(
        bars.chain((bar) => fc.tuple(fc.constant(bar), widthFor(bar))),
        ([bar, width]) => {
          const key = fitKey(bar.content);
          const steps = stepsFor(bar.content);
          const { record, shape } = settle(bar, width, null);
          const taken = record?.taken ?? 0;
          const m = measure(bar, shape, width);
          assert.ok(m.overflow <= 0 || taken === steps.length, `overflows ${m.overflow} with ${taken} of ${steps.length} steps`);
          if (taken > 0 && steps[taken - 1] !== "turnName") {
            const fewer = { ...record!, taken: taken - 1, nameCap: steps.slice(0, taken - 1).includes("turnName") ? record!.nameCap : null };
            const less = measure(bar, shapeOf(bar.content, key, fewer), width);
            // A cut name takes some steps too (nameNeedsStep): a player's own name Search's move and the tight gaps, on a roomy bar that name and the room's the band and Full screen's leaving, from 900 px up either the words beside icons, and on a DM's phone a short room name the steps up to View's.
            const last = steps[taken - 1]!;
            const forName = ((less.chipCut ?? 0) > 0 && nameSteps(bar.content).includes(last)) || ((less.nameCut ?? 0) > 0 && forRoomName(last)) || (less.nameShort === true && nameSteps(bar.content).includes(last));
            assert.ok(less.overflow > 0 || forName, `fits with one step fewer than ${steps[taken - 1]}`);
          }
          if (!bar.content.phone && bar.content.search) assert.ok(shape.search === "field" || shape.search === "icon");
          // Each step changes what the bar draws, so none costs a render for nothing.
          for (let i = 0; i < steps.length; i++) {
            const before = shapeOf(bar.content, key, { key, width, taken: i, nameCap: null });
            const after = shapeOf(bar.content, key, { key, width, taken: i + 1, nameCap: 50 });
            assert.notDeepEqual(before, after, `${steps[i]} draws nothing new`);
          }
          if (shape.nameCap !== null && shape.nameCap > 0) assert.ok(shape.nameCap >= STRIP_NAME_MIN_PX);
        },
      ),
      { numRuns: 3000 },
    );
  });

  test("the speaker leaves the bar only once every step before it is taken, View and Floor folded first, and while it is on the bar the turn chip keeps its name (docs/design/design-v1-volume.md 3, D-261108-362)", () => {
    fc.assert(
      fc.property(
        bars.chain((bar) => fc.tuple(fc.constant(bar), widthFor(bar))),
        ([bar, width]) => {
          const c = bar.content;
          const steps = stepsFor(c);
          const { record, shape } = settle(bar, width, null);
          const taken = steps.slice(0, record?.taken ?? 0);
          const fold = steps.indexOf("volumeFold");
          if (!c.volume) {
            assert.equal(fold, -1, "no speaker, no step for it");
            assert.equal(shape.volume, false);
            return;
          }
          assert.ok(fold >= 0);
          assert.equal(shape.volume, !taken.includes("volumeFold"), "on the bar unless its step is taken");
          if (!shape.volume) {
            for (const step of steps.slice(0, fold)) assert.ok(taken.includes(step), `${step} before the speaker`);
            // In the bar's own terms, so a step moved past the speaker in either list fails here too.
            if (c.view || c.floor) assert.equal(shape.viewFold, true, "View and Floor fold before the speaker");
            assert.equal(shape.tight, true, "the gaps tighten before the speaker");
            if (c.search) assert.equal(shape.search, c.phone ? "panels" : "icon", "Search gives way before the speaker");
            if (c.role === "dm" && c.nowPlaying) assert.equal(shape.nowPlaying, "off", "Now playing leaves before the speaker");
          } else {
            assert.equal(shape.nameCap, null, "the turn name gives way only after the speaker");
            assert.equal(shape.timerShort, false);
            assert.equal(shape.yourTurn, c.yourTurn);
            assert.equal(shape.eyeSlim, false);
            assert.equal(shape.redo, true, "and Redo last of all");
          }
        },
      ),
      { numRuns: 3000 },
    );
  });

  test("the speaker is on the bar at first, for the DM and players alike, and none is drawn without one", () => {
    const at: BarContent = { phone: false, roomy: false, role: "player", search: true, nowPlaying: false, clock: false, blackout: false, fullscreen: true, phase: false, find: true, view: true, fit: true, volume: true, floor: true, strip: "none", faces: 0, timerOver: false, yourTurn: false, words: [] };
    for (const c of [at, { ...at, role: "dm" as const }, { ...at, phone: true, fullscreen: false }]) {
      const steps = stepsFor(c);
      assert.equal(shapeOf(c, fitKey(c), null).volume, true);
      // Folding takes exactly that step: the record that takes it draws the speaker off, the one before it on.
      const key = fitKey(c);
      const fold = steps.indexOf("volumeFold");
      assert.equal(steps[fold - 1], "viewFold", "right after View");
      assert.equal(shapeOf(c, key, { key, width: 0, taken: fold, nameCap: null }).volume, true);
      assert.equal(shapeOf(c, key, { key, width: 0, taken: fold + 1, nameCap: null }).volume, false);
    }
    const preview = { ...at, volume: false };
    assert.equal(shapeOf(preview, fitKey(preview), null).volume, false, "View as a player draws none");
    assert.ok(!stepsFor(preview).includes("volumeFold"));
  });

  test("on a short landscape phone in a fight the speaker alone never sends the turn strip to the band: the DM chip's dot and Search's move to the Panels field give its 50 px first (D-261108-442)", () => {
    fc.assert(
      fc.property(
        // A roomy bar's strip goes to the band before anything folds.
        bars.filter((b) => b.content.strip === "movable" && !b.content.roomy && b.content.search && b.content.volume),
        fc.integer({ min: 240, max: 899 }),
        (bar, width) => {
          // Only rows that held the strip with nothing given way before the speaker came.
          const without = settle({ ...bar, content: { ...bar.content, volume: false } }, width, null);
          fc.pre((without.record?.taken ?? 0) === 0);
          const { shape } = settle(bar, width, null);
          assert.equal(shape.band, false, "the strip keeps the row");
          assert.equal(shape.volume, true);
        },
      ),
      { numRuns: 3000 },
    );
  });

  test("nor do the 50 px of Chat's button: a short landscape phone's strip whose row had them to spare keeps it (D-261225-567)", () => {
    fc.assert(
      fc.property(
        bars.filter((b) => b.content.strip === "movable" && !b.content.roomy && b.content.search),
        fc.integer({ min: 240, max: 849 }),
        (bar, width) => {
          fc.pre((settle(bar, width + 50, null).record?.taken ?? 0) === 0);
          assert.equal(settle(bar, width, null).shape.band, false);
        },
      ),
      { numRuns: 3000 },
    );
    // 844 x 390 at 130%, a player's row in a fight: what stood in it before the button came still does, with View.
    const at: BarContent = { phone: true, roomy: false, role: "player", search: true, nowPlaying: false, clock: false, blackout: false, fullscreen: false, phase: false, find: true, view: true, fit: true, volume: true, floor: false, strip: "movable", faces: 0, timerOver: false, yourTurn: false, words: [] };
    const words = { room: 324, youName: 24, clock: 0, phase: 0, turnName: 60, nowPlaying: 0, timer: 0 };
    const { shape } = settle({ content: at, words, fight: true }, 633, null);
    assert.deepEqual([shape.band, shape.viewFold], [false, false]);
  });

  test("nor does the turn chip's arrow: a short landscape phone's row that lacks only its 22 px gives it up and nothing else, and the strip never goes to the band with it", () => {
    fc.assert(
      fc.property(
        bars.filter((b) => b.content.strip === "movable" && !b.content.roomy),
        fc.integer({ min: 240, max: 877 }),
        (bar, width) => {
          const { shape } = settle(bar, width, null);
          assert.ok(!(shape.band && shape.turnArrow), "the arrow leaves before the strip does");
          const roomier = settle(bar, width + 22, null);
          fc.pre((roomier.record?.taken ?? 0) === 0);
          assert.deepEqual({ ...shape, turnArrow: true }, roomier.shape);
        },
      ),
      { numRuns: 3000 },
    );
  });

  test("on a phone the player's own name is cut only once Search's move to the Panels field and the tight gaps are taken, and View, Floor and the speaker never fold for it (LP4-REGRESS-5, D-261108-443)", () => {
    fc.assert(
      fc.property(
        bars.filter((b) => b.content.phone && b.content.role === "player"),
        fc.integer({ min: 240, max: 899 }),
        (bar, width) => {
          const key = fitKey(bar.content);
          const steps = stepsFor(bar.content);
          const { record, shape } = settle(bar, width, null);
          const taken = record?.taken ?? 0;
          const m = measure(bar, shape, width);
          const next = steps[taken];
          const names = nameSteps(bar.content);
          if ((m.chipCut ?? 0) > 0) assert.ok(next === undefined || !names.includes(next), `the name is cut by ${m.chipCut} px with ${next} still to take`);
          // Every other step was taken for the row's own lack of room.
          for (let i = 0; i < taken; i++) {
            if (names.includes(steps[i]!)) continue;
            const before = measure(bar, shapeOf(bar.content, key, { ...record!, taken: i }), width);
            assert.ok(before.overflow > 0, `${steps[i]} folded for the player's name`);
          }
        },
      ),
      { numRuns: 3000 },
    );
  });

  test("every phone's bar holds Chat's button, Fit the map and a DM's Undo with a few letters of the room's name, down to 320 px at 130%, and only a DM's Redo folds for it", () => {
    fc.assert(
      fc.property(bars.filter((b) => b.content.phone), fc.integer({ min: 230, max: 899 }), (bar, width) => {
        // 230: the 222 px row of a 320 px phone at 130%, and the 8 px its last button tucks into the bar's padding, which the model leaves out.
        const { shape } = settle(bar, width, null);
        assert.equal(measure(bar, shape, width).overflow, 0);
        if (bar.content.role === "player") assert.equal(shape.redo, true, "a player has none to fold");
        // 284: a 390 px phone's row at 130%, with the same 8 px. A 360 px one's is 261.
        else if (width >= 284) assert.equal(shape.redo, true, `Redo off a ${width} px row`);
      }),
      { numRuns: 3000 },
    );
  });

  test("on a DM's phone a room name it has to cut shows at least ROOM_NAME_PX, or View has folded for it, and nothing past View folds for a name", () => {
    let folded = 0;
    fc.assert(
      fc.property(bars.filter((b) => b.content.phone && b.content.role === "dm"), fc.integer({ min: 230, max: 899 }), (bar, width) => {
        const key = fitKey(bar.content);
        const steps = stepsFor(bar.content);
        const { record, shape } = settle(bar, width, null);
        const taken = record?.taken ?? 0;
        const next = steps[taken];
        if (measure(bar, shape, width).nameShort) assert.ok(next === undefined || ["band", "volumeFold", "eyeSlim", "redoFold"].includes(next), `the name is short with ${next} still to take`);
        for (let i = steps.indexOf("volumeFold"); i >= 0 && i < taken; i++) {
          assert.ok(measure(bar, shapeOf(bar.content, key, { ...record!, taken: i }), width).overflow > 0, `${steps[i]} folded for the room's name`);
        }
        if (shape.viewFold) folded++;
      }),
      { numRuns: 3000 },
    );
    assert.ok(folded > 100, "the runs reach View's fold");
  });

  test("the connection's dot stands 6 px or more from the room's name in every step, and the name 2 px or more from the chip", () => {
    for (const phone of [true, false])
      for (const tight of [true, false]) {
        const { gap, beforeName, afterName } = barGaps({ phone, tight });
        assert.ok(gap + beforeName >= 6, `${phone ? "a phone" : "a computer"}, ${tight ? "tight" : "at rest"}: ${gap + beforeName} px beside the dot`);
        assert.ok(gap > 0 && gap + afterName >= 2, `${phone ? "a phone" : "a computer"}, ${tight ? "tight" : "at rest"}: ${gap + afterName} px beside the chip`);
      }
    // Tight, a phone's seven gaps and the name's own room take no more than seven gaps of 2 px did.
    const tight = barGaps({ phone: true, tight: true });
    assert.ok(tight.gap * 7 + tight.beforeName + tight.afterName <= 14);
  });

  test("Dana's 390 px phone with a long room name: the name has 99 px, with the speaker, Undo, Redo, Fit the map and Chat beside it and View folded, and a short name keeps View", () => {
    const content: BarContent = { phone: true, roomy: false, role: "dm", search: true, nowPlaying: false, clock: false, blackout: false, fullscreen: false, phase: false, find: false, view: true, fit: true, volume: true, floor: false, strip: "none", faces: 0, timerOver: false, yourTurn: false, words: ["The Sunless Citadel and the Gulthias Tree"] };
    const words: Words = { room: 330, youName: 60, clock: 0, phase: 0, turnName: 0, nowPlaying: 0, timer: 0 };
    const nameAt = (row: number, room = 330): [number, boolean, boolean, boolean] => {
      const bar: Bar = { content: { ...content, words: [String(room)] }, words: { ...words, room }, fight: false };
      const { shape } = settle(bar, row, null);
      const { parts } = drawn(bar, shape);
      const rest = parts.reduce((a, p) => a + p.w, 0) - room + gapsOf(bar.content, shape, parts.length);
      return [Math.min(room, row - rest), !shape.viewFold, shape.volume, shape.redo];
    };
    // Each row is the phone's width in layout px less the bar's 12 px each side, and the 8 px its last button tucks into them.
    assert.deepEqual(nameAt(412 - 16), [121, false, true, true], "the 74 px it would have beside View are too few letters");
    assert.deepEqual(nameAt(390 - 16), [99, false, true, true]);
    assert.deepEqual(nameAt(360 - 16), [69, false, true, true]);
    assert.deepEqual(nameAt(320 - 16), [74, false, false, true]);
    assert.deepEqual(nameAt(230), [44, false, false, false], "320 px at 130%");
    assert.deepEqual(nameAt(390 - 16, 44), [44, true, true, true], "a name that fits folds nothing");
  });

  test("Pat on a 390 px phone with a long room name: the speaker takes Search's icon to the Panels field, not letters of his name, and at 320 px and 130% his chip keeps its dot and the speaker folds", () => {
    const content: BarContent = { phone: true, roomy: false, role: "player", search: true, nowPlaying: false, clock: false, blackout: false, fullscreen: false, phase: false, find: true, view: true, fit: true, volume: true, floor: false, strip: "none", faces: 0, timerOver: false, yourTurn: false, words: ["E2E regress, a room name longer than the bar"] };
    const bar: Bar = { content, words: { room: 300, youName: 77, clock: 0, phase: 0, turnName: 0, nowPlaying: 0, timer: 0 }, fight: false };
    // 390 px less the bar's 12 px each side: the chip would lose 32 px of its name with Search's icon on the bar.
    const phone = settle(bar, 366, null);
    assert.equal(phone.shape.search, "panels");
    assert.deepEqual([phone.shape.tight, phone.shape.viewFold, phone.shape.volume], [true, false, true], "beside Chat's button the gaps tighten too");
    assert.equal(measure(bar, phone.shape, 366).chipCut, 0, "the name shows whole");
    // 320 px at 130%, a 222 px row and the 8 px Chat tucks into the bar's padding, which the model leaves out: View and the speaker folded for the row's own lack of room, and the chip down to its dot and caret.
    const small = settle(bar, 230, null);
    assert.deepEqual([small.shape.search, small.shape.tight, small.shape.viewFold, small.shape.volume], ["panels", true, true, false]);
    // Its name would be under a letter, so the chip is its dot (LP33-B-CHIP-1), which needs no shrinking.
    assert.equal(small.shape.chipDot, true);
    assert.equal(measure(bar, small.shape, 230).chipCut, 0);
  });

  test("a player's chip whose cut name would be under a letter and its ellipsis draws as its dot, after the name steps and never before (LP33-B-CHIP-1)", () => {
    fc.assert(
      fc.property(
        bars.filter((b) => b.content.role === "player"),
        fc.integer({ min: 240, max: 899 }),
        fc.integer({ min: 900, max: 1600 }),
        (bar, narrow, wide) => {
          const width = bar.content.phone ? narrow : wide;
          const key = fitKey(bar.content);
          const steps = stepsFor(bar.content);
          const { record, shape } = settle(bar, width, null);
          if (!shape.chipDot) return;
          // The dot was drawn for a sliver: the same bar without it still cut the name below a letter, with no name step left to take.
          const before = measure(bar, shapeOf(bar.content, key, { ...record!, chipDot: false }), width);
          assert.equal(before.chipSliver, true, "the dot with no sliver to answer");
          const next = steps[record!.taken];
          assert.ok(next === undefined || !nameSteps(bar.content).includes(next), `the dot came with ${next} still to take`);
        },
      ),
      { numRuns: 3000 },
    );
  });

  test("Pat on a 390 px phone at 130% with an 80 character room name: Search is in the Panels field, the gaps are tight, and the chip is its dot instead of a stroke of its name", () => {
    const content: BarContent = { phone: true, roomy: false, role: "player", search: true, nowPlaying: false, clock: false, blackout: false, fullscreen: false, phase: false, find: true, view: true, fit: true, volume: true, floor: false, strip: "none", faces: 0, timerOver: false, yourTurn: false, words: ["The Sunken Halls of the Long-Forgotten Raccoon King and His Seven Hungry Cousins"] };
    const bar: Bar = { content, words: { room: 600, youName: 60, clock: 0, phase: 0, turnName: 0, nowPlaying: 0, timer: 0 }, fight: false };
    // 390 px at 130% is 300 layout px, less the bar's 12 px each side, and the 8 px Chat tucks into its padding.
    const { shape } = settle(bar, 284, null);
    assert.deepEqual([shape.search, shape.tight, shape.chipDot], ["panels", true, true]);
    assert.equal(shape.viewFold, true, "View makes Chat's room, for the You menu");
    assert.equal(shape.volume, true, "the speaker stays");
    // A wider bar keeps the name whole.
    assert.equal(settle(bar, 366, null).shape.chipDot, false);
  });

  test("a fight in a blackout at 1440 takes the clock, and both ending, or a narrowing to 900 and back, brings it back (CHIPS-GIVEWAY-1)", () => {
    const content = (fight: boolean, blackout: boolean): BarContent => ({
      phone: false,
      roomy: false,
      role: "dm",
      search: false,
      nowPlaying: false,
      clock: true,
      blackout,
      fullscreen: true,
      phase: true,
      find: false,
      view: true,
      fit: true,
      volume: true,
      floor: false,
      strip: fight ? "bar" : "none",
      faces: fight ? 5 : 0,
      timerOver: false,
      yourTurn: false,
      words: ["The Sunless Citadel", "Day 4, 8:00 PM", "Day\nNight", fight ? "Belak" : ""],
    });
    const w: Words = { room: 150, youName: 60, clock: 135, phase: 130, turnName: 120, nowPlaying: 200, timer: 40 };
    const bar = (fight: boolean, blackout: boolean): Bar => ({ content: content(fight, blackout), words: w, fight });
    let record = settle(bar(false, false), 1080, null).record;
    assert.equal(record?.taken ?? 0, 0, "at rest everything fits");
    const both = settle(bar(true, true), 1080, record);
    assert.equal(both.shape.clock, false, "the fight in a blackout takes the clock");
    record = both.record;
    const after = settle(bar(false, false), 1080, record);
    assert.equal(after.shape.clock, true, "the clock comes back once both end");
    const narrow = settle(bar(false, false), 540, after.record);
    assert.equal(narrow.shape.clock, false);
    assert.equal(settle(bar(false, false), 1080, narrow.record).shape.clock, true, "and once the row is wide again");
  });

  test("the turn chip's name gives way by what the row lacks, down to two letters and a number, then an overrun timer shortens, then the name leaves, and only then a player's Your turn", () => {
    const w: Words = { room: 300, youName: 60, clock: 135, phase: 130, turnName: 260, nowPlaying: 200, timer: 40 };
    const player = (over: boolean): Bar => ({
      content: {
        phone: false,
        roomy: false,
        role: "player",
        search: true,
        nowPlaying: false,
        clock: false,
        blackout: false,
        fullscreen: true,
        phase: false,
          find: true,
        view: true,
        fit: true,
        volume: true,
        floor: false,
        strip: "bar",
        faces: 0,
        timerOver: over,
        yourTurn: true,
        words: [String(over), "true", "you:true"],
      },
      words: w,
      fight: true,
    });
    const steps = stepsFor(player(true).content);
    assert.deepEqual(steps, ["wordsFind", "wordsFit", "wordsView", "turnArrow", "searchIcon", "tightGaps", "fullscreenOff", "viewFold", "volumeFold", "turnName", "timerShort", "turnNameOff", "yourTurnOff"]);
    // A row 30 px short once the steps before the name's are taken: the name's cap is what it showed (120 on the player's turn) less 30.
    const running = player(false);
    const key = fitKey(running.content);
    const least = measure(running, shapeOf(running.content, key, { key, width: 0, taken: steps.indexOf("turnName"), nameCap: null }), 0).overflow;
    const short30 = settle(running, least - 30, null);
    assert.equal(short30.shape.nameCap, STRIP_NAME_YOURS_PX - 30);
    assert.equal(short30.shape.timerShort, false);
    assert.equal(measure(running, short30.shape, least - 30).overflow, 0);
    // Short by more than the name can give: it leaves, and the row fits without the next step.
    const short90 = settle(running, least - 90, null);
    assert.equal(short90.shape.nameCap, 0);
    assert.equal(short90.shape.yourTurn, true);
    // The overrun timer's 64 px are room for the name first.
    const over = player(true);
    const overKey = fitKey(over.content);
    const overLeast = measure(over, shapeOf(over.content, overKey, { key: overKey, width: 0, taken: steps.indexOf("turnName"), nameCap: null }), 0).overflow;
    const shortTimer = settle(over, overLeast - 90, null);
    assert.deepEqual([shortTimer.shape.nameCap, shortTimer.shape.timerShort, shortTimer.shape.yourTurn], [STRIP_NAME_YOURS_PX - 90 + 64, true, true]);
    // Short of everything the name and the timer give, the name leaves, then Your turn drops.
    const tight = settle(player(true), 300, null);
    assert.equal(tight.shape.nameCap, 0);
    assert.equal(tight.shape.timerShort, true);
    assert.equal(tight.shape.yourTurn, false);
    assert.equal(tight.shape.search, "icon", "Search stays as its icon");
  });

  test("a DM's 320 x 568 phone at 130% in a blackout with a long room name fits: the crossed eye slims to the dot's width, and last Redo folds (QC-B)", () => {
    const content: BarContent = { phone: true, roomy: false, role: "dm", search: true, nowPlaying: false, clock: false, blackout: true, fullscreen: false, phase: false, find: false, view: true, fit: true, volume: true, floor: false, strip: "none", faces: 0, timerOver: false, yourTurn: false, words: ["The Sunless Citadel and the Gulthias Tree"] };
    const bar: Bar = { content, words: { room: 330, youName: 60, clock: 0, phase: 0, turnName: 0, nowPlaying: 0, timer: 0 }, fight: false };
    const key = fitKey(content);
    const steps = stepsFor(content);
    assert.deepEqual(steps, ["blackoutFold", "searchPanels", "tightGaps", "viewFold", "volumeFold", "eyeSlim", "redoFold"]);
    // The 222 px row (320 px over 130%, less the bar's 12 px each side), and the 8 px Chat tucks into the bar's padding, which the model leaves out.
    const phone = settle(bar, 230, null);
    assert.deepEqual([phone.shape.redo, phone.shape.eyeSlim, measure(bar, phone.shape, 230).overflow], [false, true, 0]);
    // What the bar needs with every step but the eye's and Redo's.
    const eye = steps.indexOf("eyeSlim");
    const need = measure(bar, shapeOf(content, key, { key, width: 0, taken: eye, nameCap: null }), 0).overflow;
    const short = need - 1;
    const settled = settle(bar, short, null);
    assert.deepEqual([settled.record?.taken, settled.shape.eye, settled.shape.eyeSlim], [eye + 1, true, true]);
    assert.equal(measure(bar, settled.shape, short).overflow, 0);
    // The slim eye gives back the whole 8 px it costs over the dot.
    assert.equal(measure(bar, settled.shape, need - 8).overflow, 0);
    assert.ok(measure(bar, settled.shape, need - 9).overflow > 0);
    // Where the row has the pixel, the eye keeps its caret.
    assert.deepEqual([settle(bar, need, null).shape.eye, settle(bar, need, null).shape.eyeSlim], [true, false]);
  });

  test("the next faces go from five to three, then none, the DM's alone", () => {
    const base: BarContent = { phone: false, roomy: false, role: "dm", search: false, nowPlaying: false, clock: false, blackout: false, fullscreen: false, phase: false, find: false, view: false, fit: false, volume: false, floor: false, strip: "bar", faces: 5, timerOver: false, yourTurn: false, words: [] };
    assert.deepEqual(stepsFor(base), ["turnArrow", "facesThree", "tightGaps", "dmDot", "facesNone", "turnName", "redoFold", "turnNameOff"]);
    const record = (taken: number): FitRecord => ({ key: fitKey(base), width: 500, taken, nameCap: null });
    assert.equal(shapeOf(base, fitKey(base), null).faces, 5);
    assert.deepEqual([shapeOf(base, fitKey(base), record(1)).turnArrow, shapeOf(base, fitKey(base), record(1)).faces], [false, 5], "its arrow leaves before a face does");
    assert.equal(shapeOf(base, fitKey(base), record(2)).faces, STRIP_FACES_FEW);
    assert.equal(shapeOf(base, fitKey(base), record(5)).faces, 0);
    assert.deepEqual(stepsFor({ ...base, faces: 3 }), ["turnArrow", "tightGaps", "dmDot", "facesNone", "turnName", "redoFold", "turnNameOff"], "three faces skip the first faces step");
    assert.equal(shapeOf({ ...base, phone: true, strip: "movable" }, "k", null).faces, STRIP_FACES_FEW, "a phone's bar shows three");
  });

  test("the order is the words beside icons, the two arrows, then design-v1-qol.md 4's give-way, Search's step first, then a DM's Redo, the turn's name and a player's Your turn last", () => {
    assert.deepEqual(WIDE_STEPS, [
      "wordsFind",
      "wordsFit",
      "wordsView",
      "turnArrow",
      "floorArrow",
      "searchIcon",
      "facesThree",
      "tightGaps",
      "clockOff",
      "nowPlayingCompact",
      "blackoutFold",
      "dmDot",
      "nowPlayingOff",
      "fullscreenOff",
      "phaseOff",
      "floorIcon",
      "facesNone",
      "viewFold",
      "volumeFold",
      "turnName",
      "timerShort",
      "eyeSlim",
      "redoFold",
      "turnNameOff",
      "yourTurnOff",
    ]);
    const phone: BarContent = { phone: true, roomy: false, role: "dm", search: true, nowPlaying: true, clock: false, blackout: true, fullscreen: false, phase: false, find: false, view: true, fit: true, volume: true, floor: false, strip: "movable", faces: 4, timerOver: false, yourTurn: false, words: [] };
    assert.deepEqual(stepsFor(phone), ["turnArrow", "blackoutFold", "searchPanels", "nowPlayingOff", "tightGaps", "band", "viewFold", "volumeFold", "eyeSlim", "redoFold"]);
    assert.deepEqual(stepsFor({ ...phone, blackout: false }), ["turnArrow", "dmDot", "searchPanels", "nowPlayingOff", "tightGaps", "band", "viewFold", "volumeFold", "redoFold"], "the dot is already its width");
    assert.ok(!stepsFor({ ...phone, role: "player", blackout: false }).includes("eyeSlim"), "a player has no eye");
    assert.ok(!stepsFor({ ...phone, strip: "none" }).includes("turnArrow"), "no fight, no arrow to give");
    assert.ok(!stepsFor({ ...phone, roomy: true }).includes("turnArrow"), "a roomy bar's strip goes to the band with its arrow");
    const shape = shapeOf(phone, fitKey(phone), null);
    assert.equal(shape.search, "icon", "a phone's Search starts as its icon");
    assert.equal(shape.nowPlaying, "compact", "and Now playing as its compact form");
  });

  test("Floor shows its name, then its icon right after the Phase menu leaves, then folds with View into the Menu panel, and a phone starts at its icon (docs/design/design-v1-floors.md 18.6)", () => {
    const w: Words = { room: 150, youName: 60, clock: 135, phase: 130, turnName: 120, nowPlaying: 200, timer: 40, floor: 90 };
    const dm: BarContent = { phone: false, roomy: false, role: "dm", search: true, nowPlaying: false, clock: true, blackout: false, fullscreen: true, phase: true, find: false, view: true, fit: true, volume: true, floor: true, strip: "none", faces: 0, timerOver: false, yourTurn: false, words: ["Tower", "Upper floor:3"] };
    const steps = stepsFor(dm);
    assert.deepEqual(steps, ["wordsFit", "wordsView", "floorArrow", "searchIcon", "tightGaps", "clockOff", "dmDot", "fullscreenOff", "phaseOff", "floorIcon", "viewFold", "volumeFold", "redoFold"]);
    const bar: Bar = { content: dm, words: w, fight: false };
    assert.equal(settle(bar, 1440, null).shape.floor, "name", "a wide bar has room for the floor's name");
    // Narrower and narrower, each form in its turn, never one with the next part's step taken first.
    const forms = [1440, 900, 760, 700, 640, 600, 560, 520, 480, 440, 400, 360, 320, 280, 240].map((width) => settle(bar, width, null).shape);
    const order = forms.map((f) => f.floor);
    assert.deepEqual([...new Set(order)], ["name", "icon", "menu"]);
    assert.equal(settle(bar, 1440, null).shape.floorArrow, true, "and for its arrow");
    for (const f of forms) if (f.floorArrow) assert.deepEqual([f.search, f.clock, f.fullscreen, f.phase], ["field", true, true, true], "the arrow leaves before anything that does something");
    for (const f of forms) if (f.floor !== "name") assert.equal(f.phase, false, "the floor's name leaves only after the Phase menu");
    for (const f of forms) if (f.phase) assert.equal(f.floor, "name", "and never before it");
    for (const f of forms) assert.equal(f.floor === "menu", f.viewFold, "Floor folds with View, at one step");
    const phone: BarContent = { ...dm, phone: true, clock: false, fullscreen: false, phase: false };
    assert.deepEqual(stepsFor(phone), ["dmDot", "searchPanels", "tightGaps", "viewFold", "volumeFold", "redoFold"], "a phone's list gains only the fold");
    assert.equal(shapeOf(phone, fitKey(phone), null).floor, "icon", "a phone starts at the icon");
    assert.equal(shapeOf({ ...dm, floor: false }, fitKey({ ...dm, floor: false }), null).floor, null, "one floor held, no Floor");
    // Without View on the bar, Floor still folds into the Menu panel at the last step.
    const alone: BarContent = { ...phone, view: false };
    assert.deepEqual(stepsFor(alone), ["dmDot", "searchPanels", "tightGaps", "viewFold", "volumeFold", "redoFold"]);
    // The floor's name is part of the bar's words, so a switch to a longer one is new content, measured again.
    assert.notEqual(fitKey(dm), fitKey({ ...dm, words: ["Tower", "The long gallery above the hall:3"] }));
  });

  test("a record for other content draws the first shape, and a wider row starts over before it measures", () => {
    const c: BarContent = { phone: false, roomy: false, role: "dm", search: true, nowPlaying: false, clock: true, blackout: false, fullscreen: true, phase: false, find: false, view: false, fit: false, volume: false, floor: false, strip: "none", faces: 0, timerOver: false, yourTurn: false, words: ["a"] };
    const stale: FitRecord = { key: "other", width: 600, taken: 3, nameCap: null };
    assert.equal(shapeOf(c, fitKey(c), stale).search, "field");
    const drawnRecord: FitRecord = { key: fitKey(c), width: 600, taken: 2, nameCap: null };
    assert.deepEqual(fitStep(drawnRecord, fitKey(c), { width: 700, overflow: 0, name: null }, stepsFor(c), nameSteps(c)), { key: fitKey(c), width: 700, taken: 0, nameCap: null });
    assert.deepEqual(fitStep(drawnRecord, fitKey(c), { width: 580, overflow: 10, name: null }, stepsFor(c), nameSteps(c)), { key: fitKey(c), width: 580, taken: 3, nameCap: null }, "a narrower row keeps its steps and takes the next");
  });

  test("a DM's bar at 900 px beside the side panel, in a fight with the screens dark and the timer run out, overflows by nothing, and only what keeps the turn's name leaves before it", () => {
    const content: BarContent = { phone: false, roomy: false, role: "dm", search: true, nowPlaying: true, clock: true, blackout: true, fullscreen: true, phase: true, find: false, view: true, fit: true, volume: true, floor: false, strip: "bar", faces: 5, timerOver: true, yourTurn: false, words: [] };
    const bar: Bar = { content, words: { room: 200, youName: 0, clock: 150, phase: 90, turnName: 160, nowPlaying: 180, timer: 48 }, fight: true };
    // 540 px less the bar's 12 px each side, and the 8 px Chat's button tucks into them.
    const small = settle(bar, 524, null);
    assert.equal(measure(bar, small.shape, 524).overflow, 0);
    assert.deepEqual([small.shape.redo, small.record?.taken], [false, stepsFor(content).length]);
    assert.deepEqual([settle(bar, 570, null).shape.redo, settle(bar, 570, null).shape.nameCap], [false, STRIP_NAME_MIN_PX], "46 px more bring the name back");
    assert.deepEqual([settle(bar, 620, null).shape.redo, settle(bar, 620, null).shape.nameCap], [true, 62], "and with 50 on top Redo too");
  });

  test("beside the side panel a DM's bar in a fight names the acting creature, its number included, at every width from 900 px (LP122B-BAR-2)", () => {
    const content: BarContent = { phone: false, roomy: false, role: "dm", search: true, nowPlaying: false, clock: true, blackout: false, fullscreen: true, phase: false, find: false, view: true, fit: true, volume: true, floor: false, strip: "bar", faces: 5, timerOver: false, yourTurn: false, words: [] };
    const names: (number | null)[] = [];
    for (let window = 900; window <= 1300; window++) {
      for (const turnName of [30, 120, 260]) {
        const bar: Bar = { content, words: { room: 200, youName: 0, clock: 150, phase: 0, turnName, nowPlaying: 0, timer: 0 }, fight: true };
        // The side panel's 360 px and the bar's 12 px each side, and the 8 px Chat's button tucks into them.
        const { shape } = settle(bar, window - 360 - 24 + 8, null);
        assert.notEqual(shape.nameCap, 0, `nobody is named at ${window} px`);
        if (turnName === 260) names.push(shape.nameCap);
        // Redo is worth more than the rest of a cut name, and less than all of it.
        if (shape.redo) continue;
        const withRedo = measure(bar, { ...shape, redo: true, nameCap: STRIP_NAME_MIN_PX }, window - 376).overflow;
        assert.ok(withRedo > 0, `at ${window} px the bar has room for Redo beside a cut name`);
      }
    }
    assert.deepEqual([names[0], names.at(-1)], [STRIP_NAME_MIN_PX, null], "from its least to whole");
  });

  test("at 130% with a long room name the tight gaps hold a resting DM's clock at 1440 px, and the turn chip's arrow leaves so a fight at 1280 px keeps the speaker", () => {
    const rest: BarContent = { phone: false, roomy: false, role: "dm", search: true, nowPlaying: false, clock: true, blackout: false, fullscreen: true, phase: false, find: false, view: true, fit: true, volume: true, floor: false, strip: "none", faces: 0, timerOver: false, yourTurn: false, words: [] };
    // The widths a browser drew. The turn chip's name is as wide as makes the whole chip 217 px, its measured width without faces.
    const words: Words = { room: 323, youName: 0, clock: 134, phase: 119, turnName: 33, nowPlaying: 0, timer: 0 };
    // Rows of 724 and 601 px, and the 8 px Chat's button tucks into the bar's padding.
    const desk = settle({ content: rest, words, fight: false }, 732, null);
    assert.deepEqual([desk.shape.tight, desk.shape.clock, desk.shape.search, desk.shape.fullscreen], [true, true, "icon", true]);
    const fight = settle({ content: { ...rest, phase: true, strip: "bar", faces: 5 }, words, fight: true }, 609, null);
    assert.deepEqual([fight.shape.turnArrow, fight.shape.volume, fight.shape.nameCap], [false, true, null]);
    // Map phases put more on a resting bar than the gaps give, so the clock leaves for the DM menu.
    assert.equal(settle({ content: { ...rest, phase: true }, words, fight: false }, 732, null).shape.clock, false);
  });

  test("a pixel's rounding left over cuts the name once more at the same width, and a name still too long then leaves", () => {
    const c: BarContent = { phone: false, roomy: false, role: "dm", search: false, nowPlaying: false, clock: false, blackout: false, fullscreen: false, phase: false, find: false, view: false, fit: false, volume: false, floor: false, strip: "bar", faces: 0, timerOver: false, yourTurn: false, words: [] };
    const key = fitKey(c);
    const capped: FitRecord = { key, width: 500, taken: 4, nameCap: 90 };
    assert.deepEqual(stepsFor(c), ["turnArrow", "tightGaps", "dmDot", "turnName", "redoFold", "turnNameOff"]);
    const again = fitStep(capped, key, { width: 500, overflow: 1, name: 90.4 }, stepsFor(c), nameSteps(c));
    assert.deepEqual(again, { key, width: 500, taken: 4, nameCap: 89, capAgain: true });
    assert.equal(sameRecord(again, capped), false, "a new cap alone is a change");
    const last = fitStep(again, key, { width: 500, overflow: 1, name: 89 }, stepsFor(c), nameSteps(c));
    assert.deepEqual([last.taken, last.nameCap], [5, 89], "a third cut would give the row nothing, so the steps go on");
    assert.equal(shapeOf(c, key, fitStep(last, key, { width: 500, overflow: 1, name: 89 }, stepsFor(c), nameSteps(c))).nameCap, 0);
    const narrower = fitStep(again, key, { width: 490, overflow: 10, name: 89 }, stepsFor(c), nameSteps(c));
    assert.equal(narrower.nameCap, 79, "a narrower row cuts it anew");
    assert.equal(fitStep(narrower, key, { width: 490, overflow: 1, name: 79 }, stepsFor(c), nameSteps(c)).nameCap, 78, "and gives a pixel's rounding once more, as a page opened at that width does (B-BAR-1)");
  });

  /** A roomy DM's bar in a fight, as a laptop at 200% draws it. */
  const roomyDm: BarContent = { phone: true, roomy: true, role: "dm", search: true, nowPlaying: false, clock: false, blackout: false, fullscreen: true, phase: false, find: false, view: true, fit: true, volume: true, floor: false, strip: "movable", faces: 3, timerOver: false, yourTurn: false, words: ["Crypt of Ash"] };
  const roomyPlayer: BarContent = { ...roomyDm, role: "player", find: true, faces: 0 };

  test("a roomy bar takes the band first, then Full screen's leaving, then a phone's own steps", () => {
    assert.deepEqual(stepsFor(roomyDm), ["band", "fullscreenOff", "dmDot", "searchPanels", "tightGaps", "viewFold", "volumeFold", "redoFold"]);
    assert.deepEqual(stepsFor({ ...roomyDm, blackout: true, nowPlaying: true }), ["band", "fullscreenOff", "blackoutFold", "searchPanels", "nowPlayingOff", "tightGaps", "viewFold", "volumeFold", "eyeSlim", "redoFold"]);
    assert.deepEqual(stepsFor({ ...roomyDm, strip: "none", fullscreen: false }), ["dmDot", "searchPanels", "tightGaps", "viewFold", "volumeFold", "redoFold"], "with no fight and no Full screen, a phone's own");
    assert.deepEqual(stepsFor({ ...roomyDm, roomy: false, fullscreen: false }), ["turnArrow", "dmDot", "searchPanels", "tightGaps", "band", "viewFold", "volumeFold", "redoFold"], "elsewhere the band waits for the arrow, the dot, Search and the gaps");
    const key = fitKey(roomyDm);
    assert.equal(shapeOf(roomyDm, key, null).fullscreen, true, "Full screen stands on it at first");
    assert.equal(shapeOf(roomyDm, key, { key, width: 0, taken: 2, nameCap: null }).fullscreen, false);
  });

  test("which layouts are roomy, by their insets and their band, and Full screen with them", () => {
    const layout = (w: number, h: number, scale = 1, safeTop = 0, safeBottom = 0) => ({ width: w / scale, height: h / scale, safeTop, safeBottom });
    for (const [name, at] of [
      ["1440 x 900 at 200%", layout(1440, 900, 2)],
      ["1440 x 790 at 200%", layout(1440, 790, 2)],
      ["1180 x 820 at 200%", layout(1180, 820, 2)],
      ["896 x 414 with its inset", layout(896, 414, 1, 0, 21)],
      ["844 x 390 with none", layout(844, 390)],
      ["851 x 393", layout(851, 393)],
      ["380 tall", layout(700, 380)],
    ] as const) {
      assert.equal(roomyBar(at), true, name);
    }
    for (const [name, at] of [
      ["1440 x 720 at 200%", layout(1440, 720, 2)],
      ["1536 x 730 at 200%", layout(1536, 730, 2)],
      ["1180 x 740 at 200%", layout(1180, 740, 2)],
      ["844 x 390 with its inset", layout(844, 390, 1, 0, 21)],
      ["379 tall", layout(700, 379)],
      ["380 tall less an inset above", layout(700, 380, 1, 1)],
      ["390 x 844 upright", layout(390, 844)],
      ["820 x 1180 upright", layout(820, 1180)],
      ["square", layout(800, 800)],
    ] as const) {
      assert.equal(roomyBar(at), false, name);
    }
    assert.equal(fullscreenOnBar({ phone: true, roomy: true, supported: true }), true);
    assert.equal(fullscreenOnBar({ phone: true, roomy: false, supported: true }), false, "an upright phone's stays in This device");
    assert.equal(fullscreenOnBar({ phone: false, roomy: false, supported: true }), true);
    assert.equal(fullscreenOnBar({ phone: true, roomy: true, supported: false }), false);
    assert.equal(fullscreenOnBar({ phone: false, roomy: false, supported: false }), false);
  });

  /** The steps taken when every measure is the same, as fitStep alone decides. */
  const takenWith = (c: BarContent, m: Omit<FitMeasure, "width" | "overflow" | "name">): BarStep[] => {
    const key = fitKey(c);
    const steps = stepsFor(c);
    let record: FitRecord | null = null;
    for (let i = 0; i < 20; i++) {
      const next: FitRecord = fitStep(record, key, { width: 700, overflow: 0, name: null, ...m }, steps, nameSteps(c));
      if (sameRecord(next, record)) break;
      record = next;
    }
    return steps.slice(0, record?.taken ?? 0);
  };

  test("a player's own name, cut with the row whole: a roomy bar gives the band and Full screen for it first, and any other stops at the band", () => {
    assert.deepEqual(takenWith(roomyPlayer, { chipCut: 5 }).slice(0, 2), ["band", "fullscreenOff"]);
    assert.deepEqual(takenWith(roomyPlayer, { chipCut: 5 }), ["band", "fullscreenOff", "searchPanels", "tightGaps"], "then the name's own steps, and no fold");
    const phone: BarContent = { ...roomyPlayer, roomy: false, fullscreen: false };
    assert.deepEqual(takenWith(phone, { chipCut: 5 }), ["turnArrow", "searchPanels", "tightGaps"], "the band is pending, and a name never takes it here");
    assert.deepEqual(takenWith({ ...phone, strip: "none" }, { chipCut: 5 }), ["searchPanels", "tightGaps"], "as outside a fight");
    assert.deepEqual(takenWith(phone, { nameCut: 40 }), [], "the room's name takes nothing here");
  });

  test("the room's name, cut with the row whole, takes a roomy bar's band and Full screen and stops: Search and the gaps stay", () => {
    assert.deepEqual(takenWith(roomyPlayer, { nameCut: 40 }), ["band", "fullscreenOff"]);
    assert.deepEqual(takenWith(roomyDm, { nameCut: 40 }), ["band", "fullscreenOff"]);
    assert.deepEqual(takenWith({ ...roomyDm, strip: "none" }, { nameCut: 40 }), ["fullscreenOff"]);
  });

  test("a DM's phone with its room name short gives it every step up to View's, but never the band's, the speaker's, the eye's or Redo's", () => {
    const phone: BarContent = { ...roomyDm, roomy: false, fullscreen: false, nowPlaying: true };
    assert.deepEqual(takenWith({ ...phone, strip: "none" }, { nameShort: true }), ["dmDot", "searchPanels", "nowPlayingOff", "tightGaps", "viewFold"]);
    assert.deepEqual(takenWith({ ...phone, strip: "none", blackout: true }, { nameShort: true }), ["blackoutFold", "searchPanels", "nowPlayingOff", "tightGaps", "viewFold"]);
    assert.deepEqual(takenWith(phone, { nameShort: true }), ["turnArrow", "dmDot", "searchPanels", "nowPlayingOff", "tightGaps"], "with the turn strip in the row it stops at the band");
    assert.deepEqual(takenWith(roomyDm, { nameShort: true }), ["band", "fullscreenOff", "dmDot", "searchPanels", "tightGaps", "viewFold"], "a roomy bar gives its own two first");
  });

  test("from 900 px up a cut room name or a player's own takes the words off, one button at a time, and nothing else", () => {
    const player: BarContent = { ...roomyPlayer, phone: false, roomy: false, strip: "none" };
    for (const cut of [{ nameCut: 0.5 }, { chipCut: 5 }]) {
      assert.deepEqual(takenWith(player, cut), ["wordsFind", "wordsFit", "wordsView"]);
      assert.deepEqual(takenWith({ ...player, view: false }, cut), ["wordsFind", "wordsFit"]);
      assert.deepEqual(takenWith({ ...player, find: false, view: false, fit: false }, cut), [], "with no words to give, the name keeps its ellipsis");
    }
    assert.deepEqual(takenWith(player, { nameCut: 0, chipCut: 0 }), []);
    const key = fitKey(player);
    const words = (taken: number) => {
      const shape = shapeOf(player, key, { key, width: 0, taken, nameCap: null });
      return [shape.findWords, shape.fitWords, shape.viewWords];
    };
    assert.deepEqual([0, 1, 2, 3].map(words), [[true, true, true], [false, true, true], [false, false, true], [false, false, false]]);
    assert.deepEqual(shapeOf({ ...player, phone: true }, "phone", null).fitWords, false, "a phone's bar never has them");
  });

  test("from 900 px up a DM's bar keeps its words only while the room's name is whole, and draws them again once the row is wider", () => {
    const content: BarContent = { phone: false, roomy: false, role: "dm", search: true, nowPlaying: false, clock: true, blackout: false, fullscreen: true, phase: false, find: false, view: true, fit: true, volume: true, floor: false, strip: "none", faces: 0, timerOver: false, yourTurn: false, words: ["Crypt of the Ash Abbot one-shot"] };
    const bar: Bar = { content, words: { room: 230, youName: 0, clock: 135, phase: 0, turnName: 0, nowPlaying: 0, timer: 0 }, fight: false };
    const key = fitKey(content);
    // The row that shows everything whole, words and all.
    const whole = measure(bar, shapeOf(content, key, null), 0).overflow + (230 - 40);
    const at = (width: number, start: FitRecord | null = null) => settle(bar, width, start);
    assert.deepEqual([at(whole).shape.fitWords, at(whole).shape.viewWords], [true, true]);
    assert.deepEqual([at(whole - 1).shape.fitWords, at(whole - 1).shape.viewWords], [false, true], "Fit's go first");
    const saved = WORDS_PX.fit - 44 + (WORDS_PX.view - 44);
    assert.deepEqual([at(whole - saved).shape.fitWords, at(whole - saved).shape.viewWords], [false, false]);
    assert.equal(measure(bar, at(whole - saved).shape, whole - saved).nameCut, 0, "the name whole again");
    const long = at(whole - saved - 100);
    assert.equal(long.shape.search, "field", "a name cut further folds nothing");
    assert.equal(measure(bar, long.shape, whole - saved - 100).nameCut, 100);
    assert.deepEqual(at(whole, long.record).shape, at(whole).shape, "and a wider row draws the words again");
  });

  test("a sideways 851 x 393 phone whose room name only Full screen cuts gives it up, and the name is whole", () => {
    const content: BarContent = { ...roomyDm, strip: "none", faces: 0 };
    const bar: Bar = { content, words: { room: 150, youName: 60, clock: 0, phase: 0, turnName: 0, nowPlaying: 0, timer: 0 }, fight: false };
    const key = fitKey(content);
    // A row 11 px short of everything whole.
    const width = measure(bar, shapeOf(content, key, null), 0).overflow + (150 - 40) - 11;
    assert.equal(measure(bar, shapeOf(content, key, null), width).nameCut, 11);
    const settled = settle(bar, width, null);
    assert.deepEqual([settled.shape.fullscreen, settled.shape.search, settled.shape.dmDot], [false, "icon", false]);
    assert.equal(measure(bar, settled.shape, width).nameCut, 0);
    // With the 11 px, both stand.
    assert.equal(settle(bar, width + 11, null).shape.fullscreen, true);
  });
});
