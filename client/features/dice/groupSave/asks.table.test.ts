import { assertFocus, fakeWindow, page as doc, PageElement, PageInput, place, pointer, press, settled, type } from "../../../components/testing/dom.ts";
import assert from "node:assert/strict";
import { afterEach, describe, test } from "node:test";
import { createStore } from "zustand/vanilla";
import { isDiceOp, resolveDiceOp } from "#shared/dice/resolve.ts";
import { LIMITS } from "#shared/limits.ts";
import type { RoomState, Token } from "#shared/model.ts";
import { projectState } from "#shared/project.ts";
import { clientOpSchema, type ActorTarget, type ClientOp, type Op } from "#shared/protocol.ts";
import { applyOp } from "#shared/reducer.ts";
import { EMPTY_PC_STATS } from "#shared/rules/pcStats.ts";
import { actor, apply, character, customMonster, DM, env, room, scene, token } from "#shared/testutil.ts";
import { type RoomActions } from "../../../state/types.ts";
import { INITIAL_LOCAL } from "../../../state/panels.ts";
import type { Page, Source } from "./chain.ts";

/*
 * Every kind of creature a group save can ask or roll for, after each thing
 * that can happen to whom the last ask named, against every button that
 * sends. The page is the real one, and what it sends goes through the room's
 * own rules. The room takes it, or the page does not offer it: one target
 * the room refuses has it refuse the whole request, for everyone in it.
 */

// The test page has no layout and draws nothing.
Object.assign(globalThis, {
  HTMLInputElement: PageInput,
  CSS: { escape: (id: string) => id },
  getComputedStyle: () => ({ overflowY: "visible", width: "0px", getPropertyValue: () => "" }),
  ResizeObserver: class {
    observe() {}
    unobserve() {}
    disconnect() {}
  },
});
Object.assign(PageElement.prototype, { getContext: () => null, scrollIntoView() {}, getBoundingClientRect: () => ({ left: 10, top: 10, right: 90, bottom: 54, width: 80, height: 44 }) });
Object.assign(fakeWindow, { innerWidth: 1440, innerHeight: 900 });

// The panel module first, as GroupSave.test.ts does: loaded from the page alone, panels.ts and Sheet.tsx meet in a cycle.
await import("../useDicePanel.ts");
const { createElement } = await import("react");
const { createRoot } = await import("react-dom/client");
const { PRESS_AGAIN_MS } = await import("../../../lib/pressAgain.ts");
const { RoomProvider } = await import("../../../state/view.ts");
const { RoomScope, RoomScopeProvider } = await import("../../../state/scope.ts");
const { hpHolder } = await import("#shared/landings.ts");
const { newPage, stateOf } = await import("./chain.ts");
const { GroupSave } = await import("./GroupSave.tsx");
const { OUTCOME_UNDONE } = await import("./reopen.ts");
const { groupSaveSlot } = await import("./store.ts");

let leave = () => {};
afterEach(() => leave());

/** Adds 2 to a Dexterity save, as the wolf's stat block does. */
const stats = { ...EMPTY_PC_STATS, level: 1, saves: ["dex" as const] };
const wolf = (id: string, over: Partial<Token> = {}) => token(id, { name: "Rook", actor: { inline: actor({ monsterId: "wolf" }) }, ...over });
const of = (id: string, over: Partial<Token> = {}) => token(id, { kind: "pc", name: "Rook", actor: { ref: "rook" }, ...over });
const played = { rook: character("rook", { name: "Rook", ownerIds: ["p1"], stats }) };
const unplayed = { rook: character("rook", { name: "Rook", ownerIds: [], stats }) };
const mine = { ownerIds: ["p1"] };

type Kind = { characters?: RoomState["characters"]; tokens: Token[]; fall?: true };
/** The creature is called Rook in every one, and Bree, whom another player plays, is on the page beside it. */
const KINDS: Record<string, Kind> = {
  "a monster": { tokens: [wolf("r1")] },
  "a monster lent to a player": { tokens: [wolf("r1", mine)] },
  "a player's companion": { characters: { thorn: character("thorn", { name: "Thorn", ownerIds: ["p1"] }) }, tokens: [wolf("r1", { kind: "npc", companion: { of: "thorn", turn: "own" }, ...mine })] },
  "a player's character": { characters: played, tokens: [of("r1", mine)] },
  "a player's character by two tokens": { characters: played, tokens: [of("r1", mine), of("r2", mine)], fall: true },
  "a lent character": { characters: unplayed, tokens: [of("r1", mine)] },
  "a lent character by two tokens": { characters: unplayed, tokens: [of("r1", mine), of("r2", mine)], fall: true },
};

