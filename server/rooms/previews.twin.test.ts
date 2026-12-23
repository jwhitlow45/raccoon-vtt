import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { projectState, stableStringify, type ProjectedState } from "#shared/project.ts";
import type { Op, PreviewAudience } from "#shared/protocol.ts";
import { chance, character, imageRef, pick, rng, room, token } from "#shared/testutil.ts";
import { PREVIEW_STALE_MS } from "./ephemeral.ts";
import { AudienceTable, audienceRoom, isCamera, isPlace, met, NEWCOMER, previewRoom, previewTwin, VAULT, Watcher, type PreviewFixture } from "./previewsTesting.ts";

/*
 * Held previews are judged again after every batch while a screen holds
 * one, and a frame past PREVIEW_STALE_MS is dead by the clock alone, which
 * the room's sweep reads (docs/design/design-v1-per-player-vision.md 7.2). Bree is sent the same
 * frames of P1's drag in twins apart only in the DM's work on a scene no
 * player holds.
 */

/** The DM's changes to the vault that re-project every screen, each from the vault as `setup` leaves it. */
const VAULT_CHANGES: { field: string; setup: (f: PreviewFixture) => void; op: Op }[] = [
  { field: "fog", setup: () => undefined, op: { t: "scene.update", sceneId: VAULT, patch: { fogEnabled: true } } as Op },
  { field: "vision", setup: () => undefined, op: { t: "scene.update", sceneId: VAULT, patch: { vision: { on: true, light: "bright" }, fogEnabled: false } } as Op },
  { field: "light", setup: (f) => void (f.state.scenes[VAULT]!.vision = { on: true, light: "bright" }), op: { t: "scene.update", sceneId: VAULT, patch: { vision: { on: true, light: "dark" } } } as Op },
  { field: "per-player sight", setup: (f) => void (f.state.scenes[VAULT]!.vision = { on: true, light: "bright" }), op: { t: "scene.update", sceneId: VAULT, patch: { vision: { on: true, light: "bright", perPlayer: true } } } as Op },
];

describe("a held preview is judged again after every batch (D-261121-068)", () => {
  for (const change of VAULT_CHANGES) {
    test(`P1 drags, the DM locks the creature, and in one twin changes the vault's ${change.field}: Bree's cancel comes in the lock's batch in both`, async (t) => {
      const f = previewRoom();
      change.setup(f);
      const got: unknown[][][] = [];
      for (const hidden of [true, false]) {
        const twin = await previewTwin(t, f);
        twin.frame({ k: "dragStart", tokenId: f.pc, x: 8, y: 3 });
        const marks = [twin.seen().bree];
        await twin.dmOp({ t: "token.update", tokenId: f.pc, patch: { locked: true } } as Op);
        marks.push(twin.seen().bree);
        if (hidden) await twin.dmOp(change.op);
        marks.push(twin.seen().bree);
        got.push(marks);
      }
      assert.deepEqual(got[0], got[1]);
      assert.deepEqual(got[0]![1], [{ k: "dragStart", tokenId: f.pc, x: 8, y: 3 }, { k: "dragCancel", tokenId: f.pc }], "the lock's batch ends the drag");
    });
  }

  test("a drag gone stale, a batch on the vault in one twin, then the sweep and the drag's next frame: dragCancel, dragMove in both, and nothing at the batch", async (t) => {
    const f = previewRoom();
    const got: unknown[][][] = [];
    for (const hidden of [true, false]) {
      const twin = await previewTwin(t, f);
      twin.frame({ k: "dragStart", tokenId: f.pc, x: 8, y: 3 });
      twin.clock.now += PREVIEW_STALE_MS + 1;
      if (hidden) await twin.dmOp(VAULT_CHANGES[0]!.op);
      const marks = [twin.seen().bree];
      twin.sweep();
      twin.frame({ k: "dragMove", tokenId: f.pc, x: 9, y: 3 });
      marks.push(twin.seen().bree);
      got.push(marks);
    }
    assert.deepEqual(got[0], got[1]);
    assert.deepEqual(got[0]![1]!.slice(1), [{ k: "dragCancel", tokenId: f.pc }, { k: "dragMove", tokenId: f.pc, x: 9, y: 3 }]);
  });

  for (const [what, op] of [
    ["locks", { t: "token.update", tokenId: "", patch: { locked: true } }],
    ["hides", { t: "token.update", tokenId: "", patch: { visibility: "dm" } }],
  ] as const) {
    test(`a stale drag is neither judged nor forgotten at a batch or P1's next frame: the DM ${what} the creature, and Bree's cancel waits for the sweep`, async (t) => {
      const f = previewRoom();
      const twin = await previewTwin(t, f);
      twin.frame({ k: "dragStart", tokenId: f.pc, x: 8, y: 3 });
      twin.clock.now += PREVIEW_STALE_MS;
      await twin.dmOp({ ...op, tokenId: f.pc } as Op);
      assert.deepEqual(twin.seen().bree.filter((e) => (e as { k: string }).k === "dragCancel"), [], "nothing at the batch");
      assert.ok(twin.bree.conn.previewsHeld.size > 0 && twin.p1.conn.previewsSent.size > 0, "both sides still hold it");
      twin.frame({ k: "ruler", id: "next", points: [{ x: 2.5, y: 2.5 }] });
      assert.deepEqual(twin.seen().bree.filter((e) => (e as { k: string }).k === "dragCancel"), [], "nothing at P1's next frame");
      twin.sweep();
      assert.deepEqual(twin.seen().bree.filter((e) => (e as { k: string }).k === "dragCancel"), [{ k: "dragCancel", tokenId: f.pc }]);
    });
  }
});

