import "../../components/testing/register.ts";
import assert from "node:assert/strict";
import { afterEach, describe, mock, test } from "node:test";
import { createStore } from "zustand/vanilla";
import type { RoomState, Token, Viewer } from "#shared/model.ts";
import { actor, room, token } from "#shared/testutil.ts";
import type { Live, LiveNode } from "../../components/testing/live.ts";
import { refusalOf, RollTable } from "./rollTable.testutil.ts";

/*
 * The Apply to row pressed as a person presses it (docs/design/design-v1-roll-clarity.md, C1 to C7), its
 * state and effects live: every chip alike and in its place, one the roll
 * landed on checked, and More creatures under them.
 */

const { createElement } = await import("react");
const { live } = await import("../../components/testing/live.ts");
const { PRESS_AGAIN_MS } = await import("../../lib/pressAgain.ts");
const { RoomProvider } = await import("../../state/view.ts");
const { RoomScope, RoomScopeProvider } = await import("../../state/scope.ts");
const { ApplyTo } = await import("./ApplyTo.tsx");
const { applySlot } = await import("./apply.ts");
const { tagKey } = await import("./targets.ts");
const { hpFillSlot } = await import("../tokens/hpDraft.ts");
const { theme } = await import("../../lib/theme.ts");

const mounted: Live[] = [];
afterEach(() => {
  mounted.splice(0).forEach((m) => m.unmount());
  mock.restoreAll();
});

const DM: Viewer = { memberId: "dm1", role: "dm" };
const ANA: Viewer = { memberId: "p1", role: "player" };
const CREW = ["Morgan", "Thistle", "Bree", "Wren", "Skeleton 2", "Skeleton 3"];

/** A skeleton at 0,0 with `names` beside it, nearest first, and players allowed to apply damage. */
function table(names: readonly string[] = CREW): RoomState {
  const tokens: Record<string, Token> = { me: token("me", { name: "Skeleton 1", x: 0, y: 0, ownerIds: ["p1"] }) };
  names.forEach((name, i) => (tokens[name] = token(name, { name, x: i + 1, y: 0, disposition: "neutral" })));
  const base = room({ tokens });
  return { ...base, meta: { ...base.meta, settings: { ...base.meta.settings, playersApplyDamage: true } } };
}

/** The DM's roll, by its roller and tag. */
const KEY = tagKey("dm1", "tag");

/** The row on one page of a real room (rollTable.testutil.ts), where `you` rolled 7 Piercing. */
function mount(state: RoomState, you: Viewer = DM, opts: { surfaces?: number; selected?: string[]; origin?: string | null } = {}) {
  const origin = opts.origin === undefined ? "me" : opts.origin;
  const room = new RollTable(state, [{ by: you, tag: "tag", rolls: [{ total: 7, label: "Shortsword damage, Piercing", type: "piercing", ...(origin ? { tokenId: origin } : {}) }] }]);
  const device = room.page(you);
  const { sent } = device;
  // The page's clock, which presses and draws share.
  let clock = 0;
  mock.method(performance, "now", () => clock);
  const store = createStore(() => ({ view: device.held, confirmed: device.held, you, sceneId: "s1", roomId: "r1", connection: "open", pending: [], local: { selectedIds: opts.selected ?? [], multi: false, panel: null, panelList: false, sheetHidden: false } }));
  const scope = new RoomScope();
  const lines = [...device.held.log];
  const page = live(
    createElement(RoomProvider, {
      store: store as never,
      actions: device.env.actions as never,
      ui: { tap: (id: string) => store.setState((s) => ({ local: { ...s.local, selectedIds: [id] } })), closeSheets: () => {}, setMultiSelect: () => {} } as never,
      assets: { url: () => "" } as never,
      children: createElement(RoomScopeProvider, { scope, children: Array.from({ length: opts.surfaces ?? 1 }, (_, i) => createElement(ApplyTo, { key: i, lines })) }),
    }),
  );
  mounted.push(page);
  device.onHeard = (held) => page.settled(() => store.setState({ view: held, confirmed: held }));
  device.settled = (run) => page.settled(run);
  const rows = () => page.page.body.children;
  const row = (i = 0) => {
    const root = rows()[i]!;
    const group = root.all().find((n) => n.props.role === "group")!;
    const chips = group.all().filter((n) => n.type === "button");
    return {
      root, group, chips,
      names: chips.map((c) => c.shown),
      chip: (name: string) => chips.find((c) => c.shown === name)!,
      more: root.all().find((n) => n.type === "button" && n.shown === "More creatures"),
      line: root.children.find((n) => n.type === "p")?.words ?? "",
      said: root.children.find((n) => n.props.role === "status")!.words,
    };
  };
  /** A press a second after the last, unless told how long after. */
  const press = (node: LiveNode | undefined, after = 1_000) => {
    assert.ok(node, "the control is there to press");
    page.click(node, (clock += after));
  };
  const set = (change: (state: RoomState) => RoomState) => page.settled(() => room.set(change));
  return {
    page, room, device, store, scope,
    /** The room takes the press, or the connection is lost before it comes. */
    taken: (i: number) => assert.equal(device.take(i), null),
    refused: (i: number) => device.answer(i, "refused", refusalOf("that creature is gone")),
    lost: (i: number) => device.lose(i),
    sent, row, press, set, fill: () => scope.get(hpFillSlot).getState().fill, roll: () => scope.get(applySlot).getState().rolls[KEY], clock: () => clock };
}