/** Gives the creature to these players, where who plays it is kept: its character, its tokens, or both. */
function playedBy(kind: Kind, ownerIds: string[]): Op[] {
  const character = kind.characters && kind.characters !== unplayed ? Object.keys(kind.characters)[0] : undefined;
  return [
    ...(character ? [{ t: "character.update", characterId: character, patch: { ownerIds } } as Op] : []),
    // A companion is always played by whoever plays its character.
    ...kind.tokens.filter((x) => !x.companion).map((x): Op => ({ t: "token.update", tokenId: x.id, patch: { ownerIds } })),
  ];
}
const several = (kind: Kind, op: (tokenId: string) => Op): Op[] => (kind.tokens.length > 1 ? kind.tokens.map((x) => op(x.id)) : []);

const NO_NUMBERS: Op[] = [{ t: "character.update", characterId: "rook", patch: { stats: null } }];

/** What happens to the creature between two asks. A change that a kind cannot have, or that another one is already, gives no ops. */
const CHANGES: Record<string, (kind: Kind) => Op[]> = {
  "as it was": () => [],
  "another player's": (kind) => playedBy(kind, ["p2"]),
  "no player's": (kind) => playedBy(kind, []),
  "its player gone from the room": (kind) => (kind === KINDS["a monster"] ? [] : [{ t: "sys.memberRemove", memberId: "p1" }]),
  "one of its tokens no player's": (kind) => (kind.tokens.length > 1 ? [{ t: "token.update", tokenId: "r1", patch: { ownerIds: [] } }] : []),
  "its character given to a player": (kind) => (kind.characters === unplayed ? [{ t: "character.update", characterId: "rook", patch: { ownerIds: ["p2"] } }] : []),
  "its token deleted": () => [{ t: "token.delete", tokenId: "r1" }],
  "every token deleted": (kind) => several(kind, (tokenId) => ({ t: "token.delete", tokenId })),
  "its token on another scene": () => [{ t: "token.update", tokenId: "r1", patch: { sceneId: "s2" } }],
  "every token on another scene": (kind) => several(kind, (tokenId) => ({ t: "token.update", tokenId, patch: { sceneId: "s2" } })),
  "its token on another floor": () => [{ t: "token.update", tokenId: "r1", patch: { sceneId: "up" } }],
  "its character deleted": (kind) => Object.keys(kind.characters ?? {}).map((characterId) => ({ t: "character.delete", characterId })),
  "the players on another scene": () => [{ t: "room.setPlayerScene", sceneId: "s2" }],
  "its numbers taken off": (kind) => ("ref" in kind.tokens[0]!.actor ? NO_NUMBERS : [{ t: "token.update", tokenId: "r1", patch: { actor: { monsterId: null } } }]),
  "its token deleted, its numbers taken off": (kind) => (kind.tokens.length > 1 ? [{ t: "token.delete", tokenId: "r1" }, ...NO_NUMBERS] : []),
};

const isRook = (t: ActorTarget) => ("characterId" in t ? t.characterId === "rook" : t.tokenId === "r1" || t.tokenId === "r2");
const nameOf = (t: ActorTarget) => ("characterId" in t ? t.characterId : t.tokenId);

