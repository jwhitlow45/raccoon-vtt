import assert from "node:assert/strict";
import { describe, test } from "node:test";
import fc from "fast-check";
import { holds } from "#shared/propertyTestutil.ts";
import { bandCovers, bandMost, bandSticks, holdBand, leftToScroll, panelShape, scrollAlong, type BandHold, type BandRead } from "./bandSticks.ts";

/** An upright phone's panel, its sheet over the whole screen, with nothing typed. */
const phone = (over: Partial<BandRead> = {}): BandRead => ({ size: { width: 390, height: 700 }, band: 149, typing: false, touch: true, shape: "filled|", ...over });
const tall = (height: number, width = 390) => ({ size: { width, height } });

/** The band's choice after each read in turn. */
function after(...reads: BandRead[]): BandHold {
  return reads.reduce<BandHold | null>((kept, read) => holdBand(kept, read), null)!;
}

describe("a band sticks where it leaves the panel room", () => {
  test("its resting height and 60 px for the roll header take at most two fifths of the scroll area", () => {
    for (const [band, room, sticks] of [
      [149, 855, true],
      [174, 855, true],
      [175, 647, true],
      [149, 730, true],
      [149, 541, true],
      [175, 541, false],
      [149, 646, true],
      [149, 528, true],
      [149, 523, true],
      [149, 522, false],
      [175, 588, true],
      [175, 587, false],
      [149, 444, false],
      [174, 328, false],
      [149, 280, false],
      [175, 201, false],
      [149, 220, false],
    ] as const)
      assert.equal(bandSticks(band, room), sticks, `${band} px of ${room}`);
  });

  test("a hidden panel, with no height at all, sticks nothing", () => {
    assert.equal(bandSticks(0, 0), false);
    assert.equal(bandSticks(149, 0), false);
  });

  test("two panels: a pane of 540 px sticks its band, and one of 315 px beside it does not", () => {
    assert.equal(after(phone({ ...tall(540, 360), touch: false })).sticks, true);
    assert.equal(after(phone({ ...tall(315, 360), touch: false })).sticks, false);
  });

  test("a stuck band leaves at least 88 px of the area as it is now under it", () => {
    assert.equal(bandMost(380), 292);
    assert.equal(bandMost(60), 0);
  });
});

describe("what a stuck band covers past the scroll padding", () => {
  test("before the first roll its strip counts, over the panel's padding", () => {
    assert.equal(bandCovers({ band: 149, header: 0, padTop: 16, scrollPadding: 0 }), 165);
    assert.equal(bandCovers({ band: 149, header: 0, padTop: 4, scrollPadding: 0 }), 153);
  });
  test("under the roll header, which the scroll padding holds, it is the band alone", () => {
    assert.equal(bandCovers({ band: 197, header: 61, padTop: 16, scrollPadding: 61 }), 197);
  });
  test("a roll header not yet in the scroll padding counts until it is", () => {
    assert.equal(bandCovers({ band: 149, header: 61, padTop: 16, scrollPadding: 0 }), 210);
  });
});

