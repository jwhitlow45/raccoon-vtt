import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { shallow } from "zustand/shallow";
import { DM, P1, character } from "#shared/testutil.ts";
import { RoomScope } from "../../state/scope.ts";
import { characterPageSlot, closeSetupSheet, createCharacterPageStore, formFields, openSetupSheet, setupSheetCharacter, setupSheetShown, setupSheetSlot, openCharacterPage, openForm, openNewCharacter, pageBackTo, patchForm, shownPage, staleList } from "./characterPage.ts";

const BREE = { id: "bree" };
const CYRA = { id: "cyra" };
const ZED = { id: "zed" };

describe("which character's page shows (docs/design/design-v1-look-pass.md 3.1)", () => {
  test("a player with one character lands on its page until they pick, and the DM on the list", () => {
    assert.equal(shownPage(undefined, [BREE], false), "bree");
    assert.equal(shownPage(undefined, [BREE, CYRA], false), null, "with two, the list");
    assert.equal(shownPage(undefined, [], false), null);
    assert.equal(shownPage(undefined, [BREE], true), null, "the DM starts on the list");
  });

  test("Back's list stays the list, even for a player with one character", () => {
    assert.equal(shownPage(null, [BREE], false), null);
  });

  test("a page picked shows while its character is one of the viewer's", () => {
    assert.equal(shownPage("cyra", [BREE, CYRA], false), "cyra");
    assert.equal(shownPage("cyra", [BREE], false), null, "deleted, or no longer theirs: the list");
    assert.equal(shownPage("cyra", [BREE, CYRA], true), "cyra");
  });
});

describe("the form in the panel's place (LP10, FU16)", () => {
  test("each opening is an instance of its own, which remembers the outside opens it began with", () => {
    const store = createCharacterPageStore();
    openCharacterPage(store, "bree");
    openForm(store, { kind: "companion", characterId: "bree" });
    const first = store.getState().form!;
    assert.deepEqual([first.kind, first.opened], ["companion", 1]);
    openForm(store, { kind: "companion", characterId: "bree" });
    assert.notEqual(store.getState().form!.id, first.id, "the same form opened again is another instance");
  });

  test("an answer changes only the instance that sent it", () => {
    const store = createCharacterPageStore();
    openForm(store, { kind: "companion", characterId: "bree" });
    const sent = store.getState().form!.id;
    patchForm(store, sent, (f) => (f.kind === "companion" ? { ...f, sending: true } : f));
    const form = store.getState().form;
    assert.equal(form?.kind === "companion" && form.sending, true);
    // Cancel, and the form opened again with a new draft.
    patchForm(store, sent, () => null);
    openForm(store, { kind: "companion", characterId: "bree" });
    const again = store.getState().form!;
    patchForm(store, sent, () => null);
    assert.equal(store.getState().form, again, "the late answer left the new instance alone");
  });

  test("the panel reads the form's fields whole, for a character id holding | too (FU16-A-4)", () => {
    const store = createCharacterPageStore();
    assert.equal(formFields(store.getState()), null);
    openCharacterPage(store, "a|b");
    openForm(store, { kind: "companion", characterId: "a|b" });
    const form = store.getState().form!;
    assert.deepEqual(formFields(store.getState()), { kind: "companion", characterId: "a|b", id: form.id, opened: 1 });
    openForm(store, { kind: "blocks", characterId: "|x|" });
    assert.equal(formFields(store.getState())?.characterId, "|x|");
    openForm(store, { kind: "new" });
    assert.equal(formFields(store.getState())?.characterId, "", "New character names no character");
    // useShallow keeps the same answer while no field changed, so the panel draws nothing again.
    assert.ok(shallow(formFields(store.getState()), formFields(store.getState())));
  });

  test("a stat blocks page an outside open passed gives way, the one opened after it stays", () => {
    const store = createCharacterPageStore();
    openForm(store, { kind: "blocks", characterId: "bree" });
    assert.equal(staleList(store.getState()), false);
    openCharacterPage(store, "bree");
    assert.equal(staleList(store.getState()), true, "an open made while the panel was away still counts");
    openForm(store, { kind: "blocks", characterId: "bree" });
    assert.equal(staleList(store.getState()), false);
    openForm(store, { kind: "new" });
    openCharacterPage(store, "bree");
    assert.equal(staleList(store.getState()), false, "a form leaves through its own question");
  });
});

