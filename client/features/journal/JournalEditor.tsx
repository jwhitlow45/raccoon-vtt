import { useEffect, useId, useMemo, useRef, useState, type CSSProperties } from "react";
import type { EditTarget } from "#shared/edits.ts";
import type { JournalAccess, JournalPage, Member } from "#shared/model.ts";
import { LIMITS } from "#shared/limits.ts";
import { stableStringify } from "#shared/project.ts";
import { MAX_NAME } from "#shared/protocol.ts";
import { Dialog, DiscardQuestion } from "../../components/Dialog.tsx";
import { Held } from "../../components/Held.tsx";
import { aboutOf, Act, ActionRow, Add, AskRow, ChooseLong, ChooseOne, Leave, Line, Main, Part, Parts, Remove, TickBox, Together, Type, TypeLong } from "../../components/kinds/index.ts";
import { Loading } from "../../components/Loading.tsx";
import { useGoneFocus, useMovedFocus } from "../../components/movedFocus.ts";
import { Notice } from "../../components/Notice.tsx";
import { Help, Note } from "../../components/Panel.tsx";
import { usePressGuard } from "../../components/rowsInPlace.ts";
import { useNewsOnceRead } from "../../components/useAnswers.ts";
import { useAskedClose } from "../../components/useAskedClose.ts";
import { besideBox, GAPS, KIND_SIZES } from "../../lib/kindLooks.ts";
import { theme } from "../../lib/theme.ts";
import { partMark } from "../modules/gate.ts";
import { useModule } from "../modules/Gate.tsx";
import { pageWouldShow } from "../edits/kept.ts";
import { editNews } from "../edits/news.ts";
import { pageNow, pageParts, samePart } from "../edits/parts.ts";
import { pageSeen } from "../edits/readers.ts";
import { useEditorSave } from "../edits/useEditorSave.ts";
import { VersionsPage } from "../edits/Versions.tsx";
import { useReloadHold } from "../../state/reloadHold.ts";
import { useIdsNow, useRoomStore, useRoomUi, useRoomView } from "../../state/view.ts";
import { dateHeading } from "../clock/ties.ts";
import { cleanTitle, draftDirty, draftFields, draftOf, emptyDraft, moveBlock, newBlockId, saveDraft, sizeNote, type PageDraft } from "./draft.ts";
import { pendingCloseText } from "./pendingSave.ts";

const EMPTY_MEMBERS: Record<string, Member> = {};

type PageTarget = Extract<EditTarget, { t: "journal.update" }>;
type AccessMode = "dm" | "all" | "member";

const BLOCKS_FULL = `A page holds at most ${LIMITS.journalBlocksPerPage} blocks.`;

/** Ways to add, side by side. Each is a line of its own, so one that wraps starts at the edge as the first does, and their tap areas stand as far apart as in one line. */
const ADDS: CSSProperties = { display: "flex", flexWrap: "wrap", columnGap: KIND_SIZES.hang + besideBox() };

/** The title and the folder on one line, so the text below starts in view. They stand under each other only where the title would show too few of its words. */
const NAMES: CSSProperties = { display: "flex", flexWrap: "wrap", rowGap: GAPS.groups, columnGap: GAPS.group };

/** A stand-in id of a real one's length, for the size of a page whose id is made only as it is saved. */
const SIZED_ID = "00000000-0000-7000-8000-000000000000";

/**
 * A journal page's editor (docs/design/design-v1-dm-tools.md 3.7), for the DM:
 * full screen on a phone, a dialog from 600 px up. The title, the folder,
 * who can read it, and the blocks, each a text area with a Secret checkbox,
 * move up and down, and delete.
 *
 * The whole page is one draft and Save sends one op, so an edit is one undo
 * step. A page someone else saved meanwhile says so under the title, and
 * Save keeps their change beside this one, block by block and paragraph by
 * paragraph. Where both changed the same one, it shows both versions to
 * choose from (edits/kept.ts). Leaving with unsaved changes asks once.
 * Whether a secret is revealed is not the editor's: Reveal and Hide on the
 * page itself are their own op.
 *
 * While a save is pending, the fields sit in a held group and take
 * the disabled look, and Save, outside it in the footer, shows busy.
 */
