import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { JournalAccess, Pin, RoomState } from "#shared/model.ts";
import { canApply, type PermissionDeps } from "#shared/permissions.ts";
import { PIN_CHANGED, pinDone } from "#shared/pinReaders.ts";
import { pinReaders } from "#shared/project.ts";
import type { Op, OpOf } from "#shared/protocol.ts";
import { applyOp } from "#shared/reducer.ts";
import { chance, DM, env, pick, rng, room, scene } from "#shared/testutil.ts";
import { pointerWords } from "../../lib/pointerWords.ts";
import { askPin, changePin, crossedPin, followPin, pinAsked, pinCommit, pinEditOf, pinQuestion, withDmOnly, withPage, type PinEdit } from "./rules.ts";

/*
 * Two DMs' open panes on one pin and the room between them, whose saves
 * cross on the way (docs/design/design-v1-two-at-once.md 6.1). A page with no
 * connection is one whose Done arrives late and that has heard of nothing
 * since.
 */

const deps = { canUseAsset: () => true } as unknown as PermissionDeps;
const PAGES: Record<string, JournalAccess> = { secret: "dm", open: "all", hers: { member: "p1" } };

function table(pin: Partial<Pin> = {}): RoomState {
  const state = room({ scenes: { s1: scene("s1") } });
  state.journal = Object.fromEntries(Object.entries(PAGES).map(([id, access]) => [id, { id, rev: 0, title: id, access, blocks: [] }]));
  state.pins = { p1: { id: "p1", rev: 0, sceneId: "s1", x: 2, y: 2, label: "Door", color: "#f7df00", visibility: "all", ...pin } };
  return state;
}

/** The room takes an op as it arrives, or says why not. */
class Table {
  state: RoomState;
  constructor(pin: Partial<Pin> = {}) {
    this.state = table(pin);
  }
  get pin(): Pin {
    return this.state.pins.p1!;
  }
  take(op: Op): string | null {
    const allowed = canApply(op, DM, this.state, deps);
    if (!allowed.ok) return allowed.message;
    const r = applyOp(this.state, op, DM, env(1));
    if (!r.ok) return r.message;
    this.state = r.state;
    return null;
  }
  opens(pageId: string, access: JournalAccess): this {
    assert.equal(this.take({ t: "journal.update", pageId, patch: { access } } as Op), null);
    return this;
  }
}

/** One DM's open pane, as PinPane.tsx drives it. */
class Pane {
  readonly table: Table;
  shown: RoomState;
  edit: PinEdit;
  sent: OpOf<"pin.put"> | null = null;
  constructor(table: Table) {
    this.table = table;
    this.shown = table.state;
    this.edit = pinEditOf(table.pin, table.state.journal);
  }
  get pin(): Pin {
    return this.shown.pins.p1!;
  }
  get says(): string | null {
    const asked = pinAsked(this.edit, this.shown.journal, { p1: { name: "Mira" } });
    return asked && asked.before + asked.label + asked.after;
  }
  /** The page hears of the room as it is now. The draft waits while a Done is on its way. */
  hears(): this {
    this.shown = this.table.state;
    if (!this.sent) this.edit = followPin(this.edit, this.pin, this.shown.journal);
    return this;
  }
  types(label: string): this {
    return this.#change((d) => ({ ...d, label }));
  }
  paints(color: string): this {
    return this.#change((d) => ({ ...d, color }));
  }
  dmOnly(on: boolean): this {
    return this.#change((d) => withDmOnly(d, on));
  }
  links(pageId: string | null): this {
    return this.#change((d) => (d.pageId === pageId ? d : withPage(this.pin, d, pageId, this.shown.journal)));
  }
  #change(change: Parameters<typeof changePin>[3]): this {
    this.edit = changePin(this.edit, this.pin, this.shown.journal, change);
    return this;
  }
  done(): "closes" | "asks" | "sent" {
    const commit = pinCommit(this.pin, this.edit.draft);
    if (commit.kind !== "put") return "closes";
    const question = pinQuestion(this.edit, this.pin, this.shown.journal);
    if (question !== null) {
      this.edit = askPin(this.edit, this.shown.journal, question);
      return "asks";
    }
    this.sent = pinDone(this.shown, commit.pin, commit.only);
    return "sent";
  }
  /** Done reaches the room, whose answer carries all that came before it. */
  arrives(): string | null {
    const refused = this.table.take(this.sent!);
    this.sent = null;
    this.shown = this.table.state;
    if (refused === PIN_CHANGED) this.edit = crossedPin(this.edit, this.pin, this.shown.journal);
    return refused;
  }
  saves(): this {
    assert.equal(this.done(), "sent");
    assert.equal(this.arrives(), null);
    return this;
  }
}

