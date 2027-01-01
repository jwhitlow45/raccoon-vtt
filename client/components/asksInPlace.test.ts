import "./testing/register.ts";
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { ReactNode } from "react";
import { createStore } from "zustand/vanilla";
import type { RoomState } from "#shared/model.ts";
import { room } from "#shared/testutil.ts";
import { clientFiles } from "../../scripts/style-drift.ts";
import { PRESS_AGAIN_MS } from "../lib/pressAgain.ts";
import type { ChipItem } from "../pages/chipMenus.ts";
import type { Live } from "./testing/live.ts";

const { createElement } = await import("react");
const { live } = await import("./testing/live.ts");
const { ArrivalBox } = await import("../features/scenes/ArrivalNotice.tsx");
const { SheetHeader } = await import("./SheetHeader.tsx");
const { useChipHost } = await import("../pages/ChipMenus.tsx");
const { anywayId } = await import("../pages/chipMenus.ts");
const { RoomProvider } = await import("../state/view.ts");
const { RoomScope, RoomScopeProvider } = await import("../state/scope.ts");

/*
 * A question asked in place, such as "Tap again to delete", takes no answer
 * for half a second, since the second half of a careless double tap would
 * give it. A Remove keeps that time by itself (kinds/asking.ts), and any
 * other by the hooks of useAnswers.ts. A place that asks beside the button is
 * marked too, for the page's own guard (lib/doubleTap.ts ASKS), which knows
 * the mark but not the question, and hears no press of a screen reader's.
 */

describe("a question asked in place", () => {
  test("of the notice after a new scene, whose Move players here turns into Move anyway under the focus, takes no second Enter", () => {
    let moves = 0;
    const scene = { id: "crypt", name: "Crypt" } as never;
    const notice = (question: string | null) => createElement(ArrivalBox, { shown: { t: "made", floor: scene, scene, players: null, busy: false } as never, question, refused: null, moving: false, compact: false, onMove: () => (moves += 1), onPlace() {}, onLeave() {} });
    const page = live(notice(null));
    /** Enter on the button that moves, whose click has the `detail` of a key's. */
    const enter = (at: number) => page.fire(page.page.body.all().find((n) => n.type === "button" && n.words.startsWith("Move"))!, "onClick", { detail: 0, timeStamp: at });
    enter(performance.now());
    const first = performance.now();
    page.show(notice("Fog is off here."));
    enter(first + 200);
    assert.equal(moves, 1, "the press that asked");
    enter(first + PRESS_AGAIN_MS + 100);
    assert.equal(moves, 2, "and the answer");
  });
});

/** Something of the room's drawn for real. */
function inRoom(view: RoomState, child: ReactNode): Live {
  const store = createStore(() => ({ view, floorView: view, confirmed: view, you: { memberId: "dm1", role: "dm" }, roomId: "r1", sceneId: "s1", projectedSceneId: "s1", connection: "open", pending: [], local: { selectedIds: [], multi: false } }));
  return live(
    createElement(RoomScopeProvider, {
      scope: new RoomScope(),
      children: createElement(RoomProvider, {
        store: store as never,
        actions: {} as never,
        ui: { notify() {} } as never,
        assets: { url: () => "" } as never,
        children: child,
      }),
    }),
  );
}

describe("a question beside the button that asks it", () => {
  test("of a menu's item takes none either, nor does the menu close on one", () => {
    const runs: string[] = [];
    const item = (id: string) => ({ id, title: id, role: "action", run: (_env: unknown, opts?: { confirmed?: boolean }) => (opts?.confirmed ? (runs.push(id), { t: "done" }) : { t: "ask", warning: "Fog is off.", anyway: "Anyway" }) }) as unknown as ChipItem;
    const items = ["here", "reveal"].flatMap((id) => [item(id), { ...item(id), id: anywayId(id), run: () => item(id).run({} as never, { confirmed: true }) }]);
    let host!: ReturnType<typeof useChipHost>;
    function Menu() {
      host = useChipHost({ open: true, close() {} } as never);
      return null;
    }
    const page = inRoom(room(), createElement(Menu));
    const pick = (id: string, at: number) => page.settled(() => host.pick({} as never, items, id, at));
    assert.equal(pick("here", performance.now()), "stay");
    assert.equal(pick("reveal", performance.now()), "stay");
    const asked = performance.now();
    assert.equal(pick(anywayId("reveal"), asked + 200), "stay");
    assert.deepEqual([runs, host.ask?.id], [[], "reveal"]);
    assert.equal(pick(anywayId("reveal"), asked + PRESS_AGAIN_MS + 100), undefined);
    assert.deepEqual(runs, ["reveal"]);
    page.unmount();
  });

  test("of a header's Back takes none", () => {
    let presses = 0;
    const header = (armed: string | null) => createElement(SheetHeader, { title: "New encounter", back: { label: "Back to Encounters", armed, onBack: () => (presses += 1), onStay() {} } });
    const page = live(header(null));
    const press = (at: number) => page.click(page.page.body.all().find((n) => n.type === "button")!, at);
    press(performance.now());
    const asked = performance.now();
    page.show(header("Discard changes?"));
    press(asked + 200);
    assert.equal(presses, 1, "the press that asked");
    press(asked + PRESS_AGAIN_MS + 100);
    assert.equal(presses, 2, "and the answer");
    page.unmount();
  });
});

