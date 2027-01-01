import "../../components/testing/register.ts";
import { withoutKept } from "../../components/testing/kept.ts";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { describe, mock, test } from "node:test";
import type { ReactElement } from "react";
import type { RoomState } from "#shared/model.ts";
import { projectState } from "#shared/project.ts";
import { apply, character, DM, P1, room, token } from "#shared/testutil.ts";
import { RoomScope } from "../../state/scope.ts";
import { announcerSlot, TOGETHER_MS } from "../announce/service.ts";
import { joinAwaySlot } from "../encounter/joinAway.ts";
import { dismissStep, nextStepSlot } from "./memory.ts";

/*
 * The notice drawn over a player's own copy: its two forms, all that it
 * gives way to, and what the room's own voice says of it. Server rendering
 * runs no effects, so the notice's are caught as it renders and run here,
 * and so is what a press of Dismiss does. It draws no portal either, so a
 * box bound for a sheet is drawn in place, and its place kept.
 */

const captureKey = Symbol.for("next-step-effect");
type Effect = () => void | (() => void);
let effects: Effect[] = [];
(globalThis as Record<symbol, unknown>)[captureKey] = (run: Effect) => void effects.push(run);
const dismissKey = Symbol.for("next-step-dismiss");
/** The place in a sheet the last box drawn goes to, or null over the map. */
let place: unknown = null;
(globalThis as Record<symbol, unknown>)[Symbol.for("next-step-place")] = (node: unknown, slot: unknown) => ((place = slot), node);
/** What the notice waited for as last drawn, and whether that has stood long enough. */
let waited: { id: unknown; ms: unknown } = { id: null, ms: 0 };
let stood = true;
(globalThis as Record<symbol, unknown>)[Symbol.for("next-step-stood")] = (id: unknown, ms: unknown) => ((waited = { id, ms }), id !== null && stood);
mock.timers.enable({ apis: ["setTimeout", "Date"] });
/** Lets `ms` pass in small steps, since a timer set while a mocked one runs counts from the end of the step. */
const wait = (ms: number) => {
  for (let i = 0; i < ms; i += 5) mock.timers.tick(5);
};
registerHooks({
  load(url, context, next) {
    const result = next(url, context);
    if (!url.endsWith("/nextStep/NextStepNotice.tsx")) return result;
    const source = typeof result.source === "string" ? result.source : new TextDecoder().decode(result.source as Uint8Array);
    const spoken = source.replace(/\buse(Layout)?Effect\(/g, 'globalThis[Symbol.for("next-step-effect")](');
    assert.ok(spoken !== source, `${url}: its speech is an effect to catch`);
    const replaced = spoken.replace("const dismiss = (", 'const dismiss = globalThis[Symbol.for("next-step-dismiss")] = (');
    assert.ok(replaced !== spoken, `${url}: its Dismiss is one function to catch`);
    const drawn = replaced.replace("return inModal(", 'return globalThis[Symbol.for("next-step-place")](');
    assert.ok(drawn !== replaced, `${url}: its place in a sheet is one call to catch`);
    const waited = drawn.replace("useStood(", 'globalThis[Symbol.for("next-step-stood")](');
    assert.ok(waited !== drawn, `${url}: its wait is one call to catch`);
    return { ...result, source: waited };
  },
});

const size = { innerWidth: 1440, innerHeight: 900 };
(globalThis as { window?: unknown }).window = Object.assign(size, { addEventListener() {}, removeEventListener() {}, matchMedia: () => ({ matches: false }) });

const { createElement } = await import("react");
const { renderToStaticMarkup } = await import("react-dom/server");
const { RoomProvider } = await import("../../state/view.ts");
const { RoomScopeProvider } = await import("../../state/scope.ts");
const { PreviewContext } = await import("../dm/previewContext.ts");
const { lastingSlot } = await import("../../pages/lasting.ts");
const { modalSlotsSlot } = await import("../../pages/modalSlot.tsx");
const { NextStepNotice } = await import("./NextStepNotice.tsx");

const LONG = "Thistle of the Very Long and Winding Road";

function table(change: (state: RoomState) => void = () => undefined): RoomState {
  const state = room();
  state.meta.settings.playersCreateCharacters = true;
  change(state);
  return state;
}
const withCharacters = (...names: string[]) =>
  table((s) => {
    for (const name of names) s.characters[name] = character(name, { name, ownerIds: ["p1"] });
  });
const inFight = () => {
  const state = withCharacters("Thistle");
  state.tokens.thi = token("thi", { name: "Thistle", kind: "pc", disposition: "ally", actor: { ref: "Thistle" } });
  state.tokens.gob = token("gob", { x: 9 });
  return apply(apply(state, { t: "encounter.start", entries: [{ id: "e1", tokenId: "gob" }] }, DM), { t: "encounter.next" }, DM);
};
const copy = (state: RoomState) => projectState(state, P1, { sceneId: "s1" });

/** One player's page, whose memory lasts from draw to draw. */
class Seat {
  readonly scope = new RoomScope();
  /** What the room's voice said, message by message. */
  said: string[] = [];
  /** The page's state now, which an update changes before the next draw. */
  now: Record<string, unknown> = {};
  #cleanups: (() => void)[] = [];

  constructor() {
    this.scope.get(announcerSlot).listen("room", ({ text }) => void (text !== "" && this.said.push(text)));
    // A render to markup reads a store's first state, so each hands over its state now.
    for (const store of [this.scope.get(joinAwaySlot), this.scope.get(modalSlotsSlot), this.scope.get(nextStepSlot).store]) store.getInitialState = store.getState as never;
  }

  /** Draws the notice and lets it stand for `forMs`, a second unless given. */
  draw(state: RoomState, over: { view?: RoomState; shows?: string; covered?: boolean; height?: number; you?: typeof P1 | typeof DM; display?: boolean; preview?: boolean; pending?: unknown[]; forMs?: number } = {}): string {
    size.innerHeight = over.height ?? 900;
    this.now = { view: copy(over.view ?? state), confirmed: copy(state), you: over.you ?? P1, roomId: "R1", sceneId: "s1", connection: "open", pending: over.pending ?? [] };
    const store = { getState: () => this.now, getInitialState: () => this.now, subscribe: () => () => {} };
    const notice: ReactElement = createElement(NextStepNotice, { shows: (id: string) => id === over.shows, covered: over.covered === true });
    effects = [];
    const markup = renderToStaticMarkup(
      createElement(RoomScopeProvider, {
        scope: this.scope,
        children: createElement(RoomProvider, {
          store: store as never,
          actions: {} as never,
          ui: {} as never,
          assets: {} as never,
          ...(over.display ? { display: true } : {}),
          children: over.preview ? createElement(PreviewContext.Provider, { value: { kind: "member", memberId: "p1", name: "Pat" } }, notice) : notice,
        }),
      }),
    );
    this.leave();
    for (const run of effects) {
      const cleanup = run();
      if (cleanup) this.#cleanups.push(cleanup);
    }
    wait(over.forMs ?? 1_000);
    return markup;
  }

  /** The page takes the notice down, as a blackout does. */
  leave(): void {
    for (const cleanup of this.#cleanups.splice(0)) cleanup();
  }
}

/** The names of the buttons drawn, as a screen reader hears them. */
const buttons = (markup: string) => [...withoutKept(markup).matchAll(/<button[^>]*>(.*?)<\/button>/g)].map(([tag, inside]) => /^<button[^>]*?aria-label="([^"]*)"/.exec(tag)?.[1] ?? inside!.replace(/<[^>]*>/g, ""));
const text = (markup: string) => markup.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();

describe("the notice's forms", () => {
  test("its words, its buttons and Dismiss, each main button described by the words", () => {
    const markup = new Seat().draw(table());
    assert.equal(text(markup), "You have no character yet. Make one here, or ask the DM to give you one. Dismiss Make your character");
    const id = /<span id="([^"]+)"/.exec(markup)![1]!;
    assert.ok(markup.includes(`aria-describedby="${id}"`));
    assert.doesNotMatch(markup, /role="status"|aria-live/, "the Announcer speaks for it");
  });

  test("three Place buttons, and one on a short screen", () => {
    const state = withCharacters("Ash", "Bree", "Thistle", "Wren");
    assert.deepEqual(buttons(new Seat().draw(state)), ["Place Ash", "Place Bree", "Place Thistle", "Dismiss"]);
    assert.deepEqual(buttons(new Seat().draw(state, { height: 499 })), ["Dismiss", "Place Ash"]);
  });

  test("the one thing to do is filled, and of several equal ones none is", () => {
    const kinds = (markup: string) => [...markup.matchAll(/<button[^>]*data-kind="([^"]*)"/g)].map(([, kind]) => kind);
    assert.deepEqual(kinds(new Seat().draw(withCharacters("Ash"))), ["leave", "main"]);
    assert.deepEqual(kinds(new Seat().draw(withCharacters("Ash", "Bree"))), ["act", "act", "leave"]);
  });

  test("one row under 360: the button says the step, its words are heard, and Dismiss is an X", () => {
    const fighting = new Seat().draw(inFight(), { height: 359 });
    assert.deepEqual(buttons(fighting), ["Join with Thistle", "Dismiss"]);
    assert.match(fighting, /clip:rect[^>]*>A fight is on, and Thistle is not in it yet\.</);
    assert.doesNotMatch(fighting, /More/);
    assert.deepEqual(buttons(new Seat().draw(inFight(), { height: 360 })), ["Dismiss", "Join the fight"]);
    const asks = new Seat().draw(table((s) => (s.meta.settings.playersCreateCharacters = false)), { height: 359 });
    assert.match(text(asks), /^You have no character yet\. Ask the DM to give you one\./, "with no button, the words are drawn");
    assert.doesNotMatch(asks, /clip:rect/);
  });

  test("one row in a phone's sheet at any height, in its place there, with one Place button", () => {
    const seat = new Seat();
    const quiet = { place: "quiet" };
    seat.scope.get(modalSlotsSlot).setState({ slots: { quiet } as never });
    const inSheet = seat.draw(withCharacters("Ash", "Bree", "Thistle"));
    assert.equal(place, quiet);
    assert.deepEqual(buttons(inSheet), ["Place Ash", "Dismiss"]);
    assert.match(inSheet, /clip:rect[^>]*>Your characters are not on the map yet\.</);
    seat.scope.get(modalSlotsSlot).setState({ slots: {} });
    assert.equal(buttons(seat.draw(withCharacters("Ash", "Bree", "Thistle"))).length, 4);
    assert.equal(place, null);
  });

  test("a long name is drawn cut, and whole in the button's name, its tooltip and the words heard", () => {
    const markup = new Seat().draw(withCharacters(LONG));
    assert.match(markup, new RegExp(`aria-label="Place ${LONG}"`));
    assert.match(markup, new RegExp(`title="Place ${LONG}"`));
    assert.match(markup, />Place Thistle of the Very Lon…</);
    assert.match(markup, /<span aria-hidden="true"[^>]*>Thistle of the Very Lon… is not on the map yet\./);
    assert.match(markup, new RegExp(`clip:rect[^>]*>${LONG} is not on the map yet\\.`));
  });

  test("Join is busy while an add of the creature is on its way", () => {
    const pending = [{ op: { t: "encounter.add", entries: [{ id: "e2", tokenId: "thi" }] } }];
    assert.match(new Seat().draw(inFight(), { pending }), /aria-busy="true"/);
    assert.doesNotMatch(new Seat().draw(inFight()), /aria-busy/);
  });
});