const held = ({ pin }: Table) => [pin.label, pin.visibility];
const save = (what: string, who = "Every player") => pointerWords(`${who} will see ${what}. Tap Done again to save it.`);

describe("two saves of one pin that cross on the way", () => {
  test("a new name where another DM hid the pin first lands on the hidden pin, also pressed without a connection", () => {
    const room = new Table();
    const [a, b] = [new Pane(room).types("The baron's vault"), new Pane(room)];
    assert.equal(a.done(), "sent");
    b.dmOnly(true).saves();
    assert.equal(a.arrives(), null);
    assert.deepEqual(held(room), ["The baron's vault", "dm"]);
  });

  test("the other way round both are in too, and the hiding lands though the name came first", () => {
    const room = new Table();
    const [a, b] = [new Pane(room).types("The baron's vault"), new Pane(room).dmOnly(true)];
    assert.equal(b.done(), "sent");
    a.saves();
    assert.equal(b.arrives(), null);
    assert.deepEqual(held(room), ["The baron's vault", "dm"]);
  });

  test("a name for DMs' eyes where another DM showed the pin first is refused once, and the next Done saves it", () => {
    const room = new Table({ visibility: "dm" });
    const [a, b] = [new Pane(room).types("The baron's vault"), new Pane(room)];
    assert.equal(a.done(), "sent");
    b.dmOnly(false).saves();
    assert.equal(a.arrives(), PIN_CHANGED);
    assert.deepEqual(held(room), ["Door", "all"]);
    assert.equal(a.edit.draft.label, "The baron's vault", "what was typed stays");
    assert.equal(a.edit.draft.dmOnly, false, "and the pane shows the pin as it is now");
    assert.equal(a.says, save("“The baron's vault”"));
    assert.equal(a.done(), "sent", "one crossing asks once");
    assert.equal(a.arrives(), null);
    assert.deepEqual(held(room), ["The baron's vault", "all"]);
  });

  test("showing a pin that another DM has renamed first is refused, with the new name in the words", () => {
    const room = new Table({ visibility: "dm" });
    const [a, b] = [new Pane(room).types("The baron's vault"), new Pane(room).dmOnly(false)];
    assert.equal(b.done(), "sent");
    a.saves();
    assert.equal(b.arrives(), PIN_CHANGED);
    assert.equal(b.says, save("“The baron's vault”"));
    b.saves();
    assert.deepEqual(held(room), ["The baron's vault", "all"]);
  });

  test("a page opened to players, or another one linked, before the name lands is a change of the pin, and the words name the page", () => {
    for (const before of [(room: Table) => void room.opens("secret", "all"), (room: Table) => void new Pane(room).links("hers").dmOnly(false).saves()]) {
      const room = new Table({ pageId: "secret" });
      const a = new Pane(room).types("The baron's vault");
      assert.equal(a.done(), "sent");
      before(room);
      assert.equal(a.arrives(), PIN_CHANGED);
      assert.equal(a.says, room.pin.pageId === "hers" ? save("“The baron's vault” and its page hers", "Mira") : save("“The baron's vault” and its page secret"));
      a.saves();
      assert.equal(room.pin.label, "The baron's vault");
    }
  });

  test("a color goes through whatever came first, and so does a save whose pin was only moved or colored", () => {
    const room = new Table({ visibility: "dm" });
    const [a, b] = [new Pane(room).paints("#ef4444"), new Pane(room)];
    assert.equal(a.done(), "sent");
    b.types("Vault").dmOnly(false).saves();
    assert.equal(a.arrives(), null);
    const c = new Pane(room).types("Crypt");
    assert.equal(c.done(), "sent");
    new Pane(room).paints("#3b82f6").saves();
    assert.equal(c.arrives(), null);
    assert.deepEqual([...held(room), room.pin.color], ["Crypt", "all", "#3b82f6"]);
  });

  test("a pin that another DM deleted stays deleted when a Done pressed before arrives, and its words say so", () => {
    const room = new Table();
    const a = new Pane(room).types("Gate");
    assert.equal(a.done(), "sent");
    assert.equal(room.take({ t: "pin.remove", pinId: "p1" }), null);
    assert.equal(room.take(a.sent!), "That pin was deleted.");
    assert.deepEqual(room.state.pins, {});
  });

  test("a change after the refusal asks anew, and one that leaves the pin to DMs asks nothing and says nothing of players", () => {
    const crossed = () => {
      const room = new Table({ visibility: "dm" });
      const a = new Pane(room).types("The baron's vault");
      a.done();
      new Pane(room).dmOnly(false).saves();
      a.arrives();
      return { room, a };
    };
    const linked = crossed();
    new Pane(linked.room).links("hers").saves();
    assert.equal(linked.a.hears().says, null);
    assert.equal(linked.a.done(), "asks");
    const hidden = crossed();
    new Pane(hidden.room).dmOnly(true).saves();
    assert.equal(hidden.a.hears().says, null);
    hidden.a.saves();
    assert.deepEqual(held(hidden.room), ["The baron's vault", "dm"]);
  });

  test("a pin another DM hid again by the time the answer is read says nothing of players", () => {
    const room = new Table({ visibility: "dm" });
    const a = new Pane(room).types("The baron's vault");
    assert.equal(crossedPin(a.edit, room.pin, room.state.journal).draft.dmOnly, true);
    assert.equal(pinAsked(crossedPin(a.edit, room.pin, room.state.journal), room.state.journal, {}), null);
  });
});

