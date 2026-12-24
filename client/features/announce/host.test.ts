import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { LogEntry, LogEvent, RoomState, Token } from "#shared/model.ts";
import { actor, apply, character, DM, entry, P1, P2, reveal, room, scene, token } from "#shared/testutil.ts";
import { lifeCardId, lifeMark } from "./lifeAcks.ts";
import { Device } from "./testutil.ts";
import { announceNames } from "./words.ts";

/*
 * The announcer's reader over real projected states (fresh-eyes announce
 * section 10): what each device says as the room changes.
 */

const goblin = (overrides: Partial<Token> = {}) => token("g1", { name: "Goblin", x: 3, y: 4, ...overrides });

function withLines(state: RoomState, seq: number, events: LogEvent[]): RoomState {
  const lines: LogEntry[] = events.map((data, i) => ({ id: `${seq}:${i}`, at: "", kind: "event", data }));
  return { ...state, log: [...state.log, ...lines] };
}

function thistle(overrides: Partial<RoomState> = {}, life: "alive" | "dying" | "stable" | "dead" = "alive"): RoomState {
  return room({
    characters: { c1: character("c1", { name: "Thistle", ownerIds: ["p1"], actor: actor({ life, hp: { cur: life === "alive" ? 5 : 0, max: 20, temp: 0 } }) }) },
    tokens: { t1: token("t1", { name: "Thistle", kind: "pc", ownerIds: ["p1"], actor: { ref: "c1" }, x: 5, y: 5 }) },
    ...overrides,
  });
}

function setLife(state: RoomState, life: "alive" | "dying" | "stable" | "dead", seq: number): RoomState {
  const c = state.characters.c1!;
  const next = { ...state, characters: { ...state.characters, c1: { ...c, actor: { ...c.actor, life, hp: { ...c.actor.hp, cur: life === "alive" ? 1 : 0 } } } } };
  return withLines(next, seq, [{ type: "life", characterId: "c1", life }]);
}

test("messages, whispers and their edits are never read aloud from the log, so no line is heard twice", () => {
  const dm = new Device(DM);
  let s = room();
  dm.snapshot(s);
  const said = [
    { t: "log.chat", text: "I rolled a 51" },
    { t: "log.whisper", to: ["p2"], text: "Take the ring" },
    { t: "log.revise", id: "2:0", kind: "chat", text: "I rolled a 15" },
    { t: "log.revise", id: "3:0", kind: "whisper", to: ["p2"], text: "Leave the ring" },
  ] as const;
  said.forEach((op, i) => {
    s = apply(s, structuredClone(op) as never, DM, i + 2);
    dm.ev(s);
    dm.clock.advance(150);
  });
  dm.settle();
  assert.equal(s.log.length, 4);
  assert.deepEqual(dm.room, []);
});

