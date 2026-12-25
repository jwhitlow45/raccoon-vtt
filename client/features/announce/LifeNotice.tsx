import { useEffect, useLayoutEffect, useRef } from "react";
import { useStore } from "zustand";
import { barDockSlot } from "../../canvas/barDock.ts";
import { Button } from "../../components/Button.tsx";
import { Notice } from "../../components/Notice.tsx";
import { focusThere, nearestHome, pageHome } from "../../lib/opener.ts";
import { theme } from "../../lib/theme.ts";
import { useLasting } from "../../pages/lasting.ts";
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
 * `line` cuts it to one line on any screen, where a tool's options leave
 * the notices less than that (pages/noticesFit.ts).
 */
export function LifeNotice(props: { line?: boolean }) {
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
  const compact = short || slot !== null || rollAsked || props.line === true;
  const me = you?.role === "player" && preview === null ? you.memberId : null;
  useEffect(() => {
    if (me !== null) acks.load(roomId, me);
  }, [acks, roomId, me]);
  const okRefs = useRef(new Map<string, HTMLButtonElement>());
  const shown = me === null || confirmed === null ? [] : ownLives(confirmed, me).filter((l) => !acknowledged(keys, lifeCardId(l.characterId, l.life), lifeMark(l.lineId)));
  useLasting(shown.length > 0);
  /** The character whose OK has focus. A button taken off the page tells React no blur, so it still names one that was lost. */
  const held = useRef<string | null>(null);
  // Moving into or out of a sheet draws the notice anew, and its OK with it.
  useLayoutEffect(() => {
    const was = held.current === null ? undefined : okRefs.current.get(held.current);
    const lost = document.activeElement === null || document.activeElement === document.body;
    if (was?.isConnected && lost) focusThere(was);
  }, [slot]);
  if (shown.length === 0) return null;
  const ok = (life: OwnLife, button: HTMLElement) => {
    const at = shown.indexOf(life);
    acks.ok(lifeCardId(life.characterId, life.life), lifeMark(life.lineId));
    // The next notice's OK, else the home the notice stood in, the sheet's title, else the page's, the map. A notice that waits for room (pages/noticesFit.ts) has an OK that takes no focus.
    const others = [shown[at + 1], shown[at - 1]].flatMap((next) => (next && okRefs.current.get(next.characterId)) || []);
    if (!others.some(focusThere)) focusThere(nearestHome(button) ?? pageHome(button));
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
            // Two characters down show two notices, so each OK says whose it is.
            aria-label={`OK: ${words.lead}`}
            onFocus={() => {
              held.current = life.characterId;
            }}
            onBlur={() => {
              held.current = null;
            }}
            onClick={(e) => ok(life, e.currentTarget)}
          >
            OK
          </Button>
        );
        return (
          <div key={life.characterId} data-rvtt-life-notice={life.characterId} data-rvtt-notice-urgent={life.life === "dying" ? "" : undefined} style={{ pointerEvents: "auto", width: "100%", maxWidth: theme.layout.notice }}>
            {/* OK is the action in both forms, so it keeps its focus as the DM's roll request comes and goes. */}
            <Notice float wraps compact={compact} tone={life.life === "stable" ? "warning" : "danger"} lead={words.lead} action={button}>
              {words.rest}
            </Notice>
          </div>
        );
      })}
    </div>,
    slot,
  );
}
