import "../../components/testing/register.ts";
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { createStore } from "zustand/vanilla";
import type { NamedRoll } from "#shared/dice/bonus.ts";
import type { LogEntry, RoomState } from "#shared/model.ts";
import { actor, character, customMonster, DM, effect, entry, room, token } from "#shared/testutil.ts";
import { turnParticipants } from "./logic.ts";

// alerts.ts reads the parts gate, a .tsx module, so it loads after the register hooks.
const { blockLoad, cardAttacks, cardLoad, combatAlerts } = await import("./alerts.ts");

/*
 * A creature's attacks on its turn card (QOL audit Q1, D-261106-100): the
 * Dice panel's rows for its attacks in Actions and Bonus Actions, a card
 * for every creature that has them, each row's newest result since its
 * turn began under it, and Apply to under a damage result.
 */

const { createElement } = await import("react");
const { renderToStaticMarkup } = await import("react-dom/server");
const { RoomProvider } = await import("../../state/view.ts");
const { RoomScope, RoomScopeProvider } = await import("../../state/scope.ts");
const { optionSlot } = await import("../dice/optionState.ts");
const { receiptsSlot } = await import("../dice/useReceipt.ts");
const { AttackRows } = await import("../dice/RollOptions.tsx");
const { attackSlot } = await import("../dice/against.ts");
const { blockActions } = await import("#shared/dice/named.ts");
const { monsterView, statBlockOf } = await import("#shared/statBlock.ts");

const named = (name: string, section: NamedRoll["section"], attack?: number): NamedRoll => ({ key: `${section}:${name}`, name, section, damage: [], ...(attack !== undefined ? { attack } : {}) });

describe("cardAttacks", () => {
  test("named rolls with an attack bonus in Actions and Bonus Actions, in their order, nothing else", () => {
    const rolls = [named("Bite", "actions", 4), named("Fire Breath", "actions"), named("Offhand", "bonusActions", 4), named("Tail", "legendaryActions", 6), named("Parry", "reactions", 2), named("Fire Bolt", "spells", 5), named("Pounce", "traits", 3)];
    assert.deepEqual(cardAttacks(rolls).map((r) => r.name), ["Bite", "Offhand"]);
  });
});

/** The lurker's turn, round 1, started at seq 10, with Thorn beside it. */
function table(): RoomState {
  return room({
    monsters: { lurker: customMonster("lurker") },
    characters: { "c-thorn": character("c-thorn", { name: "Thorn", ownerIds: ["p1"], actor: actor() }) },
    tokens: {
      m1: token("m1", { name: "Cave Lurker", x: 5, y: 5, actor: { inline: actor({ monsterId: "lurker" }) } }),
      thorn: token("thorn", { kind: "pc", name: "Thorn", x: 6, y: 5, disposition: "ally", actor: { ref: "c-thorn" } }),
    },
    encounter: { id: "enc", round: 1, activeEntryId: "e1", entries: [entry("e1", { tokenId: "m1", value: 15 }), entry("e2", { tokenId: "thorn", value: 12 })], started: true } as never,
  });
}

