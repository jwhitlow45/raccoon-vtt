import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { DiceRoll, LogEntry } from "#shared/model.ts";
import { diceLine } from "#shared/testutil.ts";
import { recentRolls, type AnswerLine } from "./logic.ts";
import { earlierRolls, emptyLineFits, rollRoom, shareRoom, type Standing, type Stood } from "./resultSpace.ts";

/** The pane's gap between the roll's room and the field. */
const GAP = 8;
/** The field, its line and the quick dice with their gaps, whole under the roll. */
const FIRST = 3 * 48;
const LINE = 49;

/** The next room, in a panel of 360 px unless told otherwise, for a box that stood as `was` and is `drawn` now. */
function next(was: Partial<Stood> & { room: number }, drawn: number, now: Partial<Standing> = {}) {
  const stood: Stood = { drawn: was.room, pinned: true, width: 356, ...was };
  const scrollTop = now.scrollTop ?? 0;
  return rollRoom({ was: stood, drawn, pinned: true, width: 356, scroller: 360, scrollTop, field: stood.room + GAP - scrollTop, ...now });
}

describe("the room of the Dice panel's newest roll", () => {
  test("its first box is its room, wherever the panel was scrolled to", () => {
    assert.deepEqual(rollRoom({ was: null, drawn: 150, pinned: true, width: 356, scroller: 360, scrollTop: 420, field: -262 }), { room: 150, scrollTop: 420 });
  });

  test("at the panel's top a taller roll moves the field once, and a smaller one after it moves nothing", () => {
    assert.deepEqual(next({ room: LINE }, 150), { room: 150, scrollTop: 0 });
    assert.deepEqual(next({ room: 150 }, LINE), { room: 150, scrollTop: 0 });
    assert.deepEqual(next({ room: 150, drawn: LINE }, 130), { room: 150, scrollTop: 0 }, "nor does one that grows within the room");
  });

  test("an empty room leaves the field, its line and the quick dice whole, and no more", () => {
    assert.equal(next({ room: 209 }, LINE, { scroller: 326 }).room, 326 - FIRST);
    assert.equal(next({ room: 209 }, LINE, { scroller: 209 + FIRST }).room, 209);
    assert.equal(next({ room: 293, pinned: false }, LINE, { scroller: 150 }).room, LINE, "a very short panel keeps none");
  });

  test("another width starts at the box", () => {
    assert.deepEqual(next({ room: 209, width: 328 }, LINE), { room: LINE, scrollTop: 0 });
  });

  test("scrolled past the field the room follows the box and the panel follows the room, both ways", () => {
    assert.deepEqual(next({ room: LINE }, 209, { scrollTop: 500 }), { room: 209, scrollTop: 660 });
    assert.deepEqual(next({ room: 209 }, LINE, { scrollTop: 660 }), { room: LINE, scrollTop: 500 });
    assert.deepEqual(next({ room: 209, drawn: LINE }, LINE, { scrollTop: 660 }), { room: LINE, scrollTop: 500 }, "an empty room goes unseen, as the scroll that hid it ends");
    assert.deepEqual(next({ room: 209, drawn: LINE, width: 328 }, 80, { scrollTop: 660 }), { room: 80, scrollTop: 531 }, "at another width too");
  });

  test("scrolled past the field by less than the box gives back, the rest of the room stays empty, so nothing moves", () => {
    assert.deepEqual(next({ room: 209 }, LINE, { scrollTop: 30 }), { room: 179, scrollTop: 0 });
  });

  test("the field just whole under the line counts as in view: what grows there never covers it", () => {
    assert.deepEqual(next({ room: LINE }, 150, { scrollTop: 8 }), { room: 150, scrollTop: 8 });
    assert.deepEqual(next({ room: LINE }, 150, { scrollTop: 9 }), { room: 150, scrollTop: 110 });
  });

  test("a box that grows in an empty room scrolled half out of sight brings the panel back by what the field needs", () => {
    assert.deepEqual(next({ room: 209, drawn: LINE }, 150, { scrollTop: 100 }), { room: 209, scrollTop: 67 });
    assert.deepEqual(next({ room: 209, drawn: LINE }, 90, { scrollTop: 100 }), { room: 209, scrollTop: 100 }, "and not where it needs nothing");
  });

  test("a box let go of the panel's top hides the field only by its own scroll", () => {
    // Loose, 293 px tall, the field just under it: in view until the panel has scrolled 301 px.
    assert.deepEqual(next({ room: 293, pinned: false }, 312, { scroller: 150, pinned: false, scrollTop: 250 }), { room: 312, scrollTop: 250 }, "its words come, and it holds its own place");
    assert.deepEqual(next({ room: 293, pinned: false }, 312, { scroller: 150, pinned: false, scrollTop: 400 }), { room: 312, scrollTop: 419 });
    assert.deepEqual(next({ room: 293, pinned: false }, LINE, { scroller: 150, scrollTop: 400 }), { room: LINE, scrollTop: 156 }, "pinned again with its chips gone");
  });
});