describe("what the notice gives way to", () => {
  test("nobody but a player has one", () => {
    const seat = new Seat();
    assert.notEqual(seat.draw(table()), "");
    assert.equal(seat.draw(table(), { you: DM }), "");
    assert.equal(seat.draw(table(), { preview: true }), "");
    assert.equal(seat.draw(table(), { display: true }), "");
  });

  test("the panel that holds the same action, and no other", () => {
    const seat = new Seat();
    assert.equal(seat.draw(table(), { shows: "characters" }), "");
    assert.notEqual(seat.draw(table(), { shows: "tracker" }), "");
    assert.equal(seat.draw(inFight(), { shows: "tracker" }), "");
    assert.notEqual(seat.draw(inFight(), { shows: "characters" }), "");
  });

  test("a black map that has not lasted three seconds, which no panel hides, and every other kind stands at once", () => {
    const black = withCharacters("Thistle");
    black.tokens.thi = token("thi", { name: "Thistle", kind: "pc", disposition: "ally", actor: { ref: "Thistle" } });
    black.scenes.s1!.fogEnabled = true;
    const seat = new Seat();
    stood = false;
    try {
      assert.equal(seat.draw(black), "");
      assert.deepEqual(waited, { id: "s1", ms: 3_000 });
      assert.deepEqual(seat.said, [], "nor is it said");
      assert.notEqual(new Seat().draw(table()), "");
      assert.equal(waited.id, null);
    } finally {
      stood = true;
    }
    const markup = seat.draw(black, { shows: "characters" });
    assert.equal(text(markup), "You can&#x27;t see any of this map yet. The DM shows it as you go. Dismiss");
    assert.deepEqual(seat.said, ["You can't see any of this map yet. The DM shows it as you go."]);
    assert.notEqual(seat.draw(black, { shows: "tracker" }), "");
  });

  test("any other lasting notice, and a sheet over the whole screen", () => {
    const seat = new Seat();
    seat.scope.get(lastingSlot).setState({ count: 1 });
    assert.equal(seat.draw(table()), "");
    seat.scope.get(lastingSlot).setState({ count: 0 });
    assert.equal(seat.draw(table(), { covered: true }), "");
    assert.deepEqual(seat.said, [], "hidden, it says nothing");
    assert.notEqual(seat.draw(table()), "");
    assert.equal(seat.said.length, 1, "and speaks as it first shows");
  });

  test("a Dismiss, of each kind, which stands however many more are dismissed", () => {
    const seat = new Seat();
    const states = [table(), withCharacters("Thistle"), inFight()];
    const document = globalThis.document;
    Object.assign(globalThis, { document: { activeElement: null, querySelectorAll: () => [] } });
    try {
      for (const state of states) {
        assert.notEqual(seat.draw(state), "");
        (globalThis as unknown as Record<symbol, (button: unknown) => void>)[dismissKey]!({ closest: () => null });
      }
    } finally {
      Object.assign(globalThis, { document });
    }
    assert.deepEqual(states.map((state) => seat.draw(state)), ["", "", ""]);
  });
});

