import "../../components/testing/register.ts";
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { StoreStatus } from "./store.ts";
import type { LeaveOutcome, Outcome, TurnAlerts } from "./subscription.ts";
import { TURN_ALERTS_FAILURE_WORDS, TURN_ALERTS_HOME_SCREEN, TURN_ALERTS_STATE_WORDS, TURN_ALERTS_STORAGE_WORDS, turnAlertsState } from "./words.ts";

/*
 * Menu, This device, Turn alerts (docs/design/design-v1-turn-alerts.md 1
 * and 6): the line under the switch in each state, the group as a player
 * and a DM see it, hidden while the server sends no alerts, and the
 * switch's tap: busy while it turns on with no second tap, off at once,
 * none while the store opens, and what the live region says. Then the
 * store's states as the group draws them, and a Leave the store could not
 * take yet, which Home says.
 */

const { turnAlertsLine, TurnAlertsGroup } = await import("./TurnAlertsGroup.tsx");
const { flipTurnAlerts, forgetTurnAlerts, resetTurnAlertsStatusForTests, syncTurnAlerts, turnAlertsStatusNow: status } = await import("./status.ts");
const { askServerTurnAlerts, resetServerTurnAlertsForTests } = await import("./server.ts");
const { api } = await import("../../lib/api.ts");

describe("the line under the switch", () => {
  const line = (support: "ready" | "blocked" | "homeScreen" | "none", on: boolean, failure: keyof typeof TURN_ALERTS_FAILURE_WORDS | null = null, computer = false, storage: StoreStatus = "ready") =>
    turnAlertsLine({ support, on, failure, computer, storage });

  test("off says nothing, and on says where it works, with the computer's line on a computer", () => {
    assert.equal(line("ready", false), null);
    assert.deepEqual(line("ready", true), { text: "On for every room you play in on this device.", warning: false });
    assert.deepEqual(line("ready", true, null, true), { text: "On for every room you play in on this device. On a computer, alerts come while the browser is running.", warning: false });
  });

  test("each refusal in the warning color, and the blocked words for a site already blocked", () => {
    for (const failure of ["blocked", "none", "service", "failed", "network", "keyChanged", "unsaved"] as const) assert.deepEqual(line("ready", false, failure), { text: TURN_ALERTS_FAILURE_WORDS[failure], warning: true });
    assert.equal(TURN_ALERTS_FAILURE_WORDS.unsaved, "This browser didn't save the change. Try again.");
    assert.deepEqual(line("blocked", true), { text: TURN_ALERTS_FAILURE_WORDS.blocked, warning: true });
    assert.equal(TURN_ALERTS_FAILURE_WORDS.blocked, "Notifications are blocked for RaccoonVTT on this device. Allow them in the browser's settings for this site, or on an iPhone in Settings, Notifications, RaccoonVTT. Then turn this on.");
  });

  test("an iPhone in Safari gets the Home Screen steps, and a browser with no push its words, whatever else holds", () => {
    assert.deepEqual(line("homeScreen", true, "failed"), { text: TURN_ALERTS_HOME_SCREEN, warning: false });
    assert.deepEqual(line("none", true, "failed"), { text: "This browser can't show alerts while RaccoonVTT is in the background. A private window can't either.", warning: true });
    for (const storage of ["loading", "failed", "blocked"] as const) {
      assert.deepEqual(line("homeScreen", false, null, false, storage), { text: TURN_ALERTS_HOME_SCREEN, warning: false }, storage);
      assert.equal(line("none", false, null, false, storage)?.text, TURN_ALERTS_FAILURE_WORDS.none, storage);
    }
  });

  test("a store that failed or is blocked says so in the warning color, ahead of a refusal and the On line", () => {
    const failed = { text: "This page can't reach this browser's site data. Reload the page to turn alerts on.", warning: true };
    const failedOn = { text: "This page can't reach this browser's site data. You can still turn alerts off. Reload the page to change anything else.", warning: true };
    const blocked = { text: "Turn alerts need this browser to keep site data for RaccoonVTT, which some private windows don't. Allow site data in the browser's settings, then reload the page.", warning: true };
    assert.deepEqual(TURN_ALERTS_STORAGE_WORDS, { failed: failed.text, failedOn: failedOn.text, blocked: blocked.text });
    for (const [storage, words, whileOn] of [["failed", failed, failedOn], ["blocked", blocked, blocked]] as const) {
      assert.deepEqual(line("ready", false, null, false, storage), words, `${storage}, off`);
      assert.deepEqual(line("ready", true, null, true, storage), whileOn, `${storage}, on (TA-B-OPUS-22)`);
      assert.deepEqual(line("ready", false, "unsaved", false, storage), words, `${storage}, after a refusal`);
      assert.deepEqual(line("blocked", false, null, false, storage), words, `${storage}, with notifications blocked`);
    }
  });

  test("while the store opens there is no line, as the group says Loading past 200 ms instead", () => {
    assert.equal(line("ready", true, null, true, "loading"), null);
    assert.equal(line("ready", false, "failed", false, "loading"), null);
    assert.equal(line("blocked", false, null, false, "loading"), null);
  });
});

