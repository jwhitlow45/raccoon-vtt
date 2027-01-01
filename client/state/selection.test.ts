import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { appleKeys } from "../lib/device.ts";
import { addsToSelection, addToSelection, allOfKindText, barDismiss, bringToken, dismissal, doneSelecting, frontToBack, keepSelected, kindOf, nextUnderTap, pluralName, sameKind, selectToken, setMultiSelect, showActions, tapToken, type KindToken } from "./selection.ts";
import { INITIAL_LOCAL, type LocalUi } from "./panels.ts";
import { keepsOpening, type BarSubject } from "../canvas/barDock.ts";

describe("taps, the selection and the action bar", () => {
  test("a tap on a token, on the map or its initiative row, selects it and opens its action bar", () => {
    const tapped = tapToken(INITIAL_LOCAL, "gob1");
    assert.equal(tapped.selectedId, "gob1");
    assert.equal(tapped.actionBar, true);
    assert.equal(tapToken(tapped, "gob1"), tapped, "nothing changes, nothing re-renders");
    const away = tapToken(tapped, null);
    assert.equal(away.selectedId, null);
    assert.equal(away.actionBar, false);
  });

  test("opening the token's panel puts the bar away, and selecting another keeps it as it was", () => {
    const tapped = tapToken(INITIAL_LOCAL, "gob1");
    const details = showActions(tapped, false);
    assert.equal(details.actionBar, false);
    assert.equal(details.selectedId, "gob1");
    assert.equal(selectToken(details, "gob2").actionBar, false);
    assert.equal(selectToken(tapped, "gob2").actionBar, true);
    assert.equal(selectToken(tapped, null).actionBar, false);
    assert.equal(showActions(INITIAL_LOCAL, true).actionBar, false, "no bar with nothing selected");
  });

  test("Find my token's press selects the token and opens its bar as a tap does, and in Multi-select adds it, never takes it out, and opens the bar on it", () => {
    const alone = bringToken(tapToken(INITIAL_LOCAL, "gob1"), "thorn");
    assert.deepEqual([alone.selectedIds, alone.actionBar, alone.opening?.tokenId], [["thorn"], true, "thorn"], "out of Multi-select: as a tap");
    let group = setMultiSelect(tapToken(INITIAL_LOCAL, "thorn"), true);
    group = tapToken(group, "gob1");
    // A tap on empty map hides the bar and keeps the group.
    group = tapToken(group, null);
    assert.deepEqual([group.selectedIds, group.actionBar], [["thorn", "gob1"], false]);
    const found = bringToken(group, "thorn");
    assert.deepEqual([...found.selectedIds].sort(), ["gob1", "thorn"], "the group keeps Thorn");
    assert.deepEqual([found.selectedId, found.actionBar, found.opening?.tokenId, found.multi], ["thorn", true, "thorn", true], "its bar opens on Thorn");
    const added = bringToken(setMultiSelect(tapToken(INITIAL_LOCAL, "gob1"), true), "thorn");
    assert.deepEqual([added.selectedIds, added.selectedId, added.actionBar], [["gob1", "thorn"], "thorn", true], "a group without it takes it");
  });

  test("Shift adds a token or takes it out, and a plain tap picks only one again", () => {
    let local = tapToken(INITIAL_LOCAL, "a");
    local = tapToken(local, "b", true);
    assert.deepEqual(local.selectedIds, ["a", "b"]);
    assert.equal(local.selectedId, "b", "the last one picked is the one shown");
    local = tapToken(local, "b", true);
    assert.deepEqual(local.selectedIds, ["a"]);
    assert.equal(local.selectedId, "a");
    local = tapToken(tapToken(local, "c", true), "d");
    assert.deepEqual(local.selectedIds, ["d"]);
  });

  test("while selecting several, taps add and remove, and a tap on empty map hides the bar and keeps the group", () => {
    let local = setMultiSelect(tapToken(INITIAL_LOCAL, "a"), true);
    local = tapToken(tapToken(local, "b"), "c");
    assert.deepEqual(local.selectedIds, ["a", "b", "c"]);
    const off = tapToken(local, null);
    assert.deepEqual(off.selectedIds, ["a", "b", "c"]);
    assert.equal(off.actionBar, false);
    assert.equal(off.multi, true);
    assert.equal(tapToken(off, null), off, "a second tap off changes nothing");
    // A removal leaves a hidden bar hidden, and an addition shows it.
    const out = tapToken(off, "a");
    assert.deepEqual(out.selectedIds, ["b", "c"]);
    assert.equal(out.actionBar, false);
    assert.equal(tapToken(local, "a").actionBar, true, "a removal leaves a shown bar shown");
    const back = tapToken(out, "d");
    assert.deepEqual(back.selectedIds, ["b", "c", "d"]);
    assert.equal(back.actionBar, true);
    // Turning the mode off with the bar's own toggle keeps the group, ready to move.
    const kept = setMultiSelect(back, false);
    assert.deepEqual(kept.selectedIds, ["b", "c", "d"]);
    assert.equal(kept.actionBar, true);
    assert.equal(tapToken(kept, null).selectedIds.length, 0);
    // Taking out the last one empties the selection and closes the bar, and the mode stays on.
    const none = tapToken(tapToken(out, "b"), "c");
    assert.deepEqual(none.selectedIds, []);
    assert.equal(none.actionBar, false);
    assert.equal(none.selectedId, null);
    assert.equal(none.multi, true);
  });

  test("Done ends the mode and lets go of the group", () => {
    const group = tapToken(tapToken(setMultiSelect(tapToken(INITIAL_LOCAL, "a"), true), "b"), null);
    const done = doneSelecting(group);
    assert.equal(done.multi, false);
    assert.deepEqual(done.selectedIds, []);
    assert.equal(done.selectedId, null);
    assert.equal(done.actionBar, false);
    assert.deepEqual(setMultiSelect(group, false).selectedIds, ["a", "b"], "setMultiSelect itself still keeps the group");
  });

  test("Escape and Back put away the bar, else a held group whose bar is hidden, but not while the token panel shows it", () => {
    const one = tapToken(INITIAL_LOCAL, "a");
    assert.equal(dismissal(one, false), "bar");
    assert.equal(dismissal(one, true), "bar");
    const group = tapToken(setMultiSelect(tapToken(one, "b", true), true), null);
    assert.equal(dismissal(group, false), "group", "after a tap off");
    assert.equal(dismissal(showActions(tapToken(setMultiSelect(one, true), "b"), false), false), "group", "after the alerts summary hid it");
    // Details hides the bar, and the token panel shows the selection.
    assert.equal(dismissal(showActions(setMultiSelect(one, true), false), true), null);
    assert.equal(dismissal(setMultiSelect(INITIAL_LOCAL, true), false), null, "the mode on with nothing held");
    assert.equal(dismissal(INITIAL_LOCAL, false), null);
  });

  test("with the bar hidden and Multi-select off, Escape lets go of the token, however the bar was hidden", () => {
    const one = tapToken(INITIAL_LOCAL, "a");
    const hidden = showActions(one, false);
    // barDismiss, Details and the alerts summary all hide the bar the same way.
    assert.equal(dismissal(hidden, true), "token", "the token panel shows it");
    assert.equal(dismissal(hidden, false), "token", "after the alerts summary hid it");
    assert.equal(dismissal(hidden, false, true), null, "a map pane is open, and Escape closes it first");
    assert.equal(dismissal(showActions(setMultiSelect(one, true), false), true), null, "Multi-select on");
    assert.equal(dismissal(one, true), "bar");
  });

  test("the bar's Close, Escape and Back hide it and keep the token while its panel shows it, and let go otherwise", () => {
    const one = tapToken(INITIAL_LOCAL, "a");
    assert.equal(barDismiss(one, true), "hide");
    assert.equal(barDismiss(one, false), "letGo");
    const kept = showActions(one, false);
    assert.equal(kept.selectedId, "a", "hiding keeps the selection");
    assert.equal(kept.actionBar, false);
    const group = tapToken(one, "b", true);
    assert.equal(barDismiss(group, true), "letGo", "a group's bar is unchanged");
  });

  test("a box adds what it covers, and gone tokens drop out", () => {
    let local = tapToken(INITIAL_LOCAL, "a");
    local = addToSelection(local, ["a", "b", "c"]);
    assert.deepEqual(local.selectedIds, ["a", "b", "c"]);
    assert.equal(local.selectedId, "c");
    assert.equal(addToSelection(local, ["b"]), local);
    local = keepSelected(local, (id) => id !== "c");
    assert.deepEqual(local.selectedIds, ["a", "b"]);
    assert.equal(local.selectedId, "b");
    assert.equal(keepSelected(local, () => true), local);
    assert.equal(selectToken(local, null).selectedIds.length, 0);
  });
});

