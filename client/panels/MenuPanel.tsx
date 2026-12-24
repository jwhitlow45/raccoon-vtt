import { unsavedChanges } from "../lib/chunkLoad.ts";
import { copyText } from "../lib/clipboard.ts";
import { useShareOrigin } from "../lib/shareOrigin.ts";
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { useStore } from "zustand";
import { Button } from "../components/Button.tsx";
import { Icon, type IconName } from "../components/Icon.tsx";
import { Row } from "../components/Row.tsx";
import { usePressGuard } from "../components/rowsInPlace.ts";
import ThisDevice, { deviceDetail } from "../features/device/ThisDevice.tsx";
import { usePreview } from "../features/dm/previewContext.ts";
import { GUIDE_PATH } from "../features/guide/guide.ts";
import { holdInPane } from "../features/encounters/holdInPane.ts";
import { ENCOUNTER_UNTIL, useUnsavedEncounter } from "../features/encounters/kept.ts";
import { useJobActive } from "../features/handouts/pdf/live.ts";
import { joinLinkToShare } from "../features/dm/shareLink.ts";
import FeaturesPage from "../features/modules/FeaturesPage.tsx";
import { useModule } from "../features/modules/Gate.tsx";
import { partMark } from "../features/modules/gate.ts";
import { XCardButton } from "../features/xcard/XCardButton.tsx";
import { usePanelHeader, type PanelProps } from "../features/panels.ts";
import { MENU_PAGES, pageAfter, useRouteRequest, type MenuPage } from "../features/search/route.ts";
import { floorFoldSlot, viewFoldSlot } from "../features/view/choice.ts";
import { FLOOR_ROOT_ATTR, FLOOR_ROOTS } from "../features/floors/ids.ts";
import { FloorsSheetDialog } from "../features/floors/FloorsMenu.tsx";
import { useFloorKeys } from "../features/floors/FloorButton.tsx";
import { useShownFloor } from "../features/floors/useFloors.ts";
import { FLOOR_ROW, floorKeys, floorRowDetail } from "../features/floors/words.ts";
import { useRoomViewChoice, ViewName, ViewSheetDialog } from "../features/view/ViewMenu.tsx";
import { api } from "../lib/api.ts";
import { fullscreenSupported } from "../lib/fullscreen.ts";
import { nearInScrollBox } from "../lib/reveal.ts";
import { navigate } from "../lib/navigation.ts";
import { formatRoomId } from "../lib/roomId.ts";
import { theme } from "../lib/theme.ts";
import { useScoped } from "../state/scope.ts";
import { leaveQuestion } from "./leaveQuestion.ts";
import { menuPageSlot, useMenuPageShown } from "./menuPage.ts";
import { useKeyHint, withKey } from "../state/shortcuts.ts";
import { useRoomStore, useRoomUi, useRoomView } from "../state/view.ts";
import AboutPanel from "./AboutPanel.tsx";
import MembersPanel from "./MembersPanel.tsx";
import SettingsPanel from "./SettingsPanel.tsx";
import { forgetTurnAlerts } from "../features/turnAlerts/status.ts";

/** Each page, its title and the page its Back goes to: the Menu, or This device for Features, its own subpage (docs/design/design-v1-features.md 5). */
const PAGES: Record<MenuPage, { title: string; back?: MenuPage; Component: (props: PanelProps) => ReactNode }> = {
  members: { title: "Members", Component: MembersPanel },
  settings: { title: "Room settings", Component: SettingsPanel },
  about: { title: "About", Component: AboutPanel },
  device: { title: "This device", Component: ThisDevice },
  features: { title: "Features", back: "device", Component: FeaturesPage },
};

/** The pages a player's Menu holds. */
const PLAYER_PAGES = MENU_PAGES.filter((p) => p !== "settings");