describe("moves", () => {
  test("the DM's goblin, moved three squares by arrows, is said once where it ends, and a snapshot says nothing", () => {
    const dm = new Device(DM);
    let s = room({ tokens: { g1: goblin() } });
    dm.snapshot(s);
    for (let x = 4; x <= 6; x++) {
      s = apply(s, { t: "token.move", tokenId: "g1", x, y: 4 }, DM, x);
      dm.ev(s);
      dm.clock.advance(150);
    }
    dm.settle();
    assert.deepEqual(dm.room, ["Goblin moved to G5."]);
    dm.snapshot(apply(s, { t: "token.move", tokenId: "g1", x: 9, y: 9 }, DM, 9));
    dm.settle();
    assert.deepEqual(dm.room, ["Goblin moved to G5.", ""], "a snapshot was spoken, or left the words of before it");
  });

  test("a size change is no move, and a squeezed Large reads the one cell it stands in", () => {
    const dm = new Device(DM);
    let s = room({ tokens: { g1: goblin({ size: "large" }) } });
    dm.snapshot(s);
    s = apply(s, { t: "token.update", tokenId: "g1", patch: { size: "huge" } }, DM, 2);
    dm.ev(s);
    dm.settle();
    assert.deepEqual(dm.room, []);
    s = apply(s, { t: "token.update", tokenId: "g1", patch: { size: "large" } }, DM, 3);
    s = { ...s, tokens: { g1: { ...s.tokens.g1!, x: 2.5, y: 4.5, squeeze: true } } };
    dm.ev(s);
    dm.settle();
    assert.deepEqual(dm.room, ["Goblin moved to D6."]);
  });

  test("height alone is said as height, and Say token moves off says no move but every HP line", () => {
    const dm = new Device(DM);
    let s = room({ tokens: { g1: goblin() } });
    dm.snapshot(s);
    s = apply(s, { t: "token.move", tokenId: "g1", x: 3, y: 4, elevation: 10 }, DM, 2);
    dm.ev(s);
    dm.settle();
    assert.deepEqual(dm.room, ["Goblin is now 10 ft up."]);
    dm.sayMoves = false;
    dm.poke();
    s = apply(s, { t: "token.move", tokenId: "g1", x: 8, y: 4 }, DM, 3);
    s = apply(s, { t: "actor.hp", target: { tokenId: "g1" }, change: { kind: "damage", amount: 2 } }, DM, 4);
    dm.ev(s);
    dm.settle();
    assert.equal(dm.room.length, 3);
    assert.match(dm.room[2]!, /^The DM applied 2 damage to Goblin/);
  });

  test("a climb or a landing within half a second of a move says where the move ended, once, with the height", () => {
    const dm = new Device(DM);
    let s = room({ tokens: { g1: goblin() } });
    dm.snapshot(s);
    const go = (x: number, elevation: number, seq: number) => {
      s = apply(s, { t: "token.move", tokenId: "g1", x, y: 4, elevation }, DM, seq);
      dm.ev(s);
      dm.clock.advance(200);
    };
    go(4, 0, 2);
    go(5, 0, 3);
    go(5, 10, 4);
    go(5, 20, 5);
    dm.settle();
    assert.deepEqual(dm.room, ["Goblin moved to F5, 20 ft up."]);
    go(5, 10, 6);
    go(5, 0, 7);
    dm.settle();
    assert.deepEqual(dm.room.slice(1), ["Goblin is back on the ground."], "a height change on its own names no cell");
  });

  test("players moved to a new scene hear nothing of it", () => {
    const p = new Device(P1);
    let s = room({ tokens: { g1: goblin({ visibility: "all" }), g2: token("g2", { sceneId: "s2", x: 1, y: 1 }) } });
    p.snapshot(s);
    s = { ...s, meta: { ...s.meta, playerSceneId: "s2" } };
    p.ev(s);
    p.settle();
    assert.deepEqual(p.room, []);
  });
});

describe("appearing", () => {
  test("a goblin that walks out of fog into a player's view says nothing, nor does one placed", () => {
    const p = new Device(P1);
    let s = room({ scenes: { s1: scene("s1", { fogEnabled: true, bounds: { w: 20, h: 20 } }) }, tokens: { g1: goblin({ x: 15, y: 15 }) } });
    reveal(s, "s1", { x: 0, y: 0, w: 10, h: 10 });
    p.snapshot(s);
    assert.equal(p.view(s).tokens.g1, undefined, "the goblin in fog reached the player, so this case shows nothing");
    s = apply(s, { t: "token.move", tokenId: "g1", x: 4, y: 4 }, DM, 2);
    assert.ok(p.view(s).tokens.g1, "the goblin stayed in fog, so this case shows nothing");
    p.ev(s);
    s = apply(s, { t: "token.create", token: token("g2", { name: "Orc", x: 2, y: 2 }) } as never, DM, 3);
    p.ev(s);
    p.settle();
    assert.deepEqual(p.room, []);
  });
});

describe("leaving", () => {
  const lit = () => {
    const s = room({ scenes: { s1: scene("s1", { fogEnabled: true, bounds: { w: 20, h: 20 } }) }, tokens: { g1: goblin() } });
    reveal(s, "s1", { x: 0, y: 0, w: 10, h: 10 });
    return s;
  };
  const to = (s: RoomState, x: number, y: number, seq: number) => apply(s, { t: "token.move", tokenId: "g1", x, y }, DM, seq);

  test("a goblin that moves and is gone from the player's view before the move is said is not said", () => {
    for (const gone of ["fog", "hidden"] as const) {
      const p = new Device(P1);
      let s = lit();
      p.snapshot(s);
      s = to(s, 5, 5, 2);
      p.ev(s);
      p.clock.advance(100);
      s = gone === "fog" ? to(s, 15, 15, 3) : apply(s, { t: "token.update", tokenId: "g1", patch: { visibility: "dm" } }, DM, 3);
      assert.equal(p.view(s).tokens.g1, undefined, `${gone}: the goblin is still in the player's copy, so this case shows nothing`);
      p.ev(s);
      p.settle();
      assert.deepEqual(p.room, [], gone);
    }
  });

  test("one that comes back elsewhere says only the moves made in view after that, its old cell included", () => {
    const p = new Device(P1);
    let s = lit();
    p.snapshot(s);
    for (const [i, [x, y]] of ([[5, 5], [15, 15], [7, 7]] as const).entries()) {
      s = to(s, x, y, 2 + i);
      p.ev(s);
      p.clock.advance(100);
    }
    p.settle();
    assert.deepEqual(p.room, []);
    s = to(s, 3, 4, 9);
    p.ev(s);
    p.settle();
    assert.deepEqual(p.room, ["Goblin moved to D5."], "the move back to where it was first seen was lost");
  });
});

