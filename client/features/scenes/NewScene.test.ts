import "../../components/testing/register.ts";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { afterEach, beforeEach, describe, test } from "node:test";
import { isValidElement, type ReactElement, type ReactNode } from "react";
import { createStore } from "zustand/vanilla";
import { LIMITS } from "#shared/limits.ts";
import type { RoomState } from "#shared/model.ts";
import type { ClientOp } from "#shared/protocol.ts";
import { room } from "#shared/testutil.ts";
import { RoomScope } from "../../state/scope.ts";
import type { OnRemint } from "../../state/types.ts";
import type { ShapeChoice } from "../grid/words.ts";
import type { Left, NewSceneKind } from "./arrival.ts";
import { SCENES_FULL } from "./floorSource.ts";

/*
 * New scene's page: a pick on it moves nothing under it, the Dungeon
 * way opens Generate a dungeon with what the form holds, and every scene
 * it makes is recorded for the arrival notice.
 */

// Server rendering runs no effects, so the ones that hold the page's reload and let the draft go are run as they render.
registerHooks({
  load(url, context, next) {
    const result = next(url, context);
    if (!url.endsWith("/state/reloadHold.ts") && !url.endsWith("/scenes/newSceneDraft.ts")) return result;
    const source = Buffer.from(result.source as Uint8Array).toString();
    const replaced = source.replaceAll("useEffect(", "((run) => void run())(");
    assert.notEqual(source, replaced, "an effect");
    return { ...result, source: replaced };
  },
});

const { createElement, useState } = await import("react");
const { renderToStaticMarkup } = await import("react-dom/server");
const { RoomProvider } = await import("../../state/view.ts");
const { RoomScopeProvider } = await import("../../state/scope.ts");
const { setModuleShown } = await import("../modules/store.ts");
const { arrivalSlot } = await import("./arrival.ts");
const { roomPasteSlot } = await import("../images/roomPaste.ts");
const { NewScene } = await import("./NewScene.tsx");
const { NewSceneHold, newSceneSlot } = await import("./newSceneDraft.ts");

type Props = Record<string, unknown>;

/** Every element of a tree a component returned, through element children and a row of actions' own parts, so a component inside is read by its props. */
function* elements(node: ReactNode): Generator<ReactElement<Props>> {
  if (Array.isArray(node)) for (const child of node) yield* elements(child);
  if (!isValidElement<Props>(node)) return;
  yield node;
  for (const part of [node.props.children, node.props.main, node.props.leave]) yield* elements(part as ReactNode);
}

type Step = (form: Form, props: { sceneCount: number; shown: boolean }) => void;

class Form {
  readonly tree: ReactNode;
  constructor(tree: ReactNode) {
    this.tree = tree;
  }
  find(test: (props: Props) => boolean): Props | undefined {
    for (const el of elements(this.tree)) if (test(el.props)) return el.props;
    return undefined;
  }
  /** The control or line `test` finds, whose handler a test calls as a tap would. */
  get(what: string, test: (props: Props) => boolean): Props {
    const props = this.find(test);
    assert.ok(props, what);
    return props;
  }
  button(words: string): { onClick(): void } | undefined {
    return this.find((p) => p.children === words && typeof p.onClick === "function") as { onClick(): void } | undefined;
  }
  get dialog(): (Props & { onMade(id: string, left?: Left | null): void; onClose(made: boolean): void }) | undefined {
    return this.find((p) => typeof p.onMade === "function" && typeof p.onClose === "function") as never;
  }
}

const kindOfScene = (p: Props) => p.label === "Kind of scene";
type Way = NewSceneKind | "vtt";
const pick = (way: Way): Step => (form) => (form.get("Kind of scene", kindOfScene).onChange as (k: Way) => void)(way);
const grid = (shape: ShapeChoice): Step => (form) => (form.get("Grid", (p) => p.name === "Grid").onChange as (s: ShapeChoice) => void)(shape);
const press = (words: string): Step => (form) => {
  const button = form.button(words);
  assert.ok(button, words);
  button.onClick();
};
const typeName = (name: string): Step => (form) => (form.get("Scene name", (p) => p["aria-label"] === "Scene name").onChange as (e: unknown) => void)({ target: { value: name } });

