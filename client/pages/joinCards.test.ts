import "../components/testing/register.ts";
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { TICKET_TTL_MS } from "#server/auth/tickets.ts";
import { memberRow } from "../panels/memberRow.ts";
import { askView, CLOSED_POLL_MS, joinCards, presenceTag, startClosedPoll, TAGS_READ_MS, TAGS_STAND_MS, tagsStand, watchTags, type ClosedPollEnv, type TagsEnv } from "./joinCards.ts";
import { LETTING_IN, waitingLine } from "./askToJoin.ts";

const { createElement } = await import("react");
const { renderToStaticMarkup } = await import("react-dom/server");
const { ContinueAs } = await import("./Join.tsx");

const cards = (over: Partial<Parameters<typeof joinCards>[0]>) => joinCards({ mode: "ask", picking: false, view: "password", looked: true, linked: false, ...over });

describe("the join page's cards", () => {
  test("a switch to Only by asking while Who are you? is open shows the ask card (JB-ASTRA-02)", () => {
    assert.equal(cards({ picking: true }), "pick");
    assert.equal(cards({ mode: "password", picking: true, looked: false }), "pick");
    assert.equal(cards({ mode: "ask_only", picking: true }), "ask_only");
  });

  test("in both asking modes nothing but Loading shows until the device's own request is looked up (JBO1-09)", () => {
    assert.equal(cards({ looked: false }), "loading");
    assert.equal(cards({ mode: "ask_only", looked: false }), "loading");
    assert.equal(cards({ mode: "ask_only", looked: false, linked: true }), "loading", "a link sends nothing in Only by asking");
    assert.equal(cards({ mode: "password", looked: false }), "password", "With the password looks nothing up");
    assert.equal(cards({ looked: false, linked: true }), "password", "a player link joins at once in With the password, or by asking");
  });

  test("once looked up, each mode shows its cards", () => {
    assert.equal(cards({}), "password");
    assert.equal(cards({ view: "ask" }), "ask");
    assert.equal(cards({ mode: "ask_only" }), "ask_only");
    assert.equal(cards({ mode: "password", view: "ask" }), "password");
  });

  test("a request found on load shows its card in the same render, until Back leaves it", () => {
    assert.equal(askView({ tapped: false, found: true, spent: false, linked: false }), "ask");
    assert.equal(askView({ tapped: false, found: true, spent: true, linked: false }), "password", "Back spends it");
    assert.equal(askView({ tapped: true, found: true, spent: true, linked: false }), "ask", "Ask to join after Back");
    assert.equal(askView({ tapped: false, found: true, spent: false, linked: true }), "password", "a player link joins instead");
    assert.equal(askView({ tapped: false, found: false, spent: false, linked: false }), "password");
  });
});

describe("the waiting card's status line", () => {
  test("the spinner says the sentence, or the let-in line while the DM decides", () => {
    assert.equal(waitingLine("Rowan"), "You asked to join as Rowan.");
    assert.equal(LETTING_IN, "The DM is letting you in…");
  });
});

describe("the closed card's poll (LP30FIX-S-4)", () => {
  function fake(visibility: string) {
    const listeners = new Map<string, Set<() => void>>();
    const target = (prefix: string) => ({
      addEventListener: (type: string, fn: () => void) => void (listeners.get(prefix + type) ?? listeners.set(prefix + type, new Set()).get(prefix + type)!).add(fn),
      removeEventListener: (type: string, fn: () => void) => void listeners.get(prefix + type)?.delete(fn),
    });
    const page = { visibilityState: visibility, ...target("page:") };
    const env: ClosedPollEnv = { page, win: target("win:") };
    const fire = (key: string) => listeners.get(key)?.forEach((fn) => fn());
    const count = () => [...listeners.values()].reduce((n, set) => n + set.size, 0);
    return { env, page, fire, count };
  }

  test("a hidden page reads nothing, a visible one reads on the timer, focus and coming back", (t) => {
    t.mock.timers.enable({ apis: ["setInterval"] });
    const f = fake("hidden");
    let reads = 0;
    const stop = startClosedPoll(() => reads++, f.env);
    t.mock.timers.tick(CLOSED_POLL_MS * 2);
    f.fire("win:focus");
    f.fire("page:visibilitychange");
    assert.equal(reads, 0);
    f.page.visibilityState = "visible";
    t.mock.timers.tick(CLOSED_POLL_MS);
    f.fire("win:focus");
    f.fire("page:visibilitychange");
    assert.equal(reads, 3);
    stop();
  });

  test("once the card is gone no listener or timer is left", (t) => {
    t.mock.timers.enable({ apis: ["setInterval"] });
    const f = fake("visible");
    let reads = 0;
    const stop = startClosedPoll(() => reads++, f.env);
    assert.equal(f.count(), 2);
    stop();
    assert.equal(f.count(), 0);
    t.mock.timers.tick(CLOSED_POLL_MS * 3);
    assert.equal(reads, 0);
  });
});