/** The page over a room that takes or refuses what it sends, as the server does. */
async function opened(kind: Kind, over: Partial<Page> = {}) {
  let state = room({
    scenes: {
      s1: scene("s1", { floor: { of: "s1", level: 0, name: "Ground floor" } }),
      up: scene("up", { order: 1, floor: { of: "s1", level: 1, name: "Upper floor" } }),
      s2: scene("s2", { order: 2 }),
    },
    monsters: { wolf: customMonster("wolf") },
    characters: { bree: character("bree", { name: "Bree", ownerIds: ["p2"], stats }), ...kind.characters },
    tokens: Object.fromEntries([token("bree", { kind: "pc", name: "Bree", ownerIds: ["p2"], actor: { ref: "bree" } }), ...kind.tokens].map((x) => [x.id, x])),
  });
  let seq = 0;
  const seen = () => {
    const view = projectState(state, DM, { sceneId: "s1" });
    return { view, confirmed: view, floorView: view, seq };
  };
  const store = createStore(() => ({ ...seen(), confirmedReady: true, ended: null, roomId: "r1", connection: "open", sceneId: "s1", you: DM, pending: [], online: [], toasts: [], local: { ...INITIAL_LOCAL }, history: { summary: null, ready: false, pending: 0, slow: false, result: null } }));
  const scope = new RoomScope();
  const saves = scope.get(groupSaveSlot);
  const tokenIds = ["bree", ...kind.tokens.map((x) => x.id)];
  const source: Source = kind.fall ? { kind: "fall", fallId: "120:0", tokenIds } : { kind: "selection", tokenIds };
  const setup = newPage({ id: "p", sceneId: "s1", source, test: { kind: "save", ability: "dex" }, dc: 13, secret: true, spell: false, switches: { dcShown: true, resultShown: true }, outcome: { damage: "", conditions: [] } });
  saves.setState({ page: { ...setup, ...over }, reopen: null });
  const sent: ClientOp[] = [];
  const refusals: string[] = [];
  let ids = 0;
  let refusing: string | null = null;
  /** As the server: the op's shape, its dice, then the reducer. */
  const taken = (op: ClientOp): string | null => {
    if (refusing !== null) {
      const words = refusing;
      refusing = null;
      return words;
    }
    const shape = clientOpSchema.safeParse(op);
    if (!shape.success) return shape.error.message;
    const rolled = isDiceOp(op) ? resolveDiceOp(op, state, { draw: () => 12, batch: "AbCdEfGhIjKlMnOp" }) : { ok: true as const, op: op as Op };
    if (!rolled.ok) return rolled.message;
    const result = applyOp(state, rolled.op, DM, env(++seq));
    if (!result.ok) return result.message;
    state = result.state;
    return null;
  };
  const dispatch = (op: ClientOp, opts?: Parameters<RoomActions["dispatch"]>[1]) => {
    sent.push(op);
    queueMicrotask(() => {
      const refusal = taken(op);
      if (refusal !== null) refusals.push(`${op.t}: ${refusal}`);
      store.setState(seen() as never);
      if (refusal === null) opts?.onAnswer?.("taken");
      else opts?.onAnswer?.("refused", { code: "invalid", message: refusal, text: refusal } as never);
    });
    return seq;
  };
  const at = place();
  const root = createRoot(at.root as never);
  root.render(
    createElement(RoomProvider, {
      store: store as never,
      actions: { dispatch, newId: () => `id${++ids}` } as never,
      ui: { notify() {}, holdReload: () => () => {} } as never,
      assets: { url: () => "" } as never,
      children: createElement(RoomScopeProvider, { scope, children: createElement(GroupSave, { parent: "Dice", onBack() {} }) }),
    }),
  );
  await settled();
  leave = () => {
    root.unmount();
    at.remove();
    leave = () => {};
  };
  let clock = 0;
  const page = () => saves.getState().page!;
  const list = () => at.root.querySelectorAll('[role="group"]').find((el) => el.getAttribute("aria-label") === "Creatures")!;
  return {
    /** The row the page keeps for the creature. */
    rook: hpHolder(kind.tokens[0]!),
    page,
    sent,
    refusals,
    /** Has the room refuse the next op, as it does where another device was first. */
    refuse: (words: string) => void (refusing = words),
    /** The row's state, or none once the page is closed or started over. */
    held: () => {
      const saved = saves.getState().page;
      const row = saved?.rows.find((r) => r.holder === hpHolder(kind.tokens[0]!));
      return saved && row && stateOf(saved, row);
    },
    /** Types a bonus of 3 where the row asks for one, and says whether it did. */
    typeBonus: async () => {
      const field = list().querySelectorAll("input").find((el) => el.getAttribute("aria-label")?.startsWith("Bonus for Rook"));
      if (!field) return false;
      await pointer(field, { at: performance.now() + (clock += 2 * (PRESS_AGAIN_MS + 50)) });
      await type("+3");
      await settled();
      return true;
    },
    alert: () => at.root.querySelectorAll('[role="alert"]')[0]?.textContent,
    alerts: (within: PageElement = at.root) => within.querySelectorAll('[role="alert"]').map((el) => el.textContent),
    shows: (words: string) => at.root.textContent.split(words).length - 1,
    button: (words: RegExp, within: PageElement = at.root) => within.querySelectorAll("button").find((el) => words.test(el.textContent)),
    buttons: (words: RegExp) => at.root.querySelectorAll("button").filter((el) => words.test(el.textContent)),
    creatures: list,
    field: (label: string) => at.root.querySelectorAll("input").find((el) => el.getAttribute("aria-label") === label)!,
    row: (name: string) => list().children.find((el) => el.textContent.startsWith(name)),
    press: async (el: PageElement) => {
      // No guard takes it for the end of a double tap.
      await pointer(el, { at: performance.now() + (clock += 2 * (PRESS_AGAIN_MS + 50)) });
      await settled();
    },
    change: async (ops: Op[]) => {
      for (const op of ops) state = apply(state, op, DM, ++seq);
      store.setState(seen() as never);
      await settled();
    },
    turn: async (patch: Partial<Page>) => {
      saves.setState({ page: { ...page(), ...patch } });
      await settled();
    },
    /** As Undo of an Apply leaves the page, with its requests open again. */
    undone: async () => {
      saves.setState({ reopen: { check: "undone", notice: OUTCOME_UNDONE } } as never);
      await settled();
    },
  };
}
type Opened = Awaited<ReturnType<typeof opened>>;