describe("HP and life lines", () => {
  test("the names lines are read with say who reads them, so a source out of a player's view stays out", () => {
    const p = new Device(P1);
    const names = announceNames(p.view(room()), P1, new Map());
    assert.deepEqual((names as { viewer?: unknown }).viewer, { memberId: P1.memberId, role: "player" });
  });

  test("damage is said as the Log reads it, on the DM's device and a player's", () => {
    const dm = new Device(DM);
    const p = new Device(P1);
    let s = room({ tokens: { g1: goblin({ hpVisibility: "exact", actor: { inline: actor({ hp: { cur: 10, max: 10, temp: 0 } }) } }) } });
    dm.snapshot(s);
    p.snapshot(s);
    s = apply(s, { t: "actor.hp", target: { tokenId: "g1" }, change: { kind: "damage", amount: 7 } }, DM, 2);
    dm.ev(s);
    p.ev(s);
    assert.deepEqual(dm.room, [], "the line was said before its moment was over");
    dm.moment();
    p.moment();
    assert.deepEqual(dm.room, ["The DM applied 7 damage to Goblin, 3/10 left."]);
    assert.deepEqual(p.room, ["The DM applied 7 damage to Goblin, 3/10 left."]);
  });

  test("a hit from a hidden creature names it on the DM's device, and who applied it on a player's", () => {
    const dm = new Device(DM);
    const p = new Device(P1);
    let s = thistle();
    s = { ...s, tokens: { ...s.tokens, g1: goblin({ visibility: "dm" }) } };
    dm.snapshot(s);
    p.snapshot(s);
    s = apply(s, { t: "actor.outcome", plan: "plan-1", targets: [{ target: { characterId: "c1" }, amount: 2 }], origin: { tokenId: "g1" } }, DM, 2);
    dm.ev(s);
    p.ev(s);
    dm.moment();
    p.moment();
    assert.deepEqual(dm.room, ["Thistle takes 2 damage from Goblin, 3/20 left."]);
    assert.deepEqual(p.room, ["The DM applied 2 damage to Thistle, 3/20 left."]);
  });

  test("a hit from a disguised character is said by the name its token shows a player, and by its own to the DM", () => {
    const dm = new Device(DM);
    const p = new Device(P1);
    let s = thistle();
    s = {
      ...s,
      characters: { ...s.characters, strahd: character("strahd", { name: "Count Strahd", ownerIds: [] }) },
      tokens: { ...s.tokens, npc: token("npc", { name: "Count Strahd", nameHidden: true, publicName: "Hooded Stranger", actor: { ref: "strahd" }, x: 3, y: 4 }) },
    };
    dm.snapshot(s);
    p.snapshot(s);
    s = apply(s, { t: "actor.outcome", plan: "plan-1", targets: [{ target: { characterId: "c1" }, amount: 2 }], origin: { tokenId: "npc" } }, DM, 2);
    dm.ev(s);
    p.ev(s);
    dm.moment();
    p.moment();
    assert.deepEqual(dm.room, ["Thistle takes 2 damage from Count Strahd, 3/20 left."]);
    assert.deepEqual(p.room, ["Thistle takes 2 damage from Hooded Stranger, 3/20 left."]);
  });

  test("a goblin that dies is one line ending (Dead)", () => {
    const dm = new Device(DM);
    let s = room({ tokens: { g1: goblin({ actor: { inline: actor({ hp: { cur: 3, max: 10, temp: 0 } }) } }) } });
    dm.snapshot(s);
    s = apply(s, { t: "actor.hp", target: { tokenId: "g1" }, change: { kind: "damage", amount: 3 } }, DM, 2);
    assert.ok(s.log.some((l) => l.data?.type === "life"), "the op wrote no life line, so this case shows nothing");
    dm.ev(s);
    dm.moment();
    assert.deepEqual(dm.room, ["The DM applied 3 damage to Goblin, 0/10 left (Dead)."]);
  });

  test("a reconnect after hits and moves says nothing", () => {
    const dm = new Device(DM);
    let s = room({ tokens: { g1: goblin() } });
    dm.snapshot(s);
    for (let i = 0; i < 5; i++) s = apply(s, { t: "actor.hp", target: { tokenId: "g1" }, change: { kind: "damage", amount: 1 } }, DM, 10 + i);
    for (let i = 0; i < 20; i++) s = apply(s, { t: "token.move", tokenId: "g1", x: 4 + (i % 7), y: 4 }, DM, 20 + i);
    dm.snapshot(s);
    dm.settle();
    assert.deepEqual(dm.room, []);
  });

  test("an own Undo's op lines are its toast's, and a move in the same batch is said", () => {
    const dm = new Device(DM);
    let s = room({ tokens: { g1: goblin(), g2: token("g2", { name: "Orc", x: 1, y: 1 }) } });
    dm.snapshot(s);
    s = withLines(s, 7, [{ type: "correction", from: "undo", scope: "play", label: "damage to Goblin" }, { type: "hp", tokenId: "g1", change: "heal", amount: 3 }]);
    s = apply(s, { t: "token.move", tokenId: "g2", x: 2, y: 1 }, DM, 8);
    dm.ev(s, [7]);
    dm.settle();
    assert.deepEqual(dm.room, ["Orc moved to C2."]);
  });
});

