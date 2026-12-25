import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import fc from "fast-check";
import { uuidv7 } from "#shared/ids.ts";
import { sameImage, withoutModel } from "#shared/imageRef.ts";
import type { ImageRef, ModelRef, RoomState } from "#shared/model.ts";
import { partysCharacter } from "#shared/players.ts";
import { projectState } from "#shared/project.ts";
import type { ClientOp } from "#shared/protocol.ts";
import { token } from "#shared/testutil.ts";
import { scopeActor, scopeFixture, type ScopeClient } from "../../../server/rooms/undoScopeTesting.ts";
import { characterPictureOps } from "./characterPicture.ts";
import { characterRenameOps, tokenRenameOps } from "./characterRename.ts";
import { duplicateToken } from "./factory.ts";
import { pendingTokens } from "./placeInputs.ts";

/**
 * When a page's name or picture lands on a token (server/rooms/pageCopies.ts),
 * and who sees a new token of the character (shared/players.ts placedToken)
 * or one that comes back (server/rooms/undo.ts placedBack), over random
 * orders of what two DMs and the character's player send. Each works from
 * the room as their device last showed it, however old, and the parts of
 * their changes arrive between each other's. A slow model that reads every
 * state the room has had says what each part may do.
 */

const NAMES = ["Bree", "Rose", "Bryn", "Decoy"] as const;
const model = (assetId: string): ModelRef => ({ assetId, side: 1, anchorY: 0.9, boxes: Array.from({ length: 8 }, () => [20, 10, 80, 95] as [number, number, number, number]) });
const [M1, M2] = [model(uuidv7()), model(uuidv7())];
const [P1, P2] = [{ icon: "lorc/cowled", color: "#ffffff" }, { icon: "lorc/wolf-head", color: "#ffffff" }] as const;
const PICTURES: readonly (ImageRef | null)[] = [null, P1, { ...P1, color: "#aa0000" }, P2, { ...P1, model: M1 }, { ...P1, model: M2 }, { ...P2, model: M2 }];

type Who = 0 | 1 | 2;
type Act =
  | { k: "look"; who: Who }
  | { k: "send"; who: Who }
  | { k: "page name" | "page picture" | "token name" | "token picture"; who: Who; at: number; to: number }
  | { k: "hide" | "party" | "remove"; who: 0 | 1; at: number }
  | { k: "place"; who: 0 | 1; hidden: boolean | undefined }
  | { k: "copy"; who: 0 | 1; at: number }
  | { k: "back"; how: "undo" | "redo"; scope: "play" | "setup"; who: 0 | 1 };

const anyone = fc.constantFrom<Who>(0, 1, 2);
const dms = fc.constantFrom<0 | 1>(0, 1);
const at = fc.nat({ max: 4 });
const change = (k: "page name" | "page picture" | "token name" | "token picture", names: number) => fc.record({ k: fc.constant(k), who: anyone, at, to: fc.nat({ max: names - 1 }) });
const act: fc.Arbitrary<Act> = fc.oneof(
  { weight: 9, arbitrary: fc.record({ k: fc.constant("send" as const), who: anyone }) },
  { weight: 3, arbitrary: fc.record({ k: fc.constant("look" as const), who: anyone }) },
  { weight: 3, arbitrary: change("page name", NAMES.length) },
  { weight: 3, arbitrary: change("page picture", PICTURES.length) },
  { weight: 3, arbitrary: change("token name", NAMES.length) },
  { weight: 2, arbitrary: change("token picture", PICTURES.length) },
  { weight: 2, arbitrary: fc.record({ k: fc.constantFrom("hide" as const, "party" as const, "remove" as const), who: dms, at }) },
  { weight: 2, arbitrary: fc.record({ k: fc.constant("place" as const), who: dms, hidden: fc.constantFrom(undefined, false, true) }) },
  { weight: 1, arbitrary: fc.record({ k: fc.constant("copy" as const), who: dms, at }) },
  { weight: 2, arbitrary: fc.record({ k: fc.constant("back" as const), how: fc.constantFrom("undo" as const, "redo" as const), scope: fc.constantFrom("play" as const, "setup" as const), who: dms }) },
);
/** Tokens that go and come back while the character changes sides, which orders of every change at once seldom reach. */
const goesAndComes: fc.Arbitrary<Act> = fc.oneof(
  { weight: 3, arbitrary: fc.record({ k: fc.constant("send" as const), who: dms }) },
  { weight: 1, arbitrary: fc.record({ k: fc.constant("look" as const), who: dms }) },
  { weight: 2, arbitrary: fc.record({ k: fc.constantFrom("party" as const, "remove" as const), who: dms, at }) },
  { weight: 1, arbitrary: fc.record({ k: fc.constant("place" as const), who: dms, hidden: fc.constantFrom(undefined, false, true) }) },
  { weight: 1, arbitrary: fc.record({ k: fc.constant("copy" as const), who: dms, at }) },
  { weight: 3, arbitrary: fc.record({ k: fc.constant("back" as const), how: fc.constantFrom("undo" as const, "redo" as const), scope: fc.constant("play" as const), who: dms }) },
);

