import { fakeWindow, page, PageElement, PageEvent, PageInput, place, pointer, press, settled, type } from "../../components/testing/dom.ts";
import assert from "node:assert/strict";
import { afterEach, describe, test } from "node:test";
import { createStore } from "zustand/vanilla";
import type { RoomState, Token } from "#shared/model.ts";
import type { ClientOp, HpChange } from "#shared/protocol.ts";
import { P1, P2, actor, character, diceLine, entry, pick as oneOf, rng, room, token } from "#shared/testutil.ts";
import type { WaysForm } from "../../canvas/barButtons.ts";
import type { OnAnswer } from "../../state/types.ts";
import type { HpDraft, HpPlace } from "./hpDraft.ts";
import type { HpMode } from "./hpInput.ts";
import type { HpRest } from "./HpSection.tsx";

/*
 * Apply and Enter do what stands on the screen, whatever changed under the
 * number between the typing and the press: every way a number can go, times
 * everything that can happen to the entry meanwhile, judged by what goes to
 * the server. A way that nobody changed stays, or goes out with Apply where
 * the viewer has it no more. It never turns into another one by itself.
 */

const { createElement: h } = await import("react");
const { createRoot } = await import("react-dom/client");
const { RoomProvider, useRoomView } = await import("../../state/view.ts");
const { RoomScope, RoomScopeProvider } = await import("../../state/scope.ts");
const { HpEntry } = await import("./HpSection.tsx");
const { GroupHpEntry } = await import("./GroupHpEntry.tsx");
const { hpTargets } = await import("./groupHp.ts");
const { HP_WAYS } = await import("./hpInput.ts");
const { hpDraftKey, hpDraftSlot, useDropHpDraftsOnSelect, usePutBarAside } = await import("./hpDraft.ts");

Object.defineProperty(globalThis, "ResizeObserver", { value: class { observe() {} unobserve() {} disconnect() {} }, configurable: true });
Object.assign(globalThis, { HTMLInputElement: PageInput, CSS: { escape: (id: string) => id }, matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }), getComputedStyle: () => ({ paddingTop: "0px", scrollPaddingTop: "auto", paddingLeft: "0px", paddingRight: "0px", getPropertyValue: () => "" }) });
Object.assign(PageElement.prototype, { getContext: () => null, getBoundingClientRect: () => ({ left: 0, top: 0, right: 80, bottom: 44, width: 80, height: 44 }) });
Object.assign(fakeWindow, { innerWidth: 1440, innerHeight: 900 });

type Form = WaysForm | "strip";
const FORMS: readonly Form[] = ["frame", "word", "sign", "strip"];
const WAYS: readonly HpMode[] = ["damage", "heal", "temp", "set"];
const labelOf = (mode: HpMode) => HP_WAYS.find((w) => w.mode === mode)!.label;
const ENTRY = "What the number does";

/** Ana, Bo and Bea are the player's, Cy and Di are not, and players may deal damage and heal. Of the player's too are Eva, who is dead, Kim with two tokens, and Hex and Nil, which have no HP: a spell's effect, and a creature whose maximum is 0. */
const mine = (id: string, over: Partial<Token> = {}) => token(id, { name: id, ownerIds: [P1.memberId], actor: { inline: actor({ hp: { cur: 9, max: 20, temp: 0 } }) }, ...over });
const theirs = (id: string) => mine(id, { ownerIds: [P2.memberId] });

let leave = async () => {};
afterEach(() => leave());