describe("the keys that add to a selection", () => {
  const keys = (held: { shift?: boolean; ctrl?: boolean; cmd?: boolean } = {}) => ({ shiftKey: held.shift === true, ctrlKey: held.ctrl === true, metaKey: held.cmd === true });

  test("Shift adds everywhere, and Ctrl adds on Windows and Linux", () => {
    for (const apple of [false, true]) assert.equal(addsToSelection(keys({ shift: true }), apple), true);
    assert.equal(addsToSelection(keys({ ctrl: true }), false), true);
    assert.equal(addsToSelection(keys(), false), false);
    assert.equal(addsToSelection(keys(), true), false);
  });

  test("on a Mac, Ctrl with a click is a right click, so Cmd adds instead", () => {
    assert.equal(addsToSelection(keys({ ctrl: true }), true), false);
    assert.equal(addsToSelection(keys({ cmd: true }), true), true);
    assert.equal(addsToSelection(keys({ cmd: true, shift: true }), true), true, "Cmd+Shift, as a Mac user may hold for a box");
    assert.equal(addsToSelection(keys({ cmd: true }), false), true, "Cmd still adds wherever a Meta key reaches the page");
  });

  test("a Mac, an iPad and an iPhone count as Apple, and Windows, Linux and Android do not", () => {
    const mac = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15";
    assert.equal(appleKeys({ platform: "MacIntel", userAgent: mac }), true);
    assert.equal(appleKeys({ platform: "iPhone", userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)" }), true);
    assert.equal(appleKeys({ platform: "", userAgent: "Mozilla/5.0 (iPad; CPU OS 18_0 like Mac OS X)" }), true);
    assert.equal(appleKeys({ platform: "Win32", userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64)" }), false);
    assert.equal(appleKeys({ platform: "Linux x86_64", userAgent: "Mozilla/5.0 (X11; Linux x86_64)" }), false);
    assert.equal(appleKeys({ platform: "Linux armv81", userAgent: "Mozilla/5.0 (Linux; Android 14; Pixel 8)" }), false);
  });
});

describe("the viewer's opening of the bar (docs/design/design-v1-bar-compact.md 3.6, reviews BAR-ASTRA-09 and BC-OPUS-37)", () => {
  test("a tap, Actions and a select that asks for it each set a new opening naming the token shown", () => {
    const tapped = tapToken(INITIAL_LOCAL, "a");
    assert.deepEqual(tapped.opening, { tokenId: "a", gather: false });
    const other = tapToken(tapped, "b");
    assert.deepEqual(other.opening, { tokenId: "b", gather: false });
    assert.notEqual(other.opening, tapped.opening);
    const hidden = showActions(other, false);
    assert.equal(hidden.opening, null, "a hidden bar holds none");
    const actions = showActions(hidden, true);
    assert.deepEqual(actions.opening, { tokenId: "b", gather: false });
    assert.equal(showActions(actions, true), actions, "Actions with the bar showing asks nothing new");
    const placed = selectToken(actions, "c", true);
    assert.deepEqual(placed.opening, { tokenId: "c", gather: false });
  });

  test("a select with no ask, or with the bar off, sets none, and a let-go clears it", () => {
    const tapped = tapToken(INITIAL_LOCAL, "a");
    assert.equal(selectToken(tapped, "b").opening, tapped.opening, "a select keeps the opening it found, which was judged already");
    assert.equal(selectToken(INITIAL_LOCAL, "b", true).opening, null, "the bar is off");
    assert.equal(selectToken(tapped, null, true).opening, null);
    assert.equal(tapToken(tapped, null).opening, null, "a tap on empty map lets go");
    assert.equal(doneSelecting(tapped).opening, null);
  });

  test("taps that gather or take out a token in Multi-select are gathering openings, and a tap on empty map there clears it", () => {
    const multi = setMultiSelect(tapToken(INITIAL_LOCAL, "a"), true);
    const two = tapToken(multi, "b");
    assert.deepEqual(two.opening, { tokenId: "b", gather: true });
    const one = tapToken(two, "b");
    assert.deepEqual(one.opening, { tokenId: "a", gather: true }, "taking one out shows the other");
    assert.equal(tapToken(one, null).opening, null, "hidden, the group kept");
    assert.deepEqual(tapToken(INITIAL_LOCAL, "a", true).opening, { tokenId: "a", gather: true }, "Shift with a click");
  });

  test("a group's anchor deleted by someone else with Multi-select off keeps the old opening, so nothing new is judged", () => {
    const group = addToSelection(tapToken(INITIAL_LOCAL, "a"), ["b", "c"]);
    const kept = keepSelected(group, (id) => id !== "c");
    assert.equal(kept.selectedId, "b");
    assert.equal(kept.opening, group.opening);
    assert.equal(keepSelected(group, () => false).opening, null, "all gone, the bar goes");
  });

  test("many orders of taps, gathers, hides, shows, selects and remote deletions: a clear request comes only from the viewer's own opening that shows a new token, once (randomized)", () => {
    const ids = ["a", "b", "c", "d"];
    const subject = (local: LocalUi): BarSubject => (local.actionBar && local.selectedId !== null ? (local.selectedIds.length > 1 ? "group" : local.selectedId) : null);
    for (let seed = 1; seed <= 300; seed++) {
      let state = seed;
      const rand = (n: number) => {
        state = (state * 1103515245 + 12345) % 2147483648;
        return state % n;
      };
      let local: LocalUi = INITIAL_LOCAL;
      let judged = local.opening;
      for (let step = 0; step < 40; step++) {
        const before = subject(local);
        const id = ids[rand(ids.length)]!;
        const kind = rand(9);
        const intent = kind <= 2 || kind === 5 || (kind === 6 && rand(2) === 0);
        if (kind === 0) local = tapToken(local, id);
        else if (kind === 1) local = tapToken(local, id, true);
        else if (kind === 2) local = tapToken(local, null);
        else if (kind === 3) local = setMultiSelect(local, !local.multi);
        else if (kind === 4) local = showActions(local, false);
        else if (kind === 5) local = showActions(local, true);
        else if (kind === 6) local = selectToken(local, id, intent);
        else if (kind === 7) local = keepSelected(local, (t) => t !== id);
        else local = addToSelection(local, [id]);
        const now = subject(local);
        // Stage judges each new opening once, at the commit after it.
        const fresh = local.opening !== null && local.opening !== judged;
        const request = fresh && keepsOpening(before, now, local.opening!.gather);
        judged = local.opening;
        // Invariant: a bar that is off holds no opening.
        if (!local.actionBar) assert.equal(local.opening, null, `seed ${seed} step ${step}: an opening with the bar off`);
        if (request) {
          // Invariant: only the viewer's own gesture asks: a tap, Actions or a select with its ask, never a deletion, a mode switch, a hide or a box.
          assert.ok(intent, `seed ${seed} step ${step}: kind ${kind} asked`);
          // Invariant: it names the token the bar shows, and the bar shows something new.
          assert.ok(local.actionBar && local.opening!.tokenId === local.selectedId, `seed ${seed} step ${step}: the request names no token shown`);
          assert.notEqual(before, now, `seed ${seed} step ${step}: the same subject asked again`);
          // Invariant: a gathering tap on an open bar and a group to a group ask nothing.
          assert.ok(now !== "group" || before === null, `seed ${seed} step ${step}: ${before} to a group asked`);
          // Invariant: a removal in Multi-select that leaves one token asks nothing (BC-OPUS-37).
          assert.ok(!(before === "group" && local.opening!.gather), `seed ${seed} step ${step}: a removal asked`);
        }
        // Invariant: judged again with nothing new, it asks nothing.
        assert.equal(local.opening !== null && local.opening !== judged, false);
      }
    }
  });
});

describe("a tap again in the isometric view (docs/design/design-v1-isometric-view.md 6.2)", () => {
  test("two standees under one tap, then taps again: front, then the one behind, then front", () => {
    const stack = ["front", "behind"];
    let selected: string | null = null;
    const seen: string[] = [];
    for (let i = 0; i < 3; i++) {
      selected = nextUnderTap(stack, selected);
      seen.push(selected!);
    }
    assert.deepEqual(seen, ["front", "behind", "front"]);
  });

  test("three deep it walks front to back and round again, and a tap where the selected one is not under the press takes the front one", () => {
    const stack = ["a", "b", "c"];
    assert.equal(nextUnderTap(stack, "a"), "b");
    assert.equal(nextUnderTap(stack, "b"), "c");
    assert.equal(nextUnderTap(stack, "c"), "a");
    assert.equal(nextUnderTap(stack, "elsewhere"), "a");
    assert.equal(nextUnderTap(stack, null), "a");
    assert.equal(nextUnderTap(["alone"], "alone"), "alone", "a lone standee stays selected, as Top-down's tap");
    assert.equal(nextUnderTap([], "a"), null);
  });

  test("what a press hits, front to back: the last drawn first", () => {
    const drawn = ["far", "middle", "near", "beside"];
    assert.deepEqual(
      frontToBack(drawn, (id) => id !== "beside"),
      ["near", "middle", "far"],
    );
  });
});


describe("all of a kind (docs/design/design-v1-qol.md 3, Q7)", () => {
  const goblin = (id: string, number: number | undefined, over: Partial<KindToken> = {}, actor: Record<string, unknown> = { srdId: "goblin-warrior" }): KindToken =>
    ({ id, sceneId: "s1", kind: "monster", name: "Goblin Warrior", number, actor: { inline: actor }, ...over }) as KindToken;
  const room = [
    goblin("g3", 3),
    goblin("g1", 1),
    goblin("hid", 4),
    goblin("g2", 2),
    goblin("far", 5, { sceneId: "s2" }),
    goblin("boss", undefined, { name: "Snarl" }),
    goblin("custom", 6, {}, { monsterId: "m1" }),
    goblin("bare", 7, {}, {}),
    goblin("npc", 8, { kind: "npc" }),
    goblin("pc", 9, { kind: "pc" }),
  ];

  test("the same block under the same name on the same scene, by number, the one tapped among them", () => {
    assert.deepEqual(sameKind(room, room[0]!, new Map()), ["g1", "g2", "g3", "hid", "npc"]);
    assert.deepEqual(sameKind(room, goblin("g2", 2), new Map()), ["g1", "g2", "g3", "hid", "npc"]);
  });

  test("on a DM's board the unseen follow the met in the order their brackets count", () => {
    const pack = [goblin("z", undefined), goblin("a", undefined), goblin("m", 1)];
    const labels = new Map([
      ["z", { name: "Goblin Warrior", preview: 2 }],
      ["a", { name: "Goblin Warrior", preview: 3 }],
      ["m", { name: "Goblin Warrior", number: 1 }],
    ]);
    assert.deepEqual(sameKind(pack, pack[0]!, labels), ["m", "z", "a"]);
    assert.deepEqual(sameKind(pack, pack[0]!, new Map()), ["m", "a", "z"], "with no label for them, by number then id");
  });

  test("the dead are left out: the living alone are counted and selected, so a group's HP entry and Conditions never act on a corpse (LP32-B-ALL-1)", () => {
    const fallen = [...room.slice(0, 4), goblin("dead", 10, {}, { srdId: "goblin-warrior", life: "dead" }), goblin("dying", 11, {}, { srdId: "goblin-warrior", life: "dying" })];
    assert.deepEqual(sameKind(fallen, fallen[0]!, new Map()), ["g1", "g2", "g3", "hid", "dying"]);
    // From a dead one's own bar, the button stands for the living.
    assert.deepEqual(sameKind(fallen, fallen[4]!, new Map()), ["g1", "g2", "g3", "hid", "dying"]);
    const last = [goblin("one", 1), goblin("two", 2, {}, { srdId: "goblin-warrior", life: "dead" })];
    assert.deepEqual(sameKind(last, last[0]!, new Map()), ["one"], "one left alive: no button");
  });

  test("a renamed token, another block, one with no block and a player character are kinds of their own, or none", () => {
    assert.deepEqual(sameKind(room, room[5]!, new Map()), ["boss"], "Snarl alone: no button");
    assert.deepEqual(sameKind(room, room[6]!, new Map()), ["custom"], "the room's own monster is not the SRD's");
    assert.equal(kindOf(room[7]!), null);
    assert.deepEqual(sameKind(room, room[7]!, new Map()), []);
    assert.equal(kindOf(room[9]!), null);
    assert.equal(kindOf({ ...room[0]!, actor: { ref: "c1" } } as KindToken), null, "a character's token");
  });

  test("selecting them puts the group in the one's place, in their order, its bar showing", () => {
    const one = tapToken(INITIAL_LOCAL, "g3");
    const kin = sameKind(room, room[0]!, new Map());
    const group = addToSelection(selectToken(one, null), kin);
    assert.deepEqual(group.selectedIds, kin);
    assert.equal(group.selectedId, "npc");
    assert.equal(group.actionBar, true);
  });

  test("the words name them in the plural", () => {
    assert.equal(allOfKindText(4, "Goblin Warrior"), "All 4 Goblin Warriors");
    const cases: [string, string][] = [
      ["Mummy", "Mummies"],
      ["Lich", "Liches"],
      ["Sphinx", "Sphinxes"],
      ["Werewolf", "Werewolves"],
      ["Wolf", "Wolves"],
      ["Merfolk Skirmisher", "Merfolk Skirmishers"],
      ["Merfolk", "Merfolk"],
      ["Swarm of Bats", "Swarms of Bats"],
      ["Bat (Giant)", "Bats (Giant)"],
      ["Ogre", "Ogres"],
      ["Gray Ooze", "Gray Oozes"],
      ["Bandit Captain", "Bandit Captains"],
      ["Cyclops", "Cyclopes"],
      ["Deer", "Deer"],
      ["Human", "Humans"],
      ["Kobold Day", "Kobold Days"],
      ["Harpy", "Harpies"],
      ["Elf", "Elves"],
    ];
    for (const [one, many] of cases) assert.equal(pluralName(one), many, one);
  });
});
