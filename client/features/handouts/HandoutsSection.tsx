import { useCallback, useEffect, useMemo, useRef, useState, type ReactElement, type ReactNode, type RefObject } from "react";
import { useStore } from "zustand";
import { handoutPages } from "#shared/handouts.ts";
import type { Handout, HandoutDoc, Member } from "#shared/model.ts";
import { ErrorText } from "../../components/Field.tsx";
import { Act, ActFile, ActionRow, Acts, ChooseCards, Go, Leave, Line, Main, Part, TickBox, Together, Type } from "../../components/kinds/index.ts";
import { Loading } from "../../components/Loading.tsx";
import { Help } from "../../components/Panel.tsx";
import { DotLabel } from "../../components/Row.tsx";
import { api, ApiError, type AssetRow } from "../../lib/api.ts";
import { theme } from "../../lib/theme.ts";
import { chipDialogSlot } from "../../pages/chipDialog.ts";
import { useScoped } from "../../state/scope.ts";
import { useAssets, useRoomActions, useRoomUi, useRoomView } from "../../state/view.ts";
import { honorsImageOrientation } from "../images/orientation.ts";
import { PasteButton, PasteStatus, usePasteTarget } from "../images/PasteImage.tsx";
import { PictureMark } from "../images/PictureMark.tsx";
import { useEntryBusy, useHandoff } from "../images/roomPaste.ts";
import { apartFromStarter, docShowing, rememberAsset, rememberListing } from "../images/library.ts";
import { checkImageFile, prepareImageUpload } from "../images/upload.ts";
import { EMPTY_DRAFT, handoutDraftSlot, withPick, withTypedTitle, type HandoutDraft } from "./draft.ts";
import { HANDOUT_MAX_BYTES, HANDOUT_MAX_SIDE } from "./downscale.ts";
import { handoutUploadError, pageCountText, showHandoutOp, showingKey, TITLE_FIELD_MAX, titleFromFileName, viewerPagesOf } from "./handouts.ts";
import { HandoutLists, type HandoutLook } from "./HandoutLists.tsx";
import { HandoutViewer, type ViewerPage } from "./HandoutViewer.tsx";
import { handoutUploadSlot, useHandoutHold } from "./hold.ts";
import { loadRecent, recentHandoutsSlot, rememberedTitle, rememberShow, type RecentPick } from "./recent.ts";
import { shownOf, toWords } from "./recentList.ts";
import { JobBlock } from "./pdf/JobBlock.tsx";
import { isPdfFile, jobPageIds, pdfPickRefusal } from "./pdf/job.ts";
import { usePdfJob } from "./pdf/live.ts";
import { StarterDialog } from "../starter/StarterDialog.tsx";
import { recordId, useRouteRequest } from "../search/route.ts";

const STARTER_HANDOUT_USES = ["handout"] as const;

/** What the viewer draws for the item: its title, its pages, the showing it is (the players' key, or `doc:<id>`), and its details. */
type Viewed = { title: string; pages: ViewerPage[]; showing: string; details: string | null };

/**
 * What the viewer shows was closed or deleted elsewhere: the viewer closes,
 * and focus goes back to its opener if that is still there, else to
 * `fallback`. The opener may go with the item, as a row of Showing now does
 * and the View of a pick. So the place for focus is chosen once the lists
 * have settled, and only when focus was left nowhere.
 */
export function useViewedGone(gone: boolean, close: () => void, fallback: () => HTMLElement | null | undefined): void {
  const last = useRef({ close, fallback });
  last.current = { close, fallback };
  useEffect(() => {
    if (!gone) return;
    last.current.close();
    setTimeout(() => {
      const active = document.activeElement;
      if (active && active !== document.body && active.isConnected) return;
      last.current.fallback()?.focus();
    }, 0);
  }, [gone]);
}

/** A document of the library in the viewer, from the DM panel's upload and from Show a handout alike. */
export function docViewed(doc: HandoutDoc, handouts: Readonly<Record<string, Handout | undefined>> | undefined, url: (id: string, variant: "full" | "thumb") => string): Viewed {
  const shown = docShowing(doc, Object.values(handouts ?? {}));
  return { title: doc.title, pages: viewerPagesOf(doc.title, doc.pages, url), showing: `doc:${doc.id}`, details: `${pageCountText(doc.pages.length)}.${shown ? " Showing now." : ""}` };
}

