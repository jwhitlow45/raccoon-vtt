import { copyText } from "../lib/clipboard.ts";
import { useShareOrigin } from "../lib/shareOrigin.ts";
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { useStore } from "zustand";
import { Icon, type IconName } from "../components/Icon.tsx";
import { Act, GoRow, Line, Part, Parts, RemoveStep } from "../components/kinds/index.ts";
import { usePressGuard } from "../components/rowsInPlace.ts";
import ThisDevice from "../features/device/ThisDevice.tsx";
import { forgetDmLink } from "../features/dm/newDmLink.ts";
import { NOT_IN_PREVIEW, usePreview } from "../features/dm/previewContext.ts";
import { PLAYER_GUIDE_PATH, QUICK_START_PATH } from "../features/guide/docs.ts";
import { GUIDE_PATH } from "../features/guide/guide.ts";
import { holdInPane } from "../features/encounters/holdInPane.ts";
import { keptEditsSlot, onDevice } from "../features/edits/kept.ts";
import { useUnsaved } from "../features/edits/Unsaved.tsx";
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
import { navigate } from "../lib/navigation.ts";
import { nearInScrollBox } from "../lib/reveal.ts";
import { formatRoomId } from "../lib/roomId.ts";
import { theme } from "../lib/theme.ts";
import { useScoped } from "../state/scope.ts";
import { leaveQuestion, losesMore, type Leaving } from "./leaveQuestion.ts";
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
  const kept = useScoped(keptEditsSlot);
  // Leave room asks once for what it would lose: a PDF upload under way on this device (docs/design/design-v1-pdf-handouts.md 4.1.6), and whatever the page's own reload waits for. Read at the press, since a field pressed out of has just let go of its text.
  const wouldLose = (): Leaving => {
    // The encounter has words of its own above.
    const holds = ui.reloadHolds().filter((h) => typeof h !== "object" || h.until !== ENCOUNTER_UNTIL);
    return { pdf, unsavedEncounter, room: store.getState(), kept: onDevice(kept), holds };
  };
  // The words as they were asked, so an upload that ends meanwhile does not take the question from under the finger.
  const [asking, setAsking] = useState<{ words: string; over: Leaving } | null>(null);
  // A page that opens takes the question with it: what is done there may add to what leaving loses.
  useLayoutEffect(() => {
    if (page !== null) setAsking(null);
  }, [page]);
  const nav = useRef<HTMLElement>(null);
  const question = useRef<HTMLDivElement>(null);
  const foot = useRef<HTMLDivElement>(null);
  const [hold] = useState(() => holdInPane(foot));
  const leaveRow = () => nav.current?.querySelector<HTMLElement>('[data-opener="menu-leave"]') ?? null;
  /** Asks this, or takes the question away, with Leave room staying where it stands on screen. */
  const turn = (next: typeof asking) => {
    const row = leaveRow();
    if (!row) return setAsking(next);
    hold.press(row, () => {
      setAsking(next);
      return true;
    });
  };
  const showQuestion = () => {
    question.current?.querySelector<HTMLElement>('[role="group"]')?.focus({ preventScroll: true });
    // Where the row stood too near the pane's head for the question above it, the row moves down after all.
    if (question.current) nearInScrollBox(question.current);
  };
  useLayoutEffect(() => {
    hold.settle();
    if (asking) showQuestion();
    else hold.letGo();
  }, [hold, asking]);
  useLayoutEffect(() => () => hold.unmount(), [hold]);
  // Around the whole Menu, since the lines above come down to where Stay stood.
  const guard = usePressGuard([asking === null ? "leave" : "asks"]);
  const shareOrigin = useShareOrigin();
  const playerLink = useDmPlayerLink(roomId, role === "dm" && preview === null, page === null);
  // "Copied" would vouch for a link the server has since replaced.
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
  /** Leaves, once the question has named what that would lose. `asked` is what it was put over, where its answer is Leave anyway. */
  const leave = (asked?: Leaving) => {
    const over = wouldLose();
    const words = asked && !losesMore(over, asked) ? null : leaveQuestion(over);
    if (words) return turn({ words, over });
    // A player who left the table is not buzzed for it (docs/design/design-v1-turn-alerts.md 4.9). Opening the room again with alerts on adds it back.
    if (role === "player") void forgetTurnAlerts(roomId);
    // The question before this said that the link is lost.
    forgetDmLink(roomId);
    navigate("/");
  };
  return (
    <nav ref={nav} {...guard} aria-label="Room menu">
      <Parts>
        <XCardButton over />
        <Part title="You">
          <GoRow line leading={lineIcon("device")} detail={"Size, theme, sounds,\u00a0shortcuts"} opener="menu-device" onClick={() => setPage("device")}>
            This device
          </GoRow>
        </Part>
        <Part title="This room">
          <Lines>
            {/* The link stands beside the ID it opens, and under it only where the two don't fit on a line. */}
            <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "space-between", alignItems: "center", columnGap: theme.space(3), paddingBottom: theme.space(1) }}>
              <div style={{ display: "grid", color: theme.color.textMuted, fontSize: theme.font.body14 }}>
                <span>
                  Room ID <strong style={{ fontFamily: theme.font.mono, color: theme.color.text }}>{formatRoomId(roomId)}</strong>
                </span>
                {/* Said before the tap: this link lets in whoever holds it. */}
                {share.withPassword ? <span style={{ fontSize: theme.font.small }}>The link holds the password</span> : null}
              </div>
              <Line>
                <Act quiet icon="copy" faces={COPY_FACES} onClick={() => void copyText(share.url).then((result) => setCopied(result === "copied"))}>
                  {copied ? "Copied" : share.label}
                </Act>
              </Line>
            </div>
            <UnsavedRow />
            <FloorRow />
            <ViewRow />
            <GoRow line leading={lineIcon("group")} detail={role === "dm" ? "Who is here, password, DM devices" : "Who is here"} opener="menu-members" onClick={() => setPage("members")}>
              Members
            </GoRow>
            {role === "dm" ? (
              <GoRow line leading={lineIcon("settings")} detail="Movement, HP, combat, backups" opener="menu-settings" onClick={() => setPage("settings")}>
                Room settings
              </GoRow>
            ) : null}
            {role === "dm" && !preview ? (
              <GoRow line leading={lineIcon("undo")} detail="Undo and redo of saved settings" onClick={() => ui.openHistory?.({ scope: "setup" })}>
                Setup history
              </GoRow>
            ) : null}
          </Lines>
        </Part>
        <Part title="Help">
          <Lines>
            {role === "dm" ? (
              <>
                <GoRow line out leading={lineIcon("guide")} detail="Your first game in five steps" onClick={() => openDoc(QUICK_START_PATH)}>
                  DM quick start
                </GoRow>
                <GoRow line out leading={lineIcon("guide")} detail="Every tool in full, with examples" onClick={() => openDoc(GUIDE_PATH)}>
                  DM guide
                </GoRow>
              </>
            ) : (
              <GoRow line out leading={lineIcon("guide")} detail="Your character, your turn and your rolls" onClick={() => openDoc(PLAYER_GUIDE_PATH)}>
                Player guide
              </GoRow>
            )}
            <GoRow line leading={lineIcon("about")} detail="Credits and licenses" opener="menu-about" onClick={() => setPage("about")}>
              About
            </GoRow>
          </Lines>
        </Part>
        <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: theme.space(2), paddingTop: theme.space(2), borderTop: `${theme.line.border}px solid ${theme.color.border}` }}>
          {/* Above the row, which stays under the finger (`turn`), so the question shows with both its buttons and a second tap finds neither. */}
          {asking ? (
            <div ref={question}>
              <RemoveStep about={asking.words} sign="door" lost={asking.words} leave="Stay" onLeave={() => turn(null)} onRemove={() => leave(asking.over)}>
                Leave anyway
              </RemoveStep>
            </div>
          ) : null}
          <GoRow
            line
            index
            leading={<Icon name="leave" style={{ color: preview ? theme.color.textDisabled : theme.color.textMuted }} />}
            detail="This device stays signed in"
            why={preview ? NOT_IN_PREVIEW : undefined}
            opener="menu-leave"
            // Once it has asked, only Leave anyway leaves: a press on the row again may be the second tap of a double tap.
            onClick={() => (asking ? showQuestion() : leave())}
          >
            Leave room
          </GoRow>
        </div>
      </Parts>
      {/* Room for the scroll that keeps Leave room still where the Menu is too short to scroll (features/encounters/holdStill.ts). Its height is set there, never by React. */}
      <div ref={foot} aria-hidden="true" />
    </nav>
  );
}

