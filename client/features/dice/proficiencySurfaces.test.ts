import "../../components/testing/register.ts";
import { withoutFrames } from "../../components/testing/proficiencyMarkup.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { createStore } from "zustand/vanilla";
import type { ReactNode } from "react";
import { character, DM, room, token } from "#shared/testutil.ts";
import { EMPTY_PC_STATS } from "#shared/rules/pcStats.ts";
import { describeEvent, type LogNames } from "#shared/logText.ts";
import type { DiceRoll, LogEvent, RoomState } from "#shared/model.ts";
import { creatureRolls, type DiceView } from "./creature.ts";
import { DICE_FOLD_KEYS, diceFoldsSlot } from "./diceFolds.ts";
import { foldSummary } from "./options.ts";

const { createElement } = await import("react");
const { renderToStaticMarkup } = await import("react-dom/server");
const { RoomProvider } = await import("../../state/view.ts");
const { RoomScope, RoomScopeProvider } = await import("../../state/scope.ts");
const { OptionsList } = await import("./RollOptions.tsx");
const { RecentRolls } = await import("./RecentRolls.tsx");
const { ProficientEvent, eventMarks } = await import("./ProficientEvent.tsx");

/*
 * FL-7 rework (D-261030-436 to 438) and FL-12 (D-261030-527): the Dice
 * panel, Recent rolls, the Log and toasts keep their words and layout, and
 * only a test's name gains its mark, a border around it and its bonus.
 */

function state(): RoomState {
  const s = room({ characters: { hero: character("hero", { name: "Hero", level: 5, stats: { ...structuredClone(EMPTY_PC_STATS), saves: ["dex"], skills: { stealth: "expert", perception: "prof" } } }) } });
  s.tokens.hero = token("hero", { kind: "pc", actor: { ref: "hero" } });
  return s;
}

function namesOf(s: RoomState): LogNames {
  return { characters: s.characters, tokens: s.tokens, members: s.members, handouts: s.handouts, encounter: s.encounter };
}

function render(s: RoomState, body: ReactNode, folded: readonly string[] = [], framed = false): string {
  const scope = new RoomScope();
  for (const key of DICE_FOLD_KEYS) scope.get(diceFoldsSlot).tap(key, !folded.includes(key), false);
  const store = createStore(() => ({ view: s, you: DM, sceneId: "s1", roomId: "r1", connection: "open", local: { selectedIds: [], multi: false } }));
  const markup = renderToStaticMarkup(createElement(RoomProvider, { store: store as never, actions: { dispatch: () => 1 } as never, ui: {} as never, assets: { url: () => "" } as never, children: createElement(RoomScopeProvider, { scope, children: body }) }));
  // A test that reads the frames themselves asks for the markup as drawn.
  return framed ? markup : withoutFrames(markup);
}

function options(s: RoomState, folded: readonly string[] = [], framed = false): string {
  const dice: DiceView = { you: DM, view: s, srd: { monsters: null, rolls: null } };
  const creature = { characterId: "hero" };
  return render(s, createElement(OptionsList, { dice, creature, tokenId: undefined, rolls: creatureRolls(dice, creature)!, name: "Hero" }), folded, framed);
}

const marks = (html: string) => [...html.matchAll(/<span data-proficiency-label="" data-proficiency-level="(\w+)"[^>]*>(.*?)<\/span>/g)].map((m) => `${m[1]}:${m[2]!.replace(/<[^>]*>/g, "")}`);
/** The folded lines' values, each after its title. */
function summaries(html: string): string[] {
  return [...html.matchAll(/<button[^>]*data-kind="openLine"[^>]*aria-expanded="false"[^>]*>([\s\S]*?)<\/button>/g)].map((m) => [...m[1]!.matchAll(/<span data-words=""[^>]*>([^<]*)</g)].at(-1)?.[1] ?? "");
}
const text = (html: string) => html.replace(/<[^>]*>/g, "").replaceAll("&#x27;", "'");
const levelOf = (s: RoomState) => (creature: { characterId?: string; tokenId?: string }, test: { kind: string; ability?: string; skill?: string }) =>
  "characterId" in creature && creature.characterId === "hero" && s.characters.hero ? (test.kind === "save" ? (test.ability === "dex" ? "prof" : "none") : test.skill === "stealth" ? "expert" : test.skill === "perception" ? "prof" : "none") : "none";

