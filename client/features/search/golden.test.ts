import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { DM, entry, P1 } from "#shared/testutil.ts";
import { setRoomSoundChoice } from "../device/settings.ts";
import type { SearchEntry } from "./entry.ts";
import { searchResults } from "./index.ts";
import { recordPick } from "./recent.ts";
import { DM_VIEW, indexOf, PAT_VIEW, rowsOf, seededRoom, viewOf } from "./search.testutil.ts";

/**
 * The golden queries (docs/design/design-v1-qol.md 5, What keeps it current, and 8):
 * each query of the case table, by role, with what it must list first, on
 * the seeded room, through the real catalogs, so the best bets on their
 * entries are held here too. Pat's device is unmuted, as one that hears
 * the music is. Its volumes show muted too.
 */

setRoomSoundChoice("on");

const row = (e: SearchEntry) => `${e.kind}:${e.title}${e.mark ? ` (${e.mark})` : ""}${e.where ? ` · ${e.where}` : ""}${e.value ? `: ${e.value}` : ""}`;
const first = (rows: SearchEntry[], n: number) => rows.slice(0, n).map(row);
/** U's row in the search, which mutes or unmutes as the key does. */
const MUTE_KEY = "key:Mute or unmute this device's sound · Shortcuts";

describe("golden queries, the DM", () => {
  const dm = indexOf(DM_VIEW());

  // The case table's Combat settings, with Initiative's own rows beside them, which its prototype's catalog did not hold.
  test("init: Initiative first, Start a fight second, then the Combat settings and Initiative's own rows", () => {
    const rows = rowsOf(dm, "init");
    assert.deepEqual(first(rows, 2), ["panel:Initiative", "action:Start a fight · Initiative"]);
    assert.ok(rows.slice(2).every((e) => e.where.includes("Combat") || e.title === "Combat" || e.where.startsWith("Initiative ·")), rows.map(row).join("\n"));
    assert.ok(rows.slice(2).some((e) => e.where.includes("Combat")), rows.map(row).join("\n"));
  });

  test("map and its longer forms: New map image first, over Floors' Map and the scene in view's own map", () => {
    for (const text of ["map", "add a map", "add map", "Add map image", "map image", "new map", "upload a map"]) {
      assert.deepEqual(first(rowsOf(dm, text), 1), ["action:New map image · Scenes · New scene"], text);
    }
    assert.ok(rowsOf(dm, "map").some((e) => e.id === "setting:scenes.floors.map"), "Floors' Map is still found");
  });

  test("long rest and rest: Long Rest for the party first, then each character's Long Rest", () => {
    for (const text of ["long rest", "rest", "lr"]) {
      assert.deepEqual(first(rowsOf(dm, text), 3), ["action:Long Rest for the party · Characters", "field:Long Rest · Bree", "field:Long Rest · Kel"], text);
    }
  });

  test("goblin: Goblin 1, Goblin 2, Goblin Boss (Hidden), Goblin cave, Goblin war drums, then the SRD goblins", () => {
    assert.deepEqual(first(rowsOf(dm, "goblin"), 8), [
      "token:Goblin 1 · Monster on Battle mat",
      "token:Goblin 2 · Monster on Battle mat",
      "token:Goblin Boss (Hidden) · Monster on Battle mat",
      "scene:Goblin cave",
      "playlist:Goblin war drums · 1 track",
      "monster:Goblin Boss · CR 1 · Fey (Goblinoid)",
      "monster:Goblin Minion · CR 1/8 · Fey (Goblinoid)",
      "monster:Goblin Warrior · CR 1/4 · Fey (Goblinoid)",
    ]);
  });

  test("darkvision or dv: the Senses of characters with Darkvision, value shown", () => {
    for (const text of ["darkvision", "dv"]) assert.deepEqual(first(rowsOf(dm, text), 1), ["field:Senses · Bree: Darkvision 60 ft."], text);
  });

  test("music: Sound on Now playing first", () => {
    assert.deepEqual(first(rowsOf(dm, "music"), 1), ["section:Now playing · Sound"]);
  });

  test("the best bets on their entries", () => {
    assert.equal(row(rowsOf(dm, "pause")[0]!), "action:Black out players' screens · DM menu · Players' screens");
    assert.equal(row(rowsOf(dm, "blackout")[0]!), "action:Black out players' screens · DM menu · Players' screens");
    assert.equal(row(rowsOf(dm, "dark")[0]!), "setting:Light level · Scenes · Light and weather: Bright");
    assert.equal(row(rowsOf(dm, "fight")[0]!), "action:Start a fight · Initiative");
  });

  test("a hidden name's public one finds the token by its true name", () => {
    assert.deepEqual(first(rowsOf(dm, "hooded"), 1), ["token:Count Varo · NPC on Battle mat"]);
  });

  test("2d6+3: Roll 2d6+3 first", () => {
    assert.deepEqual(first(rowsOf(dm, "2d6+3"), 1), ["dice:Roll 2d6+3 · Dice"]);
    assert.deepEqual(first(rowsOf(dm, "d20"), 1), ["dice:Roll 1d20 · Dice"]);
  });

  test("a result picked ten times on this device, then a typed query: the same order as on a fresh device", () => {
    for (const text of ["goblin", "rest", "init", "senses", "music"]) {
      const fresh = rowsOf(dm, text);
      let recent: string[] = [];
      for (let i = 0; i < 10; i++) recent = recordPick(recent, fresh.at(-1)!.id);
      assert.deepEqual(rowsOf(dm, text, recent), fresh, text);
    }
  });
});