describe("the folded line", () => {
  test("a blocked store with the switch off reads Needs site data, and anything else as the switch and the browser say", () => {
    assert.equal(TURN_ALERTS_STATE_WORDS[turnAlertsState("ready", false, "blocked")], "Needs site data");
    assert.equal(turnAlertsState("ready", true, "blocked"), "on", "a subscription made before still alerts");
    for (const storage of ["loading", "ready", "failed"] as const) {
      assert.equal(turnAlertsState("ready", false, storage), "off", storage);
      assert.equal(turnAlertsState("ready", true, storage), "on", storage);
    }
    assert.equal(turnAlertsState("none", false, "blocked"), "none", "what the browser cannot do comes first");
    assert.equal(turnAlertsState("blocked", false, "blocked"), "blocked");
    assert.equal(turnAlertsState("ready", false), "off", "a store not named reads as ready");
  });
});

describe("the group", async () => {
  const { createElement } = await import("react");
  const { renderToStaticMarkup } = await import("react-dom/server");
  const { createStore } = await import("zustand/vanilla");
  const { room } = await import("#shared/testutil.ts");
  const { RoomProvider } = await import("../../state/view.ts");
  const noop = () => {};

  const fold = { open: true, onToggle: noop };
  const draw = (role: "dm" | "player") => {
    const store = createStore(() => ({ view: room(), you: { memberId: role === "dm" ? "dm1" : "p1", role }, roomId: "R1", sceneId: "s1", serverOffset: 0, connection: "open", pending: [], online: [], displays: 0, local: { selectedIds: [], multi: false } }));
    return renderToStaticMarkup(createElement(RoomProvider, { store: store as never, actions: { dispatch: () => 1, newId: () => "x", sendEph: noop } as never, ui: { notify: noop, openPanel: noop } as never, display: false, children: createElement(TurnAlertsGroup, { fold }) }));
  };
  const answer = async (turnAlerts: { key: string } | null | undefined) => {
    resetServerTurnAlertsForTests();
    const real = api.getConfig;
    api.getConfig = (async () => ({ turnAlerts })) as unknown as typeof api.getConfig;
    try {
      await askServerTurnAlerts();
    } finally {
      api.getConfig = real;
    }
  };

  test("is hidden while the server sends none, answered off or not answered at all", async () => {
    resetServerTurnAlertsForTests();
    assert.equal(draw("player"), "");
    await answer(null);
    assert.equal(draw("player"), "");
    await answer(undefined);
    assert.equal(draw("player"), "", "an older server's answer is not on");
  });

  test("as a player: the switch named Alert me on my turn, its help, and both search anchors", async () => {
    await answer({ key: "BKEY" });
    const html = draw("player");
    assert.match(html, /role="switch" aria-checked="false"/);
    assert.ok(html.includes('data-search="menu.this-device.turn-alerts"'));
    assert.ok(html.includes('data-search="menu.this-device.turn-alerts.switch"'));
    assert.ok(html.includes(">Alert me on my turn<"));
    assert.ok(html.includes("When your turn comes and RaccoonVTT isn&#x27;t on screen, this device shows &quot;Your turn&quot; and the room&#x27;s name, even with the screen locked."));
    assert.ok(!html.includes("As the DM"));
    assert.ok(html.includes('role="status"'), "the polite live region");
  });

  test("as the DM, the help adds that alerts come in rooms where this device plays (D-261128-233)", async () => {
    await answer({ key: "BKEY" });
    assert.ok(draw("dm").includes("even with the screen locked. As the DM you get no alerts here. They come in rooms where you play."));
  });
});

