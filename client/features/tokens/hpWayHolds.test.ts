import { fakeWindow, page, PageElement, PageEvent, PageInput, place, pointer, press, settled, type } from "../../components/testing/dom.ts";
import assert from "node:assert/strict";
import { afterEach, describe, test } from "node:test";
import { createStore } from "zustand/vanilla";
import type { RoomState, Token } from "#shared/model.ts";
import type { ClientOp, HpChange } from "#shared/protocol.ts";
import { P1, P2, actor, entry, room, token } from "#shared/testutil.ts";
import type { WaysForm } from "../../canvas/barButtons.ts";
import type { HpDraft } from "./hpDraft.ts";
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
const { hpDraftKey, hpDraftSlot, useDropHpDraftsOnSelect } = await import("./hpDraft.ts");

Object.defineProperty(globalThis, "ResizeObserver", { value: class { observe() {} unobserve() {} disconnect() {} }, configurable: true });
Object.assign(globalThis, { HTMLInputElement: PageInput, CSS: { escape: (id: string) => id }, matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }), getComputedStyle: () => ({ paddingTop: "0px", scrollPaddingTop: "auto", paddingLeft: "0px", paddingRight: "0px", getPropertyValue: () => "" }) });
Object.assign(PageElement.prototype, { getContext: () => null, getBoundingClientRect: () => ({ left: 0, top: 0, right: 80, bottom: 44, width: 80, height: 44 }) });
Object.assign(fakeWindow, { innerWidth: 1440, innerHeight: 900 });

type Form = WaysForm | "strip";
const FORMS: readonly Form[] = ["frame", "word", "sign", "strip"];
const WAYS: readonly HpMode[] = ["damage", "heal", "temp", "set"];
const labelOf = (mode: HpMode) => HP_WAYS.find((w) => w.mode === mode)!.label;
const ENTRY = "What the number does";

/** Ana and Bo are the player's, Cy and Di are not, and players may deal damage and heal. */
const mine = (id: string, over: Partial<Token> = {}) => token(id, { name: id, ownerIds: [P1.memberId], actor: { inline: actor({ hp: { cur: 9, max: 20, temp: 0 } }) }, ...over });
const theirs = (id: string) => mine(id, { ownerIds: [P2.memberId] });

let leave = async () => {};
afterEach(() => leave());

async function table(start: { ids: string[]; form?: Form; draft?: HpDraft; applies?: boolean }) {
  await leave();
  const base = room({ tokens: { Ana: mine("Ana"), Bo: mine("Bo"), Bea: mine("Bea"), Cy: theirs("Cy"), Di: theirs("Di") } });
  const view: RoomState = { ...base, meta: { ...base.meta, settings: { ...base.meta.settings, playersApplyDamage: start.applies ?? true } } };
  const store = createStore<Record<string, unknown>>(() => ({ view, confirmed: view, you: P1, sceneId: "s1", roomId: "r1", connection: "open", pending: [], local: { selectedIds: start.ids, tool: "select", multi: false, panel: null, panelList: false, sheetHidden: false } }));
  const sent: ClientOp[] = [];
  const actions = { dispatch: (op: ClientOp) => (store.getState().connection === "closed" ? null : sent.push(op)), newId: () => "g" };
  const scope = new RoomScope();
  if (start.draft) scope.get(hpDraftSlot).set(hpDraftKey("bar", start.ids.map((id) => ({ holder: `token:${id}` }))), start.draft);
  let form: Form = start.form ?? "frame";

  /** The bar over the map as it mounts them: one entry for a group, and one of its own for each creature alone. A blackout takes both away, and so do a drag and another tool. */
  function Bar(props: { form: Form }) {
    useDropHpDraftsOnSelect();
    const tokens = useRoomView((s) => s.view?.tokens ?? {});
    const ids = useRoomView((s) => s.local.selectedIds);
    const you = useRoomView((s) => s.you)!;
    const away = useRoomView((s) => s.view?.meta.view.blackout === true || s.local.tool !== "select" || (s as unknown as { dragging?: boolean }).dragging === true);
    const playersApplyDamage = useRoomView((s) => s.view!.meta.settings.playersApplyDamage);
    const picked = ids.flatMap((id) => tokens[id] ?? []);
    const strip = { resting: true, ways: "word", scrolls: false, items: [], shown: null, critInHead: false, critPlace: null, onStatus() {} } satisfies HpRest;
    const ways = props.form === "strip" ? undefined : props.form;
    // In both layouts the bar gives the entry its rest, so a bar that expands keeps its field.
    const rest = { ...strip, resting: props.form === "strip" };
    if (away || picked.length === 0) return null;
    if (picked.length >= 2) return h(GroupHpEntry, { tokens: picked, place: "bar", rest, ways });
    const [target] = hpTargets(picked, { role: you.role, memberId: you.memberId, characters: {}, playersApplyDamage, labels: new Map() });
    return target!.access === "none" ? null : h(HpEntry, { key: picked[0]!.id, targets: [target!], access: target!.access, place: "bar", rest, ways });
  }

  const at = place();
  const root = createRoot(at.root as never);
  const draw = () =>
    root.render(
      h(RoomProvider, {
        store: store as never,
        actions: actions as never,
        ui: { tap() {}, notify() {}, holdReload() {} } as never,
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
    off: () => applyButton().getAttribute("aria-disabled") === "true",
    says: () => words(at.root),
    /** Picks a way as a person does: its radio, or the box and then its line in the list. */
    async pick(mode: HpMode) {
      const radio = radios().find((r) => words(r.parentElement!) === labelOf(mode));
      // A press on the radio that is on already is no change, which the test page would report as one.
      if (radio) return radio.checked ? undefined : pointer(radio);
      await pointer(box()!);
      const line = page.querySelectorAll('[role="menuitemradio"]').find((el) => HP_WAYS.some((w) => w.mode === mode && (w.name ?? w.label) === words(el)));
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
    async select(ids: string[]) {
      store.setState((s) => ({ local: { ...(s.local as object), selectedIds: ids } }));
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
const rolled = (mode: "damage" | "heal"): HpDraft => ({ mode, text: "6", crit: false, chipMode: mode, chip: { amount: 6, lineId: "9:0", lineIds: ["9:0"], text: "Use 6", critical: false, ...(mode === "damage" ? { parts: [{ amount: 6, type: "cold" as const }] } : {}) } });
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
