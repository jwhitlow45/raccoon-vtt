import "../../components/testing/register.ts";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { createRequire } from "node:module";
import { describe, test } from "node:test";
import type { ReactElement, ReactNode } from "react";
import { createStore } from "zustand/vanilla";
import { PRESS_AGAIN_MS } from "../../lib/pressAgain.ts";

(createRequire(import.meta.url)("react-dom") as { createPortal(children: unknown): unknown }).createPortal = (children) => children;
Object.assign(globalThis, { document: { body: {}, activeElement: null, querySelectorAll: () => [] } });

const { Dialog, DiscardQuestion } = await import("../../components/Dialog.tsx");
const { AskRow, Main } = await import("../../components/kinds/index.ts");
const { elementsIn, hookPage } = await import("../../components/testing/hooks.ts");
const { RoomScope, RoomScopeProvider } = await import("../../state/scope.ts");
const { RoomProvider } = await import("../../state/view.ts");
const { useMakerControl } = await import("../sound/music/Maker.tsx");
const { CalendarDialog, STARTING_MONTHS } = await import("./CalendarDialog.tsx");
const { DateFieldsEditor } = await import("./DateFieldsEditor.tsx");
const { DiscardFoot } = await import("./DiscardFoot.tsx");
const { SetTimeDialog } = await import("./SetTimeDialog.tsx");
const { useDiscard } = await import("./useDiscard.ts");

type Element = ReactElement<Record<string, unknown>>;

/** One of the clock's dialogs with its hooks run: what its status line says, and its presses. */
function opened(draw: () => ReactNode) {
  const store = createStore(() => ({ view: { encounter: null } }));
  const page = hookPage(RoomProvider({ store: store as never, actions: { dispatch: () => null } as never, ui: { holdReload() {} } as never, children: null }) as ReactElement, RoomScopeProvider({ scope: new RoomScope(), children: null }));
  const dialog = page.mount(draw);
  const all = () => elementsIn(dialog.now);
  const props = () => all().find((e) => e.type === Dialog)!.props;
  const act = (run: () => void) => {
    run();
    page.settle();
  };
  const foot = (type: unknown) => elementsIn(DiscardFoot((props().footer as ReactElement<Parameters<typeof DiscardFoot>[0]>).props)).find((e) => e.type === type);
  return {
    all,
    act,
    status: () => props().status as Element | undefined,
    asks: () => (props().status as Element | undefined)?.type === DiscardQuestion,
    cancel: () => act(props().onClose as () => void),
    /** A control the foot draws now, by its kind. */
    foot,
    main: () => act(foot(Main)!.props.onClick as () => void),
    /** The question's two answers. */
    answer: (what: "onLeave" | "onRemove") => act(foot(AskRow)!.props[what] as () => void),
  };
}