test("fl7: each save and skill button marks only its name, keeps its words and grid, and its name says the level", () => {
  const html = options(state());
  const saves = html.slice(html.indexOf('aria-label="Saves"'), html.indexOf('aria-label="Checks"'));
  assert.match(saves, /grid-template-columns:repeat\(3, minmax\(0, 1fr\)\)/, "three save columns, as before FL-7");
  assert.deepEqual(marks(saves), ["none:STR", "prof:DEX", "none:CON", "none:INT", "none:WIS", "none:CHA"]);
  assert.match(saves, /aria-label="DEX \+3, Dexterity save, proficient/);
  assert.match(text(saves), /DEX \+3/);
  const all = marks(html);
  assert.ok(all.includes("expert:Stealth") && all.includes("prof:Perception") && all.includes("none:Acrobatics"));
  assert.equal(all.length, 6 + 18, "plain checks take no mark");
  assert.match(html, /aria-label="Stealth \+\d+, Stealth check, expertise/);
  assert.doesNotMatch(html, /padding:0 6px/, "the cells keep their 12 px sides");
});

test("folded save and skill lines are foldSummary's words, with no mark, and the buttons once open are marked", () => {
  const html = options(state(), ["pc.saves", "pc.skills"], true);
  const lines = summaries(html).map(text);
  assert.ok(lines.includes(foldSummary({ group: "saves", note: "asks Hero", saves: { str: 0, dex: 3, con: 0, int: 0, wis: 0, cha: 0 } })), lines.join("|"));
  assert.ok(lines.includes(foldSummary({ group: "skills", skills: [{ name: "Perception", bonus: 3, check: 0 }, { name: "Stealth", bonus: 6, check: 0 }] })), lines.join("|"));
  assert.doesNotMatch(html, /data-proficiency-mark="/, "no frame in a folded line");
  assert.match(options(state(), [], true), /data-proficiency-mark="expert"/);
});

test("fl18: a bard with Jack of All Trades folds a Skills line of the skills it trains, not all eighteen (D-261031-291)", () => {
  const s = state();
  s.characters.hero!.stats = { ...structuredClone(EMPTY_PC_STATS), jack: true, skills: { deception: "expert", persuasion: "prof" } };
  const html = options(s, ["pc.skills"]);
  assert.match(text(summaries(html)[0] ?? ""), /^Deception \+\d+, Persuasion \+\d+$/);
});

test("fl7: Recent rolls marks the label after the creature, and never says a player's own character twice (FL7-R1-11)", () => {
  const s = state();
  s.members.p1 = { ...s.members.dm1!, id: "p1", name: "Hero", role: "player" } as never;
  const roll: DiceRoll = { characterId: "hero", label: "Stealth check", formula: "1d20+7", faces: [9], total: 16 };
  s.log = [{ id: "1:0", at: "", kind: "event", data: { type: "dice", by: "p1", to: "all", rolls: [roll] } }];
  const html = render(s, createElement(RecentRolls, { names: namesOf(s), me: "dm1", open: null, again() {} }));
  assert.ok(marks(html).includes("expert:Stealth check"));
  assert.doesNotMatch(text(html), /Hero\s*16\s*Hero/, "no Thorn 9 Thorn");
  const folded = render(s, createElement(RecentRolls, { names: namesOf(s), me: "dm1", open: null, again() {} }), ["recent"]);
  assert.deepEqual(summaries(folded).map(text), ["Hero 16 Stealth check"], "the folded line names the roller once");
});

test("fl7: two choices that name one skill each mark their own words, and the line is describeEvent's (FL7-SOL-01)", () => {
  const s = state();
  const event: Extract<LogEvent, { type: "roll" }> = { type: "roll", characterId: "hero", test: { kind: "check", choices: [{ ability: "str", skill: "stealth" }, { ability: "dex", skill: "stealth" }] }, result: "pass" };
  const html = render(s, createElement(ProficientEvent, { data: event, names: namesOf(s), dm: true, levelOf: levelOf(s) as never }));
  assert.equal(text(html), describeEvent(event, namesOf(s), true));
  assert.deepEqual(marks(html), ["expert:Strength (Stealth)", "expert:Dexterity (Stealth)"]);
});

test("fl7: a bare ability before the same ability with a skill marks the skill's own words (FL7-R1-18)", () => {
  const s = state();
  const event: Extract<LogEvent, { type: "roll" }> = { type: "roll", characterId: "hero", test: { kind: "check", choices: [{ ability: "str" }, { ability: "str", skill: "athletics" }] } };
  const { text: words, marks: found } = eventMarks(event, namesOf(s), true, levelOf(s) as never);
  assert.equal(words, describeEvent(event, namesOf(s), true));
  assert.deepEqual(found.map((m) => words.slice(m.at, m.at + m.length)), ["Strength (Athletics)"]);
  assert.ok(found[0]!.at > words.indexOf("Strength or "), "not the bare Strength");
});

test("fl7: a creature named like a skill is never marked, a save-ends line marks its save, not its DC (FL7-R1-13)", () => {
  const s = state();
  s.characters.hero!.name = "Stealth check";
  const dice: LogEvent = { type: "dice", by: "dm1", to: "all", rolls: [{ characterId: "hero", label: "Stealth check", formula: "1d20+7", faces: [9], total: 16 }] };
  const one = eventMarks(dice, namesOf(s), true, levelOf(s) as never);
  assert.deepEqual(one.marks.map((m) => m.at), [one.text.indexOf(", Stealth check:") + 2]);
  const ends: LogEvent = { type: "saveEnds", characterId: "hero", key: "frightened", ability: "dex", dc: 15 } as never;
  const two = eventMarks(ends, namesOf(s), true, levelOf(s) as never);
  assert.deepEqual(two.marks.map((m) => two.text.slice(m.at, m.at + m.length)), ["Dexterity save"]);
});

test("fl7: a creature whose name holds a comma and a test's name is never marked, in one roll or several (FL7-SOL-03)", () => {
  const s = state();
  s.characters.hero!.name = "Hero, Stealth check";
  const roll: DiceRoll = { characterId: "hero", label: "Stealth check", formula: "1d20+7", faces: [9], total: 16 };
  const one = eventMarks({ type: "dice", by: "dm1", to: "all", rolls: [roll] }, namesOf(s), true, levelOf(s) as never);
  assert.deepEqual(one.marks.map((m) => m.at), [one.text.indexOf(", Stealth check:") + 2]);
  const two = eventMarks({ type: "dice", by: "dm1", to: "all", rolls: [roll, { ...roll, total: 4 }] }, namesOf(s), true, levelOf(s) as never);
  const labels = [...two.text.matchAll(/, Stealth check:/g)].map((m) => m.index + 2);
  assert.deepEqual(two.marks.map((m) => m.at), labels);
  assert.equal(labels.length, 2);
});

test("fl7: the live region that says a result names its test's level after the test, and a result with no level says nothing more (FL7-SOL-04)", async () => {
  const { spokenResult } = await import("./Roller.tsx");
  const head = { total: 23, label: "Stealth check", sums: null, dice: [], more: 0 };
  assert.equal(spokenResult(head, null, "expert"), "Rolled 23: Stealth check, expertise.");
  assert.equal(spokenResult(head, "pass", "prof"), "Rolled 23, pass: Stealth check, proficient.");
  assert.equal(spokenResult(head, null, "none"), "Rolled 23: Stealth check.");
  assert.equal(spokenResult(head, null, undefined), "Rolled 23: Stealth check.");
});
