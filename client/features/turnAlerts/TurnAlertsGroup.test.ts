import "../../components/testing/register.ts";
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { Outcome, TurnAlerts } from "./subscription.ts";
import { TURN_ALERTS_FAILURE_WORDS, TURN_ALERTS_HOME_SCREEN } from "./words.ts";

/*
 * Menu, This device, Turn alerts (docs/design/design-v1-turn-alerts.md 1
 * and 6): the line under the switch in each state, the group as a player
 * and a DM see it, hidden while the server sends no alerts, and the
 * switch's tap: busy while it turns on with no second tap, off at once,
 * and what the live region says.
 */

const { turnAlertsLine, TurnAlertsGroup } = await import("./TurnAlertsGroup.tsx");
const { flipTurnAlerts, resetTurnAlertsStatusForTests, turnAlertsStatusNow: status } = await import("./status.ts");
const { askServerTurnAlerts, resetServerTurnAlertsForTests } = await import("./server.ts");
const { api } = await import("../../lib/api.ts");

describe("the line under the switch", () => {
  const line = (support: "ready" | "blocked" | "homeScreen" | "none", on: boolean, failure: keyof typeof TURN_ALERTS_FAILURE_WORDS | null = null, computer = false) => turnAlertsLine({ support, on, failure, computer });

  test("off says nothing, and on says where it works, with the computer's line on a computer", () => {
    assert.equal(line("ready", false), null);
    assert.deepEqual(line("ready", true), { text: "On for every room you play in on this device.", warning: false });
    assert.deepEqual(line("ready", true, null, true), { text: "On for every room you play in on this device. On a computer, alerts come while the browser is running.", warning: false });
  });

  test("each refusal in the warning color, and the blocked words for a site already blocked", () => {
    for (const failure of ["blocked", "none", "service", "failed", "network", "keyChanged"] as const) assert.deepEqual(line("ready", false, failure), { text: TURN_ALERTS_FAILURE_WORDS[failure], warning: true });
    assert.deepEqual(line("blocked", true), { text: TURN_ALERTS_FAILURE_WORDS.blocked, warning: true });
    assert.equal(TURN_ALERTS_FAILURE_WORDS.blocked, "Notifications are blocked for RaccoonVTT on this device. Allow them in the browser's settings for this site, or on an iPhone in Settings, Notifications, RaccoonVTT. Then turn this on.");
  });

  test("an iPhone in Safari gets the Home Screen steps, and a browser with no push its words, whatever else holds", () => {
    assert.deepEqual(line("homeScreen", true, "failed"), { text: TURN_ALERTS_HOME_SCREEN, warning: false });
    assert.deepEqual(line("none", true, "failed"), { text: "This browser can't show alerts while RaccoonVTT is in the background. A private window can't either.", warning: true });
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
  /** A controller whose calls the test answers. */
  function controller() {
    const calls: string[] = [];
    let finish: (outcome: Outcome) => void = () => {};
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
      forget: async () => undefined,
      reconcile: async () => ({ kind: "synced" }),
    };
    return { c, calls, finish: (o: Outcome) => finish(o) };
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
});