/**
 * The room menu: the things a table needs now and then, not every turn.
 * One toolbar button opens it, so the phone toolbar keeps room for the
 * panels used in play. Members, settings and about are panels of their own
 * and open inside it as its subpages: the sheet or side panel around it
 * titles its header with the page and puts "Back to Menu" there
 * (usePanelHeader), so the body holds only the page itself.
 */
export default function MenuPanel(props: PanelProps) {
  const role = useRoomView((s) => s.you?.role ?? "player");
  const roomId = useRoomView((s) => s.roomId);
  const preview = usePreview();
  const ui = useRoomUi();
  // For the Room page rather than this panel, so This device stays open as a change of size moves the Menu between the side panel and a sheet.
  const pages = useScoped(menuPageSlot);
  const page = useMenuPageShown(pages);
  const setPage = pages.setPage;
  const [copied, setCopied] = useState(false);
  const pdf = useJobActive();
  const unsavedEncounter = useUnsavedEncounter();
  const store = useRoomStore();
  // Leave room asks once for what it would lose: a PDF upload under way on this device (docs/design/design-v1-pdf-handouts.md 4.1.6), and whatever the page's own reload waits for. Read at the press, since a field pressed out of has just let go of its text.
  const wouldAsk = () => {
    const s = store.getState();
    // The encounter has words of its own above.
    const holds = ui.reloadHolds().filter((h) => typeof h !== "object" || h.until !== ENCOUNTER_UNTIL);
    // With the connection open, each change is with the server or on its way there.
    return leaveQuestion({ pdf, unsavedEncounter, unsent: s.connection === "open" ? 0 : unsavedChanges(s), holds });
  };
  // The words as they were asked, so an upload that ends meanwhile does not take the question from under the finger.
  const [asking, setAsking] = useState<string | null>(null);
  const nav = useRef<HTMLElement>(null);
  const group = useRef<HTMLDivElement>(null);
  const question = useRef<HTMLParagraphElement>(null);
  const foot = useRef<HTMLDivElement>(null);
  const [hold] = useState(() => holdInPane(foot));
  const leaveRow = () => nav.current?.querySelector<HTMLElement>('[data-opener="menu-leave"]') ?? null;
  /** Asks with these words, or takes the question away, with Leave room staying where it stands on screen. */
  const turn = (words: string | null) => {
    const row = leaveRow();
    if (!row) return setAsking(words);
    hold.press(row, () => {
      setAsking(words);
      return true;
    });
  };
  const showQuestion = () => {
    question.current?.focus({ preventScroll: true });
    // Where the row stood too near the pane's head for the question above it, the row moves down after all.
    if (group.current) nearInScrollBox(group.current);
  };
  useLayoutEffect(() => {
    hold.settle();
    if (asking) showQuestion();
    else hold.letGo();
  }, [hold, asking]);
  useLayoutEffect(() => () => hold.unmount(), [hold]);
  // Around the whole Menu, since the rows above come down to where Stay stood.
  const guard = usePressGuard([asking === null ? "leave" : "asks"]);
  const shareOrigin = useShareOrigin();
  const playerLink = useDmPlayerLink(roomId, role === "dm" && preview === null, page === null);
  // "Copied, with the password" would vouch for a link the server has since replaced.
  useEffect(() => setCopied(false), [playerLink]);
  // The search's route turns the page (features/search/route.ts). Room settings is a DM's alone, so a player's route never reaches it.
  useRouteRequest("menu", (request) => setPage((shown) => pageAfter(request, role === "dm" ? MENU_PAGES : PLAYER_PAGES, shown)));
  // The page's id is the route's name for it, which Room reads to land the route once the page shows. Features' Back goes to This device, whose header it names.
  const back = page ? PAGES[page].back : undefined;
  usePanelHeader(page ? { title: PAGES[page].title, parent: back ? PAGES[back].title : "Menu", id: page, onBack: () => setPage(back ?? null) } : null);

  if (page === "device") return <ThisDevice {...props} onFeatures={() => setPage("features")} keptFocus={pages} />;
  if (page) {
    const { Component } = PAGES[page];
    return <Component {...props} />;
  }

  const share = joinLinkToShare({ roomId, origin: shareOrigin, playerLink });
  // A player who left the table is not buzzed for it (docs/design/design-v1-turn-alerts.md 4.9). Opening the room again with alerts on adds it back.
  const leave = () => {
    if (role === "player") void forgetTurnAlerts(roomId);
    navigate("/");
  };
  return (
    <nav ref={nav} {...guard} aria-label="Room menu" style={{ display: "grid", gap: theme.space(2) }}>
      <XCardButton />
      <div style={{ display: "flex", alignItems: "center", gap: theme.space(2), flexWrap: "wrap", paddingBottom: theme.space(1) }}>
        <span style={{ color: theme.color.textMuted, fontSize: theme.font.body14 }}>
          Room ID <strong style={{ fontFamily: theme.font.mono, color: theme.color.text }}>{formatRoomId(roomId)}</strong>
        </span>
        {/* It copies in place rather than going anywhere, so it is a quiet button with the copy icon, not accent text that reads as a link. */}
        <Button
          variant="quiet"
          size="sm"
          icon="copy"
          onClick={() => {
            void copyText(share.url).then((result) => setCopied(result === "copied"));
          }}
        >
          {copied ? (share.withPassword ? "Copied, with the password" : "Copied") : share.label}
        </Button>
      </div>
      <FloorRow />
      <ViewRow />
      {role === "dm" && !preview ? <MenuItem icon="undo" title="Setup history" detail="Undo or redo your saved definitions and configuration." onClick={() => ui.openHistory?.({ scope: "setup" })} /> : null}
      <MenuItem icon="group" title="Members" detail={role === "dm" ? "Who is here, kicking, the player password and DM devices." : "Who is here and who is online."} page="members" onClick={() => setPage("members")} />
      {role === "dm" ? <MenuItem icon="settings" title="Room settings" detail="Movement, HP, combat, distance and backups." page="settings" onClick={() => setPage("settings")} /> : null}
      <MenuItem
        icon="device"
        title="This device"
        // A no-break space holds "sheet handle" together, so at 390 px and 130% "handle." never wraps onto a line alone.
        detail={deviceDetail(fullscreenSupported())}
        page="device"
        onClick={() => setPage("device")}
      />
      <MenuItem
        icon="guide"
        title="DM guide"
        detail={
          role === "dm"
            ? "How to build maps and run fights, step by step, with examples. Opens in a new tab."
            : "How the DM builds maps and runs fights, and what each tool does. Opens in a new tab."
        }
        // A new tab, so the room stays connected and where it was.
        onClick={() => window.open(GUIDE_PATH, "_blank", "noopener")}
      />
      <MenuItem icon="about" title="About" detail="Credits, licenses and the SRD notice." page="about" onClick={() => setPage("about")} />
      {/* Above the row, which stays under the finger (`turn`), so the question shows with both its buttons and a second tap finds neither. */}
      {asking ? (
        <div ref={group} role="group" aria-label="Leave the room" style={{ display: "grid", gap: theme.space(2), padding: `0 ${theme.space(1)}px` }}>
          <p ref={question} tabIndex={-1} style={{ margin: 0, fontSize: theme.font.body14 }}>
            {asking}
          </p>
          <div style={{ display: "flex", gap: theme.space(2), flexWrap: "wrap" }}>
            <Button variant="danger" size="sm" onClick={leave}>
              Leave anyway
            </Button>
            <Button
              size="sm"
              onClick={() => {
                // Stay takes the question away, so focus goes back to Leave room rather than to the page.
                leaveRow()?.focus({ preventScroll: true });
                turn(null);
              }}
            >
              Stay
            </Button>
          </div>
        </div>
      ) : null}
      <MenuItem
        icon="leave"
        title="Leave room"
        detail={
          preview
            ? "Not available while viewing as a player."
            : "Back to the Home page. This device stays signed in, so you can come back without the password."
        }
        disabled={preview !== null}
        opener="menu-leave"
        // Once it has asked, only Leave anyway leaves: a press on the row again may be the second tap of a double tap.
        onClick={() => {
          if (asking) return showQuestion();
          const words = wouldAsk();
          if (words) turn(words);
          else leave();
        }}
      />
      {/* Room for the scroll that keeps Leave room still where the Menu is too short to scroll (features/encounters/holdStill.ts). Its height is set there, never by React. */}
      <div ref={foot} aria-hidden="true" style={{ marginTop: -theme.space(2) }} />
    </nav>
  );
}

