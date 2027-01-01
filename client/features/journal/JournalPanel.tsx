import { useEffect, useMemo, useState, type MouseEvent, type ReactNode } from "react";
import { useStore } from "zustand";
import { revealExpect } from "#shared/edits.ts";
import type { JournalBlock, JournalPage, Member } from "#shared/model.ts";
import { LIMITS } from "#shared/limits.ts";
import { DeletePart } from "../../components/DeletePart.tsx";
import { Empty } from "../../components/Empty.tsx";
import { Act, Acts, Fold, GoRow, Parts, Together } from "../../components/kinds/index.ts";
import { Markdown } from "../../components/Markdown.tsx";
import { Help } from "../../components/Panel.tsx";
import { Tag } from "../../components/Tag.tsx";
import { theme } from "../../lib/theme.ts";
import { partMark } from "../modules/gate.ts";
import { useModule } from "../modules/Gate.tsx";
import { useRoomScope, useScoped } from "../../state/scope.ts";
import { useIdsNow, useRoomActions, useRoomUi, useRoomView } from "../../state/view.ts";
import { usePanelHeader, type PanelClose, type PanelProps } from "../panels.ts";
import { pinSlot } from "../pins/store.ts";
import { howStarted } from "../placing/start.ts";
import { recordPage } from "../search/route.ts";
import { beginPlacing } from "../tokens/placement.ts";
import { accessText, groupPages, pageBackTo } from "./draft.ts";
import { JournalEditor } from "./JournalEditor.tsx";
import { journalSlot, readCollapsedFolders, useJournalSeen, writeCollapsedFolders } from "./store.ts";

const EMPTY_PAGES: Record<string, JournalPage> = {};
const EMPTY_MEMBERS: Record<string, Member> = {};

/**
 * The Journal panel (docs/design/design-v1-dm-tools.md 3.7), for everyone: pages
 * in folders, sorted by title. The DM writes them, chooses who reads each
 * (only the DM, everyone, or one player), and reveals secret blocks one at
 * a time. A player sees the pages shared with them, with revealed secrets
 * as ordinary text, and a New or Updated tag on what changed since they
 * last read it.
 *
 * Which page is open lives in the Room's scope (store.ts), so a tap on a
 * map pin can open its page here. An open page is the panel's subpage: the
 * sheet or side panel titles its header with the page's title and puts
 * "Back to Journal" there (usePanelHeader).
 */
export default function JournalPanel(props: PanelProps) {
  const role = useRoomView((s) => s.you?.role ?? "player");
  const pages = useRoomView((s) => s.view?.journal ?? EMPTY_PAGES);
  const open = useScoped(journalSlot);
  const pageId = useIdsNow(useStore(open, (s) => s.pageId));
  const [editing, setEditing] = useState<{ page: JournalPage | null } | null>(null);
  /** The page whose delete waits for its answer. Its row stands in the list until then. */
  const [deleted, setDeleted] = useState<string | null>(null);
  const page = pageId !== null ? pages[pageId] : undefined;
  const folders = useMemo(() => [...new Set(Object.values(pages).flatMap((p) => (p.folder === undefined ? [] : [p.folder])))].sort(), [pages]);
  const dm = role === "dm";
  const back = () => open.setState({ pageId: null });
  usePanelHeader(
    page
      ? {
          title: page.title,
          parent: "Journal",
          // The search's name for the page (features/search/route.ts), which Room reads to land a route once the page shows.
          id: recordPage("page", page.id),
          onBack: back,
          backTo: pageBackTo(page.id, Object.values(pages)),
        }
      : null,
  );

  const editor = editing ? (
    <JournalEditor
      page={editing.page}
      folders={folders}
      onClose={() => setEditing(null)}
      onSaved={(id) => {
        setEditing(null);
        open.setState({ pageId: id });
      }}
    />
  ) : null;

  return (
    <>
      {page ? (
        <PageView page={page} dm={dm} shown={props.shown} onBack={back} onDelete={setDeleted} onEdit={() => setEditing({ page })} close={props.close} />
      ) : (
        <PageList pages={pages} deleted={deleted} dm={dm} onOpen={(id) => open.setState({ pageId: id })} onNew={() => setEditing({ page: null })} />
      )}
      {editor}
    </>
  );
}

