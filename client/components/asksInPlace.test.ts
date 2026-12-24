import "./testing/register.ts";
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { ReactNode } from "react";
import { clientFiles } from "../../scripts/style-drift.ts";
import { PRESS_AGAIN_MS } from "../lib/pressAgain.ts";
import type { Live } from "./testing/live.ts";

const { createElement, useState } = await import("react");
const { live } = await import("./testing/live.ts");
const { Button } = await import("./Button.tsx");
const { SheetRow } = await import("../features/scenes/SceneSheet.tsx");
const Scenes = await import("../features/scenes/controls.tsx");
const Tools = await import("../features/measure/controls.tsx");
const Tokens = await import("../features/tokens/ui.tsx");
const { ArrivalBox } = await import("../features/scenes/ArrivalNotice.tsx");

/*
 * A question asked in place, such as "Tap again to delete", takes no answer
 * for half a second, since the second half of a careless double tap would
 * give it. Three things see to that: a Button's `armed` and the hook behind
 * it (useAnswers.ts), and the mark that tells the page's own guard that a
 * place asks something (lib/doubleTap.ts ASKS). A Remove keeps its own time
 * (kinds/asking.ts).
 */

type Asker = (deed: () => void) => ReactNode;

/** A button that asks by itself, as Stop the clock and End the fight do. */
function Own(props: { deed(): void }) {
  const [armed, setArmed] = useState(false);
  return createElement(Button, { variant: "danger", armed, onClick: () => (armed ? props.deed() : setArmed(true)) }, armed ? "Tap again" : "Stop");
}

function Row(props: { deed(): void }) {
  const [armed, setArmed] = useState(false);
  return createElement(SheetRow, { label: "Delete", danger: armed ? "armed" : "rest", onClick: () => (armed ? props.deed() : setArmed(true)) });
}

const ASKERS: Record<string, Asker> = {
  "a Button": (deed) => createElement(Own, { deed }),
  "a scene sheet's row": (deed) => createElement(Row, { deed }),
  "the scenes' ConfirmButton": (deed) => createElement(Scenes.ConfirmButton, { label: "Fog all", confirm: "Tap again", onConfirm: deed }),
  "the tools' ConfirmButton": (deed) => createElement(Tools.ConfirmButton, { label: "Clear all", confirm: "Tap again", onConfirm: deed }),
  "the tokens' ConfirmButton": (deed) => createElement(Tokens.ConfirmButton, { confirm: "Tap again", onConfirm: deed, children: "Delete" }),
};

/** What an asker does as its one button is pressed at these times after its first press. */
function pressed(asker: Asker, ...after: number[]): number {
  let done = 0;
  const page: Live = live(asker(() => (done += 1)));
  const button = () => page.page.body.all().find((n) => n.type === "button")!;
  page.click(button(), performance.now());
  const first = performance.now();
  for (const ms of after) page.click(button(), first + ms);
  page.unmount();
  return done;
}

describe("a question asked in place", () => {
  for (const [name, asker] of Object.entries(ASKERS)) {
    test(`of ${name} takes no answer from a double tap's second half, and one a moment later`, () => {
      assert.equal(pressed(asker), 0, "the first press asks");
      assert.equal(pressed(asker, 200), 0);
      assert.equal(pressed(asker, 100, 300), 0, "nor from a third tap");
      assert.equal(pressed(asker, 200, PRESS_AGAIN_MS + 100), 1, "the question still stands after them");
      assert.equal(pressed(asker, PRESS_AGAIN_MS + 100), 1);
    });
  }

  test("asks again after its deed", () => {
    assert.equal(pressed(ASKERS["the tokens' ConfirmButton"]!, 600, 700), 1);
  });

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

  test("that something else put takes its answer at once, and a mode that is on turns off at once", () => {
    const counts = (props: object, before: object) => {
      let clicks = 0;
      const draw = (more: object) => createElement(Button, { variant: "danger", onClick: () => (clicks += 1), ...more }, "Delete");
      const page = live(draw(before));
      const button = page.page.body.all().find((n) => n.type === "button")!;
      if (Object.keys(before).length === 0) page.show(draw(props));
      else {
        page.click(button, performance.now());
        page.show(draw(props));
      }
      page.click(button, performance.now() + 100);
      return clicks;
    };
    assert.equal(counts({ armed: true }, {}), 1, "a name typed in full");
    assert.equal(counts({ armed: true, pressed: true }, { armed: false, pressed: false }), 2, "Remove one, then Done");
  });
});