/** The form after some presses, each on the form the one before it left. */
function newScene(steps: readonly Step[], view: RoomState = room(), role: "dm" | "player" = "dm", scope = new RoomScope()) {
  const draft = scope.get(newSceneSlot);
  const did: string[] = [];
  const sent: ClientOp[] = [];
  const told: (OnRemint | undefined)[] = [];
  let waits: unknown = null;
  const props = { sceneCount: Object.keys(view.scenes).length, close: () => void did.push("closed"), shown: true, onShow: () => void did.push("page"), onLeave: () => void did.push("left") };
  const store = createStore(() => ({ view, you: { memberId: "dm1", role }, roomId: "r1", sceneId: "s1", connection: "open", pending: [], local: { selectedIds: [], multi: false } }));
  let ids = 0;
  const around = (child: ReactElement) =>
    createElement(RoomScopeProvider, {
      scope,
      children: createElement(RoomProvider, {
        store: store as never,
        actions: { dispatch: (op: ClientOp, opts?: { onRemint?: OnRemint }) => (told.push(opts?.onRemint), sent.push(op)), newId: () => `new${++ids}`, switchScene: (id: string) => void did.push(`shows ${id}`) } as never,
        ui: { setTool: (id: string) => void did.push(`tool ${id}`), notify: (text: string) => void did.push(text), holdReload: (_: symbol, what: unknown) => void (waits = what) } as never,
        assets: { url: () => "" } as never,
        children: child,
      }),
    });
  const left = [...steps];
  let form = new Form(null);
  // A server's rendering reads a store as it began, and draws nothing again as it changes.
  draft.getInitialState = draft.getState;
  // A state set while a component renders draws it again before anything is written, so each step meets the form the last one left.
  function Pressed() {
    const [, drawAgain] = useState(0);
    form = new Form(NewScene(props));
    const before = draft.getState();
    left.shift()?.(form, props);
    if (draft.getState() !== before) drawAgain((n) => n + 1);
    return null;
  }
  renderToStaticMarkup(around(createElement(Pressed)));
  renderToStaticMarkup(around(createElement(NewSceneHold)));
  assert.equal(left.length, 0, "a step changed nothing, so the ones after it never ran");
  return { form, did, sent, told, waits, made: () => scope.get(arrivalSlot).getState().made?.sceneId, left: () => scope.get(arrivalSlot).getState().made?.left, html: () => renderToStaticMarkup(around(createElement("div", null, form.tree))).replaceAll("&#x27;", "'") };
}

const SHAPES: readonly ShapeChoice[] = ["squares", "hexRows", "hexColumns"];
const KINDS: readonly NewSceneKind[] = ["mat", "map", "builder", "dungeon"];

/** The words in the place of what a way needs, which stands before the Name: shown or unseen, in no order, once each. */
const held = (html: string) => {
  const place = html.slice(0, html.indexOf(">Name<"));
  const from = place.lastIndexOf('<div style="display:grid;grid-template-columns:minmax(0, 1fr)"><div style="grid-area:1 / 1');
  assert.ok(from >= 0, "the place that keeps its room");
  return [...new Set(place.slice(from).replaceAll(/<[^>]*>/g, "|").split("|").filter((w) => w !== ""))].sort();
};

describe("an update's reload waits for a new scene that is being made", () => {
  const until = { until: "create or cancel your new scene" };
  test("not for a page nobody typed on, nor for a way picked, and for each thing the DM filled in, until Cancel or Create", () => {
    assert.equal(newScene([]).waits, null);
    for (const way of ["map", "builder", "dungeon", "vtt"] as const) assert.equal(newScene([pick(way)]).waits, null, way);
    const across: Step = (form) => (form.get("Squares across", (p) => p.label === "Squares across").onChange as (n: number) => void)(12);
    const color: Step = (form) => (form.get("Color", (p) => p.label === "Background color").onChange as (c: string) => void)("#336699");
    for (const step of [typeName("Cave"), across, color, grid("hexRows")]) assert.deepEqual(newScene([step]).waits, until);
    assert.equal(newScene([typeName("Cave"), press("Cancel")]).waits, null);
    assert.equal(newScene([typeName("Cave"), press("Create")]).waits, null);
  });

  test("while its map uploads, for the upload, whose words say what to wait for", () => {
    const scope = new RoomScope();
    const paste = scope.get(roomPasteSlot);
    paste.setState({ busy: { scene: true, handout: false } });
    paste.getInitialState = paste.getState;
    assert.equal(newScene([typeName("Cave")], room(), "dm", scope).waits, "upload");
  });

  test("a color kept from the mat before is nothing the DM filled in for the next one", () => {
    const color: Step = (form) => (form.get("Color", (p) => p.label === "Background color").onChange as (c: string) => void)("#336699");
    assert.equal(newScene([color, press("Create")]).waits, null);
  });
});

