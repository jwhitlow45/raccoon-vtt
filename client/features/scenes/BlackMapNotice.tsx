import { useEffect, useLayoutEffect, useRef, type CSSProperties, type ReactNode } from "react";
import { useStore } from "zustand";
import { createStore } from "zustand/vanilla";
import { ownEntry } from "#shared/records.ts";
import type { Scene } from "#shared/model.ts";
import { Go, Leave, Line } from "../../components/kinds/index.ts";
import { Notice } from "../../components/Notice.tsx";
import { canFocus, nearestHome, pageHome } from "../../lib/opener.ts";
import { theme } from "../../lib/theme.ts";
import { inModal, useModalSlot } from "../../pages/modalSlot.tsx";
import { scopeSlot, useRoomScope, useScoped } from "../../state/scope.ts";
import type { RoomView } from "../../state/types.ts";
import { useIsDisplay, useRoomUi, useRoomView } from "../../state/view.ts";
import { announcerSlot } from "../announce/service.ts";
import { useLayoutSize } from "../device/layout.ts";
import { usePreview } from "../dm/previewContext.ts";
import { SHORT_LANDSCAPE_MAX } from "../encounter/band.ts";
import { openAt } from "../search/route.ts";
import { focusOnceDrawn } from "../tokens/placement.ts";
import { BLACK_MS } from "../vision/blackMap.ts";
import { visionOn } from "../vision/sightMode.ts";
import { usePartyReport } from "../vision/usePartyReport.ts";
import { useStood } from "../vision/useStood.ts";
import { arrivalShown, arrivalSlot, type ArrivalRecord } from "./arrival.ts";
import { blackForPlayers, blackReason, type BlackReason } from "./blackForPlayers.ts";
import { SCENE_GROUP_LABELS } from "./settingsFolds.ts";

/** The scenes this page's DM pressed Not now for. Per Room page, for as long as it lives. */
export const blackMapSlot = scopeSlot(() => createStore<{ dismissed: ReadonlySet<string> }>(() => ({ dismissed: new Set() })));

/**
 * The scene the notice is for, or null. It gives way to the arrival notice,
 * which places the party and so often ends the black by itself. On a scene
 * the DM reveals by hand it is away while the Fog tool is out: the DM is at
 * what it asks for, and it would stand over the map they draw on.
 */
export function blackMapScene(s: Pick<RoomView, "view" | "confirmed" | "sceneId" | "online" | "you"> & { local: Pick<RoomView["local"], "tool"> }, record: ArrivalRecord, dismissed: ReadonlySet<string>): string | null {
  if (s.you?.role !== "dm") return null;
  const id = blackForPlayers(s as Parameters<typeof blackForPlayers>[0]);
  if (id === null || dismissed.has(id)) return null;
  if (s.local.tool === "fog" && !visionOn(s.view!.scenes[id]!)) return null;
  return arrivalShown(record, s.view!, s.confirmed ?? null, s.sceneId) === null ? id : null;
}

/** The line in parts, since it shows the scene's name in bold. */
export function blackMapWords(reason: BlackReason, scene: Pick<Scene, "name">): { lead: string; name: string; rest: string } {
  return { lead: "Players can't see any of ", name: scene.name || "Untitled", rest: WHY[reason] };
}

const WHY: Record<BlackReason, string> = {
  reveal: " yet: nothing is revealed.",
  nobody: ": nobody of the party is there.",
  dark: ": it's dark, and nobody there has a light or Darkvision.",
  unseeing: ": none of their characters there can see.",
};

/**
 * Tells a DM that the players' map of the scene they are on is all black,
 * with the reason and the way to what changes it. A player sees black as a
 * page that did not load, and the DM's own map shows everything. It goes by
 * itself as soon as any player sees a spot. Never in "view as a player" nor
 * on a table display.
 */
export function BlackMapNotice() {
  const display = useIsDisplay();
  const preview = usePreview() !== null;
  const record = useStore(useScoped(arrivalSlot));
  const dismissed = useStore(useScoped(blackMapSlot), (s) => s.dismissed);
  const id = useRoomView((s) => (display || preview ? null : blackMapScene(s, record, dismissed)));
  const stood = useStood(id, BLACK_MS);
  return id !== null && stood ? <Told key={id} sceneId={id} /> : null;
}

