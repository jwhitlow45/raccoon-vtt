import { fakeWindow, page, PageElement, place, pointer, press, settled, type } from "../../components/testing/dom.ts";
import assert from "node:assert/strict";
import { afterEach, describe, test } from "node:test";
import { createStore } from "zustand";
import { BLOCK_SAVES_TOO_FAST, CHARACTER_CHANGED, LIMITS, serializedBytes } from "#shared/limits.ts";
import { SKILL_KEYS, type Character, type PcRoll, type PcStats } from "#shared/model.ts";
import { expectHash } from "#shared/permissions.ts";
import { MAX_PC_ROLLS, type ClientOp } from "#shared/protocol.ts";
import { readDdbCharacter } from "#shared/ddb/read.ts";
import { defaultTicks, hash12, planSync, syncResult } from "#shared/rules/pcSync.ts";
import { EMPTY_PC_STATS } from "#shared/rules/pcStats.ts";
import { DM, P1, character, room } from "#shared/testutil.ts";
import { LocalServer } from "../../dev/localServer.ts";
import { createRoomActions } from "../../state/actions.ts";
import { createRoomStore } from "../../state/store.ts";
import { FakeClock } from "../../state/testing.ts";
import type { OnAnswer } from "../../state/types.ts";
import { ddbSheet } from "./ddbTesting.ts";
import { newRoll } from "./draft.ts";
import { openPcStats } from "./open.ts";

// What a dialog and its form ask of the page past what the stand-in gives.
Object.defineProperties(Object.getPrototypeOf(page.createElement("div")), {
  options: { get(this: PageElement) { return this.querySelectorAll("option"); } },
  toggleAttribute: { value(this: PageElement, name: string, on: boolean) { if (on) this.setAttribute(name, ""); else this.removeAttribute(name); } },
  showModal: { value(this: PageElement) { (this as { open?: boolean }).open = true; } },
  close: { value(this: PageElement) { (this as { open?: boolean }).open = false; } },
  scrollIntoView: { value() {} },
});
Object.assign(fakeWindow, { history: { state: null, pushState() {}, replaceState() {}, back() {} } });

const { createElement } = await import("react");
const { createRoot } = await import("react-dom/client");
const { RoomProvider } = await import("../../state/view.ts");
const { RoomScope, RoomScopeProvider } = await import("../../state/scope.ts");
const { PcStatsEditor, PcStatsHost } = await import("./PcStatsEditor.tsx");

const weapon = (id: string, name: string): PcRoll => ({ ...newRoll("weapon", id), name, dice: [{ formula: "1d4", mod: true, type: "piercing" }] });
const DAGGER = weapon("dagger", "Dagger");
// Expert in everything, so the block weighs more than its rolls alone.
const skills: PcStats["skills"] = Object.fromEntries(SKILL_KEYS.map((key) => [key, "expert"]));
const bree = (...rolls: PcRoll[]) => character("bree", { name: "Bree", ownerIds: [P1.memberId], stats: { ...(structuredClone(EMPTY_PC_STATS) as PcStats), skills, rolls } });

let leave = async () => {};
afterEach(() => leave());

