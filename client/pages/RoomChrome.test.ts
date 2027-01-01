import "../components/testing/register.ts";
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { createStore } from "zustand/vanilla";
import type { Op } from "#shared/protocol.ts";
import { character, DM, P1, room, token } from "#shared/testutil.ts";
import { LocalServer } from "../dev/localServer.ts";
import { characterToken } from "../features/tokens/factory.ts";
import { announcerSlot, TOGETHER_MS } from "../features/announce/service.ts";
import { nextStepSlot } from "../features/nextStep/memory.ts";
import { createRoomStore } from "../state/store.ts";
import { FakeClock, FakeOutbox } from "../state/testing.ts";
import { accentFor } from "../lib/accent.ts";
import { BOARD_SCOPE, MEMBER_COLORS, theme } from "../lib/theme.ts";

const { createElement } = await import("react");
const { renderToStaticMarkup } = await import("react-dom/server");
const { RoomProvider } = await import("../state/view.ts");
const { RoomScope, RoomScopeProvider } = await import("../state/scope.ts");
const { PauseScreen, roomAccentVars } = await import("./RoomChrome.tsx");

/*
 * A room sets two accents on the page (docs/design/design-v1-light-theme.md
 * 6.3): the member's for the page's scheme, which buttons and rings read,
 * and the same color resolved for dark, which what keeps the dark look and
 * the rings on the board read (lib/theme.ts BOARD_SCOPE, ON_BOARD_STYLE).
 */
describe("the room's accent variables", () => {
  test("carry the scheme's accent family and the board's, for every member color", () => {
    for (const color of MEMBER_COLORS) {
      const page = accentFor(color, "light");
      const board = accentFor(color, "dark");
      const vars = roomAccentVars(page, board);
      assert.deepEqual(vars, {
        "--rvtt-accent": page.accent,
        "--rvtt-on-accent": page.onAccent,
        "--rvtt-accent-tint": page.tint,
        "--rvtt-selection": page.selection,
        "--rvtt-board-accent": board.accent,
        "--rvtt-board-on-accent": board.onAccent,
        "--rvtt-board-accent-tint": board.tint,
        "--rvtt-board-selection": board.selection,
      });
    }
  });

  test("on a light page the crest yellow buttons are the olive gold, and the board keeps the yellow", () => {
    const vars = roomAccentVars(accentFor("#f7df00", "light"), accentFor("#f7df00", "dark"));
    assert.equal(vars["--rvtt-accent"], "#675c00");
    assert.equal(vars["--rvtt-board-accent"], "#f7df00");
  });
});

/*
 * The pause screen is dark in both schemes (D-261102-364): it sits on the
 * black stage, where the light theme's muted text reads 2.8:1, and its
 * X-card's buttons and rings take the accent resolved for dark.
 */
describe("the pause screen", () => {
  test("takes the whole dark palette and the dark accent on its root", () => {
    const store = createStore(() => ({ view: room(), you: { role: "player", memberId: "p1" }, toasts: [], connection: "open" }));
    const ui = { dismissToast() {} };
    const markup = renderToStaticMarkup(
      createElement(RoomProvider, { store: store as never, actions: {} as never, ui: ui as never, assets: { url: () => "" } as never, children: createElement(RoomScopeProvider, { scope: new RoomScope(), children: createElement(PauseScreen) }) }),
    );
    const style = /^<div data-rvtt-pause-screen="" style="([^"]*)"/.exec(markup)?.[1];
    assert.ok(style, markup.slice(0, 300));
    for (const [name, value] of Object.entries(BOARD_SCOPE)) {
      const property = name.startsWith("--") ? name : name.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);
      assert.ok(style.includes(`${property}:${value}`), `${property}:${value}`);
    }
    assert.ok(style.includes(`background:${theme.color.stage}`));
    assert.ok(style.includes(`color:${theme.color.textMuted}`));
    assert.match(markup, /The DM has paused the game\./);
  });
});