describe("the Online and Offline tags of the players to continue as (docs/design/design-v1-join-requests.md 2.2)", () => {
  /** The listeners of a page and its window, so a test can fire them and count what is left. */
  function fake() {
    const listeners = new Map<string, Set<() => void>>();
    const target = (prefix: string) => ({
      addEventListener: (type: string, fn: () => void) => void (listeners.get(prefix + type) ?? listeners.set(prefix + type, new Set()).get(prefix + type)!).add(fn),
      removeEventListener: (type: string, fn: () => void) => void listeners.get(prefix + type)?.delete(fn),
    });
    const env: TagsEnv = { page: target("page:"), win: target("win:") };
    return { env, fire: (key: string) => listeners.get(key)?.forEach((fn) => fn()), count: () => [...listeners.values()].reduce((n, set) => n + set.size, 0) };
  }

  test("the words and tones are the Members panel's, and a server that does not say gets no tag", () => {
    assert.deepEqual(presenceTag(true), { word: "Online", tone: "success" });
    assert.deepEqual(presenceTag(false), { word: "Offline", tone: "muted" });
    assert.equal(presenceTag(undefined), null);
    for (const online of [true, false]) assert.equal(presenceTag(online)?.word, memberRow({ kind: "player", own: false, online }).tag);
  });

  test("they stand as long as the ticket they came with acts, and not once the clock was set back", () => {
    assert.equal(TAGS_STAND_MS, TICKET_TTL_MS);
    assert.equal(tagsStand(1000, 1000), true);
    assert.equal(tagsStand(1000, 1000 + TAGS_STAND_MS - 1), true);
    assert.equal(tagsStand(1000, 1000 + TAGS_STAND_MS), false);
    assert.equal(tagsStand(1000, 999), false);
  });

  test("a page left open loses them after five minutes, once, and leaves nothing behind", (t) => {
    t.mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"], now: 50_000 });
    const f = fake();
    let ended = 0;
    // Built a second after the answer: the five minutes count from the answer.
    const stop = watchTags(49_000, () => ended++, f.env);
    t.mock.timers.tick(TAGS_STAND_MS - 1001);
    f.fire("page:visibilitychange");
    f.fire("win:pageshow");
    assert.equal(ended, 0, "a look back within the time ends nothing");
    t.mock.timers.tick(1);
    assert.equal(ended, 1);
    assert.equal(f.count(), 0, "nothing listens for tags that are gone");
    t.mock.timers.tick(TAGS_STAND_MS);
    assert.equal(ended, 1);
    stop();
  });

  test("a page that slept past the time loses them as it comes back, though its timer waited", (t) => {
    for (const woken of ["page:visibilitychange", "win:pageshow"]) {
      // The clock alone moves on, as it does while a page's timers sleep.
      let now = 50_000;
      const clock = t.mock.method(Date, "now", () => now);
      const f = fake();
      let ended = 0;
      const stop = watchTags(50_000, () => ended++, f.env);
      now += 60 * 60_000;
      f.fire(woken);
      stop();
      clock.mock.restore();
      assert.equal(ended, 1, woken);
    }
  });

  test("a laptop that slept with the page in view loses them soon after it wakes, with no event to say so", (t) => {
    t.mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
    let now = 50_000;
    t.mock.method(Date, "now", () => now);
    const f = fake();
    let ended = 0;
    watchTags(50_000, () => ended++, f.env);
    const awake = (ms: number) => {
      now += ms;
      t.mock.timers.tick(ms);
    };
    awake(60_000);
    assert.equal(ended, 0, "a minute on they stand");
    // Asleep for an hour: the time of day moves on and the timers' clock does not.
    now += 60 * 60_000;
    awake(TAGS_READ_MS);
    assert.equal(ended, 1);
    assert.equal(f.count(), 0);
    awake(TAGS_STAND_MS);
    assert.equal(ended, 1);
  });

  test("leaving the step first ends them with nothing left to fire", (t) => {
    t.mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"], now: 50_000 });
    const f = fake();
    let ended = 0;
    watchTags(50_000, () => ended++, f.env)();
    t.mock.timers.tick(TAGS_STAND_MS * 2);
    assert.equal(ended, 0);
    assert.equal(f.count(), 0);
  });

  test("a row shows the name alone and says what it does, then the tag, and one past its time keeps its room and gives up its words", () => {
    const button = (online: boolean | undefined, tagStands: boolean) =>
      renderToStaticMarkup(createElement(ContinueAs, { player: { id: "k", name: "Kim", color: "#30a46c", ...(online === undefined ? {} : { online }) }, tagStands, busy: false, onPick: () => undefined }));
    assert.match(button(true, true), /aria-label="Continue as Kim, Online"/);
    assert.match(button(false, true), /aria-label="Continue as Kim, Offline"/);
    assert.doesNotMatch(button(true, true), /visibility/);
    const old = button(true, false);
    assert.match(old, /aria-label="Continue as Kim"/, "it no longer says the tag");
    assert.match(old, /visibility:hidden[^>]*><span[^>]*>Online</, "the tag keeps its room, unseen");
    const unknown = button(undefined, true);
    assert.match(unknown, /aria-label="Continue as Kim"/);
    assert.doesNotMatch(unknown, /Online|Offline/);
    for (const markup of [old, unknown, button(true, true)]) assert.match(markup, />Kim</);
    for (const markup of [button(true, true), button(false, true)]) assert.doesNotMatch(markup, /disabled/, "an online player is picked like any other");
  });
});
