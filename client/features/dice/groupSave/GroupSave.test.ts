import "../../../components/testing/register.ts";
import { registerHooks } from "node:module";
import assert from "node:assert/strict";
import { describe, mock, test } from "node:test";
import { theme } from "../../../lib/theme.ts";
import { damageSummary } from "../damageSummaryLines.ts";
import { createStore } from "zustand/vanilla";
import { ALREADY_APPLIED, ROLL_TOO_OLD } from "#shared/landings.ts";
import type { Actor, RollRequest, RoomState } from "#shared/model.ts";
import { ASK_CLOSED } from "#shared/permissions.ts";
import { actor, apply, AT, castAsk, character, customMonster, DM, diceLine, member, room, scene, template, token } from "#shared/testutil.ts";
import { applyOp } from "#shared/reducer.ts";
import { clientOpSchema, type OpOf } from "#shared/protocol.ts";
import { refusalOf, RollTable } from "../rollTable.testutil.ts";
import { newPage, setAmount, type Page } from "./chain.ts";
import { amountsOf, asPressed, buildPlan, MISSED_WORDS, rowOutcome } from "./plan.ts";
import { groupRows } from "./rows.ts";
import { ReceiptTracker, receiptsSlot } from "../useReceipt.ts";
import { bindSaveLifecycle } from "./lifecycle.ts";
import { groupSaveSlot } from "./store.ts";
import { captureChoices, OUTCOME_UNDONE, OUTCOME_RESTORED, OUTCOME_UNAVAILABLE, restoreChoices, SAVE_MEMORY_ONLY, startedOver, type SaveReopen } from "./reopen.ts";
import { tokenPattern } from "../../../components/testing/tokenPattern.ts";

/*
 * The open group save in the Dice panel (docs/design/design-v1-dice-pass.md 7.8):
 * an info notice with Open, so a DM reads an unfinished group save as a
 * status rather than a sentence among the rolls.
 */

const panelModule = await import("../useDicePanel.ts");
const { createElement } = await import("react");
const { renderToStaticMarkup } = await import("react-dom/server");
let menuBindings: import("../useRollModeMenu.tsx").UseRollModeMenuOptions[] = [];
(globalThis as Record<symbol, unknown>)[Symbol.for("group-save-bindings")] = (options: import("../useRollModeMenu.tsx").UseRollModeMenuOptions) => menuBindings.push(options);
registerHooks({ load(url, context, next) {
  const result = next(url, context);
  if (!url.endsWith("/dice/useRollModeMenu.tsx")) return result;
  return { ...result, source: String(result.source).replace(/(function useRollModeMenu\(options\) \{)/, '$1\nglobalThis[Symbol.for("group-save-bindings")](options);') };
} });
const groupSave = await import("./GroupSave.tsx");
const { OpenGroupSave } = groupSave;
const { PRESS_AGAIN_MS } = await import("../../../lib/pressAgain.ts");
const { RoomProvider } = await import("../../../state/view.ts");
const { RoomScope, RoomScopeProvider } = await import("../../../state/scope.ts");
const { live } = await import("../../../components/testing/live.ts");
const { applySlot, patchRoll, standing } = await import("../apply.ts");
const { holdsWork, useRestoreGroupSave } = await import("./start.ts");
const VIEW = room({ tokens: { g1: token("g1", { name: "Guard", actor: { inline: actor({ hp: { cur: 30, max: 30, temp: 0 } }) } }) } });
const DICE = { view: VIEW, you: DM, srd: { monsters: [], rolls: {} } };
function damagePage(damage: string): Page {
  const test = { kind: "none" } as const;
  return { ...newPage({ id: "damage", sceneId: "s1", source: { kind: "selection", tokenIds: ["g1"] }, test, dc: null, secret: false, spell: false, switches: { dcShown: true, resultShown: true }, outcome: { damage, conditions: ["prone"] } }), rows: groupRows(DICE, ["g1"], test, false, new Map()) };
}
function drawPage(page: Page, lines: import("#shared/model.ts").LogEntry[] = [], connection = "open", reopen: SaveReopen | null = null, choices: Partial<import("../useDicePanel.ts").DiceState> = {}, history?: { epoch: string; undo: number }, view = VIEW): string {
  const scope = new RoomScope();
  const panel = scope.get(panelModule.diceChoicesSlot);
  panel.setState(choices);
  // A server render reads a store's initial state.
  panel.getInitialState = panel.getState;
  const saves = scope.get(groupSaveSlot);
  const tags = [...new Set(lines.flatMap((line) => line.data?.type === "dice" && line.data.tag ? [line.data.tag] : []))];
  if (tags.length > 0) {
    const tracker = scope.get(receiptsSlot);
    tracker.env = { lookup: async () => ({ parts: [] }), log: () => lines };
    for (const tag of tags) {
      tracker.sending(tag, 0);
      tracker.answer(tag, 0, "taken");
    }
  }
  saves.setState({ page, reopen });
  saves.getInitialState = saves.getState;
  const stack = (depth: number) => ({ head: depth > 0 ? { id: "step", label: "a step" } : null, depth });
  const summary = history ? { t: "history", epoch: history.epoch, seq: 1, serial: 1, watermark: 1, play: { undo: stack(history.undo), redo: stack(0) } } : null;
  const store = createStore(() => ({ view, roomId: "r1", connection, you: DM, sceneId: "s1", local: { selectedIds: ["g1"], multi: false }, history: { summary, ready: summary !== null, pending: 0, slow: false, result: null } }));
  return renderToStaticMarkup(createElement(RoomProvider, {
    store: store as never, actions: { dispatch: () => 1 } as never, ui: {} as never, assets: { url: () => "" } as never,
    children: createElement(RoomScopeProvider, { scope, children: createElement(groupSave.GroupSave, { parent: "Dice", onBack() {} }) }),
  }));
}

const PAGE = newPage({
  id: "p",
  sceneId: "s1",
  source: { kind: "selection", tokenIds: ["g1", "g2"] },
  test: { kind: "save", ability: "dex" },
  dc: 13,
  secret: true,
  spell: false,
  switches: { dcShown: true, resultShown: true },
  outcome: { damage: "", conditions: [], saveEnds: { ability: "con", dc: null } },
});

/** Where the button with those words starts, or -1. */
const buttonAt = (markup: string, words: string) => markup.search(new RegExp(`<button[^>]*>(?:(?!</button>).)*>${words}<`));
/** Its opening tag. */
const buttonTag = (markup: string, words: string) => /^<button[^>]*>/.exec(markup.slice(buttonAt(markup, words)))?.[0] ?? "";

describe("the open group save's notice (7.8)", () => {
  test("FL-3: row damage accepts type words and describes invalid input beside the field", () => {
    assert.equal(typeof groupSave.RowDamageField, "function");
    const draw = (value: string) => renderToStaticMarkup(createElement(groupSave.RowDamageField, { name: "Frost", value, computed: 7, onChange() {} }));
    assert.match(draw("11 cold"), /aria-label="Frost&#x27;s damage"[^>]*inputMode="text"/);
    assert.match(draw("11 cold"), /value="11 cold"/);
    const invalid = draw("11 frost");
    assert.match(invalid, /aria-invalid="true"/);
    assert.match(invalid, /is not a damage type/);
    const id = /aria-describedby="([^"]+)"/.exec(invalid)?.[1];
    assert.ok(id && invalid.includes(`id="${id}"`));
    assert.match(draw("11 cold"), /Back to 7/);
  });
  test("marked for the sweep, an info notice on the raised fill inside its outline, its words and then Open", () => {
    const markup = renderToStaticMarkup(createElement(OpenGroupSave, { page: PAGE, onOpen() {} }));
    assert.match(markup, /^<div data-open-group-save=""/);
    assert.ok(markup.includes(`border:1px solid ${theme.color.border};background:${theme.color.surfaceRaised}`), "the info tone's outline and fill");
    const words = markup.indexOf("Dexterity save for 2: set up.");
    assert.ok(words > 0, "what is open and where it stands");
    assert.ok(buttonAt(markup, "Open") > words, "Open after the words, as the notice's action");
  });

  test("a setup's count is creatures: one character's two tokens and two goblins read 3 in the notice, the title and the discard question", () => {
    const tokens = {
      a1: token("a1", { kind: "pc", name: "Thorn", actor: { ref: "a" } }),
      a2: token("a2", { kind: "pc", name: "Thorn", actor: { ref: "a" } }),
      g1: token("g1", { name: "Goblin", actor: { inline: actor({}) } }),
      g2: token("g2", { name: "Goblin", actor: { inline: actor({}) } }),
    };
    const tokenIds = ["a1", "a2", "g1", "g2"];
    // An area's, a trap's and a fall's page name their creatures too, once it started over (SPO-11).
    const sources: Page["source"][] = [{ kind: "selection", tokenIds }, { kind: "area", templateId: "t", tokenIds }, { kind: "trap", trapId: "t", due: "20:0", tokenIds }, { kind: "fall", fallId: "120:0", tokenIds }];
    for (const source of sources) {
      const page = { ...PAGE, source };
      assert.match(renderToStaticMarkup(createElement(OpenGroupSave, { page, tokens, onOpen() {} })), /Dexterity save for 3: set up\./, source.kind);
      assert.equal(groupSave.pageTitle(page, tokens), "Dexterity save for 3", source.kind);
      assert.equal(groupSave.discardQuestion(page, tokens), "Discard the Dexterity save for 3?", source.kind);
    }
  });

  test("the words follow the page as it goes: waiting rows once rolled", () => {
    const rolled = { ...PAGE, phase: "rolled" as const };
    const markup = renderToStaticMarkup(createElement(OpenGroupSave, { page: rolled, onOpen() {} }));
    assert.match(markup, /Dexterity save for 2: [a-z0-9 ]+\./);
    assert.doesNotMatch(markup, /set up\./);
  });
});

test("FL-4: an override renders the computed parts and describes a struck amount", () => {
  const summary = damageSummary([{ amount: 11, type: "cold" }], { result: { amount: 5, byPart: [5], notes: ["Resists Cold"] }, defenses: [{ kind: "resist", of: "cold", source: "Stat block" }] });
  const markup = renderToStaticMarkup(createElement(groupSave.RowDamageField, { name: "Frost", value: "11 cold", computed: 7, summary, onChange() {} }));
  assert.match(markup, /data-damage-icon="cold"/);
  assert.match(markup, /<s aria-hidden="true"[^>]*>11<\/s>/);
  assert.match(markup, /was 11, now /);
  assert.match(markup.replace(/<[^>]*>/g, ""), /5 Cold damage/);
  assert.match(markup.replace(/<[^>]*>/g, ""), /Resists: Cold/);
});

test("FL-4 review: negative rolls agree in the field, row and applied parts", () => {
  const page: Page = { ...damagePage("1d6-6 cold + 1d6 fire"), damage: { tag: "damage", state: "committed", amounts: [-5, 6] } };
  const amounts = amountsOf(page)!;
  const outcome = rowOutcome(page, page.rows[0]!, DICE, amounts);
  const plan = buildPlan(page, DICE, amounts, { plan: "negative", newId: () => "effect" })!;
  assert.deepEqual(plan.targets[0]!.damage?.parts.map(p => p.amount), [0, 6]);
  assert.deepEqual(outcome.summary?.parts.map(p => p.amount), [0, 6]);
  assert.equal(outcome.amount, 6);
  const markup = drawPage(page);
  const shown = [...markup.matchAll(/data-damage-result=""[^>]*>([^<]*)</g)].map(m => Number(m[1]));
  assert.deepEqual(shown, [0, 6, 6, 0, 6, 6], "the Damage field and row both show zero Cold, six Fire and a total of six");
  const applied = applyOp(VIEW, clientOpSchema.parse(plan), DM, { seq: 1, at: "2026-10-29T00:00:00Z" });
  assert.ok(applied.ok);
  const changed = applied.state.tokens.g1!.actor;
  assert.ok("inline" in changed);
  assert.equal(changed.inline.hp.cur, 24);
});

for (const override of ["5 fire", "5"]) test(`FL-4 review: ${override} compares only with actual computed damage`, () => {
  for (const save of [false, true]) for (const state of ["empty", "spaces", "unrolled", "sending", "zero", "positive"] as const) {
    let page = damagePage(state === "empty" ? "" : state === "spaces" ? "   " : "1d6-6 fire");
    if (save) page = { ...page, phase: "rolled", test: { kind: "save", ability: "dex" }, states: { [page.rows[0]!.holder]: { way: "type", mark: "fail" } } };
    if (state === "zero" || state === "positive") page = { ...page, damage: { tag: "rolled", state: "committed", amounts: [state === "zero" ? 0 : 6] } };
    if (state === "sending") page = { ...page, damage: { tag: "pending", state: "sending" } };
    page = setAmount(page, page.rows[0]!.holder, override);
    const markup = drawPage(page).replace(/<[^>]*>/g, "");
    if (state === "zero" || state === "positive") assert.match(markup, new RegExp(`worked out ${state === "zero" ? 0 : 6}`));
    else assert.doesNotMatch(markup, /worked out/, state);
    if (override === "5 fire") assert.doesNotMatch(markup, /Typed 5 fire:/, "the slip already explains the typed parts");
    else assert.match(markup, /Typed 5/, "plain overrides retain their note");
  }
});

