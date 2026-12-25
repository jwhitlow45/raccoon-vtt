import "../../components/testing/register.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { createStore } from "zustand/vanilla";
import { DM, room } from "#shared/testutil.ts";

const { createElement } = await import("react");
const { renderToStaticMarkup } = await import("react-dom/server");
const { RoomProvider } = await import("../../state/view.ts");
const { RoomScope, RoomScopeProvider } = await import("../../state/scope.ts");
const { ShowHandoutForm } = await import("./HandoutsSection.tsx");
const { handoutDraftSlot } = await import("./draft.ts");
const { handoutUploadSlot } = await import("./hold.ts");

/** The words beside Show, in the dialog's foot, without those kept for a screen reader. */
function foot(set: (scope: InstanceType<typeof RoomScope>) => void = () => {}): string {
  const scope = new RoomScope();
  set(scope);
  // A server's rendering reads a store as it began.
  for (const slot of [scope.get(handoutDraftSlot), scope.get(handoutUploadSlot)] as { getState(): unknown; getInitialState(): unknown }[]) slot.getInitialState = slot.getState;
  const store = createStore(() => ({ view: room(), roomId: "r1", you: DM, sceneId: "s1", connection: "open", pending: [], local: { selectedIds: [], multi: false } }));
  const html = renderToStaticMarkup(
    createElement(RoomScopeProvider, {
      scope,
      children: createElement(RoomProvider, {
        store: store as never,
        actions: {} as never,
        ui: { notify() {}, holdReload() {} } as never,
        assets: { url: () => "x.png" } as never,
        children: createElement(ShowHandoutForm, { members: {}, docs: {}, formRef: { current: null }, onViewDoc() {}, onViewImage() {}, onClose() {}, frame: ({ buttons }) => buttons }),
      }),
    }),
  );
  return html.replace(/<span[^>]* hidden=""[^>]*>[^<]*<\/span>/g, "").replace(/<[^>]+>/g, " ");
}

test("why Show is off stands beside it, since the picks may be scrolled away, and goes once a picture is picked", () => {
  assert.match(foot(), /Pick an image or a PDF first\./);
  assert.match(foot((scope) => scope.get(handoutUploadSlot).setState({ status: "Uploading…" })), /Wait until the picture is here\./);
  assert.doesNotMatch(
    foot((scope) => scope.get(handoutDraftSlot).setState({ pick: { kind: "image", asset: { id: "a1" } } } as never)),
    /Pick an image|Wait until/,
  );
});