function Told(props: { sceneId: string }) {
  const { sceneId } = props;
  const scope = useRoomScope();
  const ui = useRoomUi();
  const announcer = useScoped(announcerSlot);
  const store = useScoped(blackMapSlot);
  const slot = useModalSlot("quiet");
  const { width, height } = useLayoutSize();
  const scene = useRoomView((s) => (s.view ? ownEntry(s.view.scenes, sceneId) : undefined));
  const { rows } = usePartyReport(sceneId, scene !== undefined && visionOn(scene));
  const reason = scene ? blackReason(scene, rows) : null;
  const words = scene && reason ? blackMapWords(reason, scene) : null;
  const line = words ? `${words.lead}${words.name}${words.rest}` : null;
  const now = useRef<string | null>(null);
  useLayoutEffect(() => {
    now.current = line;
    return () => {
      now.current = null;
    };
  }, [line]);
  useEffect(() => {
    if (line) announcer.say([{ key: `black-map:${sceneId}:${reason}`, text: line, channel: "room", kind: "notice", read: () => now.current }]);
  }, [announcer, sceneId, reason]);
  if (!words || !reason) return null;
  return inModal(
    <BlackMapBox
      reason={reason}
      words={words}
      compact={height < SHORT_LANDSCAPE_MAX}
      onFog={() => {
        ui.setTool("fog");
        // The tool works on the map, which a phone's sheet covers and a side panel stands beside.
        if (width < theme.layout.wideMinWidth) ui.closeSheets();
      }}
      onSettings={() => openAt(scope, ui, { panel: "scenes", section: "players", anchor: "scenes.players" })}
      onLeave={() => store.setState((s) => ({ dismissed: new Set([...s.dismissed, sceneId]) }))}
    />,
    slot,
  );
}

/** Beside a long label a short one keeps its line, and the long one takes two. */
const ONE_LINE: CSSProperties = { flex: "none", display: "flex" };
/** A quiet button's edge lies on the notice's own, so a ring outside it would fall on the board, too faint there in the light theme. */
const RING_INSIDE = { ["--rvtt-ring-offset" as string]: "-2px" };

export function BlackMapBox(props: { reason: BlackReason; words: ReturnType<typeof blackMapWords>; compact: boolean; onFog(): void; onSettings(): void; onLeave(): void }) {
  const { reason, compact } = props;
  const { lead, name, rest } = props.words;
  const root = useRef<HTMLDivElement>(null);
  // However it goes, focus that was on it goes to the sheet's title it stood under, else to the map, never to the page.
  useLayoutEffect(() => {
    const el = root.current;
    return () => {
      if (el === null || !el.contains(document.activeElement)) return;
      const home = nearestHome(el);
      focusOnceDrawn(() => (canFocus(home) ? home : pageHome()));
    };
  }, []);
  const go = reason === "reveal" ? <Go key="go" onClick={props.onFog}>Open Fog</Go> : reason === "nobody" ? null : <Go key="go" onClick={props.onSettings}>{`Open ${SCENE_GROUP_LABELS.players}`}</Go>;
  const leave = (
    <Leave key="leave" onClick={props.onLeave}>
      Not now
    </Leave>
  );
  const said: ReactNode = (
    <span style={{ minWidth: 0, overflowWrap: "anywhere" }}>
      {lead}
      <strong>{name}</strong>
      {rest}
    </span>
  );
  return (
    <div ref={root} data-rvtt-black-map={reason} style={{ ...RING_INSIDE, pointerEvents: "auto", width: "100%", maxWidth: theme.layout.notice, minWidth: 0 }}>
      <Notice float wraps compact={compact} action={compact ? [go, <span key="leave" style={ONE_LINE}>{leave}</span>] : undefined}>
        {compact ? (
          said
        ) : (
          <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: theme.space(2) }}>
            {said}
            <Line>
              {go}
              {leave}
            </Line>
          </div>
        )}
      </Notice>
    </div>
  );
}
