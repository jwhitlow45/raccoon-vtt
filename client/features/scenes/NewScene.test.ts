import "../../components/testing/register.ts";
import assert from "node:assert/strict";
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
 * The new scene form: a choice in it moves nothing under it, the Dungeon
 * kind opens Generate a dungeon with what the form holds, and every scene
 * it makes is recorded for the arrival notice.
 */

const { createElement } = await import("react");
const { renderToStaticMarkup } = await import("react-dom/server");
const { RoomProvider } = await import("../../state/view.ts");
const { RoomScopeProvider } = await import("../../state/scope.ts");
const { setModuleShown } = await import("../modules/store.ts");
const { arrivalSlot } = await import("./arrival.ts");
const { NewScene } = await import("./NewScene.tsx");

type Props = Record<string, unknown>;

/** Every element of a tree a component returned, through element children alone, so a component inside is read by its props. */
function* elements(node: ReactNode): Generator<ReactElement<Props>> {
  if (Array.isArray(node)) for (const child of node) yield* elements(child);
  if (!isValidElement<Props>(node)) return;
  yield node;
  yield* elements(node.props.children as ReactNode);
}

type Step = (form: Form, props: { sceneCount: number }) => void;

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
    return this.find((p) => typeof p.onMade === "function") as never;
  }
}

const kindOfScene = (p: Props) => p.label === "Kind of scene";
const pick = (kind: NewSceneKind): Step => (form) => (form.get("Kind of scene", kindOfScene).onChange as (k: NewSceneKind) => void)(kind);
const grid = (shape: ShapeChoice): Step => (form) => (form.get("Grid", (p) => p.name === "Grid").onChange as (s: ShapeChoice) => void)(shape);
const press = (words: string): Step => (form) => {
  const button = form.button(words);
  assert.ok(button, words);
  button.onClick();
};
const typeName = (name: string): Step => (form) => (form.get("Scene name", (p) => p["aria-label"] === "Scene name").onChange as (e: unknown) => void)({ target: { value: name } });

/** The form after some presses, each on the form the one before it left. */
function newScene(steps: readonly Step[], view: RoomState = room()) {
  const scope = new RoomScope();
  const did: string[] = [];
  const sent: ClientOp[] = [];
  const told: (OnRemint | undefined)[] = [];
  const props = { sceneCount: Object.keys(view.scenes).length, close: () => void did.push("closed") };
  const store = createStore(() => ({ view, you: { memberId: "dm1", role: "dm" }, roomId: "r1", sceneId: "s1", connection: "open", pending: [], local: { selectedIds: [], multi: false } }));
  let ids = 0;
  const around = (child: ReactElement) =>
    createElement(RoomScopeProvider, {
      scope,
      children: createElement(RoomProvider, {
        store: store as never,
        actions: { dispatch: (op: ClientOp, opts?: { onRemint?: OnRemint }) => (told.push(opts?.onRemint), sent.push(op)), newId: () => `new${++ids}`, switchScene: (id: string) => void did.push(`shows ${id}`) } as never,
        ui: { setTool: (id: string) => void did.push(`tool ${id}`), notify: (text: string) => void did.push(text) } as never,
        assets: { url: () => "" } as never,
        children: child,
      }),
    });
  const left = [...steps];
  let form = new Form(null);
  // A state set while a component renders draws it again before anything is written, so each step meets the form the last one left.
  function Pressed() {
    form = new Form(NewScene(props));
    left.shift()?.(form, props);
    return null;
  }
  renderToStaticMarkup(around(createElement(Pressed)));
  assert.equal(left.length, 0, "a step changed nothing, so the ones after it never ran");
  return { form, did, sent, told, made: () => scope.get(arrivalSlot).getState().made?.sceneId, left: () => scope.get(arrivalSlot).getState().made?.left, html: () => renderToStaticMarkup(around(createElement("div", null, form.tree))).replaceAll("&#x27;", "'") };
}

const SHAPES: readonly ShapeChoice[] = ["squares", "hexRows", "hexColumns"];
const KINDS: readonly NewSceneKind[] = ["mat", "map", "builder", "dungeon"];

/** The words drawn, unseen ones too, with each tag a break, in no order: the same words in the same boxes take the same room. */
const words = (html: string) =>
  html
    .replaceAll(/<[^>]*>/g, "|")
    .split("|")
    .filter((w) => w !== "")
    .sort();

