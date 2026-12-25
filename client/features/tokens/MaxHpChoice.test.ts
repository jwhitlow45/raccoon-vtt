import { assertFocus, fakeWindow, page, PageEvent, pointer, press, letGo, settled, type, type PageElement } from "../../components/testing/dom.ts";
import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, mock, test } from "node:test";
import type { LifeState } from "#shared/model.ts";
import { ask, ogre, tap, wait, type Ogre } from "./maxHpTestutil.ts";

let m: Ogre;
const open = async (cur: number, max: number, life?: LifeState, where?: "panel" | "sheet" | "band") => (m = await ogre({ cur, max }, life, where));
beforeEach(() => mock.timers.enable({ apis: ["setTimeout"] }));
afterEach(async () => {
  await m.leave();
  mock.timers.reset();
});

const inField = () => page.activeElement === m.field() && m.field().selectionStart === 0 && m.field().selectionEnd === m.field().value.length;
const names = () => m.row()?.querySelectorAll("button").map((b) => b.getAttribute("aria-label") ?? b.textContent);
/** The one of the two in the solid accent. */
const colored = () => {
  const solid = (["Fill", "Keep"] as const).filter((name) => m.button(name)?.getAttribute("data-kind") === "main");
  assert.equal(solid.length, 1);
  return solid[0];
};

describe("a raised Max HP asks before anything is sent", () => {
  test("a full creature: Fill is the likelier answer and sends both numbers in one op", async () => {
    await open(10, 10);
    await ask(m, 24);
    assert.deepEqual(m.sent, []);
    assert.deepEqual(m.now(), { cur: 10, max: 10, life: "alive" });
    assert.equal(m.field().value, "24", "the field keeps the number it asks about");
    assert.equal(m.row()!.getAttribute("aria-label"), "Max HP 24");
    assert.equal(m.words()!.textContent, "Max HP goes from 10 to 24. HP was full.");
    assert.deepEqual(names(), ["Cancel", "Fill HP: 24 of 24", "Keep HP: 10 of 24"]);
    assert.equal(colored(), "Fill");
    assertFocus(m.words(), "Enter goes to the words, never to a button");
    await press("Tab");
    assertFocus(m.button("Cancel"));
    await press("Tab");
    assertFocus(m.button("Fill"));
    await press("Enter");
    assert.deepEqual(m.sent, [{ kind: "set", max: 24, cur: 24 }]);
    assert.ok(m.row() === null);
    assert.ok(inField(), "focus is on the field with its number selected");
    await m.deliver();
    assert.deepEqual(m.now(), { cur: 24, max: 24, life: "alive" });
  });

  test("a hurt creature: Keep is the likelier answer, in the same place, and leaves HP alone", async () => {
    await open(7, 10);
    await ask(m, 24, "Tab");
    assertFocus(m.words(), "Tab goes to the words, not past them");
    assert.equal(m.words()!.textContent, "Max HP goes from 10 to 24. HP is 7.");
    assert.deepEqual(names(), ["Cancel", "Fill HP: 24 of 24", "Keep HP: 7 of 24"]);
    assert.equal(colored(), "Keep");
    await pointer(m.button("Keep")!);
    assert.deepEqual(m.sent, [{ kind: "set", max: 24 }]);
    await m.deliver();
    assert.deepEqual(m.now(), { cur: 7, max: 24, life: "alive" });
    assert.ok(inField());
  });

  test("a creature with no HP yet has Fill and Cancel only, and focus finds the field the section draws next", async () => {
    await open(0, 0);
    await ask(m, 24);
    assert.equal(m.words()!.textContent, "Max HP goes from 0 to 24.");
    assert.deepEqual(names(), ["Cancel", "Fill HP: 24 of 24"]);
    const was = m.field();
    await pointer(m.button("Fill")!);
    assert.deepEqual(m.sent, [{ kind: "set", max: 24, cur: 24 }]);
    assert.ok(m.field() !== was, "the lone field gave way to the pair");
    assert.ok(inField());
  });

  test("the same under a quick band, which takes the section's numbers and with them the section the field stood in", async () => {
    await open(0, 0, "alive", "band");
    await ask(m, 24);
    const was = m.field();
    await pointer(m.button("Fill")!);
    assert.deepEqual(m.sent, [{ kind: "set", max: 24, cur: 24 }]);
    assert.ok(m.field() !== was, "the lone field gave way to the pair");
    assert.ok(inField());
  });

  test("Cancel and Escape send nothing, put the stored maximum back and give focus to the field", async () => {
    for (const how of ["Cancel", "Escape", "Escape on a button"] as const) {
      await open(10, 10);
      await ask(m, 24);
      if (how === "Cancel") await pointer(m.button("Cancel")!);
      else {
        if (how === "Escape on a button") await press("Tab");
        let used = false;
        const after = (e: Event) => void (used = e.defaultPrevented);
        globalThis.window.addEventListener("keydown", after);
        await press("Escape");
        globalThis.window.removeEventListener("keydown", after);
        assert.deepEqual([used, m.selected()], [true, true], "the key is used up, or it would close the panel");
      }
      assert.deepEqual(m.sent, [], how);
      assert.ok(m.row() === null, how);
      assert.equal(m.field().value, "10", how);
      assert.ok(inField(), how);
      m.field().blur();
      await settled();
      assert.deepEqual(m.sent, [], `${how}, then leaving the field`);
      await m.leave();
    }
    await open(1, 1);
  });

  test("an input method's own Escape is not Cancel", async () => {
    await open(10, 10);
    await ask(m, 24);
    await press("Escape", { isComposing: true });
    assert.ok(m.row());
  });

  test("a lower number, an equal one, and any for a creature that is down are sent as typed", async () => {
    await open(10, 10);
    await ask(m, 5);
    assert.deepEqual([m.sent, m.row() === null], [[{ kind: "set", max: 5 }], true]);
    await ask(m, 5);
    assert.equal(m.sent.length, 1);
    await m.leave();
    await open(0, 10, "dying");
    await ask(m, 24);
    assert.deepEqual([m.sent, m.row() === null], [[{ kind: "set", max: 24 }], true]);
  });
});

