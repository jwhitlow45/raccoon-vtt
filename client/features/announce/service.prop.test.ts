import assert from "node:assert/strict";
import { test } from "node:test";
import type { RoomState } from "#shared/model.ts";
import { actor, apply, chance, character, DM, int, P1, pick, reveal, rng, room, scene, token } from "#shared/testutil.ts";
import { acknowledged, lifeCardId, lifeMark } from "./lifeAcks.ts";
import { TOGETHER_MS } from "./service.ts";
import { Device } from "./testutil.ts";

/*
 * Random sequences of snapshots, `ev`s with moves and hits, blackouts, the
 * DM's preview, the switch and scene changes, on a fake clock (fresh-eyes
 * announce section 11). Named invariants:
 * - SILENT_SNAPSHOT: a snapshot or a scene change says nothing.
 * - CLOSED: nothing is said while the page is ended or the DM previews.
 * - NO_MOVES: no move while Say token moves is off.
 * - ONCE: every HP line is said at most once, and every line written while all was open is said or counted, but for one whose snapshot, scene, preview or switch change came within the wait.
 */

test("the announcer's invariants hold over random play", () => {
  for (let seed = 1; seed <= 60; seed++) {
    const r = rng(seed);
    let s: RoomState = room({ tokens: { a: token("a", { name: "Orc", x: 1, y: 1 }), b: token("b", { name: "Elk", x: 4, y: 4 }) } });
    const dev = new Device(DM);
    dev.snapshot(s);
    let seq = 10;
    let written = 0;
    /** When the lines that still wait were written. */
    let owed: number[] = [];
    const passed = () => {
      if (owed.length === 0 || dev.clock.now() < owed[0]! + TOGETHER_MS) return;
      written += owed.length;
      owed = [];
    };
    for (let step = 0; step < 40; step++) {
      const before = dev.room.length;
      const what = pick(r, ["move", "hit", "hit", "snapshot", "preview", "switch", "scene", "wait"] as const);
      const silent = dev.previewing || what === "snapshot" || what === "scene";
      if (what === "move") {
        s = apply(s, { t: "token.move", tokenId: pick(r, ["a", "b"]), x: int(r, 0, 20), y: int(r, 0, 20) }, DM, ++seq);
        dev.ev(s);
      } else if (what === "hit") {
        s = apply(s, { t: "actor.hp", target: { tokenId: pick(r, ["a", "b"]) }, change: { kind: "heal", amount: 1 } }, DM, ++seq);
        if (!dev.previewing) owed.push(dev.clock.now());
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
      if (what === "snapshot" || what === "scene" || what === "preview" || what === "switch") owed = [];
      passed();
      const said = dev.room.slice(before).filter((t) => t !== "");
      if (silent) assert.deepEqual(said, [], `seed ${seed} step ${step} (${what}): SILENT_SNAPSHOT or CLOSED broke: ${said.join(" | ")}`);
      if (!dev.sayMoves || dev.previewing) dev.clock.advance(700);
      passed();
      const late = dev.room.slice(before).filter((t) => t !== "");
      if (!dev.sayMoves) assert.ok(!late.some((t) => / moved to | tokens moved\./.test(t)), `seed ${seed} step ${step}: NO_MOVES broke: ${late.join(" | ")}`);
      if (dev.previewing) assert.deepEqual(late, [], `seed ${seed} step ${step}: CLOSED broke`);
    }
    dev.moment();
    written += owed.length;
    const heals = dev.room.join(" ").split(" healed ").length - 1;
    const counted = [...dev.room.join(" ").matchAll(/And (\d+) more in the Log\./g)].reduce((n, m) => n + Number(m[1]), 0);
    assert.ok(heals <= written, `seed ${seed}: ONCE broke, ${heals} said of ${written}`);
    assert.equal(heals + counted, written, `seed ${seed}: ONCE broke, a line was lost`);
  }
});

/*
 * A player's side of the wait before news is said (D-261222-747): a goblin
 * and an elk are hit and moved in and out of fog, hidden, shown, and their
 * HP is hidden and shown, with blackouts, snapshots, scene changes, the
 * switch and the page's end a few ms apart. Named invariants, each checked
 * at the moment the words are said, against what the device holds then:
 * - HELD: no words name a creature that is not in the player's copy.
 * - NUMBERS: no HP numbers of a creature whose HP the player may not read.
 * - OPEN: nothing is said behind a blackout or once the page ended, and no move with the switch off.
 * - AFTER: nothing is said of what came before a snapshot or a change of scene.
 * - KEPT: what stands in the region, checked after every update and not only as it is said, holds to HELD and NUMBERS too.
 * - GONE: no hit is said whose line the Log lacked at any update since it fell, though its creature is back.
 */
test("the wait before news is said names nothing the player's page no longer holds", () => {
  const seen = { said: 0, lost: 0, kept: 0 };
  for (let seed = 1; seed <= 150; seed++) {
    const r = rng(seed);
    const beast = (id: string, name: string, x: number) => token(id, { name, x, y: 3, visibility: "all", hpVisibility: "exact", actor: { inline: actor({ hp: { cur: 500, max: 500, temp: 0 } }) } });
    let s: RoomState = room({
      scenes: { s1: scene("s1", { fogEnabled: true, bounds: { w: 20, h: 20 } }), s2: scene("s2") },
      tokens: { a: beast("a", "Goblin", 3), b: beast("b", "Elk", 5) },
    });
    reveal(s, "s1", { x: 0, y: 0, w: 10, h: 10 });
    const dev = new Device(P1);
    let at = "";
    let region = "";
    const holds = (text: string, rule: string) => {
      const held = dev.view(s);
      for (const [id, name] of [["a", "Goblin"], ["b", "Elk"]] as const) {
        if (!text.includes(name)) continue;
        assert.ok(held.tokens[id], `${at}: ${rule} broke, HELD: ${text}`);
        if (s.tokens[id]!.hpVisibility !== "exact") assert.doesNotMatch(text, new RegExp(`\\d+ damage to ${name}`), `${at}: ${rule} broke, NUMBERS: ${text}`);
      }
    };
    /** The damage of each hit is its own number, so a line says which hit it is. */
    let hit = 0;
    let settled = 0;
    const fresh = new Set<number>();
    /** The line of each hit, and the hits whose line an update came without. */
    const lines = new Map<number, string>();
    const gone = new Set<number>();
    dev.announcer.listen("room", ({ text }) => {
      region = text;
      if (text === "") return;
      holds(text, "as it was said");
      assert.ok(!s.meta.view.blackout && !dev.ended, `${at}: OPEN broke: ${text}`);
      if (!dev.sayMoves) assert.doesNotMatch(text, /moved/, `${at}: OPEN broke: ${text}`);
      for (const [, n] of text.matchAll(/applied (\d+) damage/g)) {
        assert.ok(Number(n) > settled, `${at}: AFTER broke: ${text}`);
        assert.ok(!gone.has(Number(n)), `${at}: GONE broke: ${text}`);
        fresh.delete(Number(n));
        seen.said++;
      }
    });
    dev.snapshot(s);
    let seq = 10;
    for (let step = 0; step < 60; step++) {
      const id = pick(r, ["a", "b"] as const);
      // What closes the page opens it again soon, so most of the play has something to say.
      const shut = s.meta.view.blackout ? "blackout" : dev.ended ? "end" : s.meta.playerSceneId === "s2" ? "scene" : s.tokens[id]!.visibility === "dm" ? "hide" : s.tokens[id]!.x > 10 ? "fog" : null;
      const what = shut !== null && chance(r, 0.6) ? shut : pick(r, ["hit", "hit", "hit", "move", "fog", "hide", "hp", "blackout", "snapshot", "scene", "switch", "end", "wait", "wait"] as const);
      // Some updates bring two changes at once, as a server tick does.
      if (["fog", "hide", "hp", "move", "blackout"].includes(what) && chance(r, 0.4)) {
        s = apply(s, { t: "actor.hp", target: { tokenId: id }, change: { kind: "damage", amount: ++hit } }, DM, ++seq);
        lines.set(hit, s.log.findLast((l) => l.data?.type === "hp")!.id);
      }
      at = `seed ${seed} step ${step} (${what} ${id})`;
      if (what === "hit") {
        const wasOpen = dev.view(s).tokens[id] !== undefined && !s.meta.view.blackout && !dev.ended && s.tokens[id]!.hpVisibility === "exact";
        s = apply(s, { t: "actor.hp", target: { tokenId: id }, change: { kind: "damage", amount: ++hit } }, DM, ++seq);
        if (wasOpen) fresh.add(hit);
        lines.set(hit, s.log.findLast((l) => l.data?.type === "hp")!.id);
      } else if (what === "move") s = apply(s, { t: "token.move", tokenId: id, x: int(r, 0, 8), y: int(r, 0, 8) }, DM, ++seq);
      else if (what === "fog") s = apply(s, { t: "token.move", tokenId: id, x: s.tokens[id]!.x > 10 ? 4 : 15, y: 4 }, DM, ++seq);
      else if (what === "hide") s = apply(s, { t: "token.update", tokenId: id, patch: { visibility: s.tokens[id]!.visibility === "dm" ? "all" : "dm" } }, DM, ++seq);
      else if (what === "hp") s = apply(s, { t: "token.update", tokenId: id, patch: { hpVisibility: s.tokens[id]!.hpVisibility === "exact" ? "hidden" : "exact" } }, DM, ++seq);
      else if (what === "blackout") s = apply(s, { t: "view.blackout", blackout: !s.meta.view.blackout }, DM, ++seq);
      else if (what === "scene") s = { ...s, meta: { ...s.meta, playerSceneId: s.meta.playerSceneId === "s1" ? "s2" : "s1" } };
      if (what === "snapshot" || what === "scene" || what === "end" || what === "switch") settled = hit;
      const log = new Set(dev.view(s).log.map((l) => l.id));
      for (const [n, id] of lines) if (!log.has(id)) gone.add(n);
      if (what === "snapshot") dev.snapshot(s);
      else if (what === "switch" || what === "end") {
        if (what === "switch") dev.sayMoves = !dev.sayMoves;
        else dev.ended = !dev.ended;
        dev.poke();
      } else if (what === "wait") dev.clock.advance(int(r, 0, 600));
      else dev.ev(s);
      if (region !== "") seen.kept++;
      holds(region, "KEPT");
      dev.clock.advance(int(r, 0, 40));
    }
    dev.settle();
    seen.lost += fresh.size;
  }
  assert.ok(seen.said > 300 && seen.lost > 100 && seen.kept > 300, `the play says or hides too little to show anything: ${JSON.stringify(seen)}`);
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
      dev.moment();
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
