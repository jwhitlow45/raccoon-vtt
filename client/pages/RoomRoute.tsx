import { Suspense, useCallback, useEffect, useState } from "react";
import { Card, ErrorText, Page } from "../components/Field.tsx";
import { ActionRow, Main } from "../components/kinds/index.ts";
import { LoadBoundary, LoadFailureNotice } from "../components/LoadBoundary.tsx";
import { Loading } from "../components/Loading.tsx";
import { chromeZoom } from "../features/device/layout.ts";
import { useUiScale } from "../features/device/settings.ts";
import { lookAtDmLinks } from "../features/dm/newDmLink.ts";
import { forgetKeptEdits } from "../features/edits/device.ts";
import { api, ApiError, type JoinMode, type Me } from "../lib/api.ts";
import { rememberRoom } from "../lib/knownRooms.ts";
import { navigate, replaceUrl } from "../lib/navigation.ts";
import { dropPlace } from "../lib/place.ts";
import { dropLinkPassword, type LinkPassword } from "../lib/playerLink.ts";
import { retryableLazy } from "../lib/retryableLazy.ts";
import { formatRoomId, roomPath } from "../lib/roomId.ts";
import { theme } from "../lib/theme.ts";
import { hasMember } from "./askToJoin.ts";
import { HomeHeader } from "./Home.tsx";
import { Join } from "./Join.tsx";

// The room pulls in Konva, so it loads only when someone enters a room, and
// the Home and Join pages stay small (design section 14.1). Its load can
// fail offline or after a redeploy, and then says so instead of a blank page.
const LiveRoom = retryableLazy(() => import("./LiveRoom.tsx"));

type State =
  | { kind: "checking" }
  | { kind: "join"; roomName: string; joinMode: JoinMode }
  /** `roomName` is known from GET /me, or from the join page that came before. */
  | { kind: "room"; me: Me; roomName: string }
  /** The open room was answered as another member: the page is about to load anew. */
  | { kind: "other" }
  | { kind: "missing" }
  | { kind: "error"; message: string };

/** What this tab keeps under the room alone, such as a spell's question on its way, was the first member's. */
function dropTabDrafts(roomId: string): void {
  try {
    for (const key of Object.keys(sessionStorage)) if (key.startsWith("rvtt.") && key.endsWith(`.${roomId}`)) sessionStorage.removeItem(key);
  } catch {
    // Storage is blocked, so nothing was kept.
  }
}

/**
 * `/r/:roomId`. A device that already holds a grant goes straight in, since
 * rejoining never asks for the password again (features section 1). Any
 * other device gets the join page.
 *
 * A player link's password is taken from the store once, when this page
 * opens, and kept here for the join page. A device that goes straight in
 * never uses it. Either way it is not offered again, so coming back to the
 * room later never sends an old link's password on its own.
 */