const all = (tag: string) => page.body.querySelectorAll(tag);
const words = () => page.body.textContent;
async function field(label: string, text: string) {
  const id = all("label").find((el) => el.textContent === label)?.getAttribute("for");
  [...all("input"), ...all("textarea")].find((el) => el.getAttribute("id") === id)!.focus();
  await type(text);
}
/** What a button says, without its unseen words: a kind keeps the room of its other faces. */
function shown(el: PageElement): string {
  return el.childNodes.map((c) => (!(c instanceof PageElement) ? c.textContent : c.hasAttribute("hidden") || c.getAttribute("aria-hidden") === "true" ? "" : shown(c))).join("");
}
/** The page's clock runs ahead here, so a press on what just came up is no second tap of a double tap (lib/pressAgain.ts). */
let ahead = 0;
const now = performance.now.bind(performance);
performance.now = () => now() + ahead;
const later = () => void (ahead += 1_000);
let last = 0;
async function pressed(label: string) {
  later();
  await tapped(label, performance.now());
}
/** A tap right after the last one, as the second of a double tap, however long the page took to draw. */
async function tapped(label: string, at = last + 100) {
  last = at;
  await pointer(all("button").find((el) => shown(el) === label)!, { at });
}
const JSON_BOX = "Open its data in D&D Beyond, copy the whole page, and paste it here. It is read on this device, up to 5 MiB.";
/** Fills the open editor from a D&D Beyond character with a weapon for each name, as its first ticks have it. */
async function readDdb(...weapons: string[]) {
  await pressed("D&D Beyond…");
  await pressed("Paste its JSON instead");
  await field(JSON_BOX, JSON.stringify(ddbSheet("Bree", weapons)));
  await pressed("Read it");
  await settled();
  const review = words();
  await pressed("Use it");
  return review;
}

/** Bree's editor open on her stat block, or on a new weapon. `sheetUrl` is her sheet link. */
async function openEditor(start?: "weapon", sheetUrl?: string) {
  const at = place();
  const root = createRoot(at.root as never);
  const sent: { op: Extract<ClientOp, { t: "character.update" }>; onAnswer: OnAnswer }[] = [];
  const told: string[] = [];
  let closed = 0;
  let made = 0;
  const seen = (...rolls: PcRoll[]) => {
    const who = bree(...rolls);
    const view = room({ characters: { bree: sheetUrl ? { ...who, actor: { ...who.actor, sheetUrl } } : who } });
    return { view, confirmed: view };
  };
  const store = createStore(() => ({ ...seen(), roomId: "r1", connection: "open", you: P1, sceneId: "s1", pending: [], settled: new Map(), refusals: new Map(), local: { selectedIds: [], multi: false } }));
  root.render(
    createElement(RoomProvider, {
      store: store as never,
      actions: { dispatch: (op: never, opts: { onAnswer: OnAnswer }) => sent.push({ op, onAnswer: opts.onAnswer }), newId: () => (start ? "longsword" : `mine${++made}`) } as never,
      ui: { notify: (text: string) => void told.push(text), holdReload() {} } as never,
      assets: { url: () => "" } as never,
      children: createElement(RoomScopeProvider, { scope: new RoomScope(), children: createElement(PcStatsEditor, { characterId: "bree", ...(start ? { start } : {}), onClose: () => void closed++ }) }),
    }),
  );
  await settled();
  const unmount = async () => {
    root.unmount();
    await settled();
  };
  leave = async () => {
    await unmount();
    at.remove();
    leave = async () => {};
  };
  return {
    sent,
    told,
    unmount,
    closed: () => closed,
    words,
    names: (i: number) => sent[i]?.op.patch.stats?.rolls?.map((r) => r.name),
    save: () => pressed("Save"),
    /** What the room holds now, as this page is told it. */
    async now(...rolls: PcRoll[]) {
      store.setState(seen(...rolls));
      await settled();
    },
    /** The room holds these now, and this page still shows another Save of its own over them. */
    under(...rolls: PcRoll[]) {
      store.setState({ confirmed: seen(...rolls).confirmed });
    },
    /** Bree is hurt by a change of this page the room has not heard of yet. */
    hurt() {
      const { confirmed } = store.getState();
      const { bree } = confirmed.characters;
      store.setState({ view: { ...confirmed, characters: { bree: { ...bree!, actor: { ...bree!.actor, hp: { ...bree!.actor.hp, cur: 1 } } } } } });
    },
    async answer(i: number, ...answer: Parameters<OnAnswer>) {
      sent[i]!.onAnswer(...answer);
      await settled();
    },
  };
}
/** Bree's editor open on a new weapon, which the player names Longsword. */
async function typedLongsword() {
  const e = await openEditor("weapon");
  await field("Name", "Longsword");
  await field("Formula", "1d8");
  return e;
}
const refused = (message: string) => ["refused", { code: "invalid", message, text: message }] as const;