describe("the question Cancel asks takes the main button's place", () => {
  test("Calendar: no Save beside the question, and after Keep editing Save on a month with no such days says why", () => {
    const calendar = opened(() => CalendarDialog({ initial: STARTING_MONTHS, clock: null, onClose: () => assert.fail("it closed") }));
    calendar.act(() => (calendar.all().find((e) => e.props["aria-label"] === "Days in Month 1")!.props.onChange as (e: unknown) => void)({ target: { value: "none" } }));
    calendar.cancel();
    assert.deepEqual([calendar.asks(), calendar.foot(Main)], [true, undefined]);
    calendar.answer("onLeave");
    assert.equal(calendar.asks(), false);
    calendar.main();
    assert.ok(calendar.status(), "the reason stands in the question's place");
    // The question again, over the reason, which is back once it is answered.
    calendar.cancel();
    assert.equal(calendar.asks(), true);
    calendar.answer("onLeave");
    assert.deepEqual([calendar.asks(), calendar.status() !== undefined], [false, true]);
  });

  test("Set the date and time: Enter in a field answers it too, on a day the month has not it marks the field, Cancel asks again after it, and Discard leaves", () => {
    let left = 0;
    const time = opened(() => SetTimeDialog({ clock: { at: 0, calendar: STARTING_MONTHS } as never, opener: { current: null }, onClose: () => (left += 1) }));
    const fields = () => time.all().find((e) => e.type === DateFieldsEditor)!.props as { value: object; showErrors: boolean; onChange(value: object): void };
    time.act(() => fields().onChange({ ...fields().value, day: "99" }));
    time.cancel();
    assert.equal(time.asks(), true);
    time.act(() => (time.all().find((e) => e.type === "form")!.props.onSubmit as (e: unknown) => void)({ preventDefault() {} }));
    assert.deepEqual([time.asks(), fields().showErrors], [false, true]);
    time.cancel();
    assert.deepEqual([time.asks(), left], [true, 0]);
    time.answer("onRemove");
    assert.equal(left, 1);
  });

  test("the playlist maker: its question takes Save's place, Keep editing brings Save back, and the next Cancel asks again", () => {
    let left = 0;
    const page = hookPage();
    const draft = { base: null, playlistId: "p", name: "Harbor", sounds: [], shuffle: false, repeat: "all", fade: 0, tab: "tracks" };
    const maker = page.mount(() => useMakerControl({ draft: draft as never, stored: undefined, sounds: {}, playingIt: false, actions: { newId: () => "p", dispatch: () => null }, room: () => ({ playlists: {}, sounds: {} }), edit: { saving: false, clash: null, problem: null, back() {}, newId: () => "p", save() {}, create() {}, discard() {} }, pressed: "save", press() {}, setDraft() {}, close: () => (left += 1) }));
    const foot = (type: unknown) => elementsIn(maker.now.footer).find((e) => e.type === type);
    const leave = () => {
      maker.now.leave();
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
    (foot(AskRow)!.props.onRemove as () => void)();
    assert.equal(left, 1);
  });
});

test("every form that asks through useDiscard lets its main button answer", () => {
  const root = new URL("../../", import.meta.url);
  const asking = readdirSync(root, { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".tsx") && /= useDiscard\(/.test(readFileSync(new URL(f, root), "utf8")));
  assert.ok(asking.length >= 5, asking.join(", "));
  for (const file of asking) assert.match(readFileSync(new URL(file, root), "utf8"), /\bstay\(\);/, file);
});

test("every editor that asks closes by Discard alone: Escape, the cross and Back go through useAskedClose, which means no while the question stands", () => {
  const root = new URL("../../", import.meta.url);
  const asking = readdirSync(root, { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".tsx") && !f.endsWith("components/Dialog.tsx") && /<DiscardQuestion \/>/.test(readFileSync(new URL(f, root), "utf8")));
  assert.ok(asking.length >= 10, asking.join(", "));
  for (const file of asking) {
    const text = readFileSync(new URL(file, root), "utf8");
    // A form in a panel is no dialog: its question takes Escape through its AskRow (useEscapeStep).
    if (file.endsWith("LeaveRow.tsx")) continue;
    assert.match(text, /useAskedClose\(|= useDiscard\(/, file);
    assert.doesNotMatch(text, /onClose=\{leave\}/, file);
    // Its words name no change, so an edit under it ends the question: here, or in the AskRow that says it is about the draft (kinds/Remove.tsx useEndsUnseen).
    assert.match(text, /= useDiscard\(|<AskRow about=\{aboutOf\(((state\.)?draft|typed)\b/, `${file}: an edit ends the question`);
  }
});

describe("closing an editor other than by its buttons", () => {
  test("asks with changes, means no from half a second later, and leaves only by the button that asks", async () => {
    let left = 0;
    const page = hookPage(RoomProvider({ store: {} as never, actions: {} as never, ui: { holdReload() {} } as never, children: null }) as ReactElement);
    const form = page.mount(() => useDiscard(true, () => (left += 1)));
    const press = (what: "onClose" | "leave") => {
      form.now[what]();
      page.settle();
      return [form.now.armed, left];
    };
    assert.deepEqual(press("onClose"), [true, 0]);
    assert.deepEqual(press("onClose"), [true, 0], "the second half of a double press leaves the question to be read");
    await new Promise((then) => setTimeout(then, PRESS_AGAIN_MS + 20));
    assert.deepEqual(press("onClose"), [false, 0], "no");
    assert.deepEqual(press("onClose"), [true, 0], "and the next one asks again");
    assert.deepEqual(press("leave"), [true, 1]);
  });

  test("closes at once with no changes", () => {
    let left = 0;
    const page = hookPage(RoomProvider({ store: {} as never, actions: {} as never, ui: { holdReload() {} } as never, children: null }) as ReactElement);
    page.mount(() => useDiscard(false, () => (left += 1))).now.onClose();
    assert.equal(left, 1);
  });
});