type Look = { page: { name: string; picture: ImageRef | null; party: boolean } | null; tokens: Record<string, { name: string; picture: ImageRef | null; hidden: boolean; seen: boolean }> };

function look(state: RoomState, characterId: string, ids: readonly string[]): Look {
  const page = state.characters[characterId];
  return {
    page: page ? { name: page.name, picture: page.defaultImage ?? null, party: partysCharacter(state, page) } : null,
    tokens: Object.fromEntries(ids.flatMap((id) => (state.tokens[id] ? [[id, { name: state.tokens[id].name, picture: state.tokens[id].image ?? null, hidden: state.tokens[id].nameHidden, seen: state.tokens[id].visibility === "all" }]] : []))),
  };
}

const bare = (image: ImageRef | null) => image && withoutModel(image);
const worn = (page: ImageRef, wears: ImageRef): ImageRef => ({ ...page, model: wears.model! });

/** Whether the token goes by the page's name at the end of what the room has been: the two say the same, or it went by the page before and only the page changed. */
function goesByName(past: readonly Look[], id: string): boolean {
  let goes = false;
  past.forEach((now, i) => {
    const [was, t, page] = [past[i - 1], now.tokens[id], now.page];
    const kept = goes && t?.name === was?.tokens[id]?.name && (page?.name === was?.page?.name || was?.page?.party === true);
    goes = t !== undefined && page !== null && (kept || t.name === page.name);
  });
  return goes;
}

/** The same of its picture, and whether the token wears a 3D model of its own on it. A token that hides its name, or whose character is the DM's own, follows no change. */
function goesByPicture(past: readonly Look[], id: string): { own: boolean } | null {
  let goes: { own: boolean } | null = null;
  past.forEach((now, i) => {
    const [was, t, page] = [past[i - 1], now.tokens[id], now.page];
    if (!t || !page) return void (goes = null);
    if (sameImage(t.picture, page.picture)) return void (goes = { own: false });
    const before = was?.tokens[id];
    const kept = goes !== null && before !== undefined && sameImage(t.picture, before.picture) && (sameImage(page.picture, was!.page!.picture) || (was!.page!.party && !before.hidden));
    if (!kept) goes = t.picture?.model && page.picture && sameImage(bare(t.picture), bare(page.picture)) ? { own: true } : null;
    if (goes?.own && page.picture === null) goes = null;
  });
  return goes;
}

/** Whether a page takes a name typed in the header of that token. */
function pageTakes(past: readonly Look[], id: string): boolean {
  const now = past.at(-1)!;
  return now.tokens[id]?.hidden === false && now.page!.party && goesByName(past, id);
}