/**
 * The DM panel's handouts (features section 16): a PDF being uploaded, what
 * is showing now and what was shown lately, each with a way to look at it as
 * players see it (docs/design/design-v1-pdf-handouts.md 4.1, 8.2 and 8.4). A
 * new one is shown from the dialog that the panel's Show a handout… opens
 * (pages/ChipMenus.tsx), whose button is `showButton`.
 */
export function HandoutsSection(props: { showButton: RefObject<HTMLButtonElement | null> }) {
  const handouts = useRoomView((s) => s.view?.handouts);
  const members = useRoomView((s) => s.view?.members);
  const docs = useRoomView((s) => s.view?.handoutDocs);
  const assets = useAssets();
  const draft = useScoped(handoutDraftSlot);
  const dialogs = useScoped(chipDialogSlot);
  /*
   * What the viewer shows, by its identity only. Its pages and the lines
   * under its title are read from the room as it is now, so they follow a
   * change made elsewhere, and the viewer closes when the item goes, as the
   * Library's does (docs/design/design-v1-pdf-handouts.md 5.9 and 8.4).
   */
  const [viewing, setViewing] = useState<HandoutLook | null>(null);
  const viewOpener = useRef<HTMLElement | null>(null);
  const { showButton } = props;
  const view = (next: HandoutLook, opener: HTMLElement | null) => {
    viewOpener.current = opener;
    setViewing(next);
  };
  /** A document's View: every page, under the Library's key for it, with its page count and whether it shows. */
  const viewDoc = useCallback((docId: string, opener: HTMLElement | null) => view({ kind: "doc", id: docId }, opener), []);
  /*
   * The room search's route to a showing or a document of the library
   * (features/search/route.ts) opens its viewer, which takes focus as it
   * opens and hands it back to Show a handout… as it closes.
   */
  useRouteRequest("dm", (request) => {
    const handoutId = recordId("handout", request.page);
    const docId = recordId("doc", request.page);
    if (handoutId !== null) view({ kind: "handout", id: handoutId }, showButton.current);
    else if (docId !== null) viewDoc(docId, showButton.current);
  });
  const viewedHandout = viewing?.kind === "handout" ? handouts?.[viewing.id] : undefined;
  const viewedDoc = viewing?.kind === "doc" ? docs?.[viewing.id] : undefined;
  // A document's "Showing now." changes only with the showings, which the memo below follows through `handouts`.
  const viewed = useMemo((): Viewed | null => {
    const url = (id: string, variant: "full" | "thumb") => assets.url(id, variant);
    if (viewedHandout) {
      const h = viewedHandout;
      const pages = handoutPages(h);
      return {
        title: h.title,
        pages: viewerPagesOf(h.title, pages, url),
        showing: showingKey(h),
        details: `${toWords(h.to, pages.length, members ?? {})}. Showing now.`,
      };
    }
    if (viewedDoc) return docViewed(viewedDoc, handouts, url);
    // A loose image shown lately, under the Library's key for it.
    if (viewing?.kind === "image") {
      return { title: viewing.title, pages: viewerPagesOf(viewing.title, [{ assetId: viewing.assetId }], url), showing: `image:${viewing.assetId}`, details: null };
    }
    return null;
  }, [viewing, viewedHandout, viewedDoc, handouts, members, assets]);
  useViewedGone(viewing !== null && viewed === null, () => setViewing(null), () => showButton.current);
  // Where focus goes when the upload's block leaves (4.1.7).
  const afterBlock = useCallback(() => showButton.current?.focus(), [showButton]);
  // Show it: the saved document picked in the dialog, in place of any other pick, and keeping a title the DM typed (4.1.5).
  const showSaved = useCallback(
    (docId: string) => {
      draft.setState(withPick(draft.getState(), { kind: "doc", docId }, docs?.[docId]?.title ?? ""));
      dialogs.setState({ open: { what: { t: "handout" }, returnFocus: showButton.current } });
    },
    [draft, dialogs, docs, showButton],
  );
  return (
    <>
      <JobBlock onLeave={afterBlock} onShow={showSaved} onView={viewDoc} />
      <HandoutLists members={members ?? {}} docs={docs ?? {}} handouts={handouts ?? {}} onView={view} />
      {viewed ? (
        <HandoutViewer
          title={viewed.title}
          pages={viewed.pages}
          showing={viewed.showing}
          details={viewed.details ? <span>{viewed.details}</span> : undefined}
          onClose={() => setViewing(null)}
          backClose
          opener={viewOpener}
        />
      ) : null}
    </>
  );
}