test("FL-4 review: an override with no computed damage can be cleared without promising zero", () => {
  const markup = renderToStaticMarkup(createElement(groupSave.RowDamageField, { name: "Guard", value: "5 fire", computed: null, onChange() {} }));
  assert.match(markup, /Clear override/);
  assert.match(markup, /placeholder="10 fire"/);
});

test("one-roll group damage uses safe public labels and preserves the fixed caster exception", () => {
  const page = { ...damagePage("1d20 fire + 7 cold + 1d6 radiant"), fill: { name: "Hidden trap", publicName: "Trap", from: "Trap" } };
  for (const override of ["normal", "secret"] as const) {
    const invocation = groupSave.groupDamageInvocation(page, VIEW, override);
    assert.equal(invocation.to, override === "secret" ? "dm" : "all");
    assert.equal(invocation.rolls.length, 2, "typed damage stays typed");
    assert.ok(invocation.rolls.every((r) => r.modeEligible === false));
    assert.match(invocation.rolls[0]!.label!, override === "secret" ? /^Hidden trap damage/ : /^Trap damage/);
    assert.equal(page.secret, false);
  }
  const own = { ...page, secret: true, fill: { ...page.fill, caster: "g1" } };
  const view = structuredClone(VIEW);
  view.tokens.g1!.ownerIds = ["p1"];
  const invocation = groupSave.groupDamageInvocation(own, view, "secret");
  assert.equal(invocation.to, "all");
  assert.match(invocation.rolls[0]!.label!, /^Trap damage/);
  const html = drawPage(page);
  assert.match(html, /Touch and hold, right-click or Shift\+F10 for Secret\./);
  assert.doesNotMatch(html, /type="submit"/);
});

test("a group damage label cuts at 60 units without splitting an emoji across the cut", () => {
  const name = `${"a".repeat(59)}😀${"b".repeat(19)}`;
  assert.equal(name.length, 80);
  const page = { ...damagePage("1d6 fire"), fill: { name, publicName: name, from: "Trap" } };
  for (const override of ["normal", "secret"] as const) {
    const label = groupSave.groupDamageInvocation(page, VIEW, override).rolls[0]!.label!;
    assert.equal(label, "a".repeat(59));
    assert.ok(label.isWellFormed());
  }
});

/** A room with this request for a save still open. */
const asking = (view: RoomState, id: string, target: RollRequest["targets"][number]): RoomState => ({ ...view, rolls: { ...view.rolls, [id]: { id, rev: 1, test: { kind: "save", choices: [{ ability: "dex" }] }, dcShown: true, resultShown: true, at: AT, targets: [target] } } });

/** A press, which Apply reads the time of. */
const PRESS = { timeStamp: 1_000 };

function captureRolls(page: Page, view = VIEW, reopen: SaveReopen | null = null, room: Record<string, unknown> = {}) {
  const scope = new RoomScope();
  const saves = scope.get(groupSaveSlot);
  saves.setState({ page, reopen });
  saves.getInitialState = saves.getState;
  const choices = scope.get(panelModule.diceChoicesSlot);
  const initial = { adv: true, dis: false, secret: true, secretFor: "g1", version: 19, last: null };
  choices.setState(initial);
  choices.getInitialState = choices.getState;
  const store = createStore(() => ({ view, confirmed: view, confirmedReady: true, seq: 0, pending: [], ended: null, roomId: "r1", connection: "open", you: DM, sceneId: "s1", local: { selectedIds: ["g1"], multi: false }, ...room }));
  const sent: import("#shared/protocol.ts").ClientOp[] = [];
  const snapshots: ReturnType<typeof saves.getState>[] = [];
  const controls: { children?: unknown; onClick?(e: { timeStamp: number }): void; disabled?: boolean }[] = [];
  const buttons: { name: string; source: string; main?: boolean; capability: import("../rollMode.ts").RollModeCapability; onRoll(override?: import("../rollMode.ts").RollModeOverride): void }[] = [];
  const fields: { label: string; value?: number; onCommit(value: number | null): void }[] = [];
  function collect(value: unknown): void {
    if (Array.isArray(value)) { value.forEach(collect); return; }
    if (!value || typeof value !== "object" || !("props" in value) || !("type" in value)) return;
    const element = value as { type: { name?: string } | string; props: { children?: unknown; main?: unknown; leave?: unknown } };
    if (typeof element.type === "function" && ["GroupSavePage", "GroupRow", "OutcomePanel"].includes(element.type.name)) collect((element.type as (p: never) => unknown)(element.props as never));
    else if (typeof element.type !== "string" && element.type.name === "GroupRollButton") buttons.push(element.props as never);
    else if (typeof element.type !== "string" && ["Main", "Act", "Leave"].includes(element.type.name ?? "")) controls.push(element.props as never);
    else if (typeof element.type !== "string" && element.type.name === "NumberField") fields.push(element.props as never);
    else [element.props.children, element.props.main, element.props.leave].forEach(collect);
  }
  function Probe() { collect(groupSave.GroupSave({ parent: "Dice", onBack() {} })); return null; }
  renderToStaticMarkup(createElement(RoomProvider, {
    store: store as never, actions: { newId: () => "ask", dispatch: (op: import("#shared/protocol.ts").ClientOp) => { snapshots.push(structuredClone(saves.getState())); return sent.push(op); } } as never, ui: { notify() {} } as never, assets: { url: () => "" } as never,
    children: createElement(RoomScopeProvider, { scope, children: createElement(Probe) }),
  }));
  return { buttons, controls, fields, sent, snapshots, saves, choices, initial };
}

for (const override of ["adv", "dis", "secret", "normal"] as const) test(`group page ${override} callbacks preserve the existing switch and choices`, () => {
  const base: Page = { ...PAGE, secret: false, source: { kind: "selection", tokenIds: ["g1"] }, states: { "token:g1": { way: "server", typedBonus: 4 } } };
  const ready = captureRolls(base);
  assert.ok(ready.buttons.some((button) => button.name.startsWith("Roll ")), JSON.stringify(ready.buttons));
  ready.buttons.find((button) => button.name.startsWith("Roll "))!.onRoll(override);
  const sent = ready.sent.find((op) => op.t === "dice.roll");
  assert.ok(sent?.t === "dice.roll");
  assert.equal(sent.to, override === "secret" ? "dm" : "all");
  assert.equal(sent.rolls[0]!.mode, override === "secret" ? "adv" : override === "normal" ? undefined : override);
  assert.equal(ready.saves.getState().page!.secret, false);
  assert.deepEqual({ ...ready.choices.getState(), last: null }, ready.initial);
  const rolled = ready.saves.getState().page!;
  const retry = captureRolls({ ...rolled, states: { "token:g1": { way: "server", typedBonus: 4, status: "unknown" } } });
  retry.buttons.find((button) => button.name === "Guard's roll")!.onRoll(override);
  const resent = retry.sent.find((op) => op.t === "dice.roll");
  assert.ok(resent?.t === "dice.roll");
  assert.equal(resent.to, override === "secret" ? "dm" : "all");
  assert.equal(resent.rolls[0]!.mode, override === "adv" || override === "dis" ? override : undefined);
  assert.deepEqual({ ...retry.choices.getState(), last: null }, retry.initial);
  const known = room({ monsters: { wolf: customMonster("wolf") }, tokens: { g1: token("g1", { name: "Guard", actor: { inline: actor({ monsterId: "wolf" }) } }) } });
  const waiting = captureRolls({ ...rolled, rows: rolled.rows.map((r) => ({ ...r, askRef: { tokenId: "g1" } })), states: { "token:g1": { way: "ask", asked: { rollId: "request" } } } }, asking(known, "request", { tokenId: "g1" }));
  const button = waiting.buttons.find((b) => b.name === "Guard's requested roll")!;
  button.onRoll(override);
  button.onRoll(override);
  assert.equal(waiting.sent.length, 1, "an outstanding request answer cannot be sent twice");
  const answer = waiting.sent[0];
  assert.ok(answer?.t === "roll.dice");
  assert.equal(answer.unanswered, true);
  assert.equal(answer.mode, override === "adv" || override === "dis" ? override : undefined);
  assert.equal("to" in answer, false, "request visibility stays fixed");
  assert.deepEqual({ ...waiting.choices.getState(), last: null }, waiting.initial);
});

for (const override of ["normal", "secret"] as const) test(`group damage ${override} callback keeps every part and its page envelope`, () => {
  const base = { ...damagePage("1d20 fire + 8 cold + 1d6 radiant"), fill: { name: "Hidden trap", publicName: "Trap", from: "Trap" } };
  const ready = captureRolls(base);
  ready.buttons.find((b) => b.name === "Group damage")!.onRoll(override);
  ready.buttons.find((b) => b.name === "Group damage")!.onRoll(override);
  assert.equal(ready.sent.length, 1, "busy damage cannot send twice");
  const op = ready.sent[0];
  assert.ok(op?.t === "dice.roll");
  assert.equal(op.to, override === "secret" ? "dm" : "all");
  assert.equal(op.rolls.length, 2);
  assert.ok(op.rolls.every((r) => r.mode === undefined));
  assert.deepEqual(op.rolls.map((r) => r.type), ["fire", "radiant"]);
  assert.match(op.rolls[0]!.label!, override === "secret" ? /^Hidden trap damage/ : /^Trap damage/);
  assert.equal(ready.saves.getState().page!.secret, false);
  assert.deepEqual({ ...ready.choices.getState(), last: null }, ready.initial);
});

test("group row details name the returned effective mode", () => {
  const base = damagePage("");
  for (const [fields, words] of [[{ mode: "dis" as const }, "Disadvantage"], [{ cancelled: true as const }, "normal: Advantage and Disadvantage cancelled"]] as const) {
    const page: Page = { ...base, phase: "rolled", states: { "token:g1": { way: "server", rolled: { formula: "1d20+4", faces: [12], total: 16, ...fields } } } };
    assert.ok(drawPage(page).replace(/<[^>]*>/g, "").includes(words));
  }
});

test("group damage result names Secret only from its returned envelope", () => {
  const page = { ...damagePage("1d6 fire"), damage: { tag: "damage", state: "committed" as const, amounts: [4] } };
  const line: import("#shared/model.ts").LogEntry = { id: "1:0", kind: "event", at: "now", data: { type: "dice", tag: "damage", to: "dm", by: DM.memberId, rolls: [{ formula: "1d6", total: 4, faces: [4] }] } };
  assert.match(drawPage(page, [line]), /Rolled, Secret/);
  assert.ok(line.data?.type === "dice");
  line.data.to = "all";
  assert.doesNotMatch(drawPage(page, [line]), /Rolled, Secret/);
  line.data.to = "dm";
  assert.doesNotMatch(drawPage({ ...page, secret: true }, [line]), /Rolled, Secret/);
});


test("ordinary group rows add no plain Normal to their text or name", () => {
  const page: Page = { ...damagePage(""), phase: "rolled", states: { "token:g1": { way: "server", rolled: { formula: "1d20+4", faces: [12], total: 16 } } } };
  const html = drawPage(page);
  assert.doesNotMatch(html, /Normal/);
  assert.match(html, /data-roll-result-base=""[^>]*>Rolled 16 \(1d20\+4: 12\)<\/span>/);
});


test("group result names retain informative cancellation and omit Secret already shown by the page", () => {
  const page: Page = { ...damagePage(""), phase: "rolled", secret: true, states: { "token:g1": { way: "server", rolled: { formula: "1d20+4", faces: [12], total: 16, cancelled: true } } } };
  const html = drawPage(page);
  assert.match(html, /data-roll-result-base=""[^>]*>Rolled 16 \(1d20\+4: 12\), normal: Advantage and Disadvantage cancelled<\/span>/);
  assert.doesNotMatch(html, /data-roll-result-detail/);
  assert.doesNotMatch(html, /aria-label="Rolled[^"]*Secret/);
});