describe("news that waits for its moment", () => {
  const hit = (s: RoomState, seq: number) => apply(s, { t: "actor.hp", target: { tokenId: "g1" }, change: { kind: "damage", amount: 7 } }, DM, seq);
  const lit = () => {
    const s = room({ scenes: { s1: scene("s1", { fogEnabled: true, bounds: { w: 20, h: 20 } }) }, tokens: { g1: goblin({ hpVisibility: "exact", actor: { inline: actor({ hp: { cur: 10, max: 10, temp: 0 } }) } }) } });
    reveal(s, "s1", { x: 0, y: 0, w: 10, h: 10 });
    return s;
  };

  test("a hit is not said once its goblin went into fog, was hidden, or a blackout, a scene change or a snapshot came first", () => {
    const after: Record<string, (s: RoomState, p: Device) => void> = {
      nothing: () => {},
      fog: (s, p) => p.ev(apply(s, { t: "token.move", tokenId: "g1", x: 15, y: 15 }, DM, 3)),
      hidden: (s, p) => p.ev(apply(s, { t: "token.update", tokenId: "g1", patch: { visibility: "dm" } }, DM, 3)),
      blackout: (s, p) => p.ev(apply(s, { t: "view.blackout", blackout: true }, DM, 3)),
      scene: (s, p) => p.ev({ ...s, meta: { ...s.meta, playerSceneId: "s2" } }),
      snapshot: (s, p) => p.snapshot(s),
    };
    for (const [what, then] of Object.entries(after)) {
      const p = new Device(P1);
      let s = lit();
      p.snapshot(s);
      s = hit(s, 2);
      p.ev(s);
      p.clock.advance(20);
      then(s, p);
      p.settle();
      assert.deepEqual(p.room.filter((t) => t !== ""), what === "nothing" ? ["The DM applied 7 damage to Goblin, 3/10 left."] : [], what);
    }
  });

  test("a hit whose goblin is hidden or fogged and back again within the wait is not said, nor offered again if it was just said", () => {
    for (const how of ["hidden", "fog"] as const) {
      for (const said of [false, true]) {
        const p = new Device(P1);
        let s = lit();
        p.snapshot(s);
        s = hit(s, 2);
        p.ev(s);
        if (said) p.moment();
        else p.clock.advance(10);
        assert.equal(p.announcer.again(), said ? "The DM applied 7 damage to Goblin, 3/10 left." : "");
        for (const [gone, seq] of [[true, 3], [false, 4]] as const) {
          s = how === "fog" ? apply(s, { t: "token.move", tokenId: "g1", x: gone ? 15 : 3, y: 4 }, DM, seq) : apply(s, { t: "token.update", tokenId: "g1", patch: { visibility: gone ? "dm" : "all" } }, DM, seq);
          p.ev(s);
          p.clock.advance(10);
        }
        assert.ok(p.view(s).log.some((l) => l.data?.type === "hp"), "the hit did not come back to the Log, so this case shows nothing");
        p.settle();
        // Words already said leave the region with the creature, and nothing is said again.
        assert.deepEqual(p.room, said ? ["The DM applied 7 damage to Goblin, 3/10 left.", ""] : [], how);
        assert.equal(p.announcer.again(), "", how);
      }
    }
  });

  test("what was said leaves the player's region as soon as part of it goes: a creature hidden or fogged beside others, its HP or its name hidden, and none of the rest is read out again", () => {
    const orc = goblin({ id: "g2", name: "Orc", x: 2, y: 2, hpVisibility: "exact", actor: { inline: actor({ hp: { cur: 20, max: 20, temp: 0 } }) } });
    const update = (patch: object) => (s: RoomState) => apply(s, { t: "token.update", tokenId: "g1", patch } as never, DM, 9);
    const ways: Record<string, [(s: RoomState) => RoomState, boolean]> = {
      hidden: [update({ visibility: "dm" }), true],
      fogged: [(s) => apply(s, { t: "token.move", tokenId: "g1", x: 15, y: 15 }, DM, 9), true],
      "HP hidden": [update({ hpVisibility: "hidden" }), true],
      "name hidden": [update({ nameHidden: true, publicName: "Shape" }), true],
      "the DM's own note": [update({ locked: true }), false],
    };
    for (const [how, [then, goes]] of Object.entries(ways)) {
      const p = new Device(P1);
      let s = lit();
      s = { ...s, tokens: { ...s.tokens, g2: orc } };
      p.snapshot(s);
      s = hit(s, 2);
      s = apply(s, { t: "actor.hp", target: { tokenId: "g2" }, change: { kind: "damage", amount: 4 } }, DM, 3);
      p.ev(s);
      p.moment();
      assert.deepEqual(p.room, ["The DM applied 7 damage to Goblin, 3/10 left. The DM applied 4 damage to Orc, 16/20 left."], how);
      p.ev(then(s));
      p.settle();
      assert.deepEqual(p.room.slice(1), goes ? [""] : [], how);
      assert.equal(p.announcer.again() === "", goes, how);
    }
  });

  test("a move names its creature as the player's page does when it is said, and leaves the region once the DM hides the name", () => {
    const hide = (s: RoomState) => apply(s, { t: "token.update", tokenId: "g1", patch: { nameHidden: true, publicName: "Shape" } } as never, DM, 4);
    for (const elevation of [undefined, 10]) {
      const walk = (s: RoomState) => apply(s, { t: "token.move", tokenId: "g1", x: 3, y: 5 }, DM, 2);
      const climb = (s: RoomState) => (elevation === undefined ? s : apply(s, { t: "token.move", tokenId: "g1", x: 3, y: 5, elevation }, DM, 3));
      const during = new Device(P1);
      let s = lit();
      during.snapshot(s);
      s = walk(s);
      during.ev(s);
      s = climb(s);
      during.ev(s);
      during.ev(hide(s));
      during.settle();
      assert.equal(during.room.length, 1);
      assert.match(during.room[0]!, elevation === undefined ? /^Shape moved to D6\.$/ : /^Shape moved to D6, 10 ft up\.$/);
      const after = new Device(P1);
      after.snapshot(lit());
      after.ev(s);
      after.settle();
      assert.match(after.room[0]!, /^Goblin moved to D6/);
      after.ev(hide(s));
      after.settle();
      assert.deepEqual(after.room.slice(1), [""]);
    }
  });

  test("a creature that only rises is said with the name the player's page shows when it is said", () => {
    const p = new Device(P1);
    let s = lit();
    p.snapshot(s);
    s = apply(s, { t: "token.move", tokenId: "g1", x: 3, y: 4, elevation: 10 }, DM, 2);
    p.ev(s);
    p.ev(apply(s, { t: "token.update", tokenId: "g1", patch: { nameHidden: true, publicName: "Shape" } } as never, DM, 3));
    p.settle();
    assert.deepEqual(p.room, ["Shape is now 10 ft up."]);
  });

  test("a hit whose HP the DM hides meanwhile is said without its numbers", () => {
    const p = new Device(P1);
    let s = lit();
    p.snapshot(s);
    s = hit(s, 2);
    p.ev(s);
    p.ev(apply(s, { t: "token.update", tokenId: "g1", patch: { hpVisibility: "hidden" } }, DM, 3));
    p.settle();
    assert.equal(p.room.length, 1);
    assert.doesNotMatch(p.room[0]!, /\d/);
  });
});

