import { useEffect, useRef } from "react";
import { useStore } from "zustand";
import { barDockSlot } from "../../canvas/barDock.ts";
import { Button } from "../../components/Button.tsx";
import { Notice } from "../../components/Notice.tsx";
import { focusThere, nearestHome, pageHome } from "../../lib/opener.ts";
import { theme } from "../../lib/theme.ts";
import { inModal, useModalSlot } from "../../pages/modalSlot.tsx";
import { useScoped } from "../../state/scope.ts";
import { useRoomView } from "../../state/view.ts";
import { usePreview } from "../dm/previewContext.ts";
import { SHORT_LANDSCAPE_MAX } from "../encounter/band.ts";
import { useLayoutSize } from "../device/layout.ts";
import { acknowledged, lifeAcksSlot, lifeCardId, lifeMark } from "./lifeAcks.ts";
import { ownLives, type OwnLife, type View } from "./readers.ts";
import { noticeWords } from "./words.ts";

/**
 * FE-10: the lasting notice for a player whose own character is dying,
 * stable or dead, until OK or until its life changes. It reads confirmed
 * state, never a pending op's guess. Its words are spoken once per fall by
 * the announcer's alert voice (useAnnouncer.ts), from inside whatever modal
 * is open, so this box itself is no live region: it only shows. Inside a
 * phone's sheet, upright or very short, it stands in the sheet's notices, as
 * the room's other lasting notices do, cut short so the panel keeps its
 * body (D-261222-885). Behind any other modal it waits on the page.
 */
export function LifeNotice() {
  const preview = usePreview();
  const confirmed = useRoomView((s) => s.confirmed ?? null) as View | null;
  const you = useRoomView((s) => s.you);
  const roomId = useRoomView((s) => s.roomId);
  const acks = useScoped(lifeAcksSlot);
  const keys = useStore(acks.store, (s) => s.keys);
  const slot = useModalSlot("quiet");
  const short = useLayoutSize().height < SHORT_LANDSCAPE_MAX;
  // The DM's roll request stands at a small phone's foot and needs the room under the notice.
  const rollAsked = useStore(useScoped(barDockSlot), (s) => s.cardAt !== null);
  const compact = short || slot !== null || rollAsked;
  const me = you?.role === "player" && preview === null ? you.memberId : null;
  useEffect(() => {
    if (me !== null) acks.load(roomId, me);
  }, [acks, roomId, me]);
  const okRefs = useRef(new Map<string, HTMLButtonElement>());
  if (me === null || confirmed === null) return null;
  const shown = ownLives(confirmed, me).filter((l) => !acknowledged(keys, lifeCardId(l.characterId, l.life), lifeMark(l.lineId)));
  if (shown.length === 0) return null;
  const ok = (life: OwnLife, button: HTMLElement) => {
    const at = shown.indexOf(life);
    const next = shown[at + 1] ?? shown[at - 1];
    acks.ok(lifeCardId(life.characterId, life.life), lifeMark(life.lineId));
    // The next notice's OK, else the home the notice stood in, the sheet's title, else the page's, the map.
    const nextOk = next ? okRefs.current.get(next.characterId) : undefined;
    focusThere(nextOk?.isConnected ? nextOk : (nearestHome(button) ?? pageHome(button)));
  };
  return inModal(
    <div data-rvtt-life-notices="" style={{ display: "flex", flexDirection: "column", gap: theme.space(2), width: "100%", alignItems: "center" }}>
      {shown.map((life) => {
        const words = noticeWords(life.name, life.life, life.row);
        const button = (
          <Button
            ref={(el: HTMLButtonElement | null) => {
              if (el) okRefs.current.set(life.characterId, el);
              else okRefs.current.delete(life.characterId);
            }}
            size="sm"
            onClick={(e) => ok(life, e.currentTarget)}
          >
            OK
          </Button>
        );
        return (
          <div key={life.characterId} data-rvtt-life-notice={life.characterId} style={{ pointerEvents: "auto", width: "100%", maxWidth: theme.layout.notice }}>
            <Notice float compact={compact} tone={life.life === "stable" ? "warning" : "danger"} lead={compact ? words.lead : undefined} action={compact ? button : undefined}>
              {compact ? (
                words.rest
              ) : (
                // The words and OK share a line where they fit, and OK goes under them where they do not, as at 200%.
                <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: theme.space(2) }}>
                  <span style={{ flex: "1 1 14em", minWidth: 0 }}>
                    <strong>{words.lead}</strong> {words.rest}
                  </span>
                  {button}
                </div>
              )}
            </Notice>
          </div>
        );
      })}
    </div>,
    slot,
  );
}