/*
 * The DM's previews of the party and the TV
 * (docs/design/design-v1-audience-previews.md 7), under random play by the
 * DM and two players in random rooms.
 */

const SEEDS = 24;
const STEPS = 60;

/** The text first: a deep comparison of two whole views is slow, and is wanted only to say what differs. */
function same(actual: unknown, expected: unknown, where: string): void {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) assert.deepEqual(actual, expected, where);
}

describe("PV4, a preview of the party or the TV is sent what a real display is", () => {
  const totals = { dark: 0, floors: 0, follows: 0, alone: 0, marked: 0, hidden: 0, sight: 0, shown: 0, frames: 0, live: 0, camera: 0, places: 0, reopened: 0 };

  /** What a player who owns nothing and is asked nothing holds beside the audience's view: the log, and no floors to follow. */
  const asNewcomer = (view: ProjectedState) => {
    const { partyFloors: _follows, ...meta } = view.meta;
    return stableStringify({ ...view, meta, log: [] });
  };

  for (let seed = 1; seed <= SEEDS; seed++) {
    test(`seed ${seed}: the same view, the same changes and the same live frames`, async (t) => {
      const r = rng(seed);
      const table = await AudienceTable.open(t, audienceRoom(r));
      let real = await table.watch("display");
      let previews: Record<PreviewAudience, Watcher> = { party: await table.watch("party"), tv: await table.watch("tv") };
      const check = (where: string) => {
        const all = real.read();
        const sent = all.filter((m) => !isCamera(m));
        totals.camera += all.length - sent.length;
        same(previews.tv.read(), sent, `${where}: what the tv preview was sent`);
        // The party's page is a player's, so it is also taken where a DM sends players alone.
        const party = previews.party.read();
        same(party.filter((m) => !isPlace(m)), sent.filter((m) => !isPlace(m)), `${where}: what the party preview was sent`);
        const alone = party.filter(isPlace).length - sent.filter(isPlace).length;
        assert.ok(alone >= 0, `${where}: a place a display was sent and the party preview was not`);
        totals.places += alone;
        for (const [kind, preview] of Object.entries(previews)) {
          assert.equal(preview.conn.closed, false, `${where}: the ${kind} preview stands`);
          same(preview.view, real.view, `${where}: the ${kind} preview's view`);
        }
        const { view } = previews.party;
        assert.deepEqual(view.log, [], `${where}: no line of the log`);
        const newcomer = projectState(table.state, NEWCOMER, { sceneId: null });
        assert.equal(asNewcomer(view), asNewcomer(JSON.parse(JSON.stringify(newcomer)) as ProjectedState), `${where}: a player who owns nothing holds the same`);
        for (const [what, was] of Object.entries(met(table.state, view))) if (was) totals[what as "dark"]++;
        totals.frames += sent.filter((m) => m.t === "ev").length;
        totals.live += sent.filter((m) => m.t === "eph").length;
      };
      check(`seed ${seed}, as they open`);
      for (let n = 1; n <= STEPS; n++) {
        const what = await table.act(r, n);
        check(`seed ${seed}, step ${n}, ${what}`);
        if (!chance(r, 0.08)) continue;
        // Opened again, each holds what the one it replaces was led to.
        const before = real.view;
        for (const w of [real, previews.party, previews.tv]) table.actor.detach(w.conn);
        previews = { party: await table.watch("party"), tv: await table.watch("tv") };
        real = await table.watch("display");
        assert.equal(stableStringify(previews.party.view), stableStringify(before), `seed ${seed}, step ${n}: opened again`);
        check(`seed ${seed}, step ${n}, opened again`);
        totals.reopened++;
      }
    });
  }

  test("a disguised character reads in both as on a player's page: its token as a stranger, gone while out of sight, and as the character once unmasked", async (t) => {
    const varo = character("varo", { name: "Count Varo", ownerIds: ["p2"], defaultImage: imageRef("true-face") });
    const mask = token("mask", { name: "Count Varo", x: 5, y: 5, actor: { ref: "varo" }, ownerIds: ["p2"], image: imageRef("cloak"), nameHidden: true, publicName: "Hooded figure" });
    const table = await AudienceTable.open(t, room({ characters: { varo }, tokens: { mask } }));
    const pages = { "P1's page": new Watcher(table.p1.conn, table.p1.sent), "the party's view": await table.watch("party"), "the TV's view": await table.watch("tv") };
    const owner = new Watcher(table.p2.conn, table.p2.sent);
    const reads = (w: Watcher) => {
      w.read();
      const seen = w.view.tokens["mask"];
      return seen ? { name: seen.name, plays: "ref" in seen.actor ? seen.actor.ref : null } : null;
    };
    const all = (expected: ReturnType<typeof reads>, when: string) => {
      for (const [where, page] of Object.entries(pages)) assert.deepEqual(reads(page), expected, `${where}, ${when}`);
      const { characters } = pages["P1's page"].view;
      for (const [where, page] of Object.entries(pages)) same(page.view.characters, characters, `${where}, ${when}: the characters`);
      reads(owner);
      assert.equal(owner.view.characters["varo"]!.name, "Count Varo", `its own player's page, ${when}`);
    };
    const update = (patch: Record<string, unknown>) => table.dm.send({ t: "token.update", tokenId: "mask", patch } as Op);
    const stranger = { name: "Hooded figure", plays: null };
    all(stranger, "as they open");
    await update({ visibility: "dm" });
    all(null, "out of sight");
    await update({ visibility: "all" });
    all(stranger, "back in sight");
    await update({ nameHidden: false });
    all({ name: "Count Varo", plays: "varo" }, "unmasked");
  });

  test("the runs met blackouts, floors, per-player sight, marks and hidden creatures many times", () => {
    for (const [what, times] of Object.entries(totals)) assert.ok(times > SEEDS / 2, `${what}: ${times}`);
  });
});

