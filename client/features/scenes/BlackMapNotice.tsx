import { useEffect, useLayoutEffect, useRef, type CSSProperties, type ReactNode } from "react";
import { useStore } from "zustand";
import { ownEntry } from "#shared/records.ts";
import type { Scene } from "#shared/model.ts";
import { Go, Leave, Line } from "../../components/kinds/index.ts";
import { Notice } from "../../components/Notice.tsx";
import { canFocus, nearestHome, pageHome } from "../../lib/opener.ts";
import { theme } from "../../lib/theme.ts";
import { inModal, useModalSlot } from "../../pages/modalSlot.tsx";
import { useRoomScope, useScoped } from "../../state/scope.ts";
import { type RoomView } from "../../state/types.ts";
import { DEFAULT_TOOL } from "../../state/panels.ts";
import { useIsDisplay, useRoomUi, useRoomView } from "../../state/view.ts";
import { announcerSlot } from "../announce/service.ts";
import { useLayoutSize } from "../device/layout.ts";
import { usePreview } from "../dm/previewContext.ts";
import { SHORT_LANDSCAPE_MAX } from "../encounter/band.ts";
import { placeName } from "../floors/words.ts";
import { openAt } from "../search/route.ts";
import { focusOnceDrawn } from "../tokens/placement.ts";
import { BLACK_MS } from "../vision/blackMap.ts";
import { visionOn } from "../vision/sightMode.ts";
import { usePartyReport } from "../vision/usePartyReport.ts";
import { useStood } from "../vision/useStood.ts";
import { arrivalShown, arrivalSlot, type ArrivalRecord } from "./arrival.ts";
import { blackForPlayers, blackMapSlot, blackReason, blackSubject, dismissBlack, nextBlack, type BlackReason, type BlackTimes } from "./blackForPlayers.ts";
import { SCENE_GROUP_LABELS } from "./settingsFolds.ts";

/**
 * The scene the notice is for, or null, whatever its DM has put away. It
 * gives way to the arrival notice, which places the party and so often ends
 * the black by itself. While any tool is out it is away: whoever reveals,
 * draws, builds or lines up the grid is preparing the scene, and it would
 * stand over the map they work on.
 */
export function blackMapScene(s: Pick<RoomView, "view" | "confirmed" | "sceneId" | "online" | "you"> & { local: Pick<RoomView["local"], "tool"> }, record: ArrivalRecord): string | null {
  if (s.you?.role !== "dm") return null;
  const id = blackForPlayers(s as Parameters<typeof blackForPlayers>[0]);
  if (id === null) return null;
  if (s.local.tool !== DEFAULT_TOOL) return null;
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
  const id = useRoomView((s) => (display || preview ? null : blackMapScene(s, record)));
  // Counted whether or not it stands, since a tool that is out or the arrival notice hides it over a map that stays black.
  const black = useRoomView((s) => (display || preview || s.you?.role !== "dm" ? null : blackForPlayers(s as Parameters<typeof blackForPlayers>[0])));
  const counted = useRef<BlackTimes>({ id: null, times: 0 });
  counted.current = nextBlack(counted.current, black);
  return id === null ? null : <Black key={id} sceneId={id} times={counted.current.times} />;
}

/** The notice while the scene is black: told once that has lasted, for a reason the DM has not put away. */
function Black(props: { sceneId: string; times: number }) {
  const { sceneId, times } = props;
  const dismissed = useStore(useScoped(blackMapSlot), (s) => s.dismissed);
  const scene = useRoomView((s) => (s.view ? ownEntry(s.view.scenes, sceneId) : undefined));
  const { rows } = usePartyReport(sceneId, scene !== undefined && visionOn(scene));
  const reason = scene ? blackReason(scene, rows) : null;
  const open = reason !== null && !dismissed.has(blackSubject(sceneId, reason));
  // By the scene: a reason that changes while the notice stands shows the new words at once. Not now ends the count, so the next reason has to last too.
  const stood = useStood(open ? sceneId : null, BLACK_MS);
  return open && stood ? <Told scene={scene!} reason={reason} times={times} /> : null;
}

function Told(props: { scene: Scene; reason: BlackReason; times: number }) {
  const { scene, reason, times } = props;
  const sceneId = scene.id;
  const scope = useRoomScope();
  const ui = useRoomUi();
  const announcer = useScoped(announcerSlot);
  const slot = useModalSlot("quiet");
  const { width, height } = useLayoutSize();
  // With its floor: another floor of the scene may well show something.
  const name = useRoomView((s) => (s.view ? placeName(s.view, sceneId) : ""));
  const words = blackMapWords(reason, { name });
  const line = `${words.lead}${words.name}${words.rest}`;
  const now = useRef<string | null>(null);
  useLayoutEffect(() => {
    now.current = line;
    return () => {
      now.current = null;
    };
  }, [line]);
  useEffect(() => {
    // Once for each time the map turns black: one that had cleared and is black again is news.
    announcer.say([{ key: `black-map:${sceneId}:${reason}:${times}`, text: line, channel: "room", kind: "notice", read: () => now.current }]);
  }, [announcer, sceneId, reason, times]);
  return inModal(
    <BlackMapBox
      // Another reason has other buttons, which stand where these did, so it comes up as a notice of its own and takes no press at first (components/Notice.tsx `float`).
      key={reason}
      reason={reason}
      words={words}
      compact={height < SHORT_LANDSCAPE_MAX}
      onFog={() => {
        ui.setTool("fog");
        // The tool works on the map, which a phone's sheet covers and a side panel stands beside.
        if (width < theme.layout.wideMinWidth) ui.closeSheets();
      }}
      onSettings={() => openAt(scope, ui, { panel: "scenes", section: "players", anchor: "scenes.players" })}
      onLeave={() => dismissBlack(scope, sceneId, reason)}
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
      <Notice float wraps moreIfCut compact={compact} action={compact ? [go, <span key="leave" style={ONE_LINE}>{leave}</span>] : undefined}>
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