/** What an op that arrives leaves, by the rule in plain words. `typed` says that it is the token's own part of a name typed in its header that the page took. */
function expected(past: readonly Look[], op: ClientOp, typed: boolean): Look {
  const now = past.at(-1)!;
  const next = structuredClone(now);
  if (op.t === "character.update") {
    if (op.fromToken !== undefined && !pageTakes(past, op.fromToken)) return next;
    if (op.patch.name !== undefined) next.page!.name = op.patch.name;
    if (op.patch.defaultImage !== undefined) next.page!.picture = op.patch.defaultImage;
    if (op.patch.party !== undefined) next.page!.party = op.patch.party === true;
    return next;
  }
  if (op.t === "token.create") {
    const { id, name, image, nameHidden, visibility } = op.token;
    next.tokens[id] = { name, picture: image ?? null, hidden: nameHidden === true, seen: visibility === undefined ? now.page!.party : visibility === "all" };
  }
  if (op.t === "token.delete") delete next.tokens[op.tokenId];
  if (op.t !== "token.update") return next;
  const t = next.tokens[op.tokenId]!;
  const page = now.page!;
  const { name, image, nameHidden } = op.patch;
  if (!op.fromPage && !(typed && page.party)) {
    if (name !== undefined) t.name = name;
    if (image !== undefined) t.picture = image;
    if (nameHidden !== undefined) t.hidden = nameHidden;
    return next;
  }
  if (!page.party) return next;
  if (name !== undefined && goesByName(past, op.tokenId)) t.name = page.name;
  const goes = image === undefined || t.hidden ? null : goesByPicture(past, op.tokenId);
  if (goes) t.picture = goes.own && page.picture ? worn(page.picture, t.picture!) : page.picture;
  return next;
}

/** A token an undo or a redo brings back: as it last stood, but hidden if the character was the party's then and is the DM's own now. */
function putBack(past: readonly Look[], id: string, now: Look): Look["tokens"][string] {
  const last = past.findLast((l) => l.tokens[id])!;
  return { ...last.tokens[id]!, seen: last.tokens[id]!.seen && !(last.page!.party && !now.page!.party) };
}

