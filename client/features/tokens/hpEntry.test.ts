import "../../components/testing/register.ts";
import assert from "node:assert/strict";
import { afterEach, describe, mock, test } from "node:test";
import { createStore } from "zustand/vanilla";
import type { DiceRoll, LogEntry, RoomState } from "#shared/model.ts";
import type { ClientOp } from "#shared/protocol.ts";
import type { Live, LiveNode } from "../../components/testing/live.ts";
import type { OnAnswer } from "../../state/types.ts";

/*
 * The HP entry is a number first and then the button that says what it does:
 * Damage beside the field, Heal, Set HP and Temp HP under it. Exactly one of
 * them is solid, and Enter does what that one says.
 */

const { createElement } = await import("react");
const { renderToStaticMarkup } = await import("react-dom/server");
const { RoomProvider } = await import("../../state/view.ts");
const { RoomScope, RoomScopeProvider } = await import("../../state/scope.ts");
const { DeathSaves, HpEntry, HpSection, oneTarget } = await import("./HpSection.tsx");
const { actor, character, customMonster, diceLine, DM, entry, room, token } = await import("#shared/testutil.ts");
const { projectState } = await import("#shared/project.ts");
const { PRESS_AGAIN_MS } = await import("../../lib/pressAgain.ts");
const { hpDraftKey, hpDraftSlot } = await import("./hpDraft.ts");
const { hpTargets } = await import("./groupHp.ts");
const { ApplyTo } = await import("../dice/ApplyTo.tsx");
const { applySlot } = await import("../dice/apply.ts");
const { tagKey } = await import("../dice/targets.ts");
const { live } = await import("../../components/testing/live.ts");

function render(access: "all" | "relative", vitals = { name: "Thorn", dead: false, max: 20 as number | undefined }, settings: { healRevives?: boolean } = {}, role: "dm" | "player" = "dm"): string {
  const target = oneTarget({ tokenId: "t1" }, access, false, vitals, token("t1"));
  // HpEntry reads the room's actions only when a change is applied. The store gives the room's healing setting and the role, for the lines on the dead. The page's scope holds what a blackout keeps (hpDraft.ts).
  const store = createStore(() => ({ view: { meta: { settings } }, you: { role } }));
  const entry = createElement(HpEntry, { targets: [target], access, place: "bar" });
  return renderToStaticMarkup(
    createElement(RoomProvider, { store: store as never, actions: {} as never, ui: {} as never, children: createElement(RoomScopeProvider, { scope: new RoomScope(), children: entry }) }),
  );
}

/** The entry's own buttons in the order they stand, each with its state: solid, a plain box, or off. */
function verbs(markup: string): string[] {
  return [...markup.matchAll(/<button([^>]*)>(.*?)<\/button>/g)]
    .filter(([, tag]) => /data-kind="(?:main|act)"/.test(tag!))
    .map(([, tag, inside]) => [inside!.replace(/<span[^>]*hidden=""[^>]*>[^<]*<\/span>/g, "").replace(/<[^>]*>/g, ""), ...(tag!.includes('data-kind="main"') ? ["solid"] : []), ...(tag!.includes('data-off=""') ? ["off"] : [])].join(", "));
}

