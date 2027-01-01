import "../../components/testing/register.ts";
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { ReactNode } from "react";
import { LIMITS } from "#shared/limits.ts";
import type { RoomState, Scene } from "#shared/model.ts";
import type { ClientOp } from "#shared/protocol.ts";
import { createStore } from "zustand/vanilla";
import { room, scene } from "#shared/testutil.ts";

// The dialog looks where the focus is as its question comes and goes.
Object.assign(globalThis, { document: { body: {}, activeElement: null, querySelectorAll: () => [] } });

const { createElement, useState } = await import("react");
const { hookPage } = await import("../../components/testing/hooks.ts");
const { live } = await import("../../components/testing/live.ts");
const { RoomProvider } = await import("../../state/view.ts");
const { RoomScope, RoomScopeProvider } = await import("../../state/scope.ts");
const { copyFits, FolderDialog, useThumbnail } = await import("./SceneMenu.tsx");
const { thumbsSlot } = await import("./thumbs.ts");

/** A room of `records` scenes, the first two of them the floors of Tower. */
function held(records: number): RoomState {
  const scenes: RoomState["scenes"] = {
    g: scene("g", { name: "Tower", floor: { of: "g", level: 0, name: "Ground floor" } }),
    a: scene("a", { name: "Tower", floor: { of: "g", level: 1, name: "Attic", height: 10 } }),
  };
  for (let i = 2; i < records; i++) scenes[`s${i}`] = scene(`s${i}`);
  return room({ scenes });
}

describe("Duplicate in a room near its limit", () => {
  test("a scene of one floor fits up to the last place", () => {
    assert.equal(copyFits(held(LIMITS.scenesPerRoom - 1), "s2"), true);
    assert.equal(copyFits(held(LIMITS.scenesPerRoom), "s2"), false);
  });

  test("each floor of the copy takes a place, whichever floor asks", () => {
    for (const id of ["g", "a"]) {
      assert.equal(copyFits(held(LIMITS.scenesPerRoom - 2), id), true);
      assert.equal(copyFits(held(LIMITS.scenesPerRoom - 1), id), false);
    }
  });
});

test("Updated is said while the scene's menu is open, and the next menu offers the update again", async () => {
  const crypt = scene("crypt", { name: "Crypt" });
  const scope = new RoomScope();
  // The picture is drawn at once.
  scope.get(thumbsSlot).inFlight.set("crypt", Promise.resolve());
  const store = createStore(() => ({ view: room({ scenes: { crypt } }), roomId: "r1", sceneId: "crypt", connection: "open", pending: [] }));
  let now: ReturnType<typeof useThumbnail>;
  const Line = (props: { open: boolean }) => ((now = useThumbnail(crypt, true, props.open)), null);
  const menu = (open: boolean) =>
    createElement(RoomScopeProvider, { scope, children: createElement(RoomProvider, { store: store as never, actions: {} as never, ui: { notify() {} } as never, assets: {} as never, children: createElement(Line, { open }) }) });
  const page = live(menu(true));
  await now!.run();
  page.settled(() => {});
  assert.equal(now!.done, true);
  page.show(menu(false));
  page.show(menu(true));
  assert.equal(now!.done, false);
  page.unmount();
});

type Props = Record<string, unknown>;
/** Every element in a drawn tree, those given as a prop included, such as a dialog's foot. */
function elements(node: ReactNode | unknown): Props[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  const props = (node as { props?: Props } | null)?.props;
  if (!props) return [];
  return [props, ...["children", "footer", "main", "leave"].flatMap((key) => elements(props[key]))];
}

