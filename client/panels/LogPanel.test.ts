import "../components/testing/register.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { createStore } from "zustand/vanilla";
import type { LogEntry } from "#shared/model.ts";
import { diceLine, DM, room } from "#shared/testutil.ts";

/** The Log as it draws secret rolls in a row (docs/design/design-v1-roll-clarity.md P3). */

const { createElement } = await import("react");
const { renderToStaticMarkup } = await import("react-dom/server");
const { RoomProvider } = await import("../state/view.ts");
const { RoomScope, RoomScopeProvider } = await import("../state/scope.ts");
const { default: LogPanel } = await import("./LogPanel.tsx");

function draw(log: LogEntry[], you: { memberId: string; role: "dm" | "player" }): string[] {
  const base = room();
  const view = { ...base, log, members: { ...base.members, dm1: { ...base.members.dm1!, name: "Jake" } } };
  const store = createStore(() => ({ view, confirmed: view, you, sceneId: "s1", roomId: "r1", connection: "open", pending: [], local: { selectedIds: [], multi: false } }));
  const markup = renderToStaticMarkup(
    createElement(RoomProvider, { store: store as never, actions: {} as never, ui: {} as never, assets: { url: () => "" } as never, children: createElement(RoomScopeProvider, { scope: new RoomScope(), children: createElement(LogPanel, {} as never) }) }),
  );
  return [...markup.matchAll(/<li data-log-id="([^"]*)"[^>]*><span[^>]*>([^<]*)/g)].map((m) => `${m[1]} ${m[2]}`);
}

const bare = (id: string) => diceLine(id, "t", [], { by: DM.memberId, to: "dm" });

test("a player reads the DM's secret rolls in a row as one row at the last one's place, and the DM reads each in full", () => {
  const chat: LogEntry = { id: "3:0", at: "", kind: "chat", from: "p1", text: "Hello." };
  const read = draw([bare("1:0"), bare("2:0"), chat, bare("4:0")], { memberId: "p1", role: "player" });
  assert.deepEqual(read.filter((row) => row.includes("secret")), ["2:0 Jake rolled 2 times in secret.", "4:0 Jake rolled in secret."]);
  const full = (id: string) => diceLine(id, "t", [{ formula: "1d20", faces: [7], total: 7, label: "Stealth" }], { by: DM.memberId, to: "dm" });
  const own = draw([full("1:0"), full("2:0")], DM);
  assert.deepEqual([own.length, own.every((row) => row.includes("Stealth: 1d20 (7) = 7 (secret)."))], [2, true], own.join("\n"));
});
