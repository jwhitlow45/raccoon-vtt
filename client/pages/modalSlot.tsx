import { useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import { useStore } from "zustand";
import { createStore } from "zustand/vanilla";
import { NOTICE_ROOM } from "../components/Notice.tsx";
import { sheetNoticesRoom } from "../components/sheetCap.ts";
import { VISUALLY_HIDDEN } from "../lib/a11y.ts";
import { theme } from "../lib/theme.ts";
import { scopeSlot, useScoped } from "../state/scope.ts";

/*
 * Where the room's notices go while a sheet shows in the very short mode
 * (docs/design/design-v1-layout-hierarchy.md 4.2). That sheet is a modal dialog,
 * which makes everything outside it inert, so a notice over the map would
 * show and speak where no one can reach it. Each notice stays mounted
 * where it is, keeping its own state, and while the modal shows it renders
 * its output through a portal into its place here, inside the dialog:
 *
 * - Every notice under the sheet's header and above its body: "Viewing as
 *   Pat" first, then the connection banner, the DM's frame bar, a map
 *   layer that did not load, "Your turn" and the toasts. They push the
 *   body down rather than lie over it, so the body still scrolls every
 *   control into reach, and nothing in it covers them: on a 480 x 320
 *   phone at 130% two lasting notices covered the Log's Send, and the
 *   tracker's sticky round header covered "Your turn" and the toasts. The
 *   short ones take their room for the few seconds they show.
 * - The folded alerts' status region, visually hidden.
 *
 * A live region speaks what changes in it, not what it holds as it
 * appears, so one already showing moves with its text and is not spoken
 * again.
 *
 * An upright phone's sheet beside the map is no modal, but on a short phone
 * it reaches up to the room's lasting notices, which lay over its title, its
 * Close and its first controls. So those that stay until they are dealt with stand in it
 * the same way (D-261222-885). What passes in seconds keeps its place
 * over the map, clear of the sheet (toastPlacement.ts phoneToastRoom).
 */

export type ModalSlotName = "preview" | "connection" | "frame" | "quiet" | "turn" | "toasts" | "status";

const SHOWN: readonly ModalSlotName[] = ["preview", "connection", "frame", "quiet", "turn", "toasts"];

/** The places of notices that go by themselves within seconds. */
const PASSING: readonly ModalSlotName[] = ["turn", "toasts"];
/** Those, and the connection's, whose notice goes by itself too, once the room is back. */
const BRIEF: readonly ModalSlotName[] = [...PASSING, "connection"];
/** The places an upright sheet beside the map has. */
const LASTING: readonly ModalSlotName[] = ["preview", "connection", "frame", "quiet"];

type Slots = Readonly<Partial<Record<ModalSlotName, HTMLElement>>>;

/** Per Room page (state/scope.ts): a "view as a player" preview has its own room, and its own very short sheet. */
export const modalSlotsSlot = scopeSlot(() => createStore<{ slots: Slots }>(() => ({ slots: {} })));

/** This notice's place inside the sheet while one shows that has it, else null: render in place. */
export function useModalSlot(name: ModalSlotName): HTMLElement | null {
  return useStore(useScoped(modalSlotsSlot), (s) => s.slots[name] ?? null);
}

/**
 * The room the passing notices ("Your turn" and the toasts) take from the
 * very short sheet's body while they show: each one's height and the gap
 * it brings, the column's gap or the places' foot padding, which
 * globals.css keeps the same. A part that sizes itself from the body, such
 * as the round header (panels/TrackerPanel.tsx), adds it back, so a notice
 * of a few seconds never changes it. A notice that lasts keeps its room
 * taken. 0 outside the very short sheet.
 */
export function passingNoticesPx(inside: Element): number {
  return noticesPx(inside, PASSING);
}

/** The same with the connection's notice, for a part that stays where it is while the page connects again, such as the turn buttons under the order. */
export function briefNoticesPx(inside: Element): number {
  return noticesPx(inside, BRIEF);
}

function noticesPx(inside: Element, names: readonly ModalSlotName[]): number {
  const notices = inside.closest("dialog")?.querySelector("[data-rvtt-modal-notices]");
  if (!notices || notices.hasAttribute("data-rvtt-notices-wait")) return 0;
  const gap = parseFloat(getComputedStyle(notices).rowGap) || 0;
  let px = 0;
  for (const name of names) {
    const place = notices.querySelector<HTMLElement>(`[data-rvtt-modal-slot="${name}"]`);
    if (place && place.offsetHeight > 0) px += place.offsetHeight + gap;
  }
  return px;
}

/** Renders `node` in its place in the sheet while it has one, else where it stands. */
export function inModal(node: ReactNode, slot: HTMLElement | null): ReactNode {
  return slot ? createPortal(node, slot) : node;
}

const COLUMN: CSSProperties = { display: "flex", flexDirection: "column", alignItems: "center", gap: theme.space(2), width: "100%" };

/**
 * The places, under the header in the order above. They publish themselves
 * in a layout effect, so a notice moves in before the modal paints. Empty
 * places take no room (globals.css).
 *
 * `beside` is for an upright sheet beside the map: only the lasting
 * notices' places, in at most that many px, past which they scroll, so
 * two notices on a small phone leave the panel its body (sheetCap.ts
 * sheetNoticesCap). `rows` stands in for `cap` while one of them has its
 * buttons in a row of their own, which only the notice knows (globals.css).
 * One opened with More takes more yet, so its buttons show with its words.
 *
 * With the on-screen keyboard up (`keyboard`) and no room for a notice over
 * the field, they wait unseen, their words still on the page for a screen
 * reader, and show as it closes (sheetCap.ts sheetNoticesRoom). Nothing in
 * them takes focus meanwhile (globals.css), or Tab from the field would go
 * to a button nobody sees. `inert` would take the words too, and the
 * connection banner speaks in its own place here.
 */
export function ModalSlots(props: { beside?: { cap: number; rows: number }; keyboard: boolean }) {
  const store = useScoped(modalSlotsSlot);
  const refs = useRef<Partial<Record<ModalSlotName, HTMLElement | null>>>({});
  const modal = props.beside === undefined;
  const shown = modal ? SHOWN : LASTING;
  useLayoutEffect(() => {
    const names: readonly ModalSlotName[] = modal ? [...SHOWN, "status"] : LASTING;
    const found = names.map((name) => [name, refs.current[name]] as const);
    if (found.some(([, el]) => !el)) return;
    store.setState((s) => ({ slots: { ...s.slots, ...Object.fromEntries(found) } }));
    return () =>
      store.setState((s) => {
        const slots = { ...s.slots };
        for (const [name] of found) delete slots[name];
        return { slots };
      });
  }, [store, modal]);
  const column = useRef<HTMLDivElement>(null);
  const room = useRoomUnderHeader(column);
  const within = (beside: number | undefined) => sheetNoticesRoom({ room, beside: beside ?? null, keyboard: props.keyboard });
  const fit = within(props.beside?.cap);
  const rows = within(props.beside?.rows).cap;
  const place = (name: ModalSlotName) => (el: HTMLDivElement | null) => {
    refs.current[name] = el;
  };
  return (
    // Their edges are the body's own content's (components/Sheet.tsx BODY_PADDING). Only the sides inline: a padding shorthand here would beat globals.css's foot padding, which passingNoticesPx counts.
    <div
      ref={column}
      data-rvtt-modal-notices=""
      data-rvtt-notices-wait={fit.waits ? "" : undefined}
      style={{
        ...COLUMN,
        flex: "none",
        paddingInline: theme.space(4),
        // `overflow` as VISUALLY_HIDDEN sets it, never `overflowY`: as the wait ends React clears `overflow`, both ways, and leaves an `overflowY` that did not change unwritten.
        ...(fit.cap === null ? null : { [CAP]: `${fit.cap}px`, overflow: "auto" }),
        ...(rows === null ? null : { [CAP_ROWS]: `${rows}px` }),
        ...(fit.opened === null ? null : { [CAP_OPENED]: `${fit.opened}px`, [NOTICE_ROOM]: `${fit.opened - theme.space(2)}px` }),
        ...(fit.waits ? VISUALLY_HIDDEN : null),
      }}
    >
      {shown.map((name) => (
        <div key={name} ref={place(name)} data-rvtt-modal-slot={name} style={COLUMN} />
      ))}
      {modal ? <div ref={place("status")} data-rvtt-modal-slot="status" style={VISUALLY_HIDDEN} /> : null}
    </div>
  );
}

/** The most the places take, the most while a notice in them has a row of buttons, and the most while one is opened (globals.css reads all three). */
const CAP = "--rvtt-notices-cap";
const CAP_ROWS = "--rvtt-notices-rows";
const CAP_OPENED = "--rvtt-notices-cap-opened";

/** The px between the sheet's header and its foot, which the notices share with the body, or null until they are measured. */
function useRoomUnderHeader(column: RefObject<HTMLElement | null>): number | null {
  const [room, setRoom] = useState<number | null>(null);
  useLayoutEffect(() => {
    const section = column.current?.parentElement;
    const header = column.current?.previousElementSibling;
    if (!section || !(header instanceof HTMLElement)) return;
    const measure = () => setRoom(section.clientHeight - header.offsetHeight);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(section);
    observer.observe(header);
    return () => observer.disconnect();
  }, [column]);
  return room;
}
