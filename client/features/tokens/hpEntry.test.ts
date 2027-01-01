import "../../components/testing/register.ts";
import assert from "node:assert/strict";
import { afterEach, describe, mock, test } from "node:test";
import { createStore } from "zustand/vanilla";
import type { RoomState, Token, Viewer } from "#shared/model.ts";
import type { Op } from "#shared/protocol.ts";
import type { Live, LiveNode } from "../../components/testing/live.ts";
import type { Die, Rolled } from "../dice/rollTable.testutil.ts";
import type { HpRest } from "./HpSection.tsx";

/*
 * The HP entry is one frame that says which way the number goes, Damage,
 * Heal, Temp HP or Set, then the field and Apply. Apply and Enter do what
 * the frame shows.
 */

const { createElement } = await import("react");
const { renderToStaticMarkup } = await import("react-dom/server");
const { RoomProvider } = await import("../../state/view.ts");
const { RoomScope, RoomScopeProvider } = await import("../../state/scope.ts");
const { DeathSaves, HpEntry, HpSection, oneTarget } = await import("./HpSection.tsx");
const { actor, character, customMonster, diceLine, DM, entry, room, token } = await import("#shared/testutil.ts");
const { projectState } = await import("#shared/project.ts");
const { ALREADY_APPLIED, ROLL_TOO_OLD } = await import("#shared/landings.ts");
const { PRESS_AGAIN_MS } = await import("../../lib/pressAgain.ts");
const { hpDraftKey, hpDraftSlot } = await import("./hpDraft.ts");
const { hpTargets } = await import("./groupHp.ts");
const { ApplyTo } = await import("../dice/ApplyTo.tsx");
const { applySlot } = await import("../dice/apply.ts");
const { live } = await import("../../components/testing/live.ts");
const { refusalOf, RollTable } = await import("../dice/rollTable.testutil.ts");

function render(access: "all" | "relative", vitals = { name: "Thorn", dead: false, max: 20 as number | undefined }, settings: { healRevives?: boolean } = {}, role: "dm" | "player" = "dm", rest?: HpRest, ways?: "frame" | "word" | "sign"): string {
  const target = oneTarget({ tokenId: "t1" }, access, false, vitals, token("t1"));
  // HpEntry reads the room's actions only when a change is applied. The store gives the room's healing setting and the role, for the lines on the dead. The page's scope holds what a blackout keeps (hpDraft.ts).
  const store = createStore(() => ({ view: { meta: { settings } }, you: { role } }));
  const entry = createElement(HpEntry, { targets: [target], access, place: "bar", rest, ways });
  return renderToStaticMarkup(
    createElement(RoomProvider, { store: store as never, actions: {} as never, ui: {} as never, children: createElement(RoomScopeProvider, { scope: new RoomScope(), children: entry }) }),
  );
}

/** The ways in the frame as they stand, the picked one marked, and Apply after them. */
function entryRows(markup: string): string[] {
  const words = (inside: string) => inside.replace(/<span[^>]*hidden=""[^>]*>[^<]*<\/span>/g, "").replace(/<[^>]*>/g, "");
  const ways = [...markup.matchAll(/<label([^>]*data-kind="choose"[^>]*)>(.*?)<\/label>/g)].map(([, tag, inside]) => `${words(inside!)}${tag!.includes('data-chosen=""') ? ", picked" : ""}`);
  const mains = [...markup.matchAll(/<button([^>]*data-kind="main"[^>]*)>(.*?)<\/button>/g)].map(([, tag, inside]) => `${words(inside!)}${tag!.includes('data-off=""') ? ", off" : ""}`);
  return [...ways, ...mains];
}