const without = (...ids: string[]) => (state: RoomState): RoomState => ({ ...state, tokens: Object.fromEntries(Object.entries(state.tokens).filter(([id]) => !ids.includes(id))) });
const applied = (chip: LiveNode) => chip.props["aria-disabled"] === true;

describe("the chips keep their places (C1 to C4)", () => {
  test("a chip is busy, then checked in its place, and a second press on it sends nothing and says so", () => {
    const t = mount(table(CREW.slice(0, 4)));
    assert.deepEqual(t.row().names, ["Morgan", "Thistle", "Bree", "Wren"]);
    assert.equal(t.row().more, undefined, "four offered, no button");
    t.press(t.row().chip("Thistle"));
    assert.equal(t.sent.length, 1);
    assert.equal(t.row().chip("Thistle").props["aria-busy"], true);
    assert.deepEqual(t.row().names, ["Morgan", "Thistle", "Bree", "Wren"]);
    t.taken(0);
    const thistle = t.row().chip("Thistle");
    assert.deepEqual([applied(thistle), !!thistle.props.disabled, thistle.props["aria-label"]], [true, false, "Applied 7 Piercing damage to Thistle"]);
    assert.equal(t.page.page.activeElement, thistle, "the pressed chip keeps its focus");
    assert.deepEqual([t.row().names, t.row().line], [["Morgan", "Thistle", "Bree", "Wren"], "Applied to Thistle."]);
    t.press(thistle);
    assert.equal(t.sent.length, 1);
    assert.equal(t.row().line, "Already applied to Thistle. Type the amount in its HP entry to apply it again.");
    assert.equal(t.row().said, t.row().line);
    t.press(t.row().chip("Morgan"));
    assert.equal(t.row().line, "Applied to Thistle.", "the words go at the next press");
    t.taken(1);
    assert.equal(t.row().line, "Applied to Thistle and Morgan.");
  });

  test("a creature the hit killed keeps its checked chip, and one that died of something else gives its place up", () => {
    const t = mount(table(CREW.slice(0, 3)));
    t.press(t.row().chip("Thistle"));
    t.taken(0);
    const dead = (token: Token): Token => ({ ...token, actor: { inline: actor({ life: "dead", hp: { cur: 0, max: 7, temp: 0 } }) } });
    t.set((s) => ({ ...s, tokens: { ...s.tokens, Thistle: dead(s.tokens.Thistle!), Bree: dead(s.tokens.Bree!) } }));
    assert.deepEqual(t.row().names, ["Morgan", "Thistle"]);
    assert.ok(applied(t.row().chip("Thistle")));
  });

  test("a refusal's words go at the press of a checked chip, which says its own", () => {
    const t = mount(table(CREW.slice(0, 3)));
    t.press(t.row().chip("Thistle"));
    t.taken(0);
    t.press(t.row().chip("Morgan"));
    t.refused(1);
    assert.equal(t.row().line, "That creature is gone.");
    t.press(t.row().chip("Thistle"));
    assert.match(t.row().line, /^Already applied to Thistle\./);
  });

  test("a press on another chip while one waits sends nothing and says so in the row and to a screen reader, until the next press or the answer's own refusal", () => {
    for (const refused of [false, true]) {
      const t = mount(table(CREW.slice(0, 3)), DM, { surfaces: 2 });
      t.press(t.row().chip("Thistle"));
      t.press(t.row().chip("Thistle"));
      assert.equal(t.row().line, "", "the chip that waits shows it itself");
      t.press(t.row().chip("Morgan"));
      for (const i of [0, 1]) assert.deepEqual([t.row(i).line, t.row(i).said], ["Already applying this roll.", "Already applying this roll."]);
      const words = t.row().root.children.find((n) => n.type === "p")!;
      assert.equal((words.props.style as { color: string }).color, theme.color.textMuted, "nothing went wrong, so not in the error color");
      assert.deepEqual([t.sent.length, applied(t.row().chip("Morgan")), t.row().chip("Morgan").props["aria-busy"] ?? false], [1, false, false]);
      if (refused) t.refused(0);
      else t.taken(0);
      assert.equal(t.row().line, refused ? "That creature is gone." : "Already applying this roll.", "Morgan was not hit, and the hit on Thistle does not take back the words that say so");
      t.press(t.row().chip("Morgan"));
      assert.deepEqual([t.sent.length, t.row().line], [2, refused ? "" : "Applied to Thistle."]);
      if (refused) continue;
      t.press(t.row().chip("Thistle"));
      assert.match(t.row().line, /^Already applied to Thistle\./);
      t.press(t.row().chip("Bree"));
      assert.deepEqual([t.sent.length, t.row().line], [2, "Already applying this roll."], "the last press's words, not the one before");
    }
  });

  test("a renamed or newly numbered creature reads its name today in its chip, the line and the words", () => {
    const t = mount(table(["Goblin Warrior", "Morgan"]));
    t.press(t.row().chip("Goblin Warrior"));
    t.taken(0);
    t.set((s) => ({ ...s, tokens: { ...s.tokens, "Goblin Warrior": { ...s.tokens["Goblin Warrior"]!, number: 1 }, g2: token("g2", { name: "Goblin Warrior", number: 2, x: 5, y: 0, disposition: "neutral" }) } }));
    assert.deepEqual(t.row().names, ["Goblin Warrior (1)", "Morgan", "Goblin Warrior (2)"]);
    assert.equal(t.row().line, "Applied to Goblin Warrior (1).");
    t.press(t.row().chip("Goblin Warrior (1)"));
    assert.match(t.row().line, /^Already applied to Goblin Warrior \(1\)\./);
    t.set(without("Goblin Warrior"));
    assert.equal(t.row().line, "", "gone from view, it is named no more");
  });

  test("a hit and an Undo from another device change the chip and the line, and are not said aloud, and the next press of this page is", () => {
    const t = mount(table(CREW.slice(0, 3)));
    const line = () => t.row().root.children.find((n) => n.type === "p")!;
    t.press(t.row().chip("Morgan"));
    t.taken(0);
    assert.deepEqual([t.row().line, t.row().said, line().props["aria-hidden"]], ["Applied to Morgan.", "Applied to Morgan.", true]);
    const other = t.room.page({ memberId: "dm2", role: "dm" });
    const hit = (tokenId: string) => {
      other.dispatch({ t: "actor.hp", target: { tokenId }, change: { kind: "damage", amount: 7 }, roll: t.device.held.log[0]!.id, landed: [] });
      assert.equal(other.take(), null);
    };
    hit("Thistle");
    assert.ok(applied(t.row().chip("Thistle")));
    assert.deepEqual([t.row().line, t.row().said, line().props["aria-hidden"]], ["Applied to Morgan and Thistle.", "", undefined], "the line stands there to be read, and nothing is announced");
    t.page.settled(() => assert.equal(t.room.undo({ memberId: "dm2", role: "dm" }), "ok"));
    assert.deepEqual([t.row().line, t.row().said, applied(t.row().chip("Thistle"))], ["Applied to Morgan.", "", false]);
    t.press(t.row().chip("Bree"));
    t.taken(1);
    assert.equal(t.row().said, "Applied to Morgan and Bree.");
  });

  test("every chip holds the room of its check from its first draw", () => {
    const t = mount(table(CREW.slice(0, 2)));
    for (const chip of t.row().chips) {
      const rooms = chip.all().filter((n) => (n.props.style as { visibility?: string } | undefined)?.visibility === "hidden");
      assert.ok(rooms.some((r) => r.props["aria-hidden"] === true && r.words === chip.shown && r.all().some((n) => n.type === "svg")), "its name behind the check's icon");
    }
  });
});