describe("news from before", () => {
  test("a goblin that comes back into view after a reload brings its old hits to the Log and none to the ear", () => {
    const p = new Device(P1);
    let s = room({ scenes: { s1: scene("s1", { fogEnabled: true, bounds: { w: 20, h: 20 } }) }, tokens: { g1: goblin() } });
    reveal(s, "s1", { x: 0, y: 0, w: 10, h: 10 });
    s = apply(s, { t: "actor.hp", target: { tokenId: "g1" }, change: { kind: "damage", amount: 7 } }, DM, 2);
    s = apply(s, { t: "token.move", tokenId: "g1", x: 15, y: 15 }, DM, 3);
    p.snapshot(s);
    s = apply(s, { t: "token.move", tokenId: "g1", x: 4, y: 4 }, DM, 4);
    assert.ok(p.view(s).log.some((l) => l.data?.type === "hp"), "the hit is not in the player's Log, so this case shows nothing");
    p.ev(s);
    p.settle();
    assert.deepEqual(p.room, []);
  });
});

describe("hits a player's page never showed", () => {
  const start = () => {
    const s = room({ scenes: { s1: scene("s1", { fogEnabled: true, bounds: { w: 20, h: 20 } }) }, tokens: { g1: goblin({ hpVisibility: "exact" }) } });
    reveal(s, "s1", { x: 0, y: 0, w: 10, h: 10 });
    return s;
  };
  const hit = (s: RoomState, amount: number, seq: number) => apply(s, { t: "actor.hp", target: { tokenId: "g1" }, change: { kind: "damage", amount } }, DM, seq);
  const away = {
    fog: (s: RoomState, gone: boolean, seq: number) => apply(s, { t: "token.move", tokenId: "g1", x: gone ? 15 : 4, y: 4 }, DM, seq),
    hidden: (s: RoomState, gone: boolean, seq: number) => apply(s, { t: "token.update", tokenId: "g1", patch: { visibility: gone ? "dm" : "all" } }, DM, seq),
  };

  for (const how of ["fog", "hidden"] as const) {
    for (const when of ["in the batch that took it away", "while it was out of sight"] as const) {
      test(`${how}: a hit ${when} is no news once the goblin is back, and the next hit is`, () => {
        const p = new Device(P1);
        let s = start();
        p.snapshot(s);
        if (when === "while it was out of sight") {
          s = away[how](s, true, 2);
          p.ev(s);
          s = hit(s, 1, 3);
        } else s = away[how](hit(s, 1, 2), true, 3);
        assert.equal(p.view(s).tokens.g1, undefined, "the goblin is still in the player's copy, so this case shows nothing");
        p.ev(s);
        p.settle();
        s = away[how](s, false, 4);
        p.ev(s);
        // The Log itself brings back a hit the player could see as it fell.
        assert.equal(p.view(s).log.some((l) => l.data?.type === "hp"), when === "in the batch that took it away");
        p.settle();
        assert.deepEqual(p.room, []);
        s = hit(s, 2, 5);
        p.ev(s);
        p.settle();
        assert.equal(p.room.length, 1);
        assert.match(p.room[0]!, /^The DM applied 2 damage to Goblin/);
      });
    }
  }
});

