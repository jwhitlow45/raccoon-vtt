import "../../components/testing/register.ts";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { createRequire } from "node:module";
import { describe, test } from "node:test";
import type { ReactElement, ReactNode } from "react";
import { createStore } from "zustand/vanilla";

(createRequire(import.meta.url)("react-dom") as { createPortal(children: unknown): unknown }).createPortal = (children) => children;
Object.assign(globalThis, { document: { body: {}, activeElement: null } });

const { Dialog, DiscardQuestion } = await import("../../components/Dialog.tsx");
const { AskRow, Main } = await import("../../components/kinds/index.ts");
const { elementsIn, hookPage } = await import("../../components/testing/hooks.ts");
const { RoomProvider } = await import("../../state/view.ts");
const { useMakerControl } = await import("../sound/music/Maker.tsx");
const { CalendarDialog, STARTING_MONTHS } = await import("./CalendarDialog.tsx");
const { DateFieldsEditor } = await import("./DateFieldsEditor.tsx");
const { SetTimeDialog } = await import("./SetTimeDialog.tsx");

type Element = ReactElement<Record<string, unknown>>;

/** One of the clock's dialogs with its hooks run: what its status line says, and its presses. */
function opened(draw: () => ReactNode) {
  const store = createStore(() => ({ view: { encounter: null } }));
  const page = hookPage(RoomProvider({ store: store as never, actions: { dispatch: () => null } as never, ui: { holdReload() {} } as never, children: null }) as ReactElement);
  const dialog = page.mount(draw);
  const all = () => elementsIn(dialog.now);
  const props = () => all().find((e) => e.type === Dialog)!.props;
  const act = (run: () => void) => {
    run();
    page.settle();
  };
  return {
    all,
    act,
    status: () => props().status as Element | undefined,
    asks: () => (props().status as Element | undefined)?.type === DiscardQuestion,
    cancel: () => act(props().onClose as () => void),
    main: () => act(elementsIn(props().footer as ReactNode).find((e) => e.props.variant === "primary")!.props.onClick as () => void),
  };
}

describe("the main button answers the question Cancel asked, so what it says shows", () => {
  test("Calendar: Save on a month with no such days says why", () => {
    const calendar = opened(() => CalendarDialog({ initial: STARTING_MONTHS, clock: null, onClose: () => assert.fail("it closed") }));
    calendar.act(() => (calendar.all().find((e) => e.props["aria-label"] === "Days in Month 1")!.props.onChange as (e: unknown) => void)({ target: { value: "none" } }));
    calendar.cancel();
    assert.equal(calendar.asks(), true);
    calendar.main();
    assert.equal(calendar.asks(), false);
    assert.ok(calendar.status(), "the reason stands in its place");
    // The same reason again, after the question came back.
    calendar.cancel();
    calendar.main();
    assert.deepEqual([calendar.asks(), calendar.status() !== undefined], [false, true]);
  });

  test("Set the date and time: Set on a day the month has not marks the field, and Cancel asks again after it", () => {
    const time = opened(() => SetTimeDialog({ clock: { at: 0, calendar: STARTING_MONTHS } as never, opener: { current: null }, onClose: () => assert.fail("it closed") }));
    const fields = () => time.all().find((e) => e.type === DateFieldsEditor)!.props as { value: object; showErrors: boolean; onChange(value: object): void };
    time.act(() => fields().onChange({ ...fields().value, day: "99" }));
    time.cancel();
    assert.equal(time.asks(), true);
    time.main();
    assert.deepEqual([time.asks(), fields().showErrors], [false, true]);
    time.cancel();
    assert.equal(time.asks(), true);
  });

  test("the playlist maker: its question takes Save's place, Keep editing brings Save back, and the next Cancel asks again", () => {
    let left = 0;
    const page = hookPage();
    const draft = { base: null, playlistId: "p", name: "Harbor", sounds: [], shuffle: false, repeat: "all", fade: 0, tab: "tracks" };
    const maker = page.mount(() => useMakerControl({ draft: draft as never, stored: undefined, sounds: {}, playingIt: false, actions: { newId: () => "p", dispatch: () => null }, room: () => ({ playlists: {}, sounds: {} }), setDraft() {}, onSaved() {} }));
    const foot = (type: unknown) => elementsIn(maker.now.footer).find((e) => e.type === type);
    const leave = () => {
      maker.now.leave(() => (left += 1));
      page.settle();
    };
    leave();
    assert.equal(maker.now.asking, true);
    assert.equal(foot(Main), undefined, "no Save beside the question");
    (foot(AskRow)!.props.onLeave as () => void)();
    page.settle();
    assert.deepEqual([maker.now.asking, foot(Main) !== undefined], [false, true]);
    leave();
    assert.deepEqual([maker.now.asking, left], [true, 0]);
  });
});

test("every form that asks through useDiscard lets its main button answer", () => {
  const root = new URL("../../", import.meta.url);
  const asking = readdirSync(root, { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".tsx") && /= useDiscard\(/.test(readFileSync(new URL(f, root), "utf8")));
  assert.ok(asking.length >= 5, asking.join(", "));
  for (const file of asking) assert.match(readFileSync(new URL(file, root), "utf8"), /\bstay\(\);/, file);
});