async function table(start: { ids: string[]; form?: Form; draft?: HpDraft; applies?: boolean; at?: HpPlace }) {
  await leave();
  const kim = { ownerIds: [], actor: { ref: "kim" } };
  const base = room({
    tokens: {
      Ana: mine("Ana"), Bo: mine("Bo"), Bea: mine("Bea"), Cy: theirs("Cy"), Di: theirs("Di"),
      Eva: mine("Eva", { actor: { inline: actor({ hp: { cur: 0, max: 20, temp: 0 }, life: "dead" }) } }),
      Kim: mine("Kim", kim), Kit: mine("Kit", kim),
      Hex: mine("Hex", { kind: "object", companion: { of: "Ana", turn: "shared" } }),
      Nil: mine("Nil", { actor: { inline: actor({ hp: { cur: 0, max: 0, temp: 0 } }) } }),
    },
    characters: { kim: character("kim", { ownerIds: [P1.memberId], actor: actor({ hp: { cur: 9, max: 20, temp: 0 } }) }) },
  });
  // The roll of the drafts that a rolled amount filled in (`rolled`).
  const log = [diceLine("9:0", "tag", [{ formula: "1d6", faces: [6], total: 6 }], { batch: "b1" })];
  const view: RoomState = { ...base, log, meta: { ...base.meta, settings: { ...base.meta.settings, playersApplyDamage: start.applies ?? true } } };
  const store = createStore<Record<string, unknown>>(() => ({ view, confirmed: view, you: P1, sceneId: "s1", roomId: "r1", connection: "open", pending: [], local: { selectedIds: start.ids, actionBar: true, tool: "select", multi: false, panel: null, panelList: false, sheetHidden: false } }));
  const sent: ClientOp[] = [];
  let putBarAside = () => {};
  /** The server takes each change at once, as the entry of a rolled amount waits for. */
  const dispatch = (op: ClientOp, opts?: { onAnswer?: OnAnswer }) => {
    if (store.getState().connection === "closed") return null;
    queueMicrotask(() => opts?.onAnswer?.("taken"));
    return sent.push(op);
  };
  const actions = { dispatch, newId: () => "g" };
  const scope = new RoomScope();
  if (start.draft) scope.get(hpDraftSlot).set(hpDraftKey("bar", start.ids.map((id) => ({ holder: `token:${id}` }))), start.draft);
  let form: Form = start.form ?? "frame";

  /** The bar over the map as it mounts them, or a panel (`at`): one entry for a group, and one of its own for each creature alone. A blackout takes both away, and so do a drag, another tool and an alert that the viewer opens. */
  function Bar(props: { form: Form }) {
    useDropHpDraftsOnSelect();
    putBarAside = usePutBarAside();
    const tokens = useRoomView((s) => s.view!.tokens);
    const characters = useRoomView((s) => s.view!.characters);
    const ids = useRoomView((s) => s.local.selectedIds);
    const you = useRoomView((s) => s.you)!;
    const away = useRoomView((s) => s.view?.meta.view.blackout === true || s.local.tool !== "select" || !s.local.actionBar || (s as unknown as { dragging?: boolean }).dragging === true);
    const playersApplyDamage = useRoomView((s) => s.view!.meta.settings.playersApplyDamage);
    const picked = ids.flatMap((id) => tokens[id] ?? []);
    const strip = { resting: true, ways: "word", scrolls: false, items: [], shown: null, critInHead: false, critPlace: null, onStatus() {} } satisfies HpRest;
    const ways = props.form === "strip" ? undefined : props.form;
    // In both layouts the bar gives the entry its rest, so a bar that expands keeps its field.
    const rest = { ...strip, resting: props.form === "strip" };
    if (away || picked.length === 0) return null;
    const stands = start.at === "panel" ? { place: "panel" as const } : { place: "bar" as const, rest, ways };
    if (picked.length >= 2) return h(GroupHpEntry, { tokens: picked, ...stands });
    const [target] = hpTargets(picked, { role: you.role, memberId: you.memberId, characters, playersApplyDamage, labels: new Map() });
    return target!.access === "none" || target!.hpLess ? null : h(HpEntry, { key: picked[0]!.id, targets: [target!], access: target!.access, ...stands });
  }

  const at = place();
  const root = createRoot(at.root as never);
  const draw = () =>
    root.render(
      h(RoomProvider, {
        store: store as never,
        actions: actions as never,
        ui: { tap() {}, notify() {}, holdReload() {}, showActions: (actionBar: boolean) => store.setState((s) => ({ local: { ...(s.local as object), actionBar } })) } as never,
        assets: { url: () => "" } as never,
        children: h(RoomScopeProvider, { scope, children: h(Bar, { form }) }),
      }),
    );
  draw();
  await settled();
  leave = async () => {
    leave = async () => {};
    root.unmount();
    await settled();
    scope.dispose();
    at.remove();
  };

  const all = (selector: string) => at.root.querySelectorAll(selector);
  const words = (el: PageElement): string => el.childNodes.map((c) => (!(c instanceof PageElement) ? c.textContent : c.hasAttribute("hidden") ? "" : words(c))).join("");
  const radios = () => all("input").filter((el) => el.getAttribute("type") === "radio") as PageInput[];
  const box = () => all("button").find((el) => (el.getAttribute("aria-label") ?? "").startsWith(ENTRY));
  const field = () => all("input").find((el) => el.getAttribute("aria-label") === "HP change") as PageInput;
  const applyButton = () => all("button").find((el) => words(el) === "Apply")!;
  /** The creatures that a change went to. */
  const sentTo = () => sent.map((op) => { const { target } = op as { target: { tokenId?: string } }; return target.tokenId; });
  /** The way that stands as picked, in whichever form the entry has. */
  const lit = (): HpMode | null => {
    const frame = radios().find((r) => r.checked);
    const name = frame ? words(frame.parentElement!) : (box()?.getAttribute("aria-label") ?? "").slice(ENTRY.length + 2);
    return HP_WAYS.find((w) => w.label === name || w.name === name)?.mode ?? null;
  };
  let clock = performance.now() + 10_000;
  const t = {
    sent, sentTo, field, lit,
    text: () => field().value,
    /** How many ways the frame offers. */
    ways: () => radios().length,
    off: () => applyButton().getAttribute("aria-disabled") === "true",
    says: () => words(at.root),
    /** Picks a way as a person does: its radio, or the box and then its line in the list. */
    async pick(mode: HpMode) {
      const radio = radios().find((r) => words(r.parentElement!) === labelOf(mode));
      // A press on the radio that is on already is no change, which the test page would report as one.
      if (radio) return radio.checked ? undefined : pointer(radio);
      await pointer(box()!);
      const line = page.querySelectorAll('[role="menuitemradio"]').find((el) => HP_WAYS.some((w) => w.mode === mode && w.label === words(el)));
      assert.ok(line, `${mode} in the list`);
      await pointer(line, { at: (clock += 1_000) });
    },
    async type(text: string) {
      field().focus();
      field().setSelectionRange(0, field().value.length);
      if (text === "") await press("Backspace");
      else await type(text);
    },
    async set(next: (s: RoomState) => Partial<RoomState>) {
      store.setState((s) => ({ view: { ...(s.view as RoomState), ...next(s.view as RoomState) } }));
      await settled();
    },
    async state(next: Record<string, unknown>) {
      store.setState(next);
      await settled();
    },
    /** A tap on them, which brings their bar too. */
    async select(ids: string[]) {
      store.setState((s) => ({ local: { ...(s.local as object), selectedIds: [...ids], actionBar: true } }));
      await settled();
    },
    /** The bar goes for a roll's card, as its summary and its chip have it, or by the viewer's own Close beside the token's panel. */
    async aside(why: "roll" | "close" = "roll") {
      if (why === "roll") putBarAside();
      else store.setState((s) => ({ local: { ...(s.local as object), actionBar: false } }));
      await settled();
    },
    async tool(tool: string) {
      store.setState((s) => ({ local: { ...(s.local as object), tool } }));
      await settled();
    },
    async shape(next: Form) {
      form = next;
      draw();
      await settled();
    },
    /** What a press of Apply, or Enter in the field, sends: the change once for each creature. */
    async apply(by: "Apply" | "Enter" = "Apply"): Promise<HpChange[]> {
      const before = sent.length;
      if (by === "Apply") await pointer(applyButton(), { at: (clock += 1_000) });
      else {
        // The test page leaves it to the test that Enter in a field submits its form.
        at.root.querySelector("form")!.dispatchEvent(new PageEvent("submit", { timeStamp: (clock += 1_000) }));
        await settled();
      }
      return sent.slice(before).map((op) => (op as { change: HpChange }).change);
    },
  };
  return t;
}