describe("while someone types (D-261222-586)", () => {
  test("a keyboard shortens the area under a stuck band, and it stays, through Apply and the keyboard closing", () => {
    const typing = after(phone(), phone({ typing: true }), phone({ typing: true, ...tall(380) }));
    assert.equal(typing.sticks, true);
    const applied = holdBand(typing, phone({ ...tall(380) }));
    assert.equal(applied.sticks, true, "a tap on Apply takes focus before the keyboard closes");
    const closed = holdBand(applied, phone());
    assert.equal(closed.sticks, true);
    assert.equal(closed.area.held, false);
  });

  test("an area that grew shorter with nothing typed is read as it is", () => {
    assert.equal(after(phone(), phone({ ...tall(380) })).sticks, false);
  });

  test("a computer opens no on-screen keyboard: a window made shorter is read, the field in focus or not", () => {
    const mouse = { touch: false, typing: true } as const;
    assert.equal(after(phone(mouse), phone({ ...mouse, ...tall(380) })).sticks, false);
  });

  test("a held area goes as the panel changes width", () => {
    assert.equal(after(phone(), phone({ typing: true }), phone({ typing: true, ...tall(380) }), phone({ typing: true, ...tall(380, 700) })).sticks, false);
  });

  test("the sheet brought back to rest with the keyboard up: held while the field has focus, then read afresh", () => {
    const typing = after(phone(), phone({ typing: true }), phone({ typing: true, ...tall(380) }));
    const back = holdBand(typing, phone({ typing: true, ...tall(300), shape: "|" }));
    assert.equal(back.sticks, true);
    const left = holdBand(back, phone({ ...tall(300), shape: "|" }));
    assert.equal(left.sticks, false);
    assert.equal(holdBand(left, phone({ ...tall(444), shape: "|" })).sticks, false, "the sheet at rest is 444 px tall, and never its old height");
  });

  test("a sheet expanded with the field in focus sticks its band once the field is left", () => {
    const rest = phone({ ...tall(444), shape: "|" });
    const up = holdBand(after(rest, { ...rest, typing: true }), phone({ typing: true }));
    assert.equal(up.sticks, false, "nothing moves under the field");
    assert.equal(holdBand(up, phone()).sticks, true);
  });

  test("the bar between two panels moved by touch with the field in focus: held, then read afresh", () => {
    const pane = (height: number, share: string, typing: boolean) => phone({ size: { width: 360, height }, shape: `|${share}`, typing });
    const moved = after(pane(560, "700", false), pane(560, "700", true), pane(420, "drag 456", true), pane(400, "500", true));
    assert.equal(moved.sticks, true);
    assert.equal(holdBand(moved, pane(400, "500", false)).sticks, false);
  });

  test("a band that grew a line while someone types stays, and is read again once they stop", () => {
    const at = (band: number, typing: boolean) => phone({ ...tall(541), band, typing });
    const grown = after(at(149, false), at(149, true), at(175, true));
    assert.equal(grown.sticks, true);
    assert.equal(holdBand(grown, at(175, false)).sticks, false);
  });

  test("a read that changes nothing hands back the same choice, so nothing draws again", () => {
    const typing = after(phone(), phone({ typing: true }), phone({ typing: true, ...tall(380) }));
    assert.equal(holdBand(typing, phone({ typing: true, ...tall(380) })), typing);
    const back = holdBand(typing, phone({ typing: true, ...tall(300), shape: "|" }));
    assert.equal(holdBand(back, phone({ typing: true, ...tall(300), shape: "|" })), back);
  });
});

/** Any run of reads at one width: areas, focus, the sheet's and the split's changes, and a band that grows and shrinks a line. */
const reads = fc.array(
  fc.record({
    height: fc.integer({ min: 0, max: 900 }),
    band: fc.constantFrom(149, 174, 175),
    typing: fc.boolean(),
    shape: fc.constantFrom("|", "filled|", "|500", "|700", "|drag 312"),
  }),
  { minLength: 1, maxLength: 25 },
);

test("on a touch device a band never comes loose while a field in the panel has focus", () => {
  holds(
    fc.property(reads, (steps) => {
      let kept: BandHold | null = null;
      for (const s of steps) {
        const next = holdBand(kept, { size: { width: 390, height: s.height }, band: s.band, typing: s.typing, touch: true, shape: s.shape });
        if (kept?.sticks && s.typing) assert.equal(next.sticks, true);
        kept = next;
      }
    }),
    1000,
  );
});

