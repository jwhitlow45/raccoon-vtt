import "../../components/testing/register.ts";
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { RoomState } from "#shared/model.ts";
import type { ClientOp } from "#shared/protocol.ts";
import { character, room, scene, token } from "#shared/testutil.ts";
import { RoomScope } from "../../state/scope.ts";
import type { OnAnswer, OpAnswer, RoomActions, RoomView } from "../../state/types.ts";
import { arrivalLine, arrivalRoomChanged, arrivalRoomSlot, arrivalShown, arrivalSlot, movePressed, openMadeScene } from "../scenes/arrival.ts";
import { builderScene } from "../scenes/create.ts";
import { scratchRoom } from "./scratch.ts";
import { sendDungeon, type SendRoom } from "./send.ts";

const { arrivalOf } = await import("./GenerateDialog.tsx");
const { makingUntil } = await import("./WingDungeonDialog.tsx");
const { builderSlot } = await import("../builder/store.ts");

/*
 * A Make from its press to the arrival notice, on the page of a DM who
 * stands on the players' scene beside Thistle's Wolf. As on a real page,
 * only the scene on screen has its tokens, so whatever reads the Wolf after
 * the new scene opened finds none.
 */

const MADE = "made";

function dmPage() {
  const party = { thistle: character("thistle", { name: "Thistle", ownerIds: ["p1"] }) };
  const mat = room({
    scenes: { mat: scene("mat", { name: "Battle mat" }), camp: scene("camp", { name: "Camp" }) },
    characters: party,
    tokens: { wolf: token("wolf", { sceneId: "mat", name: "Wolf", companion: { of: "thistle", turn: "shared" } }) },
  });
  mat.meta = { ...mat.meta, playerSceneId: "mat" };
  const scope = new RoomScope();
  let state = { sceneId: "mat", view: mat, ended: null, sceneLoad: undefined as RoomView["sceneLoad"] | undefined };
  const listeners = new Set<(s: RoomView, was: RoomView) => void>();
  const set = (next: Partial<typeof state>) => {
    const was = state;
    state = { ...state, ...next };
    for (const l of [...listeners]) l(state as unknown as RoomView, was as unknown as RoomView);
    arrivalRoomChanged(scope);
  };
  scope.get(arrivalRoomSlot).room = { read: () => ({ view: state.view as never, sceneId: state.sceneId, confirmed: state.view as never }), settled: () => {} };
  arrivalRoomChanged(scope);
  const answers: OnAnswer[] = [];
  const withScenes = (scenes: RoomState["scenes"], tokens: RoomState["tokens"]): RoomState => ({ ...state.view, scenes, tokens });
  const actions = {
    newId: () => "group",
    dispatch: (op: ClientOp, o?: { onAnswer?: OnAnswer }) => {
      if (op.t === "scene.create") set({ view: withScenes({ ...state.view.scenes, [MADE]: { ...scene(MADE), ...op.scene } as never }, state.view.tokens) });
      return answers.push(o!.onAnswer!);
    },
    switchScene: (id: string) => {
      if (id === state.sceneId) return;
      set({ sceneLoad: { requested: id } as RoomView["sceneLoad"] });
      // The snapshot brings the new scene's tokens and takes the old one's.
      setImmediate(() => set({ sceneId: id, sceneLoad: undefined, view: withScenes(state.view.scenes, id === "mat" ? mat.tokens : {}) }));
    },
  } as unknown as RoomActions;
  const store: SendRoom["store"] = { getState: () => state as unknown as RoomView, subscribe: (l: (s: RoomView, was: RoomView) => void) => (listeners.add(l), () => void listeners.delete(l)) };
  return {
    scope,
    actions,
    store,
    set,
    answer: (a: OpAnswer) => answers.splice(0).forEach((f) => f(a)),
    said: () => {
      const shown = arrivalShown(scope.get(arrivalSlot).getState(), state.view, state.view, state.sceneId);
      return shown && arrivalLine(shown);
    },
    movePlayers: () => {
      const answered = movePressed(scope, MADE);
      set({ view: { ...state.view, meta: { ...state.view.meta, playerSceneId: MADE } } });
      answered(true);
    },
  };
}

/** Makes an empty dungeon, answered as `answer` says, as the dialog sends it: hidden before the answers, or on screen to the end. */
async function make(page: ReturnType<typeof dmPage>, answer: OpAnswer, shown: boolean, o: { onMadeHidden?: () => void; slow?: Promise<void>; before?: () => void; after?: () => void } = {}) {
  const arrival = arrivalOf(page.scope, o.onMadeHidden);
  const sent = sendDungeon(
    { ops: [{ t: "scene.create", scene: builderScene({ id: MADE, name: "Dungeon", w: 40, h: 30 }) }], sceneId: MADE, room: scratchRoom() },
    page.actions,
    () => {},
    { store: page.store, shown: () => shown, checkMs: 1000, ...arrival.room },
  );
  makingUntil(page.scope.get(builderSlot).store, sent);
  await o.slow;
  o.before?.();
  page.answer(answer);
  o.after?.();
  const outcome = await sent;
  if (shown && outcome.k === "complete") openMadeScene(page.scope, page.actions, MADE, arrival.left());
  await new Promise<void>((resolve) => setImmediate(resolve));
  return outcome;
}