/**
 * The player link, fetched when a DM's menu page shows rather than on the
 * tap: Safari only lets a page write the clipboard straight from the tap,
 * not after a request finishes. Null for players, while it loads, and when
 * the server holds no password it can show, so the plain room link is
 * copied.
 *
 * The menu stays open while the DM changes the password on its Members
 * page, and another DM device can change it at any time, so a link fetched
 * once would copy a password that no longer works. It is fetched again
 * each time the menu's own page shows, on the server's `access` signal, and
 * after a reconnect, when a signal may have been missed (accessVersion).
 */
function useDmPlayerLink(roomId: string, dm: boolean, shown: boolean): string | null {
  const accessVersion = useRoomView((s) => s.accessVersion);
  const [link, setLink] = useState<string | null>(null);
  useEffect(() => {
    setLink(null);
    if (!dm || !shown) return;
    let live = true;
    api.getPlayerLink(roomId).then(
      (res) => live && setLink(res.playerLink),
      () => {},
    );
    return () => {
      live = false;
    };
  }, [roomId, dm, shown, accessVersion]);
  return link;
}

/**
 * Where focus goes when the Menu loses the control that held it: a phone
 * sheet's title, or in the side panel, which draws no title, the tab or the
 * split bar's name that labels the pane (pages/Room.tsx SidePane). The wide
 * bar folds View into the Menu too, and there the Menu is no <dialog>.
 */