describe("the turn card's gating", () => {
  const dmYou = { role: "dm" as const, memberId: "dm1" };
  test("class resources hidden on this device admit no card of their own (docs/design/design-v1-features.md 3, D-261127-394)", () => {
    const view = table();
    view.characters["c-thorn"] = { ...view.characters["c-thorn"]!, resources: [{ id: "rage", name: "Rage", max: 3, used: 0, reset: "shortOne" }] };
    view.encounter = { ...view.encounter!, activeEntryId: "e2" };
    const participants = turnParticipants(view, new Map());
    // Thorn's player answers for him, so the card is theirs.
    const base = { labels: new Map(), view, you: { role: "player" as const, memberId: "p1" }, participants, uses: participants.map(() => []), loading: false, failed: false, dismissed: new Map<string, string>() };
    assert.equal(combatAlerts(base).turn?.count, 1, "Thorn's Rage admits his card");
    assert.equal(combatAlerts({ ...base, hidden: new Set(["classResources"] as const) }).turn, null, "hidden, Rage counts for nothing");
  });

  test("a creature with attacks and no uses gets its card, counting them, and one with neither gets none", () => {
    const view = table();
    const participants = turnParticipants(view, new Map());
    const base = { labels: new Map(), view, you: dmYou, participants, uses: participants.map(() => []), loading: false, failed: false, dismissed: new Map<string, string>() };
    assert.equal(combatAlerts(base).turn, null, "no attacks known: as before, no card");
    const withAttacks = combatAlerts({ ...base, attacks: participants.map(() => 1) });
    assert.deepEqual([withAttacks.turn?.attacks, withAttacks.turn?.count, withAttacks.turn?.blocks.length], [1, 0, 1]);
    assert.equal(combatAlerts({ ...base, attacks: participants.map(() => 0) }).turn, null);
  });

  test("while its attacks load the card keeps its place, and once loaded with none it goes", () => {
    const view = table();
    const participants = turnParticipants(view, new Map());
    const base = { labels: new Map(), view, you: dmYou, participants, uses: participants.map(() => []), dismissed: new Map<string, string>(), failed: false };
    assert.ok(combatAlerts({ ...base, attacks: [null], loading: true }).turn, "loading: it stays");
    assert.equal(combatAlerts({ ...base, attacks: [null], loading: false }).turn, null);
  });

  test("a rolls table that failed keeps the card with its failure while its attacks cannot be known, uses loaded or not", () => {
    const view = table();
    const participants = turnParticipants(view, new Map());
    const base = { labels: new Map(), view, you: dmYou, participants, dismissed: new Map<string, string>(), attacks: [null], ...cardLoad({ loading: false, failed: false }, { loading: false, failed: true }) };
    const card = combatAlerts({ ...base, uses: [[]] }).turn;
    assert.ok(card, "uses loaded with none: it stays");
    assert.deepEqual([card.failed, card.loading, card.blocks.length], [true, false, 1], "failed, for AttackRows' reload");
    assert.equal(combatAlerts({ ...base, uses: [null] }).turn?.failed, true, "uses unknown too");
  });

  test("the card's wait and failure are the uses' and the rolls table's together", () => {
    const quiet = { loading: false, failed: false };
    const joint = (uses: typeof quiet, rolls: typeof quiet) => { const { loading, failed } = cardLoad(uses, rolls); return { loading, failed }; };
    assert.deepEqual(joint(quiet, { loading: false, failed: true }), { loading: false, failed: true });
    assert.deepEqual(joint({ loading: false, failed: true }, quiet), { loading: false, failed: true });
    assert.deepEqual(joint(quiet, { loading: true, failed: false }), { loading: true, failed: false });
    assert.deepEqual(joint({ loading: true, failed: false }, quiet), { loading: true, failed: false });
    assert.deepEqual(joint(quiet, quiet), quiet);
  });

  test("each line says its own part's wait or failure: the uses never read as failed for the rolls table's sake", () => {
    const view = table();
    const participants = turnParticipants(view, new Map());
    const base = { labels: new Map(), view, you: dmYou, participants, dismissed: new Map<string, string>(), attacks: [null], uses: [null] };
    const lines = (uses: { loading: boolean; failed: boolean }, rolls: { loading: boolean; failed: boolean }, known = false) => {
      const card = combatAlerts({ ...base, ...cardLoad(uses, rolls) }).turn;
      assert.ok(card, "the card stays while its parts are unknown");
      return blockLoad(card, known);
    };
    const load = { loading: true, failed: false };
    const fail = { loading: false, failed: true };
    const done = { loading: false, failed: false };
    // The table failed while the uses still load: the uses say they load, and the attacks say they failed.
    assert.deepEqual(lines(load, fail), { uses: load, attacksQuiet: false });
    // Both failed: the uses' failure and its one reload speak for both.
    assert.deepEqual(lines(fail, fail), { uses: fail, attacksQuiet: true });
    assert.deepEqual(lines(fail, done), { uses: fail, attacksQuiet: true });
    // Both load: one waiting line, the uses'.
    assert.deepEqual(lines(load, load), { uses: load, attacksQuiet: true });
    // The uses are known: the attacks say their own wait or failure.
    assert.deepEqual(lines(done, fail, true), { uses: done, attacksQuiet: false });
    assert.deepEqual(lines(done, load, true), { uses: done, attacksQuiet: false });
  });

  test("dismissed, it stays away for the turn as before", () => {
    const view = table();
    const participants = turnParticipants(view, new Map());
    const first = combatAlerts({ labels: new Map(), view, you: dmYou, participants, uses: [[]], attacks: [1], loading: false, failed: false, dismissed: new Map() }).turn!;
    assert.equal(combatAlerts({ labels: new Map(), view, you: dmYou, participants, uses: [[]], attacks: [1], loading: false, failed: false, dismissed: new Map([[first.id, "turn"]]) }).turn, null);
  });
});