describe("the life notice", () => {
  test("dying, with a row in the encounter, speaks once, assertively, to the owner alone", () => {
    const owner = new Device(P1);
    const other = new Device(P2);
    const encounter = { ...room().encounter, entries: [entry("e1", { characterId: "c1" })], round: 1, activeEntryId: null } as unknown as RoomState["encounter"];
    let s = thistle({ encounter });
    owner.snapshot(s);
    other.snapshot(s);
    s = setLife(s, "dying", 5);
    owner.ev(s);
    other.ev(s);
    owner.ev(s);
    owner.moment();
    other.moment();
    assert.deepEqual(owner.alert, ["Thistle is dying. Thistle has 0 HP and is unconscious. You roll a death save at the start of each of Thistle's turns. Healing brings Thistle back."]);
    assert.deepEqual(owner.room, [], "the owner heard their own life line as well as the notice");
    assert.deepEqual(other.alert, []);
    assert.deepEqual(other.room, ["Thistle is dying."]);
  });

  test("without a row the death save sentence goes, and dying, healed, dying again is two notices and one toast", () => {
    const owner = new Device(P1);
    let s = thistle();
    owner.snapshot(s);
    s = setLife(s, "dying", 2);
    owner.ev(s);
    s = setLife(s, "alive", 3);
    owner.ev(s);
    s = setLife(s, "dying", 4);
    owner.ev(s);
    const dying = "Thistle is dying. Thistle has 0 HP and is unconscious. Healing brings Thistle back.";
    assert.deepEqual(owner.alert, [dying, dying]);
    assert.deepEqual(owner.toasts, ["Thistle is back on their feet."]);
  });

  test("healed and down again inside one batch is a new fall: its notice speaks, no toast says she is up, and the HP lines keep both", () => {
    for (const acked of [false, true]) {
      const owner = new Device(P1);
      let s = apply(thistle(), { t: "actor.hp", target: { characterId: "c1" }, change: { kind: "damage", amount: 5 } }, DM, 2);
      owner.snapshot(s);
      assert.equal(owner.alert.length, 1);
      if (acked) owner.ok(lifeCardId("c1", "dying"), lifeMark(s.log.findLast((l) => l.data?.type === "life")!.id));
      s = apply(s, { t: "actor.hp", target: { characterId: "c1" }, change: { kind: "heal", amount: 5 } }, DM, 3);
      s = apply(s, { t: "actor.hp", target: { characterId: "c1" }, change: { kind: "damage", amount: 5 } }, DM, 4);
      assert.equal(s.characters.c1!.actor.life, "dying");
      owner.ev(s);
      owner.moment();
      assert.equal(owner.alert.length, 2, "the new fall was silent");
      assert.deepEqual(owner.toasts, []);
      assert.match(owner.room.join(" "), /healed Thistle for 5 HP.*applied 5 damage to Thistle/);
      owner.ev(s);
      owner.snapshot(s);
      owner.snapshot({ ...s, log: [] });
      owner.moment();
      assert.equal(owner.alert.length, 2, "one fall spoke twice");
    }
  });

  test("down and up again inside one batch is one toast and no notice", () => {
    const owner = new Device(P1);
    let s = setLife(thistle(), "dying", 2);
    owner.snapshot(s);
    for (const [life, seq] of [["alive", 3], ["dying", 4], ["alive", 5]] as const) s = setLife(s, life, seq);
    owner.ev(s);
    owner.moment();
    assert.equal(owner.alert.length, 1);
    assert.deepEqual(owner.toasts, ["Thistle is back on their feet."]);
  });

  test("a new fall in the commit that lifts a blackout speaks, and so does one a reconnect brings", () => {
    for (const how of ["blackout", "snapshot"] as const) {
      const owner = new Device(P1);
      let s = setLife(thistle(), "dying", 2);
      owner.snapshot(s);
      const dark = (on: boolean) => ({ ...s, meta: { ...s.meta, view: { ...s.meta.view, blackout: on } } });
      if (how === "blackout") owner.ev(dark(true));
      s = setLife(setLife(s, "alive", 3), "dying", 4);
      if (how === "blackout") owner.ev(dark(false));
      else owner.snapshot(s);
      assert.equal(owner.alert.filter((t) => t !== "").length, 2, how);
      assert.deepEqual(owner.toasts, [], how);
    }
  });

  test("a notice the device acknowledged stays quiet, through a resync too, and an unacknowledged one speaks once on the first draw", () => {
    const owner = new Device(P1);
    let s = setLife(thistle(), "dying", 2);
    owner.snapshot(s);
    assert.equal(owner.alert.length, 1, "an unacknowledged notice did not speak when it first drew");
    owner.snapshot(s);
    assert.equal(owner.alert.length, 1, "a resync spoke the notice again");
    const later = new Device(P1);
    later.ok(lifeCardId("c1", "dying"), lifeMark("2:0"));
    later.snapshot(s);
    assert.deepEqual(later.alert, []);
    // The line leaves the live ring: the mark turns to state, which any kept mark covers.
    s = { ...s, log: [] };
    later.snapshot(s);
    owner.snapshot(s);
    assert.deepEqual(later.alert, []);
    assert.equal(owner.alert.length, 1, "the mark turning to state began a new episode");
  });

  test("a blackout holds the notice until it lifts", () => {
    const owner = new Device(P1);
    let s = thistle();
    owner.snapshot(s);
    s = { ...s, meta: { ...s.meta, view: { ...s.meta.view, blackout: true } } };
    owner.ev(s);
    s = setLife(s, "dead", 3);
    owner.ev(s);
    owner.moment();
    assert.deepEqual(owner.alert.filter((t) => t !== ""), []);
    s = { ...s, meta: { ...s.meta, view: { ...s.meta.view, blackout: false } } };
    owner.ev(s);
    owner.moment();
    assert.deepEqual(owner.alert.filter((t) => t !== ""), ["Thistle is dead. Talk with your DM about what happens next."]);
    assert.deepEqual(owner.room.filter((t) => t !== ""), [], "the life line behind the blackout was said after it");
  });
});