const FIRST = /^(Roll \d|Ask \d|Freeze)/;
const firstRoll = (save: Opened) => save.press(save.button(FIRST)!);
const row = (save: Opened, name: string, words: RegExp) => {
  const at = save.row(name);
  return at && save.button(words, at);
};

type Sender = { skipped?: true; before?(save: Opened): Promise<void>; after?(save: Opened): Promise<void>; button(save: Opened): PageElement | undefined };
/** Each button that asks or rolls: what the DM did before the change, what they do after it, and the button. The table's columns, in order. */
const SENDERS: Record<string, Sender> = {
  "first roll": { button: (save) => save.button(FIRST) },
  // Its row was on Skip as the others were asked, so it is asked alone.
  "its own Ask or Roll": {
    skipped: true,
    before: firstRoll,
    after: (save) => save.turn({ states: { ...save.page().states, [save.rook]: { ...save.page().states[save.rook], mark: null } } }),
    button: (save) => row(save, "Rook", /^(Ask(?! again)|Roll )/),
  },
  "DM's Roll": { before: firstRoll, button: (save) => row(save, "Rook", /^Roll /) },
  "its Ask or Roll again": { before: firstRoll, after: (save) => save.undone(), button: (save) => row(save, "Rook", /^(Ask|Roll) again/) },
  // The new request carries whoever still waits in the old one.
  "Bree's Ask again": { before: firstRoll, after: (save) => save.undone(), button: (save) => row(save, "Bree", /^Ask again/) },
  "Roll saves again": { before: firstRoll, after: (save) => save.undone(), button: (save) => save.button(/^Roll saves again/) },
};
/** Each button that takes the requests back. */
const CLOSERS: Record<string, Sender> = {
  Discard: { before: firstRoll, after: (save) => save.press(save.button(/^Discard…/)!), button: (save) => save.button(/^Discard$/) },
  "Start over": {
    before: firstRoll,
    after: async (save) => {
      await save.undone();
      await save.press(save.button(/^Start over/)!);
    },
    // The step it opens has a button of the same words, after its own.
    button: (save) => save.buttons(/^Start over/).at(-1),
  },
};

/** What a press sent for Rook: whom it asks or rolls for, or "left out" where it went for Bree alone. */
function said(ops: readonly ClientOp[]): string {
  const words = ops.flatMap((op) => {
    if (op.t === "roll.ask") return op.request.targets.filter(isRook).map((t) => `asks ${nameOf(t)}`);
    if (op.t === "dice.roll") return op.rolls.flatMap((r) => (r.creature && isRook(r.creature) ? [`rolls ${nameOf(r.creature)}`] : []));
    return op.t === "roll.dice" ? [`answers ${nameOf(op.target)}`] : op.t === "roll.close" ? ["closes"] : [op.t];
  });
  return words.join(", ") || "left out";
}