type Typed = { name: string; way: HpMode; change: HpChange; put(t: Table): Promise<void>; draft?: HpDraft };
type Table = Awaited<ReturnType<typeof table>>;
const changeOf = (way: HpMode, n: number): HpChange => (way === "set" ? { kind: way, cur: n } : { kind: way, amount: n });
const fire: HpChange = { kind: "damage", amount: 10, parts: [{ amount: 10, type: "fire" }] };
const rolled = (mode: "damage" | "heal"): HpDraft => ({ mode, text: "6", crit: false, chipMode: mode, chip: { amount: 6, lineId: "9:0", lineIds: ["9:0"], batch: "b1", text: "Use 6", critical: false, ...(mode === "damage" ? { parts: [{ amount: 6, type: "cold" as const }] } : {}) } });
const typed = (text: string, change: HpChange, picked: HpMode = "damage"): Typed => ({
  name: `"${text}" with ${labelOf(picked)} picked`,
  way: change.kind,
  change,
  async put(t) {
    if (picked !== "damage") await t.pick(picked);
    await t.type(text);
  },
});
const TYPED: readonly Typed[] = [
  ...WAYS.map((way) => typed("8", changeOf(way, 8), way)),
  typed("+5", changeOf("heal", 5)),
  typed("-7", changeOf("damage", 7), "heal"),
  typed("=20", changeOf("set", 20)),
  typed("t5", changeOf("temp", 5), "set"),
  typed("10 fire", fire),
  typed("10 fire", fire, "heal"),
  { name: "a rolled 6 Cold", way: "damage", change: { kind: "damage", amount: 6, parts: [{ amount: 6, type: "cold" }] }, draft: rolled("damage"), async put() {} },
  { name: "a rolled healing of 6", way: "heal", change: changeOf("heal", 6), draft: rolled("heal"), async put() {} },
];

const life = (id: string, cur: number, state: "dead" | "dying") => (s: RoomState) => ({ tokens: { ...s.tokens, [id]: { ...s.tokens[id]!, actor: { inline: actor({ hp: { cur, max: 20, temp: 0 }, life: state }) } } } });
const owned = (id: string, by: string) => (s: RoomState) => ({ tokens: { ...s.tokens, [id]: { ...s.tokens[id]!, ownerIds: [by] } } });
const blackout = (on: boolean) => (s: RoomState) => ({ meta: { ...s.meta, view: { ...s.meta.view, blackout: on } } });
/** A blackout as a player's copy has it: with no creature in it. Gives back what ends it, with `after` done meanwhile. */
async function paused(t: Table): Promise<(after?: (s: RoomState) => Partial<RoomState>) => Promise<void>> {
  let tokens: RoomState["tokens"] = {};
  await t.set((s) => ((tokens = s.tokens), { ...blackout(true)(s), tokens: {} }));
  return (after = () => ({})) => t.set((s) => ({ ...blackout(false)(s), tokens, ...after({ ...s, tokens }) }));
}

/** What can happen to an entry with a number in it. `drops` leaves the viewer damage and healing alone. */
type Change = { name: string; drops?: boolean; only?: "one" | "group"; run(t: Table, typed: Typed): Promise<void> };
const CHANGES: readonly Change[] = [
  { name: "nothing", async run() {} },
  { name: "the way that stands is picked again", run: (t, d) => t.pick(d.way) },
  ...WAYS.map((way): Change => ({
    name: `${labelOf(way)} and back`,
    async run(t, d) {
      await t.pick(way);
      assert.equal(t.lit(), way);
      await t.pick(d.way);
    },
  })),
  {
    name: "round every way",
    async run(t, d) {
      for (const way of [...WAYS, d.way]) await t.pick(way);
    },
  },
  { name: "one of another player's joins", only: "group", drops: true, run: (t) => t.select(["Ana", "Bo", "Cy"]) },
  { name: "the creature goes to another player", drops: true, run: (t) => t.set(owned("Ana", P2.memberId)) },
  {
    name: "it goes and comes back",
    async run(t) {
      await t.set(owned("Ana", P2.memberId));
      await t.set(owned("Ana", P1.memberId));
    },
  },
  { name: "one of their own joins", only: "group", run: (t) => t.select(["Ana", "Bo", "Bea"]) },
  { name: "others are selected", only: "group", run: (t) => t.select(["Bea", "Bo"]) },
  { name: "others of another player are selected", only: "group", drops: true, run: (t) => t.select(["Cy", "Di"]) },
  { name: "it dies", run: (t) => t.set(life("Ana", 0, "dead")) },
  { name: "it falls to 0", run: (t) => t.set(life("Ana", 0, "dying")) },
  { name: "the turn moves on", run: (t) => t.set(() => ({ encounter: { rev: 1, round: 2, activeEntryId: "e2", entries: [entry("e1", { tokenId: "Ana" }), entry("e2", { tokenId: "Cy" })] } })) },
  {
    name: "the connection goes, and a press meanwhile",
    async run(t) {
      await t.state({ connection: "closed" });
      assert.deepEqual(await t.apply(), []);
      await t.state({ connection: "open" });
    },
  },
  {
    name: "the entry takes every form",
    async run(t) {
      for (const form of FORMS) await t.shape(form);
    },
  },
  {
    name: "the game pauses and resumes",
    async run(t) {
      await t.set(blackout(true));
      await t.set(blackout(false));
    },
  },
  {
    name: "it goes to another player while the game is paused",
    drops: true,
    async run(t) {
      await t.set(blackout(true));
      await t.set(owned("Ana", P2.memberId));
      await t.set(blackout(false));
    },
  },
];