describe("golden queries, the DM's flows (design-v1-qol.md 2) and the rest of the panels", () => {
  const dm = indexOf(DM_VIEW());

  test("turn sound, init scores and party hp: the setting the flow ends on, first", () => {
    assert.equal(row(rowsOf(dm, "turn sound")[0]!), "setting:Turn sound · Menu · This device: Off");
    assert.equal(row(rowsOf(dm, "init scores")[0]!), "setting:Use Initiative scores for monsters · Menu · Room settings · Combat: Off");
    assert.equal(row(rowsOf(dm, "party hp")[0]!), "setting:Players see the party's HP · Menu · Room settings · Players: On");
  });

  test("new scene, the builder, a clock and a message: Scenes', Time's and Chat's own rows first", () => {
    assert.equal(row(rowsOf(dm, "new scene")[0]!), "action:New scene · Scenes");
    assert.equal(row(rowsOf(dm, "open the builder")[0]!), "action:Open the builder · Scenes · Walls and movement");
    assert.equal(row(rowsOf(dm, "start clock")[0]!), "action:Start the clock · Time");
    assert.deepEqual(first(rowsOf(dm, "chat"), 2), ["panel:Chat", "action:Send a message · Chat"]);
    assert.equal(row(rowsOf(dm, "log")[0]!), "panel:Chat", "by the panel's old name");
  });

  test("delete scene, sight sources, sign out a device and take a shape: what does each, first", () => {
    for (const text of ["delete scene", "delete the scene", "remove scene", "remove the scene"]) assert.equal(row(rowsOf(dm, text)[0]!), "action:Delete scene · Scenes", text);
    assert.equal(row(rowsOf(dm, "sight sources")[0]!), "setting:Players see · Scenes · Fog and vision", "with party vision off there are none, and Players see turns it on");
    const seen = seededRoom();
    seen.scenes.s1 = { ...seen.scenes.s1!, vision: { on: true } as never };
    assert.equal(row(rowsOf(indexOf(viewOf(seen, DM)), "sight sources")[0]!), "setting:Sight sources · Scenes · Fog and vision");
    assert.equal(row(rowsOf(dm, "sign out a device")[0]!), "section:DM devices · Menu · Members");
    for (const text of ["take a shape", "wild shape"]) assert.deepEqual(first(rowsOf(dm, text), 2), ["field:Take a shape · Bree", "field:Take a shape · Kel"], text);
  });

  test("sign out: nothing it lists presses a button, since Change the password asks at once whether to sign every player out", () => {
    const rows = rowsOf(dm, "sign out");
    assert.ok(rows.some((e) => e.title === "Change the password"), rows.map(row).join("\n"));
    for (const e of rows) assert.ok(e.act.t === "open" && e.act.route.press !== true, row(e));
  });

  test("in a fight, end fight: End the fight first", () => {
    const room = seededRoom();
    room.encounter = { rev: 0, round: 1, activeEntryId: "e1", entries: [entry("e1", { tokenId: "g1", value: 12 })] };
    assert.equal(row(rowsOf(indexOf(viewOf(room, DM)), "end fight")[0]!), "action:End the fight · Initiative");
  });

  test("with Goblin 1 selected: its own fields first, Hidden from players among them", () => {
    const selected = indexOf(viewOf(seededRoom(), DM, { selectedId: "g1" }));
    assert.equal(row(rowsOf(selected, "hp")[0]!), "field:Hit Points · Goblin 1: 20 of 20");
    assert.ok(first(rowsOf(selected, "hidden"), 2).includes("field:Hidden from players · Goblin 1"));
    assert.equal(row(rowsOf(selected, "stats")[0]!), "section:Stats · Goblin 1");
  });
});

