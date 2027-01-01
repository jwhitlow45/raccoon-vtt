import { Suspense, useEffect, useState, useSyncExternalStore } from "react";
import { Card, Page } from "./components/Field.tsx";
import { ActionRow, Main } from "./components/kinds/index.ts";
import { LoadBoundary, LoadFailureNotice } from "./components/LoadBoundary.tsx";
import { Loading } from "./components/Loading.tsx";
import { StatusBand } from "./components/StatusBand.tsx";
import { DisplayHold } from "./features/display/DisplayHold.tsx";
import { heldClaim, mentionsClaim, parseFragment, type ClaimTarget } from "./lib/links.ts";
import { navigate, useLocation } from "./lib/navigation.ts";
import { linkState, subscribeLinkState } from "./lib/playerLink.ts";
import { retryableLazy } from "./lib/retryableLazy.ts";
import { roomPath } from "./lib/roomId.ts";
import { parseRoute } from "./lib/router.ts";
import { Claim } from "./pages/Claim.tsx";
import { Home, HomeHeader } from "./pages/Home.tsx";
import { RoomRoute } from "./pages/RoomRoute.tsx";

// Development only. In a production build import.meta.env.DEV is the
// constant false, so this branch and the fixture behind it are dropped.
const DevRoom = import.meta.env.DEV ? retryableLazy(() => import("./dev/DevRoom.tsx")) : null;
const Kit = import.meta.env.DEV ? retryableLazy(() => import("./dev/Kit.tsx")) : null;
// A table display's pages load only on the device that opens them (features/display).
const DisplayPages = retryableLazy(() => import("./features/display/DisplayPages.tsx"));
// A chunk of its own, which no room ever loads (docs/design/design-v1-dm-tools.md 3.18).
const Admin = retryableLazy(() => import("./pages/Admin.tsx"));
// The guide and its screenshots load only for a reader who opens it.
const DmGuide = retryableLazy(() => import("./pages/DmGuide.tsx"));
// Both short docs are one small page, which loads without the guide's text and its list of screenshots.
const StartGuide = retryableLazy(() => import("./pages/StartGuide.tsx"));
// The Docs page is a short list, but it sits beside the guide it links to.
const Docs = retryableLazy(() => import("./pages/Docs.tsx"));

/**
 * The router (design section 14.1): `/` is Home, `/r/:roomId` is the join
 * page or the room. A `#dm=` or `#invite=` fragment on a room path is a
 * claim. The claim is kept in state rather than read from the URL on every
 * render, because the claim removes the secret from the URL while its page
 * is still showing. It is held only while its room is the page (heldClaim)
 * and nobody went Back or Forward.
 *
 * A player link's `#pw=` is gone from the URL before this renders
 * (main.tsx), and waits in lib/playerLink.ts for the room's page. Each new
 * link starts that page over, so a link opened into a join page that is
 * already showing is used too.
 *
 * The iPhone home-screen app's status band (components/StatusBand.tsx)
 * stands over every page.
 */
export function App() {
  return (
    <>
      <StatusBand />
      <Routes />
    </>
  );
}