describe("the Death save card's overlap", () => {
  function onTurn(outcome: "regain" | "success" | null): RoomState {
    const c = character("c1", { name: "Thistle", ownerIds: ["p1"], actor: actor({ life: "dying", hp: { cur: 0, max: 20, temp: 0 }, turnRecord: { id: 40, entryId: "e1", round: 1, hp: 0, life: "dying", ...(outcome ? { settled: { deathSave: { state: "done", total: 20, outcome } } } : {}) } }) });
    return room({ characters: { c1: c }, tokens: { t1: token("t1", { name: "Thistle", kind: "pc", ownerIds: ["p1"], actor: { ref: "c1" } }) } });
  }

  function natural20(dev: Device, shown: boolean): void {
    let s = onTurn(null);
    dev.shown = shown ? [{ id: "c:c1|40|deathSave", record: 40, target: { characterId: "c1" } }] : [];
    dev.snapshot(s);
    s = withLines(onTurn("regain"), 41, [
      { type: "dice", by: "p1", to: "all", rolls: [{ label: "Death save", characterId: "c1", total: 20, dice: [] } as never] },
      { type: "hp", characterId: "c1", change: "heal", amount: 1, left: { cur: 1, max: 20, temp: 0 } },
      { type: "life", characterId: "c1", life: "alive" },
    ]);
    const c = s.characters.c1!;
    s = { ...s, characters: { c1: { ...c, actor: { ...c.actor, life: "alive", hp: { cur: 1, max: 20, temp: 0 } } } } };
    dev.ev(s);
    dev.moment();
  }

  test("a natural 20 on an open card says no HP line and no back on its feet, on the owner's device and the DM's", () => {
    const owner = new Device(P1);
    const dm = new Device(DM);
    natural20(owner, true);
    natural20(dm, true);
    assert.deepEqual(owner.room, []);
    assert.deepEqual(owner.toasts, []);
    assert.deepEqual(dm.room, []);
  });

  test("the same roll with the card folded says the HP line, and the owner gets the toast", () => {
    const owner = new Device(P1);
    const dm = new Device(DM);
    natural20(owner, false);
    natural20(dm, false);
    assert.equal(owner.room.length, 1);
    assert.match(owner.room[0]!, /^Thistle regains 1 HP/);
    assert.deepEqual(owner.toasts, ["Thistle is back on their feet."]);
    assert.equal(dm.room.length, 1);
    assert.match(dm.room[0]!, /Thistle regains 1 HP.*Thistle is back on their feet\./);
  });
});