describe("the switch's tap", () => {
  /** A controller whose calls the test answers, its store as `storage` says. */
  function controller(storage: StoreStatus = "ready") {
    const calls: string[] = [];
    let finish: (outcome: Outcome) => void = () => {};
    const store = { now: storage };
    const c: TurnAlerts = {
      turnOn: (roomId, role) => {
        calls.push(`on ${roomId} ${role}`);
        return new Promise((resolve) => (finish = resolve));
      },
      turnOff: (roomId, role) => {
        calls.push(`off ${roomId} ${role}`);
        return new Promise((resolve) => (finish = resolve));
      },
      sync: async () => ({ kind: "synced" }),
      dropIfOff: async () => ({ kind: "synced" }),
      forget: async () => "saved",
      reconcile: async () => ({ kind: "synced" }),
      storage: () => store.now,
      watchStorage: () => () => {},
      waiting: () => ({ rooms: [], readable: true }),
      watchWaiting: () => () => {},
    };
    return { c, calls, store, finish: (o: Outcome) => finish(o) };
  }
  test("turning on shows busy until it ends, takes no second tap, and says Turn alerts on.", async () => {
    resetTurnAlertsStatusForTests();
    const k = controller();
    const first = flipTurnAlerts(true, "R1", "player", k.c);
    assert.equal(status().busy, true);
    await flipTurnAlerts(true, "R1", "player", k.c);
    assert.deepEqual(k.calls, ["on R1 player"], "no second tap while busy");
    k.finish({ kind: "on" });
    await first;
    assert.equal(status().busy, false);
    assert.equal(status().said?.text, "Turn alerts on.");
    assert.equal(status().failure, null);
  });

  test("a refusal shows its words under the switch and says them", async () => {
    resetTurnAlertsStatusForTests();
    const k = controller();
    const done = flipTurnAlerts(true, "R1", "player", k.c);
    k.finish({ kind: "refused", failure: "blocked" });
    await done;
    assert.equal(status().failure, "blocked");
    assert.equal(status().said?.text, TURN_ALERTS_FAILURE_WORDS.blocked);
  });

  test("turning off says Turn alerts off. at once and clears a refusal, before its cleanup ends", async () => {
    resetTurnAlertsStatusForTests();
    const k = controller();
    const refused = flipTurnAlerts(true, "R1", "player", k.c);
    k.finish({ kind: "refused", failure: "network" });
    await refused;
    const off = flipTurnAlerts(false, "R1", "player", k.c);
    assert.equal(status().said?.text, "Turn alerts off.");
    assert.equal(status().failure, null);
    assert.equal(status().busy, false);
    k.finish({ kind: "off" });
    await off;
  });

  test("the same words twice are said twice", async () => {
    resetTurnAlertsStatusForTests();
    const k = controller();
    const said: number[] = [];
    for (let i = 0; i < 2; i++) {
      const done = flipTurnAlerts(true, "R1", "player", k.c);
      k.finish({ kind: "refused", failure: "failed" });
      await done;
      said.push(status().said!.n);
    }
    assert.notEqual(said[0], said[1]);
  });

  test("while the store opens a tap is not taken, on or off, and says nothing (TURNALERTB-SOL-14)", async () => {
    resetTurnAlertsStatusForTests();
    const k = controller("loading");
    await flipTurnAlerts(true, "R1", "player", k.c);
    await flipTurnAlerts(false, "R1", "player", k.c);
    assert.deepEqual(k.calls, []);
    assert.equal(status().busy, false);
    assert.equal(status().said, null);
    k.store.now = "ready";
    const done = flipTurnAlerts(true, "R1", "player", k.c);
    assert.deepEqual(k.calls, ["on R1 player"], "taken once the store is ready");
    k.finish({ kind: "on" });
    await done;
  });

  test("a tap the controller did not take shows nothing, and one that did not save says to try again", async () => {
    resetTurnAlertsStatusForTests();
    const k = controller("failed");
    const unready = flipTurnAlerts(true, "R1", "player", k.c);
    k.finish({ kind: "unready" });
    await unready;
    assert.deepEqual({ busy: status().busy, failure: status().failure, said: status().said }, { busy: false, failure: null, said: null });
    k.store.now = "ready";
    const unsaved = flipTurnAlerts(true, "R1", "player", k.c);
    k.finish({ kind: "refused", failure: "unsaved" });
    await unsaved;
    assert.equal(status().failure, "unsaved");
    assert.equal(status().said?.text, "This browser didn't save the change. Try again.");
  });

  test("a room open whose sync could not run says it did not save, never nothing (TA-B-OPUS-23)", async () => {
    resetTurnAlertsStatusForTests();
    const k = controller();
    const stopped: TurnAlerts = { ...k.c, sync: () => Promise.reject(new Error("turn alerts journal unreadable")) };
    await syncTurnAlerts("R1", undefined, stopped);
    assert.equal(status().failure, "unsaved");
  });

  test("a failed store still takes a tap off, which needs no store (TA-B-OPUS-18)", async () => {
    resetTurnAlertsStatusForTests();
    const k = controller("failed");
    const off = flipTurnAlerts(false, "R1", "player", k.c);
    assert.deepEqual(k.calls, ["off R1 player"]);
    assert.equal(status().said?.text, "Turn alerts off.");
    k.finish({ kind: "off" });
    await off;
  });
});