const REFUSED = /You can only deal damage to or heal/;

describe("Apply and Enter do what stands on the screen", () => {
  let turn = 0;
  for (const change of CHANGES) {
    test(`a number is typed, then: ${change.name}`, async () => {
      for (const form of FORMS) for (const ids of [["Ana"], ["Ana", "Bo"]]) for (const d of TYPED) {
        if (change.only === "group" && ids.length < 2) continue;
        const where = `${d.name}, ${form}, ${ids.length === 1 ? "one creature" : "a group"}`;
        const t = await table({ ids, form, draft: d.draft });
        await d.put(t);
        const text = t.text();
        assert.equal(t.lit(), d.way, where);
        await change.run(t, d);
        const by = turn++ % 2 === 0 ? "Apply" : "Enter";
        if (change.drops && (d.way === "temp" || d.way === "set")) {
          assert.deepEqual([t.lit(), t.text(), t.off()], [null, text, true], where);
          assert.match(t.says(), REFUSED, where);
          assert.deepEqual(await t.apply(by), [], where);
          await t.pick("damage");
          const number = Number(/\d+/.exec(text)![0]);
          assert.deepEqual([t.lit(), t.text(), t.off()], ["damage", String(number), false], where);
          assert.deepEqual(new Set((await t.apply(by)).map((c) => JSON.stringify(c))), new Set([JSON.stringify(changeOf("damage", number))]), where);
          continue;
        }
        assert.deepEqual([t.lit(), t.text(), t.off()], [d.way, text, false], where);
        const sent = await t.apply(by);
        assert.ok(sent.length > 0, where);
        for (const one of sent) assert.deepEqual(one, d.change, where);
        assert.deepEqual([t.lit(), t.text()], ["damage", ""], `${where}: then Damage again`);
      }
    });
  }

  test("a way that this viewer has no more is no way until they pick one, and theirs again once they have it back", async () => {
    for (const form of FORMS) for (const way of ["temp", "set"] as const) {
      const t = await table({ ids: ["Ana", "Bo"], form });
      await t.pick(way);
      await t.type("8");
      await t.select(["Ana", "Bo", "Cy"]);
      await t.type("81");
      assert.deepEqual([t.lit(), t.off()], [null, true], "typing on picks nothing");
      await t.select(["Ana", "Bo"]);
      assert.deepEqual([t.lit(), t.off()], [way, false]);
      await t.select(["Ana", "Bo", "Cy"]);
      await t.type("");
      assert.equal(t.lit(), "damage", "an empty field has nothing to misread");
      await t.type("8");
      assert.deepEqual([t.lit(), t.off()], ["damage", false]);
      await t.select(["Ana", "Bo"]);
      assert.equal(t.lit(), "damage", "what stood on the screen stays");
    }
  });
});

/** What can happen to an entry with a way picked and nothing typed. `to` is what stands then, the way where it isn't said. */
const EMPTY: readonly { name: string; ids: string[]; to?: HpMode; drops?: boolean; run(t: Table): Promise<void> }[] = [
  { name: "one joins", ids: ["Ana", "Bo"], run: (t) => t.select(["Ana", "Bo", "Bea"]) },
  { name: "one leaves", ids: ["Ana", "Bo", "Bea"], run: (t) => t.select(["Ana", "Bo"]) },
  {
    name: "somebody else removes one",
    ids: ["Ana", "Bo", "Bea"],
    run: (t) => t.set((s) => ({ tokens: Object.fromEntries(Object.entries(s.tokens).filter(([id]) => id !== "Bea")) })),
  },
  {
    name: "somebody else removes one of two",
    ids: ["Ana", "Bo"],
    run: (t) => t.set((s) => ({ tokens: Object.fromEntries(Object.entries(s.tokens).filter(([id]) => id !== "Bo")) })),
  },
  { name: "a second joins", ids: ["Ana"], run: (t) => t.select(["Ana", "Bo"]) },
  {
    name: "a drag over the map takes the bar away",
    ids: ["Ana"],
    async run(t) {
      await t.state({ dragging: true });
      await t.state({ dragging: false });
    },
  },
  {
    name: "it goes to another player and comes back during a drag",
    ids: ["Ana"],
    drops: true,
    async run(t) {
      await t.state({ dragging: true });
      await t.set(owned("Ana", P2.memberId));
      await t.set(owned("Ana", P1.memberId));
      await t.state({ dragging: false });
    },
  },
  { name: "one of another player's joins", ids: ["Ana", "Bo"], drops: true, run: (t) => t.select(["Ana", "Bo", "Cy"]) },
  { name: "one of another player's joins the one", ids: ["Ana"], drops: true, run: (t) => t.select(["Ana", "Cy"]) },
  {
    name: "a drag of two takes the bar away, and one leaves meanwhile",
    ids: ["Ana", "Bo"],
    async run(t) {
      await t.state({ dragging: true });
      await t.select(["Ana"]);
      await t.state({ dragging: false });
    },
  },
  {
    name: "the game pauses and resumes",
    ids: ["Ana"],
    async run(t) {
      const resume = await paused(t);
      await resume();
    },
  },
  {
    name: "another tool is taken, and then Select again",
    ids: ["Ana"],
    to: "damage",
    async run(t) {
      await t.tool("ruler");
      await t.tool("select");
    },
  },
  {
    name: "a number waits under it, both go to another player, and another of their own is selected with them and then alone",
    ids: ["Ana", "Bo"],
    to: "damage",
    async run(t) {
      await t.type("8");
      await t.set(owned("Ana", P2.memberId));
      await t.set(owned("Bo", P2.memberId));
      await t.select(["Ana", "Bo", "Bea"]);
      await t.select(["Bea"]);
    },
  },
  {
    name: "a number waits under it, others are selected, and the number is taken out",
    ids: ["Ana", "Bo"],
    to: "damage",
    async run(t) {
      await t.type("8");
      await t.select(["Bea", "Kim"]);
      await t.type("");
    },
  },
  {
    name: "one joins, and the one it was picked for leaves",
    ids: ["Ana"],
    to: "damage",
    async run(t) {
      await t.select(["Ana", "Bo"]);
      await t.select(["Bo"]);
    },
  },
  ...["Hex", "Nil"].map((id) => ({
    name: `the one it was picked for leaves ${id}, which has no HP, and another of their own joins`,
    ids: ["Ana", id],
    to: "damage" as const,
    async run(t: Table) {
      await t.select([id]);
      await t.select([id, "Bea"]);
    },
  })),
  { name: "another token of the same character is selected in its place", ids: ["Kim", "Ana"], run: (t) => t.select(["Kit", "Ana"]) },
  { name: "another creature is tapped", ids: ["Ana"], to: "damage", run: (t) => t.select(["Bo"]) },
  { name: "others are selected", ids: ["Ana", "Bo"], to: "damage", run: (t) => t.select(["Bea", "Cy"]) },
  {
    name: "the selection goes, and the same is selected again",
    ids: ["Ana"],
    to: "damage",
    async run(t) {
      await t.select([]);
      await t.select(["Ana"]);
    },
  },
  {
    name: "a number is applied, and then one leaves",
    ids: ["Ana", "Bo"],
    to: "damage",
    async run(t) {
      await t.type("3");
      await t.apply();
      await t.select(["Ana"]);
    },
  },
];