describe("the HP entry's frame, field and Apply", () => {
  test("FL-3: a rolled chip restored after blackout keeps its damage breakdown and resistance preview", () => {
    const state = room({
      monsters: { frost: customMonster("frost", { resistances: "Cold" }) },
      tokens: { a: token("a", { actor: { inline: actor({ monsterId: "frost" }) } }) },
    });
    const target = oneTarget({ tokenId: "a" }, "all", false, { name: "Frost", dead: false, max: 20 }, token("a"));
    const scope = new RoomScope();
    const chip = { amount: 11, parts: [{ amount: 11, type: "cold" as const }], lineId: "1:0", text: "Use 11 (Cold damage)", critical: false };
    scope.get(hpDraftSlot).set(hpDraftKey("bar", [target]), { mode: "damage", text: "11", crit: false, chip });
    const store = createStore(() => ({ view: state, you: DM }));
    const el = createElement(HpEntry, { targets: [target], access: "all", place: "bar" });
    const markup = renderToStaticMarkup(createElement(RoomProvider, { store: store as never, actions: {} as never, ui: {} as never, children: createElement(RoomScopeProvider, { scope, children: el }) }));
    assert.match(markup, /<s aria-hidden="true"[^>]*>11<\/s>/);
    assert.match(markup.replace(/<[^>]*>/g, ""), /5 Cold damage/);
    assert.match(markup, /data-damage-icon="cold"/);
    assert.match(markup.replace(/<[^>]*>/g, ""), /Resists: Cold/);
  });

  test("FL-3: typed damage uses a text keyboard and shows defense words only to a viewer who may read them", () => {
    const state = room({
      monsters: { frost: customMonster("frost", { resistances: "Cold" }) },
      tokens: { a: token("a", { actor: { inline: actor({ monsterId: "frost" }) } }) },
    });
    state.meta.settings.playersApplyDamage = true;
    for (const you of [DM, { memberId: "p1", role: "player" as const }]) for (const place of ["bar", "panel"] as const) {
      const target = oneTarget({ tokenId: "a" }, "relative", false, { name: "Frost", dead: false, max: 20 }, token("a"));
      const scope = new RoomScope();
      scope.get(hpDraftSlot).set(hpDraftKey(place, [target]), { mode: "damage", text: "11 cold", crit: false });
      const store = createStore(() => ({ view: projectState(state, you, { sceneId: "s1" }), you }));
      const el = createElement(HpEntry, { targets: [target], access: "relative", place });
      const markup = renderToStaticMarkup(createElement(RoomProvider, { store: store as never, actions: {} as never, ui: {} as never, children: createElement(RoomScopeProvider, { scope, children: el }) }));
      assert.match(markup, /aria-label="HP change"[^>]*inputMode="text"/);
      if (you.role === "dm") assert.match(markup.replace(/<[^>]*>/g, ""), /Resists: Cold/);
      else {
        assert.match(markup.replace(/<[^>]*>/g, ""), /11 Cold damage/);
        assert.doesNotMatch(markup, /<s |Resists|Vulnerable|Immune/);
      }
    }
  });

  test("the four ways stand in one frame with Damage picked, then the field, then Apply, off until a number is typed", () => {
    const markup = render("all");
    assert.deepEqual(entryRows(markup), ["Damage, picked", "Heal", "Temp HP", "Set", "Apply, off"]);
    assert.match(markup, /role="radiogroup" aria-label="What the number does"/);
    assert.equal([...markup.matchAll(/type="radio"/g)].length, 4, "one Tab stop, and the arrows move along them");
    assert.match(markup, /title="Set HP"[^>]*>(?:<[^>]*>)*<input[^>]*aria-label="Set HP"/, "Set says of what");
    assert.ok(markup.indexOf('role="radiogroup"') < markup.indexOf('aria-label="HP change"') && markup.indexOf('aria-label="HP change"') < markup.indexOf(">Apply<"), "Tab goes from the frame to the field and to Apply");
    assert.doesNotMatch(markup, / disabled=""/, "off with a reason, so a press leaves the focus on Apply");
    assert.equal([...markup.matchAll(/hidden="">Type a number first\.</g)].length, 1);
  });

  test("a player who may only damage or heal has those two", () => {
    assert.deepEqual(entryRows(render("relative")), ["Damage, picked", "Heal", "Apply, off"]);
  });

  test("a phone's strip with no room for the frame has one box in the row, with the word or the sign, and the same field and Apply", () => {
    const rest = (ways: "frame" | "word" | "sign") => ({ resting: true, ways, scrolls: false, items: [], shown: null, critInHead: false, critPlace: null, onStatus() {} });
    for (const [ways, box, frame] of [["frame", null, true], ["word", "Damage", false], ["sign", "\u2212", false]] as const) {
      const markup = render("all", undefined, {}, "dm", rest(ways));
      assert.equal(/role="radiogroup"/.test(markup), frame, ways);
      const button = /<button[^>]*aria-label="What the number does: Damage"[^>]*>(.*?)<\/button>/.exec(markup);
      assert.equal(button === null ? null : button[1]!.replace(/<[^>]*>/g, ""), box, ways);
      assert.ok(markup.indexOf('aria-label="HP change"') < markup.indexOf(">Apply<"), ways);
    }
  });

  test("a short card that doesn't rest has the same box before the field", () => {
    const markup = render("all", undefined, {}, "dm", undefined, "word");
    assert.doesNotMatch(markup, /role="radiogroup"/);
    const box = markup.indexOf('aria-label="What the number does: Damage"');
    assert.ok(box >= 0 && box < markup.indexOf('aria-label="HP change"'));
  });

  // Beside a sheet at 667 x 375 and 130% the card's row is 162 px: the box 44, Apply 65 and the two gaps leave the field 45.
  test("in the narrowest card the box and the field give up their sides, so the field still shows three digits", () => {
    const sides = (ways: "word" | "sign") => {
      const markup = render("all", undefined, {}, "dm", undefined, ways);
      const field = /<input[^>]*aria-label="HP change"[^>]*>/.exec(markup)![0];
      const box = /<button[^>]*aria-label="What the number does: Damage"[^>]*>/.exec(markup)![0];
      return [Number(/padding:0 (\d+)px/.exec(field)![1]), /padding-inline:([^;"]+)/.exec(box)![1], /min-width:([^;"]+)/.exec(box)![1]];
    };
    assert.deepEqual(sides("word"), [12, "12px", "44px"]);
    const [side, ...box] = sides("sign");
    assert.deepEqual(box, ["0", "44px"]);
    // Three digits at 16 px are 30 px wide at most, and the field has an edge of 1 px on each side.
    assert.ok(162 - 44 - 65 - 2 * 4 - 2 * (Number(side) + 1) >= 30);
  });
});

describe("the HP entry's lines on the dead (docs/design/design-v1-combat-flow.md 3.5)", () => {
  const dead = { name: "Thorn", dead: true, max: 20 };
  test("an empty field adds no line", () => {
    assert.doesNotMatch(render("all", dead, { healRevives: false }), /Healing does nothing/);
    assert.doesNotMatch(render("all", dead, {}), /Brings back/, "damage counts no revival");
  });

  test("a living target gets no line", () => {
    assert.doesNotMatch(render("all", { name: "Thorn", dead: false, max: 20 }, { healRevives: false }), /dead/);
  });
});

describe("the Hit points section of a creature with no HP to show (docs/design/design-v1-combat-flow.md 3.6.6)", () => {
  const section = (actor: object, kind: { kind: "object" | "npc" | "monster"; companion?: unknown }, life = true) => {
    const token = { id: "t1", actor: { inline: {} as never }, ...kind };
    const store = createStore(() => ({ view: { meta: { settings: {} } }, you: { role: "dm" } }));
    const el = createElement(HpSection, { actor: actor as never, hpVisibility: "exact", target: { tokenId: "t1" }, access: { full: true, hp: "all", deathSaves: true, life }, name: "Thorn", token });
    return renderToStaticMarkup(createElement(RoomProvider, { store: store as never, actions: {} as never, ui: {} as never, children: createElement(RoomScopeProvider, { scope: new RoomScope(), children: el }) }));
  };
  const hp = (cur: number, max: number) => ({ hp: { cur, max, temp: 0 }, life: "dead", deathSaves: { ok: 0, fail: 2 }, effects: [] });

  test("an effect companion shows one line and nothing else, whatever HP it stores", () => {
    const markup = section(hp(0, 15), { kind: "object", companion: { of: "c1", turn: "none" } });
    assert.match(markup, /No HP: it is an effect\./);
    assert.doesNotMatch(markup, /HP change|Max HP|Revive|Dead|Death saves/);
  });

  test("a token at max HP 0 shows No HP yet with the Max HP field that gives it HP", () => {
    const markup = section(hp(0, 0), { kind: "npc" });
    assert.match(markup, /No HP yet\./);
    assert.match(markup, /aria-label="Max HP"/);
    assert.doesNotMatch(markup, /HP change|Temporary HP|Revive/);
  });

  test("an ordinary object keeps its HP and has no life buttons", () => {
    const markup = section({ ...hp(0, 10), life: "dead" }, { kind: "object" });
    assert.match(markup, /aria-label="HP change"/);
    assert.doesNotMatch(markup, />Revive</);
    assert.match(section({ ...hp(0, 10), life: "dead" }, { kind: "monster" }), />Revive</, "a creature's panel keeps it");
  });
});


/*
 * The token panel's and the token bar's death save Roll (DeathSaves) waits
 * while this device shows the creature's Regeneration open, with the reason
 * under it (docs/design/design-v1-combat-controls.md 2.3 and 4.4).
 */