describe("one press is one press", () => {
  test("a double tap on a chip whose answer comes between its two halves is one press, whatever the answer, for the DM's one hit and a player's one fill", () => {
    const halves = (you: Viewer, between: (t: ReturnType<typeof mount>) => void) => {
      const t = mount(table(CREW.slice(0, 3)), you);
      t.press(t.row().chip("Thistle"));
      between(t);
      const line = t.row().line;
      for (const after of [160, PRESS_AGAIN_MS - 161]) t.press(t.row().chip("Thistle"), after);
      assert.equal(t.row().line, line, "the second half says nothing");
      return t;
    };
    const taken = halves(DM, (t) => t.taken(0));
    assert.deepEqual([taken.sent.length, taken.row().line], [1, "Applied to Thistle."]);
    taken.press(taken.row().chip("Thistle"), 1);
    assert.match(taken.row().line, /^Already applied to Thistle\./, "a press after that time is a press");

    const refused = halves(DM, (t) => t.refused(0));
    assert.deepEqual([refused.sent.length, refused.row().line], [1, "That creature is gone."]);
    refused.press(refused.row().chip("Morgan"), 1);
    assert.equal(refused.sent.length, 2, "another creature's chip is no second half");

    const lost = halves(DM, (t) => t.lost(0));
    assert.deepEqual([lost.sent.length, lost.row().line], [1, "This may have happened. Check Chat."]);

    const player = halves(ANA, (t) => t.page.settled(() => t.scope.get(hpFillSlot).setState({ fill: null })));
    assert.equal(player.fill(), null, "a player's entry is filled once");
  });

  test("the first half turned away while another chip waits: the second, after that answer, neither sends nor speaks, and the next press sends", () => {
    const t = mount(table(CREW.slice(0, 3)));
    t.press(t.row().chip("Thistle"));
    t.press(t.row().chip("Morgan"));
    t.taken(0);
    t.press(t.row().chip("Morgan"), 160);
    assert.deepEqual([t.sent.length, t.row().line], [1, "Already applying this roll."]);
    t.press(t.row().chip("Morgan"), PRESS_AGAIN_MS - 160);
    assert.deepEqual([t.sent.length, t.row().line], [2, "Applied to Thistle."]);
  });

  test("a held Enter or Space on a creature whose answer was lost says so once and sends nothing, and a new press sends", () => {
    for (const key of ["Enter", " "]) {
      const t = mount(table(CREW.slice(0, 2)));
      t.press(t.row().chip("Thistle"));
      t.lost(0);
      assert.equal(t.row().line, "This may have happened. Check Chat.");
      t.page.key(t.row().chip("Thistle"), key, 5_000);
      for (let at = 5_030; at < 6_500; at += 30) t.page.key(t.row().chip("Thistle"), key, at, true);
      assert.deepEqual([t.row().line, t.sent.length], ["This may have happened to Thistle. Check Chat, then press again.", 1]);
      t.page.key(t.row().chip("Thistle"), key, 7_000);
      assert.equal(t.sent.length, 2);
    }
  });

  test("a chip an entry sends to is busy on every surface, and More creatures waits for it", () => {
    const t = mount(table(), DM, { surfaces: 2 });
    t.page.settled(() => t.scope.get(applySlot).setState((s) => ({ rolls: { [KEY]: { ...s.rolls[KEY]!, waits: ["token:Thistle"] } } })));
    for (const i of [0, 1]) assert.equal(t.row(i).chip("Thistle").props["aria-busy"], true);
    t.press(t.row().more);
    t.press(t.row().chip("Thistle"));
    assert.deepEqual([t.row().names, t.sent.length], [CREW.slice(0, 4), 0]);
  });
});