/**
 * Show a handout's form (docs/design/design-v1-pdf-handouts.md 4.1), in the
 * dialog that the DM panel's Show a handout…, the DM menu
 * (docs/design/design-v1-qol.md 4, C4) and the search open. The dialog places
 * its two parts, the body and the row of buttons. Its draft outlives it
 * (draft.ts), and so does an upload, whose picture goes to the draft.
 */
export function ShowHandoutForm(props: {
  members: Record<string, Member | undefined>;
  docs: Record<string, HandoutDoc | undefined>;
  formRef: RefObject<HTMLDivElement | null>;
  onViewDoc(docId: string, opener: HTMLElement | null): void;
  /** View on a picked image: it opens as the Library opens it. */
  onViewImage(asset: AssetRow, title: string, opener: HTMLElement | null): void;
  onClose(): void;
  frame(parts: { body: ReactNode; buttons: ReactElement }): ReactNode;
}) {
  const roomId = useRoomView((s) => s.roomId);
  const actions = useRoomActions();
  const ui = useRoomUi();
  const assets = useAssets();
  const draftStore = useScoped(handoutDraftSlot);
  const draft = useStore(draftStore);
  const recent = useScoped(recentHandoutsSlot);
  const set = useCallback((patch: Partial<HandoutDraft>) => draftStore.setState({ ...draftStore.getState(), ...patch }), [draftStore]);
  const { onClose } = props;
  const { pick, title, audience, chosen } = draft;
  const pdf = usePdfJob();
  const [library, setLibrary] = useState<AssetRow[] | null>(null);
  const [loading, setLoading] = useState<string | null>(null);
  const uploads = useScoped(handoutUploadSlot);
  const status = useStore(uploads, (s) => s.status) ?? loading;
  useHandoutHold(true);
  const [error, setError] = useState<string | null>(null);
  const [starter, setStarter] = useState(false);
  const [libraryFailed, setLibraryFailed] = useState(false);
  const starterButton = useRef<HTMLButtonElement>(null);
  // A PDF saved while the form is open with nothing picked is picked at once, its title too unless one was typed (4.1.5).
  const savedDocId = pdf.job?.phase.k === "saved" ? pdf.job.docId : null;
  const savedDocHere = savedDocId !== null && props.docs[savedDocId] !== undefined;
  const autoPicked = useRef<string | null>(null);
  useEffect(() => {
    if (!savedDocId || !savedDocHere || autoPicked.current === savedDocId) return;
    autoPicked.current = savedDocId;
    const now = draftStore.getState();
    if (now.pick) return;
    draftStore.setState(withPick(now, { kind: "doc", docId: savedDocId }, props.docs[savedDocId]?.title ?? ""));
  }, [savedDocId, savedDocHere, draftStore, props.docs]);
  const { formRef: form } = props;
  // Start the orientation check now, so it has finished by the first upload.
  useEffect(() => void honorsImageOrientation(), []);
  const players = Object.values(props.members)
    .filter((m): m is Member => m !== undefined && m.kind === "player")
    .sort((a, b) => a.name.localeCompare(b.name));
  // Documents first, newest first, from the DM's state with no request (8.2).
  const docs = useMemo(() => Object.values(props.docs).filter((d): d is HandoutDoc => d !== undefined).sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1)), [props.docs]);
  const picked = pick?.kind === "doc" ? props.docs[pick.docId] : undefined;
  // A document picked here and deleted on another device lets the form go (8.2).
  useEffect(() => {
    if (pick?.kind === "doc" && !props.docs[pick.docId]) {
      set({ pick: null });
      setError("That handout was deleted.");
    }
  }, [pick, props.docs, set]);
  // The loose images: none a document names, and none a running upload made or reused on this device (4.1.2).
  const uploading = jobPageIds(pdf.job);
  const inDocs = useMemo(() => new Set(docs.flatMap((d) => d.pages.map((p) => p.assetId))), [docs]);
  const loose = library?.filter((a) => !inDocs.has(a.id) && !uploading.has(a.id)) ?? null;
  // The DM's own images first, then the starter picks apart (docs/design/design-v1-starter-art.md 5), as the Library panel lists them.
  const looseApart = apartFromStarter(loose ?? [], (a) => a);
  // A paste takes Upload a file's path, a PDF to its page job and an image shrunk and uploaded, while the form is open with nothing picked (docs/design/design-v1-paste.md 1.2).
  const paste = usePasteTarget(form, { accepts: "image-or-pdf", takes: pick ? "none" : "open", disabled: status !== null, closed: false, onFile: (f) => upload(f) });
  /*
   * The room's "Use the pasted image" opens the dialog and uploads its
   * picture, which replaces a pick as choosing another file does, keeping
   * a typed title and the audience (docs/design/design-v1-paste.md 4).
   */
  useHandoff("handout", status === null, (file) => upload(file));
  useEntryBusy("handout", status !== null);
  const imageTile = (a: AssetRow) => (
    <button
      key={a.id}
      type="button"
      aria-label="Use this image"
      // A library image has no file name to take a title from, so it takes the one this device last showed it with (docs/design/design-v1-qol.md 4, C4).
      onClick={() => draftStore.setState(withPick(draftStore.getState(), { kind: "image", asset: a }, rememberedTitle(recent.getState().entries, { kind: "image", assetId: a.id }) ?? ""))}
      style={{ padding: 0, border: `${theme.line.border}px solid ${theme.color.border}`, borderRadius: theme.radius.sm, background: "transparent", cursor: "pointer", aspectRatio: "1" }}
    >
      {/* A block, so no baseline gap sits under the picture in its square. */}
      <img src={assets.url(a.id, "thumb")} alt="" style={{ display: "block", width: "100%", height: "100%", objectFit: "cover", borderRadius: theme.radius.sm }} />
    </button>
  );

  // The dialog closes while the library loads: its answer has nowhere to go. An upload goes on, and its picture goes to the draft.
  const live = useRef(true);
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);
  const loadLibrary = async () => {
    setError(null);
    setLibraryFailed(false);
    setLoading("Loading the library…");
    try {
      const res = await api.listAssets(roomId);
      // Recent and the DM menu read the page's own list, which must hold every image this form can show.
      rememberListing(roomId, res.assets);
      if (!live.current) return;
      setLibrary(res.assets.filter((a) => a.kind === "handout"));
    } catch (err) {
      if (!live.current) return;
      setError(err instanceof ApiError ? err.message : "The library could not be loaded.");
      setLibraryFailed(true);
    } finally {
      if (live.current) setLoading(null);
    }
  };
  const latestLoad = useRef(loadLibrary);
  latestLoad.current = loadLibrary;
  useEffect(() => void latestLoad.current(), []);

  const uploadImage = async (file: File) => {
    const setStatus = (status: string | null) => uploads.setState({ status });
    setStatus("Preparing the image…");
    try {
      checkImageFile(file);
      // A phone photo shrinks to a few hundred KB before it crosses the remote player's link (design 11.1).
      const blob = await prepareImageUpload(file, HANDOUT_MAX_SIDE, HANDOUT_MAX_BYTES);
      if (blob.size > HANDOUT_MAX_BYTES) throw new Error("That image is larger than 10 MB, even after shrinking it.");
      setStatus("Uploading…");
      const row = await api.uploadAsset(roomId, "handout", blob, {
        onWaiting: (w) => setStatus(w ? "Waiting for the server…" : "Uploading…"),
      });
      rememberAsset(roomId, row);
      setLibrary((list) => (list && !list.some((a) => a.id === row.id) ? [row, ...list] : list));
      const now = draftStore.getState();
      draftStore.setState(withPick(now, { kind: "image", asset: row }, titleFromFileName(file.name)));
    } catch (err) {
      const problem = handoutUploadError(err);
      if (live.current) setError(problem);
      // The form that would show it is gone, and the DM may be waiting for the picture.
      else ui.notify(problem, "error");
    } finally {
      setStatus(null);
    }
  };

  // A starter picture is copied in as a handout image and picked as an upload is, titled with the work's name (docs/design/design-v1-starter-art.md 4).
  const pickStarter = (row: AssetRow, name: string) => {
    setStarter(false);
    setError(null);
    rememberAsset(roomId, row);
    setLibrary((list) => (list && !list.some((a) => a.id === row.id) ? [row, ...list] : list));
    draftStore.setState(withPick(draftStore.getState(), { kind: "image", asset: row }, name));
  };

  // An image takes today's path, and a PDF opens in the upload's own block (4.1.3).
  const upload = (file: File) => {
    setError(null);
    if (!isPdfFile(file)) return void uploadImage(file);
    const refused = pdfPickRefusal(file, pdf.job);
    if (refused) return setError(refused);
    const held = pdf.start(file);
    if (held) setError(held);
  };

  const show = () => {
    const input = { id: actions.newId(), title, audience: audience === "all" ? ("all" as const) : chosen };
    const result =
      pick?.kind === "doc"
        ? picked
          ? showHandoutOp({ ...input, pages: picked.pages })
          : ({ ok: false, error: "That handout was deleted." } as const)
        : pick?.kind === "image"
          ? showHandoutOp({ ...input, assetId: pick.asset.id })
          : null;
    if (!result) return setError("Pick an image first.");
    if (!result.ok) return setError(result.error);
    const shown: RecentPick | null = pick?.kind === "doc" ? { kind: "doc", docId: pick.docId } : pick?.kind === "image" ? { kind: "image", assetId: pick.asset.id } : null;
    const op = result.op;
    // Remembered once taken, so Recent never offers a show the server refused (recent.ts rememberShow).
    actions.dispatch(op, {
      onAnswer: (answer) => {
        if (answer !== "taken" || !shown) return;
        loadRecent(recent, roomId);
        rememberShow(recent, shownOf(op, shown), Date.now());
      },
    });
    draftStore.setState(EMPTY_DRAFT);
    onClose();
  };

  const waits = status !== null;
  const why = waits ? "Wait until the picture is here." : pick ? undefined : "Pick an image or a PDF first.";
  const body = (
    <>
      <Together>
        <strong style={{ fontSize: theme.font.body14 }}>Image or PDF</strong>
        {pick ? (
          <div style={{ display: "flex", alignItems: "center", gap: theme.space(3), flexWrap: "wrap" }}>
            <img
              src={assets.url(pick.kind === "doc" ? (picked?.pages[0]?.assetId ?? "") : pick.asset.id, "thumb")}
              alt=""
              width={72}
              height={72}
              style={{ objectFit: "cover", borderRadius: theme.radius.sm }}
            />
            {pick.kind === "doc" && picked ? <span style={{ fontSize: theme.font.body14 }}>{pageCountText(picked.pages.length)}</span> : null}
            {/* Change and View wrap as one group, so a narrow dialog never leaves one of them alone on a line. */}
            <Line>
              <Act onClick={() => set({ pick: null })}>Change…</Act>
              {pick.kind === "image" || picked ? (
                <Go onClick={(e) => (pick.kind === "image" ? props.onViewImage(pick.asset, title.trim() || "Handout", e.currentTarget) : props.onViewDoc(pick.docId, e.currentTarget))}>View</Go>
              ) : null}
            </Line>
          </div>
        ) : (
          <>
            <Acts>
              <ActFile accept="image/*,application/pdf,.pdf" disabled={waits} onFiles={([file]) => file && upload(file)}>
                Upload a file
              </ActFile>
              <PasteButton paste={paste} />
            </Acts>
            <PasteStatus paste={paste} />
            {starter ? (
              <StarterDialog
                title="Starter handouts"
                uses={STARTER_HANDOUT_USES}
                kind="handout"
                hint="Openly licensed pictures to show players. Use copies one into this room's library with its credit."
                onPicked={(row, found) => pickStarter(row, found.work.name)}
                onClose={() => setStarter(false)}
                opener={starterButton}
              />
            ) : null}
            {library || docs.length > 0 ? (
              docs.length === 0 && loose?.length === 0 ? (
                <Help>No handout images yet. Upload one.</Help>
              ) : docs.length === 0 && looseApart.own.length === 0 ? null : (
                <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(72px, 1fr))", gap: theme.space(2) }}>
                  {docs.map((d) => (
                    <button
                      key={d.id}
                      type="button"
                      aria-label={`Use ${d.title}, ${pageCountText(d.pages.length)}`}
                      onClick={() => draftStore.setState(withPick(draftStore.getState(), { kind: "doc", docId: d.id }, d.title))}
                      style={{
                        position: "relative",
                        padding: 0,
                        border: `${theme.line.border}px solid ${theme.color.border}`,
                        borderRadius: theme.radius.sm,
                        background: "transparent",
                        cursor: "pointer",
                        aspectRatio: "1",
                        overflow: "hidden",
                      }}
                    >
                      <img src={assets.url(d.pages[0]?.assetId ?? "", "thumb")} alt="" style={{ display: "block", width: "100%", height: "100%", objectFit: "cover", borderRadius: theme.radius.sm }} />
                      <span aria-hidden style={{ position: "absolute", left: theme.space(1), bottom: theme.space(1), display: "flex", pointerEvents: "none" }}>
                        <PictureMark>{pageCountText(d.pages.length)}</PictureMark>
                      </span>
                    </button>
                  ))}
                  {looseApart.own.map(imageTile)}
                </div>
              )
            ) : null}
            {looseApart.starter.length > 0 ? (
              <>
                <Help>From starter packs</Help>
                <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(72px, 1fr))", gap: theme.space(2) }}>{looseApart.starter.map(imageTile)}</div>
              </>
            ) : null}
            {/* After the tiles, since three buttons in one row left the last alone on a phone. */}
            <Line>
              <Act ref={starterButton} onClick={() => setStarter(true)} disabled={waits}>
                From starter packs…
              </Act>
              {libraryFailed ? (
                <Act icon="retry" onClick={() => void loadLibrary()} disabled={waits}>
                  Try again
                </Act>
              ) : null}
            </Line>
          </>
        )}
        {status ? <Loading text={status} /> : null}
      </Together>
      <Type
        label="Title"
        value={title}
        maxLength={TITLE_FIELD_MAX}
        onChange={(e) => draftStore.setState(withTypedTitle(draftStore.getState(), e.target.value))}
        placeholder="The old map"
        hint={pick?.kind === "image" ? "This device keeps the title for the next time you show this image." : undefined}
      />
      <Together>
        <ChooseCards<"all" | "some">
          legend="Show to"
          value={audience}
          options={[
            { value: "all", label: "Everyone" },
            { value: "some", label: "Chosen players" },
          ]}
          onChange={(value) => set({ audience: value })}
        />
        {audience === "some" ? (
          players.length === 0 ? (
            <Help>No players have joined yet.</Help>
          ) : (
            <div role="group" aria-label="Players to show it to" style={{ display: "grid" }}>
              {players.map((p) => (
                <TickBox
                  key={p.id}
                  label={<DotLabel color={p.color}>{p.name}</DotLabel>}
                  checked={chosen.includes(p.id)}
                  onChange={(on) => set({ chosen: on ? [...chosen, p.id] : chosen.filter((id) => id !== p.id) })}
                />
              ))}
            </div>
          )
        ) : null}
      </Together>
      <ErrorText>{error}</ErrorText>
    </>
  );
  return props.frame({
    body: (
      <div ref={form}>
        <Part>{body}</Part>
      </div>
    ),
    buttons: (
      // Why Show is off stands beside it, since the picks may be scrolled away.
      <div style={{ flex: "1 1 100%", minWidth: 0, display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: theme.space(2) }}>
        {why ? <Help>{why}</Help> : null}
        <ActionRow
          // It only closes the dialog and keeps the draft. A PDF upload goes on in its own block.
          leave={<Leave onClick={onClose}>Cancel</Leave>}
          main={
            <Main players="show" why={why} onClick={show}>
              Show
            </Main>
          }
        />
      </div>
    ),
  });
}