describe("closing with nothing changed but the D&D Beyond link", () => {
  const LINK = "Share link or character number";
  const SHEET = "https://www.dndbeyond.com/characters/12345";
  const asks = () => words().includes("Throw away your changes?");

  test("a link typed there is asked about", async () => {
    const e = await openEditor(undefined, SHEET);
    await pressed("D&D Beyond…");
    await field(LINK, "https://www.dndbeyond.com/characters/678");
    await pressed("Back");
    await pressed("Cancel");
    assert.deepEqual([asks(), e.closed()], [true, 0]);
    await pressed("Discard");
    assert.equal(e.closed(), 1);
  });

  test("one changed after the question is asked about again, as is anything else typed after it", async () => {
    const places = [
      { name: "the link", steps: ["D&D Beyond…"], label: LINK },
      { name: "its JSON", steps: ["D&D Beyond…", "Paste its JSON instead"], label: JSON_BOX },
      { name: "pasted text", steps: ["Paste text…"], label: "Paste a whole stat block, from its name to its last action. It is read on this device, and you check what it read before anything is saved." },
      { name: "a field of the block", steps: [], label: "Level" },
    ];
    for (const at of places) {
      const e = await openEditor(undefined, SHEET);
      for (const step of at.steps) await pressed(step);
      await field(at.label, "1");
      await press("Escape");
      assert.deepEqual([asks(), e.closed()], [true, 0], at.name);
      await type("2");
      assert.equal(asks(), false, `${at.name}: typing takes the question back`);
      await press("Escape");
      assert.deepEqual([asks(), e.closed()], [true, 0], `${at.name}: the next Escape asks again`);
      await press("Escape");
      assert.equal(e.closed(), 0, `${at.name}: a second one at once is no answer`);
      later();
      await press("Escape");
      assert.deepEqual([asks(), e.closed()], [false, 0], `${at.name}: a later one means no, and all that was typed stays`);
      await press("Escape");
      await pressed("Discard");
      assert.equal(e.closed(), 1, `${at.name}: only Discard throws it away`);
      await leave();
    }
  });

  test("the character's own sheet link, which the field starts with, is not", async () => {
    const e = await openEditor(undefined, SHEET);
    await pressed("D&D Beyond…");
    await pressed("Back");
    await pressed("Cancel");
    assert.deepEqual([asks(), e.closed()], [false, 1]);
  });
});

describe("the second tap of a double tap, in the place the first one filled", () => {
  test("on Use it saves nothing, since Save stands there next", async () => {
    const e = await openEditor();
    await readDdb("Longsword");
    await tapped("Save");
    assert.equal(e.sent.length, 0);
    await pressed("Save");
    assert.equal(e.sent.length, 1, "a tap of its own saves");
  });

  test("on Cancel throws nothing away, and one on Keep editing neither", async () => {
    const e = await openEditor();
    await field("Level", "7");
    await pressed("Cancel");
    await tapped("Discard");
    assert.equal(e.closed(), 0);
    await pressed("Keep editing");
    await tapped("Cancel");
    assert.ok(!words().includes("Throw away your changes?"));
    await pressed("Cancel");
    await pressed("Discard");
    assert.equal(e.closed(), 1);
  });
});