describe("a player's row", () => {
  test("a free chip fills the HP entry, and a checked one pressed by pointer or Enter fills nothing and says so", () => {
    const t = mount(table(CREW.slice(0, 2)), ANA);
    t.press(t.row().chip("Thistle"));
    assert.equal(t.sent.length, 0);
    assert.equal(t.fill()?.tokenId, "Thistle");
    assert.equal(t.fill()?.chip.roll, tagKey("p1", "tag"));
    t.page.settled(() => t.scope.get(hpFillSlot).setState({ fill: null }));
    // Another device applies it meanwhile.
    t.page.settled(() => assert.equal(t.room.take(DM, { t: "actor.hp", target: { tokenId: "Thistle" }, change: { kind: "damage", amount: 7 }, roll: t.device.held.log[0]!.id, landed: [] }), null));
    t.page.settled(() => t.room.tell());
    t.press(t.row().chip("Thistle"));
    assert.equal(t.fill(), null);
    assert.match(t.row().line, /^Already applied to Thistle\./);
    t.page.key(t.row().chip("Thistle"), "Enter", 9_000);
    assert.equal(t.fill(), null);
  });

  test("in a list that follows the selection, a press selects that creature alone and the others leave, as they always did", () => {
    const t = mount(table(), ANA, { origin: null, selected: CREW });
    assert.equal(t.row().names.length, 4);
    t.press(t.row().chip("Bree"));
    assert.deepEqual([t.row().names, t.row().more], [["Bree"], undefined]);
  });
});