/** Opens a doc in a new tab, so the room stays connected and where it was. */
function openDoc(path: string): void {
  window.open(path, "_blank", "noopener");
}

/** Everything the copy button can say, so it keeps one width: a DM's label changes once the player link has loaded. */
const COPY_FACES = [
  { icon: "copy", words: "Copy player link" },
  { icon: "copy", words: "Copy join link" },
  { icon: "copy", words: "Copied" },
] as const;

/** Lines that stand on each other: each is as high as its tap area, so none needs a gap. */
function Lines(props: { children: ReactNode }) {
  return <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr)" }}>{props.children}</div>;
}

/** What a line is about. A list read by scanning is found by its icons (docs/design/design-v1-icons.md 10.2). */
function lineIcon(name: IconName) {
  return <Icon name={name} style={{ color: theme.color.textMuted }} />;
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

/** What was written on this device and the room does not hold, while there is any (features/edits/kept.ts). */
function UnsavedRow() {
  const { edits, show } = useUnsaved();
  const place = useRef<HTMLDivElement>(null);
  const any = edits.length > 0;
  const had = useRef(any);
  useEffect(() => {
    if (had.current && !any) {
      // The row goes as its dialog closes on the last one, so the focus goes where a subpage hands it.
      const active = document.activeElement;
      if (active === null || active === document.body) menuFallback(place.current)?.focus({ preventScroll: true });
    }
    had.current = any;
  }, [any]);
  return (
    <div ref={place} style={{ display: "contents" }}>
      {any ? (
        <GoRow line leading={lineIcon("notes")} detail={edits.length === 1 ? edits[0]!.name : `${edits.length} texts`} opener="menu-unsaved" onClick={show}>
          Unsaved writing
        </GoRow>
      ) : null}
    </div>
  );
}

/**
 * The View row, while a full top bar has folded its View button away (features/view/choice.ts viewFoldSlot, D-261026-12): it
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
          <GoRow
            line
            leading={lineIcon(choice.shown.kind === "isometric" ? "viewIsometric" : "viewTopDown")}
            keys={key ? { title: withKey("View", key), aria: key.aria } : undefined}
            detail={
              <>
                <ViewName kind={choice.shown.kind} /> on this device
              </>
            }
            onClick={() => setOpen(true)}
          >
            View
          </GoRow>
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
            <GoRow
              line
              leading={lineIcon("floors")}
              keys={keys.aria ? { title: FLOOR_ROW + floorKeys(keys.keys), aria: keys.aria } : undefined}
              detail={floorRowDetail(floor.floor?.name ?? floor.name, floor.name)}
              onClick={() => setOpen(true)}
            >
              {FLOOR_ROW}
            </GoRow>
          </div>
          {open ? <FloorsSheetDialog opener={opener} onClose={() => setOpen(false)} /> : null}
        </>
      ) : null}
    </div>
  );
}