describe("the death save Roll while Regeneration is open", () => {
  const TROLL = customMonster("troll", {
    name: "Troll",
    traits: [{ name: "Regeneration", text: "The troll regains 15 Hit Points at the start of each of its turns. If the troll takes Acid or Fire damage, this trait doesn't function at the start of the troll's next turn." }],
  });

  function draw(settled: boolean, pending: readonly { n: number; op: { t: string }; at: number }[] = []): string {
    const record = { id: 7, entryId: "e1", round: 2, hp: 0, life: "dying" as const, ...(settled ? { settled: { regeneration: { state: "done" as const, total: 15 } } } : {}) };
    const view = room({
      monsters: { troll: TROLL },
      tokens: { tr: token("tr", { kind: "monster", name: "Troll", actor: { inline: actor({ monsterId: "troll", hp: { cur: 0, max: 84, temp: 0 }, life: "dying", turnRecord: record }) } }) },
      encounter: { rev: 0, round: 2, activeEntryId: "e1", entries: [entry("e1", { tokenId: "tr" })] },
    });
    const store = createStore(() => ({ view, confirmed: view, pending, roomId: "r1", connection: "open", you: DM, sceneId: "s1", local: { selectedIds: [], multi: false } }));
    const saves = createElement(DeathSaves, { saves: { ok: 0, fail: 1 }, canEdit: true, target: { tokenId: "tr" }, onChange() {} });
    return renderToStaticMarkup(createElement(RoomProvider, { store: store as never, actions: {} as never, ui: {} as never, children: createElement(RoomScopeProvider, { scope: new RoomScope(), children: saves }) }));
  }
  const roll = (markup: string) => /<button[^>]*aria-label="Roll a Death Save"[^>]*>/.exec(markup)?.[0] ?? "";

  test("off, and saying why, while Regeneration is open, and on once it is settled", () => {
    const waiting = draw(false);
    assert.match(roll(waiting), /aria-disabled="true"/);
    const reasons = /aria-describedby="([^"]+)"/.exec(roll(waiting))?.[1]?.split(" ") ?? [];
    assert.ok(reasons.some((id) => new RegExp(`id="${id}"[^>]*>Waiting for Regeneration<`).test(waiting)));
    assert.match(waiting.replace(/<span[^>]*hidden=""[^>]*>[^<]*<\/span>/g, ""), /Waiting for Regeneration/, "and to the eye");
    const open = draw(true);
    assert.ok(roll(open), "the Roll draws");
    assert.doesNotMatch(roll(open), /disabled/);
    assert.doesNotMatch(open, /Waiting for Regeneration/);
  });

  test("busy while a turn change waits for its answer, and live once none does", () => {
    assert.match(roll(draw(true, [{ n: 1, op: { t: "encounter.next" }, at: 0 }])), /aria-busy="true"/);
    assert.doesNotMatch(roll(draw(true)), /aria-busy/);
  });
});

test("FL-4 design: healing, temporary and set HP entries render the shared slip in bars and pages", () => {
  for (const place of ["bar", "panel"] as const) for (const [input, kind, words] of [["+5", "heal", "Heal 5"], ["t5", "temp", "Set Temporary HP to 5"], ["=20", "set", "Set HP to 20"]] as const) {
    const state = room({ tokens: { a: token("a", { actor: { inline: actor() } }) } });
    const target = oneTarget({ tokenId: "a" }, "all", false, { name: "Guard", dead: false, max: 20 }, token("a"));
    const scope = new RoomScope();
    scope.get(hpDraftSlot).set(hpDraftKey(place, [target]), { mode: "damage", text: input, crit: false });
    const store = createStore(() => ({ view: state, you: DM }));
    const el = createElement(HpEntry, { targets: [target], access: "all", place });
    const markup = renderToStaticMarkup(createElement(RoomProvider, { store: store as never, actions: {} as never, ui: {} as never, children: createElement(RoomScopeProvider, { scope, children: el }) }));
    assert.ok(markup.includes(`data-hp-preview="${kind}"`));
    assert.ok(markup.includes(words));
  }
});


test("a plain HP death-save result keeps the base words without empty mode punctuation", async () => {
  const { optionSlot } = await import("../dice/optionState.ts");
  const { receiptsSlot } = await import("../dice/useReceipt.ts");
  for (const face of [8, 20]) {
    const view = room({ tokens: { dying: token("dying", { actor: { inline: actor({ life: "dying" }) } }) } });
    const scope = new RoomScope();
    const options = scope.get(optionSlot); options.setState({ tags: { "deathSave:dying": "saved" } }); options.getInitialState = options.getState;
    const receipts = scope.get(receiptsSlot);
    receipts.env = { lookup: async () => ({ parts: [] }), log: () => [{ id: "2:0", at: "", kind: "event", data: { type: "dice", tag: "saved", by: "dm", to: "dm", rolls: [{ formula: "1d20", faces: [face], total: face }] } }] };
    receipts.sending("saved", 0); receipts.answer("saved", 0, "taken");
    const store = createStore(() => ({ view, you: DM, connection: "open", local: { selectedIds: [], multi: false } }));
    const html = renderToStaticMarkup(createElement(RoomProvider, { store: store as never, actions: {} as never, ui: {} as never, children: createElement(RoomScopeProvider, { scope, children: createElement(DeathSaves, { saves: { ok: 0, fail: 0 }, canEdit: true, target: { tokenId: "dying" }, onChange() {} }) }) }));
    const status = [...html.matchAll(/role="status"[^>]*>(.*?)<\/span>/g)].map((m) => m[1]!.replace(/<[^>]*>/g, "")).find((said) => said !== "");
    assert.equal(status, face === 20 ? "20, Natural 20" : "8");
  }
});

// The pips of a reader who cannot edit are natively disabled yet show a state, so they keep their colors. The mark tells the app's disabled-look sweep (D-261101-302).
test("death save pips a reader cannot change carry the read-only mark, and editable ones do not", () => {
  const draw = (canEdit: boolean) => {
    const store = createStore(() => ({ view: room({}), you: DM, connection: "open", sceneId: "s1", local: { selectedIds: [], multi: false } }));
    const saves = createElement(DeathSaves, { saves: { ok: 1, fail: 0 }, canEdit, onChange() {} });
    return renderToStaticMarkup(createElement(RoomProvider, { store: store as never, actions: {} as never, ui: {} as never, children: createElement(RoomScopeProvider, { scope: new RoomScope(), children: saves }) }));
  };
  const pips = (markup: string) => [...markup.matchAll(/<button[^>]*aria-label="(?:Successes|Failures): set to \d"[^>]*>/g)].map((m) => m[0]);
  const reading = pips(draw(false));
  assert.equal(reading.length, 6);
  for (const pip of reading) assert.match(pip, /disabled="" data-disabled-look="readonly"/);
  const editing = pips(draw(true));
  assert.equal(editing.length, 6);
  for (const pip of editing) assert.doesNotMatch(pip, /data-disabled-look|disabled=""/);
});