/** A seeded generator, so a failing run can be told by its number. */
function dice(seed: number) {
  let s = seed;
  return (n: number) => {
    s = (s * 1103515245 + 12345) & 0x7fffffff;
    return s % n;
  };
}

test("through any run of rolls, scrolls and turns: the room is never under its box nor keeps the quick dice out, the box never covers a field that stood whole, and nothing in view moves but at the top or where room is short", () => {
  for (let seed = 1; seed <= 400; seed++) {
    const roll = dice(seed);
    let scroller = 130 + roll(620);
    let width = 356;
    let stood = null as Stood | null;
    let scrollTop = 0;
    for (let step = 0; step < 60; step++) {
      const what = roll(9);
      let drawn: number = stood?.drawn ?? LINE;
      let pinned: boolean = stood?.pinned ?? true;
      if (what < 5) {
        drawn = [LINE, 80, 112, 169, 209, 257, 293][roll(7)]!;
        pinned = drawn + 48 <= scroller;
      } else if (what < 8) scrollTop = roll(3) === 0 ? 0 : roll(700);
      else {
        if (roll(2)) width = width === 356 ? 300 : 356;
        else scroller = 130 + roll(620);
        pinned = drawn + 48 <= scroller;
      }
      const field: number = stood ? stood.room + GAP - scrollTop : LINE + GAP - scrollTop;
      const now = rollRoom({ was: stood, drawn, pinned, width, scroller, scrollTop, field });
      const at = `seed ${seed}, step ${step}`;
      assert.ok(now.room >= drawn && now.scrollTop >= 0, `${at}: the room is shorter than its box`);
      assert.ok(now.room <= Math.max(drawn, scroller - FIRST), `${at}: an empty room keeps the quick dice out`);
      const fieldNow = now.room + GAP - now.scrollTop;
      if (stood) {
        const past = field < (stood.pinned ? stood.drawn : 0);
        if (!past && pinned) assert.ok(fieldNow >= drawn, `${at}: the box covers the field`);
        const sameWidth = stood.width === width;
        const short = stood.room - scrollTop > scroller - FIRST;
        if (past && sameWidth && !short) assert.equal(fieldNow, field, `${at}: an option moved under the finger`);
        if (!past && sameWidth && drawn <= stood.room && stood.room <= scroller - FIRST && (!pinned || field >= drawn)) assert.equal(fieldNow, field, `${at}: the field moved for a roll that had room`);
        if (past && now.room > drawn) assert.ok(now.scrollTop === 0, `${at}: an empty room stays out of sight`);
      }
      stood = { room: now.room, drawn, pinned, width };
      scrollTop = now.scrollTop;
    }
  }
});

test("the line before the first roll stands only where the field, its line and the quick dice stay whole under it", () => {
  assert.equal(emptyLineFits(201, LINE), true, "320 x 568 at 130%");
  assert.equal(emptyLineFits(FIRST + LINE, LINE), true);
  assert.equal(emptyLineFits(FIRST + LINE - 1, LINE), false);
  assert.equal(emptyLineFits(139, LINE), false, "the same phone with the next step's row over the panel");
});