test("group row Secret is informative only when it differs from the page switch", () => {
  const dice = { formula: "1d20+4", faces: [12], total: 16 };
  const page: Page = { ...damagePage(""), phase: "rolled", states: { "token:g1": { way: "server", rolled: dice, batch: { tag: "save", part: 0 } } } };
  const line: import("#shared/model.ts").LogEntry = { id: "1:0", kind: "event", at: "now", data: { type: "dice", tag: "save", to: "dm", by: DM.memberId, rolls: [dice] } };
  assert.match(drawPage(page, [line]), /data-roll-result-missing=""[^>]*>, Secret<\/span>/);
  assert.match(drawPage({ ...page, secret: true }, [line]), /data-roll-result-base=""[^>]*>Rolled 16 \(1d20\+4: 12\)<\/span>/);
  assert.doesNotMatch(drawPage({ ...page, secret: true }, [line]), /aria-label="Rolled[^"]*Secret/);
});


test("group main, row and damage sources ignore unrelated room and row state", () => {
  const view = structuredClone(VIEW);
  view.tokens.other = token("other");
  const base: Page = { ...PAGE, rows: groupRows(DICE, ["g1"], PAGE.test, false, new Map()), source: { kind: "selection", tokenIds: ["g1"] }, states: { "token:g1": { way: "server", typedBonus: 4 } } };
  for (const page of [base, { ...base, phase: "rolled" as const, states: { "token:g1": { way: "server" as const, typedBonus: 4, status: "unknown" as const } } }, damagePage("1d6 fire")]) {
    const source = (p: Page) => new Map(captureRolls(p, view).buttons.map((b) => [b.name, b.source]));
    const before = source(page);
    view.tokens.other!.x++;
    view.rolls.other = { id: "other", rev: 3, at: "", dcShown: true, resultShown: true, test: { kind: "save", choices: [{ ability: "wis" }] }, targets: [{ tokenId: "other", total: 15 }] };
    assert.deepEqual(source(page), before, "unrelated movement and request answers do not close the menu");
    if (page.test.kind !== "none") {
      view.tokens.g1!.actor = { inline: actor({ effects: [{ id: "bane", key: "baned" }] }) };
      assert.notDeepEqual(source(page), before, "this row's roll preset changes its source");
      view.tokens.g1!.actor = structuredClone(VIEW.tokens.g1!.actor);
    } else assert.notDeepEqual(source({ ...page, outcome: { ...page.outcome, damage: "2d6 fire" } }), before);
  }
});


test("the page's Roll offers Normal for the panel's Adv or Dis only, since its roll keeps the page's own Secret (FL17-ASTRA-02)", async () => {
  const { offersNormal } = await import("../rollMode.ts");
  // The guard rolls on the server, so the page's Roll takes a one-roll menu.
  const served: Page = { ...PAGE, secret: false, source: { kind: "selection", tokenIds: ["g1"] }, states: { "token:g1": { way: "server", typedBonus: 4 } } };
  const main = (choices: Partial<import("../useDicePanel.ts").DiceState>, page: Page = served) => {
    menuBindings = [];
    drawPage(page, [], "open", null, choices);
    const found = menuBindings.filter((b) => b.capability.batch === true && b.capability.visibility === "selectable");
    assert.equal(found.length, 1, JSON.stringify(menuBindings.map((b) => b.name)));
    return found[0]!.capability;
  };
  // The DM's selection is the guard, a monster, so the panel's Secret starts pressed.
  assert.equal(offersNormal(main({ secret: false, secretFor: "g1" })), false, "the panel's Secret pressed off");
  assert.equal(offersNormal(main({ secret: false, secretFor: "g1" }, { ...served, secret: true })), false, "the page's Secret on and the panel's off");
  assert.equal(offersNormal(main({})), false, "nothing pressed");
  assert.equal(offersNormal(main({ adv: true })), true, "Adv pressed, which the page's roll takes");
});

test("the page's Roll has its menu of one-roll choices where the one server roll is a dead creature's that the DM took in", () => {
  const view = structuredClone(VIEW);
  view.tokens.g1!.actor = { inline: actor({ life: "dead" }) };
  const main = (states: Page["states"]) => captureRolls({ ...PAGE, source: { kind: "selection", tokenIds: ["g1"] }, states }, view).buttons.find((b) => b.main)!.capability;
  assert.deepEqual([main({ "token:g1": { way: "server", typedBonus: 4, mark: null } }).d20, main({ "token:g1": { way: "server", typedBonus: 4 } }).d20], [true, false], "on Skip nobody rolls");
});

/*
 * Offline, the page's held group stops its damage Roll, as the browser's
 * disabled fieldset always did, and the Roll now looks stopped too
 * (D-261101-311). FEATURES.md promises no offline tap: while the room is
 * offline a roll waits and says "Rolling needs a connection." The menu's own
 * binding is not disabled, so its picks stay guarded by `valid`.
 */
test("offline, the damage Roll is held with the page, and its menu picks stay guarded", () => {
  menuBindings = [];
  const html = drawPage(damagePage("1d6 fire"), [], "closed");
  const menu = menuBindings.find((b) => b.name === "Group damage")!;
  assert.ok(menu); assert.equal(!!menu.disabled, false); assert.equal(menu.valid?.(), false);
  const roll = /<button[^>]*aria-keyshortcuts="ContextMenu Shift\+F10"[^>]*>/.exec(html)?.[0];
  assert.ok(roll); assert.match(roll, /disabled=""/);
  assert.match(roll, new RegExp(`color:${tokenPattern(theme.color.textDisabled)}`, "i"), "the Roll draws the disabled color");
});

test("a group row source ignores its sibling request answer and request bookkeeping", () => {
  let view = structuredClone(VIEW);
  view.tokens.other = token("other");
  view.rolls.request = { id: "request", rev: 1, at: "now", dcShown: true, resultShown: true, test: { kind: "save", choices: [{ ability: "dex" }] }, targets: [{ tokenId: "g1" }, { tokenId: "other" }] };
  const page: Page = { ...PAGE, phase: "rolled", rows: groupRows(DICE, ["g1"], PAGE.test, false, new Map()).map((row) => ({ ...row, askRef: { tokenId: "g1" }, bonus: 4 })), states: { "token:g1": { way: "ask", asked: { rollId: "request" } } } };
  const source = () => captureRolls(page, view).buttons.find((button) => button.name === "Guard's requested roll")!.source;
  const before = source();
  view = apply(view, { t: "roll.answer", rollId: "request", target: { tokenId: "other" }, total: 15, tag: "sibling-answer" });
  assert.equal(view.rolls.request!.rev, 2);
  assert.equal(source(), before);
  view.rolls.request!.at = "different envelope time";
  assert.equal(source(), before);
  view.rolls.request!.spell = true;
  assert.notEqual(source(), before, "semantic request fields still invalidate this source");
});


test("reopened and relocked pages use the exact lifecycle words and existing controls", () => {
  const page = { ...damagePage("9 fire"), phase: "rolled" as const, test: { kind: "save" as const, ability: "dex" as const }, states: { "token:g1": { way: "server" as const, typed: 18 } } };
  const reopened = drawPage(page, [], "open", { check: "undone", notice: OUTCOME_UNDONE });
  assert.match(reopened, /Outcome undone\. Change the DC, roll again, or apply again\./);
  for (const words of ["Roll saves again", "Roll again", "Start over…"]) assert.ok(buttonAt(reopened, words) > 0, words);
  assert.match(reopened.slice(reopened.indexOf('data-away=""')), /^data-away=""[^>]*><button[^>]*>(?:(?!<\/button>).)*Start over…/s, "what takes the results away stands at the line's far end");
  const restored = drawPage({ ...page, phase: "applied", apply: "taken" }, [], "open", { check: "applied", notice: OUTCOME_RESTORED });
  assert.match(restored, /Outcome restored\. Undo it before changing this save\./);
  assert.match(restored, /<fieldset disabled=""/);
  // D-261101-051: once a restart's new history holds no step for it, the page stops pointing at Undo.
  const restart = drawPage({ ...page, phase: "applied", apply: "taken" }, [], "open", { check: "applied", notice: OUTCOME_RESTORED, observed: { revision: 3, state: "applied", restored: true, epoch: "before" } }, {}, { epoch: "after", undo: 2 });
  assert.match(restart, /Applied\. Start a new group save to change it\./);
  assert.doesNotMatch(restart, /Undo it before/);
  const same = drawPage({ ...page, phase: "applied", apply: "taken" }, [], "open", { check: "applied", notice: OUTCOME_RESTORED, observed: { revision: 3, state: "applied", restored: true, epoch: "before" } }, {}, { epoch: "before", undo: 2 });
  assert.match(same, /Outcome restored\. Undo it before changing this save\./);
});

test("checking and unverifiable pages lock editing and storage failure retains the page", () => {
  const page = { ...damagePage("9 fire"), phase: "rolled" as const };
  const pending = drawPage(page, [], "open", { check: "checking" });
  assert.match(pending, /data-save-lifecycle="checking"/);
  assert.match(pending, /<fieldset disabled=""/);
  const unavailable = drawPage(page, [], "open", { check: "unavailable", notice: OUTCOME_UNAVAILABLE, memoryOnly: true });
  assert.match(unavailable, /outcome cannot be checked\. Start a new group save to continue\./);
  assert.ok(unavailable.includes(SAVE_MEMORY_ONLY));
  assert.match(unavailable, /<fieldset disabled=""/);
});


test("Apply captures first, embeds recharge, closes the page's open request in the outcome, and blocks a second tap", () => {
  const view = structuredClone(VIEW);
  view.monsters.dragon = customMonster("dragon", { actions: [{ name: "Fire Breath (Recharge 5-6)", text: "Dexterity Saving Throw: DC 15. Failure: 9 (2d6 + 2) Fire damage. Success: Half damage." }] });
  view.tokens.g1!.actor = { inline: actor({ monsterId: "dragon", hp: { cur: 30, max: 30, temp: 0 } }) };
  const base = damagePage("9 fire");
  const page: Page = { ...base, fill: { name: "Fire Breath", from: "Fire Breath", recharge: { holder: "t:g1", key: "actions:fire-breath" } }, requests: [{ rollId: "old", holders: ["token:g1"], state: "open" }, { rollId: "gone", holders: ["token:g1"], state: "open" }] };
  view.rolls.old = { id: "old", rev: 1, test: { kind: "save", choices: [{ ability: "dex" }] }, dcShown: true, resultShown: true, at: "2026-10-31T00:00:00.000Z", targets: [{ tokenId: "g1" }] };
  const ui = captureRolls(page, view);
  const button = ui.controls.find(control => typeof control.children === "string" && control.children.startsWith("Apply:"));
  assert.ok(button?.onClick);
  button.onClick(PRESS);
  button.onClick(PRESS);
  assert.deepEqual(ui.sent.map(op => op.t), ["actor.outcome"]);
  assert.equal(ui.snapshots[0]?.reopen?.beforeApply?.choices.phase, "setup");
  assert.equal(ui.snapshots[0]?.reopen?.beforeApply?.choices.requests[0]?.rollId, "old");
  const outcome = ui.sent[0] as import("#shared/protocol.ts").OpOf<"actor.outcome"> & import("#shared/saveOutcomeContract.ts").SaveOutcomeFields;
  assert.deepEqual(outcome.closes, ["old"], "the room has the other one closed already");
  assert.deepEqual(outcome.page, { id: outcome.plan, expectRevision: 0 });
  assert.deepEqual(outcome.recharge, { target: { tokenId: "g1" }, use: { kind: "ability", key: "actions:fire-breath", name: "Fire Breath", limit: "recharge", max: 1, min: 5, ifReady: true } });
});

test("a page Redo locked again draws Done alone in its foot, with no empty line above it to push it off its middle", () => {
  const relocked = drawPage({ ...damagePage("9 fire"), phase: "applied", apply: "taken", plan: null }, [], "open", { check: "applied", notice: OUTCOME_RESTORED });
  const foot = relocked.slice(relocked.indexOf("data-foot"));
  assert.ok(buttonAt(foot, "Done") > 0);
  assert.equal([...foot.matchAll(/<button/g)].length, 1);
  assert.doesNotMatch(foot.slice(0, buttonAt(foot, "Done")), /data-foot-line|role="alert"|<p/, "no line over it");
});