describe("Find my token with none to find", () => {
  type Press = { toasts: { text: string; label: string | undefined; run(): void }[]; sent: { t: string }[]; opened: string[] };

  /** A press of the button on P1's page, and what it said. */
  async function press(state: ReturnType<typeof room>, preview = false): Promise<Press> {
    const { drawn } = await import("../components/testing/drawn.ts");
    const { PreviewContext } = await import("../features/dm/previewContext.ts");
    const { FindButton } = await import("./RoomChrome.tsx");
    const s = { view: state, confirmed: state, you: { role: "player", memberId: "p1" }, sceneId: "s1", pending: [], toasts: [] };
    const out: Press = { toasts: [], sent: [], opened: [] };
    const ui = {
      notify: (text: string, _tone: unknown, _die: unknown, action?: { label: string; run(): void }) => out.toasts.push({ text, label: action?.label, run: () => action?.run() }),
      openPanel: (id: string) => out.opened.push(id),
      select: () => undefined,
      bring: () => undefined,
    };
    const actions = { newId: () => "new", dispatch: (op: { t: string }) => out.sent.push(op) };
    const tree = drawn(FindButton, {}, (child) =>
      createElement(RoomProvider, {
        store: createStore(() => s) as never,
        actions: actions as never,
        ui: ui as never,
        assets: {} as never,
        children: createElement(RoomScopeProvider, { scope: new RoomScope(), children: preview ? createElement(PreviewContext.Provider, { value: { kind: "member", memberId: "p1", name: "Pat" } }, child) : child }),
      }),
    ) as unknown as { props: { children: { props: { onClick(): void } } } };
    tree.props.children.props.onClick();
    return out;
  }
  const state = () => {
    const made = room();
    made.meta.settings.playersCreateCharacters = true;
    return made;
  };

  test("says the step that gets one, and its button takes it", async () => {
    const make = await press(state());
    assert.deepEqual(make.toasts.map((t) => [t.text, t.label]), [["You have no character yet.", "Make your character"]]);
    make.toasts[0]!.run();
    assert.deepEqual(make.opened, ["characters"]);
    const withOne = state();
    withOne.characters.thistle = character("thistle", { name: "Thistle", ownerIds: ["p1"] });
    const place = await press(withOne);
    assert.deepEqual(place.toasts.map((t) => [t.text, t.label]), [["Thistle is not on the map yet.", "Place Thistle"]]);
    place.toasts[0]!.run();
    assert.deepEqual(place.sent.map((op) => op.t), ["token.create"]);
  });

  test("viewing as a player, where no step can be taken, it says only that there is none", async () => {
    assert.deepEqual((await press(state(), true)).toasts.map((t) => [t.text, t.label]), [["You have no token on this scene.", undefined]]);
  });

  test("with one to find, it says nothing", async () => {
    const found = state();
    found.tokens.thi = token("thi", { ownerIds: ["p1"] });
    assert.deepEqual((await press(found)).toasts, []);
  });
});