describe("what is filled in on New scene's page outlives the panel", () => {
  const nameIn = (form: Form) => form.get("Scene name", (p) => p["aria-label"] === "Scene name").value;
  test("another tab and back finds the way, the name, the size and the picks as they were", () => {
    const scope = new RoomScope();
    const across: Step = (form) => (form.get("Squares across", (p) => p.label === "Squares across").onChange as (n: number) => void)(12);
    newScene([pick("builder"), typeName("Cave"), across, grid("hexRows")], room(), "dm", scope);
    const { form } = newScene([], room(), "dm", scope);
    assert.equal(form.get("Kind of scene", kindOfScene).value, "builder");
    assert.equal(nameIn(form), "Cave");
    assert.equal(form.get("Across", (p) => p.max !== undefined && p.min === 1).value, 12);
    assert.equal(form.get("Grid", (p) => p.name === "Grid").value, "hexRows");
  });

  test("Cancel clears it, and a DM made a player keeps none of it", () => {
    const scope = new RoomScope();
    newScene([typeName("Cave"), press("Cancel")], room(), "dm", scope);
    assert.equal(nameIn(newScene([typeName("Crypt")], room(), "dm", scope).form), "Crypt");
    newScene([], room(), "player", scope);
    assert.equal(nameIn(newScene([], room(), "dm", scope).form), "");
  });
});