test("a reopened row waiting on its ask keeps the typed bonus with its roll, and its switches in a group that fills a line it wraps onto", () => {
  const page: Page = { ...PAGE, phase: "rolled", outcome: { ...PAGE.outcome, damage: "9 fire", onPass: "half" }, rows: groupRows(DICE, ["g1"], PAGE.test, false, new Map()).map((row) => ({ ...row, askRef: { tokenId: "g1" }, bonus: null })), states: { "token:g1": { way: "ask", asked: { rollId: "request" } } } };
  const draw = (view: RoomState) => drawPage(page, [], "open", { check: "undone", notice: OUTCOME_UNDONE }, {}, undefined, view);
  const markup = draw(asking(VIEW, "request", { tokenId: "g1" }));
  const gap = theme.space(1);
  const typed = new RegExp(`<div style="display:flex;align-items:center;gap:${gap}px;flex:none"><div style="width:64px;flex:none"><input[^>]*aria-label="Bonus for Guard"[^>]*/></div><button`).exec(markup);
  assert.ok(typed, "the typed bonus and its roll in one box");
  const after = markup.slice(typed.index);
  assert.ok(buttonAt(after, "Roll d20") > 0 && buttonAt(after, "Roll d20") < buttonAt(after, "Ask again"));
  assert.match(after, new RegExp(`<div style="display:flex;flex-wrap:wrap;align-items:center;gap:${gap}px;flex:1 1 auto"><label[^>]*>(?:(?!</label>).)*Evasion`));
  assert.equal(buttonAt(draw(VIEW), "Roll d20"), -1, "the room closed the request, so nothing waits on it");
});

test("a page that can no longer be checked drops a refused request's note, which asks for steps the page no longer offers", () => {
  const says = "Not saved. The roll request changed. Check its answers and ask again.";
  const base = damagePage("9 fire");
  const asked = (selected: string[]): Page => ({ ...base, phase: "rolled", test: { kind: "save", ability: "dex" }, rows: base.rows.map((row) => ({ ...row, ways: ["ask", "type"], askRef: { tokenId: "g1" } })), requests: [{ rollId: "again", holders: selected, state: "refused", says, selected }] });
  for (const page of [asked(["token:g1"]), asked(["token:g1", "token:g2"])]) {
    assert.ok(drawPage(page, [], "open", { check: "undone", notice: OUTCOME_UNDONE }).includes(says), "a reopened page still says why its request was not saved");
    assert.ok(!drawPage(page, [], "open", { check: "unavailable", notice: OUTCOME_UNAVAILABLE }).includes(says));
  }
});

test("with nobody on the page the roll button, All fail and All pass are off, and the reason stands in the foot beside that button", () => {
  const says = "Select the creatures it hits, or place an area from it.";
  const empty: Page = { ...damagePage("1d6 fire"), test: { kind: "save", ability: "dex" }, dc: 13, rows: [], source: { kind: "selection", tokenIds: [] } };
  const markup = drawPage(empty);
  for (const name of ["All fail", "All pass", "Freeze the rows and roll damage"]) {
    const tag = buttonTag(markup, name);
    assert.match(tag, /aria-disabled="true"/, name);
    assert.doesNotMatch(tag, / disabled=""/, `${name} keeps the focus, so its reason is heard`);
  }
  const foot = markup.slice(markup.indexOf("data-foot"));
  assert.ok(foot.includes(`>${says}<`) && foot.indexOf(says) < foot.indexOf("Freeze the rows and roll damage"), "in the foot's line, over the button");
  assert.ok(!drawPage({ ...empty, ...damagePage("1d6 fire") }).includes(says));
});

