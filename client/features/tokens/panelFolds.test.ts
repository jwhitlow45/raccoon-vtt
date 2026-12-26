import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { RoomScope } from "../../state/scope.ts";
import { blockKey, createPanelFolds, FOLD_KEYS, FOLDS_KEY, foldDefaults, overrideAfterSelect, PAGE_FOLD_KEYS, relationKey, resolveFolds, statBlockOpen, statBlockOpenedSlot, writeFold, type Folds } from "./panelFolds.ts";
import { openStatBlock } from "./statBlockOpen.ts";

/** A device's localStorage, or one that throws as a private window's or blocked site data's does. */
function storage(initial: string | null = null, throws = false) {
  const items = new Map<string, string>();
  if (initial !== null) items.set(FOLDS_KEY, initial);
  let writes = 0;
  return {
    items,
    writes: () => writes,
    getItem(key: string) {
      if (throws) throw new Error("blocked");
      return items.get(key) ?? null;
    },
    setItem(key: string, value: string) {
      if (throws) throw new Error("blocked");
      writes++;
      items.set(key, value);
    },
  };
}

const NARROW = { width: 899, height: 844 };
const WIDE = { width: 900, height: 800 };
const FOLDED: Folds = {
  statBlock: false,
  "monster.statBlock": false,
  stats: false,
  settings: false,
  companion: false,
  owners: false,
  uses: false,
  notes: false,
  position: false,
  image: false,
  "card.more": false,
  "block.attacks": true,
  "block.abilities": true,
  "block.traits": false,
  "sheet.abilities": true,
  "sheet.weapons": false,
  "sheet.spells": false,
  "sheet.other": false,
  "other.notes": true,
  "page.setup": true,
  "page.setupRest": false,
  "page.uses": false,
  "page.companions": true,
  "page.companionsNone": false,
  "page.notes": false,
  "page.image": false,
  "page.stats": false,
  "page.owners": false,
};

describe("the folds' defaults", () => {
  test("every section starts folded, a stat block and Uses and rest with them, but another creature's Notes, what a fight needs of an open stat block, and a character's page's First steps and Companions", () => {
    const folds = foldDefaults();
    const open = FOLD_KEYS.filter((key) => folds[key]);
    assert.deepEqual([...open].sort(), ["block.abilities", "block.attacks", "other.notes", "page.companions", "page.setup", "sheet.abilities"]);
  });
});

describe("reading the folds", () => {
  test("a valid value", () => {
    const value = JSON.stringify({ statBlock: true, stats: true, settings: true, companion: false, owners: true });
    assert.deepEqual(resolveFolds(storage(value)), { ...FOLDED, statBlock: true, stats: true, settings: true, owners: true });
  });

  test("a missing key, bad JSON, a non-boolean and storage that throws read as each section's default", () => {
    for (const s of [storage(), storage("{not json"), storage(JSON.stringify({ statBlock: "yes", stats: 1 })), storage(JSON.stringify([true])), storage(null, true)]) {
      assert.deepEqual(resolveFolds(s), FOLDED);
    }
    assert.deepEqual(resolveFolds(storage(JSON.stringify({ stats: true }))), { ...FOLDED, stats: true }, "one stored value, the rest by default");
    assert.deepEqual(resolveFolds(null), FOLDED);
  });
});

describe("the Room's folds", () => {
  test("a tap writes the Room's folds and storage, keeping the other sections' values", () => {
    const s = storage(JSON.stringify({ owners: true }));
    const folds = createPanelFolds(s);
    folds.get();
    let heard = 0;
    folds.subscribe(() => heard++);
    folds.tap("settings", true, true);
    assert.deepEqual(folds.get(), { ...FOLDED, settings: true, owners: true });
    assert.deepEqual(JSON.parse(s.items.get(FOLDS_KEY)!), { owners: true, settings: true });
    assert.equal(heard, 1);
    folds.tap("statBlock", true, true);
    assert.deepEqual(JSON.parse(s.items.get(FOLDS_KEY)!), { owners: true, settings: true, statBlock: true });
  });

  test("writeFold keeps what storage held and survives storage that throws", () => {
    const s = storage(JSON.stringify({ stats: true, junk: 3 }));
    writeFold(s, "owners", true);
    assert.deepEqual(JSON.parse(s.items.get(FOLDS_KEY)!), { stats: true, owners: true });
    assert.doesNotThrow(() => writeFold(storage(null, true), "owners", true));
  });

  test("a preview's folds read storage and never write it", () => {
    const s = storage(JSON.stringify({ stats: true }));
    const preview = createPanelFolds(s);
    assert.equal(preview.get().stats, true);
    preview.tap("stats", false, false);
    assert.equal(preview.get().stats, false);
    assert.equal(s.writes(), 0);
    assert.deepEqual(JSON.parse(s.items.get(FOLDS_KEY)!), { stats: true });
  });
});