describe("the room the newest roll leaves", () => {
  test("goes to the rolls before it, as many as fit whole, and they fill it", () => {
    assert.deepEqual(shareRoom(133, 9), { lines: 4, list: 133, above: 0 }, "an attack after its damage at 1440 x 900");
    assert.deepEqual(shareRoom(196, 9), { lines: 6, list: 196, above: 0 }, "a save there");
    assert.deepEqual(shareRoom(64, 9), { lines: 2, list: 64, above: 0 });
    assert.deepEqual(shareRoom(63, 9), { lines: 1, list: 44, above: 19 });
  });

  test("with too few of them, or no room for one, the rest stands over the newest, which then ends at the field", () => {
    assert.deepEqual(shareRoom(133, 1), { lines: 1, list: 44, above: 89 });
    assert.deepEqual(shareRoom(133, 3), { lines: 3, list: 132, above: 1 });
    assert.deepEqual(shareRoom(133, 0), { lines: 0, list: 0, above: 133 });
    assert.deepEqual(shareRoom(31, 9), { lines: 0, list: 0, above: 31 });
    assert.deepEqual(shareRoom(0, 9), { lines: 0, list: 0, above: 0 });
  });

  test("no line is under 32 px or over 44, and the two parts are the whole room", () => {
    for (let left = 0; left <= 300; left++)
      for (let earlier = 0; earlier <= 9; earlier++) {
        const { lines, list, above } = shareRoom(left, earlier);
        assert.equal(list + above, left);
        assert.ok(lines <= earlier && above >= 0);
        if (lines > 0) assert.ok(list / lines >= 32 && list / lines <= 44, `${left} px for ${earlier}: ${list / lines}`);
        if (earlier * 32 >= left && left >= 128) assert.equal(above, 0, `${left} px for ${earlier}`);
      }
  });
});

describe("the rolls that stand in it", () => {
  const roll = (label: string, total: number): DiceRoll => ({ formula: "1d20", faces: [total], total, label });
  const line = (id: string, by: string, label: string, total = 12) => diceLine(id, `tag-${id}`, [roll(label, total)], { by, batch: id });
  const answer = (id: string, tag: string | undefined, test: AnswerLine["test"], choice?: 0 | 1): LogEntry =>
    ({ ...line(id, "gm", ""), data: { type: "roll", test, ...(choice === undefined ? {} : { choice }), dice: { formula: "1d20+2", faces: [20], total: 22 }, result: "pass", ...(tag === undefined ? {} : { tag }) } }) as LogEntry;
  const names = (log: LogEntry[], newest: string[], sent: string[] = []) => earlierRolls(recentRolls(log), newest, "me", (tag) => sent.includes(tag)).map((r) => r.label ?? r.rolls[0]!.label);

  test("the viewer's own rolls older than the newest, newest first, and nobody else's", () => {
    const log = [line("1", "me", "Scimitar"), line("2", "ana", "Stealth"), line("3", "me", "Scimitar damage"), line("4", "me", "Dexterity save"), line("5", "me", "Later")];
    assert.deepEqual(names(log, ["4"]), ["Scimitar damage", "Scimitar"], "a group save's roll made after it is no earlier one");
    assert.deepEqual(names(log, []), ["Later", "Dexterity save", "Scimitar damage", "Scimitar"], "while the newest waits the roll before it leads");
  });

  test("an answer this page sent, by its own test's name and verdict, and no other answer", () => {
    const dex = { kind: "save", choices: [{ ability: "str" }, { ability: "dex" }] } as AnswerLine["test"];
    const log = [answer("1", "mine", dex, 1), answer("2", "pats", dex), answer("3", undefined, dex)];
    const found = earlierRolls(recentRolls(log), [], "me", (tag) => tag === "mine");
    assert.deepEqual(found.map((r) => [r.label, r.verdict, r.rolls[0]!.total]), [["Dexterity save", "Natural 20, Pass", 22]]);
  });

  test("a roll's verdict is the one Recent rolls gives it", () => {
    const [natural] = earlierRolls(recentRolls([line("1", "me", "Scimitar", 1)]), [], "me", () => false);
    assert.equal(natural!.verdict, "Natural 1");
  });
});