describe("Move to folder", () => {
  const sent: ClientOp[] = [];
  let closed = 0;
  /** The dialog for Crypt in `folder`, in a room whose other scenes make up `folders`. */
  const open = (folder: string | undefined, folders: string[]) => {
    const crypt: Scene = scene("crypt", { name: "Crypt", ...(folder === undefined ? {} : { folder }) });
    const view = (names: readonly string[]) => room({ scenes: { crypt, ...Object.fromEntries(names.map((name, i) => [`s${i}`, scene(`s${i}`, { folder: name })])) } });
    const store = createStore(() => ({ view: view(folders) }));
    const hooks = hookPage(RoomProvider({ store: store as never, actions: { dispatch: (op: ClientOp) => sent.push(op) } as never, ui: { holdReload() {} } as never, assets: {} as never, children: null }) as never);
    let redraw: (next: (n: number) => number) => void = () => {};
    const dialog = hooks.mount(() => {
      redraw = useState(0)[1];
      return FolderDialog({ scene: crypt, folders, opener: { current: null }, onClose: () => (closed += 1) });
    });
    const find = (test: (p: Props) => boolean) => elements(dialog.now).find(test);
    return {
      cards: () => find((p) => p.legend === "Folder") as { value: string; options: { label: string }[]; onChange(v: string): void } | undefined,
      name: () => find((p) => p["aria-label"] === "New folder name") as { onChange(e: unknown): void } | undefined,
      move: () => find((p) => p.children === "Move" && "onClick" in p) as { why?: string; onClick(): void },
      /** The words that stand over Move, unlike `why`, which a pointer or a screen reader has to ask for. */
      overMove: () => elements((dialog.now as unknown as { props: Props }).props.footer).map((p) => p.children).filter((words) => typeof words === "string" && words !== "Move" && words !== "Cancel"),
      pick(place: string) {
        this.cards()!.onChange(place);
        hooks.settle();
      },
      type(name: string) {
        this.name()!.onChange({ target: { value: name } });
        hooks.settle();
      },
      settle: () => hooks.settle(),
      /** Another DM's rename or move, in the room at once and in the dialog as it draws next. */
      room: (names: readonly string[]) => store.setState({ view: view(names) }),
      drawn(names: readonly string[]) {
        folders = [...names];
        redraw((n) => n + 1);
        hooks.settle();
      },
    };
  };

  test("is a choice that starts on where the scene is, and only Move sends it", () => {
    const d = open("Act one", ["Act one", "Act two"]);
    assert.deepEqual(d.cards()!.options.map((o) => o.label), ["Act one", "Act two", "No folder", "New folder"]);
    assert.equal(d.cards()!.value, "in:Act one");
    assert.equal(d.move().why, "This scene is here now.");
    // An arrow key goes through the choice, and nothing moves before Move.
    for (const place of ["in:Act two", "none"]) d.pick(place);
    assert.deepEqual([sent.length, closed, d.move().why], [0, 0, undefined]);
    d.move().onClick();
    assert.deepEqual(sent, [{ t: "scene.update", sceneId: "crypt", patch: { folder: null } }]);
    assert.equal(closed, 1);
  });

  test("in a room with no folder there is only a name to give, and why Move is off stands over it", () => {
    const d = open(undefined, []);
    assert.equal(d.cards(), undefined);
    assert.equal(d.move().why, "Name the new folder first.");
    assert.deepEqual(d.overMove(), ["Name the new folder first."]);
    d.type("Act three");
    assert.deepEqual(d.overMove(), []);
    d.drawn(["Act two"]);
    assert.equal(d.cards()!.value, "new", "a folder another DM makes meanwhile takes no typed name away");
    d.move().onClick();
    assert.deepEqual(sent.at(-1), { t: "scene.update", sceneId: "crypt", patch: { folder: "Act three" } });
  });

  test("a folder that another DM renames is chosen no more, and Move never makes it again", () => {
    const d = open("Act one", ["Act one", "Act two"]);
    const before = [sent.length, closed];
    d.pick("in:Act two");
    // The rename is in the room and not drawn yet.
    d.room(["Act one", "Act three"]);
    d.move().onClick();
    d.settle();
    assert.deepEqual([[sent.length, closed], d.cards()!.value], [before, "in:Act one"]);

    d.drawn(["Act one", "Act three"]);
    d.pick("in:Act three");
    d.drawn(["Act one", "Act four"]);
    assert.deepEqual([d.cards()!.value, d.move().why], ["in:Act one", "This scene is here now."]);
    d.drawn(["Act one", "Act three"]);
    assert.equal(d.cards()!.value, "in:Act one", "nor is it chosen by itself as its name comes back");
    assert.deepEqual([sent.length, closed], before);
  });
});
