import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useStore } from "zustand";
import { handoutPages } from "#shared/handouts.ts";
import { Button } from "../../components/Button.tsx";
import { Help } from "../../components/Panel.tsx";
import { useBackClose } from "../../lib/backClose.ts";
import { theme } from "../../lib/theme.ts";
import { useScoped } from "../../state/scope.ts";
import { useAssets, useRoomView } from "../../state/view.ts";
import { closedSlot, closedStorageKey, closeHandout, forgetAsked, loadClosed, markSeen, openStorageKey, rememberOpen } from "./closed.ts";
import { usePreview } from "../dm/previewContext.ts";
import { useXCard } from "../xcard/XCardHost.tsx";
import { prefersShare, shareFile } from "../mapexport/save.ts";
import {
  buildHandoutPdf,
  downloadAction,
  fetchHandoutImage,
  handoutFile,
  pdfBuildStep,
  pdfProgressText,
  PREPARED_MS,
  saveBegin,
  saveForget,
  saveSettled,
  saveThroughLink,
  type PdfBuild,
  type PdfBuildEvent,
  type SaveOutcome,
  type SaveStates,
} from "./download.ts";
import { nextPopup, pageName, popupShows, showingKey } from "./handouts.ts";
import { HandoutViewer } from "./HandoutViewer.tsx";
import { PDF_READY, PdfSpoken, PREPARING_PDF, useSpoken } from "./PdfSpoken.tsx";

/**
 * A handout the DM shows pops up over the map for the players it was shown
 * to (features section 16), when the show comes while the player is in the
 * room. One already showing when the page opens the room waits in the
 * Library (handouts.ts seenOnLoad). Closing it hides it on this device
 * only, and it stays closed across a reload (closed.ts). The Library panel
 * opens it again. The DM closes a handout for everyone from the DM panel,
 * and then it simply leaves this view. Mounted once by the Room page.
 *
 * DMs get no popup: the DM chose the handout, and the DM panel lists what
 * is showing.
 *
 * It is the handout viewer (HandoutViewer.tsx, docs/design/design-v1-layout-hierarchy.md
 * section 5): the whole screen on a phone, a wide card on a computer that
 * grows to the window as it zooms, with the close icon in its header. It
 * keeps a deeper backdrop than other dialogs, since a dim map helps the
 * handout read, and a tap beside the card does not close it, so a pinch
 * that strays past the picture never loses it. It stays open while one
 * handout follows another. Download, beside the close button, saves the
 * image to the device (download.ts).
 */