describe("golden queries, the written docs", () => {
  const dm = indexOf(DM_VIEW());
  const pat = indexOf(PAT_VIEW());
  const titles = (index: typeof dm, text: string) => rowsOf(index, text).map((e) => e.title);

  test("guide and help: the page each role starts from first, and for a DM the guide next", () => {
    for (const text of ["guide", "help", "Help"]) {
      assert.deepEqual(first(rowsOf(dm, text), 2), ["action:DM quick start · Opens in a new tab", "action:DM guide · Opens in a new tab"], text);
      assert.deepEqual(first(rowsOf(pat, text), 1), ["action:Player guide · Opens in a new tab"], text);
    }
  });

  test("a creature named Guide stands under the page, for the DM and for a player who sees it", () => {
    const state = seededRoom();
    state.tokens["g1"] = { ...state.tokens["g1"]!, name: "Guide", kind: "npc" };
    for (const [who, page] of [[DM, "DM quick start"], [P1, "Player guide"]] as const) {
      const rows = rowsOf(indexOf(viewOf(state, who)), "guide").map((e) => e.title);
      assert.equal(rows[0], page);
      assert.ok(rows.some((t) => t.startsWith("Guide")), rows.join(", "));
    }
  });

  test("what someone new types finds their page first, and the DM guide answers to its own names", () => {
    for (const text of ["first game", "tutorial", "getting started"]) assert.equal(titles(dm, text)[0], "DM quick start", text);
    for (const text of ["how to play", "my turn", "take my turn"]) assert.equal(titles(pat, text)[0], "Player guide", text);
    for (const text of ["dm guide", "manual"]) assert.equal(titles(dm, text)[0], "DM guide", text);
  });

  test("each role finds its own docs alone", () => {
    assert.ok(!titles(dm, "player guide").includes("Player guide"));
    for (const text of ["dm guide", "quick start", "manual", "tutorial"]) assert.ok(!titles(pat, text).some((t) => t.startsWith("DM ")), text);
  });
});

