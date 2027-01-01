import "../../components/testing/register.ts";
import { withoutFrames } from "../../components/testing/proficiencyMarkup.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { createStore } from "zustand/vanilla";
import type { ReactNode } from "react";
import type { PcStats, RoomState } from "#shared/model.ts";
import { pendingSaves } from "#shared/rules/saveEnds.ts";
import { actor, AT, character, DM, effect, member, room } from "#shared/testutil.ts";

const { createElement } = await import("react");
const { renderToStaticMarkup } = await import("react-dom/server");
const { RoomProvider } = await import("../../state/view.ts");
const { RoomScope, RoomScopeProvider } = await import("../../state/scope.ts");
const { SaveEndsCard } = await import("./SaveEndsCard.tsx");
const { ConcentrationCard } = await import("./ConcentrationCard.tsx");
const { default: LogPanel } = await import("../../panels/LogPanel.tsx");

const STATS: PcStats = {
  abilities: { str: 10, dex: 10, con: 14, int: 10, wis: 16, cha: 10 },
  saves: ["con", "wis"],
  skills: { perception: "expert" },
  adjust: {},
  defenses: {},
  rolls: [],
};

function fixture(): RoomState {
  return room({ characters: { hero: character("hero", {
    name: "Hero",
    level: 5,
    stats: STATS,
    actor: actor({ effects: [effect("fear", { key: "frightened", save: { ability: "wis", dc: 15 }, due: { id: "5:0", state: "pending" } })] }),
  }) } });
}

function render(state: RoomState, child: ReactNode): string {
  const store = createStore(() => ({ view: state, roomId: "r1", connection: "open", you: DM, sceneId: "s1", local: { selectedIds: [], multi: false } }));
  return withoutFrames(renderToStaticMarkup(createElement(RoomProvider, {
    store: store as never,
    actions: { dispatch: () => 1 } as never,
    ui: {} as never,
    children: createElement(RoomScopeProvider, { scope: new RoomScope(), children: child }),
  })));
}

test("fl7: a save-ends card keeps its words and marks the creature's save, never its DC (FL7-R1-13)", () => {
  const state = fixture();
  const pending = pendingSaves(state)[0]!;
  const markup = render(state, createElement(SaveEndsCard, { pending, onResult() {} }));
  assert.match(markup, /aria-label="Proficient"/);
  assert.match(markup, /data-proficiency-level="prof"[^>]*>Wisdom save<span/, "the save alone carries the mark");
  assert.match(markup.replace(/<[^>]*>/g, ""), /Wisdom save, DC 15, ends it\./);
  assert.doesNotMatch(markup, /white-space:nowrap">Wisdom/, "no unit added around the save");
  state.characters.hero!.stats = { ...STATS, saves: ["con"] };
  assert.doesNotMatch(render(state, createElement(SaveEndsCard, { pending, onResult() {} })), /aria-label="Proficient"/);
});

test("once the player is asked, nothing on the card is lit where Ask was pressed until an answer leaves the DM a choice (LP3-D7)", () => {
  const state = fixture();
  state.members.p1 = member("p1");
  state.characters.hero!.ownerIds = ["p1"];
  const solid = (rolls: RoomState["rolls"]) => {
    const now = { ...state, rolls };
    const markup = render(now, createElement(SaveEndsCard, { pending: pendingSaves(now)[0]!, onResult() {} }));
    const words = (button: string) => button.replace(/<[^>]*data-kept.*?<\/span>/g, "").replace(/<[^>]*>/g, "");
    return { lit: [...markup.matchAll(/<button[^>]*data-kind="main"[^>]*>.*?<\/button>/g)].map(([button]) => words(button)), roll: /Roll \+6/.test(markup) };
  };
  const ask = (answer: object): RoomState["rolls"] => ({ r: { id: "r", rev: 1, test: { kind: "save", choices: [{ ability: "wis" }], cause: "saveEnds" }, dc: 15, dcShown: false, resultShown: true, at: AT, ends: { effect: "fear", occurrence: "5:0" }, targets: [{ characterId: "hero", ...answer }] } }) as RoomState["rolls"];
  assert.deepEqual(solid({}), { lit: ["Ask Hero"], roll: true });
  assert.deepEqual(solid(ask({})), { lit: [], roll: true }, "the DM can still roll it");
  state.characters.hero!.actor.legendary = { actionsMax: 0, actionsUsed: 0, resistMax: 1, resistUsed: 0 };
  assert.deepEqual(solid(ask({ total: 4, result: "fail" })).lit, ["Use Legendary Resistance (1 left)"]);
});

test("fl7: concentration reads Constitution save proficiency, not a skill flag", () => {
  const state = fixture();
  const card = createElement(ConcentrationCard, { prompt: { logId: "1:0", about: { characterId: "hero" }, dc: 12 }, onResult() {} });
  const markup = render(state, card);
  assert.match(markup, /data-proficiency-level="prof"[^>]*>Concentration save<span/);
  assert.doesNotMatch(markup, /aria-label="Expertise"/);
  assert.match(markup.replace(/<[^>]*>/g, ""), /took damage\. Constitution save, DC 12\./, "the line under it is as before FL-7");
  const noSave = fixture();
  noSave.characters.hero!.stats = { ...STATS, saves: ["wis"] };
  assert.doesNotMatch(render(noSave, card), /aria-label="Proficient"/);
});

test("fl13: Log roll answers retain their words and mark nothing, even for a skill the creature has expertise in (D-261030-539)", () => {
  const state = fixture();
  state.log = [{ id: "1:0", at: "2026-10-29T12:00:00.000Z", kind: "event", data: {
    type: "roll", test: { kind: "check", choices: [{ ability: "wis", skill: "perception" }] }, characterId: "hero", total: 19,
  } }];
  const markup = render(state, createElement(LogPanel, {} as never));
  assert.doesNotMatch(markup, /data-proficiency|aria-label="Expertise"|title="Expertise"/);
  assert.match(markup, /Hero rolled 19 on a Wisdom \(Perception\) check\./);
});
