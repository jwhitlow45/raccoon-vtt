import { useEffect, useRef } from "react";
import { useStore } from "zustand";
import { Button } from "../../components/Button.tsx";
import { Notice } from "../../components/Notice.tsx";
import { theme } from "../../lib/theme.ts";
import { focusMap, mapFocusSlot } from "../../pages/mapFocus.ts";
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
 * is open, so this box itself is no live region: it only shows. Inside the
 * very short sheet it stands in the sheet's notices, as the room's other
 * lasting notices do, and behind any other modal it waits on the page.
 */
export function LifeNotice() {
  const preview = usePreview();
  const confirmed = useRoomView((s) => s.confirmed ?? null) as View | null;
  const you = useRoomView((s) => s.you);
  const roomId = useRoomView((s) => s.roomId);
  const acks = useScoped(lifeAcksSlot);
  const keys = useStore(acks.store, (s) => s.keys);
  const slot = useModalSlot("quiet");
  const compact = useLayoutSize().height < SHORT_LANDSCAPE_MAX;
  const me = you?.role === "player" && preview === null ? you.memberId : null;
  useEffect(() => {
    if (me !== null) acks.load(roomId, me);
  }, [acks, roomId, me]);
  const okRefs = useRef(new Map<string, HTMLButtonElement>());
  const mapFocus = useScoped(mapFocusSlot);
  if (me === null || confirmed === null) return null;
  const shown = ownLives(confirmed, me).filter((l) => !acknowledged(keys, lifeCardId(l.characterId, l.life), lifeMark(l.lineId)));
  if (shown.length === 0) return null;
  const ok = (life: OwnLife, button: HTMLElement) => {
    const at = shown.indexOf(life);
    const next = shown[at + 1] ?? shown[at - 1];
    const dialog = button.closest("dialog");
    acks.ok(lifeCardId(life.characterId, life.life), lifeMark(life.lineId));
    // The next notice's OK, else the page's home: the open modal's own title, or the map's focus target.
    const nextOk = next ? okRefs.current.get(next.characterId) : undefined;
    if (nextOk?.isConnected) return nextOk.focus({ preventScroll: true });
    const home = dialog?.querySelector<HTMLElement>('h1[tabindex="-1"], h2[tabindex="-1"]');
    if (home) return home.focus({ preventScroll: true });
    focusMap(mapFocus);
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
        const text = (
          <>
            <strong>{words.lead}</strong> {words.rest}
          </>
        );
        return (
          <Notice
            key={life.characterId}
            float
            compact={compact}
            tone={life.life === "stable" ? "warning" : "danger"}
            action={compact ? button : undefined}
            style={{ pointerEvents: "auto", width: "100%", maxWidth: theme.layout.notice }}
          >
            {compact ? (
              <span data-rvtt-life-notice={life.characterId}>{text}</span>
            ) : (
              // The words and OK share a line where they fit, and OK goes under them where they do not, as at 200%.
              <div data-rvtt-life-notice={life.characterId} style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: theme.space(2) }}>
                <span style={{ flex: "1 1 14em", minWidth: 0 }}>{text}</span>
                {button}
              </div>
            )}
          </Notice>
        );
      })}
    </div>,
    slot,
  );
}
