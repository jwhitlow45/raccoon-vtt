import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { createStore } from "zustand/vanilla";
import type { ClientOp } from "#shared/protocol.ts";
import { RoomScope } from "../../state/scope.ts";
import type { OpAnswer, RoomActions } from "../../state/types.ts";
import type { RoomViewStore } from "../../state/view.ts";
import { NO_ANSWERS, type Answers } from "./rules.ts";
import { endImport, imageFile, sendAsOne } from "./sending.ts";

type Opts = Parameters<RoomActions["dispatch"]>[1];
const ops = [1, 2, 3].map((n) => ({ t: "scene.delete", sceneId: `s${n}` })) as ClientOp[];

test("the worker's image takes its own kind's ending, and WebP's for any other", () => {
  const named = (type: string) => imageFile(new Blob(["x"], { type }), "Crypt");
  assert.deepEqual(["image/png", "image/jpeg", "image/webp"].map((type) => [named(type).name, named(type).type]), [
    ["Crypt.png", "image/png"],
    ["Crypt.jpg", "image/jpeg"],
    ["Crypt.webp", "image/webp"],
  ]);
});

test("the ops go as one undo group, and one the room refuses at once counts as answered", async () => {
  const sent: { op: ClientOp; opts: Opts }[] = [];
  const heard: number[] = [];
  const dispatch = (op: ClientOp, opts?: Opts) => (sent.push({ op, opts }) === 2 ? null : sent.length);
  const all = sendAsOne({ newId: () => "g", dispatch }, ops, (answered) => heard.push(answered));
  assert.deepEqual(heard, [1], "the second is refused before anything is answered");
  sent[2]!.opts!.onAnswer!("unknown");
  sent[0]!.opts!.onAnswer!("taken");
  assert.deepEqual(await all, { taken: 1, refused: 1, unknown: 1 });
  assert.deepEqual(heard, [1, 2, 3]);
  assert.deepEqual(sent.map((s) => [s.op, s.opts!.group, s.opts!.groupScope]), ops.map((op) => [op, "g", "setup"]));
});

describe("how an import ends", () => {
  const wall = { kind: "wall" };
  const light = (sceneId: string, id: string) => ({ id, sceneId });
  const plan = (edges: number, lights: number) => ({ edges: Array(edges).fill(wall), walls: [], lights: Array(lights).fill({}) }) as never;
  /** Two floors: the lowest sent two edges and a light, the upper one edge. */
  const sent = [
    { id: "low", plan: plan(2, 1) },
    { id: "up", plan: plan(1, 0) },
  ];
  const held = (upper: number) => ({
    scenes: { low: { id: "low" }, up: { id: "up" }, old: { id: "old" } },
    tokens: {},
    characters: {},
    buildChunks: { a: { sceneId: "low", edges: { 1: wall, 2: wall } }, b: { sceneId: "up", edges: Object.fromEntries(Array.from({ length: upper }, (_, i) => [i, wall])) }, c: { sceneId: "old", edges: { 1: wall } } },
    lights: { l: light("low", "l"), m: light("old", "m") },
  });

  async function ended(answers: Partial<Record<OpAnswer, number>>, how: { view?: object; mayOpen?: boolean } = {}) {
    const store = createStore(() => ({ view: how.view ?? held(1), sceneId: "old", ended: null, sceneLoad: null }));
    const log: string[] = [];
    const switchScene = (id: string) => {
      log.push(`opens ${id}`);
      store.setState({ sceneId: id });
      queueMicrotask(() => log.push("the page draws"));
    };
    await endImport({ store: store as never as RoomViewStore, actions: { switchScene } as never, scope: new RoomScope() }, sent, { ...NO_ANSWERS, ...answers } as Answers, {
      mayOpen: () => how.mayOpen ?? true,
      onChecking: () => log.push("checks"),
      onEnded: ({ outcome, opened }) => log.push(`${outcome.k}${"checked" in outcome && outcome.checked ? ", counted" : ""}${opened ? ", opened" : ""}`),
    });
    return log;
  }

  test("every op taken opens the scene and ends before the page draws it", async () => {
    assert.deepEqual(await ended({ taken: 3 }), ["opens low", "complete, opened", "the page draws"]);
  });

  test("lost answers open the scene and count every floor of it", async () => {
    assert.deepEqual(await ended({ taken: 2, unknown: 1 }), ["checks", "opens low", "the page draws", "complete, counted, opened"]);
    assert.deepEqual(await ended({ taken: 2, unknown: 1 }, { view: held(0) }), ["checks", "opens low", "the page draws", "unconfirmed, opened"]);
  });

  test("a refusal, or no scene, opens nothing", async () => {
    assert.deepEqual(await ended({ taken: 1, refused: 1, unknown: 1 }), ["partial"]);
    assert.deepEqual(await ended({ unknown: 3 }, { view: { ...held(1), scenes: {} } }), ["none"]);
  });

  test("a DM who has moved on is not pulled to the scene", async () => {
    assert.deepEqual(await ended({ taken: 3 }, { mayOpen: false }), ["complete"]);
    assert.deepEqual(await ended({ taken: 2, unknown: 1 }, { mayOpen: false }), ["unconfirmed"]);
  });
});