function PageList(props: { pages: Record<string, JournalPage>; deleted: string | null; dm: boolean; onOpen(id: string): void; onNew(): void }) {
  const { dm } = props;
  const roomId = useRoomView((s) => s.roomId);
  const members = useRoomView((s) => s.view?.members ?? EMPTY_MEMBERS);
  const { unread, seen } = useJournalSeen();
  const [collapsed, setCollapsed] = useState(() => readCollapsedFolders(roomId));
  const list = Object.values(props.pages);
  const groups = useMemo(() => groupPages(list), [props.pages]);
  const full = list.length >= LIMITS.journalPagesPerRoom;

  const toggle = (folder: string) => {
    const next = new Set(collapsed);
    if (!next.delete(folder)) next.add(folder);
    setCollapsed(next);
    writeCollapsedFolders(roomId, next);
  };

  return (
    <Together>
      {dm ? (
        <Together dense>
          {/* Saving a new page opens it, so Back from there finds this button by its id (features/panels.ts useSubpageFocus). */}
          <Acts>
            <Act disabled={full} onClick={props.onNew} data-opener="journal-new">
              New page…
            </Act>
          </Acts>
          {list.length >= LIMITS.journalPagesPerRoom * 0.9 ? (
            <Help>
              {list.length} of {LIMITS.journalPagesPerRoom} pages
            </Help>
          ) : null}
        </Together>
      ) : null}
      {list.length === 0 ? (
        <Empty>{dm ? "No pages yet. A page can be notes for you alone, something for every player to read, or a note for one player." : "No pages yet. Pages the DM shares with you show here."}</Empty>
      ) : null}
      {groups.map((group) => {
        const rows = (
          <Together dense>
            {group.pages.map((page) => (
              <PageRow
                key={page.id}
                id={page.id}
                leaving={page.id === props.deleted}
                title={page.title}
                detail={dm ? accessText(page.access, members) : null}
                mark={unread.has(page.id) ? (seen[page.id] ? "Updated" : "New") : null}
                onOpen={() => props.onOpen(page.id)}
              />
            ))}
          </Together>
        );
        const { folder } = group;
        if (folder === null) return <div key="">{rows}</div>;
        const fresh = group.pages.filter((p) => unread.has(p.id)).length;
        return (
          <Fold key={`folder:${folder}`} title={folder} value={folderHolds(group.pages.length, fresh)} open={!collapsed.has(folder)} onToggle={() => toggle(folder)}>
            {rows}
          </Fold>
        );
      })}
    </Together>
  );
}

/** What a folder holds, as its header says it: "3 pages · 1 new". */
export function folderHolds(pages: number, fresh: number): string {
  return `${pages} ${pages === 1 ? "page" : "pages"}${fresh > 0 ? ` · ${fresh} new` : ""}`;
}

/**
 * A page as a card row: its title, who reads it for the DM, and a Tag when
 * it is new or changed since this viewer read it. Back from the page finds
 * the row by the page's id, not its text: reading the page drops its Tag,
 * a rename changes its title and moves it, and two pages can share a title.
 * The row of a page on its way out (`leaving`) is not found, so focus goes to
 * a row that stays.
 */
export function PageRow(props: { id: string; leaving?: boolean; title: string; detail: string | null; mark: "New" | "Updated" | null; onOpen(): void }) {
  return (
    <GoRow detail={props.detail ?? undefined} value={props.mark ? <Tag tone="turn">{props.mark}</Tag> : undefined} opener={props.leaving ? undefined : `journal-${props.id}`} onClick={props.onOpen}>
      {props.title}
    </GoRow>
  );
}