describe("a pick on New scene's page moves nothing under it", () => {
  test("what a way needs keeps the room of every way's on every grid, so Name, Grid, Players see and the foot stay put", () => {
    const drawn = KINDS.flatMap((way) => SHAPES.map((shape) => ({ way, shape, words: held(newScene([pick(way), grid(shape)]).html()) })));
    const all = drawn[0]!.words;
    for (const line of ["Size in squares", "Size in 5 ft steps", "Color", "Choose a map image", "Paste an image", "Without a name, the scene takes the file's."]) assert.ok(all.includes(line), line);
    for (const { way, shape, words } of drawn) {
      // The two builder ways start at another size, which one line says in other numbers.
      const same = (list: readonly string[]) => list.map((w) => w.replaceAll(/\d+/g, "0")).sort();
      assert.deepEqual(same(words), same(all), `${way} on ${shape}`);
    }
  });

  test("only what shows can be reached: every unseen wording is inert and hidden from a screen reader", () => {
    const html = newScene([pick("mat")]).html();
    const unseen = [...html.matchAll(/<div data-spare-room=""([^>]*)>/g)].map((m) => m[1]!);
    assert.ok(unseen.length >= 3);
    for (const attributes of unseen) assert.match(attributes, /aria-hidden="true" inert=""[^>]*visibility:hidden/);
  });

  test("on hexes the size says how many it holds beside its name, and on squares, where the two fields say it, it does not", () => {
    const shown = { hexRows: "30 × 22 hexes", hexColumns: "34 × 20 hexes" };
    for (const shape of ["hexRows", "hexColumns"] as const) {
      const html = newScene([pick("mat"), grid(shape)]).html();
      const line = html.match(new RegExp(`>Size in 5 ft steps</span> <span id="([^"]+)"[^>]*>${shown[shape]}<`));
      assert.ok(line, shape);
      assert.match(html, new RegExp(`role="radiogroup"[^>]*aria-describedby="[^"]*${line[1]}`), "the choice under Grid is described by it");
    }
    assert.doesNotMatch(newScene([pick("mat")]).html(), />Size in squares<\/span> <span/);
    const unseen = [...newScene([pick("mat")]).html().matchAll(/<span id="[^"]*"[^>]*>\d+ × \d+ hexes</g)];
    assert.equal(unseen.length, 0, "only their room is taken");
  });

  test("what only one way has to say stands under Players see", () => {
    for (const [way, line] of [["map", "Starter maps are drawn on squares."], ["builder", "On hexes the builder draws wall lines"], ["dungeon", "On hexes the builder draws wall lines"]] as const) {
      const html = newScene([pick(way)]).html();
      assert.ok(html.indexOf("Players see") < html.indexOf(line), way);
    }
    assert.doesNotMatch(newScene([pick("mat")]).html(), /On hexes the builder|Starter maps/);
  });

  test("a map file's help is laid once for both hex grids, which it words alike", () => {
    for (const shape of SHAPES) {
      const wordings = newScene([pick("map"), grid(shape)]).html().split("sets the scale for ").slice(1).map((part) => part.slice(0, part.indexOf(".")));
      const squares = "30 by 20 squares";
      const hexes = "30 hexes across and 20 down";
      assert.deepEqual(wordings, shape === "squares" ? [squares, hexes] : [hexes, squares], shape);
    }
  });
});

describe("the ways", () => {
  const value = (form: Form) => form.get("Kind of scene", kindOfScene).value;
  const seen: Step = (form) => (form.get("Players see", (p) => p.wallless !== undefined).onChange as (v: string) => void)("explore");

  test("a battle mat is ready as the page opens, so a new one takes Create alone", () => {
    const { form, sent } = newScene([press("Create")]);
    assert.equal(value(form), "mat");
    assert.equal(sent.length, 1);
  });

  test("the name, Players see and the grid survive a change of the way, a Universal VTT file's too", () => {
    const { form } = newScene([typeName("Crypt"), seen, grid("hexRows"), pick("map"), pick("vtt"), pick("builder")]);
    assert.equal(form.get("Scene name", (p) => p["aria-label"] === "Scene name").value, "Crypt");
    assert.equal(form.get("Players see", (p) => p.wallless !== undefined).value, "explore");
    assert.equal(form.get("Grid", (p) => p.name === "Grid").value, "hexRows");
  });

  test("a Universal VTT file has its picker and Cancel alone, and no field that the file brings itself", () => {
    const { form } = newScene([pick("vtt")]);
    assert.equal(form.find((p) => p["aria-label"] === "Scene name"), undefined);
    assert.equal(form.find((p) => p.name === "Grid"), undefined);
    assert.equal(form.button("Create"), undefined);
    assert.ok(form.button("Cancel"));
    assert.match(newScene([pick("vtt")]).html(), /Choose files/);
  });

  test("a file that made its scene, of one floor or several, clears the form and leaves, so nothing holds an update's reload", () => {
    const scope = new RoomScope();
    const made: Step = (form) => (form.get("the way of a file", (p) => typeof p.onMade === "function" && "sceneCount" in p).onMade as () => void)();
    const { did, waits } = newScene([typeName("Cave"), grid("hexRows"), pick("vtt"), made], room(), "dm", scope);
    assert.deepEqual(did, ["left"]);
    assert.equal(waits, null);
    const { name, way, shapePick } = scope.get(newSceneSlot).getState();
    assert.deepEqual([name, way, shapePick], ["", "mat", null]);
  });

  test("Cancel clears the form and leaves", () => {
    const run = newScene([pick("builder"), typeName("Crypt"), grid("hexRows"), press("Cancel")]);
    assert.deepEqual([run.did, run.sent], [["left"], []]);
    assert.deepEqual([value(run.form), run.form.get("Scene name", (p) => p["aria-label"] === "Scene name").value, run.form.get("Grid", (p) => p.name === "Grid").value], ["mat", "", "squares"]);
  });
});

describe("the Dungeon way", () => {
  test("holds a name, Players see and Grid, and Generate a dungeon opens the dialog with them, on Custom at 40 by 30", () => {
    const start = newScene([pick("dungeon")]);
    assert.equal(start.form.find((p) => p.label === "Squares across"), undefined, "the size is the dialog's");
    assert.equal(start.form.button("Create"), undefined);
    for (const shape of SHAPES) {
      const seen: Step = (form) => (form.get("Players see", (p) => p.wallless === false).onChange as (v: string) => void)("explore");
      const { dialog } = newScene([pick("dungeon"), typeName("Crypt"), seen, grid(shape), press("Generate a dungeon…")]).form;
      assert.ok(dialog);
      assert.deepEqual([dialog.name, dialog.form, dialog.grid, dialog.intent], ["Crypt", { w: 40, h: 30 }, shape, { value: "explore" }]);
    }
  });

  test("Players see and the grid start as a builder scene's do, whatever the room's new scenes are", () => {
    const view = room();
    view.meta = { ...view.meta, settings: { ...view.meta.settings, newScenes: "hexRows", newScenePlayers: "explore" } };
    for (const kind of ["builder", "dungeon"] as const) {
      const { form } = newScene([pick(kind)], view);
      assert.equal(form.get("Grid", (p) => p.name === "Grid").value, "squares", kind);
      const see = form.get("Players see", (p) => p.wallless === false);
      assert.equal(see.value, "explore", kind);
    }
  });

  test("Builder's form no longer generates", () => {
    const { form } = newScene([pick("builder")]);
    assert.ok(form.button("Create"));
    assert.equal(form.button("Generate a dungeon…"), undefined);
  });

  test("a finished dungeon is recorded, shown with the builder in hand, and the form starts over", () => {
    const done = newScene([pick("dungeon"), press("Generate a dungeon…"), (form) => form.dialog!.onMade("d1")]);
    assert.deepEqual(done.did, ["shows d1", "left", "tool build", "closed"]);
    assert.equal(done.made(), "d1");
    assert.equal(done.form.dialog, undefined);
    assert.equal(done.form.get("Kind of scene", kindOfScene).value, "mat");
  });

  test("a finished dungeon keeps the companions its dialog read before the scene opened", () => {
    const left: Left = { on: "Battle mat", names: [{ character: "Thistle", companion: "Wolf" }] };
    assert.deepEqual(newScene([pick("dungeon"), press("Generate a dungeon…"), (form) => form.dialog!.onMade("d1", left)]).left(), left);
  });

  test("the dialog stays while its own Make takes the room's last scene, and still shows the dungeon", () => {
    const make: Step = (form, props) => {
      props.sceneCount = LIMITS.scenesPerRoom;
      press("Generate a dungeon…")(form, props);
    };
    const { form } = newScene([pick("dungeon"), make]);
    assert.ok(form.dialog, "the dialog waits for its answers");
    assert.equal(form.find(kindOfScene), undefined);
    assert.ok(form.find((p) => p.children === SCENES_FULL), "the form gives way to why");
    assert.deepEqual(newScene([pick("dungeon"), make, (f) => f.dialog!.onMade("d1")]).did, ["shows d1", "left", "tool build", "closed"]);
  });

  describe("with its part hidden on this device", () => {
    const items = new Map<string, string>();
    afterEach(() => {
      for (const id of ["dungeon", "builder"] as const) setModuleShown(id, "dm", true);
      Reflect.deleteProperty(globalThis, "localStorage");
    });

    beforeEach(() => void Object.assign(globalThis, { localStorage: { getItem: (k: string) => items.get(k) ?? null, setItem: (k: string, v: string) => void items.set(k, v), removeItem: (k: string) => void items.delete(k) } }));

    test("the way goes, and a form left on it waits for another pick, with Map builder's hiding too", () => {
      const kinds = (form: Form) => (form.get("Kind of scene", kindOfScene).choices as { value: string }[]).map((o) => o.value);
      for (const [part, left] of [["dungeon", ["mat", "map", "builder", "vtt"]], ["builder", ["mat", "map", "vtt"]]] as const) {
        const { form } = newScene([pick("dungeon"), (f, props) => (setModuleShown(part, "dm", false), pick("dungeon")(f, props))]);
        assert.deepEqual(kinds(form), left);
        assert.equal(form.get("Kind of scene", kindOfScene).value, null);
        assert.equal(form.find((p) => p["aria-label"] === "Scene name"), undefined);
        setModuleShown(part, "dm", true);
      }
    });

    test("an open dialog goes as well, so nothing makes a scene from it, and the part's Show does not bring it back", () => {
      for (const part of ["dungeon", "builder"] as const) {
        // Another kind picked draws the form again, as the other window's change does on the page.
        const hide: Step = (form, props) => {
          assert.ok(form.dialog, "it was open");
          setModuleShown(part, "dm", false);
          pick("mat")(form, props);
        };
        const show: Step = (form, props) => {
          setModuleShown(part, "dm", true);
          pick("dungeon")(form, props);
        };
        assert.equal(newScene([pick("dungeon"), press("Generate a dungeon…"), hide]).form.dialog, undefined, part);
        setModuleShown(part, "dm", true);
        assert.equal(newScene([pick("dungeon"), press("Generate a dungeon…"), hide, show]).form.dialog, undefined, `${part} shown again`);
      }
    });
  });
});

describe("every scene the form makes", () => {
  test("is shown once and recorded, a battle mat and a builder scene on the grid picked", () => {
    for (const [kind, tool] of [["mat", ["left"]], ["builder", ["left", "tool build", "closed"]]] as const) {
      const run = newScene([pick(kind), grid("hexRows"), press("Create")]);
      const op = run.sent[0] as Extract<ClientOp, { t: "scene.create" }>;
      assert.deepEqual([run.sent.length, op.t, op.scene.gridShape], [1, "scene.create", "hexRows"], kind);
      assert.deepEqual(run.did, [`shows ${op.scene.id}`, ...tool], kind);
      assert.equal(run.made(), op.scene.id, kind);
      run.told.at(-1)?.(new Map([[op.scene.id, "fresh"]]));
      assert.equal(run.made(), "fresh", `${kind}, once the store gives it a fresh id`);
    }
  });
});