describe("the number typed last is the one that counts", () => {
  test("a new raise typed while the row shows asks anew", async () => {
    await open(10, 10);
    await ask(m, 24);
    m.field().focus();
    await settled();
    await press("3");
    assert.ok(m.row() === null, "gone at the first key");
    assert.equal(m.field().value, "3", "and the key is kept");
    await press("0");
    await press("Enter");
    assert.equal(m.row()!.getAttribute("aria-label"), "Max HP 30");
    await pointer(m.button("Fill")!);
    assert.deepEqual(m.sent, [{ kind: "set", max: 30, cur: 30 }]);
  });

  test("a lower number typed while the row shows is sent, and typing the old target again needs its own commit", async () => {
    await open(10, 10);
    await ask(m, 24);
    m.field().focus();
    await settled();
    await type("24");
    assert.ok(m.row() === null, "the row does not come back for a number not entered");
    await press("Backspace");
    await press("Backspace");
    await type("5");
    await press("Enter");
    assert.deepEqual(m.sent, [{ kind: "set", max: 5 }]);
  });

  test("Fill, then 3 typed, gives 3 and never 243", async () => {
    for (const [cur, max] of [[10, 10], [0, 0]] as const) {
      await open(cur, max);
      await ask(m, 24);
      await pointer(m.button("Fill")!);
      await type("3");
      assert.equal(m.field().value, "3");
      await m.leave();
    }
    await open(1, 1);
  });

  test("Fill, then Tab, sends nothing more", async () => {
    await open(10, 10);
    await ask(m, 24);
    await pointer(m.button("Fill")!);
    await press("Tab");
    await m.deliver();
    assert.equal(m.sent.length, 1);
  });

  test("back into the field and out again leaves the row, and Cancel still puts the maximum back", async () => {
    await open(10, 10);
    await ask(m, 24);
    m.field().focus();
    await settled();
    m.other.focus();
    await settled();
    assert.deepEqual([m.sent, m.said], [[], []]);
    await pointer(m.button("Cancel")!);
    assert.equal(m.field().value, "10");
  });

  test("Escape in the field drops the number and its row", async () => {
    await open(10, 10);
    await ask(m, 24);
    m.field().focus();
    await settled();
    await press("Escape");
    assert.deepEqual([m.row() === null, m.field().value, m.sent], [true, "10", []]);
  });
});

