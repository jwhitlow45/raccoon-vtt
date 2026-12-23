import assert from "node:assert/strict";
import { test } from "node:test";
import type { RoomState } from "#shared/model.ts";
import { actor, apply, chance, character, DM, int, P1, pick, rng, room, token } from "#shared/testutil.ts";
import { acknowledged, lifeCardId, lifeMark } from "./lifeAcks.ts";
import { Device } from "./testutil.ts";

/*
 * Random sequences of snapshots, `ev`s with moves and hits, blackouts, the
 * DM's preview, the switch and scene changes, on a fake clock (fresh-eyes
 * announce section 11). Named invariants:
 * - SILENT_SNAPSHOT: a snapshot or a scene change says nothing.
 * - CLOSED: nothing is said while the page is ended or the DM previews.
 * - NO_MOVES: no move while Say token moves is off.
 * - ONCE: every HP line is said at most once, and every line written while all was open is said or counted.
 */

test("the announcer's invariants hold over random play", () => {
  for (let seed = 1; seed <= 60; seed++) {
    const r = rng(seed);
    let s: RoomState = room({ tokens: { a: token("a", { name: "Orc", x: 1, y: 1 }), b: token("b", { name: "Elk", x: 4, y: 4 }) } });
    const dev = new Device(DM);
    dev.snapshot(s);
    let seq = 10;
    let written = 0;
    for (let step = 0; step < 40; step++) {
      const before = dev.room.length;
      const what = pick(r, ["move", "hit", "hit", "snapshot", "preview", "switch", "scene", "wait"] as const);
      const silent = dev.previewing || what === "snapshot" || what === "scene";
      if (what === "move") {
        s = apply(s, { t: "token.move", tokenId: pick(r, ["a", "b"]), x: int(r, 0, 20), y: int(r, 0, 20) }, DM, ++seq);
        dev.ev(s);
      } else if (what === "hit") {
        s = apply(s, { t: "actor.hp", target: { tokenId: pick(r, ["a", "b"]) }, change: { kind: "heal", amount: 1 } }, DM, ++seq);
        if (!dev.previewing) written++;
        dev.ev(s);
      } else if (what === "snapshot") {
        if (chance(r, 0.5)) s = apply(s, { t: "token.move", tokenId: "a", x: int(r, 0, 20), y: 2 }, DM, ++seq);
        dev.snapshot(s);
      } else if (what === "preview") {
        dev.previewing = !dev.previewing;
        dev.poke();
      } else if (what === "switch") {
        dev.sayMoves = !dev.sayMoves;
        dev.poke();
      } else if (what === "scene") {
        dev.sceneId = dev.sceneId === "s1" ? "s2" : "s1";
        dev.snapshot(s);
      } else dev.clock.advance(int(r, 0, 800));
      const said = dev.room.slice(before).filter((t) => t !== "");
      if (silent) assert.deepEqual(said, [], `seed ${seed} step ${step} (${what}): SILENT_SNAPSHOT or CLOSED broke: ${said.join(" | ")}`);
      if (!dev.sayMoves || dev.previewing) dev.clock.advance(700);
      const late = dev.room.slice(before).filter((t) => t !== "");
      if (!dev.sayMoves) assert.ok(!late.some((t) => / moved to | tokens moved\./.test(t)), `seed ${seed} step ${step}: NO_MOVES broke: ${late.join(" | ")}`);
      if (dev.previewing) assert.deepEqual(late, [], `seed ${seed} step ${step}: CLOSED broke`);
    }
    const heals = dev.room.join(" ").split(" regains 1 HP").length - 1;
    const counted = [...dev.room.join(" ").matchAll(/And (\d+) more in the Log\./g)].reduce((n, m) => n + Number(m[1]), 0);
    assert.ok(heals <= written, `seed ${seed}: ONCE broke, ${heals} said of ${written}`);
    assert.equal(heals + counted, written, `seed ${seed}: ONCE broke, a line was lost`);
  }
});

/*
 * The owner's side: Thistle falls, is healed, dies and rises over random
 * snapshots, blackouts and acknowledgments. Named invariants:
 * - OWNER: every alert is Thistle's notice, and her life lines are never read as lines.
 * - EPISODE: a fall is alerted exactly once while the room shows, and one behind a blackout once it lifts, if she is still down.
 * - DARK: nothing is said behind a blackout.
 */
test("the owner's notice speaks once per life episode over random play", () => {
  for (let seed = 1; seed <= 80; seed++) {
    const r = rng(seed);
    let s: RoomState = room({
      characters: { c1: character("c1", { name: "Thistle", ownerIds: ["p1"], actor: actor({ hp: { cur: 5, max: 20, temp: 0 } }) }) },
      tokens: { t1: token("t1", { name: "Thistle", kind: "pc", ownerIds: ["p1"], actor: { ref: "c1" } }) },
    });
    const dev = new Device(P1);
    dev.snapshot(s);
    let seq = 10;
    /** The episode under way: the life it began with, and whether its alert is still owed. */
    let life: string = "alive";
    let owed = false;
    for (let step = 0; step < 50; step++) {
      const before = dev.alert.length;
      const roomBefore = dev.room.length;
      const what = pick(r, ["down", "up", "up", "hit", "snapshot", "blackout", "ok", "trim"] as const);
      const now = s.characters.c1!.actor;
      if (what === "down" || what === "hit") s = apply(s, { t: "actor.hp", target: { characterId: "c1" }, change: { kind: "damage", amount: what === "hit" ? 1 : now.hp.cur } }, DM, ++seq);
      else if (what === "up") s = apply(s, { t: "actor.hp", target: { characterId: "c1" }, change: { kind: "heal", amount: int(r, 1, 6) } }, DM, ++seq);
      else if (what === "blackout") s = apply(s, { t: "view.blackout", blackout: !s.meta.view.blackout }, DM, ++seq);
      else if (what === "trim") s = { ...s, log: [] };
      const next = s.characters.c1!.actor.life;
      if (next !== life) {
        life = next;
        owed = next !== "alive";
      }
      const line = [...s.log].reverse().find((l) => l.data?.type === "life" && l.data.life === life);
      const card = lifeCardId("c1", life as "dying");
      if (what === "ok" && !owed && life !== "alive") dev.ok(card, lifeMark(line?.id ?? null));
      if (what === "snapshot") dev.snapshot(s);
      else dev.ev(s);
      const said = dev.alert.slice(before).filter((t) => t !== "");
      const at = `seed ${seed} step ${step} (${what}, ${life})`;
      if (s.meta.view.blackout) {
        assert.deepEqual([...said, ...dev.room.slice(roomBefore).filter((t) => t !== "")], [], `${at}: DARK broke`);
        continue;
      }
      // Once a fall's line has left the live log, an OK kept for the same life word covers it (D-261222-159).
      if (owed && acknowledged(dev.keys, card, lifeMark(line?.id ?? null))) owed = false;
      assert.equal(said.length, owed ? 1 : 0, `${at}: EPISODE broke: ${said.join(" | ")}`);
      owed = false;
      for (const words of said) assert.ok(words.startsWith(`Thistle is ${life}.`), `${at}: OWNER broke: ${words}`);
      for (const words of dev.room) assert.ok(!/Thistle is (dying|stable|dead|back)/.test(words), `${at}: OWNER broke, read as a line: ${words}`);
    }
  }
});