describe("a way picked with nothing typed yet", () => {
  for (const change of EMPTY) {
    test(`${change.name}: ${change.to ? "Damage again" : "it stays"}`, async () => {
      for (const form of FORMS) for (const way of WAYS) {
        const t = await table({ ids: change.ids, form });
        await t.pick(way);
        assert.equal(t.lit(), way);
        await change.run(t);
        const to = change.to ?? (change.drops && way !== "heal" ? "damage" : way);
        assert.equal(t.lit(), to, `${labelOf(way)}, ${form}`);
        await t.type("8");
        assert.equal(t.lit(), to, "and typing changes no pick");
        const sent = await t.apply();
        assert.ok(sent.length > 0);
        for (const one of sent) assert.deepEqual(one, changeOf(to, 8));
      }
    });
  }
});

/*
 * Players may not touch each other's HP here. Cy is another player's, so a
 * group with Cy in it leaves Cy out of every change, and a way picked for it
 * was picked for the others alone.
 */
const LEFT_OUT: readonly { name: string; ids: string[]; to?: HpMode; sentTo: string[]; run(t: Table): Promise<void> }[] = [
  {
    name: "the one it was picked for leaves, and one of their own joins the one left out",
    ids: ["Ana", "Cy"],
    to: "damage",
    sentTo: ["Bea"],
    async run(t) {
      await t.select(["Cy"]);
      await t.select(["Cy", "Bea"]);
    },
  },
  { name: "one of their own takes the other's place in one step", ids: ["Ana", "Cy"], to: "damage", sentTo: ["Bea"], run: (t) => t.select(["Cy", "Bea"]) },
  {
    name: "one of their own takes the other's place during a drag",
    ids: ["Ana", "Cy"],
    to: "damage",
    sentTo: ["Bea"],
    async run(t) {
      await t.state({ dragging: true });
      await t.select(["Cy", "Bea"]);
      await t.state({ dragging: false });
    },
  },
  {
    name: "the creature goes to another player and comes back",
    ids: ["Ana"],
    to: "damage",
    sentTo: ["Ana"],
    async run(t) {
      await t.set(owned("Ana", P2.memberId));
      await t.set(owned("Ana", P1.memberId));
    },
  },
  {
    name: "it goes to another player and comes back in a group with one left out",
    ids: ["Ana", "Cy"],
    to: "damage",
    sentTo: ["Ana"],
    async run(t) {
      await t.set(owned("Ana", P2.memberId));
      await t.set(owned("Ana", P1.memberId));
    },
  },
  {
    name: "it goes to another player and comes back during a drag",
    ids: ["Ana"],
    to: "damage",
    sentTo: ["Ana"],
    async run(t) {
      await t.state({ dragging: true });
      await t.set(owned("Ana", P2.memberId));
      await t.set(owned("Ana", P1.memberId));
      await t.state({ dragging: false });
    },
  },
  {
    name: "it goes to another player while the game is paused, and comes back after",
    ids: ["Ana"],
    to: "damage",
    sentTo: ["Ana"],
    async run(t) {
      const resume = await paused(t);
      await resume(owned("Ana", P2.memberId));
      await t.set(owned("Ana", P1.memberId));
    },
  },
  { name: "the one left out leaves", ids: ["Ana", "Cy"], sentTo: ["Ana"], run: (t) => t.select(["Ana"]) },
  { name: "one of another player's joins", ids: ["Ana"], sentTo: ["Ana"], run: (t) => t.select(["Ana", "Cy"]) },
  { name: "one of two goes to another player", ids: ["Ana", "Bo"], sentTo: ["Ana"], run: (t) => t.set(owned("Bo", P2.memberId)) },
];