describe("a choice in the new scene form moves nothing under it", () => {
  test("each kind draws the same lines on squares and on hexes, but for the size's own label", () => {
    for (const kind of KINDS) {
      const drawn = SHAPES.map((shape) => words(newScene([pick(kind), grid(shape)]).html()).map((w) => (w === "Size in 5 ft steps" ? "Squares" : w)));
      assert.deepEqual(drawn[1], drawn[0], `${kind} on hex rows`);
      assert.deepEqual(drawn[2], drawn[0], `${kind} on hex columns`);
    }
  });

  test("the grid's own words show, and the other two lie unseen in the same place", () => {
    const shown = { squares: "Holds 30 squares across and 20 down.", hexRows: "Holds 30 hexes across and 22 rows down.", hexColumns: "Holds 34 columns across and 20 hexes down." };
    for (const shape of SHAPES) {
      const html = newScene([pick("mat"), grid(shape)]).html();
      const unseen = [...html.matchAll(/<div aria-hidden="true" style="grid-area:1 \/ 1;min-width:0;visibility:hidden"><p[^>]*>([^<]*)<\/p><\/div>/g)].map((m) => m[1]);
      assert.deepEqual(unseen, SHAPES.filter((s) => s !== shape).map((s) => shown[s]));
      assert.match(html, new RegExp(`<div style="display:grid"><p style="[^"]*grid-area:1 / 1[^"]*">${shown[shape].replace(".", "\\.")}</p><div aria-hidden`));
    }
  });

  test("a map file's help is laid once for both hex grids, which it words alike", () => {
    for (const shape of SHAPES) {
      const html = newScene([pick("map"), grid(shape)]).html();
      const wordings = html.split("sets the scale for ").slice(1).map((part) => part.slice(0, part.indexOf(".")));
      const squares = "30 by 20 squares";
      const hexes = "30 hexes across and 20 down";
      assert.deepEqual(wordings, shape === "squares" ? [squares, hexes] : [hexes, squares], shape);
    }
  });

  test("a size of one square says so", () => {
    const one: Step = (form) => {
      (form.get("Squares across", (p) => p.label === "Squares across").onChange as (n: number) => void)(1);
    };
    assert.match(newScene([pick("mat"), one]).html(), />Holds 1 square across and 20 down\.</);
  });

  test("the Grid row says on every grid what a kind leaves out on hexes", () => {
    const help = (kind: NewSceneKind) => newScene([pick(kind)]).form.get("Grid", (p) => p.name === "Grid").help;
    assert.equal(help("mat"), undefined);
    assert.equal(help("map"), "Starter maps are drawn on squares.");
    assert.match(String(help("builder")), /^On hexes the builder draws wall lines/);
    assert.equal(help("dungeon"), help("builder"));
  });
});

describe("the Dungeon kind", () => {
  test("holds a name, Players see and Grid, and Generate a dungeon opens the dialog with them, on Custom at 40 by 30", () => {
    const start = newScene([pick("dungeon")]);
    assert.equal(start.form.find((p) => p.label === "Squares across"), undefined, "the size is the dialog's");
    assert.equal(start.form.button("Create"), undefined);
    assert.equal(start.form.get("Scene name", (p) => p["aria-label"] === "Scene name").placeholder, "Dungeon");
    for (const shape of SHAPES) {
      const seen: Step = (form) => (form.get("Players see", (p) => p.wallless === false).onChange as (v: string) => void)("explore");
      const { dialog } = newScene([pick("dungeon"), typeName("Crypt"), seen, grid(shape), press("Generate a dungeon")]).form;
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
      assert.deepEqual([see.kind, see.value], ["builder", "explore"], kind);
    }
  });

  test("Builder's form no longer generates", () => {
    const { form } = newScene([pick("builder")]);
    assert.ok(form.button("Create"));
    assert.equal(form.button("Generate a dungeon"), undefined);
  });

  test("a finished dungeon is recorded, shown with the builder in hand, and the form starts over", () => {
    const done = newScene([pick("dungeon"), press("Generate a dungeon"), (form) => form.dialog!.onMade("d1")]);
    assert.deepEqual(done.did, ["shows d1", "tool build", "closed"]);
    assert.equal(done.made(), "d1");
    assert.equal(done.form.dialog, undefined);
    assert.equal(done.form.get("Kind of scene", kindOfScene).value, null);
  });

  test("a finished dungeon keeps the companions its dialog read before the scene opened", () => {
    const left: Left = { on: "Battle mat", names: [{ character: "Thistle", companion: "Wolf" }] };
    assert.deepEqual(newScene([pick("dungeon"), press("Generate a dungeon"), (form) => form.dialog!.onMade("d1", left)]).left(), left);
  });

  test("the dialog stays while its own Make takes the room's last scene, and still shows the dungeon", () => {
    const make: Step = (form, props) => {
      props.sceneCount = LIMITS.scenesPerRoom;
      press("Generate a dungeon")(form, props);
    };
    const { form } = newScene([pick("dungeon"), make]);
    assert.ok(form.dialog, "the dialog waits for its answers");
    assert.equal(form.find(kindOfScene), undefined);
    assert.ok(form.find((p) => p.children === SCENES_FULL), "the form gives way to why");
    assert.deepEqual(newScene([pick("dungeon"), make, (f) => f.dialog!.onMade("d1")]).did, ["shows d1", "tool build", "closed"]);
  });

  describe("with its part hidden on this device", () => {
    const items = new Map<string, string>();
    afterEach(() => {
      for (const id of ["dungeon", "builder"] as const) setModuleShown(id, "dm", true);
      Reflect.deleteProperty(globalThis, "localStorage");
    });

    beforeEach(() => void Object.assign(globalThis, { localStorage: { getItem: (k: string) => items.get(k) ?? null, setItem: (k: string, v: string) => void items.set(k, v), removeItem: (k: string) => void items.delete(k) } }));

    test("the kind goes, and a form left on it, with Map builder's hiding too", () => {
      const kinds = (form: Form) => (form.get("Kind of scene", kindOfScene).options as { value: string }[]).map((o) => o.value);
      for (const [part, left] of [["dungeon", ["mat", "map", "builder"]], ["builder", ["mat", "map"]]] as const) {
        const { form } = newScene([pick("dungeon"), (f, props) => (setModuleShown(part, "dm", false), pick("dungeon")(f, props))]);
        assert.deepEqual(kinds(form), left);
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
        assert.equal(newScene([pick("dungeon"), press("Generate a dungeon"), hide]).form.dialog, undefined, part);
        setModuleShown(part, "dm", true);
        assert.equal(newScene([pick("dungeon"), press("Generate a dungeon"), hide, show]).form.dialog, undefined, `${part} shown again`);
      }
    });
  });
});

describe("every scene the form makes", () => {
  test("is shown once and recorded, a battle mat and a builder scene on the grid picked", () => {
    for (const [kind, tool] of [["mat", []], ["builder", ["tool build", "closed"]]] as const) {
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