describe("Find my token's toast while it stands", () => {
  const THISTLE = "Thistle is not on the map yet.";
  const thistle = character("thistle", { name: "Thistle", ownerIds: ["p1"] });

  /** P1's page on the room's own store, after a press of Find my token there. `takes` has the server answer what the page sent, and `dm` is a DM's change that reaches the page. */
  async function asked(change: (s: ReturnType<typeof room>) => void) {
    const { drawn } = await import("../components/testing/drawn.ts");
    const { FindButton } = await import("./RoomChrome.tsx");
    const state = room();
    state.meta.settings.playersCreateCharacters = true;
    change(state);
    const server = new LocalServer(state, P1);
    const outbox = new FakeOutbox();
    const store = createRoomStore({ roomId: "R1", you: P1, clock: new FakeClock(), random: () => 0.5, clientId: "c1" });
    const { ui, store: view } = store;
    store.setOutbox(outbox);
    const resync = () => store.applySnapshot(server.hello({ resumeFrom: store.prepareHello().resumeFrom }));
    resync();
    const scope = new RoomScope();
    const tree = drawn(FindButton, {}, (child) =>
      createElement(RoomProvider, { store: view, actions: store as never, ui, assets: {} as never, children: createElement(RoomScopeProvider, { scope, children: child }) }),
    ) as unknown as { props: { children: { props: { onClick(): void } } } };
    const find = () => tree.props.children.props.onClick();
    find();
    return {
      server, store, ui, find, resync, scope,
      memory: scope.get(nextStepSlot),
      toasts: () => view.getState().toasts.map((t) => t.text),
      /** The toast's button, as ToastNote presses it. */
      press: () => {
        const toast = view.getState().toasts[0]!;
        ui.dismissToast(toast.id);
        toast.action!.run();
      },
      dm: (op: unknown) => {
        const ev = server.external(op as Op, DM);
        assert.ok(ev, `the room refused ${JSON.stringify(op)}, or P1 heard nothing of it`);
        store.applyEv(ev);
      },
      takes: () => {
        for (const msg of server.batch(outbox.sent.splice(0).flatMap((m) => (m.t === "op" ? [{ n: m.n, op: m.op }] : [])))) if (msg.t === "ev") store.applyEv(msg);
      },
      mine: () => Object.values(server.state.tokens).filter((t) => "ref" in t.actor && t.actor.ref === "thistle").length,
    };
  }
  type Asked = Awaited<ReturnType<typeof asked>>;
  const withThistle = (s: ReturnType<typeof room>) => void (s.characters.thistle = thistle);
  const placed = (id: string) => ({ t: "token.create", token: characterToken(room(), thistle, { id, sceneId: "s1", at: { x: 3, y: 3 } }) });

  const gone: Record<string, { from: (s: ReturnType<typeof room>) => void; says: string; then: (p: Asked) => void }> = {
    "the DM puts Thistle on the map": { from: withThistle, says: THISTLE, then: (p) => p.dm(placed("thi")) },
    "this device places Thistle another way, before the server answers": { from: withThistle, says: THISTLE, then: (p) => void p.store.dispatch(placed("thi") as never) },
    "players may place none any more": { from: withThistle, says: THISTLE, then: (p) => p.dm({ t: "room.update", settings: { playersCreateCharacters: false } }) },
    "Thistle is deleted": { from: withThistle, says: THISTLE, then: (p) => p.dm({ t: "character.delete", characterId: "thistle" }) },
    "another Thistle stands for the first after a reconnect": {
      from: withThistle,
      says: THISTLE,
      then: (p) => {
        assert.ok(p.server.external({ t: "character.delete", characterId: "thistle" } as Op, DM));
        p.server.state = { ...p.server.state, characters: { other: { ...thistle, id: "other" } } };
        p.resync();
      },
    },
    "the DM gives a player with no character one": { from: () => {}, says: "You have no character yet.", then: (p) => p.dm({ t: "character.create", character: { ...thistle, rev: undefined } }) },
  };
  for (const [why, { from, says, then }] of Object.entries(gone))
    test(`goes, and nothing else does, once ${why}`, async () => {
      const p = await asked(from);
      p.ui.notify("Saved.", "info");
      assert.deepEqual(p.toasts(), [says, "Saved."]);
      then(p);
      assert.deepEqual(p.toasts(), ["Saved."]);
    });

  describe("while the notice under the bar says the same", () => {
    const notice = (kind: string, words: string) => ({ kind, subject: "token:s1", words, shown: words, buttons: [] }) as never;

    test("a press puts up no second message: the notice is pointed at and said again, each time", async () => {
      const p = await asked(withThistle);
      p.ui.dismissToast(p.store.store.getState().toasts[0]!.id);
      let pointed = 0;
      Object.assign(p.memory, { drawn: notice("place", THISTLE), point: () => void pointed++ });
      const said: string[] = [];
      p.scope.get(announcerSlot).listen("room", ({ text }) => void (text !== "" && said.push(text)));
      p.find();
      await new Promise((done) => setTimeout(done, TOGETHER_MS + 30));
      p.find();
      await new Promise((done) => setTimeout(done, TOGETHER_MS + 30));
      assert.deepEqual([p.toasts(), pointed, said], [[], 2, [THISTLE, THISTLE]]);
    });

    test("one that says something else, as of a black map, leaves the press its message", async () => {
      const p = await asked(withThistle);
      p.ui.dismissToast(p.store.store.getState().toasts[0]!.id);
      Object.assign(p.memory, { drawn: notice("black", "You can't see any of this map yet."), point: () => assert.fail("the wrong notice is pointed at") });
      p.find();
      assert.deepEqual(p.toasts(), [THISTLE]);
    });

    test("a message that came first goes as the notice shows", async () => {
      const p = await asked(withThistle);
      assert.deepEqual(p.toasts(), [THISTLE]);
      p.memory.endToast();
      assert.deepEqual(p.toasts(), []);
    });
  });

  test("stays while it is true, and its button then places Thistle once", async () => {
    const p = await asked(withThistle);
    p.dm({ t: "token.create", token: { ...characterToken(room(), thistle, { id: "gob", sceneId: "s1", at: { x: 8, y: 8 } }), kind: "monster", name: "Goblin", actor: token("gob").actor } });
    p.find();
    assert.deepEqual(p.toasts(), [THISTLE]);
    p.press();
    assert.deepEqual(p.toasts(), []);
    p.takes();
    assert.equal(p.mine(), 1);
  });

  test("a token the server refuses leaves the refusal's words alone, and the next press asks again", async () => {
    const p = await asked(withThistle);
    assert.ok(p.server.external({ t: "room.update", settings: { playersCreateCharacters: false } } as Op, DM));
    p.press();
    p.takes();
    assert.equal(p.mine(), 0);
    assert.equal(p.toasts().length, 1);
    assert.ok(!p.toasts().includes(THISTLE));
    p.resync();
    p.find();
    assert.equal(p.toasts().at(-1), `${THISTLE} The DM puts it there.`);
  });
});

describe("a reload's reopen (docs/design/design-v1-features.md 8)", () => {
  test("a tool or panel of a part hidden on this device is skipped, the rest opens, and an unknown role skips nothing", async () => {
    const { reopenShown } = await import("./RoomChrome.tsx");
    const { NO_CHOICES, withChoice } = await import("../features/modules/store.ts");
    const hidden = withChoice(withChoice(NO_CHOICES, "dm", "ruler", false), "dm", "journal", false);
    assert.deepEqual(reopenShown({ tool: "ruler", panel: "journal" }, "dm", NO_CHOICES), { tool: "ruler", panel: "journal" });
    assert.deepEqual(reopenShown({ tool: "ruler", panel: "journal" }, "dm", hidden), {});
    assert.deepEqual(reopenShown({ tool: "fog", panel: "dice" }, "dm", hidden), { tool: "fog", panel: "dice" });
    assert.deepEqual(reopenShown({ tool: "ruler" }, "player", hidden), { tool: "ruler" }, "the DM's choices hold for the DM alone");
    assert.deepEqual(reopenShown({ tool: "ruler" }, null, hidden), { tool: "ruler" });
    assert.deepEqual(reopenShown(null, "dm", hidden), {});
  });
});