/*
 * One roll lands on a creature once (docs/design/design-v1-roll-clarity.md
 * C8), pressed as a person presses it: the bar's and a panel's entry, a
 * group's and the tracker's, and the roll's own chips, live on one page.
 */
describe("an amount a roll filled in lands on a creature once", () => {
  const mounted: Live[] = [];
  // The entry asks which input was last. Every press here is a pointer's, and quickBand.test.ts presses by keys.
  globalThis.document ??= { documentElement: { getAttribute: () => "pointer" } } as never;
  afterEach(() => {
    mounted.splice(0).forEach((m) => m.unmount());
    mock.restoreAll();
  });
  const DAMAGE = "Longsword damage, Slashing";
  const roll = (by: Viewer, over: Partial<Die> = {}, more: Partial<Rolled> = {}): Rolled => ({ by, tag: "tag", rolls: [{ total: 7, label: DAMAGE, type: "slashing", ...over }], ...more });
  type Place = { ids: string[]; place: "bar" | "panel"; character?: string };

  /** Entries and the roll's own chips on one page of a real room (rollTable.testutil.ts). */
  function mount(entries: Place[], opts: { you?: Viewer | undefined; rolled?: Rolled[]; view?: Partial<RoomState> } = {}) {
    const you = opts.you ?? DM;
    const base = room({
      tokens: Object.fromEntries(["Thistle", "Morgan", "Bree"].map((name, i) => [name, token(name, { name, x: i, y: 0, ownerIds: ["p1"], disposition: "neutral" })])),
      ...opts.view,
    });
    const table = new RollTable({ ...base, meta: { ...base.meta, settings: { ...base.meta.settings, playersApplyDamage: true } } }, opts.rolled ?? [roll(you)]);
    const device = table.page(you);
    const { sent } = device;
    const toasts: string[] = [];
    const store = createStore(() => ({ view: device.held, confirmed: device.held, you, sceneId: "s1", roomId: "r1", connection: "open", pending: [], local: { selectedIds: entries[0]!.ids, multi: false, panel: null, panelList: false, sheetHidden: false } }));
    const scope = new RoomScope();
    const lines = [...device.held.log];
    const tree = (at: Place[], gate = false) =>
      createElement(RoomProvider, {
        store: store as never,
        actions: device.env.actions as never,
        ui: { tap: () => {}, closeSheets: () => {}, setMultiSelect: () => {}, holdReload: () => {}, notify: (text: string) => void toasts.push(text) } as never,
        assets: { url: () => "" } as never,
        children: createElement(RoomScopeProvider, {
          scope,
          children: gate
            ? null
            : [
                createElement(ApplyTo, { key: "chips", lines }),
                ...at.map((e, i) => {
                  const targets = e.character
                    ? [oneTarget({ characterId: e.character }, "all", false, { name: table.state.characters[e.character]!.name, dead: false, max: 20 })]
                    : hpTargets(e.ids.map((id) => store.getState().view.tokens[id] as Token), { role: you.role, memberId: you.memberId, characters: table.state.characters, playersApplyDamage: true, labels: new Map() });
                  return createElement(HpEntry, { key: `e${i}`, targets, access: "all", place: e.place });
                }),
              ],
        }),
      });
    // The page's clock, which presses and draws share.
    let clock = 0;
    mock.method(performance, "now", () => clock);
    const page = live(tree(entries));
    mounted.push(page);
    device.onHeard = (held) => page.settled(() => store.setState({ view: held, confirmed: held }));
    device.settled = (run) => page.settled(run);
    const entry = (i = 0) => {
      const form = page.page.body.children.filter((n) => n.type === "form")[i]!;
      const field = form.all().find((n) => n.props["aria-label"] === "HP change")!;
      // Without the unseen reason of one that is off.
      const label = (n: LiveNode) => n.all().find((c) => c.props["data-words"] !== undefined)?.words ?? n.words;
      const button = (words: string | RegExp) => form.all().find((n) => n.type === "button" && (typeof words === "string" ? label(n) === words : words.test(label(n))));
      const ways = () => form.all().filter((n) => n.type === "input" && n.props.type === "radio");
      const wayOf = (n: LiveNode) => label(n.parent!);
      const wait = (after: number) => (clock += after);
      return {
        form, field,
        value: () => field.props.value,
        use: () => button(/^Use /),
        fill: () => page.click(button(/^Use /)!, wait(1_000)),
        apply: (after = 1_000) => page.click(button("Apply")!, wait(after)),
        button: () => button("Apply")!,
        /** Moves the pick by its word in the frame. */
        pick: (way: string) => page.fire(Object.assign(ways().find((n) => wayOf(n) === way)!, { checked: true }), "onChange"),
        /** The way that Apply and Enter take, or null where the frame shows none. */
        picked: () => ways().filter((n) => n.props.checked === true).map(wayOf)[0] ?? null,
        off: () => button("Apply")!.props["aria-disabled"] === true,
        enterSays: () => form.children.find((n) => n.props["data-enter-says"] !== undefined)!.words,
        type: (value: string) => page.type(field, value),
        said: () => form.children.find((n) => n.props.role === "status")!.words,
        shown: () => form.words,
      };
    };
    const chip = (name: string) => page.page.body.all().find((n) => n.type === "button" && n.shown === name);
    return {
      page, room: table, sent, toasts, scope, entry, store,
      waiting: () => entry().button().props["aria-busy"] === true,
      show: (at: Place[]) => {
        store.setState((s) => ({ local: { ...s.local, selectedIds: at[0]!.ids } }));
        page.show(tree(at));
      },
      gate: () => page.show(tree(entries, true)),
      open: () => page.show(tree(entries)),
      press: (name: string) => page.click(chip(name)!, (clock += 1_000)),
      checked: (name: string) => chip(name)!.props["aria-disabled"] === true,
      busy: (name: string) => chip(name)!.props["aria-busy"] === true,
      /** The room takes the press, or refuses it, or the connection is lost before it comes. */
      taken: (i: number) => assert.equal(device.take(i), null),
      refused: (i: number) => device.answer(i, "refused", refusalOf("no")),
      lost: (i: number) => device.lose(i),
      crossed: (i: number) => assert.equal(device.take(i), ALREADY_APPLIED),
      old: (i: number) => assert.equal(device.take(i), ROLL_TOO_OLD),
      /** Another DM's device applies the roll. */
      elsewhere: (tokenId: string) => {
        assert.equal(table.take({ memberId: "dm2", role: "dm" }, { t: "actor.hp", target: { tokenId }, change: { kind: "damage", amount: 7 }, roll: lines[0]!.id, landed: [] } as Op), null);
        table.tell();
      },
      targets: () => sent.map((s) => (s.op as { target: { tokenId?: string; characterId?: string } }).target.tokenId ?? "character"),
      tick: (ms: number) => (clock += ms),
    };
  }
  const T: Place = { ids: ["Thistle"], place: "bar" };
  const T2: Place = { ids: ["Thistle"], place: "panel" };
  const PAT: Viewer = { memberId: "p1", role: "player" };

  test("two entries filled from one roll, for the DM and a player: the second says the first is on its way, then that it landed, and Apply again sends once more", () => {
    for (const you of [undefined, PAT]) {
      const t = mount([T, T2], { you });
      t.entry(0).fill();
      t.entry(1).fill();
      t.entry(0).apply();
      assert.ok(t.busy("Thistle") && t.waiting());
      assert.equal(t.entry(0).value(), "7", "the number stays until the answer");
      t.entry(1).apply();
      assert.equal(t.entry(1).said(), "Already applying to Thistle.");
      assert.deepEqual([t.sent.length, t.entry(1).value()], [1, "7"], "nothing went");
      t.taken(0);
      assert.ok(t.checked("Thistle") && !t.waiting());
      assert.equal(t.entry(0).value(), "");
      t.entry(1).apply();
      assert.equal(t.entry(1).said(), "Already applied to Thistle. Press Apply again to send it anyway.");
      t.entry(1).apply();
      assert.equal(t.sent.length, 2, "the go-ahead");
      const [first, second] = t.sent.map((x) => x.op as { landed: string[] });
      assert.equal(second!.landed.length, 1);
      assert.deepEqual({ ...second, landed: [] }, first, "the same number, type and roll, and the hit it was told of");
      t.taken(1);
      assert.deepEqual([t.entry(1).value(), t.entry(1).said()], ["", ""]);
      assert.ok(t.checked("Thistle"));
    }
  });

  test("another device's hit: Use goes, an entry that holds the number asks, and one whose press crossed it says so in its place, with no toast", () => {
    const t = mount([T, T2]);
    t.entry(0).fill();
    t.entry(1).fill();
    t.entry(0).apply();
    t.elsewhere("Thistle");
    t.entry(1).apply();
    assert.equal(t.entry(1).said(), "Already applying to Thistle.");
    t.page.settled(() => undefined);
    assert.equal(t.sent.length, 1);
    t.crossed(0);
    assert.deepEqual([t.entry(0).value(), t.entry(0).said(), t.toasts], ["7", "Already applied to Thistle. Press Apply again to send it anyway.", []]);
    assert.ok(t.checked("Thistle"));
    assert.equal(t.entry(0).use(), undefined);
    t.entry(0).apply();
    t.taken(1);
    assert.deepEqual([t.entry(0).value(), t.entry(0).said()], ["", ""]);
  });

  test("a press whose entry moved on before the answer: what it came to is a toast, and a number typed since stays", () => {
    const t = mount([T]);
    t.entry().fill();
    t.entry().apply();
    t.entry().type("3");
    t.elsewhere("Thistle");
    t.crossed(0);
    assert.deepEqual([t.entry().value(), t.entry().said(), t.toasts], ["3", "", ["Already applied to Thistle."]]);
    const gone = mount([T]);
    gone.entry().fill();
    gone.entry().apply();
    gone.show([{ ids: ["Morgan"], place: "panel" }]);
    gone.refused(0);
    assert.deepEqual(gone.toasts, ["Not saved. No."], "a refusal's own words, as any other change's");
    // A panel's entry stays as its group changes, and the number with it.
    const group = mount([{ ids: ["Thistle"], place: "panel" }]);
    group.entry().fill();
    group.entry().apply();
    group.elsewhere("Thistle");
    group.show([{ ids: ["Morgan"], place: "panel" }]);
    assert.ok(!group.waiting(), "the press was for other creatures");
    group.crossed(0);
    assert.deepEqual([group.entry().value(), group.entry().said(), group.toasts], ["7", "", ["Already applied to Thistle."]]);
  });

  test("while a press waits, Crit neither comes nor goes with the hit this page only expects, so nothing moves under a tap", () => {
    const t = mount([T]);
    const crit = () => t.entry().form.all().some((n) => n.type === "button" && n.props["aria-label"] === "Critical Hit (two failed Death Saves)");
    const dying = () => {
      t.page.settled(() => t.store.setState((s) => ({ view: { ...s.view, tokens: { ...s.view.tokens, Thistle: { ...s.view.tokens.Thistle!, actor: { inline: actor({ hp: { cur: 0, max: 7, temp: 0 }, life: "dying" }) } } } } })));
      t.open();
    };
    t.entry().fill();
    t.entry().apply();
    dying();
    assert.ok(!crit());
    t.taken(0);
    dying();
    assert.ok(crit(), "once the answer is in, the next hit can be one");
  });

  test("after the answer the words say it landed, and the Apply again double-tapped sends one", () => {
    const t = mount([T, T2]);
    t.entry(0).fill();
    t.entry(1).fill();
    t.entry(0).apply();
    t.taken(0);
    t.entry(1).apply();
    assert.equal(t.entry(1).said(), "Already applied to Thistle. Press Apply again to send it anyway.");
    t.entry(1).apply(PRESS_AGAIN_MS - 1);
    assert.equal(t.sent.length, 1, "the press that asked, tapped twice");
    t.entry(1).apply(1);
    t.entry(1).apply(50);
    assert.equal(t.sent.length, 2, "the go-ahead tapped twice waits on the first");
  });

  test("an entry filled, then the DM's chip applies the roll: the entry says so before and after the chip's answer", () => {
    for (const taken of [false, true]) {
      const t = mount([T]);
      t.entry().fill();
      t.press("Thistle");
      if (taken) t.taken(0);
      t.entry().apply();
      assert.equal(t.entry().said(), taken ? "Already applied to Thistle. Press Apply again to send it anyway." : "Already applying to Thistle.");
      assert.equal(t.sent.length, 1);
    }
  });

  test("a player's panel entry filled, then their chip fills the bar and its Apply sends: the panel's Apply says so", () => {
    for (const taken of [false, true]) {
      const t = mount([T, T2], { you: PAT });
      t.entry(1).fill();
      t.press("Thistle");
      assert.equal(t.entry(0).value(), "7", "the chip filled the bar");
      t.entry(0).apply();
      if (taken) t.taken(0);
      t.entry(1).apply();
      assert.match(t.entry(1).said(), taken ? /^Already applied to Thistle\./ : /^Already applying to Thistle\./);
      assert.equal(t.sent.length, 1);
    }
  });

  test("Enter held in the field and on Apply says the words once and sends nothing, and a new press sends", () => {
    for (const where of ["field", "button"] as const) {
      const t = mount([T, T2]);
      t.entry(1).fill();
      t.press("Thistle");
      t.taken(0);
      const node = () => (where === "field" ? t.entry(1).field : t.entry(1).button());
      const start = t.tick(1_000);
      t.page.key(node(), "Enter", start);
      for (let at = 30; at < 1_500; at += 30) t.page.key(node(), "Enter", start + at, true);
      t.tick(1_500);
      assert.equal(t.sent.length, 1);
      assert.match(t.entry(1).said(), /^Already applied to Thistle\./);
      t.page.key(node(), "Enter", t.tick(100));
      assert.equal(t.sent.length, 2);
    }
  });

  test("a group entry was told about two, then a third is picked: the words go, and Apply sends to the third alone", () => {
    for (const place of ["bar", "panel"] as const) {
      const two: Place = { ids: ["Thistle", "Morgan"], place };
      const t = mount([two]);
      t.entry().fill();
      t.press("Thistle");
      t.taken(0);
      t.press("Morgan");
      t.taken(1);
      t.entry().apply();
      assert.equal(t.entry().said(), "Already applied to Thistle and Morgan. Press Apply again to send it anyway.");
      t.show([{ ids: ["Thistle", "Morgan", "Bree"], place }]);
      assert.deepEqual([t.entry().said(), t.entry().value()], ["", "7"]);
      t.entry().apply();
      assert.deepEqual(t.targets().slice(2), ["Bree"]);
      assert.deepEqual([t.entry().said(), t.entry().value()], ["", "7"]);
      t.taken(2);
      assert.deepEqual([t.entry().said(), t.entry().value()], ["Already applied to Thistle and Morgan. Sent to the others only.", ""]);
      assert.ok(t.checked("Bree"));
    }
  });

  test("the picks change and change back: the go-ahead is gone, so Apply asks again", () => {
    const two: Place = { ids: ["Thistle", "Morgan"], place: "bar" };
    const t = mount([two]);
    t.entry().fill();
    for (const [i, name] of ["Thistle", "Morgan"].entries()) (t.press(name), t.taken(i));
    t.entry().apply();
    t.show([T]);
    assert.equal(t.entry().said(), "");
    t.show([two]);
    assert.equal(t.entry().said(), "", "the old words do not come back");
    t.entry().apply();
    assert.match(t.entry().said(), /^Already applied to Thistle and Morgan\. Press Apply again/);
    t.show([T]);
    t.entry().apply();
    assert.match(t.entry().said(), /^Already applied to Thistle\. Press Apply again/);
    assert.equal(t.sent.length, 2);
  });

  test("three selected, one landed: two ops in one undo step, and once both are in the entry clears and says whom it left out", () => {
    const all: Place = { ids: ["Thistle", "Morgan", "Bree"], place: "bar" };
    const t = mount([all]);
    t.entry().fill();
    t.press("Thistle");
    t.taken(0);
    t.entry().apply();
    assert.deepEqual(t.targets().slice(1), ["Morgan", "Bree"]);
    assert.ok(t.sent[1]!.group !== undefined && t.sent[1]!.group === t.sent[2]!.group, "one undo takes both back");
    t.taken(1);
    assert.equal(t.entry().value(), "7");
    t.taken(2);
    assert.deepEqual([t.entry().value(), t.entry().said()], ["", "Already applied to Thistle. Sent to the others only."]);
    t.entry().type("3");
    assert.equal(t.entry().said(), "", "the words go at the next edit");
  });

  test("a refusal frees the creature, before the second entry is pressed and after it was told", () => {
    for (const told of [false, true]) {
      const t = mount([T, T2]);
      t.entry(0).fill();
      t.entry(1).fill();
      t.entry(0).apply();
      if (told) t.entry(1).apply();
      t.refused(0);
      assert.ok(!t.checked("Thistle") && !t.busy("Thistle"));
      t.entry(1).apply();
      assert.equal(t.sent.length, 2);
      t.taken(1);
      assert.ok(t.checked("Thistle"));
    }
  });

  test("the room settles without the answer: a linked entry says it may have happened", () => {
    const t = mount([T, T2]);
    t.entry(0).fill();
    t.entry(1).fill();
    t.entry(0).apply();
    t.lost(0);
    t.entry(1).apply();
    assert.equal(t.entry(1).said(), "This may have happened to Thistle. Check Chat. Press Apply again to send it anyway.");
    assert.equal(t.sent.length, 1);
    t.entry(1).apply();
    assert.equal(t.sent.length, 2);
  });

  test("an amount typed, or filled and then edited or sent as something else, sends at once for a creature the roll landed on", () => {
    for (const how of ["typed", "edited", "healed"] as const) {
      const t = mount([T]);
      if (how !== "typed") t.entry().fill();
      t.press("Thistle");
      t.taken(0);
      if (how !== "healed") t.entry().type(how === "typed" ? "7" : "8");
      if (how === "healed") t.entry().pick("Heal");
      t.entry().apply();
      assert.deepEqual([t.sent.length, "roll" in t.sent[1]!.op, t.entry().said(), t.entry().value()], [2, false, "", ""], how);
    }
  });

  test("a typed amount leaves Apply free while its answer is out, and one that changed nobody says so then", () => {
    const t = mount([T]);
    t.entry().type("+4");
    t.entry().apply();
    assert.deepEqual([t.waiting(), t.entry().value(), t.entry().said()], [false, "", ""]);
    t.taken(0);
    assert.equal(t.entry().said(), "Nothing changed: Thistle was at full HP.");
    t.entry().type("-4");
    t.entry().apply();
    t.taken(1);
    assert.deepEqual([t.entry().said(), t.toasts], ["", []]);
  });

  test("a roll that its first hit pushed out of a full log leaves the second creature out: a toast says so where the entry has closed (A123-02)", () => {
    const t = mount([{ ids: ["Thistle", "Morgan"], place: "bar" }]);
    for (let i = 0; i < 199; i++) assert.equal(t.room.take(DM, { t: "log.chat", text: `c${i}` } as Op), null);
    t.page.settled(() => t.room.tell());
    t.entry().fill();
    t.entry().apply();
    assert.equal(t.sent.length, 2);
    t.show([{ ids: ["Bree"], place: "bar" }]);
    t.taken(0);
    t.old(1);
    assert.deepEqual(t.toasts, ["That roll is too old to check, so nothing changed for Morgan. Type the amount to apply it."]);
    assert.equal(t.entry().said(), "", "the entry of another creature says nothing of it");
  });

  test("a healing roll in two entries lands once", () => {
    const t = mount([T, T2], { rolled: [roll(DM, { total: 9, label: "Cure Wounds healing", type: undefined })] });
    for (const i of [0, 1]) t.entry(i).fill();
    t.entry(0).apply();
    t.taken(0);
    t.entry(1).apply();
    assert.equal(t.sent.length, 1);
    assert.equal(t.entry(1).said(), "Already applied to Thistle. Press Apply again to send it anyway.");
  });

  test("a rolled heal picks Heal as it fills the field, and once applied the entry is back on Damage", () => {
    const t = mount([T], { rolled: [roll(DM), roll(DM, { total: 9, label: "Cure Wounds healing", type: undefined }, { tag: "tag2" })] });
    const e = t.entry();
    const use = (amount: number) => t.page.click(e.form.all().find((n) => n.type === "button" && n.words.startsWith(`Use ${amount}`))!, t.tick(1_000));
    assert.deepEqual([e.picked(), e.off(), e.enterSays()], ["Damage", true, ""]);
    use(9);
    assert.deepEqual([e.value(), e.picked(), e.off(), e.enterSays()], ["9", "Heal", false, "Enter heals."]);
    use(7);
    assert.deepEqual([e.value(), e.picked(), e.enterSays()], ["7", "Damage", ""], "both rolls are offered at once, and each picks its own way");
    use(9);
    t.page.key(e.field, "Enter", t.tick(1_000));
    assert.deepEqual((t.sent[0]!.op as { change: object }).change, { kind: "heal", amount: 9 });
    t.taken(0);
    assert.deepEqual([e.value(), e.picked(), e.off(), e.enterSays()], ["", "Damage", true, ""], "a Heal left standing would heal the next hit");
  });

  test("whatever fills the field, Apply never sends a Critical Hit that is not in view, ticked", () => {
    const dying = (name: string) => token(name, { name, ownerIds: ["p1"], actor: { inline: actor({ hp: { cur: 0, max: 7, temp: 0 }, life: "dying" }) } });
    const view = { tokens: { Thistle: dying("Thistle"), Morgan: token("Morgan", { name: "Morgan", ownerIds: ["p1"] }) } };
    const rolled = [roll(DM), roll(DM, { total: 9, label: "Cure Wounds healing", type: undefined }, { tag: "tag1" }), roll({ memberId: "p2", role: "player" }, { total: 14, label: "Longsword critical damage, Slashing" })];
    let ticked = 0;
    for (const ids of [["Thistle"], ["Thistle", "Morgan"]]) {
      for (const [tick, back] of [[true, true], [true, false], [false, true]] as const) {
        for (const fill of [["7"], ["Use 7"], ["Use 9"], ["Use 14"], ["Use 14", "Use 9"], ["Use 14", "8", "Use 9"], ["+5", "5"], ["Use 9", "Use 7"]]) {
          const t = mount([{ ids, place: "bar" }], { view, rolled });
          const e = t.entry();
          const crit = () => e.form.all().find((n) => n.type === "button" && n.props["aria-label"] === "Critical Hit (two failed Death Saves)");
          assert.ok(!e.form.all().some((n) => n.props.type === "checkbox"), "the same toggle as in the sheet's band and a phone's strip (LP2-C17)");
          if (tick) t.page.click(crit()!, t.tick(1_000));
          for (const step of fill) {
            if (step.startsWith("Use ")) t.page.click(e.form.all().find((n) => n.type === "button" && n.words.startsWith(step))!, t.tick(1_000));
            else e.type(step);
          }
          // A rolled heal picked Heal, which takes no Critical Hit, and Damage may be picked again after it.
          if (back) e.pick("Damage");
          const seen = crit()?.props["aria-pressed"] === true;
          e.apply(1_000);
          const crits = t.sent.map((x) => (x.op as { change: { crit?: boolean } }).change.crit === true);
          const how = `${ids.join(" and ")}, ${tick ? "ticked, " : ""}${fill.join(", then ")}${back ? ", then Damage" : ""}`;
          assert.equal(crits.length, ids.length, how);
          assert.deepEqual(crits, ids.map((id) => id === "Thistle" && seen), how);
          if (seen) ticked++;
        }
      }
    }
    assert.ok(ticked >= 16, `Crit was on in ${ticked} of the cases`);
  });

  test("typed math lights its own way, Apply and Enter do that, and the pick from before holds once the sign is gone", () => {
    for (const [text, way, says, kind] of [["+5", "Heal", "Enter heals.", "heal"], ["=20", "Set", "Enter sets HP.", "set"], ["t5", "Temp HP", "Enter gives Temporary HP.", "temp"], ["-7", "Damage", "", "damage"], ["10 fire", "Damage", "", "damage"]] as const) {
      for (const by of ["Apply", "Enter"] as const) {
        const t = mount([T]);
        const e = t.entry();
        const before = way === "Temp HP" ? "Set" : "Temp HP";
        e.pick(before);
        assert.equal(e.enterSays(), "", "a pick says itself");
        e.type(text);
        assert.deepEqual([e.picked(), e.enterSays()], [way, says], text);
        e.type("7");
        assert.deepEqual([e.picked(), e.enterSays()], [before, ""], text);
        e.type(text);
        if (by === "Apply") e.apply();
        else t.page.key(e.field, "Enter", t.tick(1_000));
        assert.equal((t.sent[0]!.op as { change: { kind: string } }).change.kind, kind);
        assert.deepEqual([e.value(), e.picked()], ["", "Damage"]);
      }
    }
  });

  test("a tap on another way takes the sign out of the field and keeps the number", () => {
    for (const [text, way, kind] of [["-7", "Heal", "heal"], ["+7", "Damage", "damage"], ["=7", "Temp HP", "temp"], ["t7", "Set", "set"], ["7 fire", "Heal", "heal"]] as const) {
      const t = mount([T]);
      const e = t.entry();
      e.type(text);
      e.pick(way);
      assert.deepEqual([e.value(), e.picked()], ["7", way], text);
      e.apply();
      assert.equal((t.sent[0]!.op as { change: { kind: string } }).change.kind, kind);
    }
  });

  test("each way sends its own change once through a double tap, and Enter in the empty field none", () => {
    for (const [way, kind] of [["Damage", "damage"], ["Heal", "heal"], ["Temp HP", "temp"], ["Set", "set"]] as const) {
      const t = mount([T]);
      const e = t.entry();
      e.pick(way);
      e.type("6");
      assert.equal(e.picked(), way, "a bare number changes no pick");
      e.apply();
      e.apply(80);
      t.page.key(e.field, "Enter", t.tick(1_000));
      assert.deepEqual(t.sent.map((x) => (x.op as { change: { kind: string } }).change.kind), [kind]);
      assert.equal(e.picked(), "Damage", "a way left standing would send the next hit as this one");
      assert.equal(t.page.page.activeElement, e.button(), "the focus stays on the button");
    }
  });

  test("another creature's entry starts on Damage, and a way picked for a waiting number stays with it", () => {
    const M: Place = { ids: ["Morgan"], place: "bar" };
    const t = mount([T]);
    t.entry().pick("Heal");
    t.show([M]);
    assert.equal(t.entry().picked(), "Damage");
    t.entry().pick("Heal");
    t.entry().type("5");
    t.show([T]);
    assert.deepEqual([t.entry().picked(), t.entry().value()], ["Heal", "5"]);
  });

  test("with Heal or Set picked over the dead, the entry says at once what it would do", () => {
    const dead = { Thistle: token("Thistle", { name: "Thistle", ownerIds: ["p1"], actor: { inline: actor({ hp: { cur: 0, max: 7, temp: 0 }, life: "dead" }) } }) };
    const t = mount([T], { view: { tokens: dead } });
    t.entry().type("5");
    assert.doesNotMatch(t.entry().shown(), /dead/, "damage does nothing for them");
    t.entry().pick("Heal");
    assert.match(t.entry().shown(), /Brings back 1 dead creature\./);
    t.entry().pick("Set");
    assert.match(t.entry().shown(), /Brings back 1 dead creature with 5 HP\./);
    t.entry().pick("Damage");
    t.entry().type("+5");
    assert.match(t.entry().shown(), /Brings back 1 dead creature\./);
  });

  test("a character's page entry and its token's chip are one creature", () => {
    const view = { characters: { c1: character("c1", { name: "Thistle", ownerIds: ["p1"] }) }, tokens: { Thistle: token("Thistle", { kind: "pc", name: "Thistle", ownerIds: ["p1"], actor: { ref: "c1" } }) } };
    const t = mount([{ ids: ["Thistle"], place: "panel", character: "c1" }], { view });
    t.entry().fill();
    t.press("Thistle");
    t.taken(0);
    t.entry().apply();
    assert.match(t.entry().said(), /^Already applied to Thistle\./);
    assert.equal(t.sent.length, 1);
  });

  test("Use is not offered while the roll waits, goes once it lands and is back after a refusal", () => {
    const t = mount([T, T2]);
    assert.ok(t.entry(1).use());
    t.entry(0).fill();
    t.entry(0).apply();
    assert.equal(t.entry(1).use(), undefined);
    t.refused(0);
    assert.ok(t.entry(1).use());
    t.press("Thistle");
    assert.equal(t.entry(1).use(), undefined, "a chip waits");
    t.taken(1);
    assert.equal(t.entry(1).use(), undefined);
  });

  test("a player's Apply waits and one line of its roll is hidden from them: the roll is still that roll, and shown again it still is", () => {
    const t = mount([T, T2], { you: PAT, rolled: [roll(PAT, {}, { batch: "two" }), roll(PAT, { total: 3 }, { batch: "two", part: 1 })] });
    const shown = (all: boolean) => t.room.set((state) => ({ ...state, log: [...(all ? [first] : []), ...state.log.filter((l) => l.id !== first.id)] }));
    const first = t.room.state.log[0]!;
    // Hidden from a player, the line is as gone, and they are not told that the other is a later part.
    t.room.set((state) => ({ ...state, log: state.log.map((l) => (l.data?.type === "dice" ? { ...l, data: { ...l.data, part: undefined } } : l)) as typeof state.log }));
    t.entry(0).fill();
    t.entry(1).fill();
    t.entry(0).apply();
    shown(false);
    assert.ok(t.busy("Thistle"));
    assert.equal(t.entry(1).use(), undefined, "no Use for the smaller amount left");
    t.entry(1).apply();
    assert.match(t.entry(1).said(), /^Already applying to Thistle\./);
    shown(true);
    assert.ok(t.busy("Thistle"));
    t.taken(0);
    shown(false);
    assert.ok(t.checked("Thistle"));
    assert.equal(t.entry(0).use(), undefined);
    assert.equal(t.sent.length, 1);
  });

  test("the roll lands on Thistle, then its line leaves the live log: the filled entry says it is too old to check, and the next Apply sends it as a typed amount, with its type", () => {
    const t = mount([T]);
    t.entry().fill();
    t.press("Thistle");
    t.taken(0);
    t.room.set((state) => ({ ...state, log: [] }));
    t.entry().apply();
    assert.equal(t.entry().said(), "Already applied to Thistle. That roll is too old to check, so nothing changed. Press Apply again to send it anyway.");
    assert.deepEqual([t.sent.length, t.entry().value()], [1, "7"]);
    t.entry().apply();
    assert.deepEqual(t.sent[1]!.op, { t: "actor.hp", target: { tokenId: "Thistle" }, change: { kind: "damage", amount: 7, parts: [{ amount: 7, type: "slashing" }] } });
    assert.equal(t.entry().value(), "", "a typed amount is done at once");
    assert.ok(t.checked("Thistle"), "this page still knows what its chip did");
  });

  test("a linked entry behind a blackout while the roll is applied: the number comes back linked, without old words, and Apply says so", () => {
    const t = mount([T], { you: PAT });
    t.entry().fill();
    const blackout = (on: boolean) => t.store.setState((s) => ({ view: { ...s.view, meta: { ...s.view.meta, view: { ...s.view.meta.view, blackout: on } } } }));
    blackout(true);
    t.gate();
    t.elsewhere("Thistle");
    blackout(false);
    t.open();
    assert.deepEqual([t.entry().value(), t.entry().said()], ["7", ""]);
    t.entry().apply();
    assert.match(t.entry().said(), /^Already applied to Thistle\./);
    assert.equal(t.sent.length, 0);
  });

  test("the words stand in the entry, and a press that only asked leaves focus on Apply", () => {
    const t = mount([T]);
    t.entry().fill();
    t.press("Thistle");
    t.taken(0);
    t.entry().apply();
    assert.ok(t.entry().shown().includes("Already applied to Thistle. Press Apply again to send it anyway."));
    assert.equal(t.page.page.activeElement, t.entry().button());
    assert.notEqual(t.entry().button().props["aria-disabled"], true);
  });
});