describe("where Back's focus goes from a page", () => {
  test("its own row, then the rows after it, then those before it, nearest first, then New character, else the empty list's line", () => {
    assert.deepEqual(pageBackTo("cyra", [BREE, CYRA, ZED]), ["character:cyra", "character:zed", "character:bree", "new-character", "characters-empty"]);
    assert.deepEqual(pageBackTo("zed", [BREE, CYRA, ZED]), ["character:zed", "character:cyra", "character:bree", "new-character", "characters-empty"]);
    assert.deepEqual(pageBackTo("bree", [BREE]), ["character:bree", "new-character", "characters-empty"]);
  });

  test("a character not in the list names its own row alone", () => {
    assert.deepEqual(pageBackTo("gone", [BREE]), ["character:gone", "new-character", "characters-empty"]);
  });
});

describe("the setup sheet open on the page", () => {
  test("opens one sheet for the page, which a second open leaves as it is, whoever asks", () => {
    const scope = new RoomScope();
    const store = scope.get(setupSheetSlot);
    assert.equal(store.getState().open, null);
    openSetupSheet(scope, "bree", { kind: "classes" });
    const first = store.getState().open!;
    assert.deepEqual([first.characterId, first.sheet], ["bree", { kind: "classes" }]);
    openSetupSheet(scope, "bree", { kind: "resource", mode: { kind: "add" } });
    openSetupSheet(scope, "cyra", { kind: "classes" });
    assert.equal(store.getState().open, first, "its rows are typed into this instance");
  });

  test("a close from an earlier opening leaves the one open now alone", () => {
    const scope = new RoomScope();
    const store = scope.get(setupSheetSlot);
    openSetupSheet(scope, "bree", { kind: "classes" });
    const sent = store.getState().open!.id;
    closeSetupSheet(store, sent);
    assert.equal(store.getState().open, null);
    openSetupSheet(scope, "bree", { kind: "classes" });
    const again = store.getState().open!;
    assert.notEqual(again.id, sent);
    closeSetupSheet(store, sent);
    assert.equal(store.getState().open, again);
  });

  test("keeps what to give focus back to, and each Room page has a sheet of its own", () => {
    const scope = new RoomScope();
    const opener = {} as HTMLElement;
    const fallback = () => null;
    openSetupSheet(scope, "bree", { kind: "classes" }, { opener, fallback });
    assert.deepEqual(scope.get(setupSheetSlot).getState().open!.back, { opener, fallback });
    assert.equal(new RoomScope().get(setupSheetSlot).getState().open, null);
  });

  test("a character given to another player keeps its sheet on the copy its player last had, and coming back it can be saved again", () => {
    const classes = [{ id: "fighter" as const, level: 3 }];
    const theirs = character("bree", { ownerIds: [P1.memberId], classes });
    // What another player's copy of the room holds of it.
    const { classes: _classes, ownerIds: _ownerIds, ...given } = theirs;
    const open = setupSheetCharacter(null, theirs, P1)!;
    assert.deepEqual([open.character, open.gone], [theirs, false]);
    assert.deepEqual(setupSheetCharacter(open.character, given as typeof theirs, P1), { character: theirs, gone: true });
    assert.deepEqual(setupSheetCharacter(open.character, undefined, P1), { character: theirs, gone: true }, "deleted");
    const back = { ...theirs, level: 4 };
    assert.deepEqual(setupSheetCharacter(theirs, back, P1), { character: back, gone: false });
    assert.deepEqual(setupSheetCharacter(null, given as typeof theirs, DM), { character: given, gone: false }, "the DM edits every character");
    assert.equal(setupSheetCharacter(null, given as typeof theirs, P1), null, "never theirs: nothing to draw");
  });

  test("a sheet goes with its part: the Classes sheet with the last of the two slot parts, a resource's with Class resources", () => {
    const parts = { classResources: true, spellSlots: true, hitDice: true };
    const add = { kind: "resource", mode: { kind: "add" } } as const;
    const reads = (hidden: Partial<typeof parts>) => [setupSheetShown({ kind: "classes" }, { ...parts, ...hidden }), setupSheetShown(add, { ...parts, ...hidden })];
    assert.deepEqual(reads({}), [true, true]);
    assert.deepEqual(reads({ spellSlots: false }), [true, true]);
    assert.deepEqual(reads({ hitDice: false }), [true, true]);
    assert.deepEqual(reads({ spellSlots: false, hitDice: false }), [false, true]);
    assert.deepEqual(reads({ classResources: false }), [true, false]);
  });
});