describe("a Save while someone else adds rolls to the same character", () => {
  test("a Dagger the DM added since the editor opened stays beside the player's Longsword", async () => {
    const e = await typedLongsword();
    await e.now(DAGGER);
    await e.save();
    assert.deepEqual(e.names(0), ["Dagger", "Longsword"]);
    assert.deepEqual(e.sent[0]!.op.expect, { "stats.rolls": expectHash(bree(DAGGER), "stats.rolls") });
  });

  test("one that lands as the Save is on its way: the Save goes again over it, with nothing told, and closes once taken", async () => {
    const e = await typedLongsword();
    await e.save();
    assert.deepEqual(e.names(0), ["Longsword"]);
    await e.now(DAGGER);
    await e.answer(0, ...refused(CHARACTER_CHANGED));
    assert.deepEqual([e.sent.length, e.names(1), e.closed()], [2, ["Dagger", "Longsword"], 0]);
    assert.doesNotMatch(e.words(), /changed since you looked/);
    await e.answer(1, "taken");
    assert.deepEqual([e.closed(), e.told], [1, []]);
  });

  test("weapons read from D&D Beyond that someone else's read saved first are theirs, and the Save's sync record names them so", async () => {
    const e = await openEditor();
    await readDdb("Dagger", "Longsword");
    await e.save();
    const named = (i: number) => Object.keys(e.sent[i]!.op.patch.ddbSync!.rolls);
    const mine = e.sent[0]!.op.patch.stats!.rolls!;
    assert.deepEqual(e.names(0), ["Dagger", "Longsword"]);
    assert.deepEqual(named(0), mine.map((r) => hash12(r.id)));
    const theirs = mine.map((r, i) => ({ ...r, id: `theirs${i}` }));
    await e.now(...theirs);
    await e.answer(0, ...refused(CHARACTER_CHANGED));
    assert.deepEqual(e.sent[1]?.op.patch.stats?.rolls, theirs);
    assert.deepEqual(named(1), theirs.map((r) => hash12(r.id)));
    assert.deepEqual([e.told, e.closed()], [[], 0]);
  });

  test("it goes again over the room's rolls, even while this page shows another Save of its own over them", async () => {
    const e = await typedLongsword();
    await e.save();
    e.under(DAGGER);
    await e.answer(0, ...refused(CHARACTER_CHANGED));
    assert.deepEqual(e.names(1), ["Dagger", "Longsword"]);
    assert.deepEqual(e.sent[1]!.op.expect, { "stats.rolls": expectHash(bree(DAGGER), "stats.rolls") });
  });

  test("a Save with a new maximum HP that goes again keeps the damage this page shows", async () => {
    const e = await openEditor();
    await readDdb("Dagger");
    await e.save();
    assert.deepEqual(e.sent[0]!.op.patch.actor?.hp, { max: 30, cur: 30 });
    await e.now(DAGGER);
    e.hurt();
    await e.answer(0, ...refused(CHARACTER_CHANGED));
    assert.deepEqual(e.sent[1]?.op.patch.actor?.hp, { max: 30 });
  });

  test("with the editor closed meanwhile the Save goes again too, and a refusal it cannot mend is told", async () => {
    const e = await typedLongsword();
    await e.save();
    await e.unmount();
    await e.now(DAGGER);
    await e.answer(0, ...refused(CHARACTER_CHANGED));
    assert.deepEqual([e.names(1), e.told], [["Dagger", "Longsword"], []]);
    await e.answer(1, ...refused(CHARACTER_CHANGED));
    assert.equal(e.sent.length, 2, "with no change to go over it is not sent round and round");
    assert.deepEqual(e.told, ["Bree's stat block was not saved. This character changed since you looked. Check it again."]);
  });

  test("a refusal for anything else is told and never sent again by itself, whatever changed meanwhile", async () => {
    const e = await typedLongsword();
    await e.save();
    await e.now(DAGGER);
    await e.answer(0, ...refused(BLOCK_SAVES_TOO_FAST));
    assert.equal(e.sent.length, 1);
    assert.ok(e.words().includes(BLOCK_SAVES_TOO_FAST));
  });

  test("more rolls than a block holds: Save says how many to take away, sends nothing and keeps the draft", async () => {
    const e = await typedLongsword();
    await e.now(...Array.from({ length: MAX_PC_ROLLS }, (_, i) => weapon(`w${i}`, `Weapon ${i}`)));
    await e.save();
    assert.equal(e.sent.length, 0);
    assert.match(e.words(), /With yours it would hold 41, and it holds at most 40\. Remove 1 here, then save again\./);
    assert.match(e.words(), /Longsword/);
    await e.now(DAGGER);
    await e.save();
    assert.deepEqual(e.names(0), ["Dagger", "Longsword"], "and the next Save goes");
  });

  test("a block too big for both people's rolls: the editor says so, and one already closed is told without what to remove", async () => {
    const riders = [1, 2, 3, 4].map((i) => ({ formula: "2d6+1", type: "slashing" as const, optional: true as const, name: `Extra damage when flanking ${i}` }));
    // Under 40 rolls, and less than one Longsword short of the bound.
    const fits: PcRoll[] = [];
    for (const dice of [riders, weapon("s", "S").dice]) {
      for (;;) {
        const next = { ...weapon(`w${fits.length}`, "S"), dice };
        if (serializedBytes(bree(...fits, next).stats) > LIMITS.pcStatsBytes) break;
        fits.push(next);
      }
    }
    assert.ok(fits.length < MAX_PC_ROLLS - 1);
    const e = await typedLongsword();
    await e.save();
    await e.now(...fits);
    await e.answer(0, ...refused(CHARACTER_CHANGED));
    assert.equal(e.sent.length, 1, "nothing the room would refuse is sent");
    assert.match(e.words(), /With yours it would take 12\.\d KiB, and it holds at most 12 KiB\. Remove a few rolls here, then save again\./);
    await e.now();
    await e.save();
    await e.unmount();
    await e.now(...fits);
    await e.answer(1, ...refused(CHARACTER_CHANGED));
    assert.equal(e.sent.length, 2);
    assert.match(e.told.join(), /^Bree's stat block was not saved\. Bree's stat block changed while you edited it\. With yours it would take 12\.\d KiB, and it holds at most 12 KiB\.$/);
  });
});

