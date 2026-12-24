import { assertFocus, fakeWindow, page, PageEvent, place, pointer, press, settled, type, type PageInput } from "../../components/testing/dom.ts";
import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, test } from "node:test";
import { leaveField } from "../../lib/escape.ts";
import { theme } from "../../lib/theme.ts";
import type { HeaderRename } from "./CreatureHeader.tsx";

const { createElement } = await import("react");
const { createRoot } = await import("react-dom/client");
const { FOCUS_MS } = await import("../../components/Tooltip.tsx");
const { CreatureHeader } = await import("./CreatureHeader.tsx");

let at = place();
let root = createRoot(at.root as never);
let sent: string[] = [];
const onRename = (name: string) => void sent.push(name);
const goblin = (rename: Partial<HeaderRename> | null = {}, name = "Goblin (3)", spokenName: string | undefined = "Goblin 3") =>
  createElement(CreatureHeader, {
    picture: { image: undefined, shape: "circle", aspect: 1, ring: theme.color.ally, initials: "Go" },
    name,
    spokenName,
    rename: rename && { value: "Goblin", label: "Token name", onRename, ...rename },
    focusable: true,
    line: { kind: "Monster", size: "Small (5 ft)" },
    tags: [],
  });
const draw = async (what: ReturnType<typeof goblin> | null) => {
  root.render(what);
  await settled();
};
beforeEach(async () => {
  sent = [];
  await draw(goblin());
});
afterEach(async () => {
  root.unmount();
  await settled();
  at.remove();
  at = place();
  root = createRoot(at.root as never);
});
const heading = () => at.root.querySelector("[data-creature-heading]")!;
const button = () => heading().querySelector("button");
const field = () => heading().querySelector("input") as PageInput | null;
const open = async () => {
  button()!.focus();
  await press("Enter");
};

/** A press on `on`, and the task after its click, in which a name field left by it closes. */
const tapElsewhere = async (on: Parameters<typeof pointer>[0], options?: Parameters<typeof pointer>[1]) => {
  await pointer(on, options);
  await new Promise((done) => setTimeout(done, 5));
  await settled();
};

