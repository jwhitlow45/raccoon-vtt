import "../../components/testing/register.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import type { ReactNode } from "react";
import type { Scene } from "#shared/model.ts";
import type { ClientOp } from "#shared/protocol.ts";
import { createStore } from "zustand/vanilla";
import { room, scene } from "#shared/testutil.ts";

const { createElement } = await import("react");
const { hookPage } = await import("../../components/testing/hooks.ts");
const { live } = await import("../../components/testing/live.ts");
const { RoomProvider } = await import("../../state/view.ts");
const { RoomScope, RoomScopeProvider } = await import("../../state/scope.ts");
const { FolderDialog, useThumbnail } = await import("./SceneMenu.tsx");
const { thumbsSlot } = await import("./thumbs.ts");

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

test("a scene's folder is a choice that starts on where it is, and only Move sends it", () => {
  const sent: ClientOp[] = [];
  let closed = 0;
  const open = (folder: string | undefined, folders: string[]) => {
    const crypt: Scene = scene("crypt", { name: "Crypt", ...(folder === undefined ? {} : { folder }) });
    const hooks = hookPage(RoomProvider({ store: {} as never, actions: { dispatch: (op: ClientOp) => sent.push(op) } as never, ui: {} as never, assets: {} as never, children: null }) as never);
    const dialog = hooks.mount(() => FolderDialog({ scene: crypt, folders, opener: { current: null }, onClose: () => (closed += 1) }));
    const find = (test: (p: Props) => boolean) => elements(dialog.now).find(test);
    return {
      cards: () => find((p) => p.legend === "Folder") as { value: string; options: { label: string }[]; onChange(v: string): void } | undefined,
      name: () => find((p) => p["aria-label"] === "New folder name") as { onChange(e: unknown): void } | undefined,
      move: () => find((p) => p.children === "Move" && "onClick" in p) as { why?: string; onClick(): void },
      settle: () => hooks.settle(),
    };
  };

  const d = open("Act one", ["Act one", "Act two"]);
  assert.deepEqual(d.cards()!.options.map((o) => o.label), ["Act one", "Act two", "No folder", "New folder"]);
  assert.equal(d.cards()!.value, "in:Act one");
  assert.equal(d.move().why, "This scene is here now.");
  // An arrow key goes through the choice, and nothing moves before Move.
  for (const place of ["in:Act two", "none"]) {
    d.cards()!.onChange(place);
    d.settle();
  }
  assert.deepEqual([sent.length, closed, d.move().why], [0, 0, undefined]);
  d.move().onClick();
  assert.deepEqual(sent, [{ t: "scene.update", sceneId: "crypt", patch: { folder: null } }]);
  assert.equal(closed, 1);

  const first = open(undefined, []);
  assert.equal(first.cards(), undefined, "a room with no folder has only a name to give");
  assert.equal(first.move().why, "Name the new folder first.");
  first.name()!.onChange({ target: { value: "Act three" } });
  first.settle();
  first.move().onClick();
  assert.deepEqual(sent.at(-1), { t: "scene.update", sceneId: "crypt", patch: { folder: "Act three" } });
});