describe("a creature the viewer may not change holds no way", () => {
  for (const change of LEFT_OUT) {
    test(`${change.name}: ${change.to ? "Damage again" : "it stays"}`, async () => {
      for (const form of FORMS) for (const way of WAYS) {
        const t = await table({ ids: change.ids, form, applies: false });
        await t.pick(way);
        assert.equal(t.lit(), way);
        await change.run(t);
        const to = change.to ?? way;
        assert.equal(t.lit(), to, `${labelOf(way)}, ${form}`);
        await t.type("8");
        assert.deepEqual(await t.apply(), [changeOf(to, 8)]);
        assert.deepEqual(t.sentTo(), change.sentTo);
      }
    });
  }
});

describe("the bar steps aside for a roll's card", () => {
  const twoForms = ["strip", "frame"] as const;

  test("a number that waits is there again with its way once the same creatures' bar is back", async () => {
    for (const ids of [["Ana"], ["Ana", "Bo"], ["Kim"]]) for (const form of twoForms) for (const typed of TYPED) {
      if (typed.draft) continue;
      const t = await table({ ids, form });
      await typed.put(t);
      const [way, text] = [t.lit(), t.text()];
      await t.aside();
      assert.equal(t.field(), undefined);
      await t.select([...ids].reverse());
      const where = `${typed.name}, ${ids.join(" ")}, ${form}`;
      assert.deepEqual([t.lit(), t.text()], [way, text], where);
      assert.deepEqual(await t.apply(), ids.map(() => typed.change), where);
      assert.equal(t.text(), "", where);
      // It was there once.
      await t.aside("close");
      await t.select(ids);
      assert.equal(t.text(), "", where);
    }
  });

  test("a rolled amount keeps its damage type", async () => {
    const t = await table({ ids: ["Ana"], draft: rolled("damage") });
    await t.aside();
    await t.select(["Ana"]);
    assert.deepEqual(await t.apply(), [{ kind: "damage", amount: 6, parts: [{ amount: 6, type: "cold" }] }]);
  });

  test("it waits through a pause as well", async () => {
    const t = await table({ ids: ["Ana"] });
    await t.pick("heal");
    await t.type("8");
    await t.aside();
    await (await paused(t))();
    assert.equal(t.field(), undefined);
    await t.select(["Ana"]);
    assert.deepEqual([t.lit(), t.text()], ["heal", "8"]);
  });

  const GONE: readonly [string, (t: Table) => Promise<void>][] = [
    ["another creature was picked meanwhile", async (t) => { await t.aside(); await t.select(["Bo"]); }],
    ["another one joins", async (t) => { await t.aside(); await t.select(["Ana", "Bo"]); }],
    ["another tool was out meanwhile", async (t) => { await t.aside(); await t.tool("ruler"); await t.tool("select"); }],
    ["the viewer closed the bar", (t) => t.aside("close")],
  ];
  for (const [why, run] of GONE) {
    test(`the number is gone where ${why}`, async () => {
      for (const form of twoForms) for (const way of WAYS) {
        const t = await table({ ids: ["Ana"], form });
        await t.pick(way);
        await t.type("8");
        await run(t);
        if (t.field()) assert.equal(t.text(), "", labelOf(way));
        await t.select(["Ana"]);
        assert.equal(t.text(), "", labelOf(way));
      }
    });
  }
});

/* Hex is a spell's effect and Nil has a maximum of 0. */
describe("a creature with no HP", () => {
  const says = (names: string) => `Leaves out ${names}: no HP.`;

  test("is left out of what a group gets, and the entry says so", async () => {
    for (const at of ["bar", "panel"] as const) for (const way of WAYS) {
      const t = await table({ ids: ["Hex", "Ana", "Nil", "Bo"], at });
      assert.ok(t.says().includes(says("Hex, Nil")), t.says());
      await t.pick(way);
      await t.type("8");
      assert.ok(t.says().includes("to each of 2"), t.says());
      assert.deepEqual(await t.apply(), [changeOf(way, 8), changeOf(way, 8)], labelOf(way));
      assert.deepEqual(t.sentTo(), ["Ana", "Bo"]);
    }
  });

  test("doesn't say what the others take: theirs beside an effect that is the player's own takes damage and healing alone", async () => {
    const t = await table({ ids: ["Cy", "Hex"] });
    await t.pick("heal");
    assert.equal(t.ways(), 2);
    assert.ok(!t.says().includes("some of them are not yours"), t.says());
    await t.type("8");
    assert.ok(!t.says().includes("to each of"), t.says());
    assert.deepEqual([await t.apply(), t.sentTo()], [[changeOf("heal", 8)], ["Cy"]]);
  });

  test("gets nothing once the other one is another player's after a pause", async () => {
    for (const at of ["bar", "panel"] as const) for (const way of WAYS) for (const applies of [false, true]) {
      const t = await table({ ids: ["Ana", "Hex"], applies, at });
      await t.pick(way);
      await t.type("8");
      const resume = await paused(t);
      await resume(owned("Ana", P2.memberId));
      const where = `${labelOf(way)}, ${at}, ${applies ? "players apply damage" : "each their own"}`;
      if (!applies) assert.deepEqual([t.field() === undefined, t.says()], [true, "You cannot change the HP of any of them."], where);
      else {
        const goes = way === "damage" || way === "heal";
        assert.deepEqual(await t.apply(), goes ? [changeOf(way, 8)] : [], where);
        assert.deepEqual(t.sentTo(), goes ? ["Ana"] : [], where);
      }
    }
  });

  test("alone in a group has no entry, and the words say why", async () => {
    const t = await table({ ids: ["Hex", "Nil"] });
    assert.deepEqual([t.field() === undefined, t.says()], [true, "None of them has HP."]);
  });
});