export function JournalEditor(props: { page: JournalPage | null; folders: readonly string[]; onClose(): void; onSaved(pageId: string): void }) {
  const ui = useRoomUi();
  const store = useRoomStore();
  const clocked = useRoomView((s) => !!s.view?.clock);
  // Add the date reads the clock, so it goes with Date and time hidden on this device (docs/design/design-v1-features.md 3).
  const dateShown = useModule("time");
  const members = useRoomView((s) => s.view?.members ?? EMPTY_MEMBERS);
  const initial = useMemo(() => (props.page ? draftOf(props.page) : emptyDraft()), [props.page]);
  const [typed, setTyped] = useState(initial);
  const [problems, setProblems] = useState<string[]>([]);
  const [leaving, setLeaving] = useState(false);
  // The page as it stands now, after other edits since this one opened.
  const from = useIdsNow(props.page);
  const live = useRoomView((s) => (from ? s.view?.journal[from.id] : undefined));
  /** What the field said when the person chose who can read the page, null until they do. Up to then it follows the room, or it would call a page shared meanwhile hidden, and a press on DM only would change nothing. */
  const [chosenOver, setChosenOver] = useState<JournalAccess | null>(null);
  const draft = useMemo((): PageDraft => (from && chosenOver === null ? { ...typed, access: live?.access ?? from.access } : typed), [typed, from, live, chosenOver]);
  // What Save compares the draft with.
  const basis = useMemo(() => from && { ...from, access: chosenOver ?? live?.access ?? from.access }, [from, live, chosenOver]);
  const edit = useEditorSave({
    name: `Journal page ${from?.title ?? cleanTitle(typed.title)}`,
    onSaved: (saved) => props.onSaved(from?.id ?? (saved!.target as PageTarget).pageId),
    onDiscard: props.onClose,
  });
  const { clash, saving, problem } = edit;
  // Nothing typed while a save is on its way would be in it, and the answer closes the editor.
  const setDraft = (change: (d: PageDraft) => PageDraft) => setTyped((d) => (saving ? d : change(d)));
  const connected = useRoomView((s) => s.connection === "open");
  const folderList = useId();
  const accessHelp = useId();
  const problemsRef = useRef<HTMLDivElement>(null);
  const dirty = draftDirty(basis ? { ...initial, access: basis.access } : initial, draft);
  useReloadHold(dirty);
  // An id's length counts toward the page's size, so a page not yet saved is sized as it will be sent.
  const size = sizeNote(live ?? from, draft, from?.id ?? SIZED_ID);
  const players = Object.values(members)
    .filter((m) => m.kind === "player")
    .sort((a, b) => a.name.localeCompare(b.name));
  const mode: AccessMode = typeof draft.access === "object" ? "member" : draft.access;
  const set = (patch: Partial<PageDraft>) => setDraft((d) => ({ ...d, ...patch }));
  const setBlock = (index: number, patch: Partial<PageDraft["blocks"][number]>) =>
    setDraft((d) => ({ ...d, blocks: d.blocks.map((b, i) => (i === index ? { ...b, ...patch } : b)) }));
  /** The block just added takes the focus, since it is there to be typed in. On the button, the first space typed would add one more. */
  const added = useRef<string | null>(null);
  const addBlock = (text: string, secret: boolean) => {
    const id = newBlockId();
    added.current = id;
    setDraft((d) => ({ ...d, blocks: [...d.blocks, { id, text, secret }] }));
  };
  const full = draft.blocks.length >= LIMITS.journalBlocksPerPage;
  const blockIds = draft.blocks.map((b) => b.id);
  const moveFocus = useMovedFocus(blockIds);
  const { list: blockList, going } = useGoneFocus<HTMLDivElement>(blockIds, '[data-kind="removeIcon"]', '[data-kind="add"]');
  // A block that an arrow has moved leaves another one's arrow there, and one that goes brings up the next one's bin.
  const moved = usePressGuard(blockIds);

  useEffect(() => {
    if (problems.length > 0 || problem !== null) problemsRef.current?.scrollIntoView({ block: "nearest" });
  }, [problems, problem]);

  // A pending save was sent as it is and still lands, so closing then discards nothing: no question, and a word on where the save stands.
  const leave = () => {
    edit.discard();
    props.onClose();
  };
  const askedClose = useAskedClose({ dirty, asking: leaving, ask: () => setLeaving(true), stay: () => setLeaving(false), close: leave });
  const close = () => {
    if (saving) {
      ui.notify(pendingCloseText("page", connected));
      props.onClose();
      return;
    }
    askedClose();
  };

  /** The draft stays until the room has taken it, and what became of the save is shown here, not in a toast, which this dialog would cover. */
  const save = () => {
    if (saving || (news !== null && read.brings())) return;
    const result = saveDraft(basis, draft, from?.id ?? edit.newId(), live ?? from);
    setProblems(result.kind === "invalid" ? result.problems : []);
    if (result.kind === "invalid") return;
    const target: PageTarget = { t: "journal.update", pageId: from?.id ?? "" };
    if (result.kind === "unchanged") edit.save(target, {});
    else if (result.op.t === "journal.create") edit.create(result.op);
    else edit.save(target, pageParts(basis!, result.op.patch), pageSeen(live && shows !== null && read.answers(performance.now()) ? live : from!));
  };

  const choose = (access: JournalAccess) => {
    setChosenOver((was) => was ?? draft.access);
    set({ access });
  };
  const pickMode = (next: AccessMode) => {
    if (next === mode) return;
    const access: JournalAccess = next === "member" ? { member: players[0]?.id ?? "" } : next;
    choose(access);
  };

  // Close asks, and Keep editing puts Save back, so the second tap of a double tap does nothing in either.
  const footer = (
    <div data-shows={leaving ? "leaving" : "editing"} style={{ flex: "1 1 100%", minWidth: 0 }}>
      {leaving ? (
        <AskRow about={aboutOf(typed)} leave="Keep editing" onLeave={() => setLeaving(false)} onRemove={leave}>
          Discard
        </AskRow>
      ) : clash ? (
        <ActionRow leave={<Leave onClick={edit.back}>Back to editing</Leave>} />
      ) : (
        <ActionRow
          leave={<Leave onClick={close}>{saving ? "Close" : "Cancel"}</Leave>}
          main={
            <Main busy={saving} busyWords="Saving" onClick={save}>
              Save
            </Main>
          }
        />
      )}
    </div>
  );
  const [news, shows] = useMemo((): [string | null, string | null] => {
    if (!from || !live || saving || clash) return [null, null];
    const target: PageTarget = { t: "journal.update", pageId: from.id };
    // One who has not chosen who can read it changed nothing there, whatever the field says by now.
    const parts = chosenOver === null ? pageNow(from, live, { ...draftFields(draft), access: from.access }) : pageNow(basis!, live, draftFields(draft));
    const mine = Object.fromEntries(parts.filter((p) => !samePart(p.mine, p.base)).map((p) => [p.part, p]));
    const shows = pageWouldShow(live, members, mine, pageSeen(from));
    return [[editNews("This page has", target, parts), shows].filter((words) => !!words).join(" ") || null, shows];
  }, [from, basis, chosenOver, live, saving, clash, draft, members]);
  // The same words can come of another change of the page.
  const read = useNewsOnceRead(news && live ? stableStringify([news, pageSeen(live)]) : "");
  const status = leaving ? (
    <DiscardQuestion />
  ) : saving ? (
    <Loading text={connected ? "Saving the page…" : "Waiting for the connection to save…"} />
  ) : null;

  const dialog = { title: props.page ? `Edit ${props.page.title}` : "New page", width: "md", phone: "fill", onClose: close, news, onNews: read.onNews, footer, status } as const;
  if (clash)
    return (
      <Dialog {...dialog} backClose>
        <Held held={saving} aria-busy={saving}>
          <VersionsPage edit={clash} onSettle={edit.settle} />
        </Held>
      </Dialog>
    );
  return (
    <Dialog {...dialog} backClose>
      {/* Disabled as a whole while a save is pending: every field, picker and block button at once. */}
      <Held held={saving} aria-busy={saving}>
        <Parts>
          <Part>
            {problem !== null ? (
              <div ref={problemsRef}>
                <Notice tone="danger" role="alert">
                  {problem}
                </Notice>
              </div>
            ) : null}
            {problems.length > 0 ? (
              <div ref={problemsRef}>
                <Notice tone="danger" role="alert">
                  <strong>Fix these first:</strong>
                  {problems.map((p) => (
                    <span key={p} style={{ display: "block" }}>
                      {p}
                    </span>
                  ))}
                </Notice>
              </div>
            ) : null}
            <div style={NAMES}>
              <div style={{ flex: "3 1 180px", minWidth: 0 }}>
                <Type label="Title" value={draft.title} maxLength={MAX_NAME} placeholder="Old map of the crypt" autoFocus={props.page === null} onChange={(e) => set({ title: e.target.value })} />
              </div>
              <div style={{ flex: "2 1 130px", minWidth: 0 }}>
                <Type label="Folder" value={draft.folder} maxLength={LIMITS.folderNameChars} placeholder="No folder" list={folderList} onChange={(e) => set({ folder: e.target.value })} />
                <datalist id={folderList}>
                  {props.folders.map((f) => (
                    <option key={f} value={f} />
                  ))}
                </datalist>
              </div>
            </div>
          </Part>
          <Part title="Who can read it">
            <Together>
              <ChooseOne<AccessMode>
                label="Who can read it"
                describedBy={accessHelp}
                fill
                value={mode}
                choices={[
                  { value: "dm", label: "DM only" },
                  { value: "all", label: "Everyone" },
                  { value: "member", label: "One player" },
                ]}
                onChange={pickMode}
              />
              {/* About as long as each other, so a page shared meanwhile does not move the text below by a line. */}
              <Help id={accessHelp}>{mode === "dm" ? "Only DMs can read this page. Players do not see it or any pin linked to it." : mode === "all" ? "Every player can read this page, but not its secrets until you reveal them." : "Only that player and the DM can read it. Secrets stay hidden until you reveal them."}</Help>
              {mode === "member" ? (
                players.length > 0 ? (
                  <ChooseLong label="Player" value={typeof draft.access === "object" ? draft.access.member : ""} onChange={(e) => choose({ member: e.target.value })}>
                    {players.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.name}
                      </option>
                    ))}
                  </ChooseLong>
                ) : (
                  <Note>No players have joined yet. Pick DM only or Everyone until they do.</Note>
                )
              ) : null}
            </Together>
          </Part>
          <Part title="Text">
            {draft.blocks.length > 0 ? (
              <div ref={blockList} {...moved}>
                <Together>
                  {draft.blocks.map((block, i) => (
                    <BlockEditor
                      key={block.id}
                      id={block.id}
                      index={i}
                      count={draft.blocks.length}
                      text={block.text}
                      secret={block.secret}
                      added={block.id === added.current}
                      onText={(text) => setBlock(i, { text })}
                      onSecret={(secret) => setBlock(i, { secret })}
                      onMove={(delta) => {
                        moveFocus();
                        setDraft((d) => moveBlock(d, i, delta));
                      }}
                      onDelete={() => {
                        going(i);
                        setDraft((d) => ({ ...d, blocks: d.blocks.filter((_, j) => j !== i) }));
                      }}
                    />
                  ))}
                </Together>
              </div>
            ) : null}
            <Together>
              <div style={ADDS}>
                <Line>
                  <Add why={full ? BLOCKS_FULL : undefined} onClick={() => addBlock("", false)}>
                    Add text
                  </Add>
                </Line>
                <Line>
                  <Add why={full ? BLOCKS_FULL : undefined} onClick={() => addBlock("", true)}>
                    Add a secret
                  </Add>
                </Line>
                {clocked && dateShown ? (
                  // Read when pressed, so the editor does not redraw at every clock change. The date is the clock's at this moment, as the Log would write it.
                  <Line>
                    <Add
                      why={full ? BLOCKS_FULL : undefined}
                      {...partMark("time")}
                      onClick={() => {
                        const view = store.getState().view;
                        if (!view?.clock) return;
                        // The heading ends its line, so what is typed next stands under it and not in it.
                        addBlock(`${dateHeading(view.clock, view.encounter)}\n`, false);
                      }}
                    >
                      Add the date
                    </Add>
                  </Line>
                ) : null}
              </div>
              <Help>A secret stays hidden from players until you reveal it on the page.</Help>
              {full ? <Help>{BLOCKS_FULL}</Help> : null}
              {size ? (
                size.over ? (
                  <p role="alert" style={{ margin: 0, fontSize: theme.font.small, lineHeight: theme.leading.body, color: theme.color.dangerText }}>
                    {size.text}
                  </p>
                ) : (
                  <Help>{size.text}</Help>
                )
              ) : null}
            </Together>
          </Part>
        </Parts>
      </Held>
    </Dialog>
  );
}