/** Presses one button after one change and says what became of it: "-" for no button, "gray" for one that is off, "typed" where it needed a bonus typed first, "says why" for an error in place of anything sent. */
async function cell(kind: Kind, change: Op[], sender: Sender, at: string): Promise<string> {
  const save = await opened(kind, sender.skipped ? { states: { [hpHolder(kind.tokens[0]!)]: { mark: "skip" } } } : {});
  try {
    await sender.before?.(save);
    await save.change(change);
    await sender.after?.(save);
    save.sent.length = 0;
    const off = (el: PageElement) => el.disabled || el.getAttribute("aria-disabled") === "true";
    let button = sender.button(save);
    if (!button) return "-";
    const typed = off(button) && (await save.typeBonus());
    if (typed) button = sender.button(save)!;
    if (off(button)) return "gray";
    await save.press(button);
    assert.deepEqual(save.refusals, [], at);
    if (save.sent.length === 0) {
      assert.ok(save.alert(), `${at}: the press did nothing and said nothing`);
      return "says why";
    }
    const words = `${said(save.sent)}${typed ? ", typed" : ""}`;
    const total = 12 + (typed ? 3 : 2);
    // What went out has to come back to the row too, whomever it named.
    for (const op of save.sent) {
      const asked = op.t === "roll.ask" ? op.request.targets.find(isRook) : undefined;
      if (op.t === "roll.ask" && asked) {
        await save.change([{ t: "roll.answer", rollId: op.request.id, target: asked, total: 17, tag: "answer" }]);
        assert.equal(save.held()?.answer?.total, 17, `${at}: its answer`);
      }
      if (op.t === "roll.dice") assert.equal(save.held()?.answer?.total, total, `${at}: the DM's roll`);
      if (op.t === "dice.roll" && op.rolls.some((r) => r.creature && isRook(r.creature))) assert.equal(save.held()?.rolled?.total, total, `${at}: its roll`);
    }
    return words;
  } finally {
    leave();
  }
}

/**
 * What each press sends for Rook. An ask names a character a player plays by
 * itself, and any other creature by the token the page reaches. The DM's
 * Roll answers the open request, by the target that one named.
 */