/* The bar's pick stands outside its entry (hpPickSlot). A panel has its draft alone. */
describe("a way picked in a panel's entry, over a pause", () => {
  for (const text of ["8", ""]) {
    const what = text === "" ? "with nothing typed" : "under a number";
    test(`${what} it stays for the same creatures, and for the next number too`, async () => {
      for (const ids of [["Ana"], ["Ana", "Bo"]]) for (const way of WAYS) {
        const t = await table({ ids, at: "panel" });
        await t.pick(way);
        await t.type(text);
        const resume = await paused(t);
        assert.equal(t.field(), undefined, "the pause takes the panel away");
        await resume();
        const where = `${labelOf(way)}, ${ids.length}`;
        assert.deepEqual([t.lit(), t.text()], [way, text], where);
        await t.type("");
        await t.type("9");
        assert.equal(t.lit(), way, where);
        assert.deepEqual(new Set((await t.apply()).map((c) => JSON.stringify(c))), new Set([JSON.stringify(changeOf(way, 9))]), where);
        assert.deepEqual(t.sentTo(), ids, where);
      }
    });

    test(`${what} it is Damage once the creature it was picked for is another player's after it`, async () => {
      for (const way of ["temp", "set"] as const) {
        const t = await table({ ids: ["Ana"], at: "panel" });
        await t.pick(way);
        await t.type(text);
        const resume = await paused(t);
        await resume(owned("Ana", P2.memberId));
        assert.deepEqual([t.lit(), t.text(), t.off()], text === "" ? ["damage", "", true] : [null, text, true], "a number that waits keeps its way, and goes nowhere");
        await t.type("");
        assert.equal(t.lit(), "damage", labelOf(way));
        await t.set(owned("Ana", P1.memberId));
        assert.equal(t.lit(), "damage", `${labelOf(way)}, and it stays so`);
      }
    });
  }
});

/*
 * Everything at once, in any order, with a judge that knows nothing of how
 * the entry does it. An entry with an empty field stands on another way than
 * Damage only if the viewer tapped that way while a creature that takes it
 * was selected, and that same creature has been selected and has taken it at
 * every moment since. A number in the field goes the way it was typed or
 * tapped for, or nowhere.
 */
const ALL = ["Ana", "Bo", "Bea", "Eva", "Kim", "Kit", "Hex", "Nil", "Cy", "Di"] as const;
const NO_HP = new Set<string>(["Hex", "Nil"]);
/** Two tokens of one character are one creature. */
const creature = (id: string) => (id === "Kit" ? "Kim" : id);
const NUMBERS: readonly { text: string; way: HpMode | null; change(way: HpMode): HpChange }[] = [
  ...["7", "8"].map((text) => ({ text, way: null, change: (way: HpMode) => changeOf(way, Number(text)) })),
  { text: "+5", way: "heal", change: (way) => changeOf(way, 5) },
  { text: "=20", way: "set", change: (way) => changeOf(way, 20) },
  { text: "t5", way: "temp", change: (way) => changeOf(way, 5) },
  { text: "10 fire", way: "damage", change: (way) => (way === "damage" ? fire : changeOf(way, 10)) },
];

/** What stands in the field, the way it goes, and the way that holds under a sign. */
type Waiting = { is: (typeof NUMBERS)[number]; way: HpMode; under: HpMode };