test("the room hands it its own test of what is on screen, and follows the joins above the screens that take the notice down", () => {
  const source = readFileSync(new URL("../../pages/Room.tsx", import.meta.url), "utf8");
  assert.match(source, /const onScreen = wide \? sideShows : \(id: string\) => sheet\?\.id === id;/);
  assert.match(source, /<NextStepNotice shows=\{onScreen\} covered=\{full\} \/>/);
  assert.match(source, /\n {2}useFollowJoins\(\);\n\n {2}if \(ended\) \{/);
});

/** Long enough for the notice to be handed to the room's voice, and too short for the voice to say it. */
const HANDED_MS = 120;

test("Find my token's message goes as the notice that says the same shows, and stays beside one that says something else", () => {
  const seat = new Seat();
  const memory = seat.scope.get(nextStepSlot);
  let ended = 0;
  memory.endToast = () => void ended++;
  seat.draw(inFight());
  assert.deepEqual([memory.drawn?.kind, ended], ["join", 0]);
  seat.draw(withCharacters("Thistle"), { shows: "characters" });
  assert.deepEqual([memory.drawn, ended], [null, 0], "hidden by the panel that holds its button");
  seat.draw(withCharacters("Thistle"));
  assert.deepEqual([memory.drawn?.kind, ended, typeof memory.point], ["place", 1, "function"]);
  seat.leave();
  assert.deepEqual([memory.drawn, memory.point], [null, null]);
});

describe("what the notice says aloud", () => {
  const MAKE = "You have no character yet. Make one here, or ask the DM to give you one.";

  test("once, in the room's own voice, and not again as a panel or the room's edits come and go", () => {
    const seat = new Seat();
    seat.draw(table());
    seat.draw(table());
    seat.draw(table(), { shows: "characters" });
    seat.draw(table());
    assert.deepEqual(seat.said, [MAKE]);
  });

  test("nothing of one that gives way in the moment it came, as to Sound's ask while the room opens, and it speaks once it stands", () => {
    const seat = new Seat();
    seat.draw(table(), { forMs: 50 });
    seat.scope.get(lastingSlot).setState({ count: 1 });
    seat.draw(table());
    assert.deepEqual(seat.said, []);
    seat.scope.get(lastingSlot).setState({ count: 0 });
    seat.draw(table());
    assert.deepEqual(seat.said, [MAKE]);
  });

  describe("nothing of one hidden while the voice waits to say it, which is said as it next shows", () => {
    const hides: Record<string, (seat: Seat) => () => void> = {
      "by the panel with the same action": (seat) => (seat.draw(table(), { shows: "characters" }), () => undefined),
      "by another lasting notice": (seat) => {
        seat.scope.get(lastingSlot).setState({ count: 1 });
        seat.draw(table());
        return () => seat.scope.get(lastingSlot).setState({ count: 0 });
      },
      "by a sheet over the whole screen": (seat) => (seat.draw(table(), { covered: true }), () => undefined),
      "by a blackout": (seat) => {
        seat.leave();
        wait(1_000);
        return () => undefined;
      },
    };
    for (const [how, hide] of Object.entries(hides))
      test(how, () => {
        const seat = new Seat();
        seat.draw(table(), { forMs: HANDED_MS });
        const show = hide(seat);
        assert.deepEqual(seat.said, []);
        show();
        seat.draw(table());
        seat.draw(table());
        assert.deepEqual(seat.said, [MAKE]);
      });

    test("and a Dismiss, which nothing brings back", () => {
      const seat = new Seat();
      seat.draw(table(), { forMs: HANDED_MS });
      dismissStep(seat.scope.get(nextStepSlot).store, "char");
      seat.draw(table());
      seat.draw(table());
      assert.deepEqual(seat.said, []);
    });

    test("nor does the wait's own look at what it holds count as saying it", () => {
      const seat = new Seat();
      seat.draw(table(), { forMs: HANDED_MS });
      seat.scope.get(announcerSlot).recheck();
      seat.draw(table(), { shows: "characters" });
      assert.deepEqual(seat.said, []);
      seat.draw(table());
      assert.deepEqual(seat.said, [MAKE]);
    });
  });

  test("once, for one that hid and stood again before the voice said it", () => {
    const seat = new Seat();
    seat.draw(table(), { forMs: HANDED_MS });
    seat.draw(table(), { shows: "characters", forMs: 5 });
    seat.draw(table());
    assert.deepEqual(seat.said, [MAKE]);
  });

  test("only after it stood without a break, though it stood long enough in two parts", () => {
    const seat = new Seat();
    seat.draw(table(), { forMs: 90 });
    seat.draw(table(), { shows: "characters", forMs: 5 });
    seat.draw(table(), { forMs: 90 });
    assert.deepEqual(seat.said, []);
    seat.draw(table());
    assert.deepEqual(seat.said, [MAKE]);
  });

  test("another message of the same moment does not count as saying one that hid", () => {
    const seat = new Seat();
    seat.draw(table(), { forMs: HANDED_MS });
    seat.scope.get(announcerSlot).say([{ key: "toast:1", text: "Pat joined.", channel: "room", kind: "toast" }]);
    seat.draw(table(), { shows: "characters" });
    seat.draw(table());
    assert.deepEqual(seat.said, ["Pat joined.", MAKE]);
  });

  test("nothing listens to the room's voice once it was said, and one offer at most before", () => {
    const seat = new Seat();
    const announcer = seat.scope.get(announcerSlot);
    const listen = announcer.listen.bind(announcer);
    const on = new Set<object>();
    announcer.listen = (channel, fn) => {
      const one = {};
      const stop = listen(channel, fn);
      on.add(one);
      return () => {
        on.delete(one);
        stop();
      };
    };
    for (let i = 0; i < 3; i++) {
      seat.draw(table(), { forMs: HANDED_MS });
      seat.draw(table(), { shows: "characters" });
    }
    assert.equal(on.size, 1);
    seat.draw(table());
    assert.deepEqual([seat.said, on.size], [[MAKE], 0]);
  });

  test("with the rest of its moment, as one message", () => {
    const seat = new Seat();
    seat.draw(table(), { forMs: HANDED_MS });
    seat.scope.get(announcerSlot).say([{ key: "toast:1", text: "Pat joined.", channel: "room", kind: "toast" }]);
    seat.draw(table());
    assert.deepEqual(seat.said, [`${MAKE} Pat joined.`]);
  });

  test("nothing of a character the server has not taken, then the step it confirms", () => {
    const seat = new Seat();
    seat.draw(table());
    const box = seat.draw(table(), { view: withCharacters("Thistle") });
    assert.match(box, /Thistle is not on the map yet/, "the box shows this device's own edit at once");
    assert.equal(seat.said.length, 1);
    seat.draw(withCharacters("Thistle"));
    assert.deepEqual(seat.said.slice(1), ["Thistle is not on the map yet."]);
  });

  test("not again after a change the server refused", () => {
    const seat = new Seat();
    seat.draw(table());
    seat.draw(table(), { view: withCharacters("Thistle") });
    seat.draw(table());
    assert.deepEqual(seat.said, [MAKE]);
  });

  test("a rename on its way is drawn and not said", () => {
    const seat = new Seat();
    const renamed = withCharacters("Thistle");
    renamed.characters.Thistle!.name = "Bramble";
    assert.match(seat.draw(withCharacters("Thistle"), { view: renamed }), /Bramble is not on the map yet/);
    assert.deepEqual(seat.said, ["Thistle is not on the map yet."]);
  });

  const JOIN = "A fight is on, and Thistle is not in it yet.";
  const over = () => {
    const done = inFight();
    done.encounter = null;
    return done;
  };

  test("again once it came back", () => {
    const seat = new Seat();
    seat.draw(inFight());
    seat.draw(over());
    seat.draw(inFight());
    assert.deepEqual(seat.said, [JOIN, JOIN]);
  });

  test("in the words the server holds as the voice says them, and nothing of a fight that ended in the moment between", () => {
    const seat = new Seat();
    seat.draw(inFight(), { forMs: HANDED_MS });
    const renamed = inFight();
    renamed.characters.Thistle!.name = "Bramble";
    renamed.tokens.thi!.name = "Bramble";
    seat.now = { ...seat.now, confirmed: copy(renamed) };
    wait(TOGETHER_MS);
    assert.deepEqual(seat.said, ["A fight is on, and Bramble is not in it yet."]);

    const late = new Seat();
    late.draw(inFight(), { forMs: HANDED_MS });
    late.now = { ...late.now, confirmed: copy(over()) };
    wait(TOGETHER_MS);
    late.draw(over());
    assert.deepEqual(late.said, []);
  });
});