test("however two panes' saves cross, players read only what the DM who saved it was shown, and one refusal takes one more Done", () => {
  let crossings = 0;
  for (let seed = 1; seed <= 15000; seed++) {
    const r = rng(seed);
    const room = new Table({ visibility: pick(r, ["dm", "all"]), ...(chance(r, 0.5) ? { pageId: pick(r, Object.keys(PAGES)) } : {}) });
    const panes = [new Pane(room), new Pane(room)];
    const land = (i: number) => {
      const pane = panes[i]!;
      const { edit, sent, shown } = pane;
      const before = room.pin;
      const words = (pin: Pin, journal: RoomState["journal"]) => [pin.label ?? "", pin.pageId ?? null, pinReaders(pin, journal)];
      const refused = pane.arrives();
      if (refused === null) {
        for (const field of sent!.only!) assert.deepEqual(room.pin[field], sent!.pin[field], `seed ${seed}: ${field} is in`);
        if (sent!.only!.join() === "color") assert.deepEqual(words(room.pin, room.state.journal), words(before, room.state.journal));
        else if (pinReaders(room.pin, room.state.journal) !== "dm") {
          const { label, pageId, dmOnly } = edit.draft;
          assert.deepEqual(words(room.pin, room.state.journal), [label, pageId, pinReaders({ visibility: dmOnly ? "dm" : "all", pageId: pageId ?? undefined }, shown.journal)], `seed ${seed}: players read what the pane did not show`);
        }
        panes[i] = new Pane(room);
        return;
      }
      assert.equal(refused, PIN_CHANGED, `seed ${seed}`);
      assert.deepEqual(room.pin, before);
      crossings++;
      const next = pane.done();
      assert.ok(next === "sent" || (next === "closes" && pinCommit(pane.pin, pane.edit.draft).kind === "unchanged"), `seed ${seed}: asked again after one crossing`);
      if (next === "sent" && chance(r, 0.5)) land(i);
    };
    for (let step = 0; step < 14; step++) {
      const i = chance(r, 0.5) ? 0 : 1;
      const pane = panes[i]!;
      if (pane.sent) {
        if (chance(r, 0.4)) land(i);
        continue;
      }
      switch (pick(r, ["types", "dmOnly", "dmOnly", "links", "paints", "access", "hears", "hears", "done", "done"])) {
        case "types":
          pane.types(`n${seed}-${step}`);
          break;
        case "dmOnly":
          pane.dmOnly(chance(r, 0.5));
          break;
        case "links":
          pane.links(pick(r, [null, ...Object.keys(PAGES)]));
          break;
        case "paints":
          pane.paints(pick(r, ["#ef4444", "#3b82f6"]));
          break;
        case "access":
          room.opens(pick(r, Object.keys(PAGES)), pick(r, ["dm", "all", { member: "p1" }, { member: "p2" }] as JournalAccess[]));
          break;
        case "hears":
          pane.hears();
          break;
        default:
          if (pane.done() === "asks") assert.equal(pane.done(), "sent", `seed ${seed}: one question, then the save`);
      }
    }
  }
  assert.ok(crossings > 400, `${crossings} crossings`);
});