const EXPECTED = `
creature                           | since the last ask                       | first roll | its own Ask or Roll | DM's Roll           | its Ask or Roll again | Bree's Ask again | Roll saves again
a monster                          | as it was                                | rolls r1   | rolls r1            | -                   | rolls r1              | left out         | rolls r1
a monster                          | another player's                         | asks r1    | rolls r1            | -                   | rolls r1              | left out         | rolls r1
a monster                          | no player's                              | rolls r1   | rolls r1            | -                   | rolls r1              | left out         | rolls r1
a monster                          | its token deleted                        | left out   | -                   | -                   | -                     | left out         | left out
a monster                          | its token on another scene               | left out   | -                   | -                   | -                     | left out         | left out
a monster                          | its token on another floor               | rolls r1   | rolls r1            | -                   | rolls r1              | left out         | rolls r1
a monster                          | the players on another scene             | rolls r1   | rolls r1            | -                   | rolls r1              | left out         | rolls r1
a monster                          | its numbers taken off                    | left out   | rolls r1, typed     | -                   | rolls r1, typed       | left out         | says why
a monster lent to a player         | as it was                                | asks r1    | asks r1             | answers r1          | asks r1               | asks r1          | asks r1
a monster lent to a player         | another player's                         | asks r1    | asks r1             | answers r1          | asks r1               | asks r1          | asks r1
a monster lent to a player         | no player's                              | rolls r1   | gray                | answers r1          | gray                  | left out         | left out
a monster lent to a player         | its player gone from the room            | rolls r1   | gray                | answers r1          | gray                  | left out         | left out
a monster lent to a player         | its token deleted                        | left out   | -                   | -                   | -                     | left out         | left out
a monster lent to a player         | its token on another scene               | left out   | -                   | -                   | -                     | left out         | left out
a monster lent to a player         | its token on another floor               | asks r1    | asks r1             | answers r1          | asks r1               | asks r1          | asks r1
a monster lent to a player         | the players on another scene             | rolls r1   | gray                | answers r1          | gray                  | left out         | left out
a monster lent to a player         | its numbers taken off                    | asks r1    | asks r1             | answers r1, typed   | asks r1               | asks r1          | asks r1
a player's companion               | as it was                                | asks r1    | asks r1             | answers r1          | asks r1               | asks r1          | asks r1
a player's companion               | another player's                         | asks r1    | asks r1             | answers r1          | asks r1               | asks r1          | asks r1
a player's companion               | no player's                              | rolls r1   | gray                | answers r1          | gray                  | left out         | left out
a player's companion               | its player gone from the room            | rolls r1   | gray                | answers r1          | gray                  | left out         | left out
a player's companion               | its token deleted                        | left out   | -                   | -                   | -                     | left out         | left out
a player's companion               | its token on another scene               | left out   | -                   | -                   | -                     | left out         | left out
a player's companion               | its token on another floor               | asks r1    | asks r1             | answers r1          | asks r1               | asks r1          | asks r1
a player's companion               | its character deleted                    | left out   | -                   | -                   | -                     | left out         | left out
a player's companion               | the players on another scene             | rolls r1   | gray                | answers r1          | gray                  | left out         | left out
a player's companion               | its numbers taken off                    | asks r1    | asks r1             | answers r1, typed   | asks r1               | asks r1          | asks r1
a player's character               | as it was                                | asks rook  | asks rook           | answers rook        | asks rook             | asks rook        | asks rook
a player's character               | another player's                         | asks rook  | asks rook           | answers rook        | asks rook             | asks rook        | asks rook
a player's character               | no player's                              | rolls r1   | gray                | answers rook        | gray                  | left out         | left out
a player's character               | its player gone from the room            | rolls r1   | gray                | answers rook        | gray                  | left out         | left out
a player's character               | its token deleted                        | left out   | -                   | -                   | -                     | asks rook        | asks rook
a player's character               | its token on another scene               | left out   | -                   | -                   | -                     | asks rook        | asks rook
a player's character               | its token on another floor               | asks rook  | asks rook           | answers rook        | asks rook             | asks rook        | asks rook
a player's character               | its character deleted                    | left out   | -                   | -                   | -                     | left out         | left out
a player's character               | the players on another scene             | asks rook  | asks rook           | answers rook        | asks rook             | asks rook        | asks rook
a player's character               | its numbers taken off                    | asks rook  | asks rook           | answers rook, typed | asks rook             | asks rook        | asks rook
a player's character by two tokens | as it was                                | asks rook  | asks rook           | answers rook        | asks rook             | asks rook        | asks rook
a player's character by two tokens | another player's                         | asks rook  | asks rook           | answers rook        | asks rook             | asks rook        | asks rook
a player's character by two tokens | no player's                              | rolls r1   | gray                | answers rook        | gray                  | left out         | left out
a player's character by two tokens | its player gone from the room            | rolls r1   | gray                | answers rook        | gray                  | left out         | left out
a player's character by two tokens | one of its tokens no player's            | asks rook  | asks rook           | answers rook        | asks rook             | asks rook        | asks rook
a player's character by two tokens | its token deleted                        | asks rook  | asks rook           | answers rook        | asks rook             | asks rook        | asks rook
a player's character by two tokens | every token deleted                      | left out   | -                   | -                   | -                     | asks rook        | asks rook
a player's character by two tokens | its token on another scene               | asks rook  | asks rook           | answers rook        | asks rook             | asks rook        | asks rook
a player's character by two tokens | every token on another scene             | left out   | -                   | -                   | -                     | asks rook        | asks rook
a player's character by two tokens | its token on another floor               | asks rook  | asks rook           | answers rook        | asks rook             | asks rook        | asks rook
a player's character by two tokens | its character deleted                    | left out   | -                   | -                   | -                     | left out         | left out
a player's character by two tokens | the players on another scene             | asks rook  | asks rook           | answers rook        | asks rook             | asks rook        | asks rook
a player's character by two tokens | its numbers taken off                    | asks rook  | asks rook           | answers rook, typed | asks rook             | asks rook        | asks rook
a player's character by two tokens | its token deleted, its numbers taken off | asks rook  | asks rook           | answers rook, typed | asks rook             | asks rook        | asks rook
a lent character                   | as it was                                | asks r1    | asks r1             | answers r1          | asks r1               | asks r1          | asks r1
a lent character                   | another player's                         | asks r1    | asks r1             | answers r1          | asks r1               | asks r1          | asks r1
a lent character                   | no player's                              | rolls r1   | gray                | answers r1          | gray                  | left out         | left out
a lent character                   | its player gone from the room            | rolls r1   | gray                | answers r1          | gray                  | left out         | left out
a lent character                   | its character given to a player          | asks rook  | asks rook           | answers r1          | asks rook             | asks rook        | asks rook
a lent character                   | its token deleted                        | left out   | -                   | -                   | -                     | left out         | left out
a lent character                   | its token on another scene               | left out   | -                   | -                   | -                     | left out         | left out
a lent character                   | its token on another floor               | asks r1    | asks r1             | answers r1          | asks r1               | asks r1          | asks r1
a lent character                   | its character deleted                    | left out   | -                   | -                   | -                     | left out         | left out
a lent character                   | the players on another scene             | rolls r1   | gray                | answers r1          | gray                  | left out         | left out
a lent character                   | its numbers taken off                    | asks r1    | asks r1             | answers r1, typed   | asks r1               | asks r1          | asks r1
a lent character by two tokens     | as it was                                | asks r1    | asks r1             | answers r1          | asks r1               | asks r1          | asks r1
a lent character by two tokens     | another player's                         | asks r1    | asks r1             | answers r1          | asks r1               | asks r1          | asks r1
a lent character by two tokens     | no player's                              | rolls r1   | gray                | answers r1          | gray                  | left out         | left out
a lent character by two tokens     | its player gone from the room            | rolls r1   | gray                | answers r1          | gray                  | left out         | left out
a lent character by two tokens     | one of its tokens no player's            | rolls r1   | asks r2             | answers r1          | asks r2               | asks r2          | asks r2
a lent character by two tokens     | its character given to a player          | asks rook  | asks rook           | answers r1          | asks rook             | asks rook        | asks rook
a lent character by two tokens     | its token deleted                        | asks r2    | asks r2             | answers r1          | asks r2               | asks r2          | asks r2
a lent character by two tokens     | every token deleted                      | left out   | -                   | -                   | -                     | left out         | left out
a lent character by two tokens     | its token on another scene               | asks r2    | asks r2             | answers r1          | asks r2               | asks r2          | asks r2
a lent character by two tokens     | every token on another scene             | left out   | -                   | -                   | -                     | left out         | left out
a lent character by two tokens     | its token on another floor               | asks r1    | asks r1             | answers r1          | asks r1               | asks r1          | asks r1
a lent character by two tokens     | its character deleted                    | left out   | -                   | -                   | -                     | left out         | left out
a lent character by two tokens     | the players on another scene             | rolls r1   | gray                | answers r1          | gray                  | left out         | left out
a lent character by two tokens     | its numbers taken off                    | asks r1    | asks r1             | answers r1, typed   | asks r1               | asks r1          | asks r1
a lent character by two tokens     | its token deleted, its numbers taken off | asks r2    | asks r2             | answers r1, typed   | asks r2               | asks r2          | asks r2
`;