describe("the HP entry's field and its buttons", () => {
  test("FL-3: a rolled chip restored after blackout keeps its damage breakdown and resistance preview", () => {
    const state = room({
      monsters: { frost: customMonster("frost", { resistances: "Cold" }) },
      tokens: { a: token("a", { actor: { inline: actor({ monsterId: "frost" }) } }) },
    });
    const target = oneTarget({ tokenId: "a" }, "all", false, { name: "Frost", dead: false, max: 20 }, token("a"));
    const scope = new RoomScope();
    const chip = { amount: 11, parts: [{ amount: 11, type: "cold" as const }], lineId: "1:0", lineIds: ["1:0"], text: "Use 11 (Cold damage)", critical: false };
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

  test("the field stands first with Damage after it, then Heal, Temp HP and Set HP, all off until a number is typed", () => {
    const markup = render("all");
    assert.deepEqual(verbs(markup), ["Damage, solid, off", "Heal, off", "Temp HP, off", "Set HP, off"]);
    assert.ok(markup.indexOf('aria-label="HP change"') < markup.indexOf(">Damage<"), "the number comes before what it does");
    assert.doesNotMatch(markup, /role="radio/, "nothing has to be picked before the number");
    assert.doesNotMatch(markup, / disabled=""/, "off with a reason, so a press leaves the focus on the button");
    assert.equal([...markup.matchAll(/hidden="">Type a number first\.</g)].length, 4);
  });

  test("a player who may only damage or heal has those two", () => {
    assert.deepEqual(verbs(render("relative")), ["Damage, solid, off", "Heal, off"]);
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
  const roll = (by: string, id = "9:0", over: Partial<DiceRoll> = {}, batch = "b1"): LogEntry => diceLine(id, "tag", [{ formula: "1d8+4", faces: [3], total: 7, label: DAMAGE, type: "slashing", ...over }], { by, batch });
  type Place = { ids: string[]; place: "bar" | "panel"; character?: string };
  type You = { memberId: string; role: "dm" | "player" };

  function mount(entries: Place[], opts: { you?: You; log?: LogEntry[]; view?: Partial<RoomState>; paused?: boolean } = {}) {
    const you = opts.you ?? { memberId: "dm1", role: "dm" };
    const base = room({
      tokens: Object.fromEntries(["Thistle", "Morgan", "Bree"].map((name, i) => [name, token(name, { name, x: i, y: 0, ownerIds: ["p1"], disposition: "neutral" })])),
      ...opts.view,
    });
    const view = { ...base, meta: { ...base.meta, settings: { ...base.meta.settings, playersApplyDamage: true } }, log: opts.log ?? [roll(you.memberId)] };
    const sent: { op: ClientOp; opts?: { group?: string }; answer: OnAnswer }[] = [];
    let gestures = 0;
    const store = createStore(() => ({ view, you, sceneId: "s1", roomId: "r1", connection: "open", pending: [], local: { selectedIds: entries[0]!.ids, multi: false, panel: null, panelList: false, sheetHidden: false } }));
    const scope = new RoomScope();
    const actions = { dispatch: (op: ClientOp, o: { onAnswer?: OnAnswer; group?: string }) => (sent.push({ op, opts: o, answer: o?.onAnswer ?? (() => {}) }), sent.length), newId: () => `g${++gestures}` };
    const tree = (at: Place[], gate = false) =>
      createElement(RoomProvider, {
        store: store as never,
        actions: actions as never,
        ui: { tap: () => {}, closeSheets: () => {}, setMultiSelect: () => {}, holdReload: () => {} } as never,
        assets: { url: () => "" } as never,
        children: createElement(RoomScopeProvider, {
          scope,
          children: gate
            ? null
            : [
                createElement(ApplyTo, { key: "chips", lines: view.log }),
                ...at.map((e, i) => {
                  const targets = e.character
                    ? [oneTarget({ characterId: e.character }, "all", false, { name: view.characters[e.character]!.name, dead: false, max: 20 })]
                    : hpTargets(e.ids.map((id) => store.getState().view.tokens[id]!), { role: you.role, memberId: you.memberId, characters: view.characters, playersApplyDamage: true, labels: new Map() });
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
    const entry = (i = 0) => {
      const form = page.page.body.children.filter((n) => n.type === "form")[i]!;
      const field = form.all().find((n) => n.props["aria-label"] === "HP change")!;
      // Without the unseen reason of one that is off.
      const label = (n: LiveNode) => n.all().find((c) => c.props["data-words"] !== undefined)?.words ?? n.words;
      const button = (words: string | RegExp) => form.all().find((n) => n.type === "button" && (typeof words === "string" ? label(n) === words : words.test(label(n))));
      const wait = (after: number) => (clock += after);
      return {
        form, field,
        value: () => field.props.value,
        use: () => button(/^Use /),
        fill: () => page.click(button(/^Use /)!, wait(1_000)),
        /** Damage, or another of the entry's buttons. */
        apply: (after = 1_000, verb = "Damage") => page.click(button(verb)!, wait(after)),
        button: (verb = "Damage") => button(verb)!,
        /** The one solid button, whose words Enter follows. */
        solid: () => form.all().filter((n) => n.type === "button" && n.props["data-kind"] === "main").map(label),
        enterSays: () => form.children.find((n) => n.props["data-enter-says"] !== undefined)!.words,
        type: (value: string) => page.type(field, value),
        said: () => form.children.find((n) => n.props.role === "status")!.words,
        shown: () => form.words,
      };
    };
    const chip = (name: string) => page.page.body.all().find((n) => n.type === "button" && n.props["data-disabled-look"] !== undefined && n.words === name) ?? page.page.body.all().find((n) => n.type === "button" && n.words === name);
    const setView = (next: Partial<RoomState>) => page.settled(() => store.setState((s) => ({ view: { ...s.view, ...next } })));
    return {
      page, sent, scope, entry, setView, store,
      show: (at: Place[]) => {
        store.setState((s) => ({ local: { ...s.local, selectedIds: at[0]!.ids } }));
        page.show(tree(at));
      },
      gate: () => page.show(tree(entries, true)),
      open: () => page.show(tree(entries)),
      press: (name: string) => page.click(chip(name)!, (clock += 1_000)),
      checked: (name: string) => chip(name)!.props["aria-disabled"] === true,
      busy: (name: string) => chip(name)!.props["aria-busy"] === true,
      answer: (i: number, ...a: Parameters<OnAnswer>) => page.settled(() => sent[i]!.answer(...a)),
      targets: () => sent.map((s) => (s.op as { target: { tokenId?: string; characterId?: string } }).target.tokenId ?? "character"),
      tick: (ms: number) => (clock += ms),
    };
  }
  const T: Place = { ids: ["Thistle"], place: "bar" };
  const T2: Place = { ids: ["Thistle"], place: "panel" };
  const PAT: You = { memberId: "p1", role: "player" };

  test("two entries filled from one roll, for the DM and a player: the second says the first is on its way, then that it landed, and Damage again sends once more", () => {
    for (const you of [undefined, PAT]) {
      const t = mount([T, T2], { you });
      t.entry(0).fill();
      t.entry(1).fill();
      t.entry(0).apply();
      assert.ok(t.busy("Thistle"));
      t.entry(1).apply();
      assert.equal(t.entry(1).said(), "Already applying to Thistle. Press Damage again to send it anyway.");
      assert.deepEqual([t.sent.length, t.entry(1).value()], [1, "7"], "nothing went, and the number stays");
      t.answer(0, "taken");
      assert.ok(t.checked("Thistle"));
      t.entry(1).apply();
      assert.equal(t.sent.length, 2, "the go-ahead");
      assert.deepEqual(t.sent[1]!.op, t.sent[0]!.op, "the same number, type and roll");
      assert.deepEqual([t.entry(1).value(), t.entry(1).said()], ["", ""]);
      t.answer(1, "taken");
      assert.ok(t.checked("Thistle"));
    }
  });

  test("after the answer the words say it landed, and the Damage again double-tapped sends one", () => {
    const t = mount([T, T2]);
    t.entry(0).fill();
    t.entry(1).fill();
    t.entry(0).apply();
    t.answer(0, "taken");
    t.entry(1).apply();
    assert.equal(t.entry(1).said(), "Already applied to Thistle. Press Damage again to send it anyway.");
    t.entry(1).apply(PRESS_AGAIN_MS - 1);
    assert.equal(t.sent.length, 1, "the press that asked, tapped twice");
    t.entry(1).apply(1);
    t.entry(1).apply(50);
    assert.equal(t.sent.length, 2, "the go-ahead tapped twice finds an empty field");
  });

  test("an entry filled, then the DM's chip applies the roll: the entry says so before and after the chip's answer", () => {
    for (const taken of [false, true]) {
      const t = mount([T]);
      t.entry().fill();
      t.press("Thistle");
      if (taken) t.answer(0, "taken");
      t.entry().apply();
      assert.equal(t.entry().said(), `Already ${taken ? "applied" : "applying"} to Thistle. Press Damage again to send it anyway.`);
      assert.equal(t.sent.length, 1);
    }
  });

  test("a player's panel entry filled, then their chip fills the bar and its Damage sends: the panel's Damage says so", () => {
    for (const taken of [false, true]) {
      const t = mount([T, T2], { you: PAT });
      t.entry(1).fill();
      t.press("Thistle");
      assert.equal(t.entry(0).value(), "7", "the chip filled the bar");
      t.entry(0).apply();
      if (taken) t.answer(0, "taken");
      t.entry(1).apply();
      assert.match(t.entry(1).said(), taken ? /^Already applied to Thistle\./ : /^Already applying to Thistle\./);
      assert.equal(t.sent.length, 1);
    }
  });

  test("Enter held in the field and on Damage says the words once and sends nothing, and a new press sends", () => {
    for (const where of ["field", "button"] as const) {
      const t = mount([T, T2]);
      t.entry(1).fill();
      t.press("Thistle");
      t.answer(0, "taken");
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

  test("a group entry was told about two, then a third is picked: the words go, and Damage sends to the third alone", () => {
    for (const place of ["bar", "panel"] as const) {
      const two: Place = { ids: ["Thistle", "Morgan"], place };
      const t = mount([two]);
      t.entry().fill();
      t.press("Thistle");
      t.answer(0, "taken");
      t.press("Morgan");
      t.answer(1, "taken");
      t.entry().apply();
      assert.equal(t.entry().said(), "Already applied to Thistle and Morgan. Press Damage again to send it anyway.");
      t.show([{ ids: ["Thistle", "Morgan", "Bree"], place }]);
      assert.deepEqual([t.entry().said(), t.entry().value()], ["", "7"]);
      t.entry().apply();
      assert.deepEqual(t.targets().slice(2), ["Bree"]);
      assert.equal(t.entry().said(), "Already applied to Thistle and Morgan. Sent to the others only.");
      assert.equal(t.entry().value(), "");
      t.answer(2, "taken");
      assert.ok(t.checked("Bree"));
    }
  });

  test("the picks change and change back: the go-ahead is gone, so Damage asks again", () => {
    const two: Place = { ids: ["Thistle", "Morgan"], place: "bar" };
    const t = mount([two]);
    t.entry().fill();
    for (const [i, name] of ["Thistle", "Morgan"].entries()) (t.press(name), t.answer(i, "taken"));
    t.entry().apply();
    t.show([T]);
    assert.equal(t.entry().said(), "");
    t.show([two]);
    assert.equal(t.entry().said(), "", "the old words do not come back");
    t.entry().apply();
    assert.match(t.entry().said(), /^Already applied to Thistle and Morgan\. Press Damage again/);
    t.show([T]);
    t.entry().apply();
    assert.match(t.entry().said(), /^Already applied to Thistle\. Press Damage again/);
    assert.equal(t.sent.length, 2);
  });

  test("three selected, one landed: two ops in one undo step, the entry clears and says whom it left out", () => {
    const all: Place = { ids: ["Thistle", "Morgan", "Bree"], place: "bar" };
    const t = mount([all]);
    t.entry().fill();
    t.press("Thistle");
    t.answer(0, "taken");
    t.entry().apply();
    assert.deepEqual(t.targets().slice(1), ["Morgan", "Bree"]);
    assert.ok(t.sent[1]!.opts?.group !== undefined && t.sent[1]!.opts.group === t.sent[2]!.opts?.group, "one undo takes both back");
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
      t.answer(0, "refused", { code: "invalid", message: "no", text: "No." });
      assert.ok(!t.checked("Thistle") && !t.busy("Thistle"));
      t.entry(1).apply();
      assert.equal(t.sent.length, 2);
      t.answer(1, "taken");
      assert.ok(t.checked("Thistle"));
    }
  });

  test("the room settles without the answer: a linked entry says it may have happened", () => {
    const t = mount([T, T2]);
    t.entry(0).fill();
    t.entry(1).fill();
    t.entry(0).apply();
    t.answer(0, "unknown");
    t.entry(1).apply();
    assert.equal(t.entry(1).said(), "This may have happened to Thistle. Check Chat. Press Damage again to send it anyway.");
    assert.equal(t.sent.length, 1);
    t.entry(1).apply();
    assert.equal(t.sent.length, 2);
  });

  test("an amount typed, or filled and then edited or sent as something else, sends at once for a creature the roll landed on", () => {
    for (const how of ["typed", "edited", "healed"] as const) {
      const t = mount([T]);
      if (how !== "typed") t.entry().fill();
      t.press("Thistle");
      t.answer(0, "taken");
      if (how !== "healed") t.entry().type(how === "typed" ? "7" : "8");
      t.entry().apply(1_000, how === "healed" ? "Heal" : "Damage");
      assert.deepEqual([t.sent.length, "roll" in t.sent[1]!.op, t.entry().said()], [2, false, ""], how);
    }
  });

  test("a healing roll in two entries lands once", () => {
    const t = mount([T, T2], { log: [diceLine("9:0", "tag", [{ formula: "1d8+3", faces: [6], total: 9, label: "Cure Wounds healing" }], { by: "dm1", batch: "b1" })] });
    for (const i of [0, 1]) t.entry(i).fill();
    t.entry(0).apply(1_000, "Heal");
    t.answer(0, "taken");
    t.entry(1).apply(1_000, "Heal");
    assert.equal(t.sent.length, 1);
    assert.equal(t.entry(1).said(), "Already applied to Thistle. Press Heal again to send it anyway.");
  });

  test("Damage is solid until a rolled heal fills the field, and Heal then, until the next number: Enter does what the solid one says", () => {
    const heals = diceLine("9:1", "tag2", [{ formula: "1d8+3", faces: [6], total: 9, label: "Cure Wounds healing" }], { by: "dm1", batch: "b2" });
    const t = mount([T], { log: [roll("dm1"), heals] });
    const e = t.entry();
    assert.deepEqual([e.solid(), e.enterSays()], [["Damage"], ""]);
    t.page.click(e.form.all().find((n) => n.type === "button" && /^Use 9/.test(n.words))!, t.tick(1_000));
    assert.deepEqual([e.value(), e.solid(), e.enterSays()], ["9", ["Heal"], "Enter heals."]);
    t.page.key(e.field, "Enter", t.tick(1_000));
    assert.deepEqual((t.sent[0]!.op as { change: object }).change, { kind: "heal", amount: 9 });
    assert.deepEqual([e.value(), e.solid(), e.enterSays()], ["", ["Damage"], ""]);
    t.page.click(e.form.all().find((n) => n.type === "button" && /^Use 7/.test(n.words))!, t.tick(1_000));
    assert.deepEqual([e.value(), e.solid()], ["7", ["Damage"]], "both rolls are offered at once");
    e.type("4");
    assert.deepEqual(e.solid(), ["Damage"]);
  });

  test("whatever fills the field, Damage never sends a Critical Hit that is not in view, ticked", () => {
    const line = (id: string, over: Partial<DiceRoll>, by = "dm1") => diceLine(id, `tag${id}`, [{ formula: "1d8", faces: [6], total: 6, label: DAMAGE, type: "slashing", ...over }], { by, batch: `b${id}` });
    const dying = (name: string) => token(name, { name, ownerIds: ["p1"], actor: { inline: actor({ hp: { cur: 0, max: 7, temp: 0 }, life: "dying" }) } });
    const view = { tokens: { Thistle: dying("Thistle"), Morgan: token("Morgan", { name: "Morgan", ownerIds: ["p1"] }) } };
    const log = [line("9:0", { total: 7 }), line("9:1", { total: 9, label: "Cure Wounds healing", type: undefined }), line("9:2", { total: 14, label: "Longsword critical damage, Slashing" }, "p2")];
    let ticked = 0;
    for (const ids of [["Thistle"], ["Thistle", "Morgan"]]) {
      for (const tick of [true, false]) {
        for (const fill of [["7"], ["Use 7"], ["Use 9"], ["Use 14"], ["Use 14", "Use 9"], ["Use 14", "8", "Use 9"], ["+5", "5"], ["Use 9", "Use 7"]]) {
          const t = mount([{ ids, place: "bar" }], { view, log });
          const e = t.entry();
          const box = () => e.form.all().find((n) => n.type === "input" && n.props.type === "checkbox");
          if (tick) t.page.fire(Object.assign(box()!, { checked: true }), "onChange");
          for (const step of fill) {
            if (step.startsWith("Use ")) t.page.click(e.form.all().find((n) => n.type === "button" && n.words.startsWith(step))!, t.tick(1_000));
            else e.type(step);
          }
          const seen = box()?.props.checked === true;
          e.apply(1_000);
          const crits = t.sent.map((x) => (x.op as { change: { crit?: boolean } }).change.crit === true);
          const how = `${ids.join(" and ")}, ${tick ? "ticked, " : ""}${fill.join(", then ")}`;
          assert.equal(crits.length, ids.length, how);
          assert.deepEqual(crits, ids.map((id) => id === "Thistle" && seen), how);
          if (seen) ticked++;
        }
      }
    }
    assert.ok(ticked >= 16, `Crit was on in ${ticked} of the cases`);
  });

  test("math says what it does: its own button is solid and Enter's, and the others are off with the reason", () => {
    for (const [text, verb, says, kind] of [["+5", "Heal", "Enter heals.", "heal"], ["=20", "Set HP", "Enter sets HP.", "set"], ["t5", "Temp HP", "Enter gives Temporary HP.", "temp"], ["-7", "Damage", "", "damage"]] as const) {
      const t = mount([T]);
      const e = t.entry();
      e.type(text);
      assert.deepEqual([e.solid(), e.enterSays()], [[verb], says], text);
      for (const other of ["Damage", "Heal", "Set HP", "Temp HP"].filter((v) => v !== verb)) {
        assert.equal(e.button(other).props["aria-disabled"], true, `${text}: ${other} would not do what it says`);
        e.apply(1_000, other);
      }
      assert.equal(t.sent.length, 0);
      t.page.key(e.field, "Enter", t.tick(1_000));
      assert.equal((t.sent[0]!.op as { change: { kind: string } }).change.kind, kind);
    }
  });

  test("a double tap on each button sends one change, and Enter in the empty field none", () => {
    for (const [verb, kind] of [["Damage", "damage"], ["Heal", "heal"], ["Set HP", "set"], ["Temp HP", "temp"]] as const) {
      const t = mount([T]);
      const e = t.entry();
      e.type("6");
      e.apply(1_000, verb);
      e.apply(80, verb);
      t.page.key(e.field, "Enter", t.tick(1_000));
      assert.deepEqual(t.sent.map((x) => (x.op as { change: { kind: string } }).change.kind), [kind]);
      assert.equal(t.page.page.activeElement, e.button(verb), "the focus stays on the button");
    }
  });

  test("a number over the dead says what healing and Set HP would do, since each is one press away", () => {
    const dead = { Thistle: token("Thistle", { name: "Thistle", ownerIds: ["p1"], actor: { inline: actor({ hp: { cur: 0, max: 7, temp: 0 }, life: "dead" }) } }) };
    const t = mount([T], { view: { tokens: dead } });
    t.entry().type("5");
    assert.match(t.entry().shown(), /Heal or Set HP brings back 1 dead creature\./);
    t.entry().type("-5");
    assert.doesNotMatch(t.entry().shown(), /dead/);
    t.entry().type("+5");
    assert.match(t.entry().shown(), /Brings back 1 dead creature\./);
  });

  test("a character's page entry and its token's chip are one creature", () => {
    const view = { characters: { c1: character("c1", { name: "Thistle", ownerIds: ["p1"] }) }, tokens: { Thistle: token("Thistle", { kind: "pc", name: "Thistle", ownerIds: ["p1"], actor: { ref: "c1" } }) } };
    const t = mount([{ ids: ["Thistle"], place: "panel", character: "c1" }], { view });
    t.entry().fill();
    t.press("Thistle");
    t.answer(0, "taken");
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
    t.answer(0, "refused", { code: "invalid", message: "no", text: "No." });
    assert.ok(t.entry(1).use());
    t.press("Thistle");
    assert.equal(t.entry(1).use(), undefined, "a chip waits");
    t.answer(1, "taken");
    assert.equal(t.entry(1).use(), undefined);
  });

  test("a player's Damage waits and one line of its roll is hidden from them: the roll is still that roll, and shown again it still is", () => {
    const lines = [roll("p1", "9:0"), roll("p1", "9:1", { total: 3 })];
    const t = mount([T, T2], { you: PAT, log: lines });
    t.entry(0).fill();
    t.entry(1).fill();
    t.entry(0).apply();
    t.setView({ log: lines.slice(1) });
    assert.ok(t.busy("Thistle"));
    assert.equal(t.entry(1).use(), undefined, "no Use for the smaller amount left");
    t.entry(1).apply();
    assert.match(t.entry(1).said(), /^Already applying to Thistle\./);
    t.setView({ log: lines });
    assert.ok(t.busy("Thistle"));
    t.answer(0, "taken");
    t.setView({ log: lines.slice(1) });
    assert.ok(t.checked("Thistle"));
    assert.equal(t.entry(0).use(), undefined);
    assert.equal(t.sent.length, 1);
  });

  test("the roll lands on Thistle, then its line leaves the live log: the filled entry still says so, and the chip still sends nothing", () => {
    const t = mount([T, T2]);
    t.entry(0).fill();
    t.entry(1).fill();
    t.press("Thistle");
    t.answer(0, "taken");
    t.setView({ log: [] });
    for (const i of [0, 1]) {
      t.entry(i).apply();
      assert.match(t.entry(i).said(), /^Already applied to Thistle\. Press Damage again/);
    }
    t.press("Thistle");
    assert.ok(t.checked("Thistle"));
    assert.equal(t.sent.length, 1);
    t.entry(1).apply();
    t.answer(1, "taken");
    assert.deepEqual(Object.keys(t.scope.get(applySlot).getState().rolls), [tagKey("dm1", "tag")], "the go-ahead still counts as the same roll");
  });

  test("a linked entry behind a blackout while the roll is applied: the number comes back linked, without old words, and Damage says so", () => {
    const t = mount([T], { you: PAT });
    t.entry().fill();
    const blackout = (on: boolean) => t.store.setState((s) => ({ view: { ...s.view, meta: { ...s.view.meta, view: { ...s.view.meta.view, blackout: on } } } }));
    blackout(true);
    t.gate();
    const applies = t.scope.get(applySlot);
    applies.setState({ rolls: { [tagKey("p1", "tag")]: { applied: [{ holder: "token:Thistle", name: "Thistle", tokenId: "Thistle" }], busy: null, said: null } } });
    blackout(false);
    t.open();
    assert.deepEqual([t.entry().value(), t.entry().said()], ["7", ""]);
    t.entry().apply();
    assert.match(t.entry().said(), /^Already applied to Thistle\./);
    assert.equal(t.sent.length, 0);
  });

  test("the words stand in the entry, and a press that only asked leaves focus on Damage", () => {
    const t = mount([T]);
    t.entry().fill();
    t.press("Thistle");
    t.answer(0, "taken");
    t.entry().apply();
    assert.ok(t.entry().shown().includes("Already applied to Thistle. Press Damage again to send it anyway."));
    assert.equal(t.page.page.activeElement, t.entry().button());
    assert.notEqual(t.entry().button().props["aria-disabled"], true);
  });
});
