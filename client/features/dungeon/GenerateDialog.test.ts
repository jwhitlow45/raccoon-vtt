import "../../components/testing/register.ts";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import type { ClientOp } from "#shared/protocol.ts";
import { apply, room } from "#shared/testutil.ts";
import { builderScene } from "../scenes/create.ts";
import { editsStep, startEdits } from "./flow.ts";
import { DEFAULT_CHOICES, restocked, rowChanged } from "./remembered.ts";

const { previewSide, suggesting } = await import("./GenerateDialog.tsx");

/*
 * The wide card's preview side: half the room is the floor, and the choices
 * keep 360 px (a side panel's width) once the body is 736 px wide.
 */

const TALL = 10_000;
const GAP = 16;

test("the choices get 360 px from a body width of 736, and the columns split evenly below it", () => {
  for (const [width, side] of [
    [735, 359],
    [736, 360],
    [737, 361],
    [700, 342],
  ] as const) {
    assert.equal(previewSide(width, TALL), side, `body ${width}`);
  }
  for (const width of [736, 737, 900, 1006]) assert.ok(width - GAP - previewSide(width, TALL) >= 360 - 1, `choices at ${width}`);
  assert.equal(736 - GAP - previewSide(736, TALL), 360);
});

test("a short body caps the side at its height", () => {
  assert.equal(previewSide(1006, 601), 601);
  assert.equal(previewSide(1006, 529), 529);
  assert.equal(previewSide(1006, TALL), 630);
});

test("a body narrower than the gap gives 0", () => {
  assert.equal(previewSide(10, TALL), 0);
});

/*
 * DG-R2-02: the preview box stands in one place of the tree whatever the
 * card's width, or crossing 640 px remounts it empty while Make is still on.
 * DGFIX-FU-1: the error lines are pinned above the foot, not at the top of
 * the choices that scroll away.
 */
const source = readFileSync(new URL("./GenerateDialog.tsx", import.meta.url), "utf8");

test("DG-R2-02: the preview box is rendered once, in a wrapper whose style changes with the width", () => {
  assert.equal(source.match(/\{previewBox\}/g)?.length, 1);
});

test("DGFIX-FU-1: the errors share the pinned foot with the fog warning, and the choices column holds none", () => {
  const choices = source.slice(source.indexOf("const choicesBox"), source.indexOf("return (\n    <Dialog"));
  assert.doesNotMatch(choices, /<ErrorText>/);
  const pinned = source.slice(source.indexOf("...PINNED_FOOT") - 200, source.indexOf("</Dialog>"));
  assert.match(pinned, /errorLine/);
  // So does Bring them back, since Reroll is pressed with the choices scrolled.
  assert.doesNotMatch(choices, /\{droppedLine\}/);
  assert.match(pinned, /\{droppedLine\}/);
});

/*
 * Phase 2 (design-phase2 4.1, 15): Theme offers all five, Secret doors is
 * held at None on Cave without touching the DM's pick, Look closer sits in
 * the preview's bottom left corner, and the light line stays in the tree
 * through a Lit rooms change.
 */
// The rows are the shared Choices (phase 3, D-261110-239).
const rows = readFileSync(new URL("./Choices.tsx", import.meta.url), "utf8");