function menuFallback(place: HTMLElement | null): HTMLElement | null {
  const sheet = place?.closest("dialog");
  if (sheet) return sheet.querySelector<HTMLElement>("h1, h2, h3");
  const pane = place?.closest('[role="tabpanel"][aria-labelledby], [role="group"][aria-labelledby]');
  const label = pane?.getAttribute("aria-labelledby");
  return label ? document.getElementById(label) : null;
}

/**
 * The View row, while the narrowest phone's top bar has folded its View
 * button away (features/view/choice.ts viewFoldSlot, D-261026-12): it
 * opens the same View sheet the button does, over the menu. Its place
 * stays in the menu, empty while the bar holds the button, so the menu's
 * sheet can still be found from it once the row is gone.
 */
function ViewRow() {
  // The row is Isometric view's: hidden on this device, the map stays top-down and there is nothing to pick (docs/design/design-v1-features.md 3).
  const iso = useModule("isometric");
  const folded = useStore(useScoped(viewFoldSlot), (s) => s.folded) && iso;
  const choice = useRoomViewChoice();
  // I, which switches the view from anywhere in the room, as the top bar's View button names it where the row stands in for it.
  const key = useKeyHint("view");
  const [open, setOpen] = useState(false);
  const place = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (folded || !open) return;
    // A widening that unfolds the row closes its sheet for good, so a narrowing after never opens it unasked (ISO5-ASTRA-04).
    setOpen(false);
    // Focus was in that sheet, and the row it would go back to is gone with it, so it goes where a panel's subpage hands it when its title is gone (features/panels.ts useSubpageFocus).
    const active = document.activeElement;
    const target = menuFallback(place.current);
    if (target && (active === null || active === document.body)) target.focus({ preventScroll: true });
  }, [folded, open]);
  return (
    <div ref={place} style={{ display: "contents" }}>
      {folded ? (
        <div {...partMark("isometric")} style={{ display: "contents" }}>
          <MenuItem
            icon={choice.shown.kind === "isometric" ? "viewIsometric" : "viewTopDown"}
            title="View"
            keys={key ? { title: withKey("View", key), aria: key.aria } : undefined}
            detail={
              <>
                Showing <ViewName kind={choice.shown.kind} /> on this device. Follow the scene, <ViewName kind="topDown" /> or Isometric, and turning the map.
              </>
            }
            onClick={() => setOpen(true)}
          />
          {open ? <ViewSheetDialog choice={choice} onClose={() => setOpen(false)} /> : null}
        </div>
      ) : null}
    </div>
  );
}