/** A re-sync of a character from a D&D Beyond sheet, as its first ticks have it. */
function reread(who: Character, sheet: ReturnType<typeof ddbSheet>, tag: string) {
  let n = 0;
  const newId = () => `${tag}${++n}`;
  const plan = planSync({ mode: "resync", stats: who.stats, level: who.level, character: who, fill: readDdbCharacter(sheet, newId)!, newId });
  return { plan, result: syncResult(plan, defaultTicks(plan)) };
}

/** Bree's player at the room's real store, whose ops reach a stand-in for the server one at a time. */
async function atTheTable() {
  const at = place();
  const root = createRoot(at.root as never);
  const server = new LocalServer(room({ characters: { bree: bree() } }), P1);
  const store = createRoomStore({ roomId: "r1", you: P1, clientId: "c1", clock: new FakeClock() });
  const sent: { n: number; op: ClientOp }[] = [];
  store.setOutbox({
    send(msg) {
      if (msg.t === "op") sent.push({ n: msg.n, op: msg.op as ClientOp });
      return true;
    },
  });
  const connect = () => {
    store.applySnapshot(server.hello({ resumeFrom: store.prepareHello().resumeFrom }));
    store.setConnection("open");
    store.flushOutbox();
  };
  connect();
  const scope = new RoomScope();
  root.render(
    createElement(RoomProvider, {
      store: store.store,
      actions: createRoomActions(store, { sendEph: () => {}, switchScene: () => {} }),
      ui: { notify: (text: string) => assert.fail(text), holdReload() {} } as never,
      assets: { url: () => "" } as never,
      children: createElement(RoomScopeProvider, { scope, children: createElement(PcStatsHost) }),
    }),
  );
  leave = async () => {
    root.unmount();
    await settled();
    at.remove();
    leave = async () => {};
  };
  const rolls = () => server.state.characters.bree!.stats!.rolls;
  return {
    rolls,
    names: () => rolls().map((r) => r.name),
    async open(start?: "weapon") {
      openPcStats(scope, "bree", start ? { start } : {});
      await settled();
    },
    /** Every op on its way reaches the server, those that go again too. */
    async settle() {
      for (let i = 0; sent.length > 0; i++) {
        assert.ok(i < 10, "the Saves settle");
        await this.arrive();
      }
    },
    /** The DM imports her from D&D Beyond, and this page hears of it. */
    async dmReads(...weapons: string[]) {
      const { result } = reread(server.state.characters.bree!, ddbSheet("Bree", weapons), "dm");
      const patch = { stats: { rolls: result.stats.rolls }, ddbSync: result.record };
      store.applyEv(server.external({ t: "character.update", characterId: "bree", patch }, DM)!);
      await settled();
    },
    /** What her next re-sync says of her rolls, with the Longsword now 1d8 on D&D Beyond, and the rolls it leaves. */
    resync() {
      const sheet = ddbSheet("Bree", ["Dagger", "Longsword"]);
      sheet.inventory[1]!.definition.damage.diceString = "1d8";
      const { plan, result } = reread(server.state.characters.bree!, sheet, "next");
      return { says: plan.items.flatMap((i) => (i.type === "roll" ? [`${i.section}: ${(i.mine ?? i.theirs!.roll).name}`] : [])), leaves: result.stats.rolls.map((r) => `${r.name} ${r.dice[0]!.formula}`) };
    },
    /** The oldest op on its way reaches the server, and its answer this page. */
    async arrive() {
      for (const msg of server.batch(sent.splice(0, 1))) if (msg.t === "ev") store.applyEv(msg);
      await settled();
    },
    /** The DM saves the weapons this page has on its way first, under ids of their own. */
    async dmFirst() {
      const op = sent[0]!.op;
      assert.ok(op.t === "character.update" && op.patch.stats?.rolls);
      const theirs = op.patch.stats.rolls.map((r, i) => ({ ...r, id: `dm${i}` }));
      store.applyEv(server.external({ t: "character.update", characterId: "bree", patch: { stats: { rolls: theirs } } }, DM)!);
      await settled();
    },
    /** The DM saves a Whip that this page, with no connection, does not hear of. */
    dmUnheard() {
      server.external({ t: "character.update", characterId: "bree", patch: { stats: { rolls: [weapon("whip", "Whip")] } } }, DM);
    },
    async drop() {
      store.suspend();
      store.setConnection("reconnecting");
      sent.length = 0;
      await settled();
    },
    async connect() {
      connect();
      await settled();
    },
    sent,
  };
}
const FIELDS = "Add a weapon";