describe("the request's override", () => {
  const ui = { select() {}, showActions() {}, openPanel() {} };

  test("a request sets it and writes neither the folds nor storage", () => {
    const scope = new RoomScope();
    const s = storage(JSON.stringify({ statBlock: false }));
    const folds = createPanelFolds(s);
    folds.get();
    openStatBlock(scope, ui, "g1", { layout: WIDE });
    assert.deepEqual(scope.get(statBlockOpenedSlot).getState(), { tokenId: "g1" });
    assert.equal(folds.get().statBlock, false);
    assert.equal(s.writes(), 0);
  });

  test("with the block folded, stored or by default, a request keeps it open for a character and a monster, and as the panel remounts at 900 px", () => {
    for (const from of [NARROW, WIDE]) {
      for (const s of [storage(JSON.stringify({ statBlock: false })), storage()]) {
        const scope = new RoomScope();
        const folds = createPanelFolds(s);
        const resolved = folds.get();
        openStatBlock(scope, ui, "g1", { layout: from });
        const override = scope.get(statBlockOpenedSlot).getState();
        assert.deepEqual([true, false].map((character) => statBlockOpen(folds.get(), override, "g1", character)), [true, true]);
        // The panel remounts in the other tree and reads the same Room's folds and override.
        assert.deepEqual([true, false].map((character) => statBlockOpen(folds.get(), override, "g1", character)), [true, true]);
        assert.equal(folds.get(), resolved, "nothing resolved again");
      }
    }
  });

  test("another token, letting go, or a tap on the fold clears it, and only the tap writes", () => {
    const opened = { tokenId: "g1" };
    assert.deepEqual(overrideAfterSelect(opened, "g2"), { tokenId: null });
    assert.deepEqual(overrideAfterSelect(opened, null), { tokenId: null });
    assert.equal(overrideAfterSelect(opened, "g1"), opened, "the same token keeps it");
    // The tap: the section clears the override and taps the fold to what it now shows.
    const s = storage();
    const folds = createPanelFolds(s);
    folds.get();
    assert.equal(statBlockOpen(folds.get(), opened, "g1", false), true);
    folds.tap("monster.statBlock", !statBlockOpen(folds.get(), opened, "g1", false), true);
    assert.equal(statBlockOpen(folds.get(), { tokenId: null }, "g1", false), false);
    assert.equal(s.writes(), 1);
    assert.equal(statBlockOpen(folds.get(), { tokenId: null }, "g2", false), false, "another monster shows its block folded");
  });
});

describe("the folds by relation (docs/design/design-v1-token-panel-groups.md 5)", () => {
  test("a tap on another creature's Notes never folds the viewer's own, and the other way round", () => {
    const s = storage();
    const folds = createPanelFolds(s);
    const [own, other] = [relationKey("notes", "own"), relationKey("notes", "other")];
    assert.deepEqual([own, other], ["notes", "other.notes"]);
    folds.tap(other, false, true);
    assert.deepEqual([folds.get()[own], folds.get()[other]], [false, false]);
    folds.tap(own, true, true);
    assert.deepEqual([folds.get()[own], folds.get()[other]], [true, false]);
    assert.deepEqual(JSON.parse(s.items.get(FOLDS_KEY)!), { notes: true, "other.notes": false });
  });
});

test("a stat block's fold is remembered once for characters and once for every other creature", () => {
  const s = storage();
  const folds = createPanelFolds(s);
  const open = () => [true, false].map((character) => statBlockOpen(folds.get(), { tokenId: null }, "g1", character));
  folds.tap(blockKey(false), true, true);
  assert.deepEqual(open(), [false, true], "a monster's");
  folds.tap(blockKey(true), true, true);
  folds.tap(blockKey(false), false, true);
  assert.deepEqual(open(), [true, false], "a character's");
  assert.deepEqual(JSON.parse(s.items.get(FOLDS_KEY)!), { "monster.statBlock": false, statBlock: true });
});

describe("a character's page's folds (docs/design/design-v1-look-pass.md 3.1)", () => {
  test("its groups have keys of their own, First steps and Companions open, the rest folded", () => {
    const d = foldDefaults();
    assert.deepEqual(
      Object.fromEntries(PAGE_FOLD_KEYS.map((k) => [k, d[k]])),
      { "page.setup": true, "page.setupRest": false, "page.uses": false, "page.companions": true, "page.companionsNone": false, "page.notes": false, "page.image": false, "page.stats": false, "page.owners": false },
    );
    for (const key of PAGE_FOLD_KEYS) assert.ok((FOLD_KEYS as readonly string[]).includes(key), `${key} is stored as the token panel's are`);
  });

  test("opening the page's Uses and rest leaves the token panel's, a monster's included, as it was", () => {
    const s = storage();
    const folds = createPanelFolds(s);
    folds.get();
    folds.tap("page.uses", true, true);
    const now = folds.get();
    assert.equal(now["page.uses"], true);
    assert.equal(now.uses, false, "the DM's own creatures', every monster's");
    assert.deepEqual(JSON.parse(s.items.get(FOLDS_KEY)!), { "page.uses": true }, "only the page's key is stored");
    assert.equal(resolveFolds(s).uses, false, "and so after a reload");
  });

  test("a device that kept Combat folded, from before its sections stood open, reads the other folds it stored", () => {
    const s = storage(JSON.stringify({ combat: false, "page.combat": false, notes: true }));
    const folds = resolveFolds(s);
    assert.equal(folds.notes, true);
    assert.equal(folds.uses, false);
    assert.deepEqual(Object.keys(folds).sort(), [...FOLD_KEYS].sort());
  });

  test("a device that stored its folds before First steps came keeps them, with First steps open", () => {
    const s = storage();
    writeFold(s, "page.uses", true);
    const folds = resolveFolds(s);
    assert.equal(folds["page.uses"], true);
    assert.equal(folds["page.setup"], true);
    writeFold(s, "page.setup", false);
    assert.equal(resolveFolds(s)["page.setup"], false, "and folded once it is folded");
  });

  test("the stat block is the one fold both read", () => {
    const folds = createPanelFolds(storage());
    folds.get();
    // The page folds and opens its block through "statBlock", as the token panel does for a character's token.
    folds.tap("statBlock", true, true);
    assert.equal(statBlockOpen(folds.get(), { tokenId: null }, "t1", true), true, "the token panel opens the character's block too");
    assert.equal(folds.get()["monster.statBlock"], false, "another creature's block keeps its own fold");
    assert.ok(!PAGE_FOLD_KEYS.some((k) => k.endsWith("statBlock")), "the page has no stat block fold of its own");
  });
});