export function RoomRoute(props: { roomId: string; link: LinkPassword | null }) {
  const { roomId } = props;
  const [state, setState] = useState<State>({ kind: "checking" });
  const [attempt, setAttempt] = useState(0);
  const [link] = useState(props.link);
  const uiScale = useUiScale();

  useEffect(() => {
    if (link) dropLinkPassword(link.seq);
  }, [link]);

  // Shared links may spell the ID loosely (lowercase, no hyphen). Show the
  // canonical form, which is also what people read out.
  useEffect(() => {
    if (location.pathname !== roomPath(roomId)) replaceUrl(roomPath(roomId) + location.search);
  }, [roomId]);

  useEffect(() => {
    let cancelled = false;
    const settle = (next: State) => {
      if (!cancelled) setState(next);
    };
    (async () => {
      try {
        const me = await api.getMe(roomId);
        // A grant without its member (data from before members were written first) is not a way in.
        if (!hasMember(me)) throw new ApiError(404, "Not found.", "member_not_found", null);
        settle({ kind: "room", me, roomName: me.roomName ?? "" });
      } catch (err) {
        if (!(err instanceof ApiError) || ![401, 403, 404].includes(err.status)) throw err;
        // Signed out while the page was closed: what was written from that seat goes with it.
        forgetKeptEdits(roomId);
        // And where that seat was, since whoever joins anew here can be the same member.
        dropPlace(roomId);
        // So does a DM link this tab still keeps for it, which has no page here to be saved on.
        lookAtDmLinks();
        try {
          const info = await api.getRoom(roomId);
          settle({ kind: "join", roomName: info.name, joinMode: info.joinMode });
        } catch (inner) {
          if (inner instanceof ApiError && inner.status === 404) settle({ kind: "missing" });
          else throw inner;
        }
      }
    })().catch((err: unknown) => settle({ kind: "error", message: err instanceof Error ? err.message : "Something went wrong." }));
    return () => {
      cancelled = true;
    };
  }, [roomId, attempt]);

  /*
   * The whole page loads anew, not only the room: lists of images, a player
   * link and more live in the page's memory and are the first member's. It
   * waits until the room is gone from the page, whose upload would ask
   * whether to leave.
   */
  const otherMember = useCallback(() => setState({ kind: "other" }), []);
  useEffect(() => {
    if (state.kind !== "other") return;
    dropTabDrafts(roomId);
    location.assign(roomPath(roomId));
  }, [state.kind, roomId]);

  // A refusal that shows the DM changed how new players join: read it again and show that mode's cards.
  function refreshMode() {
    api.getRoom(roomId).then(
      (info) => setState((now) => (now.kind === "join" ? { ...now, joinMode: info.joinMode } : now)),
      () => undefined,
    );
  }

  // The Home page lists the rooms this device has been in (UP-7).
  const entered = state.kind === "room" ? state : null;
  useEffect(() => {
    if (entered) rememberRoom({ roomId, name: entered.roomName, me: entered.me });
  }, [entered, roomId]);

  switch (state.kind) {
    case "checking":
    case "other":
      return <Page><p style={{ color: theme.color.textMuted }}>Opening room {formatRoomId(roomId)}…</p></Page>;
    case "join":
      return (
        <Join
          roomId={roomId}
          roomName={state.roomName}
          joinMode={state.joinMode}
          onRefreshMode={refreshMode}
          link={link}
          onJoined={(me) => setState({ kind: "room", me, roomName: state.roomName })}
        />
      );
    case "room":
      return (
        <LoadBoundary
          fallback={(f) => (
            <Page>
              <HomeHeader />
              <Card>
                <LoadFailureNotice {...f} subject="The room" />
              </Card>
            </Page>
          )}
        >
          {/*
           * The room's code is the largest download (Konva and the map),
           * seconds on a slow phone. Its wait sits on the page color, as the
           * boot text before it and the room after it do, so opening a room
           * does not flash black between them.
           */}
          <Suspense
            fallback={
              <div style={{ position: "fixed", inset: 0, background: theme.color.bg, display: "grid", placeItems: "center" }}>
                {/* At the size the pages before it and the room after it show. */}
                <Loading text="Opening the room…" style={chromeZoom(uiScale)} />
              </div>
            }
          >
            <LiveRoom roomId={roomId} me={state.me} onOtherMember={otherMember} />
          </Suspense>
        </LoadBoundary>
      );
    case "missing":
      return (
        <Page>
          <HomeHeader />
          <Card title="No such room">
            <p style={{ margin: 0 }}>
              There is no room {formatRoomId(roomId)}. Check the ID with your DM.
            </p>
            <ActionRow main={<Main onClick={() => navigate("/")}>Home</Main>} />
          </Card>
        </Page>
      );
    case "error":
      return (
        <Page>
          <HomeHeader />
          <Card>
            <ErrorText>{state.message}</ErrorText>
            <ActionRow
              main={
                <Main
                  onClick={() => {
                    setState({ kind: "checking" });
                    setAttempt((n) => n + 1);
                  }}
                >
                  Try again
                </Main>
              }
            />
          </Card>
        </Page>
      );
  }
}