test("whatever became of a creature since the last ask, the room takes what a group save asks or rolls for it, or the page does not offer it", async () => {
  const rows: string[][] = [["creature", "since the last ask", ...Object.keys(SENDERS)]];
  for (const [name, kind] of Object.entries(KINDS)) {
    for (const [what, change] of Object.entries(CHANGES)) {
      const ops = change(kind);
      if (ops.length === 0 && what !== "as it was") continue;
      const cells: string[] = [];
      for (const [sender, how] of Object.entries(SENDERS)) cells.push(await cell(kind, ops, how, `${name}, ${what}, ${sender}`));
      for (const [closer, how] of Object.entries(CLOSERS)) assert.equal(await cell(kind, ops, how, `${name}, ${what}, ${closer}`), "closes", `${name}, ${what}, ${closer}`);
      rows.push([name, what, ...cells]);
    }
  }
  const widths = rows[0]!.map((_, i) => Math.max(...rows.map((r) => r[i]!.length)));
  assert.equal(`\n${rows.map((r) => r.map((c, i) => c.padEnd(widths[i]!)).join(" | ").trimEnd()).join("\n")}\n`, EXPECTED);
});

describe("why a press of one row's own button did nothing stands over that button (SVT-7)", () => {
  const PC = KINDS["a player's character"]!;
  const inRow = (save: Opened, name: string) => save.alerts(save.row(name)!);

  test("the page's own refusal, until what it waits on is mended", async () => {
    const save = await opened(PC, { states: { "character:rook": { mark: "skip" } } });
    await firstRoll(save);
    const others = Array.from({ length: LIMITS.openRollsPerRoom - 1 }, (_, i): Op => ({ t: "roll.ask", request: { id: `other${i}`, test: { kind: "save", choices: [{ ability: "wis" }] }, dcShown: true, resultShown: true, targets: [{ characterId: "bree" }] } }) as Op);
    await save.change(others);
    await save.turn({ states: { ...save.page().states, [save.rook]: { mark: null } } });
    await save.press(row(save, "Rook", /^Ask/)!);
    assert.deepEqual([inRow(save, "Rook"), save.alerts().length], [["Close 1 request first."], 1], "at the row, and nowhere else");
    await save.change([{ t: "roll.close", rollIds: ["other0"] } as Op]);
    assert.deepEqual(save.alerts(), []);
  });

  test("the room's refusal, until the row is asked anew, and one of Roll saves again stays the page's", async () => {
    const save = await opened(PC);
    await firstRoll(save);
    await save.undone();
    const words = "This request changed. Try again.";
    save.refuse(words);
    await save.press(row(save, "Rook", /^Ask again/)!);
    assert.deepEqual([inRow(save, "Rook"), inRow(save, "Bree"), save.shows(words)], [[words], [], 1]);
    await save.press(row(save, "Rook", /^Ask again/)!);
    assert.deepEqual([save.alerts(), save.shows(words)], [[], 0]);
    save.refuse(words);
    await save.press(save.button(/^Roll saves again/)!);
    assert.deepEqual([save.alerts(), save.shows(words)], [[], 1]);
  });
});

