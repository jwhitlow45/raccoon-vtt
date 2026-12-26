import "../../components/testing/register.ts";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { describe, test } from "node:test";
import type { ReactElement, ReactNode } from "react";
import type { Character } from "#shared/model.ts";
import { character, room as roomOf } from "#shared/testutil.ts";

// A dialog draws in place, since there is no page body for it.
(createRequire(import.meta.url)("react-dom") as { createPortal(children: unknown): unknown }).createPortal = (children) => children;
Object.assign(globalThis, { document: { body: {}, activeElement: null, querySelectorAll: () => [] } });

const { DiscardQuestion, Dialog } = await import("../../components/Dialog.tsx");
const { elementsIn } = await import("../../components/testing/hooks.ts");
const { useBackClose } = await import("../../lib/backClose.ts");
const { Remove, Step } = await import("../../components/kinds/index.ts");
const { DiscardFoot } = await import("../clock/DiscardFoot.tsx");
const { floating } = await import("../../lib/backClose.testing.ts");
const { RoomScope, RoomScopeProvider } = await import("../../state/scope.ts");
const { keptEditsSlot } = await import("../edits/kept.ts");
const { Device } = await import("../edits/testing.ts");
const { RoomProvider } = await import("../../state/view.ts");
const { ResourceSheet, OwnFields } = await import("../resources/ResourceSheet.tsx");
const { ClassesSheet } = await import("../slots/ClassesSheet.tsx");
const { SheetDialog } = await import("./SheetDialog.tsx");
const { useEffect, useState } = await import("react");

const RAGE = { id: "rage", name: "Rage", max: 3, used: 1, reset: "long" as const };
const bree = character("bree", { name: "Bree", level: 5, classes: [{ id: "fighter", level: 5 }], resources: [RAGE] }) as Character;
// A question takes no answer for its first half second.
const now = performance.now.bind(performance);
let ahead = 0;
performance.now = () => now() + ahead;
const later = () => void (ahead += 1_000);
/** What the status line says while a sheet asks (DiscardQuestion). */
const ASKS = "Throw away your changes?";
const NOT_SENT = "Not saved. That could not be sent. Check it and try again.";
type Element = ReactElement<Record<string, unknown>>;
type Answer = (answer: "ok" | "refused", refusal?: { text: string }) => void;

/** One of the sheets on a phone, over a panel, with its own dialog's hooks run: what shows, its presses and the viewer's Back. */
function sheetOver(draw: (onClose: () => void) => ReactNode, sends: "taken" | "null" = "taken") {
  const sent: { op: unknown; answer: Answer }[] = [];
  const actions = {
    newId: () => "id",
    dispatch: (op: unknown, options: { onAnswer: Answer }) => (sends === "null" ? null : sent.push({ op, answer: options.onAnswer })),
  };
  const confirmed = roomOf({ characters: { bree } });
  const shown = { confirmed, view: confirmed, toasts: [] };
  const store = { getState: () => shown, subscribe: () => () => {} };
  const scope = new RoomScope();
  // A member's page, whose device keeps what the room did not take.
  const kept = scope.get(keptEditsSlot);
  kept.place = { prefix: "edits.", storage: new Device(), post() {} };
  const room = floating(
    RoomProvider({ store: store as never, actions: actions as never, ui: { notify() {}, dismissToast() {}, holdReload() {} } as never, children: null }) as ReactElement,
    RoomScopeProvider({ scope, children: null }) as ReactElement,
  );
  const openPanel = () => room.mount(() => {
    const [open, setOpen] = useState(true);
    useBackClose(open, () => setOpen(false), "room");
    return open;
  });
  let panel = openPanel();
  let open = true;
  const sheet = room.mount(() => {
    const [, setEdits] = useState<unknown>(null);
    useEffect(() => kept.store.subscribe(setEdits), []);
    const tree = draw(() => (open = false));
    const props = elementsIn(tree).find((e) => e.type === SheetDialog)!.props;
    Dialog((SheetDialog(props as never) as Element).props as never);
    return tree;
  });
  const all = () => elementsIn(sheet.now);
  const dialog = () => all().find((e) => e.type === SheetDialog)!.props;
  const act = (run: () => void) => {
    run();
    room.settle();
  };
  return {
    room,
    sent,
    act,
    all,
    panelOpen: () => panel.now,
    /** The side panel turns into a sheet, which comes up after the dialog already open. */
    turn() {
      panel.unmount();
      room.settle();
      panel = openPanel();
      room.settle();
    },
    isOpen: () => open,
    /** The status line: the question, or its words. */
    status: () => {
      const status = dialog().status as Element | null;
      return status?.type === DiscardQuestion ? ASKS : ((status?.props.children as string | undefined) ?? null);
    },
    cancel: () => act(dialog().onClose as () => void),
    discard: () => act(all().find((e) => e.type === DiscardFoot)!.props.onDiscard as () => void),
    submit: () => act(() => (all().find((e) => e.type === "form")!.props.onSubmit as (e: unknown) => void)({ preventDefault() {} })),
    end() {
      sheet.unmount();
      panel.unmount();
      room.settle();
    },
  };
}
type Sheet = ReturnType<typeof sheetOver>;

const opener = { current: null };
const classes = (sends?: "null") => sheetOver((onClose) => ClassesSheet({ character: bree, opener, onClose }), sends);
const resource = (sends?: "null") => sheetOver((onClose) => ResourceSheet({ character: bree, mode: { kind: "edit", id: "rage" }, opener, onClose }), sends);