describe("PV5, a preview of the party or the TV is nobody in the room", () => {
  for (let seed = 1; seed <= SEEDS; seed++) {
    test(`seed ${seed}: previews that open and close at random leave the room and everyone's frames as they were`, async (t) => {
      const start = audienceRoom(rng(seed));
      // The same room, players and acts twice, with previews in the first alone.
      const tables = [await AudienceTable.open(t, start), await AudienceTable.open(t, start)] as const;
      const [previewed, plain] = tables;
      const displays = [await previewed.watch("display"), await plain.watch("display")] as const;
      const acts = [rng(seed + 2_000), rng(seed + 2_000)] as const;
      const pace = rng(seed + 1_000);
      const open: Watcher[] = [];
      let opened = 0;
      const sockets = tables.map(({ dm, p1, p2 }, i) => ({ "the DM": dm.sent, P1: p1.sent, P2: p2.sent, "the table display": displays[i]!.sent }) as const);
      const read = new Map<readonly unknown[], number>();
      /**
       * What a socket was sent since the last check, less what two rooms never
       * share: the DM's history ids, which are random, and the room's count,
       * which every snapshot moves on a clock that stands still.
       */
      const news = (frames: readonly { t: string }[]) => {
        const since = frames.slice(read.get(frames) ?? 0);
        read.set(frames, frames.length);
        return since.filter((m) => m.t !== "history").map((m) => ("seq" in m ? { ...m, seq: 0 } : m));
      };
      const check = (where: string) => {
        same(previewed.state.members, plain.state.members, `${where}: the roster`);
        same(previewed.state.log, plain.state.log, `${where}: the log`);
        assert.equal(previewed.db.stored.length, plain.db.stored.length, `${where}: how many ops the room stored`);
        for (const who of ["the DM", "P1", "P2", "the table display"] as const) same(news(sockets[0]![who]), news(sockets[1]![who]), `${where}: what ${who} was sent, who is online among it`);
      };
      check(`seed ${seed}, before any preview`);
      for (let n = 1; n <= STEPS; n++) {
        if (chance(pace, 0.5)) {
          open.push(await previewed.watch(pick(pace, ["party", "tv"] as const)));
          opened++;
          check(`seed ${seed}, step ${n}, as a preview opened`);
        }
        if (open.length > 0 && chance(pace, 0.4)) {
          previewed.actor.detach(open.splice(Math.floor(pace() * open.length), 1)[0]!.conn);
          check(`seed ${seed}, step ${n}, as a preview closed`);
        }
        const [what, other] = [await previewed.act(acts[0], n), await plain.act(acts[1], n)];
        assert.equal(other, what, `seed ${seed}, step ${n}: both rooms take the same act`);
        check(`seed ${seed}, step ${n}, ${what}, with ${open.length} previews open`);
      }
      same(previewed.db.stored, plain.db.stored, `seed ${seed}: the ops the room stored`);
      assert.ok(opened > 10, `${opened} previews opened`);
    });
  }
});