describe("renaming a creature from its name", () => {
  test("the name is a button named by it, in the heading, whose words stay the name alone", () => {
    assert.equal(button()!.getAttribute("aria-label"), "Goblin 3, rename");
    assert.equal(heading().textContent, "Goblin (3)");
    assert.ok(button()!.querySelector("svg"), "a pencil");
    assert.equal(at.root.querySelector('[role="tooltip"]')!.textContent, "Rename");
  });

  test("a note stands under the field while it is open, outside the heading, and is read with the field", async () => {
    await draw(goblin({ note: "Its character stays Korvath." }));
    const said = () => at.root.textContent!.includes("Its character stays Korvath.");
    assert.equal(said(), false, "not before");
    await open();
    assert.ok(said());
    const note = at.root.querySelector(`#${field()!.getAttribute("aria-describedby")!}`)!;
    assert.equal(note.textContent, "Its character stays Korvath.");
    assert.ok(!heading().textContent!.includes("Its character"));
    await press("Escape");
    assert.equal(said(), false, "gone with the field");
    await open();
    await draw(goblin(null));
    await draw(goblin({ note: "Its character stays Korvath." }));
    assert.ok(field() === null, "one who may rename again starts from the name");
  });

  test("without the right to, it is text as ever", async () => {
    await draw(goblin(null));
    assert.ok(button() === null);
    assert.ok(at.root.querySelector('[role="tooltip"]') === null);
    assert.equal(heading().textContent, "Goblin (3)Goblin 3");
  });

  test("a press opens a field with the stored name selected, never the label", async () => {
    const h3 = heading();
    await pointer(button()!);
    assert.ok(heading() === h3, "the heading stays");
    assertFocus(field());
    assert.deepEqual([field()!.value, field()!.selectionStart, field()!.selectionEnd], ["Goblin", 0, 6]);
    assert.equal(field()!.getAttribute("aria-label"), "Token name");
    assert.equal(field()!.getAttribute("maxlength"), "80");
    assert.equal(field()!.getAttribute("enterkeyhint"), "done");
  });

  test("Enter saves the trimmed name once and goes back to the name", async () => {
    await open();
    await type(" Snag ");
    await press("Enter");
    assert.deepEqual(sent, ["Snag"]);
    assert.ok(field() === null);
    assertFocus(button());
  });

  test("a held Enter opens the field and saves nothing, and one that saves does not open it again", async () => {
    button()!.focus();
    await press("Enter", { held: true });
    await press("Enter", { repeat: true, held: true });
    assertFocus(field());
    await press("Enter", { repeat: true });
    assert.ok(field());
    await type("Snag");
    await press("Enter", { held: true });
    await press("Enter", { repeat: true, held: true });
    await press("Enter", { repeat: true });
    assert.ok(field() === null);
    assertFocus(button());
    assert.deepEqual(sent, ["Snag"]);
  });

  test("leaving it saves, and focus stays where it went", async () => {
    const other = page.createElement("button");
    page.body.appendChild(other);
    await open();
    await type("Snag");
    await tapElsewhere(other);
    assert.deepEqual(sent, ["Snag"]);
    assert.ok(field() === null);
    assertFocus(other);
    await open();
    await type("Snagg");
    await press("Tab");
    assert.deepEqual(sent, ["Snag", "Snagg"]);
    assertFocus(other);
    page.body.removeChild(other);
  });

  for (const focuses of [true, false]) test(`the name comes back only once a tap elsewhere has clicked, on a button that takes ${focuses ? "" : "no "}focus`, async () => {
    const other = page.createElement("button");
    page.body.appendChild(other);
    const there: boolean[] = [];
    other.addEventListener("click", () => there.push(field() !== null));
    await open();
    await type("Snag of the Long and Winding River");
    await tapElsewhere(other, { focuses });
    assert.deepEqual(there, [true], "the field still holds its one line as the click lands");
    assert.ok(field() === null);
    assert.deepEqual(sent, ["Snag of the Long and Winding River"]);
    page.body.removeChild(other);
  });

  test("Escape drops the edit, and the room's own step finds the name to go back to", async () => {
    await open();
    await type("Snag");
    const was = field()!;
    let landed: boolean | null = null;
    // What pages/RoomChrome.tsx does with an Escape pressed in a field, once React has drawn, as it has by a browser's next listener.
    const room = (e: PageEvent) => {
      queueMicrotask(() => (landed = leaveField(e.target as never)));
    };
    fakeWindow.addEventListener("keydown", room);
    await press("Escape");
    fakeWindow.removeEventListener("keydown", room);
    assert.equal(was.isConnected, false);
    assert.equal(landed, true);
    assertFocus(button());
    assert.deepEqual(sent, []);
    await open();
    assert.equal(field()!.value, "Goblin", "nothing of it is left");
  });

  test("an input method's own Escape and Enter end nothing", async () => {
    await open();
    await type("Snag");
    await press("Escape", { isComposing: true });
    await press("Enter", { isComposing: true });
    assert.equal(field()!.value, "Snag");
    assert.deepEqual(sent, []);
  });

  test("an empty or unchanged name is not saved", async () => {
    for (const text of ["", "  ", "Goblin", " Goblin "]) {
      await open();
      if (text === "") await press("Backspace");
      else await type(text);
      await press("Enter");
    }
    assert.deepEqual(sent, []);
    assert.equal(button()!.textContent, "Goblin (3)");
  });

  test("a rename from elsewhere shows in a field nobody typed in, and leaving it sends nothing", async () => {
    await open();
    await draw(goblin({ value: "Boss" }, "Boss", "Boss"));
    assert.deepEqual([field()!.value, field()!.selectionStart, field()!.selectionEnd], ["Boss", 0, 4]);
    await press("Enter");
    assert.deepEqual(sent, []);
    await open();
    await type("Snag");
    await draw(goblin({ value: "Chief" }, "Chief", "Chief"));
    assert.equal(field()!.value, "Snag");
    await press("Enter");
    assert.deepEqual(sent, ["Snag"]);
  });

  test("a panel that closes around a name typed saves it", async () => {
    await open();
    await draw(null);
    assert.deepEqual(sent, []);
    await draw(goblin());
    await open();
    await type("Snag");
    await draw(null);
    assert.deepEqual(sent, ["Snag"]);
  });
});

describe("the name's tooltip goes with the name", () => {
  const shown = () => at.root.querySelector('[role="tooltip"]')!.style.display === "block";
  const wait = async (ms: number) => {
    await new Promise((done) => setTimeout(done, ms));
    await settled();
  };

  test("once Enter turned the name into its field, whether it showed or was about to", async () => {
    for (const first of [FOCUS_MS + 50, 0]) {
      page.pointed = false;
      button()!.focus();
      await wait(first);
      assert.equal(shown(), first > 0);
      await press("Enter");
      assertFocus(field());
      assert.equal(shown(), false, `${first} ms after focus, with the field open`);
      await wait(FOCUS_MS + 50);
      assert.equal(shown(), false, "and none comes late");
      await press("Escape");
      field()?.blur();
      await settled();
      page.focused?.blur();
      await wait(FOCUS_MS + 50);
      assert.equal(shown(), false);
    }
  });

  test("and comes back with a name that takes focus from the keyboard", async () => {
    page.pointed = false;
    button()!.focus();
    await wait(FOCUS_MS + 50);
    await press("Enter");
    await type("Snag");
    await press("Enter");
    assertFocus(button());
    await wait(FOCUS_MS + 50);
    assert.equal(shown(), true);
  });
});