export function HandoutPopup() {
  const role = useRoomView((s) => s.you?.role);
  const roomId = useRoomView((s) => s.roomId);
  const memberId = useRoomView((s) => s.you?.memberId ?? null);
  const handouts = useRoomView((s) => s.view?.handouts);
  const assets = useAssets();
  const closedStore = useScoped(closedSlot);
  const { storageKey, closed, preferId, asked, seen } = useStore(closedStore);
  const wantKey = memberId ? closedStorageKey(roomId, memberId) : null;
  const preview = usePreview();
  // A preview keeps nothing for the tab, or the DM's next look as this player would open what the last one had open.
  const openKey = memberId && !preview ? openStorageKey(roomId, memberId) : null;
  // Nothing pops up until this device's closed list is read and what was showing is counted, or a reload would flash every handout.
  const loaded = handouts && storageKey === wantKey && wantKey ? handouts : null;
  const next = role === "player" && loaded && seen ? nextPopup(loaded, closed, preferId, seen) : null;
  // Whether the dialog was open after the last render, so a handout that would open under the X-card waits for it (handouts.ts popupShows).
  const openRef = useRef(false);
  const xcard = useXCard();
  const shows = popupShows({ handout: next !== null, open: openRef.current, xcard: xcard.showing });
  useEffect(() => {
    openRef.current = shows;
  });
  const handout = shows ? next : null;
  const key = handout ? showingKey(handout) : null;

  useEffect(() => {
    if (wantKey) loadClosed(closedStore, wantKey);
  }, [closedStore, wantKey]);
  useEffect(() => {
    if (loaded) markSeen(closedStore, loaded, openKey);
  }, [closedStore, loaded, openKey]);
  // Written only after markSeen has read the one the tab had open, or the first renders, with nothing open yet, would erase it.
  useEffect(() => {
    if (seen) rememberOpen(openKey, key);
  }, [seen, openKey, key]);

  // One asked for that goes, as under a blackout, comes back by itself.
  useEffect(() => () => forgetAsked(closedStore, key), [closedStore, key]);

  const close = () => {
    if (key && handouts) closeHandout(closedStore, key, handouts);
  };

  // Each handout's Download, by its key (download.ts SaveStates).
  const [saving, setSaving] = useState<SaveStates>({});
  const lastOp = useRef(0);
  const url = handout ? assets.url(handout.assetId, "full") : null;
  const pageCount = handout ? handoutPages(handout).length : 0;
  /*
   * The image in hand, fetched as the popup opens, so a tap on Download can
   * open the share sheet at once, inside the tap (download.ts). It comes
   * from the cache the picture just filled. A failure here is quiet: the
   * tap fetches again, and says so if that fails too. The image is let go
   * when the popup closes, and fetched again when it opens.
   */
  const [ready, setReady] = useState<{ key: string; blob: Blob } | null>(null);
  useEffect(() => {
    // A handout of pages fetches nothing as it opens: every player would fetch every page, and most never download (docs/design/design-v1-pdf-handouts.md 6).
    if (!key || !url || pageCount > 1) return;
    const controller = new AbortController();
    fetchHandoutImage(url, controller.signal).then(
      (blob) => setReady({ key, blob }),
      () => {},
    );
    return () => {
      controller.abort();
      setReady((r) => (r?.key === key ? null : r));
    };
  }, [key, url, pageCount]);
  /*
   * A download under way goes on when the popup closes, since the player
   * asked for the file, and the same handout opened again from the Library
   * shows it still working until it ends (P3R-6). Cancelled instead, it
   * left that Download busy for good. A failure belongs to the popup that
   * saw it, so the handout opened again starts clean.
   */
  useEffect(
    () => () => {
      if (key) setSaving((s) => saveForget(s, key));
    },
    [key],
  );
  const mine = key ? saving[key] : undefined;
  const busy = mine?.state === "busy";
  const download = async () => {
    if (!handout || !key || !url || busy) return;
    const op = ++lastOp.current;
    // Every change goes through this handout's entry and this press's number (download.ts saveSettled).
    const settle = (outcome: SaveOutcome) => setSaving((s) => saveSettled(s, key, op, outcome));
    const blob = ready?.key === key ? ready.blob : null;
    const file = blob ? handoutFile(blob, handout.title) : null;
    const action = downloadAction(file !== null, file !== null && prefersShare(file));
    if (file && action === "share") {
      setSaving((s) => saveBegin(s, key, op, "sharing"));
      // Called before any wait, so the share sheet opens within the tap. Closing the sheet is a choice, not a failure.
      settle((await shareFile(file)) === "failed" ? "share failed" : "done");
      return;
    }
    if (file && action === "link") {
      saveThroughLink(file);
      setSaving((s) => saveSettled(saveBegin(s, key, op, "busy"), key, op, "done"));
      return;
    }
    setSaving((s) => saveBegin(s, key, op, "busy"));
    try {
      const fetched = await fetchHandoutImage(url);
      // Kept for a share's second tap, unless another handout's image is in hand by now.
      setReady((r) => (r && r.key !== key ? r : { key, blob: fetched }));
      const made = handoutFile(fetched, handout.title);
      if (prefersShare(made)) {
        settle("share");
        return;
      }
      saveThroughLink(made);
      settle("done");
    } catch {
      settle("fetch failed");
    }
  };

  /*
   * A handout of pages downloads as a PDF built here (download.ts
   * PdfBuild): one build at a time, owned by the showing in the popup and
   * the press that started it, with its progress and Cancel in the lead
   * line. Unlike one image's, it stops when the popup closes or moves on,
   * since it holds every page's JPEG until the file is saved.
   */
  const [pdf, setPdf] = useState<PdfBuild | null>(null);
  const spoken = useSpoken();
  const pdfStep = (e: PdfBuildEvent) => setPdf((s) => pdfBuildStep(s, e));
  const builds = useRef(new Map<number, AbortController>());
  useEffect(() => pdfStep({ t: "showing", key }), [key]);
  useEffect(() => {
    if (handouts) pdfStep({ t: "open", keys: new Set(Object.values(handouts).flatMap((h) => (h ? [showingKey(h)] : []))) });
  }, [handouts]);
  useEffect(() => {
    // A build that is no longer the one under way stops, and lets go of its pages.
    for (const [op, controller] of builds.current) {
      if (pdf?.t === "building" && pdf.op === op) continue;
      controller.abort();
      builds.current.delete(op);
    }
    if (pdf?.t !== "ready") return;
    const timer = setTimeout(() => pdfStep({ t: "time", now: Date.now() }), Math.max(0, pdf.at + PREPARED_MS - Date.now()));
    return () => clearTimeout(timer);
  }, [pdf]);
  useEffect(
    () => () => {
      for (const controller of builds.current.values()) controller.abort();
    },
    [],
  );
  const pdfMine = pdf && pdf.key === key ? pdf : null;
  const downloadPdf = async () => {
    if (!handout || !key || pdfMine?.t === "building") return;
    if (pdfMine?.t === "ready") {
      // Called before any wait, so the share sheet opens within the tap. Closing the sheet is a choice, not a failure.
      const outcome = await shareFile(pdfMine.file);
      if (outcome === "failed") pdfStep({ t: "failed", op: pdfMine.op, why: "share" });
      else pdfStep({ t: "used", at: Date.now() });
      return;
    }
    const op = ++lastOp.current;
    const controller = new AbortController();
    builds.current.set(op, controller);
    const urls = handoutPages(handout).map((p) => assets.url(p.assetId, "full"));
    pdfStep({ t: "start", key, op, pages: urls.length });
    spoken.say(PREPARING_PDF);
    try {
      const file = await buildHandoutPdf({ urls, title: handout.title, signal: controller.signal, onPage: (done) => pdfStep({ t: "progress", op, done }) });
      if (controller.signal.aborted) return;
      // A computer saves it at once. A phone that shares files waits for a tap on Share, since the sheet opens only inside a tap.
      const share = prefersShare(file);
      if (!share) saveThroughLink(file);
      pdfStep({ t: "built", op, file, keep: share, at: Date.now() });
      spoken.say(PDF_READY);
    } catch {
      if (!controller.signal.aborted) pdfStep({ t: "failed", op, why: "fetch" });
    }
  };

  /*
   * The lead line's Cancel and Try again leave once pressed. Focus goes to
   * Download, or it would fall out of the dialog, whose listener the page
   * keys reach the viewer through (PB-P-8). Placed once the line has gone.
   */
  const downloadRef = useRef<HTMLButtonElement>(null);
  const toDownload = useRef(false);
  useLayoutEffect(() => {
    if (!toDownload.current) return;
    toDownload.current = false;
    downloadRef.current?.focus({ preventScroll: true });
  });
  const cancelPdf = () => {
    toDownload.current = true;
    pdfStep({ t: "cancel" });
  };

  const several = pageCount > 1;
  const pdfBusy = pdfMine?.t === "building";
  const failure = several ? (pdfMine?.t === "failed" ? pdfMine.why : null) : mine?.state === "failed" ? (mine.why ?? "fetch") : null;
  const press = () => void (several ? downloadPdf() : download());
  const retry = () => {
    toDownload.current = true;
    press();
  };
  const label = several ? (pdfBusy ? "Preparing…" : pdfMine?.t === "ready" ? "Share" : "Download") : busy ? "Downloading…" : mine?.state === "share" ? "Share" : "Download";
  const working = several ? pdfBusy : busy;

  // Android's Back closes the handout before it leaves the room, one Back for each handout shown in turn.
  useBackClose(key, close, "dialog");

  if (!handout || !key || !url) return null;
  // Every page with its size, so the viewer lays the whole handout out before any page loads (docs/design/design-v1-pdf-handouts.md 5.9).
  const refs = handoutPages(handout);
  const pages = refs.map((p, i) => ({
    src: assets.url(p.assetId, "full"),
    thumb: assets.url(p.assetId, "thumb"),
    alt: pageName(handout.title, i, refs.length),
    ...(p.width !== undefined && p.height !== undefined ? { width: p.width, height: p.height } : null),
  }));
  return (
    <HandoutViewer
      title={handout.title}
      onClose={close}
      pages={pages}
      showing={key}
      rises={key === asked ? undefined : key}
      headerActions={
        // A busy button says so in its own words at once, and takes no second tap (components/Loading.tsx).
        <Button
          ref={downloadRef}
          size="sm"
          busy={working}
          icon={label === "Share" ? "share" : "download"}
          // Busy, its words say what it is doing (components/Loading.tsx), so only the resting button is its icon alone.
          iconOnly={working ? undefined : "fine"}
          onClick={press}
        >
          {label}
        </Button>
      }
      lead={
        <>
          <Help>The DM shows you</Help>
          <PdfSpoken said={spoken.said} build={pdfMine} />
          {pdfMine?.t === "building" ? (
            <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: theme.space(2), fontSize: theme.font.body14, color: theme.color.textMuted }}>
              <span style={{ flex: "1 1 200px" }}>
                {pdfProgressText(pdfMine)}
              </span>
              <Button size="sm" onClick={cancelPdf}>
                Cancel
              </Button>
            </div>
          ) : null}
          {failure ? (
            <div role="alert" style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: theme.space(2), fontSize: theme.font.body14, color: theme.color.dangerText }}>
              <span style={{ flex: "1 1 200px" }}>{failure === "share" ? "The handout could not be shared." : "The handout could not be downloaded. Check your connection."}</span>
              <Button icon="retry" size="sm" onClick={retry}>
                Try again
              </Button>
            </div>
          ) : null}
        </>
      }
    />
  );
}