describe("a change from elsewhere under an open row", () => {
  test("to the maximum closes it, sends nothing, and the field follows", async () => {
    await open(10, 10);
    await ask(m, 24);
    await m.remoteHp({ kind: "set", max: 12 });
    assert.deepEqual([m.row() === null, m.field().value, m.sent], [true, "12", []]);
    assert.ok(inField(), "focus was in the row");
    await m.remoteHp({ kind: "set", max: 30 });
    assert.equal(m.field().value, "30");
    assert.ok(inField(), "still selected whole");
    await press("Tab");
    assert.deepEqual(m.sent, [], "a field nobody typed in sends nothing");
  });

  test("to HP alone keeps it, and its words and Keep follow", async () => {
    await open(10, 10);
    await ask(m, 24);
    await m.remoteHp({ kind: "damage", amount: 4 } as never);
    assert.equal(m.words()!.textContent, "Max HP goes from 10 to 24. HP is 6.");
    assert.equal(m.button("Keep")!.getAttribute("aria-label"), "Keep HP: 6 of 24");
    assertFocus(m.words(), "the same row, with its focus");
  });

  test("the creature going down closes it and saves the maximum alone, with focus on Fill going to the field and focus elsewhere staying", async () => {
    await open(10, 10);
    await ask(m, 24);
    await press("Tab");
    await m.remoteLife("dying");
    assert.deepEqual([m.row() === null, m.field().value, m.sent], [true, "24", [{ kind: "set", max: 24 }]]);
    assert.ok(inField());
    await m.deliver();
    assert.equal(m.now().life, "dying");
    await m.leave();

    await open(10, 10);
    await ask(m, 24);
    m.other.focus();
    await settled();
    await m.remoteLife("dying");
    assert.deepEqual([m.row() === null, m.field().value], [true, "24"]);
    assertFocus(m.other);
  });

  test("a Fill pressed before the page drew that the creature went down saves the maximum alone", async () => {
    await open(10, 10);
    await ask(m, 24);
    const fill = m.button("Fill")!;
    fill.dispatchEvent(new PageEvent("pointerdown", { pointerType: "mouse" }));
    // The change is in the store and the click lands before anything is drawn.
    const down = m.remoteHp({ kind: "damage", amount: 10 } as never);
    fill.dispatchEvent(new PageEvent("click", { detail: 1, pointerType: "mouse" }));
    await down;
    assert.deepEqual(m.sent, [{ kind: "set", max: 24 }]);
    await m.deliver();
    assert.equal(m.now().cur, 0);
  });

  test("a Fill pressed before the page drew a newer maximum sends nothing", async () => {
    await open(10, 10);
    await ask(m, 24);
    const fill = m.button("Fill")!;
    fill.dispatchEvent(new PageEvent("pointerdown", { pointerType: "mouse" }));
    const raised = m.remoteHp({ kind: "set", max: 12 });
    fill.dispatchEvent(new PageEvent("click", { detail: 1, pointerType: "mouse" }));
    await raised;
    assert.deepEqual([m.sent, m.field().value], [[], "12"]);
  });
});