async function holds(t: TestContext, act: fc.Arbitrary<Act>): Promise<void> {
  await fc.assert(
    fc.asyncProperty(fc.array(act, { minLength: 8, maxLength: 45 }), async (acts) => {
      const f = scopeFixture();
      const bree = f.bree;
      const ids = [f.pc, uuidv7(), uuidv7()];
      f.state.characters[bree]!.party = true;
      const like = { sceneId: f.sceneId, kind: "pc" as const, name: f.state.characters[bree]!.name, actor: { ref: bree } };
      f.state.tokens[ids[1]!] = token(ids[1]!, { ...like, x: 9, met: 3 });
      f.state.tokens[ids[2]!] = token(ids[2]!, { ...like, x: 12, met: 4, nameHidden: true, publicName: "Masked guard" });
      const h = await scopeActor(t, f.state);
      h.db.assetRows = [M1, M2].map((m) => ({ id: m.assetId, room_id: "UNDOSCOPE", kind: "model", width: 2048, height: 256, uploaders: [f.dm.id, f.player.id] }));
      const people = [f.dm, f.otherDm, f.player];
      const clients: ScopeClient[] = [];
      for (const who of people) clients.push(await h.connect(who));
      const state = () => h.actor.committed.state;
      const past = [look(state(), bree, ids)];
      const shown = (who: Who): RoomState => (who === 2 ? (projectState(state(), { memberId: f.player.id, role: "player" }, { sceneId: f.sceneId }) as unknown as RoomState) : structuredClone(state()));
      const views = [shown(0), shown(1), shown(2)];
      const waiting: { op: ClientOp; group: string }[][] = [[], [], []];
      const taken = new Map<string, string>();
      const queue = (who: Who, ops: readonly ClientOp[]) => {
        const group = uuidv7();
        waiting[who]!.push(...ops.map((op) => ({ op, group })));
      };
      const arrive = async (who: Who) => {
        const next = waiting[who]!.shift();
        if (!next) return;
        const { op, group } = next;
        const typed = op.t === "token.update" && !op.fromPage && taken.get(group) === op.tokenId;
        const { rejects } = await clients[who]!.send(op, group);
        const now = look(state(), bree, ids);
        const want = rejects?.length ? past.at(-1)! : expected(past, op, typed);
        assert.deepEqual(now, want, JSON.stringify(op));
        if (op.t === "character.update" && op.fromToken !== undefined && !rejects?.length && pageTakes(past, op.fromToken)) taken.set(group, op.fromToken);
        past.push(now);
      };
      const run = async (a: Act) => {
        if (a.k === "send") return arrive(a.who);
        if (a.k === "look") return void (waiting[a.who]!.length === 0 && (views[a.who] = shown(a.who)));
        if (a.k === "back") {
          while (waiting[a.who]!.length > 0) await arrive(a.who);
          const head = clients[a.who]!.history()[a.scope]?.[a.how]?.head;
          if (head) await clients[a.who]!.send({ t: a.how, scope: a.scope, head: head.id });
          const now = look(state(), bree, ids);
          for (const [id, back] of Object.entries(now.tokens)) if (!past.at(-1)!.tokens[id]) assert.deepEqual(back, putBack(past, id, now), `${a.how} brings back a token`);
          return void past.push(now);
        }
        const view = views[a.who]!;
        const you = { role: people[a.who]!.kind === "dm" ? ("dm" as const) : ("player" as const), memberId: people[a.who]!.id };
        if (a.k === "place") {
          const [made] = pendingTokens({ kind: "character", characterId: bree, name: "Bree", ...(a.hidden === undefined ? {} : { hidden: a.hidden }) }, { view, scene: view.scenes[f.sceneId]!, world: { x: 6, y: 6 }, newId: () => uuidv7() });
          if (made) ids.push(made.id);
          return queue(a.who, made ? [{ t: "token.create", token: made }] : []);
        }
        const seen = view.tokens[ids[a.at % ids.length]!];
        if (a.k === "page name") return queue(a.who, characterRenameOps(view, you, bree, NAMES[a.to]!));
        if (a.k === "page picture") return queue(a.who, characterPictureOps(view, bree, PICTURES[a.to]!));
        if (a.k === "party") return queue(a.who, [{ t: "character.update", characterId: bree, patch: view.characters[bree]!.party ? { ownerIds: [], party: false } : { ownerIds: [f.player.id], party: true } }]);
        if (!seen) return;
        if (a.k === "token name") return queue(a.who, tokenRenameOps(view, you, seen.id, NAMES[a.to]!));
        if (a.k === "token picture") return queue(a.who, [{ t: "token.update", tokenId: seen.id, patch: { image: PICTURES[a.to]! } }]);
        if (a.k === "copy") {
          const id = uuidv7();
          ids.push(id);
          return queue(a.who, [{ t: "token.create", token: duplicateToken(seen, { id, at: { x: 7, y: 7 }, room: view, chunks: {} }) }]);
        }
        if (a.k === "hide") return queue(a.who, [{ t: "token.update", tokenId: seen.id, patch: { nameHidden: !seen.nameHidden, publicName: "Masked guard" } }]);
        return queue(a.who, [{ t: "token.delete", tokenId: seen.id }]);
      };
      for (const a of acts) await run(a);
      for (const who of [0, 1, 2] as const) while (waiting[who]!.length > 0) await arrive(who);
      await h.actor.shutdown({ code: 1012, snapshot: false });
    }),
    { numRuns: Number(process.env.PAGE_COPY_RUNS ?? 80) },
  );
}

test("each part of a page's change that arrives does what the slow model says, in any order", (t) => holds(t, act));
test("a token that comes back by Undo or Redo stands as the slow model says, whoever took the character out of the party meanwhile", (t) => holds(t, goesAndComes));
