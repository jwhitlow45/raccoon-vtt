import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { RoomState, SceneVision } from "#shared/model.ts";
import type { ClientOp, OpOf } from "#shared/protocol.ts";
import { apply, room, scene, token } from "#shared/testutil.ts";
import { carriedLightsNote, fogNote, LIGHT_LEVELS, lightChoiceOf, lightChoices, lightHelp, lightOf, lightPatch, lightWords, SIGHT_CHOICES, sightOf, sightPatch, sightShown, sightWorkingText, visionOnHelp, visionPatch, visionPending } from "./settings.ts";
import { presetPatch } from "./playersSeeRules.ts";

describe("a scene's Fog and vision and Light settings", () => {
  test("each control sends the part it is about and no other, and the light starts Bright", () => {
    assert.equal(lightOf({}), "bright");
    assert.deepEqual([visionPatch(true), visionPatch(false)], [{ on: true }, { on: false }]);
    assert.deepEqual([lightPatch("dim"), lightPatch("clock")], [{ light: "dim", byClock: false }, { byClock: true }], "a level picked by hand turns Time of day off");
    assert.deepEqual([sightPatch(true), sightPatch(false)], [{ perPlayer: true }, { perPlayer: false }]);
  });

  test("two DMs who each change a part keep both, whichever is first", () => {
    const start = scene("s1", { fogEnabled: true, vision: { on: true, light: "bright" } });
    const state = room({ scenes: { s1: start } });
    const op = (patch: OpOf<"scene.update">["patch"]): ClientOp => ({ t: "scene.update", sceneId: "s1", patch });
    const night = op({ vision: lightPatch("dark") });
    for (const [what, a, vision, fogEnabled] of [
      ["Sight", op({ vision: sightPatch(true) }), { on: true, light: "dark", perPlayer: true }, true],
      ["Reveal by hand", op(presetPatch("reveal")), { on: false, light: "dark" }, true],
      ["Everything", op(presetPatch("all")), { on: false, light: "dark" }, false],
      ["Party vision off", op({ vision: visionPatch(false) }), { on: false, light: "dark" }, true],
    ] as const) {
      for (const order of [[a, night], [night, a]]) {
        const after = order.reduce((s, o) => apply(s, o), state).scenes.s1!;
        assert.deepEqual([after.vision, after.fogEnabled], [vision, fogEnabled], what);
      }
    }
    // Explore for a scene that was not on it, with Night picked in between.
    const open = room({ scenes: { s1: { ...start, fogEnabled: false, vision: { on: false, light: "bright" } } } });
    const after = [night, op(presetPatch("explore"))].reduce((s, o) => apply(s, o), open).scenes.s1!;
    assert.deepEqual([after.vision, after.fogEnabled], [{ on: true, light: "dark" }, true]);
  });

  test("Dark picked on a scene that follows the time of day is dark, and no longer by the clock", () => {
    const following = room({ scenes: { s1: scene("s1", { vision: { on: true, light: "dim", byClock: true } }) } });
    assert.deepEqual(apply(following, { t: "scene.update", sceneId: "s1", patch: { vision: lightPatch("dark") } }).scenes.s1!.vision, { on: true, light: "dark" });
    assert.deepEqual(apply(following, { t: "scene.update", sceneId: "s1", patch: { vision: sightPatch(true) } }).scenes.s1!.vision, { on: true, light: "dim", perPlayer: true, byClock: true });
  });

  test("Time of day is offered while a clock runs or the scene already follows it", () => {
    const labels = (scene: Parameters<typeof lightChoices>[0], clock: boolean) => lightChoices(scene, clock).map((c) => c.label);
    assert.deepEqual(labels({}, false), ["Bright", "Dim", "Dark"]);
    assert.deepEqual(labels({}, true), ["Bright", "Dim", "Dark", "Time of day"]);
    assert.deepEqual(labels({ vision: { on: true, light: "dim", byClock: true } }, false), ["Bright", "Dim", "Dark", "Time of day"]);
    assert.equal(lightChoiceOf({ vision: { on: true, light: "dim", byClock: true } }), "clock");
    assert.equal(lightChoiceOf({ vision: { on: true, light: "dim" } }), "dim");
  });

  test("Time of day's help names the level now, the hidden clock and the stopped clock", () => {
    const scene = { vision: { on: true, light: "dim", byClock: true } } as const;
    assert.equal(lightHelp(scene, { shown: true }), "Follows the time of day: Bright by day, Dim at dawn and dusk, Dark at night. It is Dim now.");
    assert.equal(
      lightHelp(scene, { shown: false }),
      "Follows the time of day: Bright by day, Dim at dawn and dusk, Dark at night. It is Dim now. Players don't see the date and time, but they see the light change.",
    );
    assert.equal(
      lightHelp(scene, null),
      "Follows the time of day: Bright by day, Dim at dawn and dusk, Dark at night. The clock is stopped, so the light stays Dim until it starts again.",
    );
    assert.equal(lightHelp({ vision: { on: true, light: "dark" } }, { shown: false }), LIGHT_LEVELS.find((l) => l.value === "dark")!.note);
    assert.equal(lightWords(scene), "Time of day, Dim");
    assert.equal(lightWords({ vision: { on: true, light: "dark" } }), "Dark");
  });

  test("with fog off, explored ground is not remembered, and the settings say so", () => {
    assert.equal(fogNote({ fogEnabled: false }).warning, true);
    assert.match(fogNote({ fogEnabled: false }).text, /^Explored ground is not remembered while fog is off\./);
    assert.equal(fogNote({ fogEnabled: true }).warning, false);
  });

  test("on a per-player scene the fog line speaks of each player's own map and of what creatures that share sight, and characters in the party that nobody plays yet, add to every map (review PV5-OPUS-5)", () => {
    const perPlayer = { on: true, light: "dark" as const, perPlayer: true as const };
    const whole = { on: true, light: "dark" as const };
    for (const fogEnabled of [true, false]) {
      const own = fogNote({ fogEnabled, vision: perPlayer });
      assert.equal(own.warning, !fogEnabled);
      assert.match(own.text, /Each player/, `fog ${fogEnabled ? "on" : "off"}: ${own.text}`);
      assert.match(own.text, /creatures that share sight and characters in the party that nobody plays yet/, `fog ${fogEnabled ? "on" : "off"}: ${own.text}`);
      assert.doesNotMatch(own.text, /Ground the party|the party's sight/, `fog ${fogEnabled ? "on" : "off"}: ${own.text}`);
      assert.equal(fogNote({ fogEnabled, vision: whole }).text, fogNote({ fogEnabled }).text, "a whole-party scene keeps its words");
    }
    assert.equal(fogNote({ fogEnabled: true, vision: whole }).text, "Ground the party has seen stays on players' maps, dimmed, with no creatures on it.");
  });

  test("past 20 lit token lights the DM is told how many light nothing, not counting tokens the DM hid", () => {
    const tokens: RoomState["tokens"] = {};
    const add = (id: string, patch: Parameters<typeof token>[1] = {}) => (tokens[id] = token(id, { light: { bright: 20, dim: 20 }, ...patch }));
    for (let k = 0; k < 20; k++) add(`t${k}`);
    add("hidden", { visibility: "dm" });
    add("elsewhere", { sceneId: "s2" });
    add("unlit", { light: { bright: 0, dim: 0 } });
    assert.equal(carriedLightsNote(tokens, "s1", "dark"), null);
    add("pc", { kind: "pc", ownerIds: ["p1"] });
    assert.equal(carriedLightsNote(tokens, "s1", "dark"), "1 carried light lights nothing for the party: at most 20 do, the party's own first.");
    add("t20");
    add("t21");
    assert.equal(carriedLightsNote(tokens, "s1", "dark"), "3 carried lights light nothing for the party: at most 20 do, the party's own first.");
    assert.equal(carriedLightsNote(tokens, "s1", "dim"), "3 carried lights light nothing for the party: at most 20 do, the party's own first.");
    // In a Bright scene lights change nothing for the party, so the note stays away.
    assert.equal(carriedLightsNote(tokens, "s1", "bright"), null);
  });

  test("the Sight row reads Per player while the scene is, with party vision off too (docs/design/design-v1-per-player-vision.md 6.7)", () => {
    const perPlayer = { vision: { on: false, light: "dark" as const, perPlayer: true as const } };
    assert.equal(sightOf(perPlayer), "player");
    assert.equal(sightOf({ vision: { on: true, light: "bright" } }), "party");
    assert.equal(sightOf({}), "party");
  });

  test("the Sight row shows while party vision is on or the scene is per player, and its words (7.1)", () => {
    assert.equal(sightShown({}), false);
    assert.equal(sightShown({ vision: { on: false, light: "dark" } }), false);
    assert.equal(sightShown({ vision: { on: true, light: "dark" } }), true);
    assert.equal(sightShown({ vision: { on: false, light: "dark", perPlayer: true } }), true, "a per-player scene with vision off keeps the row, so the DM can switch it back");
    assert.deepEqual(
      SIGHT_CHOICES.map((c) => [c.label, c.help]),
      [
        ["Whole party", "Every player sees what any party creature sees, and the party shares one map."],
        ["Per player", "Each player sees only through their own creatures, and through creatures that share sight and characters in the party that nobody plays yet. Each player keeps their own map of where they have been. At most 6 players per scene."],
      ],
    );
    assert.equal(visionOnHelp({ vision: { on: true, light: "dark", perPlayer: true } }), "On: each player sees only what their own creatures see, by their senses and the light around them.");
    assert.equal(visionOnHelp({ vision: { on: true, light: "dark" } }), "On: players see only what their characters see, by their own senses and the light around them.");
    assert.equal(sightWorkingText(true), "Working out what each player sees…");
    assert.equal(sightWorkingText(false), "Working out what the party sees…");
  });

  test("the switch waits only on its own and the Light's changes, the row and the list on theirs, and the last says which way (7.1)", () => {
    const op = (vision: SceneVision, perPlayer?: boolean) => ({ op: { t: "scene.update" as const, sceneId: "s1", patch: { vision: perPlayer === undefined ? vision : { ...vision, perPlayer } } } });
    const dark = { on: true, light: "dark" as const };
    assert.deepEqual(visionPending([], "s1"), { vision: false, sight: null });
    assert.deepEqual(visionPending([op(dark)], "s1"), { vision: true, sight: null });
    assert.deepEqual(visionPending([op(dark, true)], "s1"), { vision: false, sight: "player" });
    assert.deepEqual(visionPending([op(dark, true), op(dark, false)], "s1"), { vision: false, sight: "party" });
    assert.deepEqual(visionPending([op(dark, false), { op: { t: "vision.holders", sceneId: "s1", on: ["p1"] } }], "s1"), { vision: false, sight: "player" });
    assert.deepEqual(visionPending([op(dark, true), { op: { t: "vision.holders", sceneId: "s2", on: [] } }], "s2"), { vision: false, sight: "player" }, "only the scene's own");
    assert.deepEqual(visionPending([op(dark, true)], "s2"), { vision: false, sight: null });
    assert.deepEqual(visionPending([{ op: { t: "scene.update", sceneId: "s1", patch: { name: "Crypt" } } }], "s1"), { vision: false, sight: null });
  });
});
