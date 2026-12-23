import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { keepAnswer, wentOn, type CardSpan, type CardView } from "./cardScroll.ts";

/** Three characters' answers, 150 px each from the total up to Roll, under an 80 px header, with a name and a choice over each. */
const ANSWERS: CardSpan[] = [
  { top: 150, bottom: 300 },
  { top: 420, bottom: 570 },
  { top: 690, bottom: 840 },
];
/** All the card holds: the third answer, its Fail button and the card's padding. */
const CONTENT = 910;
const totalOf = (i: number): CardSpan => ({ top: ANSWERS[i]!.bottom - 44, bottom: ANSWERS[i]!.bottom });

const card = (over: Partial<CardView>): CardView => ({ scroll: 0, was: 377, now: 320, cover: 80, answers: ANSWERS, focused: null, ...over });
const shows = (s: CardSpan, scroll: number, height: number, cover = 80) => s.top >= scroll + cover && s.bottom <= scroll + height;

describe("a roll card's answer in view as a lasting notice takes its room (FE4-OPUS-11)", () => {
  test("a request for three, scrolled to the third with its Total focused, keeps it as the notice comes and goes", () => {
    const focused = { answer: 2, field: totalOf(2) };
    const start = ANSWERS[2]!.bottom - 377;
    const under = keepAnswer(card({ scroll: start, focused }));
    assert.equal(under, start + 57, "the third's foot stays on the card's foot");
    assert.ok(shows(ANSWERS[2]!, under, 320));
    // It goes: the browser holds the scroll within what the taller card has left, and nothing else moves it.
    const gone = keepAnswer(card({ scroll: Math.min(under, CONTENT - 377), was: 320, now: 377, focused }));
    assert.equal(gone, under);
    assert.ok(shows(ANSWERS[2]!, gone, 377));
  });

  test("scrolled to the third with nothing focused, or with focus left behind on the first, it stays on the third", () => {
    const start = ANSWERS[2]!.bottom - 377;
    for (const focused of [null, { answer: 0, field: totalOf(0) }]) assert.equal(keepAnswer(card({ scroll: start, focused })), start + 57);
  });

  test("the first answer alone in view keeps its total and Send (FE4-OPUS-10)", () => {
    const one = card({ was: 305, now: 250, answers: ANSWERS.slice(0, 1) });
    assert.equal(keepAnswer(one), 50);
    assert.ok(shows(ANSWERS[0]!, 50, 250));
  });

  test("an answer already clear of the card's foot moves nothing", () => {
    assert.equal(keepAnswer(card({ scroll: 200, was: 377, now: 375, answers: ANSWERS.slice(0, 1) })), 200);
  });

  test("of two in view the one that showed more stays, and of equals the first", () => {
    // Both whole at 600 px tall: the first stays where it is, since it still shows.
    assert.equal(keepAnswer(card({ scroll: 60, was: 600, now: 400 })), 60);
    // The first shows its last 20 px and the second whole.
    assert.equal(keepAnswer(card({ scroll: 200, was: 377, now: 320 })), 250);
  });

  test("the share that showed counts, not its height, so a short answer whole in view wins over part of a tall one", () => {
    const answers = [{ top: 80, bottom: 480 }, { top: 500, bottom: 560 }];
    assert.equal(keepAnswer(card({ scroll: 200, was: 377, now: 320, answers })), 240);
  });

  test("focus on an answer's bonus keeps its Total and Send too, where all of it fits", () => {
    const focused = { answer: 1, field: { top: 420, bottom: 464 } };
    assert.equal(keepAnswer(card({ scroll: 193, was: 377, now: 320, focused })), 250);
  });

  test("only the lines that showed are kept, so an answer half in view is not pulled up whole", () => {
    // 100 px of the first showed: its foot was never in view.
    assert.equal(keepAnswer(card({ was: 250, now: 200, answers: ANSWERS.slice(0, 1) })), 50);
  });

  test("an answer taller than the room keeps Roll at its top, unless its Total has focus", () => {
    const tall = card({ was: 300, now: 200, answers: ANSWERS.slice(0, 1) });
    assert.equal(keepAnswer(tall), 70, "its top meets the header");
    const typed = keepAnswer({ ...tall, focused: { answer: 0, field: totalOf(0) } });
    assert.equal(typed, 100);
    assert.ok(shows(totalOf(0), typed, 200));
  });

  test("an answer whose top the header covered already keeps its foot", () => {
    assert.equal(keepAnswer(card({ scroll: 100, was: 200, now: 150, answers: ANSWERS.slice(0, 1) })), 150);
  });

  test("with every answer sent, or the card taller again, it scrolls nowhere", () => {
    assert.equal(keepAnswer(card({ scroll: 40, answers: [] })), 40);
    assert.equal(keepAnswer(card({ scroll: 40, was: 320, now: 377 })), 40);
  });
});

describe("whether the player went on from the first answer (FE4-OPUS-11)", () => {
  const view = { first: ANSWERS[0]!, answers: 3, focused: -1, scroll: 0, cover: 80 };

  test("focus in a later answer, or the first scrolled away under the header, is gone on", () => {
    assert.equal(wentOn({ ...view, focused: 2 }), true);
    assert.equal(wentOn({ ...view, scroll: 220 }), true, "its foot meets the header's");
  });

  test("a card just opened, one with any of the first in view or focus in it, and one with a single answer are not", () => {
    assert.equal(wentOn(view), false);
    assert.equal(wentOn({ ...view, scroll: 219 }), false);
    assert.equal(wentOn({ ...view, focused: 0 }), false);
    assert.equal(wentOn({ ...view, answers: 1, scroll: 400 }), false);
  });
});