describe("gates", () => {
  test("a DM previewing a player hears nothing of a hidden goblin's move or hit, and nothing replays on exit", () => {
    const dm = new Device(DM);
    let s = room({ tokens: { g1: goblin({ visibility: "dm" }) } });
    dm.snapshot(s);
    dm.previewing = true;
    dm.poke();
    s = apply(s, { t: "token.move", tokenId: "g1", x: 9, y: 9 }, DM, 2);
    s = apply(s, { t: "actor.hp", target: { tokenId: "g1" }, change: { kind: "damage", amount: 2 } }, DM, 3);
    dm.ev(s);
    dm.settle();
    dm.previewing = false;
    dm.poke();
    dm.settle();
    assert.deepEqual(dm.room.filter((t) => t !== ""), []);
  });

  test("with no scene yet, lines and the notice speak and moves do not", () => {
    const owner = new Device(P1);
    let s = thistle({ meta: { ...room().meta, playerSceneId: null } });
    owner.snapshot(s);
    s = apply(s, { t: "token.move", tokenId: "t1", x: 9, y: 9 }, DM, 2);
    s = setLife(s, "dying", 3);
    owner.ev(s);
    owner.settle();
    assert.equal(owner.alert.length, 1);
    assert.deepEqual(owner.room, []);
  });

  test("an ended page says nothing", () => {
    const dm = new Device(DM);
    let s = room({ tokens: { g1: goblin() } });
    dm.snapshot(s);
    dm.ended = true;
    s = apply(s, { t: "actor.hp", target: { tokenId: "g1" }, change: { kind: "damage", amount: 2 } }, DM, 3);
    dm.ev(s);
    dm.moment();
    assert.deepEqual(dm.room.filter((t) => t !== ""), []);
  });
});

describe("positions on hexes and floors", () => {
  test("a creature on another floor of the scene is said with that floor's name, not the scene's", () => {
    const floor = (id: string, level: number, name: string) => scene(id, { name: "Tower", floor: { of: "s1", level, name, height: 10 } });
    const dm = new Device(DM);
    let s = room({ scenes: { s1: floor("s1", 0, "Ground floor"), s2: floor("s2", 1, "Upper floor") }, tokens: { g1: goblin({ sceneId: "s2" }) } });
    dm.snapshot(s);
    s = apply(s, { t: "token.move", tokenId: "g1", x: 6, y: 4 }, DM, 2);
    dm.ev(s);
    dm.settle();
    assert.deepEqual(dm.room, ["Goblin moved to G5 on Upper floor."]);
  });

  test("a hex scene names the reference hex", () => {
    const dm = new Device(DM);
    let s = room({ scenes: { s1: scene("s1", { gridShape: "hexRows" as never, bounds: { w: 24, h: 16 } }) }, tokens: { g1: goblin() } });
    dm.snapshot(s);
    s = apply(s, { t: "token.move", tokenId: "g1", x: 6, y: 4 }, DM, 2);
    dm.ev(s);
    dm.settle();
    assert.equal(dm.room.length, 1);
    assert.match(dm.room[0]!, /^Goblin moved to [A-Z]+\d+\.$/);
  });
});