describe("no order of taps and changes gives a creature a way that was picked for another", () => {
  /** What the walks came past, so a judge that never has anything to judge is no green. */
  const met = { steps: 0, stood: 0, lapsed: 0, refused: 0, sent: 0 };

  async function walk(seed: number, steps: number): Promise<void> {
    const r = rng(seed);
    const world = { selected: ["Ana"], theirs: new Set<string>(["Cy", "Di"]), applies: seed % 2 === 0, away: false, aside: false, tool: "select" };
    const t = await table({ ids: world.selected, form: oneOf(r, FORMS), applies: world.applies });
    /** The way last tapped and the creatures that have taken it at every moment since. `steady` while nothing else may have ended it. */
    let tapped: { way: HpMode; by: Set<string>; steady: boolean } | null = null;
    let number: Waiting | null = null;
    /** A number left behind a pause or a roll's card whose entry has not come back yet. */
    let shelf: Waiting | null = null;
    let bar: string | null = "Ana";
    const log: string[] = [];

    const access = (id: string) => (!world.theirs.has(id) ? "all" : world.applies ? "relative" : "none");
    const takes = (id: string, way: HpMode) => !NO_HP.has(id) && (access(id) === "all" || (access(id) === "relative" && (way === "damage" || way === "heal")));
    const takers = (way: HpMode) => new Set(world.selected.filter((id) => takes(id, way)).map(creature));
    const reached = () => world.selected.filter((id) => access(id) !== "none" && !NO_HP.has(id));
    const open = (way: HpMode) => way === "damage" || way === "heal" || reached().every((id) => access(id) === "all");
    const barNow = (): string | null => {
      if (world.away || world.aside || world.tool !== "select" || reached().length === 0) return null;
      return world.selected.length > 1 ? "group" : world.selected[0]!;
    };

    const look = (step: string) => {
      const where = `seed ${seed}: ${log.join(", ")}`;
      if (tapped) {
        const now = takers(tapped.way);
        for (const id of tapped.by) if (!now.has(id)) tapped.by.delete(id);
        if (tapped.by.size === 0) tapped = null;
      }
      const next = barNow();
      if (step === "roll asked") {
        if (number) [shelf, number] = [number, null];
      } else if (step === "pause") {
        // An entry that stood leaves its number, and one that was not up leaves alone what lies there.
        if (next === null && number) [shelf, number] = [number, null];
        else if (next !== null && bar === null) [number, shelf] = [shelf, null];
      } else if (next !== bar) {
        number = null;
        if (next !== null) [number, shelf] = [shelf, null];
      }
      bar = next;
      if (bar === null) return assert.equal(t.field(), undefined, where);
      if (tapped && !open(tapped.way)) tapped.steady = false;
      if (number) {
        const goes = open(number.way);
        if (!goes) met.refused++;
        assert.deepEqual([t.lit(), t.off()], [goes ? number.way : null, !goes], where);
        return assert.match(t.text(), new RegExp(`${/\d+/.exec(number.is.text)![0]}`), where);
      }
      assert.equal(t.text(), "", where);
      const lit = t.lit();
      if (lit !== "damage") {
        met.stood++;
        assert.equal(lit, tapped?.way, `${where}: nobody tapped it for these`);
      } else if (tapped?.steady) assert.equal(tapped.way, "damage", `${where}: it was tapped for these, and nothing ended it`);
      else met.lapsed++;
    };

    const select = async (ids: string[]) => {
      if ([...ids].sort().join() !== [...world.selected].sort().join()) shelf = null;
      world.selected = ids;
      world.aside = false;
      await t.select(ids);
    };
    const give = (id: string) => {
      const back = world.theirs.has(id);
      if (back) world.theirs.delete(id);
      else world.theirs.add(id);
      return owned(id, back ? P1.memberId : P2.memberId);
    };
    const applies = () => {
      world.applies = !world.applies;
      return (s: RoomState) => ({ meta: { ...s.meta, settings: { ...s.meta.settings, playersApplyDamage: world.applies } } });
    };
    /** Kim's two tokens belong to whoever plays the character, so they don't change hands here. */
    const GIVEN = ["Ana", "Bo", "Bea", "Eva", "Hex", "Nil", "Cy", "Di"] as const;

    const STEPS: readonly [weight: number, name: string, run: () => Promise<boolean | void>][] = [
      [3, "select", async () => select([...new Set([oneOf(r, ALL), ...(r() < 0.6 ? [oneOf(r, ALL)] : []), ...(r() < 0.3 ? [oneOf(r, ALL)] : [])])])],
      [5, "add", async () => {
        const id = oneOf(r, ALL);
        if (world.selected.includes(id)) return false;
        await select([...world.selected, id]);
      }],
      [5, "take out", async () => {
        if (world.selected.length === 0) return false;
        const out = oneOf(r, world.selected);
        await select(world.selected.filter((id) => id !== out));
      }],
      [6, "give or get back", async () => {
        const selected = GIVEN.filter((id) => world.selected.includes(id));
        await t.set(give(oneOf(r, selected.length > 0 && r() < 0.7 ? selected : GIVEN)));
      }],
      [2, "player damage", async () => t.set(applies())],
      [1, "tool", async () => {
        world.tool = world.tool === "select" ? "ruler" : "select";
        [tapped, shelf] = [null, null];
        await t.tool(world.tool);
      }],
      [2, "roll asked", async () => {
        if (bar === null) return false;
        world.aside = true;
        await t.aside();
      }],
      [0, "their bar", async () => select(world.selected)],
      [1, "drag", async () => {
        world.away = !world.away;
        await t.state({ dragging: world.away });
      }],
      [1, "pause", async () => {
        const resume = await paused(t);
        await resume(r() < 0.5 ? give(oneOf(r, GIVEN)) : undefined);
      }],
      [1, "form", async () => t.shape(oneOf(r, FORMS))],
      [7, "pick", async () => {
        const way = oneOf(r, WAYS);
        if (bar === null || !open(way)) return false;
        if (t.lit() === way) return void (await t.pick(way));
        await t.pick(way);
        tapped = way === "damage" ? null : { way, by: takers(way), steady: true };
        if (number) number = { ...number, way, under: way };
      }],
      [8, "type", async () => {
        if (bar === null) return false;
        const is = oneOf(r, NUMBERS);
        const under = number?.under ?? t.lit()!;
        await t.type(is.text);
        number = { is, way: is.way ?? under, under };
      }],
      [3, "clear", async () => {
        if (!number) return false;
        await t.type("");
        number = null;
      }],
      [5, "apply", async () => {
        if (bar === null) return false;
        const from = t.sent.length;
        const sent = await t.apply(r() < 0.5 ? "Apply" : "Enter");
        const goes = number !== null && open(number.way);
        const where = `seed ${seed}: ${log.join(", ")}`;
        assert.equal(sent.length > 0, goes, where);
        if (!number || !goes) return;
        for (const one of sent) assert.deepEqual(one, number.is.change(number.way), where);
        assert.deepEqual(t.sentTo().slice(from).map((id) => creature(id!)).sort(), [...new Set(reached().map(creature))].sort(), `${where}: each of them, once`);
        met.sent++;
        [number, tapped] = [null, null];
      }],
    ];
    const bag = STEPS.flatMap((step) => Array.from({ length: step[0] }, () => step));
    for (let i = 0; i < steps; i++) {
      // Back from another tool or a drag soon, since nothing can be tapped meanwhile.
      const back = r() < 0.4 ? (world.away ? "drag" : world.tool !== "select" ? "tool" : world.aside ? "their bar" : null) : null;
      const [, name, run] = back === null ? oneOf(r, bag) : STEPS.find((step) => step[1] === back)!;
      log.push(name);
      if ((await run()) === false) {
        log.pop();
        continue;
      }
      log[log.length - 1] = `${name} (${world.selected.join(" ")}${t.field() ? `: ${t.lit()} "${t.text()}"` : ""})`;
      met.steps++;
      look(name);
    }
  }

  test("sixty walks of sixty steps", async () => {
    for (let seed = 1; seed <= 60; seed++) await walk(seed, 60);
    assert.ok(met.steps > 2000 && met.stood > 100 && met.lapsed > 200 && met.refused > 50 && met.sent > 50, JSON.stringify(met));
  });
});