function PageView(props: { page: JournalPage; dm: boolean; shown: boolean; onBack(): void; onDelete(id: string | null): void; onEdit(): void; close: PanelClose }) {
  const { page, dm } = props;
  const actions = useRoomActions();
  const members = useRoomView((s) => s.view?.members ?? EMPTY_MEMBERS);
  const { markRead } = useJournalSeen();
  const ui = useRoomUi();
  const scope = useRoomScope();
  const sceneShown = useRoomView((s) => s.sceneId !== null);
  // Pin to the map picks the Pin tool, so it goes with Map pins hidden on this device (docs/design/design-v1-features.md 3).
  const pinsShown = useModule("pins");

  // A page on screen is read, and stays read as it changes under the reader's eyes. A hidden sheet or side panel keeps it mounted, and what changed meanwhile counts as unread until it shows again.
  useEffect(() => {
    if (props.shown) markRead(page);
  }, [page, props.shown]);

  const reveal = (block: JournalBlock, revealed: boolean) => actions.dispatch({ t: "journal.reveal", pageId: page.id, blockId: block.id, revealed, ...(revealed ? { expect: revealExpect(page, block.id) } : {}) });
  const remove = () => {
    props.onDelete(page.id);
    if (actions.dispatch({ t: "journal.delete", pageId: page.id }, { onAnswer: () => props.onDelete(null) }) !== null) props.onBack();
    else props.onDelete(null);
  };
  // The phone's sheet closes first, so the map is free for the tap that places the pin (section 3.7).
  const pinToMap = (e: MouseEvent) => {
    const how = howStarted(e);
    props.close({ placing: true });
    scope.get(pinSlot).store.setState({ placing: { pageId: page.id, title: page.title }, paneId: null });
    beginPlacing(scope, ui, "pin", how);
  };

  return (
    // The page's title is the sheet's or side panel's header, so the body opens with who reads it and its folder.
    // One column that never grows past the panel, so a wide table scrolls in its own box (components/Markdown.tsx) rather than the whole page sideways.
    <article>
      <Parts>
        <Together>
          {dm || page.folder !== undefined ? (
            <Help>{[dm ? accessText(page.access, members) : null, page.folder !== undefined ? `In ${page.folder}` : null].filter(Boolean).join(" · ")}</Help>
          ) : null}
          {dm ? (
            <Acts>
              <Act icon="edit" onClick={props.onEdit}>
                Edit
              </Act>
              {pinsShown ? (
                <Act why={sceneShown ? undefined : NO_SCENE} {...partMark("pins")} onClick={pinToMap}>
                  Pin to the map
                </Act>
              ) : null}
            </Acts>
          ) : null}
          {dm && pinsShown && !sceneShown ? <Help>{NO_SCENE}</Help> : null}
          {page.blocks.length === 0 ? <Empty>{dm ? "This page is empty. Edit adds text." : "This page is empty."}</Empty> : null}
          {page.blocks.map((block) =>
            dm && block.secret ? (
              <SecretBlock key={block.id} revealed={block.secret.revealed} onReveal={(on) => reveal(block, on)}>
                <Markdown journal text={block.text} style={READING} />
              </SecretBlock>
            ) : (
              <Markdown key={block.id} journal text={block.text} style={READING} />
            ),
          )}
        </Together>
        {dm ? (
          <DeletePart key={page.id} about={page.id} lost="Every pin linked to it becomes DM only. Undo setup in Setup history brings both back." ask={`Delete ${page.title}?`} deed="Delete page" onRemove={remove}>
            Delete page
          </DeletePart>
        ) : null}
      </Parts>
    </article>
  );
}

const NO_SCENE = "There is no scene to pin it to yet. Make one in Scenes.";

const REVEAL = { players: "show" } as const;
const HIDE = { players: "hide" } as const;
/** Reveal turns into Hide where it stands, so it is as wide for both. */
const SECRET_FACES = [
  { ...REVEAL, words: "Reveal" },
  { ...HIDE, words: "Hide" },
];

const READING = { fontSize: theme.font.body14, lineHeight: 1.5 } as const;

/**
 * A secret block as the DM reads it: a dashed edge, and whether players see
 * it, with the one button that changes that. Reveal and Hide are their own
 * op, so an edit saved from an older draft never undoes one.
 */
function SecretBlock(props: { revealed: boolean; onReveal(revealed: boolean): void; children: ReactNode }) {
  // The second tap of a double tap on Hide would show the secret again.
  return (
    <section
      data-shows={props.revealed ? "revealed" : "secret"}
      aria-label={props.revealed ? "Revealed secret" : "Secret"}
      style={{
        display: "grid",
        gap: theme.space(1),
        padding: `${theme.space(2)}px ${theme.space(3)}px`,
        borderRadius: theme.radius.md,
        border: `${theme.line.strong}px dashed ${props.revealed ? theme.color.border : theme.color.warning}`,
      }}
    >
      <div style={{ display: "flex", alignItems: "center", gap: theme.space(2), flexWrap: "wrap" }}>
        <span style={{ flex: 1, fontSize: theme.font.small, fontWeight: theme.weight.bold, color: props.revealed ? theme.color.textMuted : theme.color.warning }}>
          {props.revealed ? "Revealed" : "Players don't see this"}
        </span>
        <Act {...(props.revealed ? HIDE : REVEAL)} faces={SECRET_FACES} onClick={() => props.onReveal(!props.revealed)}>
          {props.revealed ? "Hide" : "Reveal"}
        </Act>
      </div>
      {props.children}
    </section>
  );
}