test("a creature off the floors its area reaches keeps its row, which says why it takes nothing, and the counts and rolls leave it out until it is back (SP-12)", () => {
  const floor = (id: string, level: number) => scene(id, { name: "Tower", floor: { of: "s1", level, name: id } });
  const goblin = (id: string, sceneId: string) => token(id, { name: id, sceneId, actor: { inline: actor({ monsterId: "wolf", hp: { cur: 30, max: 30, temp: 0 } }) } });
  const viewOf = (sceneId: string) => room({ scenes: { s1: floor("s1", 0), up: floor("up", 1) }, monsters: { wolf: customMonster("wolf") }, tokens: { near: goblin("near", "s1"), mover: goblin("mover", sceneId) } });
  const test = { kind: "save", ability: "dex" } as const;
  const rows = groupRows({ ...DICE, view: viewOf("s1") }, ["near", "mover"], test, false, new Map());
  const page: Page = { ...damagePage("9 fire"), source: { kind: "area", templateId: "a1" }, phase: "rolled", test, dc: 13, rows, states: { "token:near": { way: "server", mark: "fail" }, "token:mover": { way: "server" } } };
  const draw = (sceneId: string, over: Partial<Page> = {}, reopen: SaveReopen | null = null) => drawPage({ ...page, ...over }, [], "open", reopen, {}, undefined, viewOf(sceneId));
  const away = draw("up");
  assert.match(away, />Off the floors this area reaches, so it takes nothing</);
  assert.match(away, />0 pass, 1 fail</);
  assert.ok(buttonAt(away, "Apply: 1 takes damage, 1 Prone") > 0);
  assert.equal(buttonAt(away, "Roll \\+2"), -1);
  const back = draw("s1");
  assert.match(back, />0 pass, 1 fail, 1 waiting</);
  assert.ok(buttonAt(back, "Roll \\+2") > 0, "it rolls once it is back");
  // One that rolled or was marked before it left counts no more than one that waits.
  const failed = { ...page.states, "token:mover": { way: "server" as const, mark: "fail" as const } };
  assert.ok(buttonAt(draw("s1", { states: failed }), "Apply: 2 take damage, 2 Prone") > 0);
  assert.ok(buttonAt(draw("up", { states: failed }), "Apply: 1 takes damage, 1 Prone") > 0);
  const again = (sceneId: string) => (draw(sceneId, { states: failed }, { check: "undone", notice: OUTCOME_UNDONE }).match(/>Roll again</g) ?? []).length;
  assert.ok(again("up") > 0 && again("s1") === 2 * again("up"), "the row that is away has no Roll again");
  // Applied while it was away, it took nothing, and the row, the count and the plan say one thing wherever the creatures are since (UNO-1).
  const held = { ...page, states: failed };
  const plan = buildPlan(held, { ...DICE, view: viewOf("up") }, [{ amount: 9, type: "fire" }], { plan: "plan", newId: () => "e" })!;
  assert.deepEqual(plan.targets.map((x) => x.target), [{ tokenId: "near" }]);
  const pressed = asPressed(held, { ...DICE, view: viewOf("up") });
  const done = { ...pressed, phase: "applied" as const, apply: "taken" as const, plan };
  // A page that Redo locks again is built from the kept choices alone, with no plan.
  const redone = { ...restoreChoices("p", JSON.parse(JSON.stringify(captureChoices(pressed)))), phase: "applied" as const, apply: "taken" as const };
  assert.equal(redone.plan, null);
  const { near: _deleted, ...left } = viewOf("up").tokens;
  for (const applied of [done, redone]) {
    for (const view of [viewOf("up"), viewOf("s1"), { ...viewOf("up"), tokens: left }]) {
      const markup = drawPage(applied, [], "open", null, {}, undefined, view);
      assert.match(markup, />This save did not reach it, so it took nothing</);
      assert.match(markup, />0 pass, 1 fail</);
      assert.doesNotMatch(markup, /mover&#x27;s damage|Off the floors/);
    }
  }
  assert.match(drawPage(done, [], "open", null, {}, undefined, viewOf("s1")), />Applied to 1\. /);
  // The Prone and the damage it gave are on the creature now, and the row still says what it did (LP118-3).
  const landed = applyOp(viewOf("up"), clientOpSchema.parse({ ...plan, plan: "0192f0a8-6c1e-7a4b-9c3d-00000000000a", targets: plan.targets.map((x) => ({ ...x, effects: x.effects?.map((e) => ({ ...e, id: "0192f0a8-6c1e-7a4b-9c3d-00000000000b" })) })) }), DM, { seq: 1, at: "2026-12-27T00:00:00.000Z" });
  assert.ok(landed.ok);
  for (const applied of [done, redone]) {
    const markup = drawPage(applied, [], "open", null, {}, undefined, landed.state);
    assert.match(markup, />Gains Prone</);
    assert.doesNotMatch(markup, /Already Prone/);
  }
  // One that was gone at the press says both, and one that the save reached says what it took though it was deleted since (SVT-5).
  const { mover: _left, ...stayed } = viewOf("up").tokens;
  const missed = drawPage({ ...done, states: { ...done.states, "token:mover": { ...done.states["token:mover"], gone: true } } }, [], "open", null, {}, undefined, { ...viewOf("up"), tokens: stayed });
  assert.match(missed, />Gone</);
  assert.equal(missed.split(MISSED_WORDS).length - 1, away.split("Off the floors this area reaches").length - 1);
  const alone = { ...done, rows: page.rows.filter((r) => r.holder === "token:near") };
  const reachedOnce = drawPage(alone, [], "open", null, {}, undefined, { ...viewOf("up"), tokens: left });
  assert.match(reachedOnce, />9</);
  assert.match(reachedOnce, />Gains Prone</);
  assert.ok(!reachedOnce.includes(">Gone<") && !reachedOnce.includes(MISSED_WORDS));
  const all = { ...asPressed(held, { ...DICE, view: viewOf("s1") }), phase: "applied" as const, apply: "taken" as const };
  assert.match(drawPage(all, [], "open", null, {}, undefined, viewOf("up")), />0 pass, 2 fail</, "one that left since took what it took");
  // Before the roll the button counts whom the page reaches, and that is who rolls.
  const setup = draw("up", { phase: "setup", source: { kind: "selection", tokenIds: ["near", "mover"] }, states: {} });
  assert.ok(buttonAt(setup, "Roll 2 saves") > 0, "a selection reaches every floor of its scene");
  const notice = (sceneId: string) => renderToStaticMarkup(createElement(OpenGroupSave, { page, tokens: viewOf(sceneId).tokens, scenes: viewOf(sceneId).scenes, onOpen() {} }));
  assert.match(notice("up"), /: ready to apply\./);
  assert.match(notice("s1"), /: 1 waiting\./);
  // With the page closed, a creature deleted since waits for nothing, and one an Undo brought back waits again (US-08). From another scene no token says anything.
  const { mover: _mover, ...others } = viewOf("s1").tokens;
  const closed = (tokens: Parameters<typeof OpenGroupSave>[0]["tokens"], viewing: string | null, over: Partial<Page> = {}) => renderToStaticMarkup(createElement(OpenGroupSave, { page: { ...page, ...over }, tokens, scenes: { ...viewOf("s1").scenes, far: scene("far") }, viewing, onOpen() {} }));
  assert.match(closed(others, "s1"), /: ready to apply\./);
  assert.match(closed(others, "up"), /: ready to apply\./, "another floor of the scene holds its tokens too");
  assert.match(closed({}, "far"), /: 1 waiting\./);
  const gone = { ...page.states, "token:mover": { way: "server" as const, gone: true } };
  assert.match(closed(viewOf("s1").tokens, "s1", { states: gone }), /: 1 waiting\./);
  assert.match(closed({}, "far", { states: gone }), /: ready to apply\./);
});

test("a row that was on Skip as the others rolled gets its own roll, ask, bonus or total once the Skip is off (LP117-13)", () => {
  const view = room({
    monsters: { wolf: customMonster("wolf") },
    characters: { bree: character("bree", { name: "Bree", ownerIds: ["p1"] }) },
    tokens: { w1: token("w1", { name: "Wolf", actor: { inline: actor({ monsterId: "wolf" }) } }), g1: VIEW.tokens.g1!, b1: token("b1", { kind: "pc", name: "Bree", ownerIds: ["p1"], actor: { ref: "bree" } }) },
  });
  const test = { kind: "save", ability: "dex" } as const;
  const rows = groupRows({ ...DICE, view }, ["w1", "g1", "b1"], test, false, new Map());
  const draw = (id: string, held: import("./rows.ts").HeldRow, reopen: SaveReopen | null = null) => {
    const row = rows.find((r) => r.tokenId === id)!;
    return drawPage({ ...damagePage("9 fire"), phase: "rolled", test, dc: 13, rows: [row], states: { [row.holder]: held } }, [], "open", reopen, {}, undefined, asking(view, "r", { characterId: "bree" }));
  };
  for (const reopen of [null, { check: "undone", notice: OUTCOME_UNDONE } as SaveReopen]) {
    assert.ok(buttonAt(draw("w1", { way: "server" }, reopen), "Roll \\+2") > 0);
    assert.ok(buttonAt(draw("b1", { way: "ask" }, reopen), "Ask") > 0);
    assert.match(draw("w1", { way: "type" }, reopen), /aria-label="Wolf&#x27;s total"/);
    const stranger = draw("g1", { way: "server" }, reopen);
    assert.match(stranger, /aria-label="Bonus for Guard"/);
    assert.match(buttonTag(stranger, "Roll d20"), /disabled/, "no bonus to roll with yet");
    assert.doesNotMatch(buttonTag(draw("g1", { way: "server", typedBonus: 3 }, reopen), "Roll d20\\+3"), /aria-disabled="true"| disabled=""/);
    for (const mark of ["skip", "fail"] as const) assert.equal(buttonAt(draw("w1", { way: "server", mark }, reopen), "Roll \\+2"), -1, `${mark} waits for nothing`);
  }
  assert.equal(buttonAt(draw("w1", { way: "server", batch: { tag: "t", part: 0 } }), "Roll \\+2"), -1, "its roll is on its way");
  // A creature that is gone has nobody to roll, whatever its row waited for.
  const waits = [{ way: "ask", asked: { rollId: "r" } }, { way: "server", status: "notRolled", batch: { tag: "t", part: 0 } }] as const;
  for (const held of waits) {
    const id = held.way === "ask" ? "b1" : "w1";
    const offers = (gone: boolean) => /aria-label="(Bonus for|\w+&#x27;s total)|>Roll (them|\+2)</.test(draw(id, { ...held, gone }));
    assert.deepEqual([offers(false), offers(true)], [true, false], id);
  }
});

test("a page that can no longer be checked draws All fail, All pass, the damage, its Roll again, On a pass and Add a condition locked, as an applied page does", () => {
  // A damage-only page reopens in setup, so its outcome is open without a tap on Edit.
  const page: Page = { ...damagePage("1d6 fire"), damage: { tag: "damage", state: "committed", amounts: [4] } };
  const draw = (reopen: SaveReopen) => {
    menuBindings = [];
    const markup = drawPage(page, [], "open", reopen);
    return { markup, damageRoll: menuBindings.find((binding) => binding.name === "Group damage") };
  };
  const locked = (markup: string, name: string) => buttonTag(markup, name).includes('disabled=""');
  const reopened = draw({ check: "undone", notice: OUTCOME_UNDONE });
  assert.ok(buttonAt(reopened.markup, "All fail") > 0);
  assert.equal(locked(reopened.markup, "All fail"), false);
  assert.ok(reopened.damageRoll && !reopened.damageRoll.disabled, "the reopened damage rolls again");
  assert.ok(reopened.markup.includes("Add a condition"));
  const unavailable = draw({ check: "unavailable", notice: OUTCOME_UNAVAILABLE });
  assert.ok(locked(unavailable.markup, "All fail") && locked(unavailable.markup, "All pass"), "All fail and All pass look locked");
  assert.match(unavailable.markup, /<input(?=[^>]*value="1d6 fire")(?=[^>]*disabled="")[^>]*>/, "the damage field looks locked");
  assert.ok(unavailable.damageRoll?.disabled, "the damage's Roll again looks locked");
  assert.match(unavailable.markup, /role="radiogroup" aria-label="On a pass"[^>]*aria-disabled="true"/);
  assert.ok(!unavailable.markup.includes("Add a condition"), "Add a condition goes, as on an applied page");
});

test("a reopened No save page applies to the creatures its first Apply named, never to another creature its token now stands for", () => {
  const PLAN_ID = "019a4000-0000-7000-8000-000000000001";
  const page: Page = damagePage("9 fire");
  const ledger = { [PLAN_ID]: { memberId: DM.memberId, plan: PLAN_ID, revision: 2, state: "undone" as const, firstAppliedAt: new Date().toISOString(), seq: 0 } };
  const reopen: SaveReopen = { tracking: { id: PLAN_ID, plan: PLAN_ID, revision: 2 }, check: "undone", observed: { revision: 2, state: "undone" }, beforeApply: { version: 1, pageId: page.id, plan: PLAN_ID, choices: captureChoices(page) } };
  const repointed = structuredClone(VIEW) as typeof VIEW & { saveOutcomes: typeof ledger };
  repointed.characters.c1 = character("c1", { name: "Mira", actor: actor({ hp: { cur: 20, max: 20, temp: 0 } }) });
  repointed.tokens.g1!.actor = { ref: "c1" };
  repointed.saveOutcomes = ledger;
  const ui = captureRolls(page, repointed, reopen);
  assert.match(drawPage(page), /aria-label="What they roll"/);
  assert.doesNotMatch(drawPage(page, [], "open", reopen), /aria-label="What they roll"/, "the reopened page keeps its test, which Start over changes");
  // The button counts nobody, as the plan does.
  const apply = ui.controls.find((control) => control.children === "Nothing to apply");
  assert.ok(apply?.onClick, JSON.stringify(ui.controls.map((control) => control.children)));
  apply.onClick(PRESS);
  // The token now stands for Mira, so its row's first creature is gone and nothing goes out. Before, the row was read again
  // from the token, and Mira took the damage and Prone the Guard was dealt.
  assert.deepEqual(ui.sent.filter((op) => op.t === "actor.outcome"), []);
});

test("a row keeps its total field while the connection is down, so a total being typed survives, with its actions waiting", () => {
  const page: Page = { ...PAGE, phase: "rolled", outcome: { ...PAGE.outcome, damage: "9 fire" }, rows: groupRows(DICE, ["g1"], PAGE.test, false, new Map()), states: { "token:g1": { way: "type" } } };
  const online = drawPage(page, [], "open");
  assert.match(online, /aria-label="Guard&#x27;s total"/);
  const offline = drawPage(page, [], "closed");
  assert.match(offline, /<input(?=[^>]*aria-label="Guard&#x27;s total")(?=[^>]*readOnly="")[^>]*>/, "the field stays, read-only until the connection is back");
  assert.match(offline, /role="radiogroup" aria-label="Guard: fail, pass or skip"[^>]*aria-disabled="true"/);
  // A reopened page offline only waits to check its outcome, and keeps the field too. One that cannot be checked freezes.
  const tracking = { id: "019a4000-0000-7000-8000-000000000001", plan: "019a4000-0000-7000-8000-000000000001", revision: 2 };
  assert.match(drawPage(page, [], "closed", { tracking, check: "checking" }), /aria-label="Guard&#x27;s total"/);
  assert.doesNotMatch(drawPage(page, [], "open", { tracking, check: "unavailable", notice: OUTCOME_UNAVAILABLE }), /aria-label="Guard&#x27;s total"/);
});

test("a first Apply on a device whose clock runs ten minutes fast mints its tracking id from the server's time", () => {
  const fast = 10 * 60 * 1000;
  // The offset is the server's time less the page's monotonic clock (D-261031-170).
  const ui = captureRolls(damagePage("9 fire"), VIEW, null, { serverOffset: Date.now() - fast - performance.now() });
  const apply = ui.controls.find((control) => typeof control.children === "string" && control.children.startsWith("Apply:"));
  assert.ok(apply?.onClick);
  const now = Date.now();
  apply.onClick(PRESS);
  const outcome = ui.sent.find((op) => op.t === "actor.outcome") as (import("#shared/protocol.ts").OpOf<"actor.outcome"> & import("#shared/saveOutcomeContract.ts").SaveOutcomeFields) | undefined;
  assert.ok(outcome?.page, JSON.stringify(ui.sent));
  const minted = Number.parseInt(outcome.page.id.replaceAll("-", "").slice(0, 12), 16);
  assert.ok(Math.abs(minted - (now - fast)) < 5_000, `minted ${minted - now} ms from this device's clock`);
});

test("an area's save keeps its spell's slots and its caster's actions once it holds its Apply's own creatures, while the area is on the map (SP-12)", () => {
  const view = room({
    monsters: { dragon: customMonster("dragon", { actions: [{ name: "Fire Breath (Recharge 5-6)", text: "Dexterity Saving Throw: DC 15. Failure: 9 (2d6 + 2) Fire damage. Success: Half damage." }] }) },
    tokens: { g1: VIEW.tokens.g1!, d1: token("d1", { name: "Dragon", actor: { inline: actor({ monsterId: "dragon" }) } }) },
    templates: { a1: template("a1", { spell: "Fireball", casterId: "d1" }) },
  });
  const base = damagePage("8d6 fire");
  const page: Page = { ...base, source: { kind: "area", templateId: "a1", tokenIds: ["g1"] }, named: ["token:g1"], test: { kind: "save", ability: "dex" }, dc: 15, outcome: { ...base.outcome, slot: 3 } };
  const markup = drawPage(page, [], "open", null, {}, undefined, view);
  assert.match(markup, />Slot level</);
  assert.match(markup, />Fill from Fire Breath/);
  const spent = drawPage(page, [], "open", null, {}, undefined, { ...view, templates: {} });
  assert.doesNotMatch(spent, />Slot level<|>Fill from /, "an area that is gone has neither to give");
  const reopened = drawPage({ ...page, test: { kind: "none" } }, [], "open", { check: "undone", notice: OUTCOME_UNDONE, tracking: { id: "019a4000-0000-7000-8000-000000000001", plan: "019a4000-0000-7000-8000-000000000001", revision: 2 } }, {}, undefined, view);
  assert.match(reopened, />Slot level</);
  assert.doesNotMatch(reopened, />Fill from /, "a reopened page keeps its test, which a fill sets");
});

test("an Apply the queue let go of with no receipt draws Start over and Discard, and Discard waits while it is still queued", () => {
  const plan = { t: "actor.outcome" as const, plan: "019a4000-0000-7000-8000-000000000002", targets: [{ target: { tokenId: "g1" }, amount: 9 }] };
  const page: Page = { ...damagePage("9 fire"), phase: "applying", apply: "sending", plan };
  const stranded = drawPage(page, [], "open", { check: "unavailable", notice: OUTCOME_UNAVAILABLE });
  assert.ok(buttonAt(stranded, "Start over…") > 0);
  assert.ok(buttonAt(stranded, "Discard…?") > 0);
  assert.doesNotMatch(stranded, /aria-busy/, "nothing is on its way any more");
  const checking = drawPage(page, [], "open", { check: "checking" });
  assert.equal(buttonAt(checking, "Discard…?"), -1);
  assert.match(checking, /<button[^>]*data-kind="main"[^>]*aria-busy="true"|<button[^>]*aria-busy="true"[^>]*data-kind="main"/);
});

test("a total committed as the connection drops reaches the page, and Apply after the reconnect uses it", () => {
  const page: Page = { ...PAGE, source: { kind: "selection", tokenIds: ["g1"] }, phase: "rolled", outcome: { ...PAGE.outcome, damage: "9 fire", onPass: "half" }, rows: groupRows(DICE, ["g1"], PAGE.test, false, new Map()), states: { "token:g1": { way: "type", typed: 7 } } };
  const offline = captureRolls(page, VIEW, null, { connection: "closed" });
  const total = offline.fields.find((field) => field.label === "Guard's total");
  assert.ok(total, JSON.stringify(offline.fields.map((field) => field.label)));
  // The field commits as it loses focus, here while the room is offline.
  total.onCommit(20);
  const held = offline.saves.getState().page!;
  assert.equal(held.states["token:g1"]?.typed, 20, "the row keeps the total, though nothing is sent");
  assert.deepEqual(offline.sent, []);
  const online = captureRolls(held, VIEW, null, { connection: "open" });
  const apply = online.controls.find((control) => typeof control.children === "string" && control.children.startsWith("Apply"));
  assert.ok(apply?.onClick, JSON.stringify(online.controls.map((control) => control.children)));
  apply.onClick(PRESS);
  const outcome = online.sent.find((op) => op.t === "actor.outcome") as import("#shared/protocol.ts").OpOf<"actor.outcome"> | undefined;
  const guard = outcome?.targets.find((target) => "tokenId" in target.target && target.target.tokenId === "g1");
  assert.equal(guard?.damage?.save?.result, "pass", JSON.stringify(outcome));
});

test("Discard asks with no \"the\" before a name, which already says whose save it is (LP27-A-GS-1)", () => {
  assert.equal(groupSave.discardQuestion(PAGE), "Discard the Dexterity save for 2?");
  const fill = { name: "Fireball" } as unknown as NonNullable<Page["fill"]>;
  assert.equal(groupSave.discardQuestion({ ...PAGE, fill }), "Discard Fireball's save?");
  assert.equal(groupSave.discardQuestion({ ...PAGE, fill, test: { kind: "none" } }), "Discard Fireball?");
  assert.equal(groupSave.discardQuestion({ ...PAGE, test: { kind: "check", ability: "str" } }), "Discard the Strength check for 2?");
  assert.equal(groupSave.discardQuestion({ ...PAGE, test: { kind: "check", ability: "dex", skill: "acrobatics" } }), "Discard the Acrobatics check for 2?");
  assert.equal(groupSave.discardQuestion({ ...damagePage("9 fire") }), "Discard the damage for 1?");
});

/** What the room did to one creature's HP. */
const hpOf = (state: RoomState, id: string) => (state.tokens[id]!.actor as { inline: { hp: { cur: number } } }).inline.hp.cur;
const HIT = "Already applied to Goblin 1. Press Apply again to send it anyway, or Skip Goblin 1.";
const DM2 = { memberId: "dm2", role: "dm" as const };

/**
 * A group save of 28 Fire on Goblins 1 to 3, drawn live on the DM's page of a
 * real room (rollTable.testutil.ts), with the room's own part of it
 * (useRestoreGroupSave). Another DM's device has applied the same roll to
 * the goblins in `hit`.
 */
function rolledSave(run: (t: ReturnType<typeof drawSave>) => void | Promise<void>, over: Partial<Page> = {}, hit = ["g1"], monsters: RoomState["monsters"] = {}): Promise<void> {
  // Its number fields ask the page what has focus as they mount, and its rows measure their names, here by their letters alone.
  const browser = globalThis as { document?: unknown; ResizeObserver?: unknown };
  browser.document = Object.assign(new EventTarget(), { activeElement: null, createElement: () => ({ getContext: () => null }) });
  // The foot's row of buttons and the foot itself watch their size.
  browser.ResizeObserver = class {
    observe() {}
    disconnect() {}
  };
  const t = drawSave(over, hit, monsters);
  const end = () => {
    t.drawn.unmount();
    mock.restoreAll();
    delete browser.document;
    delete browser.ResizeObserver;
  };
  return Promise.resolve()
    .then(() => run(t))
    .finally(end);
}

function drawSave(over: Partial<Page>, hit: string[], monsters: RoomState["monsters"]) {
  const ids = ["g1", "g2", "g3"];
  const state = room({
    members: { dm1: member("dm1", "dm"), dm2: member("dm2", "dm"), p1: member("p1") },
    monsters,
    tokens: Object.fromEntries(ids.map((id, i) => [id, token(id, { name: `Goblin ${i + 1}`, x: i, actor: { inline: actor({ hp: { cur: 90, max: 90, temp: 0 }, ...(monsters[id] ? { monsterId: id } : {}) }) } })])),
  });
  const table = new RollTable(state, [{ by: DM, tag: "dmg", rolls: [{ formula: "8d6", total: 28, label: "Fire", type: "fire" }] }]);
  const [device, other] = [table.page(DM), table.page(DM2)];
  const roll = table.state.log[0]!.id;
  const { batch } = table.state.log[0]!.data as { batch: string };
  /** Another DM's device applies the roll, for 1 so that the two differ. */
  const elsewhere = (tokenId: string, landed: string[] = []) => {
    other.dispatch({ t: "actor.hp", target: { tokenId }, change: { kind: "damage", amount: 1 }, roll, landed });
    assert.equal(other.take(), null);
  };
  hit.forEach((id) => elsewhere(id));
  const dice = { view: table.state, you: DM, srd: { monsters: [], rolls: {} } };
  const page: Page = { ...damagePage("8d6 fire"), source: { kind: "selection", tokenIds: ids }, phase: "rolled", rows: groupRows(dice, ids, { kind: "none" }, false, new Map()), damage: { tag: "dmg", state: "committed", amounts: [28] }, ...over };
  const scope = new RoomScope();
  const saves = scope.get(groupSaveSlot);
  saves.setState({ page, reopen: null });
  const receipts = scope.get(receiptsSlot);
  /** What the server's own record of an answer says, asked for once one was lost. */
  let found: import("../../../lib/api.ts").ReceiptLookup = { parts: [] };
  receipts.env = { lookup: async () => found, log: () => device.held.log, seq: () => table.t.seq };
  const store = createStore(() => ({
    view: device.held, confirmed: device.held, confirmedReady: true, seq: table.t.seq, serverOffset: Date.parse(AT), pending: [], ended: null, roomId: "r1", connection: "open", you: DM, sceneId: "s1",
    local: { selectedIds: ids, multi: false }, history: { summary: null, ready: false, pending: 0, slow: false, result: null },
    toasts: [] as { id: number; text: string }[],
  }));
  let made = 0;
  const notices: string[] = [];
  const ui = {
    // The tests have no session storage to keep a draft in, which the page says once.
    notify: (text: string) => {
      if (text === SAVE_MEMORY_ONLY) return;
      const id = notices.push(text);
      store.setState((s) => ({ toasts: [...s.toasts, { id, text }] }));
    },
    dismissToast: (id: number) => store.setState((s) => ({ toasts: s.toasts.filter((toast) => toast.id !== id) })),
  };
  function Room() {
    useRestoreGroupSave();
    return createElement(groupSave.GroupSave, { parent: "Dice", onBack() {} });
  }
  const drawn = live(
    createElement(RoomProvider, {
      store: store as never,
      actions: { newId: () => `id${++made}`, dispatch: device.env.actions.dispatch } as never,
      ui: ui as never,
      assets: { url: () => "" } as never,
      children: createElement(RoomScopeProvider, { scope, children: createElement(Room) }),
    }),
  );
  device.onHeard = (held) => drawn.settled(() => store.setState({ view: held, confirmed: held, seq: table.t.seq }));
  device.settled = (act) => drawn.settled(act);
  const all = () => drawn.page.body.all();
  // The page's clock, which presses and draws share.
  let now = 0;
  mock.method(performance, "now", () => now);
  const applies = scope.get(applySlot);
  return {
    drawn, table, device, other, sent: device.sent, all, saves, notices, elsewhere, roll,
    button: () => all().find((n) => n.type === "button" && n.words.startsWith("Apply:"))!,
    /** A press of Apply a second after the last, unless told how long after. */
    apply(after = 1_000) {
      drawn.click(this.button(), (now += after));
    },
    said: () => all().filter((n) => n.props.role === "alert").map((n) => n.words),
    outcome: (i: number) => device.sent[i]!.op as OpOf<"actor.outcome">,
    /** The notices that still show. */
    toasts: () => store.getState().toasts.map((toast) => toast.text),
    find: (what: typeof found) => void (found = what),
    /** How a chip of the roll would stand beside the page. */
    chips: () => {
      const env = { applies, room: () => store.getState() as never };
      const { free: _free, ...kept } = standing(env, batch, ids.map((id) => `token:${id}`));
      return kept;
    },
    /** A chip of the roll on its way to a creature. */
    busy: (holder: string) => patchRoll(applies, batch, { busy: holder }),
    page: () => saves.getState().page!,
    setPage: (next: Partial<Page>) => drawn.settled(() => saves.setState({ page: { ...saves.getState().page!, ...next } })),
    log: () => device.held.log.filter((l) => l.data?.type === "hp"),
  };
}

describe("a damage roll that is on a creature of the page already", () => {
  test("Apply says so above itself and sends nothing, a held key or a double tap says it once, and Apply again sends the whole outcome with the hit it was told of", () =>
    rolledSave((t) => {
      const { drawn, sent, all, button, said, setPage } = t;
      drawn.key(button(), "Enter", 1_000);
      assert.deepEqual([said(), sent.length], [[HIT], 0]);
      assert.ok(all().indexOf(all().find((n) => n.props.role === "alert")!) < all().indexOf(button()), "the words stand above the button");
      for (let at = 1_500; at < 3_000; at += 33) drawn.key(button(), "Enter", at, true);
      assert.equal(sent.length, 0, "Enter held is the same press");
      setPage({ states: { "token:g2": { way: "type", mark: "skip" } } });
      assert.deepEqual(said(), [], "the words go with a change of marks");
      setPage({ states: {} });
      assert.deepEqual(said(), [], "and stay gone once it is changed back");
      drawn.click(button(), 2_999);
      assert.deepEqual([said(), sent.length], [[HIT], 0], "so Apply asks again");
      drawn.click(button(), 2_998 + PRESS_AGAIN_MS);
      assert.equal(sent.length, 0, "a press just after the words is the press that asked");
      drawn.click(button(), 2_999 + PRESS_AGAIN_MS);
      assert.deepEqual([said(), sent.map((s) => s.op.t)], [[], ["actor.outcome"]]);
      assert.deepEqual([t.outcome(0).roll, t.outcome(0).landed], [t.roll, [t.log()[0]!.id]]);
      assert.deepEqual(t.chips(), { landed: [], going: ["token:g1", "token:g2", "token:g3"], lost: [] }, "every chip of the roll waits with it");
      assert.equal(t.device.take(), null);
      assert.deepEqual([t.page().phase, t.chips().landed], ["applied", ["token:g1", "token:g2", "token:g3"]]);
      assert.deepEqual(["g1", "g2", "g3"].map((id) => hpOf(t.table.state, id)), [61, 62, 62]);
    }));

  test("one that passes for nothing is no question, and lands with the others, and one that takes half is", () => {
    const save = (onPass: "half" | "none"): Partial<Page> => ({ test: { kind: "save", ability: "dex" }, dc: 13, outcome: { ...damagePage("8d6 fire").outcome, conditions: [], onPass }, states: { "token:g1": { way: "type", mark: "pass" }, "token:g2": { way: "type", mark: "fail" }, "token:g3": { way: "type", mark: "fail" } } });
    return rolledSave((t) => {
      t.apply();
      assert.deepEqual([t.said(), t.sent.length, t.outcome(0).landed], [[], 1, []]);
      assert.equal(t.device.take(), null);
      assert.equal(hpOf(t.table.state, "g1"), 89);
    }, save("none")).then(() =>
      rolledSave((t) => {
        t.apply();
        assert.deepEqual([t.said(), t.sent.length], [[HIT], 0]);
        t.apply();
        assert.equal(t.device.take(), null);
        assert.deepEqual(["g1", "g2"].map((id) => hpOf(t.table.state, id)), [75, 62]);
      }, save("half")),
    );
  });

  test("a second hit that came after the words: Apply names it alone, and the go-ahead after that covers both", () =>
    rolledSave((t) => {
      t.apply();
      t.elsewhere("g2");
      t.apply();
      assert.deepEqual([t.said(), t.sent.length], [["Already applied to Goblin 2. Press Apply again to send it anyway, or Skip Goblin 2."], 0]);
      t.apply();
      assert.deepEqual(t.outcome(0).landed, t.log().map((l) => l.id));
      assert.equal(t.device.take(), null);
    }));

  test("one on its way from this page's own chip: nothing goes, and no go-ahead is offered", () =>
    rolledSave((t) => {
      t.drawn.settled(() => t.busy("token:g2"));
      t.apply();
      assert.deepEqual([t.said(), t.sent.length], [["Already applying to Goblin 2."], 0]);
    }, {}, []));

  test("a typed amount names no roll, and a typed row in a save that names one is held to it like the rest", () =>
    rolledSave((t) => {
      t.apply();
      assert.deepEqual([t.said(), t.sent.length, "roll" in t.outcome(0), "landed" in t.outcome(0)], [[], 1, false, false]);
    }, { outcome: { ...damagePage("28 fire").outcome }, damage: null }).then(() =>
      rolledSave((t) => {
        t.apply();
        assert.deepEqual([t.said(), t.sent.length], [[HIT], 0]);
      }, { states: { "token:g1": { way: "type", amount: 5 } } }),
    ));

  test("a roll whose line left the log: Apply says it is too old to check and sends nothing, until its amount is typed in Damage as the words say (D-270101-039, OA3-2)", () =>
    rolledSave((t) => {
      t.table.set((state) => ({ ...state, log: [] }));
      t.apply();
      assert.deepEqual([t.said(), t.sent.length], [["That roll is too old to check, so nothing changed. To apply it, type 28 Fire in Damage. Skip anyone it already hit."], 0]);
      t.apply();
      assert.equal(t.sent.length, 0);
      const named = (words: string) => t.all().find((n) => n.type === "button" && n.words === words)!;
      t.drawn.click(named("Edit"), 10_000);
      const field = t.all().find((n) => n.type === "input" && n.props.placeholder === "8d6 fire, or 28")!;
      t.drawn.settled(() => (field.props.onChange as (e: object) => void)({ target: { value: "28 Fire" } }));
      t.setPage({ states: { "token:g1": { way: "type", mark: "skip" } } });
      t.apply(11_000);
      assert.deepEqual([t.sent.length, "roll" in t.outcome(0), t.device.take()], [1, false, null]);
      assert.deepEqual(["g1", "g2", "g3"].map((id) => hpOf(t.table.state, id)), [89, 62, 62], "Goblin 1 keeps the one hit it had");
    }));
});

describe("an outcome the room refuses over a hit that crossed it", () => {
  const ASK: RollRequest = { id: "q1", rev: 1, test: { kind: "save", choices: [{ ability: "dex" }] }, dcShown: true, resultShown: true, at: AT, targets: [{ tokenId: "g1" }] };
  const withAsk = (t: { table: RollTable }) => t.table.set((state) => ({ ...state, rolls: { q1: ASK } }));
  const requests: Page["requests"] = [{ rollId: "q1", holders: ["token:g1"], state: "open" }];

  test("names whom it met, keeps its requests open and its choices, and the next Apply is the go-ahead under a new plan", () =>
    rolledSave((t) => {
      withAsk(t);
      t.apply();
      assert.deepEqual(t.outcome(0).closes, ["q1"]);
      t.elsewhere("g2");
      const held = t.table.state;
      assert.equal(t.device.take(), ALREADY_APPLIED);
      assert.equal(t.table.state, held, "nothing changed, the request included");
      const words = "Already applied to Goblin 2. Press Apply again to send it anyway, or Skip Goblin 2.";
      assert.deepEqual([t.said(), t.notices, t.page().phase], [[words], [words], "rolled"]);
      assert.ok(!t.drawn.page.body.words.includes("This roll was already applied there"), "the room's sentence is not said beside it");
      assert.deepEqual(t.chips(), { landed: ["token:g2"], going: [], lost: [] });
      t.apply();
      assert.notEqual(t.outcome(1).plan, t.outcome(0).plan);
      assert.deepEqual([t.outcome(1).landed, t.outcome(1).closes], [[t.log()[0]!.id], ["q1"]]);
      assert.equal(t.device.take(), null);
      assert.deepEqual([Object.keys(t.table.state.rolls), t.page().phase], [[], "applied"]);
    }, { requests }, []));

  test("its notice goes with the question, at the next Apply or a change of the page, and never stands beside the one that says it was applied (LP123A-A-2)", () =>
    rolledSave((t) => {
      const words = "Already applied to Goblin 2. Press Apply again to send it anyway, or Skip Goblin 2.";
      t.apply();
      t.elsewhere("g2");
      assert.equal(t.device.take(), ALREADY_APPLIED);
      t.drawn.settled(() => t.saves.setState({ asking: null }));
      assert.deepEqual(t.toasts(), [words], "it stands while the foot asks");
      t.setPage({ states: { "token:g3": { way: "type", mark: "skip" } } });
      assert.deepEqual([t.said(), t.toasts()], [[], []], "a change of marks ends both");
      t.apply();
      assert.deepEqual([t.said(), t.sent.length], [[words], 1], "asked at the press, which the foot alone says");
      t.apply();
      t.elsewhere("g2", [t.log()[0]!.id]);
      assert.equal(t.device.take(), ALREADY_APPLIED);
      assert.deepEqual(t.toasts(), [words]);
      t.apply();
      assert.deepEqual(t.toasts(), [], "the go-ahead has been given");
      assert.equal(t.device.take(), null);
      assert.deepEqual(t.toasts().map((text) => text.startsWith("Group save: ")), [true]);
    }, {}, []));

  test("a player who was asked and marked by hand waits while the request is open, and has no answer once Apply closed it (LP123A-A-1)", () =>
    rolledSave((t) => {
      withAsk(t);
      const row = () => t.drawn.page.body.words.match(/Asked, (waiting|no answer)/)?.[0];
      assert.equal(row(), "Asked, waiting");
      t.apply();
      assert.equal(t.device.take(), null);
      assert.deepEqual([t.page().phase, row()], ["applied", "Asked, no answer"]);
    }, { requests, states: { "token:g1": { way: "ask", asked: { rollId: "q1" }, mark: "fail" } } }, []));

  test("a go-ahead for one while another is hit: the foot names the other, and the next go-ahead covers both", () =>
    rolledSave((t) => {
      t.apply();
      t.apply();
      t.elsewhere("g2");
      assert.equal(t.device.take(), ALREADY_APPLIED);
      assert.deepEqual(t.said(), ["Already applied to Goblin 2. Press Apply again to send it anyway, or Skip Goblin 2."]);
      t.apply();
      assert.equal(t.sent.length, 2);
      assert.equal(t.device.take(), null);
    }));

  test("one immune, one that passes for nothing and one typed, all hit before: live it names the immune and the typed one, and read from a receipt all three", async () => {
    const over: Partial<Page> = { test: { kind: "save", ability: "dex" }, dc: 13, outcome: { ...damagePage("8d6 fire").outcome, conditions: [], onPass: "none" }, states: { "token:g1": { way: "type", mark: "fail" }, "token:g2": { way: "type", mark: "pass" }, "token:g3": { way: "type", mark: "fail", amount: 5 } } };
    const immune = { g1: customMonster("g1", { immunities: "Fire" }) };
    const crossed = (t: ReturnType<typeof drawSave>) => {
      t.apply();
      assert.equal(t.sent.length, 1);
      for (const id of ["g1", "g2", "g3"]) t.elsewhere(id);
    };
    await rolledSave((t) => {
      crossed(t);
      assert.equal(t.device.take(), ALREADY_APPLIED);
      assert.deepEqual(t.said(), ["Already applied to Goblin 1 and Goblin 3. Press Apply again to send it anyway, or Skip them."]);
      t.apply();
      assert.equal(t.device.take(), null, "the one that passed is hit by nothing");
    }, over, [], immune);
    await rolledSave(async (t) => {
      crossed(t);
      t.find({ parts: [{ part: 0, state: "refused", code: "invalid", message: ALREADY_APPLIED, seq: t.table.t.seq }] } as never);
      t.device.lose(0);
      await new Promise((resolve) => setTimeout(resolve, 0));
      t.drawn.settled(() => undefined);
      assert.deepEqual(t.said(), ["Already applied to 3 of these creatures. Press Apply again to send it anyway, or Skip them."]);
    }, over, [], immune);
  });

  test("the ask it answers is closed on the way: the page says whose it was", () => {
    const ask = castAsk("c5", { area: undefined, targets: ["g1"] });
    return rolledSave((t) => {
      t.table.set((state) => ({ ...state, casts: { c5: ask } }));
      t.setPage({ cast: { ask, who: "Thorn" } });
      t.apply();
      assert.equal(t.outcome(0).cast, "c5");
      t.table.set((state) => ({ ...state, casts: {} }));
      assert.equal(t.device.take(), ASK_CLOSED);
      assert.deepEqual([t.page().phase, t.page().applySays], ["rolled", "Thorn's ask was closed meanwhile."]);
    }, {}, []);
  });

  test("its roll came to 0 and went out of the log: the foot says to clear Damage, and then the conditions go", () =>
    rolledSave((t) => {
      t.table.set((state) => ({ ...state, log: [] }));
      t.apply();
      assert.deepEqual([t.said(), t.sent.length], [["That roll is too old to check, so nothing changed. It came to 0. To apply the rest, clear Damage."], 0]);
      t.setPage({ outcome: { ...t.page().outcome, damage: "" }, damage: null });
      t.apply();
      assert.deepEqual([t.sent.length, t.device.take()], [1, null]);
      assert.ok(t.outcome(0).targets.every((target) => (target.effects?.length ?? 0) > 0));
    }, { damage: { tag: "dmg", state: "committed", amounts: [0] } }, []));

  test("its roll went out of the log on the way: the foot says it is too old to check, and no later Apply sends it", () =>
    rolledSave((t) => {
      t.apply();
      for (let i = 0; i < 200; i++) assert.equal(t.table.take(DM2, { t: "log.chat", text: `c${i}` }), null);
      assert.equal(t.device.take(), ROLL_TOO_OLD);
      assert.deepEqual(t.said(), ["That roll is too old to check, so nothing changed. To apply it, type 28 Fire in Damage. Skip anyone it already hit."]);
      t.apply();
      assert.deepEqual([t.sent.length, t.said().length, t.log().length], [1, 1, 0]);
    }, {}, []));

  test("the hit it met is undone in the same message: the room's own sentence stands, and the next Apply goes", () =>
    rolledSave((t) => {
      t.apply();
      t.elsewhere("g2");
      assert.equal(t.device.take(0, () => t.table.t.restore(DM2, "undo")), ALREADY_APPLIED);
      assert.deepEqual([t.said(), t.page().applySays], [[], ALREADY_APPLIED]);
      t.apply();
      assert.equal(t.device.take(), null);
    }, {}, []));

  test("any other refusal says its own words, as before, and lets the chips go", () =>
    rolledSave((t) => {
      t.apply();
      t.device.answer(0, "refused", refusalOf("the save changed"));
      assert.deepEqual([t.said(), t.page().applySays, t.chips()], [[], "The save changed.", { landed: [], going: [], lost: [] }]);
    }, {}, []));

  test("whatever stood over the page goes as the refusal brings it back", () =>
    rolledSave((t) => {
      t.apply();
      t.drawn.settled(() => t.saves.setState({ asking: "area" }));
      t.elsewhere("g2");
      t.device.take();
      assert.equal(t.saves.getState().asking, null);
    }, {}, []));
});

describe("an outcome whose answer was lost", () => {
  test("with no hit in the log: its chips warn first, and the page says that it cannot be checked", () =>
    rolledSave(async (t) => {
      t.apply();
      t.device.lose(0);
      await new Promise((resolve) => setTimeout(resolve, 0));
      t.drawn.settled(() => undefined);
      assert.deepEqual(t.chips(), { landed: [], going: [], lost: ["token:g1", "token:g2", "token:g3"] });
      assert.ok(t.drawn.page.body.words.includes(OUTCOME_UNAVAILABLE));
    }, {}, []));

  test("where the log shows the hits it is no question, for a chip or for the page", () =>
    rolledSave(async (t) => {
      t.apply();
      t.device.lose(0, true);
      await new Promise((resolve) => setTimeout(resolve, 0));
      assert.deepEqual(t.chips(), { landed: ["token:g1", "token:g2", "token:g3"], going: [], lost: [] });
      assert.equal(t.page().phase, "applied");
    }, {}, []));
});

describe("an applied row tells what the room did (A-SAVE-01)", () => {
  /** What each row shows: its amount, and whether a breakdown stands with it. */
  const rows = (t: ReturnType<typeof drawSave>) => {
    const dice = { view: t.device.held as unknown as RoomState, you: DM, srd: { monsters: [], rolls: {} } };
    return t.page().rows.map((row) => {
      const out = rowOutcome(t.page(), row, dice, amountsOf(t.page()));
      return [out.amount, out.summary !== undefined];
    });
  };
  const crossed = (t: ReturnType<typeof drawSave>) => t.table.set((state) => ({ ...state, tokens: { ...state.tokens, g1: { ...state.tokens.g1!, actor: { inline: { ...(state.tokens.g1!.actor as { inline: Actor }).inline, monsterId: "salamander" } } } } }));
  const SALAMANDER = { salamander: customMonster("salamander", { immunities: "Fire" }) };

  test("another device makes one immune in the same moment: its row shows 0 and no breakdown that says 28, the notice counts two, and the same after the lines left the log, and after an Undo and a Redo", () =>
    rolledSave((t) => {
      // A change that came before, which its row says nothing of.
      t.other.dispatch({ t: "actor.hp", target: { tokenId: "g1" }, change: { kind: "damage", amount: 7 } });
      t.other.take();
      t.apply();
      crossed(t);
      assert.deepEqual(rows(t).map(([amount]) => amount), [28, 28, 28], "as it was pressed, until the answer");
      assert.equal(t.device.take(), null);
      const shown = [[0, false], [28, true], [28, true]];
      assert.deepEqual([rows(t), hpOf(t.table.state, "g1")], [shown, 83]);
      assert.deepEqual(t.notices, ["Group save: 2 took damage, 3 gained Prone. Undo takes it all back."]);
      t.table.set((state) => ({ ...state, log: [] }));
      assert.deepEqual(rows(t), shown);
      assert.equal(t.table.undo(DM), "ok");
      assert.equal(t.page().phase, "rolled");
      assert.equal(t.table.redo(DM), "ok");
      assert.deepEqual([t.page().phase, rows(t)], ["applied", shown]);
    }, {}, [], SALAMANDER));

  test("one that took all that was worked out keeps its breakdown, and one applied again shows the new amounts", () =>
    rolledSave((t) => {
      t.apply();
      assert.equal(t.device.take(), null);
      assert.deepEqual(rows(t), [[28, true], [28, true], [28, true]]);
      t.table.undo(DM);
      t.setPage({ states: { "token:g1": { way: "type", amount: 5 } } });
      t.apply();
      assert.deepEqual(rows(t)[0], [5, true], "the old amounts are gone with the press");
      assert.equal(t.device.take(), null);
      assert.deepEqual(rows(t)[0], [5, true]);
    }, {}, []));
});

describe("the words of an Apply that asked are about the page as it stood", () => {
  const SAVE: Partial<Page> = {
    test: { kind: "save", ability: "dex" },
    dc: 13,
    states: { "token:g1": { way: "type", mark: "fail", amount: "28 fire" }, "token:g2": { way: "type", mark: "pass" }, "token:g3": { way: "type", mark: "pass" } },
  };
  const outcome = damagePage("8d6 fire").outcome;
  const g1 = (amount: string | number): Partial<Page> => ({ states: { ...SAVE.states, "token:g1": { way: "type", mark: "fail", amount } } });
  const changes: [string, Partial<Page>][] = [
    ["a row's damage from Fire to Cold, the same number", g1("28 cold")],
    ["a pass from half damage to none", { outcome: { ...outcome, onPass: "none" } }],
    ["a row's Evasion", { states: { ...SAVE.states, "token:g2": { way: "type", mark: "pass", evasion: true } } }],
    ["whether players read it", { secret: true }],
  ];
  for (const [what, change] of changes) {
    test(`they go with ${what}, stay gone once it is changed back, and Apply asks again`, () =>
      rolledSave((t) => {
        t.apply();
        assert.deepEqual([t.said(), t.sent.length], [[HIT], 0]);
        const was = t.page();
        t.setPage(change);
        assert.deepEqual(t.said(), []);
        t.setPage(Object.fromEntries(Object.keys(change).map((k) => [k, was[k as keyof Page]])));
        assert.deepEqual(t.said(), []);
        t.apply();
        assert.deepEqual([t.said(), t.sent.length], [[HIT], 0]);
      }, SAVE));
  }

  test("and are no go-ahead for another save with the same roll in its place (FE103-48)", () =>
    rolledSave((t) => {
      t.apply();
      t.setPage({ id: "next" });
      assert.deepEqual(t.said(), []);
      t.apply();
      assert.deepEqual([t.said(), t.sent.length], [[HIT], 0]);
    }, SAVE));

  test("a hit elsewhere in the room, or a creature that moves, leaves them standing", () =>
    rolledSave((t) => {
      t.apply();
      t.table.set((state) => ({ ...state, tokens: { ...state.tokens, g1: { ...state.tokens.g1!, x: 9 } } }));
      assert.deepEqual(t.said(), [HIT]);
      t.apply();
      assert.equal(t.sent.length, 1);
    }, SAVE));
});

/** A device's localStorage for one test, holding `items`, put back as it was after. */
function withStorage<T>(items: Map<string, string>, run: () => T): T {
  const global = globalThis as { localStorage?: unknown };
  global.localStorage = { getItem: (key: string) => items.get(key) ?? null, setItem: (key: string, value: string) => void items.set(key, value) };
  try {
    return run();
  } finally {
    delete global.localStorage;
  }
}

describe("one press for the saves and the damage (docs/design/design-v1-qol.md 3, Q8)", () => {
  const ready = (damage: string): Page => ({ ...PAGE, secret: false, source: { kind: "selection", tokenIds: ["g1"] }, outcome: { ...PAGE.outcome, damage }, states: { "token:g1": { way: "server", typedBonus: 4 } } });

  test("with dice in the Damage field the button reads so, and one press rolls the saves, then the damage", () => {
    const page = captureRolls(ready("8d6 fire"));
    const button = page.buttons.find((b) => b.name.startsWith("Roll "));
    assert.equal(button?.name, "Roll 1 save and damage");
    button!.onRoll();
    const rolls = page.sent.filter((op) => op.t === "dice.roll");
    assert.equal(rolls.length, 2, JSON.stringify(page.sent));
    assert.ok(rolls[0]?.t === "dice.roll" && rolls[0].rolls[0]!.formula.startsWith("1d20"), "the saves first");
    assert.ok(rolls[1]?.t === "dice.roll" && rolls[1].rolls[0]!.formula === "8d6", "then the damage");
    assert.equal(page.saves.getState().page!.damage?.state, "sending", "the page waits on the damage as its own Roll would");
  });

  test("a typed amount has nothing to roll, so the button and the press stay the saves alone", () => {
    const page = captureRolls(ready("9 fire"));
    const button = page.buttons.find((b) => b.name.startsWith("Roll "));
    assert.equal(button?.name, "Roll 1 save");
    button!.onRoll();
    assert.equal(page.sent.filter((op) => op.t === "dice.roll").length, 1);
    assert.equal(page.saves.getState().page!.damage, null);
  });

  test("a refused roll sends no damage either", () => {
    // A row with no stat block and no bonus typed: the roll is refused until the DM types one.
    const page = captureRolls({ ...ready("8d6 fire"), states: { "token:g1": { way: "server" } } });
    page.buttons.find((b) => b.name.startsWith("Roll "))!.onRoll();
    assert.deepEqual(page.sent, []);
    assert.equal(page.saves.getState().page!.damage, null);
  });

  test("the words join the parts the saves already name", () => {
    assert.equal(groupSave.withDamageWords("Roll 3 saves"), "Roll 3 saves and damage");
    assert.equal(groupSave.withDamageWords("Roll 3 saves and ask 2 players"), "Roll 3 saves, ask 2 players and roll damage");
    assert.equal(groupSave.withDamageWords("Ask 2 players"), "Ask 2 players and roll damage");
    assert.equal(groupSave.withDamageWords("Freeze the rows"), "Freeze the rows and roll damage");
  });
});

describe("recent DCs in the group save (docs/design/design-v1-qol.md 3, Q9)", () => {
  test("a save's DC field offers the DCs this device sent last, and a tap sets the DC", () => {
    const items = new Map([["rvtt.saveDcs.r1", JSON.stringify([15, 13])]]);
    const markup = withStorage(items, () => drawPage({ ...PAGE, dc: 15 }));
    assert.match(markup, /role="group" aria-label="Recent DCs"/);
    const chips = [...markup.matchAll(/<button[^>]*>/g)].flatMap((m) => {
      const dc = /aria-label="DC (\d+)"/.exec(m[0])?.[1];
      return dc ? [[dc, m[0].includes("aria-pressed")]] : [];
    });
    assert.deepEqual(chips, [["13", false], ["15", false]], "lowest first, and none stays marked");
    const check = withStorage(items, () => drawPage({ ...PAGE, test: { kind: "check", ability: "dex" } }));
    assert.doesNotMatch(check, /Recent DCs/, "a check has no recent save DCs");
    assert.doesNotMatch(drawPage(PAGE), /Recent DCs/, "nothing sent yet: no row");
  });

  test("rolling a save keeps its DC for the next one, here and in Request a roll", () => {
    const items = new Map<string, string>();
    withStorage(items, () => {
      const page = captureRolls({ ...PAGE, dc: 17, secret: false, source: { kind: "selection", tokenIds: ["g1"] }, states: { "token:g1": { way: "server", typedBonus: 4 } } });
      page.buttons.find((b) => b.name.startsWith("Roll "))!.onRoll();
    });
    assert.equal(items.get("rvtt.saveDcs.r1"), "[17]");
  });
});

test("an applied row keeps the bonus it had, and one still to roll takes its creature's bonus of now (SVT-5, US-16)", () => {
  const view = room({ monsters: { wolf: customMonster("wolf") }, tokens: { g1: token("g1", { name: "Guard", actor: { inline: actor({ monsterId: "wolf" }) } }) } });
  const marked: Page = { ...PAGE, source: { kind: "selection", tokenIds: ["g1"] }, phase: "rolled", rows: groupRows({ ...DICE, view }, ["g1"], PAGE.test, false, new Map()).map((row) => ({ ...row, bonus: 7 })), states: { "token:g1": { way: "server", mark: "fail" } } };
  const draw = (over: Partial<Page>) => drawPage({ ...marked, ...over }, [], "open", null, {}, undefined, view);
  assert.match(draw({}), /Server \+2/);
  assert.match(draw({ phase: "applied", apply: "taken" }), /Server \+7/);
});

test("the notice of a taken Apply counts whom it hurt, whether the damage was typed for the whole save, rolled or typed on one row", () => {
  const view = room({
    monsters: { drake: customMonster("drake", { immunities: "Fire" }) },
    tokens: { g1: VIEW.tokens.g1!, g2: { ...VIEW.tokens.g1!, id: "g2", name: "Scout" }, d1: token("d1", { name: "Drake", actor: { inline: actor({ monsterId: "drake", hp: { cur: 30, max: 30, temp: 0 } }) } }) },
    traps: { net: { id: "net", sceneId: "s1", name: "Net", dues: {} } as never },
  });
  const tokenIds = ["g1", "g2", "d1"];
  const failed: Page = {
    ...PAGE,
    source: { kind: "selection", tokenIds },
    phase: "rolled",
    rows: groupRows({ ...DICE, view }, tokenIds, PAGE.test, false, new Map()),
    states: Object.fromEntries(tokenIds.map((id) => [`token:${id}`, { way: "type", typed: 4 }])),
    outcome: { ...PAGE.outcome, damage: "9 fire", conditions: ["prone"], saveEnds: null },
  };
  /** Presses Apply on the drawn page, has the server take it, and gives the notices the page's owner then makes. */
  const notices = (page: Page, words: RegExp) => {
    const ui = captureRolls(page, view);
    const apply = ui.controls.find((control) => words.test(String(control.children)));
    assert.ok(apply?.onClick, JSON.stringify(ui.controls.map((control) => control.children)));
    apply.onClick(PRESS);
    const plan = ui.saves.getState().page!.plan!.plan;
    const saveOutcomes = { [plan]: { memberId: DM.memberId, plan, revision: 1, state: "applied", seq: 1, firstAppliedAt: new Date().toISOString() } };
    const table = createStore(() => ({ view, confirmed: { ...view, saveOutcomes }, confirmedReady: true, seq: 1, pending: [], ended: null, roomId: "r1", connection: "open", you: DM, sceneId: "s1" }));
    const said: string[] = [];
    const stop = bindSaveLifecycle({ store: ui.saves, room: table as never, memberId: DM.memberId, receipts: new ReceiptTracker(), persist: () => true, notify: (text) => said.push(text) });
    stop();
    assert.equal(ui.saves.getState().page!.phase, "applied");
    return said;
  };
  // The drake is immune to the fire, and falls Prone with the others.
  assert.deepEqual(notices(failed, /^Apply:/), ["Group save: 2 took damage, 3 gained Prone. Undo takes it all back."]);
  view.log = [diceLine("1:0", "roll", [{ formula: "2d6", faces: [9], total: 9, label: "Fireball damage, Fire", type: "fire" }], { by: DM.memberId, batch: "b1" })];
  const rolled: Page = { ...failed, outcome: { ...failed.outcome, damage: "2d6 fire", conditions: [] }, damage: { tag: "roll", state: "committed", amounts: [9] }, fill: { name: "Fireball", from: "Fireball" } };
  assert.deepEqual(notices(rolled, /^Apply:/), ["Fireball: 2 took damage. Undo takes it all back."]);
  view.log = [];
  const byRow = setAmount({ ...failed, outcome: { ...failed.outcome, damage: "" } }, "token:d1", 5);
  assert.deepEqual(notices(byRow, /^Apply:/), ["Group save: 1 took damage, 3 gained Prone. Undo takes it all back."]);
  const passed: Page = { ...failed, states: Object.fromEntries(tokenIds.map((id) => [`token:${id}`, { way: "type", typed: 19 }])), outcome: { ...failed.outcome, onPass: "none" } };
  assert.deepEqual(notices(passed, /^Nothing to apply$/), ["Group save: it changed no one. Undo takes it all back."]);
  const net: Page = { ...passed, source: { kind: "trap", trapId: "net", due: "due", tokenIds }, fill: { name: "Net", from: "Net" }, outcome: { ...passed.outcome, damage: "" } };
  assert.deepEqual(notices(net, /^Settle:/), ["Net: it changed no one. Undo brings its card back."]);
});

test("a page the DM set anything on holds work another start asks about, and one only opened does not (LP117-4)", () => {
  const area: Page = { ...PAGE, source: { kind: "selection", tokenIds: ["g1"] } };
  assert.equal(holdsWork(captureRolls(area).saves.getState().page), false, "as it opened");
  const dc = captureRolls(area);
  dc.fields.find((field) => field.label === "DC")!.onCommit(17);
  assert.equal(dc.saves.getState().page!.dc, 17);
  assert.equal(holdsWork(dc.saves.getState().page), true, "a DC");
  const marks = captureRolls(area);
  marks.controls.find((control) => control.children === "All fail")!.onClick!(PRESS);
  assert.equal(holdsWork(marks.saves.getState().page), true, "marks");
  // Every total typed by hand sends nothing.
  const totals = captureRolls({ ...area, phase: "rolled", rows: groupRows(DICE, ["g1"], PAGE.test, false, new Map()), states: { "token:g1": { way: "type" } } });
  totals.fields.find((field) => field.label === "Guard's total")!.onCommit(14);
  assert.equal(holdsWork(totals.saves.getState().page), true, "a typed total");
  assert.equal(holdsWork({ ...totals.saves.getState().page!, phase: "applied" }), false, "applied, it is done");
  // Undo brings back what the DM chose, and Start over keeps it.
  const undone = restoreChoices("p", captureChoices(totals.saves.getState().page!));
  assert.deepEqual([holdsWork(undone), holdsWork(startedOver(undone, "next"))], [true, true]);
});