describe("how the row is reached", () => {
  test("left by a tap elsewhere, focus stays there and the words are said once", async () => {
    await open(10, 10);
    m.field().focus();
    await settled();
    await type("24");
    await tap(m.elsewhere);
    assertFocus(m.elsewhere);
    assert.ok(m.row());
    await wait(80);
    assert.deepEqual(m.said, ["Max HP goes from 10 to 24. HP was full."]);
    await pointer(m.button("Cancel")!);
    m.field().focus();
    await settled();
    await type("24");
    await tap(m.elsewhere);
    await wait(80);
    assert.equal(m.said.length, 2, "asked again, said again");
  });

  test("left by a key, nothing is said, since focus reads the words", async () => {
    await open(10, 10);
    await ask(m, 24);
    await wait(80);
    assert.deepEqual(m.said, []);
  });

  test("a row gone before the voice speaks is not said", async () => {
    await open(10, 10);
    m.field().focus();
    await settled();
    await type("24");
    await tap(m.elsewhere);
    await pointer(m.button("Cancel")!);
    await wait(80);
    assert.deepEqual(m.said, []);
  });

  test("the second click of a double click that opened the row answers nothing", async () => {
    await open(10, 10);
    await ask(m, 24);
    await pointer(m.button("Fill")!, { detail: 2 });
    assert.deepEqual(m.sent, []);
    assert.ok(m.row());
  });

  test("a browser that gives no focus to a pressed button still ends on the field", async () => {
    await open(10, 10);
    await ask(m, 24);
    await pointer(m.button("Keep")!, { focuses: false });
    assert.ok(inField());
  });

  test("Enter held on Fill never leaves the field it lands in", async () => {
    await open(10, 10);
    await ask(m, 24);
    await press("Tab");
    await press("Tab");
    await press("Enter", { held: true });
    assert.ok(inField());
    await press("Enter", { repeat: true, held: true });
    await press("Enter", { repeat: true, held: true });
    assert.ok(inField());
    await letGo("Enter");
    assert.equal(m.sent.length, 1);
  });

  for (const focuses of [true, false]) test(`a press on a button under the field that takes ${focuses ? "" : "no "}focus clicks before the row is drawn, which it never answers`, async () => {
    await open(7, 10);
    m.field().focus();
    await settled();
    await type("24");
    const there: boolean[] = [];
    m.elsewhere.addEventListener("click", () => there.push(m.row() !== null));
    await tap(m.elsewhere, { focuses });
    assert.deepEqual(there, [false], "the row would have moved the button from under the finger");
    assert.deepEqual([m.sent, m.row() === null], [[], false]);
    await tap(m.button("Fill")!, { detail: 2 });
    assert.deepEqual([m.sent, m.row() === null], [[], false], "the second half of a double tap");
    await pointer(m.elsewhere);
    assert.ok(m.row(), "a press later on leaves it there");
    await pointer(m.button("Keep")!);
    assert.deepEqual([m.sent, m.row() === null], [[{ kind: "set", max: 24 }], true]);
  });

  test("a click whose press was not on the row answers nothing, and a whole press does", async () => {
    await open(7, 10);
    await ask(m, 24);
    m.button("Fill")!.dispatchEvent(new PageEvent("click", { detail: 1, pointerType: "touch" }));
    await settled();
    assert.deepEqual([m.sent, m.row() === null], [[], false]);
    await pointer(m.button("Fill")!);
    assert.deepEqual([m.sent.length, m.row() === null], [1, true]);
  });

  test("with no press, as the phone keyboard's Done leaves it, the row is there at once", async () => {
    await open(7, 10);
    m.field().focus();
    await settled();
    await type("24");
    m.field().blur();
    await settled();
    assert.ok(m.row());
  });

  for (const [what, button, types] of [
    ["a right click", 2, ["pointerdown", "contextmenu"]],
    ["a right click with no menu told", 2, ["pointerdown"]],
    ["a press", 0, ["pointerdown"]],
  ] as const) test(`${what} in the field whose release is never told does not hold back the row that Enter then asks for`, async () => {
    await open(7, 10);
    m.field().focus();
    await settled();
    for (const type of types) m.field().dispatchEvent(new PageEvent(type, { button }));
    await ask(m, 24);
    assertFocus(m.words());
  });

  test("the button held as the window loses the focus: the row comes then, with no other press", async () => {
    await open(7, 10);
    m.field().focus();
    await settled();
    await type("24");
    m.elsewhere.dispatchEvent(new PageEvent("pointerdown", { button: 0 }));
    m.elsewhere.focus();
    await settled();
    assert.ok(m.row() === null, "a click may still come");
    for (const { fn } of fakeWindow.listeners.get("blur") ?? []) fn(new PageEvent("blur", { bubbles: false }));
    await wait(5);
    assert.ok(m.row());
    assert.deepEqual(m.sent, []);
  });

  test("a screen reader's click, which comes with no press, answers", async () => {
    await open(7, 10);
    await ask(m, 24);
    m.button("Keep")!.dispatchEvent(new PageEvent("click", { detail: 1, pointerType: "" }));
    await settled();
    assert.deepEqual(m.sent, [{ kind: "set", max: 24 }]);
  });
});