describe("a Leave room or Forget not done yet", () => {
  function controller() {
    const answers: ((outcome: LeaveOutcome | Error) => void)[] = [];
    let rooms: string[] = [];
    const listeners = new Set<() => void>();
    const c = {
      forget: () =>
        new Promise<LeaveOutcome>((resolve, reject) => {
          answers.push((answer) => (answer instanceof Error ? reject(answer) : resolve(answer)));
        }),
      waiting: () => ({ rooms, readable: true }),
      watchWaiting: (listener: () => void) => {
        listeners.add(listener);
        return () => void listeners.delete(listener);
      },
    } as unknown as TurnAlerts;
    /** What the controller says waits, and its word that it changed. */
    const waits = (now: string[]) => {
      rooms = now;
      for (const listener of listeners) listener();
    };
    return { c, waits, answer: (outcome: LeaveOutcome | Error) => answers.shift()!(outcome) };
  }

  test("a saved Leave says nothing, and one not done or refused is Home's to say until the controller says nothing waits (LP67-LEAVE-1)", async () => {
    resetTurnAlertsStatusForTests();
    const k = controller();
    const saved = forgetTurnAlerts("R1", k.c);
    k.answer("saved");
    assert.equal(await saved, "saved");
    assert.equal(status().leavePending, false);

    const pending = forgetTurnAlerts("R1", k.c);
    k.waits(["R1"]);
    k.answer("pending");
    assert.equal(await pending, "pending");
    assert.equal(status().leavePending, true);
    k.waits([]);
    assert.equal(status().leavePending, false, "gone once the Leave is done, Home still open");

    const refused = forgetTurnAlerts("R2", k.c);
    k.answer(new Error("the store went"));
    assert.equal(await refused, "pending", "never rejects, and nothing says it is done");
    assert.equal(status().leavePending, true);
  });
});