/** How a file asks in place, by what holds the answer back, and the files that do. One that asks no more may leave its list. */
const WAYS: { what: string; asks: RegExp; files: readonly string[] }[] = [
  { what: "a control's armed", asks: /<(?!SheetDialog\b)[A-Z]\w*\b(?:[^<>]|=>|<[^<>]*>)*?\sarmed(?=[\s=>/])/, files: ["client/components/kinds/Remove.tsx"] },
  { what: "useAnswers, in a control of its own", asks: /\buseAnswers\(/, files: ["client/components/SheetHeader.tsx", "client/components/useAnswers.ts", "client/features/scenes/ArrivalNotice.tsx"] },
  { what: "useAnswersOnceRead, in a question that stands open", asks: /\buseAnswersOnceRead\(/, files: ["client/components/kinds/Remove.tsx", "client/components/useAnswers.ts", "client/features/display/HandoutFrame.tsx", "client/features/display/TvMenu.tsx", "client/features/edits/Versions.tsx", "client/features/pins/PinPane.tsx", "client/features/scenes/SceneList.tsx", "client/features/tokens/CharactersPanel.tsx"] },
  { what: "useAnswersAbout, in a deed done from several places", asks: /\buseAnswersAbout\(/, files: ["client/components/Dialog.tsx", "client/components/useAnswers.ts", "client/features/search/SearchSheet.tsx", "client/pages/ChipMenus.tsx"] },
  { what: "the page's guard, where the question or its header is marked", asks: /\.\.\.\(?[^)}]*\bASKS\b/, files: ["client/components/Dialog.tsx", "client/components/SheetHeader.tsx", "client/features/search/SearchSheet.tsx", "client/pages/ChipMenus.tsx"] },
  { what: "the header's Back", asks: /\barmed: [^,;]*\?/, files: ["client/features/encounters/EncountersPanel.tsx", "client/features/panels.ts", "client/features/tokens/CharactersPanel.tsx", "client/features/tokens/CompanionsSection.tsx"] },
];

/** Words that ask for another press, and the files that hold some and no control that waits. */
const WORDS = /\b(?:(?:Tap|Click|Press) (?:Apply )?again|press again|Sure\?)/;
const WORDS_ONLY: Record<string, string> = {
  "client/components/kinds/asking.ts": "a Remove's",
  "client/features/dice/apply.ts": "a chip or a toast's button counts a second press half a second after the first (pressed)",
  "client/features/dice/groupSave/landings.ts": "the same, for a group save (GroupSave.tsx doApply)",
  "client/features/tokens/hpDraft.ts": "the same, for an HP entry (applyEntry)",
  "client/pages/RoomToolbar.tsx": "a tool's own button, which shows and hides its options",
};

describe("every question asked in place", () => {
  const files = clientFiles().filter((f) => !/testutil|testing/.test(f.path));

  test("is one whose answer waits", () => {
    const unlisted = WAYS.flatMap((way) => files.filter((f) => way.asks.test(f.text) && !way.files.includes(f.path)).map((f) => `${f.path}: ${way.what}`));
    assert.deepEqual(unlisted, [], "see that a double tap does not answer it, then list it");
    const words = files.filter((f) => WORDS.test(f.text) && !(f.path in WORDS_ONLY) && !WAYS.some((way) => way.asks.test(f.text)));
    assert.deepEqual(words.map((f) => f.path), [], "asks for a second press and has no control that waits for it");
  });

  test("and one marked for the page's guard waits in its own deed too", () => {
    const marked = files.filter((f) => /\.\.\.\(?[^)}]*\bASKS\b/.test(f.text));
    assert.ok(marked.length > 0);
    assert.deepEqual(marked.filter((f) => !/\buseAnswers(?:About)?\(/.test(f.text)).map((f) => f.path), []);
  });

  test("and no Cancel turns into its question: the two answers take the row's place (DiscardFoot, LeaveRow, AskRow)", () => {
    const turning = files.filter((f) => /<Leave\b(?:[^<>]|=>)*>\s*\{(?:[\w.]+ \? DISCARD\w*|!?[\w.]*(?:[aA]rmed|[aA]sk\w*|[lL]eaving) \? [^<>{}]*"Cancel"|\w+\.says\(DISCARD)/.test(f.text));
    assert.deepEqual(turning.map((f) => f.path), []);
  });

  test("with no control outside the kinds that takes being armed as a prop", () => {
    // Press is what a Remove draws itself with, and keeps its own time.
    const around = new Set(files.flatMap((f) => [...f.text.matchAll(/<([A-Z]\w*)\b(?:[^<>]|=>|<[^<>]*>)*?\sarmed(?=[\s=>/])/g)].map((m) => m[1]!)));
    for (const name of ["Press", "SheetDialog"]) around.delete(name);
    assert.deepEqual([...around], []);
  });

  test("and no button is drawn in the armed look without waiting", () => {
    const ARMED = /\bstate=(?:"armed"|\{[^{}]*"armed")|\bwear\([^()]*"armed"/;
    const drawn = files.filter((f) => ARMED.test(f.text) && !f.path.startsWith("client/dev/"));
    assert.ok(drawn.some((f) => f.path === "client/features/display/TvMenu.tsx"), "the look is found where it is drawn");
    assert.deepEqual(drawn.filter((f) => !/\buseAnswers(?:OnceRead)?\(|\bASKS\b/.test(f.text)).map((f) => f.path), []);
  });
});