describe("the keyboard's focus after a press that takes its own button away (LP117-8)", () => {
  const enterOn = async (el: PageElement) => {
    el.focus();
    await press("Enter");
    await settled();
  };
  const totals = { way: "type" as const };

  test("goes from Roll to the creatures, stays in a total that Enter keeps, and goes from Apply to Done", async () => {
    const save = await opened(KINDS["a monster"]!, { outcome: { damage: "9", onPass: "half", conditions: [], lasts: { mode: "none", rounds: 10, anchor: "own" }, saveEnds: null }, states: { "token:r1": totals, "character:bree": totals } });
    await enterOn(save.button(FIRST)!);
    assertFocus(save.creatures(), "after the roll");
    for (const name of ["Rook", "Bree"]) {
      save.field(`${name}'s total`).focus();
      await type("9");
      await press("Enter");
      assertFocus(save.field(`${name}'s total`), `${name}'s total`);
    }
    assert.deepEqual(Object.values(save.page().states).map((held) => held.typed), [9, 9]);
    await enterOn(save.button(/^Apply: /)!);
    const applying = doc.activeElement;
    assert.deepEqual([save.page().phase, applying.textContent.includes("Apply"), applying.getAttribute("aria-busy"), applying.disabled], ["applying", true, "true", false], "it waits for the answer on the same button");
    await save.turn({ phase: "applied", apply: "taken" });
    assertFocus(save.button(/^Done$/)!, "after the apply");
  });

  test("goes from Start over to the creatures of the new page", async () => {
    const save = await opened(KINDS["a monster"]!);
    await firstRoll(save);
    await save.undone();
    await save.press(save.button(/^Start over/)!);
    await enterOn(save.buttons(/^Start over/).at(-1)!);
    assert.equal(save.page().phase, "setup");
    assertFocus(save.creatures());
  });

  test("stays on a button whose press was refused", async () => {
    const save = await opened(KINDS["a monster"]!);
    await save.change([{ t: "token.update", tokenId: "r1", patch: { actor: { monsterId: null } } }]);
    await save.turn({ states: { "token:r1": { way: "server" } } });
    const roll = save.button(FIRST)!;
    await enterOn(roll);
    assert.match(save.alert() ?? "", /^Type Rook's bonus/);
    assertFocus(roll);
  });
});