describe("a number typed is dropped by Cancel and Escape alone", () => {
  test("a field taken away with a number typed sends the maximum alone", async () => {
    await open(10, 10);
    m.field().focus();
    await settled();
    await type("24");
    await m.takeAway();
    assert.deepEqual(m.sent, [{ kind: "set", max: 24 }]);
    await m.bringBack();
    assert.deepEqual([m.field().value, m.row() === null], ["24", true]);
  });

  test("a row that goes with its section, however it opened, saves the maximum once, leaves HP alone and is not said", async () => {
    for (const by of ["tap", "Enter", "Tab"] as const) {
      await open(7, 10);
      if (by === "tap") {
        m.field().focus();
        await settled();
        await type("24");
        await tap(m.elsewhere);
      } else await ask(m, 24, by);
      assert.deepEqual([m.sent, m.row() === null], [[], false], by);
      await m.takeAway();
      assert.deepEqual(m.sent, [{ kind: "set", max: 24 }], by);
      await m.deliver();
      assert.deepEqual(m.now(), { cur: 7, max: 24, life: "alive" }, by);
      await wait(80);
      assert.deepEqual(m.said, [], by);
      await m.bringBack();
      assert.deepEqual([m.field().value, m.row() === null], ["24", true], by);
      await m.leave();
    }
    await open(1, 1);
  });

  test("one press that asks and takes the section away before the row is drawn saves it too", async () => {
    await open(10, 10);
    m.field().focus();
    await settled();
    await type("24");
    m.field().blur();
    await m.takeAway();
    assert.deepEqual(m.sent, [{ kind: "set", max: 24 }]);
  });

  test("once answered or cancelled, the section goes with nothing more to send", async () => {
    for (const [name, sends] of [["Fill", 1], ["Keep", 1], ["Cancel", 0]] as const) {
      await open(7, 10);
      await ask(m, 24);
      await pointer(m.button(name)!);
      await m.takeAway();
      assert.equal(m.sent.length, sends, name);
      await m.leave();
    }
    await open(7, 10);
    await ask(m, 24);
    m.field().focus();
    await settled();
    await press("Escape");
    await m.takeAway();
    assert.deepEqual(m.sent, []);
  });

  test("a number typed over the one asked about is the one saved", async () => {
    await open(10, 10);
    await ask(m, 24);
    m.field().focus();
    await settled();
    await type("30");
    await m.takeAway();
    assert.deepEqual(m.sent, [{ kind: "set", max: 30 }]);
    await m.leave();

    // Another way to write the same number leaves the row, and is saved once.
    await open(10, 10);
    await ask(m, 24);
    m.field().focus();
    await settled();
    m.field().setSelectionRange(0, 0);
    await press("0");
    assert.deepEqual([m.field().value, m.row() === null], ["024", false]);
    await m.takeAway();
    assert.deepEqual(m.sent, [{ kind: "set", max: 24 }]);
  });

  test("a section that goes as someone else sets a newer maximum leaves theirs", async () => {
    await open(10, 10);
    await ask(m, 24);
    void m.remoteHp({ kind: "set", max: 12 });
    await m.takeAway();
    assert.deepEqual([m.sent, m.now().max], [[], 12]);
  });

  test("another creature drawn in its place takes the question with it, and is asked nothing", async () => {
    await open(10, 10);
    await ask(m, 24);
    await m.showTroll();
    assert.deepEqual([m.sent, m.sentToTroll], [[{ kind: "set", max: 24 }], []]);
    assert.deepEqual([m.drawn(), m.row() === null], [false, true], "its own fields stand behind its own pencil");
    await m.takeAway();
    assert.equal(m.sent.length + m.sentToTroll.length, 1);
  });
});