describe("More creatures (C7)", () => {
  test("six offered: four chips and the button, which shows the other two and then the first four, and says so once", () => {
    const t = mount(table());
    assert.deepEqual(t.row().names, CREW.slice(0, 4));
    assert.equal(t.row().more!.props["aria-label"], "More creatures for this roll");
    t.press(t.row().chip("Thistle"));
    t.taken(0);
    t.press(t.row().more);
    assert.deepEqual(t.row().names, ["Skeleton 2", "Skeleton 3"]);
    assert.ok(!t.row().chips.some(applied), "neither is hit");
    assert.equal(t.row().line, "Applied to Thistle.", "the line names everyone hit, whichever four are on view");
    assert.equal(t.row().said, "2 more creatures: Skeleton 2 and Skeleton 3.");
    // The creature on the later four can be hit, and only it.
    t.press(t.row().chip("Skeleton 3"));
    assert.equal(t.row().said, "2 more creatures: Skeleton 2 and Skeleton 3.", "nothing new to say while it waits");
    t.taken(1);
    assert.deepEqual(t.sent.map((s) => (s.op as { target: { tokenId: string } }).target.tokenId), ["Thistle", "Skeleton 3"]);
    assert.equal(t.row().said, "Applied to Thistle and Skeleton 3.");
    t.press(t.row().more);
    assert.deepEqual(t.row().names, CREW.slice(0, 4));
    assert.ok(applied(t.row().chip("Thistle")), "still checked on the way round");
    assert.equal(t.row().said, "The first 4 creatures: Morgan, Thistle, Bree and Wren.");
  });

  test("all six can be hit across both fours, each once, and the button stays", () => {
    const t = mount(table());
    for (const name of CREW) {
      if (!t.row().names.includes(name)) t.press(t.row().more);
      t.press(t.row().chip(name));
      t.taken(t.sent.length - 1);
    }
    assert.equal(t.sent.length, 6);
    assert.equal(t.row().line, `Applied to ${CREW.slice(0, 5).join(", ")} and Skeleton 3.`);
    assert.ok(t.row().more);
  });

  test("chips that just came may stand under a finger tapping something else: within a double tap's time no press sends, fills or turns them, for the DM and a player", () => {
    for (const you of [DM, ANA]) {
      const t = mount(table(), you);
      const took = () => t.sent.length + (t.fill() === null ? 0 : 1);
      t.press(t.row().chip("Thistle"), 150);
      t.press(t.row().more, 100);
      t.press(t.row().chip("Morgan"), PRESS_AGAIN_MS - 251);
      assert.deepEqual([took(), t.row().names, t.row().line], [0, CREW.slice(0, 4), ""], `the ${you.role}'s chip took a press just after it came`);
      t.press(t.row().chip("Thistle"), 1);
      assert.equal(took(), 1, `the ${you.role}'s chip took none once a double tap's time was over`);
    }
  });

  test("a second press within a double tap's time counts as the first, and one while a chip on view is busy does nothing", () => {
    const t = mount(table());
    t.press(t.row().more);
    t.press(t.row().more, PRESS_AGAIN_MS - 1);
    assert.deepEqual(t.row().names, ["Skeleton 2", "Skeleton 3"]);
    t.press(t.row().more, 1);
    assert.deepEqual(t.row().names, CREW.slice(0, 4));
    t.press(t.row().chip("Bree"));
    t.press(t.row().more);
    assert.deepEqual(t.row().names, CREW.slice(0, 4));
    t.refused(0);
    assert.equal(t.row().line, "That creature is gone.");
    t.press(t.row().more);
    assert.deepEqual([t.row().names, t.row().line], [["Skeleton 2", "Skeleton 3"], ""], "the refusal goes with its creature");
  });

  test("C3's words go on a press of it, back to whom the roll landed on", () => {
    const t = mount(table());
    t.press(t.row().chip("Thistle"));
    t.taken(0);
    t.press(t.row().chip("Thistle"));
    t.press(t.row().more);
    assert.equal(t.row().line, "Applied to Thistle.");
  });

  test("Enter keeps focus on it and sends nothing", () => {
    const t = mount(table());
    t.row().more!.focus();
    t.page.key(t.row().more!, "Enter", 1_000);
    assert.deepEqual([t.row().names, t.sent.length], [["Skeleton 2", "Skeleton 3"], 0]);
    assert.equal(t.page.page.activeElement, t.row().more);
  });

  test("when it goes with focus on it, focus goes to the Apply to group, never to a chip, and nowhere when it had none", () => {
    for (const focus of [true, false]) {
      const t = mount(table(CREW.slice(0, 5)));
      Object.assign(globalThis, { document: t.page.page });
      try {
        t.press(t.row().more);
        assert.deepEqual(t.row().names, ["Skeleton 2"]);
        if (!focus) t.page.page.blur();
        t.set(without("Bree"));
        assert.deepEqual([t.row().names, t.row().more], [["Morgan", "Thistle", "Wren", "Skeleton 2"], undefined]);
        assert.equal(t.page.page.activeElement, focus ? t.row().group : null);
      } finally {
        delete (globalThis as { document?: unknown }).document;
      }
    }
  });

  test("the card and the Dice panel's newest roll show the same four, and only the one pressed says so", () => {
    const t = mount(table(), DM, { surfaces: 2 });
    t.press(t.row(1).more);
    assert.deepEqual([t.row(0).names, t.row(1).names], [["Skeleton 2", "Skeleton 3"], ["Skeleton 2", "Skeleton 3"]]);
    assert.deepEqual([t.row(0).said, t.row(1).said], ["", "2 more creatures: Skeleton 2 and Skeleton 3."]);
    // A press on one surface just after the other's counts as the same press.
    t.press(t.row(0).more, 100);
    assert.deepEqual(t.row(0).names, ["Skeleton 2", "Skeleton 3"]);
  });

  test("the chips' place holds an unseen copy of every run of four neighbors, wherever it starts, the label included", () => {
    const t = mount(table());
    const runs = t.row().root.all().filter((n) => "data-chip-room" in n.props);
    assert.deepEqual(runs.map((r) => r.children.map((c) => c.shown)), [
      ["Apply to", "Morgan", "Thistle", "Bree", "Wren"],
      ["Apply to", "Thistle", "Bree", "Wren", "Skeleton 2"],
      ["Apply to", "Bree", "Wren", "Skeleton 2", "Skeleton 3"],
      ["Apply to", "Wren", "Skeleton 2", "Skeleton 3"],
      ["Apply to", "Skeleton 2", "Skeleton 3"],
      ["Apply to", "Skeleton 3"],
    ]);
    assert.ok(runs.every((r) => r.props.inert === true && r.props["aria-hidden"] === "true"));
    assert.equal(mount(table(CREW.slice(0, 4))).row().root.all().filter((n) => "data-chip-room" in n.props).length, 0, "nothing to turn to, nothing held");
  });
});