describe("the companions a new dungeon leaves behind", () => {
  for (const [how, answer, checked] of [
    ["answered", "taken", false],
    ["whose answers were lost and checked", "unknown", true],
  ] as const) {
    for (const shown of [true, false]) {
      test(`a dungeon ${how}, its dialog ${shown ? "on screen" : "hidden"}, names the Wolf once the players are moved there`, async () => {
        const page = dmPage();
        assert.deepEqual(await make(page, answer, shown), { k: "complete", checked });
        assert.equal(page.said(), "Only you see Dungeon. Players are on Battle mat.");
        page.movePlayers();
        assert.equal(page.said(), "Players are on Dungeon. Thistle has no token here. Thistle's companion Wolf stays on Battle mat.");
      });
    }
  }
});

describe("where a dungeon finished behind a hidden dialog leaves the DM", () => {
  /** What the host heard, with the scene the DM was then asking for and whether the notice was already recorded. */
  function heard(page: ReturnType<typeof dmPage>) {
    const calls: { opening: string | null; recorded: boolean }[] = [];
    return { calls, onMadeHidden: () => void calls.push({ opening: page.store.getState().sceneLoad?.requested ?? page.store.getState().sceneId, recorded: page.scope.get(arrivalSlot).getState().made?.sceneId === MADE }) };
  }

  for (const answer of ["taken", "unknown"] as const) {
    test(`its host hears it once as the scene opens, its answers ${answer}, and not with the dialog on screen`, async () => {
      const page = dmPage();
      const { calls, onMadeHidden } = heard(page);
      await make(page, answer, false, { onMadeHidden });
      assert.deepEqual(calls, [{ opening: MADE, recorded: true }]);
      const open = dmPage();
      const shown = heard(open);
      await make(open, answer, true, { onMadeHidden: shown.onMadeHidden });
      assert.deepEqual(shown.calls, []);
    });

    test(`a DM who went to another scene stays there with their tool, its answers ${answer}`, async () => {
      const page = dmPage();
      const { calls, onMadeHidden } = heard(page);
      await make(page, answer, false, { onMadeHidden, before: () => page.actions.switchScene("camp") });
      assert.deepEqual([calls, page.store.getState().sceneId], [[], "camp"]);
    });
  }

  test("so does one who leaves while lost answers are checked", async () => {
    const page = dmPage();
    const { calls, onMadeHidden } = heard(page);
    await make(page, "unknown", false, { onMadeHidden, after: () => setImmediate(() => page.actions.switchScene("camp")) });
    assert.deepEqual([calls, page.store.getState().sceneId], [[], "camp"]);
  });

  test("a refused one opens nothing and tells its host nothing", async () => {
    const page = dmPage();
    const { calls, onMadeHidden } = heard(page);
    assert.equal((await make(page, "refused", false, { onMadeHidden })).k, "none");
    assert.deepEqual([calls, page.store.getState().sceneId], [[], "mat"]);
  });
});

describe("Add a wing's Generate a dungeon waits for the one it made", () => {
  const waits = (page: ReturnType<typeof dmPage>) => page.scope.get(builderSlot).store.getState().wingMaking;
  const tick = () => new Promise<void>((resolve) => setImmediate(resolve));

  test("through a slow answer, until it is in", async () => {
    const page = dmPage();
    let release = () => {};
    const slow = new Promise<void>((resolve) => (release = resolve));
    const made = make(page, "taken", false, { slow });
    for (let i = 0; i < 3; i++) await tick();
    assert.equal(waits(page), true);
    release();
    await made;
    assert.equal(waits(page), false);
  });

  test("through a lost answer and its check, until the stored scene is compared", async () => {
    const page = dmPage();
    const seen: boolean[] = [];
    const stop = page.store.subscribe((s) => {
      if (s.sceneLoad?.requested === MADE) seen.push(waits(page));
    });
    assert.deepEqual(await make(page, "unknown", false), { k: "complete", checked: true });
    stop();
    assert.deepEqual([seen, waits(page)], [[true], false], "held as the check opens the scene");
  });

  test("and comes back after a lost answer whose scene never was, one whose DM went elsewhere, and a refused one", async () => {
    for (const [answer, before, k] of [
      ["unknown", (page) => page.set({ view: { ...page.store.getState().view!, scenes: {} } as RoomState }), "none"],
      ["unknown", (page) => page.actions.switchScene("camp"), "unconfirmed"],
      ["refused", () => {}, "none"],
    ] as [OpAnswer, (page: ReturnType<typeof dmPage>) => void, string][]) {
      const page = dmPage();
      const outcome = await make(page, answer, false, {
        before: () => {
          assert.equal(waits(page), true);
          before(page);
        },
      });
      assert.deepEqual([outcome.k, waits(page)], [k, false]);
    }
  });
});