/** What a component without hooks draws, from its element. */
const drawnBy = (e: Element) => elementsIn((e.type as (props: unknown) => ReactNode)(e.props));
/** The level field of the Classes sheet's one row: `onPending` as each digit is typed, `onCommit` as it loses focus. */
const level = (sheet: Sheet) => {
  const row = sheet.all().find((e) => "row" in e.props)!;
  const step = drawnBy(row).find((e) => e.type === Step)!.props as { onPending(n: number | null | undefined): void; onChange(n: number): void };
  return { onPending: step.onPending, onCommit: step.onChange };
};
const own = (sheet: Sheet) => sheet.all().find((e) => e.type === OwnFields)!.props as { draft: { name: string }; onChange(draft: object): void };
const typed = {
  classes: (sheet: Sheet) => sheet.act(() => level(sheet).onCommit(6)),
  resource: (sheet: Sheet) => sheet.act(() => own(sheet).onChange({ ...own(sheet).draft, name: "Fury" })),
};

for (const [name, open, type] of [["the Classes sheet", classes, typed.classes], ["the class resource sheet", resource, typed.resource]] as const) {
  describe(name, () => {
    test("two Backs with something typed: the first asks and the second means no, and Discard alone closes it, with the panel under it left open", () => {
      const sheet = open();
      type(sheet);
      sheet.room.back();
      assert.deepEqual([sheet.isOpen(), sheet.status(), sheet.panelOpen()], [true, ASKS, true]);
      sheet.room.back();
      assert.equal(sheet.status(), ASKS, "a second one at once is no answer yet");
      later();
      sheet.room.back();
      assert.deepEqual([sheet.isOpen(), sheet.status(), sheet.panelOpen(), sheet.room.inRoom], [true, null, true, true]);
      sheet.room.back();
      sheet.discard();
      assert.deepEqual([sheet.isOpen(), sheet.panelOpen(), sheet.room.inRoom], [false, true, true]);
      sheet.end();
    });

    test("on a tablet turned with it open, Back still asks, the next means no, and Discard closes only it", () => {
      const sheet = open();
      type(sheet);
      sheet.turn();
      sheet.room.back();
      assert.deepEqual([sheet.isOpen(), sheet.status(), sheet.panelOpen()], [true, ASKS, true]);
      sheet.room.back();
      assert.equal(sheet.status(), ASKS, "a second one at once is no answer yet");
      later();
      sheet.room.back();
      assert.deepEqual([sheet.isOpen(), sheet.status(), sheet.panelOpen(), sheet.room.inRoom], [true, null, true, true]);
      sheet.room.back();
      sheet.discard();
      assert.deepEqual([sheet.isOpen(), sheet.panelOpen(), sheet.room.inRoom], [false, true, true]);
      sheet.end();
    });

    test("a Save that could not be sent says so, in place of the question", () => {
      const sheet = open("null");
      type(sheet);
      sheet.cancel();
      assert.equal(sheet.status(), ASKS);
      sheet.submit();
      assert.equal(sheet.status(), NOT_SENT);
      // The same words again, after the question came back.
      sheet.cancel();
      assert.equal(sheet.status(), ASKS);
      sheet.submit();
      assert.equal(sheet.status(), NOT_SENT);
      sheet.end();
    });

    test("a Save answers the question: refused, it shows why, and the next Cancel asks again", () => {
      const sheet = open();
      type(sheet);
      sheet.cancel();
      sheet.submit();
      assert.equal(sheet.sent.length, 1);
      assert.equal(sheet.status(), null);
      sheet.act(() => sheet.sent[0]!.answer("refused", { text: "Not saved. Not now." }));
      assert.equal(sheet.status(), "Not saved. Not now.");
      sheet.cancel();
      assert.deepEqual([sheet.isOpen(), sheet.status()], [true, ASKS]);
      sheet.end();
    });
  });
}

test("the class resource sheet's own refusal shows in place of the question, on Save and on Remove", () => {
  const sheet = resource("null");
  sheet.act(() => own(sheet).onChange({ ...own(sheet).draft, name: " " }));
  sheet.cancel();
  assert.equal(sheet.status(), ASKS);
  sheet.submit();
  assert.equal(sheet.status(), "Give it a name.");
  sheet.cancel();
  sheet.act(sheet.all().find((e) => e.type === Remove)!.props.onRemove as () => void);
  assert.equal(sheet.status(), NOT_SENT);
  sheet.end();
});

describe("a level still being typed in the Classes sheet", () => {
  test("counts as unsaved, so Back and Cancel ask before it goes", () => {
    const sheet = classes();
    sheet.act(() => level(sheet).onPending(12));
    sheet.room.back();
    assert.deepEqual([sheet.isOpen(), sheet.status(), sheet.panelOpen()], [true, ASKS, true]);
    sheet.end();
  });

  test("an emptied level counts too, and one typed back to what it was does not", () => {
    const sheet = classes();
    sheet.act(() => level(sheet).onPending(null));
    sheet.cancel();
    assert.equal(sheet.status(), ASKS);
    sheet.act(() => level(sheet).onPending(undefined));
    assert.equal(sheet.status(), null, "a digit typed after the question takes it back");
    sheet.cancel();
    assert.equal(sheet.isOpen(), false);
    sheet.end();
  });

  test("the field commits as the Cancel that asked takes its focus: the question stands", () => {
    const sheet = classes();
    sheet.act(() => level(sheet).onPending(12));
    sheet.cancel();
    sheet.act(() => {
      level(sheet).onCommit(12);
      level(sheet).onPending(undefined);
    });
    assert.equal(sheet.status(), ASKS);
    sheet.end();
  });
});