describe("the turn card's results count from the turn's start", () => {
  const dmYou = { role: "dm" as const, memberId: "dm1" };
  const turnLine = (id: string, data: object): LogEntry => ({ id, at: "2026-11-06T20:00:00.000Z", kind: "event", data: { type: "turn", ...data } as never });
  const since = (view: RoomState) => {
    const participants = turnParticipants(view, new Map());
    return combatAlerts({ labels: new Map(), view, you: dmYou, participants, uses: participants.map(() => []), attacks: participants.map(() => 1), loading: false, failed: false, dismissed: new Map() }).turn?.since;
  };

  test("a healthy lurker has no turn record, so its turn's start names the turn", () => {
    const view = table();
    assert.equal(turnParticipants(view, new Map())[0]?.record, null, "the case under test: a landing creature without a record");
    view.encounter!.turnStart = { entryId: "e1", tokenId: "m1", sceneId: "s1", x: 5, y: 5, elevation: 0, seq: 10 };
    assert.equal(since(view), 10);
  });

  test("without a start, the turn's newest log line for its row and round, after Previous took the turn back", () => {
    const view = table();
    // Round 1's turn, round 2's, then Previous twice back to round 1's.
    view.log = [turnLine("10:0", { entryId: "e1", round: 1 }), turnLine("11:0", { entryId: "e2", round: 1 }), turnLine("12:0", { entryId: "e1", round: 2 }), turnLine("13:0", { entryId: "e1", round: 2, back: true, to: "e2" }), turnLine("14:0", { entryId: "e2", round: 1, back: true, to: "e1" })];
    assert.equal(since(view), 10);
  });

  test("a turn record's seq wins, and with nothing to name the turn no result shows", () => {
    const view = table();
    view.tokens.m1!.actor = { inline: { ...actor({ monsterId: "lurker" }), turnRecord: { id: 10, entryId: "e1", round: 1, hp: 7, life: "alive" } } };
    view.encounter!.turnStart = { entryId: "e1", tokenId: "m1", sceneId: "s1", x: 5, y: 5, elevation: 0, seq: 3 };
    assert.equal(since(view), 10);
    assert.equal(since(table()), Number.POSITIVE_INFINITY);
  });
});