/** How a file asks in place, by what holds the answer back, and the files that do. One that asks no more may leave its list. */
const WAYS: { what: string; asks: RegExp; files: readonly string[] }[] = [
  {
    what: "a Button's armed, or that of a control around one",
    asks: /<(?!SheetDialog\b)[A-Z]\w*\b(?:[^<>]|=>|<[^<>]*>)*?\sarmed(?=[\s=>/])/,
    files: [
      "client/canvas/TokenActionBar.tsx",
      "client/components/kinds/Remove.tsx",
      "client/features/admin/RoomsCard.tsx",
      "client/features/builder/LabelPane.tsx",
      "client/features/clock/CalendarDialog.tsx",
      "client/features/clock/SetTimeDialog.tsx",
      "client/features/clock/TimePanel.tsx",
      "client/features/display/DisplayRoom.tsx",
      "client/features/dm/Access.tsx",
      "client/features/dm/controls.tsx",
      "client/features/encounter/ReadyControls.tsx",
      "client/features/images/LibraryGrid.tsx",
      "client/features/journal/JournalEditor.tsx",
      "client/features/measure/controls.tsx",
      "client/features/models/ModelSheet.tsx",
      "client/features/monsters/MonsterEditor.tsx",
      "client/features/pcstats/PcStatsEditor.tsx",
      "client/features/pins/PinPane.tsx",
      "client/features/resources/ResourceSheet.tsx",
      "client/features/scenes/controls.tsx",
      "client/features/slots/ClassesSheet.tsx",
      "client/features/sound/panel/SoundPage.tsx",
      "client/features/tokens/AltImages.tsx",
      "client/features/tokens/ui.tsx",
      "client/pages/Home.tsx",
      "client/panels/TrackerPanel.tsx",
    ],
  },
  {
    what: "a ConfirmButton, which is such a Button",
    asks: /<(?:ConfirmButton|TwoTapDelete)\b/,
    files: [
      "client/features/builder/LinkPane.tsx",
      "client/features/builder/Options.tsx",
      "client/features/builder/stamps/StampOptions.tsx",
      "client/features/device/ShortcutSheet.tsx",
      "client/features/drawings/DrawTool.tsx",
      "client/features/encounters/EncountersPanel.tsx",
      "client/features/fog/Options.tsx",
      "client/features/images/ImageField.tsx",
      "client/features/images/LibraryGrid.tsx",
      "client/features/journal/JournalEditor.tsx",
      "client/features/journal/JournalPanel.tsx",
      "client/features/lights/LightPane.tsx",
      "client/features/models/ModelSheet.tsx",
      "client/features/modules/FeaturesPage.tsx",
      "client/features/monsters/MonsterImage.tsx",
      "client/features/phases/PhasesSection.tsx",
      "client/features/resources/ResourceSheet.tsx",
      "client/features/scenes/FloorPage.tsx",
      "client/features/scenes/SceneSettings.tsx",
      "client/features/sound/music/Maker.tsx",
      "client/features/tokens/CharacterCard.tsx",
      "client/features/tokens/CompanionBlocks.tsx",
      "client/features/tokens/MonstersPanel.tsx",
      "client/features/traps/TrapPane.tsx",
      "client/panels/TokenPanel.tsx",
    ],
  },
  { what: "a scene sheet's row", asks: /danger=\{[^}]*"armed"/, files: ["client/features/scenes/SceneMenu.tsx"] },
  { what: "useAnswers, in a control of its own", asks: /\buseAnswers\(/, files: ["client/components/Button.tsx", "client/components/useAnswers.ts", "client/features/display/DisplayRoom.tsx", "client/features/scenes/ArrivalNotice.tsx", "client/features/scenes/SceneSheet.tsx"] },
  { what: "the page's guard, where the question or its header is marked", asks: /\.\.\.\(?[^)}]*\bASKS\b/, files: ["client/components/Dialog.tsx", "client/components/SheetHeader.tsx", "client/features/scenes/SceneList.tsx", "client/features/search/SearchSheet.tsx", "client/pages/ChipMenus.tsx"] },
  { what: "the guard too, by the mark on the header's Back", asks: /\barmed: [^,;]*\?/, files: ["client/features/encounters/EncountersPanel.tsx", "client/features/panels.ts", "client/features/tokens/CharactersPanel.tsx", "client/features/tokens/CompanionsSection.tsx"] },
];