/**
 * The Floor row (docs/design/design-v1-floors.md 18.6, D-261107-215), above
 * View, while the top bar folded its Floor button with View: it opens the
 * same Floors sheet, over the menu, and focus comes back to it when that
 * closes. Its place stays, empty while the bar holds the button, as View's.
 */
function FloorRow() {
  const folded = useStore(useScoped(floorFoldSlot), (s) => s.folded);
  const floor = useShownFloor();
  const keys = useFloorKeys();
  const [open, setOpen] = useState(false);
  const place = useRef<HTMLDivElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  useEffect(() => {
    if (folded || !open) return;
    // A widening that unfolds the row closes its sheet, as View's does, with focus where a subpage hands it.
    setOpen(false);
    const active = document.activeElement;
    const target = menuFallback(place.current);
    if (target && (active === null || active === document.body)) target.focus({ preventScroll: true });
  }, [folded, open]);
  const shown = folded && floor !== null;
  return (
    <div ref={place} style={{ display: "contents" }}>
      {shown ? (
        <>
          <div
            {...{ [FLOOR_ROOT_ATTR]: FLOOR_ROOTS.menuRow }}
            ref={(el) => void (opener.current = el?.querySelector<HTMLElement>("button") ?? null)}
            style={{ display: "grid" }}
          >
            <MenuItem
              icon="floors"
              title={FLOOR_ROW}
              keys={keys.aria ? { title: FLOOR_ROW + floorKeys(keys.keys), aria: keys.aria } : undefined}
              detail={floorRowDetail(floor.floor?.name ?? floor.name, floor.name)}
              onClick={() => setOpen(true)}
            />
          </div>
          {open ? <FloorsSheetDialog opener={opener} onClose={() => setOpen(false)} /> : null}
        </>
      ) : null}
    </div>
  );
}

/**
 * A menu item as a card row (docs/design/design-v1-visual.md 2.3). Its detail
 * wraps rather than ending in an ellipsis, since it is the only place that
 * says what the page holds. One that opens a page of the menu ends in a
 * chevron and carries the page's key for Back to find it by
 * (features/panels.ts useSubpageFocus), and Leave room, which leaves, does
 * neither.
 */
function MenuItem(props: { icon: IconName; title: string; detail: ReactNode; page?: MenuPage; opener?: string; disabled?: boolean; keys?: { title: string; aria: string }; onClick(): void }) {
  return (
    <Row
      // Before the words, so a list read by scanning is found by its icons (docs/design/design-v1-icons.md 10.2).
      leading={<Icon name={props.icon} style={{ color: props.disabled ? theme.color.textDisabled : theme.color.textMuted }} />}
      title={props.title}
      detail={<span style={{ whiteSpace: "normal" }}>{props.detail}</span>}
      trailing={props.page ? <Icon name="chevronRight" style={{ color: theme.color.textMuted }} /> : undefined}
      opener={props.page ? `menu-${props.page}` : props.opener}
      disabled={props.disabled}
      keys={props.keys}
      onClick={props.onClick}
    />
  );
}
