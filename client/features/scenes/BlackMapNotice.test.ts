import "../../components/testing/register.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import type { RoomState } from "#shared/model.ts";
import { projectState } from "#shared/project.ts";
import { character, DM, P1, room, scene, token } from "#shared/testutil.ts";
import { NO_ARRIVAL } from "./arrival.ts";

const { createElement } = await import("react");
const { renderToStaticMarkup } = await import("react-dom/server");
const { BlackMapBox, blackMapScene, blackMapWords } = await import("./BlackMapNotice.tsx");
const { TOOLS } = await import("../tools.ts");

const table = (over: (s: RoomState) => void = () => undefined): RoomState => {
  const state = room({ scenes: { s1: scene("s1", { name: "Crypt", fogEnabled: true }) } });
  over(state);
  return state;
};
const page = (state: RoomState, you = DM, tool = "select") => {
  const view = projectState(state, DM, { sceneId: "s1" });
  return { view, confirmed: view, sceneId: "s1", online: ["p1"], you, local: { tool } } as unknown as Parameters<typeof blackMapScene>[0];
};
const says = (reason: Parameters<typeof blackMapWords>[0]) => Object.values(blackMapWords(reason, { name: "Crypt" })).join("");

test("it is the DM's alone, goes after Not now for that scene, and gives way to the arrival notice", () => {
  assert.equal(blackMapScene(page(table()), NO_ARRIVAL, new Set()), "s1");
  assert.equal(blackMapScene(page(table(), P1 as never), NO_ARRIVAL, new Set()), null);
  assert.equal(blackMapScene(page(table()), NO_ARRIVAL, new Set(["s1"])), null);
  assert.equal(blackMapScene(page(table()), NO_ARRIVAL, new Set(["s2"])), "s1");
  const moved = { ...NO_ARRIVAL, moved: { gen: 1, sceneId: "s1", left: null } } as typeof NO_ARRIVAL;
  const missing = table((s) => (s.characters.thistle = character("thistle", { name: "Thistle", ownerIds: ["p1"] })));
  assert.equal(blackMapScene(page(missing), moved, new Set()), null, "Thistle has no token there, which the arrival notice says and mends");
  const there = table((s) => ((s.characters.thistle = character("thistle", { ownerIds: ["p1"] })), (s.tokens.thi = token("thi", { kind: "pc", actor: { ref: "thistle" } }))));
  assert.equal(blackMapScene(page(there), moved, new Set()), "s1");
});

test("it is away while any tool but Select is out, whatever keeps the map black", () => {
  const sight = table((s) => (s.scenes.s1!.vision = { on: true, light: "dark" }));
  for (const tool of TOOLS.map((t) => t.id)) {
    const shown = tool === "select" ? "s1" : null;
    assert.equal(blackMapScene(page(table(), DM, tool), NO_ARRIVAL, new Set()), shown, tool);
    assert.equal(blackMapScene(page(sight, DM, tool), NO_ARRIVAL, new Set()), shown, `${tool}, in the dark`);
  }
});

test("the words and the button of each reason", () => {
  assert.equal(says("reveal"), "Players can't see any of Crypt yet: nothing is revealed.");
  assert.equal(says("dark"), "Players can't see any of Crypt: it's dark, and nobody there has a light or Darkvision.");
  assert.equal(says("nobody"), "Players can't see any of Crypt: nobody of the party is there.");
  assert.equal(says("unseeing"), "Players can't see any of Crypt: none of their characters there can see.");
  for (const compact of [false, true]) {
    const buttons = (reason: Parameters<typeof blackMapWords>[0]) => {
      const html = renderToStaticMarkup(createElement(BlackMapBox, { reason, words: blackMapWords(reason, { name: "Crypt" }), compact, onFog() {}, onSettings() {}, onLeave() {} }));
      return [...html.matchAll(/<button[^>]*>(.*?)<\/button>/g)].map((m) => m[1]!.replace(/<span aria-hidden="true"[^>]*visibility:hidden.*$/, "").replace(/<[^>]+>/g, "")).filter((words) => words !== "More");
    };
    assert.deepEqual(buttons("reveal"), ["Open Fog", "Not now"]);
    assert.deepEqual(buttons("dark"), ["Open Fog and vision", "Not now"]);
    assert.deepEqual(buttons("nobody"), ["Not now"]);
    assert.deepEqual(buttons("unseeing"), ["Open Fog and vision", "Not now"]);
  }
});