describe("a creature with no HP given some while a maximum is typed for it", () => {
  const given = async (by: "Enter" | "Tab" | "tap") => {
    await open(0, 0);
    m.field().focus();
    await settled();
    await type("30");
    const typedIn = m.field();
    assert.equal(m.note(), "No HP yet.");
    await m.remoteHp({ kind: "set", cur: 12, max: 12 });
    assert.ok(m.field() === typedIn, "the field stays under the typist");
    assert.deepEqual([m.field().value, m.note()], ["30", "HP is 12 of 12."], "and the line over it is true");
    if (by === "tap") await tap(m.elsewhere);
    else await press(by);
    assert.equal(m.words()?.textContent, "Max HP goes from 12 to 30. HP was full.", by);
    assert.deepEqual([m.field().value, m.sent, m.note()], ["30", [], "HP is 12 of 12."], by);
  };
  const ends = {
    Fill: { sent: [{ kind: "set", max: 30, cur: 30 }], field: "30" },
    Keep: { sent: [{ kind: "set", max: 30 }], field: "30" },
    Cancel: { sent: [], field: "12" },
  };
  for (const by of ["Enter", "Tab", "tap"] as const) {
    test(`left by ${by}, it asks from the HP given, and each answer ends on the pair`, async () => {
      for (const name of ["Fill", "Keep", "Cancel"] as const) {
        await given(by);
        await pointer(m.button(name)!);
        assert.deepEqual([m.sent, m.field().value, m.row() === null, m.note()], [ends[name].sent, ends[name].field, true, null], name);
        assert.ok(inField(), name);
        await m.leave();
      }
      await given(by);
      await m.takeAway();
      assert.deepEqual(m.sent, [{ kind: "set", max: 30 }], "gone unanswered");
    });
  }
});