function Routes() {
  const { pathname, hash } = useLocation();
  const link = useSyncExternalStore(subscribeLinkState, linkState);
  const route = parseRoute(pathname, { dev: import.meta.env.DEV });
  const [held, setClaim] = useState<ClaimTarget | null>(null);
  const claim = heldClaim(held, route.name === "room" ? route.roomId : null, parseFragment(hash));
  if (claim !== held) setClaim(claim);
  // Back and Forward leave the claim page, also for the same room's own page under it, whose address reads the same once the secret is gone. A link in the new address is claimed afresh.
  useEffect(() => {
    const left = () => setClaim(null);
    window.addEventListener("popstate", left);
    return () => window.removeEventListener("popstate", left);
  }, []);

  switch (route.name) {
    case "home":
      return <Home />;
    case "room":
      if (!route.roomId) return <NotFound message="That room ID does not look right. Room IDs look like K7QH-2MXA." />;
      if (claim) {
        return (
          <Claim key={claim.fragment.secret} roomId={claim.roomId} fragment={claim.fragment} onDone={() => setClaim(null)} />
        );
      }
      if (mentionsClaim(hash)) return <CutOffLink roomId={route.roomId} />;
      return (
        <RoomRoute
          key={`${route.roomId}:${link.opened}`}
          roomId={route.roomId}
          link={link.pending?.roomId === route.roomId ? link.pending : null}
        />
      );
    case "devRoom":
      return DevRoom ? (
        <LoadBoundary fallback={(f) => <LoadFailureNotice {...f} subject="The fixture room" />}>
          <Suspense fallback={null}>
            <DevRoom />
          </Suspense>
        </LoadBoundary>
      ) : (
        <NotFound />
      );
    case "devKit":
      return Kit ? (
        <LoadBoundary fallback={(f) => <LoadFailureNotice {...f} subject="The kit page" verb="load" />}>
          <Suspense fallback={null}>
            <Kit />
          </Suspense>
        </LoadBoundary>
      ) : (
        <NotFound />
      );
    case "display":
      // The dark hold outside the lazy boundary, so the frames while the pages load are dark too.
      return (
        <DisplayHold>
          <LoadBoundary fallback={(f) => <LoadFailureNotice {...f} subject="The table display" />}>
            <Suspense fallback={null}>
              <DisplayPages roomId={route.roomId} badId={route.badId === true} hash={hash} />
            </Suspense>
          </LoadBoundary>
        </DisplayHold>
      );
    case "admin":
      return (
        <LoadBoundary fallback={(f) => <LoadFailureNotice {...f} subject="The admin page" verb="load" />}>
          <Suspense fallback={null}>
            <Admin />
          </Suspense>
        </LoadBoundary>
      );
    // Each docs page has a boundary of its own by its key. In one they shared, the page before would stay, hidden, until the next one's code is here, and keep the focus from its heading (lib/navigation.ts).
    case "guide":
      return (
        <LoadBoundary key="guide" fallback={(f) => <LoadFailureNotice {...f} subject="The DM guide" verb="load" />}>
          <Suspense fallback={<Loading text="Loading the DM guide…" />}>
            <DmGuide />
          </Suspense>
        </LoadBoundary>
      );
    case "start":
      return (
        <LoadBoundary key={route.doc} fallback={(f) => <LoadFailureNotice {...f} subject="The guide" verb="load" />}>
          <Suspense fallback={<Loading text="Loading the guide…" />}>
            <StartGuide doc={route.doc} />
          </Suspense>
        </LoadBoundary>
      );
    case "docs":
      return (
        <LoadBoundary key="docs" fallback={(f) => <LoadFailureNotice {...f} subject="The Docs page" verb="load" />}>
          <Suspense fallback={<Loading text="Loading the docs…" />}>
            <Docs />
          </Suspense>
        </LoadBoundary>
      );
    case "notFound":
      return <NotFound />;
  }
}

function NotFound(props: { message?: string }) {
  return (
    <Page>
      <HomeHeader />
      <Card title="Page not found">
        <p style={{ margin: 0 }}>{props.message ?? "There is nothing here."}</p>
        <ActionRow main={<Main onClick={() => navigate("/")}>Home</Main>} />
      </Card>
    </Page>
  );
}

/** A DM link whose secret was cut short in copying. It cannot work, and leaving goes through replaceState. */
function CutOffLink(props: { roomId: string }) {
  return (
    <Page>
      <HomeHeader />
      <Card title="This link looks cut off">
        <p style={{ margin: 0 }}>Copy the whole DM link or invite and open it again.</p>
        <ActionRow main={<Main onClick={() => navigate(roomPath(props.roomId), { replace: true })}>Go to the room</Main>} />
      </Card>
    </Page>
  );
}