test("with no field in focus the plain rule holds once the area is back at its size, or the sheet or the split has changed", () => {
  holds(
    fc.property(reads, fc.boolean(), (steps, touch) => {
      let kept: BandHold | null = null;
      // What a keyboard may have shortened since the area was last read as it is.
      let full = 0;
      let shape: string | null = null;
      for (const s of steps) {
        const next = holdBand(kept, { size: { width: 390, height: s.height }, band: s.band, typing: s.typing, touch, shape: s.shape });
        const settled = !s.typing && (s.height >= full || s.shape !== shape);
        if (!touch || settled) assert.equal(next.sticks, bandSticks(s.band, s.height));
        // Changes while a field has focus wait for it, so only a read without one brings the test's own size and shape up to date.
        if (!s.typing) shape = s.shape;
        full = !touch || settled ? s.height : Math.max(full, s.height);
        kept = next;
      }
    }),
    1000,
  );
});

test("the panel's shape is the sheet's state and the split around it", () => {
  const around = (marks: Record<string, string>) => ({ closest: (selector: string) => Object.entries(marks).flatMap(([name, value]) => (selector === `[${name}]` ? [{ getAttribute: () => value }] : []))[0] ?? null }) as unknown as Element;
  const marked: Record<string, string>[] = [{}, { "data-rvtt-sheet": "filled" }, { "data-split-room": "500" }, { "data-split-room": "drag 312" }];
  const shapes = marked.map((marks) => panelShape(around(marks)));
  assert.equal(new Set(shapes).size, shapes.length);
  assert.equal(panelShape(around({ "data-rvtt-sheet": "" })), panelShape(around({ "data-split-room": "" })), "a sheet at rest and one panel are the plain shape");
});

describe("the panel scrolls along with a band that changes its height", () => {
  const step = (over: Partial<Parameters<typeof scrollAlong>[0]>) => scrollAlong({ by: 48, held: false, typing: false, pushed: 0, ...over });

  test("by the difference, up and down", () => {
    assert.deepEqual(step({}), { along: 48, pushed: 0 });
    assert.deepEqual(step({ by: -48 }), { along: -48, pushed: 0 });
  });

  test("not while an amount is half typed in a band that would move with it, and what that pushed comes back unscrolled", () => {
    assert.deepEqual(step({ typing: true, by: 90 }), { along: 0, pushed: 90 });
    assert.deepEqual(step({ typing: true, by: -30, pushed: 90 }), { along: 0, pushed: 60 });
    assert.deepEqual(step({ by: -138, pushed: 90 }), { along: -48, pushed: 0 });
  });

  test("a band that stands still however far the panel scrolls goes by the whole difference, typing or not", () => {
    assert.deepEqual(step({ held: true, typing: true, by: 90 }), { along: 90, pushed: 0 });
    assert.deepEqual(step({ held: true, by: -90, pushed: 90 }), { along: -90, pushed: 0 });
  });

  test("only by what nothing else has scrolled yet", () => {
    for (const [along, done, left] of [[48, 0, 48], [48, 48, 0], [48, 20, 28], [48, 109, 0], [48, -30, 48], [-48, 0, -48], [-48, -48, 0], [-48, -20, -28], [-48, 30, -48], [0, 48, 0], [0, -48, 0]] as const) assert.equal(leftToScroll(along, done), left, `${along} px with ${done} done`);
  });

  test("after any changes that cancel out, what was scrolled and what was pushed do too", () => {
    holds(
      fc.property(fc.array(fc.record({ by: fc.integer({ min: -120, max: 120 }).filter((n) => n !== 0), typing: fc.boolean() }), { maxLength: 20 }), (steps) => {
        let pushed = 0;
        let scrolled = 0;
        let height = 0;
        const take = (by: number, typing: boolean) => {
          const next = scrollAlong({ by, held: false, typing, pushed });
          pushed = next.pushed;
          scrolled += next.along;
          height += by;
          assert.ok(pushed >= 0);
          assert.equal(scrolled + pushed, height);
        };
        // The band is never shorter than it began.
        for (const { by, typing } of steps) if (height + by >= 0) take(by, typing);
        if (height > 0) take(-height, false);
        assert.deepEqual({ scrolled, pushed }, { scrolled: 0, pushed: 0 });
      }),
      500,
    );
  });
});