/** The room's own Escape runs in these (pages/RoomChrome.tsx useEscape), and a sheet over the whole screen closes on an Escape nobody used. */
describe("Escape while the question stands", () => {
  const start = async (where: "panel" | "sheet") => {
    await open(10, 10, "alive", where);
    await ask(m, 24);
    assert.ok(m.row());
  };
  const dropped = (what: string) => assert.deepEqual([m.row() === null, m.field()?.value, m.sent], [true, "10", []], what);

  test("in the field, it drops the number though a sheet closes on that same key", async () => {
    await start("sheet");
    m.field().focus();
    await settled();
    await press("Escape");
    assert.deepEqual([m.drawn(), m.sent], [false, []]);
    await m.bringBack();
    dropped("as the panel opens again");
  });

  for (const where of ["panel", "sheet"] as const) {
    test(`outside a text field it is Cancel and closes nothing else, in a ${where}`, async () => {
      const from = {
        "the words": () => m.words()!.focus(),
        "Fill": () => m.button("Fill")!.focus(),
        "nothing": () => page.focused?.blur(),
        ...(where === "panel" ? { "another panel's button": () => m.elsewhere.focus() } : null),
      };
      for (const [what, focus] of Object.entries(from)) {
        await start(where);
        focus();
        await settled();
        await press("Escape");
        dropped(`from ${what}`);
        assert.deepEqual([m.drawn(), m.selected()], [true, true], `from ${what}, it closes nothing else`);
        assert.equal(inField(), ["the words", "Fill"].includes(what), `from ${what}, focus goes on from the row alone`);
        await m.leave();
      }
      await start(where);
      page.focused?.blur();
      await press("Escape");
      await press("Escape");
      assert.deepEqual([m.drawn(), m.selected(), m.sent], where === "sheet" ? [false, true, []] : [true, false, []], "the Escape after it closes what is next");
    });
  }

  test("in another panel's text field it leaves that field, and the next one is Cancel", async () => {
    await start("panel");
    m.other.focus();
    await settled();
    await press("Escape");
    assertFocus(m.elsewhere);
    assert.ok(m.row(), "the question stands");
    await press("Escape");
    dropped("the next one");
    assertFocus(m.elsewhere, "focus stays where it was");
    assert.ok(m.selected());
  });

  for (const where of ["panel", "sheet"] as const) {
    const held = async () => {
      await open(10, 10, "alive", where);
      m.field().focus();
      await settled();
      await type("24");
      // A press beside the field, let go off its button: its click may still come, so the row waits.
      const on = m.field().closest("section")!;
      on.dispatchEvent(new PageEvent("pointerdown", { button: 0 }));
      m.field().blur();
      on.dispatchEvent(new PageEvent("pointerup", { button: 0 }));
      await settled();
      assert.ok(m.row() === null, "the row is still to come");
    };

    test(`before its row is drawn it is Cancel too and closes nothing else, in a ${where}`, async () => {
      await held();
      await press("Escape");
      dropped("the raise is taken back");
      assert.deepEqual([m.drawn(), m.selected()], [true, true]);
      await wait(450);
      dropped("and no row comes after");
      await press("Escape");
      assert.deepEqual([m.drawn(), m.selected(), m.sent], where === "sheet" ? [false, true, []] : [true, false, []], "the Escape after it closes what is next");
    });

    test(`the section gone before the row is drawn saves the maximum alone, as with the row there, in a ${where}`, async () => {
      await held();
      await m.takeAway();
      assert.deepEqual(m.sent, [{ kind: "set", max: 24 }]);
    });

    test(`the row that came after the wait takes Escape in its turn, in a ${where}`, async () => {
      await held();
      await wait(450);
      assert.ok(m.row());
      await press("Escape");
      dropped("from the row");
      assert.deepEqual([m.drawn(), m.selected()], [true, true]);
    });
  }

  test("before its row is drawn, a change from elsewhere ends it as it does the row's question", async () => {
    for (const [what, change, sent] of [
      ["the creature goes down", () => m.remoteLife("dying"), [{ kind: "set", max: 24 }]],
      ["a newer maximum", () => m.remoteHp({ kind: "set", max: 40 }), []],
    ] as const) {
      await open(10, 10);
      m.field().focus();
      await settled();
      await type("24");
      m.elsewhere.dispatchEvent(new PageEvent("pointerdown", { button: 0 }));
      m.elsewhere.focus();
      await settled();
      await change();
      assert.deepEqual([m.row() === null, m.sent], [true, sent], what);
      await m.leave();
    }
    await open(1, 1);
  });

  test("under a dialog it waits until that closes", async () => {
    await start("panel");
    const over = page.createElement("dialog") as PageElement & { open: boolean; showModal(): void };
    page.body.appendChild(over);
    over.showModal();
    over.setAttribute("aria-modal", "true");
    page.focused?.blur();
    await press("Escape");
    assert.equal(over.open, false);
    assert.ok(m.row(), "the key was the dialog's");
    over.parentNode!.removeChild(over);
    await press("Escape");
    dropped("once it closed");
  });

  test("in a sheet put away it takes no key, and stands as the sheet comes back", async () => {
    await start("sheet");
    await m.hide();
    page.focused?.blur();
    await press("Escape");
    assert.equal(m.selected(), false, "the key went to what is on show");
    await m.bringBack();
    assert.ok(m.row());
    assert.deepEqual(m.sent, []);
  });
});

test("the number asked about typed again another way is the field's to send, also once the creature goes down", async () => {
  await open(10, 10);
  await ask(m, 24);
  m.field().focus();
  await settled();
  m.field().setSelectionRange(0, 0);
  await press("0");
  assert.equal(m.field().value, "024");
  await m.remoteLife("dying");
  assert.deepEqual([m.row() === null, m.field().value, m.sent], [true, "024", []]);
  const { cur } = m.now();
  await press("Tab");
  assert.deepEqual([m.sent, m.now().cur], [[{ kind: "set", max: 24 }], cur]);
});