/** Words that ask for another press, and the files that hold some and no control that waits. */
const WORDS = /\b(?:(?:Tap|Click|Press) (?:Apply )?again|press again|Sure\?)/;
const WORDS_ONLY: Record<string, string> = {
  "client/components/kinds/asking.ts": "a Remove's",
  "client/features/phases/rules.ts": "PhasesSection's ConfirmButton",
  "client/features/sound/music/words.ts": "Maker's ConfirmButton",
  "client/features/tokens/groupEdit.ts": "TokenActionBar's Delete",
  "client/features/dice/apply.ts": "Apply counts a second press half a second after it said so (told)",
  "client/features/dice/groupSave/landings.ts": "the same, for a group save",
  "client/pages/Room.tsx": "a tool's own button, which shows and hides its options",
};

describe("every question asked in place", () => {
  const files = clientFiles().filter((f) => !/testutil|testing/.test(f.path));

  test("is one whose answer waits", () => {
    const unlisted = WAYS.flatMap((way) => files.filter((f) => way.asks.test(f.text) && !way.files.includes(f.path)).map((f) => `${f.path}: ${way.what}`));
    assert.deepEqual(unlisted, [], "see that a double tap does not answer it, then list it");
    const words = files.filter((f) => WORDS.test(f.text) && !(f.path in WORDS_ONLY) && !WAYS.some((way) => way.asks.test(f.text)));
    assert.deepEqual(words.map((f) => f.path), [], "asks for a second press and has no control that waits for it");
  });

  test("with a control of its own around a Button or the hook", () => {
    // Press is what a Remove draws itself with, and keeps its own time.
    const around = new Set(files.flatMap((f) => [...f.text.matchAll(/<([A-Z]\w*)\b(?:[^<>]|=>|<[^<>]*>)*?\sarmed(?=[\s=>/])/g)].map((m) => m[1]!)));
    for (const name of ["Button", "Press", "SheetDialog"]) around.delete(name);
    assert.deepEqual([...around].sort(), ["BarButton", "ConfirmFace", "MenuButton", "SmallButton"]);
    for (const name of around) {
      const own = files.map((f) => f.text.split(new RegExp(`\\nfunction ${name}\\(|\\nexport function ${name}\\(`))[1]?.split("\n}\n")[0]).find((body) => body !== undefined);
      assert.match(own ?? "", /<Button\b[^]*?\sarmed=\{props\.armed\}|useAnswers\(props\.armed === true\)/, name);
    }
  });

  test("and no button is drawn in the armed look without waiting", () => {
    const drawn = files.filter((f) => /\b(?:dangerLook|destructiveStyle)\((?!\))/.test(f.text) && f.path !== "client/components/looks.ts");
    assert.deepEqual(drawn.filter((f) => !/\buseAnswers\(|\bASKS\b/.test(f.text)).map((f) => f.path), []);
  });
});