describe("golden queries, a player (Pat, who plays Bree)", () => {
  const pat = indexOf(PAT_VIEW());

  test("long rest: their own character's Long Rest first", () => {
    assert.deepEqual(first(rowsOf(pat, "long rest"), 1), ["field:Long Rest · Bree"]);
  });

  test("goblin: only the goblins their map draws", () => {
    assert.deepEqual(rowsOf(pat, "goblin").map(row), ["token:Goblin 1 · Monster on Battle mat", "token:Goblin 2 · Monster on Battle mat"]);
  });

  test("music: This device's sound settings and U's row, which mutes it, nothing of the library", () => {
    const rows = rowsOf(pat, "music");
    assert.equal(row(rows[0]!), "setting:Music volume · Menu · This device · Sounds");
    assert.ok(rows.every((e) => e.where.startsWith("Menu · This device") || row(e) === MUTE_KEY), rows.map(row).join("\n"));
  });

  test("mute: U's row, which mutes at once, then This device's Volume with its level, or Muted while muted, and the volumes still there to set (docs/design/design-v1-volume.md 9)", () => {
    assert.deepEqual(first(rowsOf(indexOf(PAT_VIEW()), "mute"), 2), [MUTE_KEY, "setting:Volume · Menu · This device · Sounds: 100%"]);
    setRoomSoundChoice("off");
    try {
      assert.deepEqual(first(rowsOf(indexOf(PAT_VIEW()), "mute"), 2), [MUTE_KEY, "setting:Volume · Menu · This device · Sounds: Muted"]);
      for (const q of ["unmute", "room sound"]) assert.equal(row(rowsOf(indexOf(PAT_VIEW()), q)[0]!), "setting:Volume · Menu · This device · Sounds: Muted", q);
      assert.equal(row(rowsOf(indexOf(PAT_VIEW()), "music")[0]!), "setting:Music volume · Menu · This device · Sounds");
    } finally {
      setRoomSoundChoice("on");
    }
  });

  test("a hidden token's name, a hidden name's true name, a DM page's title, a playlist's name, a DM setting: no match", () => {
    for (const text of ["count varo", "villain", "boss", "goblin war drums", "tavern song", "players see the party", "goblin cave", "belak"]) {
      assert.deepEqual(rowsOf(pat, text), [], text);
    }
    assert.deepEqual(first(rowsOf(pat, "hooded"), 1), ["token:Hooded figure · NPC on Battle mat"]);
  });

  test("darkvision: their character's Senses, value shown", () => {
    assert.deepEqual(first(rowsOf(pat, "darkvision"), 1), ["field:Senses · Bree: Darkvision 60 ft."]);
  });

  test("saves, notes and whisper: the Dice panel's, their character's and Chat's own rows", () => {
    assert.equal(row(rowsOf(pat, "saves")[0]!), "section:Saves and checks · Dice");
    assert.equal(row(rowsOf(pat, "notes")[0]!), "section:Notes · Bree");
    assert.equal(row(rowsOf(pat, "whisper")[0]!), "action:Whisper to someone · Chat");
    assert.equal(row(rowsOf(pat, "log")[0]!), "panel:Chat", "Chat by its old name");
  });
});

describe("the empty field (design-v1-qol.md 5, The results)", () => {
  test("a DM outside a fight: Start a fight, Show a handout…, Black out players' screens, Long Rest for the party, Sound", () => {
    const out = searchResults(indexOf(DM_VIEW()), "", []);
    assert.equal(out.t, "empty");
    assert.deepEqual(out.t === "empty" && out.suggested.map((e) => e.title), ["Start a fight", "Show a handout…", "Black out players' screens", "Long Rest for the party", "Sound"]);
  });

  test("in a fight Next turn comes first, and Start a fight is not offered", () => {
    const room = seededRoom();
    room.encounter = { rev: 0, round: 1, activeEntryId: "e1", entries: [entry("e1", { tokenId: "g1", value: 12 })] };
    const out = searchResults(indexOf(viewOf(room, DM)), "", []);
    assert.deepEqual(out.t === "empty" && out.suggested.map((e) => e.title), ["Next turn", "Show a handout…", "Black out players' screens", "Long Rest for the party", "Sound"]);
  });

  test("a player: their character's page, Dice, the X-card", () => {
    const out = searchResults(indexOf(viewOf(seededRoom(), P1)), "", []);
    assert.deepEqual(out.t === "empty" && out.suggested.map((e) => e.title), ["Bree", "Dice", "X-card…"]);
  });

  test("Recent first, newest first, and Suggested without what Recent shows", () => {
    const dm = indexOf(DM_VIEW());
    const out = searchResults(dm, "  ", ["panel:sound", "token:g1", "gone:1"]);
    assert.equal(out.t, "empty");
    if (out.t !== "empty") return;
    assert.deepEqual(out.recent.map((e) => e.title), ["Sound", "Goblin 1"]);
    assert.ok(!out.suggested.some((e) => e.id === "panel:sound"));
  });
});