/** The browser puts the caret before the words that a box comes with, such as the date, and what is typed would break its heading. */
const caretAtEnd = (box: HTMLTextAreaElement | null) => box?.setSelectionRange(box.value.length, box.value.length);

function BlockEditor(props: {
  id: string;
  index: number;
  count: number;
  text: string;
  secret: boolean;
  /** It comes up under the focus. */
  added: boolean;
  onText(text: string): void;
  onSecret(secret: boolean): void;
  onMove(delta: -1 | 1): void;
  onDelete(): void;
}) {
  const n = props.index + 1;
  const long = props.text.length > LIMITS.journalBlockChars * 0.9;
  return (
    <section
      aria-label={props.secret ? `Secret block ${n}` : `Block ${n}`}
      style={{
        display: "grid",
        gap: theme.space(2),
        padding: theme.space(3),
        borderRadius: theme.radius.md,
        border: props.secret ? `${theme.line.strong}px dashed ${theme.color.warning}` : `${theme.line.border}px solid ${theme.color.border}`,
        background: theme.color.bg,
      }}
    >
      <Line dense>
        <div style={{ flex: "1 1 110px" }}>
          <TickBox checked={props.secret} onChange={props.onSecret} label="Secret" />
        </div>
        <Line dense>
          <Act alone="boxed" icon="arrowUp" why={props.index === 0 ? "It is the first already." : undefined} onClick={() => props.onMove(-1)}>
            {`Move block ${n} up`}
          </Act>
          <Act alone="boxed" icon="arrowDown" why={props.index === props.count - 1 ? "It is the last already." : undefined} onClick={() => props.onMove(1)}>
            {`Move block ${n} down`}
          </Act>
          {/* Not the line's own child, so it does not hang past the line's end (globals.css): asking again it wears a box, which ends where the field under it does. */}
          <div style={{ display: "flex" }}>
            <Remove about={props.id} alone onRemove={props.onDelete}>
              {`Delete block ${n}`}
            </Remove>
          </div>
        </Line>
      </Line>
      <TypeLong
        label={props.secret ? `Secret ${n}` : `Text ${n}`}
        value={props.text}
        maxLength={LIMITS.journalBlockChars}
        rows={5}
        ref={props.added ? caretAtEnd : undefined}
        autoFocus={props.added}
        placeholder={props.secret ? "What players learn when you reveal it" : "What the page says"}
        onChange={(e) => props.onText(e.target.value)}
      />
      {long ? (
        <Help>
          {props.text.length.toLocaleString("en-US")} of {LIMITS.journalBlockChars.toLocaleString("en-US")} characters. Add another block for more.
        </Help>
      ) : null}
    </section>
  );
}