describe("AttackRows", () => {
  const bite = blockActions(monsterView(statBlockOf(customMonster("lurker")))).find((r) => r.name === "Bite")!;
  const rows = { attack: `t:m1|${bite.key}|attack`, damage: `t:m1|${bite.key}|damage` };
  const line = (id: string, tag: string, rolls: object[], by = "dm1", spent?: string): LogEntry => ({ id, at: "2026-11-06T20:00:00.000Z", kind: "event", data: { type: "dice", tag, batch: id, by, to: "dm", ...(spent ? { spent } : {}), rolls } as never });

  /** The card's rows with an attack and a damage roll landed at room seq `since`, the attack's d20 showing `face`, and its Critical `over` where the damage spent it. `reloaded`, this page knows them from the log alone. `again`, how an attack sent after that damage stands. */
  function render(since: number | null, opts: { view?: RoomState; face?: number; over?: true; reloaded?: true; you?: typeof DM; said?: string; again?: "sending" | "taken" | "refused" } = {}): string {
    const view = opts.view ?? table();
    const face = opts.face ?? 13;
    const scope = new RoomScope();
    const log: LogEntry[] = [];
    if (since !== null) {
      log.push(line("12:0", "tag-a", [{ formula: "1d20+4", faces: [face], total: face + 4, label: "Bite", tokenId: "m1" }], opts.you?.memberId));
      log.push(line("13:0", "tag-d", [{ formula: "1d10+2", faces: [5], total: 7, label: "Bite damage, Piercing", type: "piercing", tokenId: "m1" }], opts.you?.memberId, opts.over && "12:0"));
    }
    if (opts.again === "taken") log.push(line("14:0", "tag-e", [{ formula: "1d20+4", faces: [2], total: 6, label: "Bite", tokenId: "m1" }], opts.you?.memberId));
    if (since !== null && !opts.reloaded) {
      const tracker = scope.get(receiptsSlot);
      tracker.env = { lookup: async () => ({ parts: [] }), log: () => log };
      for (const tag of ["tag-a", "tag-d"]) {
        tracker.sending(tag, 0);
        tracker.answer(tag, 0, "taken");
      }
      // A server render reads a store's first state, so the remembered tags are made the first.
      const options = scope.get(optionSlot);
      if (opts.again !== undefined) {
        tracker.sending("tag-e", 0);
        if (opts.again !== "sending") tracker.answer("tag-e", 0, opts.again, { code: "rate", message: "Slow down." } as never);
      }
      options.setState({ tags: { [rows.attack]: opts.again === undefined ? "tag-a" : "tag-e", [rows.damage]: "tag-d" }, since: { [rows.attack]: since, [rows.damage]: since }, attacks: [{ tag: "tag-a", key: rows.attack, turn: "1|e1", at: 0 }] });
      options.getInitialState = options.getState;
      if (opts.said !== undefined) {
        const drawn = scope.get(attackSlot);
        drawn.setState({ "12:0": { tokens: ["thorn"], said: opts.said } });
        drawn.getInitialState = drawn.getState;
      }
    }
    const store = createStore(() => ({ view: { ...view, log }, roomId: "r1", connection: "open", you: opts.you ?? DM, sceneId: "s1", pending: [], local: { selectedIds: [], multi: false, panel: null, panelList: false, sheetHidden: false } }));
    return renderToStaticMarkup(
      createElement(RoomProvider, {
        store: store as never,
        actions: { dispatch: () => 1, newId: () => "x" } as never,
        ui: {} as never,
        assets: { url: () => "" } as never,
        children: createElement(RoomScopeProvider, { scope, children: createElement(AttackRows, { creature: { tokenId: "m1" }, tokenId: "m1", name: "Cave Lurker", after: 10 }) }),
      }),
    );
  }

  test("the lurker's Bite as the Dice panel's row: its name and numbers, Attack and Damage", () => {
    const html = render(null);
    assert.match(html, /aria-label="Cave Lurker&#x27;s attacks"/);
    assert.match(html, />Bite</);
    assert.match(html, /\+4 to hit/);
    assert.match(html, /aria-label="Attack, Bite"[^>]*><span[^>]*>Attack</, "Attack, named as in the panel");
    assert.match(html, /aria-label="Damage, Bite"/);
    assert.doesNotMatch(html, /data-card-result/, "nothing rolled this turn");
  });

  test("a condition that bears on every attack is said once over them in plain sight, as the Dice panel's group says it (LP103-DIS-HINT)", () => {
    const view = table();
    view.tokens.m1 = { ...view.tokens.m1!, actor: { inline: actor({ monsterId: "lurker", effects: [effect("fx1", { key: "poisoned" })] }) } };
    const html = render(null, { view });
    const seen = html.replace(/<[^>]*>/g, "|");
    assert.match(seen, /\|Attacks Dis: Poisoned\|/);
    assert.ok(html.indexOf("Attacks Dis: Poisoned") < html.indexOf(">Bite<"), "over the rows");
    assert.doesNotMatch(render(null), /Attacks Dis|Attacks Adv/, "with nothing to say there is no line");
  });

  test("this turn's hit shows under the row, 17 to hit and 7 Piercing damage, with Apply to naming Thorn", () => {
    const html = render(12);
    const result = /<div data-card-result=""[^>]*>(.*?)<\/div>/.exec(html)?.[1] ?? "";
    assert.match(result, />17<\/span><span[^>]*>to hit, Secret</, "a monster's roll starts secret, as in the panel");
    assert.match(result, />7<\/span><span[^>]*>Piercing damage, Secret</);
    assert.match(html, /role="group" aria-label="Apply to"/);
    assert.match(html, /aria-label="Apply 7 Piercing damage to Thorn"/);
  });

  test("after a reload the turn's results come back from the log, and on neither of two attacks with one name", () => {
    const { text } = customMonster("lurker").actions[0]!;
    const after = (name: string, other = text) => render(12, { reloaded: true, view: { ...table(), monsters: { lurker: customMonster("lurker", { actions: [{ name: "Bite", text }, { name, text: other }] }) } } });
    const one = after("Claw");
    assert.equal([...one.matchAll(/data-card-result/g)].length, 1, "the Bite's row alone");
    assert.match(one, />17<\/span><span[^>]*>to hit/);
    assert.match(one, />7<\/span><span[^>]*>Piercing damage/);
    const two = after("Bite");
    assert.equal([...two.matchAll(/aria-label="Attack, Bite[^"]*"/g)].length, 2, "both rows show");
    assert.doesNotMatch(two, /data-card-result/);
    const saved = after("Bite", "Constitution Saving Throw: DC 13, one creature. Failure: 7 (2d6) Poison damage.");
    assert.match(saved, /to hit, Secret</, "a Bite that is a save makes no attack");
    assert.doesNotMatch(saved, /Piercing damage, Secret</, "but may have dealt the damage");
    const held = after("Bite", "Melee Attack Roll: +4, reach 5 ft. Hit: The target has the Grappled condition.");
    assert.match(held, /Piercing damage, Secret</, "a Bite with no damage dealt none");
    assert.doesNotMatch(held, /to hit, Secret</, "but may have made the attack");
  });

  /** The table with Thorn's AC at `ac`. */
  function withAc(ac: number): RoomState {
    const view = table();
    view.characters["c-thorn"] = { ...view.characters["c-thorn"]!, actor: actor({ ac }) };
    return view;
  }
  const NB = "\u00a0";
  /** The result box's words in the order they are drawn, and what the attack's live region says. */
  const drawnWords = (html: string) => (/<div data-card-result=""[^>]*>(.*?)<\/div>/.exec(html)?.[1] ?? "").replace(/<\/span><span/g, "</span> <span").replace(/<[^>]*>/g, "");
  const spoken = (html: string) => /<span role="status" aria-live="polite"[^>]*>(Rolled[^<]*Bite[^<]*)<\/span>/.exec(html)?.[1];

  test("the DM reads this attack against Thorn's AC, on a line of its own between the result and the damage, and hears it once with the result", () => {
    const html = render(12, { view: withAc(16) });
    assert.equal(drawnWords(html), `17 to hit, Secret Against Thorn (AC${NB}16):${NB}hit. 7 Piercing damage, Secret`);
    assert.match(html, /<span data-attack-line="" style="[^"]*width:100%/);
    assert.equal(spoken(html), "Rolled 17: Bite, Normal, Secret. Against Thorn (AC 16): hit.");
  });

  test("an AC changed after the roll changes the line, and the words already said stay", () => {
    const html = render(12, { view: withAc(19), said: "Against Thorn (AC 16): hit." });
    assert.match(html, new RegExp(`>Against Thorn \\(AC${NB}19\\):${NB}miss\\.<`));
    assert.equal(spoken(html), "Rolled 17: Bite, Normal, Secret. Against Thorn (AC 16): hit.");
  });

  test("with nobody to compare with, the DM gets no line", () => {
    assert.doesNotMatch(render(12, { view: withAc(0) }), /data-attack-line/);
  });

  test("a natural 20 and a natural 1 keep the result's words, the critical damage last, and get no comparison", () => {
    const crit = render(12, { view: withAc(16), face: 20 });
    assert.equal(drawnWords(crit), "24 to hit, Natural 20, Secret. Critical damage next. 7 Piercing damage, Secret");
    assert.equal(drawnWords(render(12, { view: withAc(16), face: 1 })), "5 to hit, Natural 1: a miss, Secret 7 Piercing damage, Secret");
  });

  test("a natural 20 announces the critical damage only while the row's Critical is on", () => {
    const words = (over?: true) => {
      const html = render(12, { view: withAc(16), face: 20, ...(over ? { over } : {}) });
      return { line: drawnWords(html), pressed: /<button(?=[^>]*aria-label="Critical Hit for Bite)[^>]*aria-pressed="(\w+)"/.exec(html)?.[1] };
    };
    assert.deepEqual(words(), { line: "24 to hit, Natural 20, Secret. Critical damage next. 7 Piercing damage, Secret", pressed: "true" });
    assert.deepEqual(words(true), { line: "24 to hit, Natural 20, Secret 7 Piercing damage, Secret", pressed: "false" });
  });

  test("a player's own attack says the DM decides, whatever AC their device holds", () => {
    const pat = { role: "player", memberId: "p1" } as never;
    for (const ac of [0, 16]) {
      const view = withAc(ac);
      // Thorn's own lurker, so its attacks are his player's to roll.
      view.tokens.m1 = { ...view.tokens.m1!, ownerIds: ["p1"], companion: { of: "c-thorn", turn: "own" }, actor: { inline: actor({ monsterId: "lurker", ac }) } };
      const html = render(12, { view, you: pat });
      assert.match(html, /<span data-attack-line=""[^>]*>The DM decides if it hits\.<\/span>/);
      assert.equal(spoken(html), "Rolled 17: Bite, Normal, Secret. The DM decides if it hits.");
      assert.doesNotMatch(html, /AC/);
    }
  });

  test("the next attack takes the last hit's damage and its Apply to away as it is sent, so the old amount never goes to the new target (LP3-D10)", () => {
    const damage = /Piercing damage, Secret<|aria-label="Apply to"/;
    assert.match(render(12), damage);
    const sending = render(12, { again: "sending" });
    assert.match(sending, /aria-label="Attack, Bite" aria-busy="true"/);
    assert.doesNotMatch(sending, damage, "gone before the answer");
    const landed = render(12, { again: "taken" });
    assert.match(drawnWords(landed), /^6 to hit, Secret/);
    assert.doesNotMatch(landed, damage);
    const reloaded = render(12, { again: "taken", reloaded: true });
    assert.match(drawnWords(reloaded), /^6 to hit, Secret/);
    assert.doesNotMatch(reloaded, damage, "read back from the log after a reload as well");
  });

  test("an attack the server refused was never made, so the last damage stands again", () => {
    const html = render(12, { again: "refused" });
    assert.match(html, /aria-label="Apply 7 Piercing damage to Thorn"/);
  });

  test("a roll from before the turn began never shows, so its chips never come back", () => {
    const html = render(9);
    assert.doesNotMatch(html, /data-card-result/);
    assert.doesNotMatch(html, /Apply to/);
  });
});