describe("the group's store states", async () => {
  const { createElement } = await import("react");
  const { renderToStaticMarkup } = await import("react-dom/server");
  const { createStore } = await import("zustand/vanilla");
  const { room } = await import("#shared/testutil.ts");
  const { RoomProvider } = await import("../../state/view.ts");
  const { askServerTurnAlerts, resetServerTurnAlertsForTests } = await import("./server.ts");
  const { setTurnAlertsOn } = await import("../device/settings.ts");
  const noop = () => {};

  const draw = () => {
    const store = createStore(() => ({ view: room(), you: { memberId: "p1", role: "player" }, roomId: "R1", sceneId: "s1", serverOffset: 0, connection: "open", pending: [], online: [], displays: 0, local: { selectedIds: [], multi: false } }));
    return renderToStaticMarkup(createElement(RoomProvider, { store: store as never, actions: { dispatch: () => 1, newId: () => "x", sendEph: noop } as never, ui: { notify: noop, openPanel: noop } as never, display: false, children: createElement(TurnAlertsGroup, { fold: { open: true, onToggle: noop } }) }));
  };
  const at = (storage: StoreStatus, on: boolean) => {
    resetTurnAlertsStatusForTests({ support: "ready", storage });
    setTurnAlertsOn(on);
    const html = draw();
    const sw = /<button[^>]*role="switch"[^>]*>/.exec(html)?.[0] ?? "";
    return { html, sw, disabled: / disabled=""/.test(sw), ariaDisabled: sw.includes('aria-disabled="true"'), checked: sw.includes('aria-checked="true"') };
  };

  test("each state names the store's status on the switch's row, and loading shows the switch as last read, never disabled", async () => {
    resetServerTurnAlertsForTests();
    const real = api.getConfig;
    api.getConfig = (async () => ({ turnAlerts: { key: "BKEY" } })) as unknown as typeof api.getConfig;
    try {
      await askServerTurnAlerts();
    } finally {
      api.getConfig = real;
    }
    for (const storage of ["loading", "ready", "failed", "blocked"] as const) assert.ok(at(storage, false).html.includes(`data-turn-alerts-storage="${storage}"`), storage);
    for (const on of [false, true]) {
      const loading = at("loading", on);
      assert.equal(loading.checked, on, "the switch as the page last read it");
      assert.equal(loading.disabled, false, "it never disables, so focus stays");
      assert.ok(!loading.html.includes("data-turn-alerts-line"), "no line until the store opens");
    }
  });

  test("failed or blocked: the store's words ahead of the On line, disabled to the eye and to a screen reader while off yet focusable, and on it can still be tapped off", () => {
    for (const storage of ["failed", "blocked"] as const) {
      const off = at(storage, false);
      // Never natively disabled, which would drop focus from the switch the person just turned off with (TA-B-OPUS-19).
      assert.deepEqual({ disabled: off.disabled, ariaDisabled: off.ariaDisabled }, { disabled: false, ariaDisabled: true }, `${storage}, off`);
      assert.ok(off.html.includes(TURN_ALERTS_STORAGE_WORDS[storage].replaceAll("'", "&#x27;")), storage);
      const on = at(storage, true);
      assert.deepEqual({ checked: on.checked, disabled: on.disabled, ariaDisabled: on.ariaDisabled }, { checked: true, disabled: false, ariaDisabled: false }, `${storage}, on`);
      assert.ok(on.html.includes(TURN_ALERTS_STORAGE_WORDS[storage === "failed" ? "failedOn" : storage].replaceAll("'", "&#x27;")), `${storage}, on`);
      assert.ok(!on.html.includes("On for every room"), storage);
    }
    setTurnAlertsOn(false);
  });
});