describe("New character opened from outside the panel (openNewCharacter)", () => {
  function page() {
    const scope = new RoomScope();
    const opened: string[] = [];
    return { scope, store: scope.get(characterPageSlot), opened, press: (characters: Record<string, unknown> = { bree: BREE }) => openNewCharacter(scope, { openPanel: (id) => void opened.push(id) }, characters) };
  }

  test("opens the panel at a new form, over no form and over the stat blocks page", () => {
    const { store, opened, press } = page();
    press();
    assert.equal(store.getState().form?.kind, "new");
    assert.deepEqual(opened, ["characters"]);
    openForm(store, { kind: "blocks", characterId: "bree" });
    press();
    assert.equal(store.getState().form?.kind, "new");
  });

  test("a New character left open keeps its instance and what was typed, and only the panel opens", () => {
    const { store, opened, press } = page();
    press();
    const first = store.getState().form!;
    patchForm(store, first.id, (f) => ({ ...f, kept: { typed: { name: "Thistle" }, start: "{}" } }));
    const typed = store.getState().form;
    press();
    assert.equal(store.getState().form, typed);
    assert.deepEqual(opened, ["characters", "characters"]);
    assert.equal(store.getState().opened, 0, "it is not an open of a character's page, which the form would leave for");
  });

  const WORK = [{ kept: { typed: { name: "Fang" }, start: '{"name":""}' } }, { sending: true as const }];

  test("a companion form that holds work stands, and the panel opens at it", () => {
    for (const held of WORK) {
      const { store, opened, press } = page();
      openForm(store, { kind: "companion", characterId: "bree" });
      patchForm(store, store.getState().form!.id, (f) => (f.kind === "companion" ? { ...f, ...held } : f));
      const { form } = store.getState();
      press();
      assert.equal(store.getState().form, form);
      assert.deepEqual(opened, ["characters"]);
    }
  });

  test("a companion form with nothing typed gives way", () => {
    for (const held of [{}, { kept: { typed: { name: "" }, start: '{"name":""}' } }]) {
      const { store, press } = page();
      openForm(store, { kind: "companion", characterId: "bree" });
      patchForm(store, store.getState().form!.id, (f) => (f.kind === "companion" ? { ...f, ...held } : f));
      press();
      assert.equal(store.getState().form?.kind, "new");
    }
  });

  test("so does one whose character is gone, which the panel no longer draws, and its Add's late answer touches nothing", () => {
    for (const held of WORK) {
      const { store, press } = page();
      openForm(store, { kind: "companion", characterId: "bree" });
      const companion = store.getState().form!;
      patchForm(store, companion.id, (f) => (f.kind === "companion" ? { ...f, ...held } : f));
      press({});
      const form = store.getState().form!;
      assert.equal(form.kind, "new");
      assert.equal(form.kind === "new" && form.kept, undefined, "nothing of the companion's draft is in it");
      patchForm(store, companion.id, () => null);
      assert.equal(store.getState().form, form, "the late answer left New character alone");
    }
  });
});