describe("an editor opened again while its last Save is on its way", () => {
  test("it says it is saving until the answer, then opens on what the room holds, so a weapon it removes goes", async () => {
    const t = await atTheTable();
    await t.open();
    await readDdb("Dagger", "Longsword");
    await pressed("Save");
    await pressed("Cancel");
    assert.equal(all("dialog").length, 0);
    await t.open();
    assert.match(words(), /Bree's stat block.*Saving…/);
    assert.equal(words().includes(FIELDS), false);
    // The DM's import lands first, so this page's goes again, and its weapons are the DM's.
    await t.dmFirst();
    await t.arrive();
    assert.equal(t.sent.length, 1, "it goes again");
    assert.equal(words().includes(FIELDS), false, "and is waited for");
    await t.arrive();
    assert.ok(words().includes(FIELDS));
    assert.equal(words().includes("Saving…"), false);
    assert.deepEqual(t.rolls().map((r) => r.id), ["dm0", "dm1"]);

    await pressed(all("button").find((el) => el.textContent.startsWith("Dagger"))!.textContent);
    await pressed("Remove");
    await pressed("Remove?");
    await pressed("Save");
    await t.arrive();
    assert.deepEqual(t.names(), ["Longsword"]);
    assert.equal(all("dialog").length, 0);
  });

  test("closed while it waits, it stays closed", async () => {
    const t = await atTheTable();
    await t.open();
    await readDdb("Dagger");
    await pressed("Save");
    await pressed("Cancel");
    await t.open();
    await pressed("Cancel");
    await t.arrive();
    assert.equal(all("dialog").length, 0);
    assert.deepEqual(t.names(), ["Dagger"]);
  });

  test("opened with no connection, it says so still once that Save is in, since its fields do not show it", async () => {
    const t = await atTheTable();
    await t.open();
    await readDdb("Dagger");
    await pressed("Save");
    await pressed("Cancel");
    await t.drop();
    await t.open();
    await t.connect();
    await t.arrive();
    assert.deepEqual(t.names(), ["Dagger"]);
    assert.ok(words().includes("0 of 40 rolls"));
    assert.match(words(), /without your last Save/);
  });

  test("with no connection it opens on the room's copy and says so, and both Saves land once it is back", async () => {
    const t = await atTheTable();
    await t.open();
    await readDdb("Dagger");
    await pressed("Save");
    await pressed("Cancel");
    await t.open();
    assert.ok(words().includes("Saving…"));
    await t.drop();
    assert.match(words(), /without your last Save, which goes in once the connection is back\./);
    assert.ok(words().includes("0 of 40 rolls"));
    await pressed("Add a weapon");
    await field("Name", "Sling");
    await field("Formula", "1d4");
    await pressed("Save");
    // Both were made over rolls the DM has changed since, so both are refused, one answer at a time, and go again.
    t.dmUnheard();
    await t.connect();
    await t.settle();
    assert.deepEqual(t.names(), ["Whip", "Dagger", "Sling"]);
    assert.equal(all("dialog").length, 0);
  });

  test("its buttons are the fields' own while it waits, with Save off", async () => {
    const t = await atTheTable();
    const footer = () => all("footer")[0]!.querySelectorAll("button").map((b) => `${shown(b)}${(b as { disabled?: boolean }).disabled ? " off" : ""}`);
    await t.open();
    const fields = footer();
    await readDdb("Dagger");
    await pressed("Save");
    await pressed("Cancel");
    await t.open();
    assert.ok(words().includes("Saving…"));
    assert.deepEqual([fields, footer()], [["Cancel", "Save"], ["Cancel", "Save off"]]);
  });

  test("opened on a new weapon, closing it gives focus back to the button that opened it, waited for or not", async () => {
    const t = await atTheTable();
    const button = page.createElement("button");
    page.body.appendChild(button);
    for (const waits of [false, true]) {
      if (waits) {
        await t.open();
        await readDdb("Dagger");
        await pressed("Save");
        await pressed("Cancel");
      }
      button.focus();
      await t.open("weapon");
      assert.equal(words().includes("Saving…"), waits);
      await t.settle();
      assert.equal(page.activeElement?.tagName, "INPUT", "on the weapon's Name");
      await pressed("Cancel");
      await pressed("Discard");
      assert.equal(all("dialog").length, 0);
      assert.ok(page.activeElement === button, "focus is back on the button");
    }
    page.body.removeChild(button);
  });
});

describe("a D&D Beyond read into an editor that does not show what the last one brought", () => {
  // One import alone leaves the same.
  const once = { says: ["changes: Longsword"], leaves: ["Dagger 1d6", "Longsword 1d8"] };

  test("the player's own Save, with the connection gone before its answer: no weapon reads as removed, and the next re-sync follows both", async () => {
    const t = await atTheTable();
    await t.open();
    await readDdb("Dagger", "Longsword");
    await pressed("Save");
    await pressed("Cancel");
    await t.drop();
    await t.open();
    assert.doesNotMatch(await readDdb("Dagger", "Longsword"), /you removed it/);
    await pressed("Save");
    await t.connect();
    await t.settle();
    assert.deepEqual(t.names(), ["Dagger", "Longsword"]);
    assert.deepEqual(t.resync(), once);
  });

  test("the DM's import, which lands while the player's editor is open: the same", async () => {
    const t = await atTheTable();
    await t.open();
    await t.dmReads("Dagger", "Longsword");
    assert.doesNotMatch(await readDdb("Dagger", "Longsword"), /you removed it/);
    await pressed("Save");
    await t.settle();
    assert.deepEqual(t.names(), ["Dagger", "Longsword"]);
    assert.deepEqual(t.rolls().map((r) => r.id.slice(0, 2)), ["dm", "dm"]);
    assert.deepEqual(t.resync(), once);
  });
});