test("DG2C: Theme offers every theme, and a theme change touches no other choice", () => {
  assert.match(rows, /options=\{THEMES\.map\(/);
  assert.match(rows, /onChange=\{\(theme\) => set\(\{ theme \}\)\}/);
  assert.match(source, /onChange=\{\(next\) => set\(changed\(settings, next\)\)\}/);
});

test("DG2C: Cave holds Secret doors at None for display and keeps the DM's pick in the choices", () => {
  assert.match(rows, /<Held held=\{cave\}/);
  assert.match(rows, /value=\{cave \? 0 : value\.secrets\}/);
  assert.match(rows, /words=\{secretsWords\(cave \? 0 : value\.secrets, counted\)\}/);
  assert.doesNotMatch(rows, /set\(\{ secrets: 0 \}\)/);
});

// The lanes meet here (phase 2 section 6): a send compares references through withIds' map.
test("DG2M: Make sends withIds' map with the ops", () => {
  assert.match(source, /sendDungeon\(\s*\{ ops, sceneId: made\.sceneId, room: current\.room, ids: made\.ids \}/);
});

test("a dungeon in place of an Isometric scene suggests Isometric from its first change on, and any other sends what it always sent", () => {
  const ops: ClientOp[] = [
    { t: "scene.create", scene: builderScene({ id: "crypt", name: "Crypt", w: 40, h: 30 }) },
    { t: "build.rect", sceneId: "crypt", terrain: "stone", x: 2, y: 2, w: 4, h: 4 },
  ];
  assert.deepEqual(suggesting(ops, "crypt", undefined), ops);
  const sent = suggesting(ops, "crypt", "isometric");
  assert.deepEqual(sent.map((op) => op.t), ["scene.create", "scene.update", "build.rect"], "the create stays first, which the send waits on");
  assert.equal(sent.reduce<ReturnType<typeof room>>((state, op) => apply(state, op), room()).scenes.crypt!.suggestedView, "isometric");
  assert.match(source, /const ops = suggesting\(created, made\.sceneId, props\.view\)/);
});

test("Make hands its host the whole send, before it waits for it", () => {
  assert.match(source, /const sent = sendDungeon\([\s\S]*?\);\s*props\.onSent\?\.\(sent\);\s*const outcome = await sent;/);
});

test("Make behind a hidden dialog raises the arrival notice for a scene, and none for a floor", () => {
  assert.match(source, /const arrival = arrivalOf\(scope, props\.onMadeHidden\);/);
  assert.match(source, /\.\.\.\(floor \? null : arrival\.room\)/);
  assert.match(source, /props\.onMade\(made\.sceneId, arrival\.left\(\)\)/);
});

test("DG2C: the light line shows while Lit rooms is above None, and its tap lives in the dialog", () => {
  assert.match(rows, /\{value\.lit > 0 \? props\.light : null\}/);
  assert.match(source, /light=\{<LightLine kept=\{keptLit\}/);
  assert.match(source, /const \[keptLit, setKeptLit\] = useState\(false\)/);
  assert.match(source, /const startsDark = choices\.lit > 0 && !keptLit/);
});

test("DG2C: Look closer stands in the preview's left corner and Reroll keeps the right one", () => {
  assert.match(source, /leftCorner=\{<LookCloser /);
  assert.equal(source.match(/<LookCloser /g)?.length, 1);
});

test("DG2C: the preview is asked for with the key only when DM key is on and not held", () => {
  assert.match(source, /choices\.key && !keyHeld && myColor \? \{ name: keyName, color: myColor, feetPerCell \} : null/);
  assert.match(source, /const keyName = props\.floor \? floorKeyName\(sceneName, floorName\) : sceneName/);
});

/*
 * Aimed at a floor (docs/design/design-v1-floors.md phase 3, 3.7): the size
 * a floor opens at is never remembered, every close waits for the create's
 * answer, the browser's own close included, the add's refusals are asked
 * before anything is sent, and the floor's light and walls are sent whole.
 */
test("FL3S: a floor's autosave writes every choice but the size, which keeps what was remembered as it opened", () => {
  assert.match(source, /startChoices\(saved, props\.form, props\.floor \? props\.form : undefined\)/);
  assert.match(source, /kept: props\.floor \? keptSize\(saved, choices\.rooms\) : undefined/);
  assert.match(source, /saveChoices\(props\.roomId, choices, undefined, start\.kept\)/);
});

test("FL3S: while a floor's create waits, Hide is busy, every close does nothing and a native close opens the dialog again on Hide", () => {
  const close = source.slice(source.indexOf("const close = () =>"), source.indexOf("const set = (patch"));
  assert.match(close, /if \(holding\) return;/);
  assert.match(source, /\{\.\.\.\(holding \? \{ keepOpen: hideRef \} : null\)\}/);
  assert.match(source, /<Act ref=\{hideRef\} busy=\{holding\} busyWords=\{MAKING_FLOOR\} onClick=\{leave\}/);
  // The way out asks over edited rooms, those Bring them back holds among them, and never while it is being made, so this close is the one it leads to.
  assert.match(source, /const toLose = edits\.edits \?\? edits\.dropped;\s*const unmade = !busy && !\(failed && !failed\.retry\) && toLose !== null;\s*const \{ armed, leave, onClose, stay \} = useDiscard\(unmade, close, toLose\);/);
  assert.match(source, /const wayOut = busy \? "Hide"/);
  assert.match(source, /if \(floor\) setHolding\(true\);/);
  assert.match(source, /onCreated: \(\) => \{\s*if \(mounted\.current\) setHolding\(false\);/);
  // At most CHECK_MS, so a create whose answer never comes never traps the DM.
  assert.match(source, /setTimeout\(\(\) => setHolding\(false\), CHECK_MS\)/);
});

test("FL3S: Make asks the add's refusals on the latest view before any op, and makes the floor with its theme's name and its light sent whole", () => {
  const make = source.slice(source.indexOf("const make = async"), source.indexOf("// The foot counts"));
  const refusal = make.indexOf("floorAddRefusal(view, floor)");
  assert.ok(refusal > 0 && refusal < make.indexOf("withIds("), "the refusal comes first");
  assert.match(make, /if \(refused\) \{\s*setFailed\(\{ text: refused, retry: true \}\);\s*return;/);
  assert.match(make, /floorCreateOf\(startScene\(op\.scene, pick, startsDark\), floor, floorName, "own"\)/);
  assert.match(source, /const floorName = CHOICE_NAMES\.theme\[choices\.theme\]/);
  assert.match(make, /keyName: \(stored\) => floorKeyName\(sceneName, stored\)/);
  assert.match(make, /floorOutcomeText\(outcome, named, sceneName, opened\)/);
});

/*
 * DSTOCK (docs/design/design-v1-dungeon-stock.md 1 and 4): the Monsters
 * choices and the party keep the room edits unless the band moves, Bring
 * them back restores the band, stock and party, the list's load holds Make
 * off with its words, and the creature limit is checked on every render
 * and again at Make on the live room.
 */
type Choices = import("./remembered.ts").Choices;
type PartyGroup = import("#shared/model.ts").PartyGroup;

/** The dialog's stock and party changes as it makes them: `restocked`, then the edits' "change" only when it drops. */
function dialogModel(choices: Choices, party: PartyGroup[] | null, room: PartyGroup[]) {
  const layout = { fitted: 12, seed: "S", settings: "{}", base: null };
  let s = { choices, party, edits: editsStep(startEdits<{ choices: Choices; party: PartyGroup[] | null }>(), { k: "edit", room: 3, edit: { lit: true }, layout }) };
  const groups = () => s.party ?? room;
  return {
    get: () => s,
    stock(patch: Partial<Choices>) {
      const c = restocked(s.choices, { ...s.choices, ...patch }, groups(), groups(), false);
      s = { ...s, choices: c.next, edits: c.drop ? editsStep(s.edits, { k: "change", before: { choices: s.choices, party: s.party } }) : s.edits };
    },
    party(next: PartyGroup[] | null) {
      const c = restocked(s.choices, s.choices, groups(), next ?? room, true);
      s = { choices: c.next, party: next, edits: c.drop ? editsStep(s.edits, { k: "change", before: { choices: s.choices, party: s.party } }) : s.edits };
    },
    levelUp(next: PartyGroup[]) {
      room = next;
    },
    bringBack() {
      const back = s.edits.dropped!;
      s = { choices: back.before.choices, party: back.before.party, edits: editsStep(s.edits, { k: "bringBack" }) };
    },
  };
}

test("DSTOCK-G: Monsters, Difficulty and a party edit in the same band keep the edits and redraw", () => {
  const m = dialogModel({ ...DEFAULT_CHOICES, monsters: 25 }, null, [{ count: 4, level: 3 }]);
  m.stock({ monsters: 50 });
  m.stock({ difficulty: "high" });
  m.party([{ count: 5, level: 2 }]);
  assert.ok(m.get().edits.edits, "the edits stand");
  assert.equal(m.get().edits.dropped, null);
});

test("DSTOCK-G: None to Few with a party in another band follows through the drop, and Bring them back restores band, stock, party and edits", () => {
  const m = dialogModel({ ...DEFAULT_CHOICES }, [{ count: 4, level: 7 }], []);
  m.stock({ monsters: 25 });
  assert.equal(m.get().choices.band, "5-10");
  assert.equal(m.get().edits.edits, null, "the band moved, so the edits dropped");
  m.bringBack();
  assert.deepEqual([m.get().choices.band, m.get().choices.monsters, m.get().party], ["1-4", 0, [{ count: 4, level: 7 }]]);
  assert.ok(m.get().edits.edits, "the edits hold again");
});

test("DSTOCK-G: a live level-up across a band keeps the band and the edits, and only the next change moves it", () => {
  const m = dialogModel({ ...DEFAULT_CHOICES, monsters: 50 }, null, [{ count: 4, level: 4 }]);
  m.levelUp([{ count: 4, level: 5 }]);
  m.stock({ difficulty: "low" });
  assert.deepEqual([m.get().choices.band, m.get().edits.edits !== null], ["1-4", true]);
  m.stock({ monsters: 0 });
  m.stock({ monsters: 50 });
  assert.equal(m.get().choices.band, "5-10");
});

test("DSTOCK-G: Traps at None follows nothing, and a band pick is kept as the DM's own", () => {
  const off = rowChanged({ ...DEFAULT_CHOICES, monsters: 50, traps: 2 }, { traps: 0 }, [{ count: 2, level: 12 }]);
  assert.equal(off.band, "1-4");
  assert.equal(rowChanged(off, { band: "17-20" }, [{ count: 2, level: 12 }]).ownBand, "17-20");
});

test("DSTOCK-G: the dialog wires the stock through restocked, keeps the party in Before, and holds Make for the list and the limit", () => {
  assert.match(source, /type Before = \{ choices: Choices; seedText: string; party: PartyGroup\[\] \| null \}/);
  assert.match(source, /setChoices\(\(c\) => rowChanged\(c, patch, groups\)\)/);
  const restock = source.slice(source.indexOf("const restock"), source.indexOf("const setStock"));
  assert.match(restock, /if \(changed\.drop\) dropEdits\(\);/);
  assert.match(source, /setEditedParty\(back\.before\.party\)/);
  assert.match(source, /const stockWaits = share > 0 && \(source\.pool === null \|\| overBy > 0\);/);
  assert.match(source, /current\.summary\.rooms >= 2 && !stockWaits/);
  assert.match(source, /share > 0 && source\.list === null && !source\.failed \? \(\s*<Loading text=\{MONSTERS_LOADING\} \/>/);
  assert.match(source, /\{share > 0 && source\.failed \? <SrdLoadFailed what="The monster list" inline \/> : null\}/);
  const make = source.slice(source.indexOf("const make = async"), source.indexOf("const floor = props.floor;"));
  assert.match(make, /const live = tokensLeftNow\(store, groupScene\);\s*if \(share > 0 && live !== null && overLimitBy\(current\.facts, edits\.edits\?\.rooms \?\? null, live, current\.plan\.stones\.length\) > 0\) return;/);
  assert.match(source, /JSON\.stringify\(\[settings, parsed\.seed, keyInput, edits\.edits, stocked\]\)/);
  assert.match(source, /keyInput, sent, stock\)\.then\(/);
});
