import { useEffect, useId, useMemo, useRef, useState, type CSSProperties } from "react";
import type { JournalAccess, JournalPage, Member } from "#shared/model.ts";
import { LIMITS } from "#shared/limits.ts";
import { MAX_NAME } from "#shared/protocol.ts";
import { Dialog, DiscardQuestion } from "../../components/Dialog.tsx";
import { Held } from "../../components/Held.tsx";
import { aboutOf, Act, ActionRow, Add, AskRow, ChooseLong, ChooseOne, Leave, Line, Main, Part, Parts, Remove, TickBox, Together, Type, TypeLong } from "../../components/kinds/index.ts";
import { Loading } from "../../components/Loading.tsx";
import { useGoneFocus, useMovedFocus } from "../../components/movedFocus.ts";
import { Notice } from "../../components/Notice.tsx";
import { Help, Note } from "../../components/Panel.tsx";
import { usePressGuard } from "../../components/rowsInPlace.ts";
import { useAnswersOnceRead } from "../../components/useAnswers.ts";
import { useAskedClose } from "../../components/useAskedClose.ts";
import { besideBox, KIND_SIZES } from "../../lib/kindLooks.ts";
import { theme } from "../../lib/theme.ts";
import { partMark } from "../modules/gate.ts";
import { useModule } from "../modules/Gate.tsx";
import { editNews } from "../edits/news.ts";
import { pageNow, pageParts, samePart } from "../edits/parts.ts";
import { exposed, pageSeen } from "../edits/readers.ts";
import { useEditorSave } from "../edits/useEditorSave.ts";
import { VersionsPage } from "../edits/Versions.tsx";
import { useReloadHold } from "../../state/reloadHold.ts";
import { useRoomActions, useRoomStore, useRoomUi, useRoomView } from "../../state/view.ts";
import { dateHeading } from "../clock/ties.ts";
import { draftDirty, draftFields, draftOf, emptyDraft, moveBlock, newBlockId, saveAnswer, saveDraft, sizeNote, type PageDraft } from "./draft.ts";
import { closedAnswerText, editDraft, pendingCloseText, saveAnswered, saveNotSent, saveSent, saveState } from "./pendingSave.ts";

const EMPTY_MEMBERS: Record<string, Member> = {};

type AccessMode = "dm" | "all" | "member";

/** Ways to add, side by side. Each is a line of its own, so one that wraps starts at the edge as the first does, and their tap areas stand as far apart as in one line. */
const ADDS: CSSProperties = { display: "flex", flexWrap: "wrap", columnGap: KIND_SIZES.hang + besideBox() };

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
  const actions = useRoomActions();
  const ui = useRoomUi();
  const store = useRoomStore();
  const clocked = useRoomView((s) => !!s.view?.clock);
  // Add the date reads the clock, so it goes with Date and time hidden on this device (docs/design/design-v1-features.md 3).
  const dateShown = useModule("time");
  const members = useRoomView((s) => s.view?.members ?? EMPTY_MEMBERS);
  const initial = useMemo(() => (props.page ? draftOf(props.page) : emptyDraft()), [props.page]);
  // The draft locks while a save is pending (pendingSave.ts), so nothing typed then is lost when the acknowledgment closes the editor.
  const [state, setState] = useState(() => saveState<PageDraft>(initial));
  const { failure } = state;
  const setDraft = (change: (d: PageDraft) => PageDraft) => setState((s) => editDraft(s, change));
  const [problems, setProblems] = useState<string[]>([]);
  const [leaving, setLeaving] = useState(false);
  // A new page's id, made as its first save is sent and kept, so a save sent again after a lost answer edits the page
  // the first one made. Never made as the editor opens: the room takes a new id only within minutes of its making
  // (docs/design/design-v1-player-limits.md 3.4). Answers arrive between renders, so they read the ref.
  const [newPageId, setNewPageId] = useState<string | null>(null);
  const newPageRef = useRef<string | null>(null);
  const keepPageId = (id: string) => {
    newPageRef.current = id;
    setNewPageId(id);
  };
  const pageId = props.page?.id ?? newPageId ?? "";
  // The page as it stands now: a new page once a save of it went through, or the page after other edits since this one opened.
  const live = useRoomView((s) => s.view?.journal[pageId]);
  // The page its Save is an edit of: the one it opened with, or a new one that landed unheard.
  const from = props.page ?? live ?? null;
  /** What the field said when the person chose who can read the page, null until they do. Up to then it follows the room, or it would call a page shared meanwhile hidden, and a press on DM only would change nothing. */
  const [chosenOver, setChosenOver] = useState<JournalAccess | null>(null);
  const draft = useMemo((): PageDraft => (from && chosenOver === null ? { ...state.draft, access: live?.access ?? from.access } : state.draft), [state.draft, from, live, chosenOver]);
  // What Save compares the draft with.
  const basis = useMemo(() => from && { ...from, access: chosenOver ?? live?.access ?? from.access }, [from, live, chosenOver]);
  const edit = useEditorSave({
    name: `Journal page ${from?.title}`,
    target: { t: "journal.update", pageId },
    onSaved: () => props.onSaved(pageId),
    onProblem: (why, refusal) => {
      const answer = refusal ? saveAnswer("refused", refusal) : why !== undefined ? saveAnswer("refused", { code: "invalid", message: why, text: why }) : saveAnswer("unknown");
      if (answer.kind === "kept") setState((s) => saveNotSent(s, answer.problem));
    },
    onDiscard: props.onClose,
  });
  const { clash } = edit;
  const saving = state.pending || edit.saving;
  const connected = useRoomView((s) => s.connection === "open");
  const folderList = useId();
  const accessHelp = useId();
  const problemsRef = useRef<HTMLDivElement>(null);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const dirty = draftDirty(basis ? { ...initial, access: basis.access } : initial, draft);
  useReloadHold(dirty);
  // An id's length counts toward the page's size, so a page not yet saved is sized as it will be sent.
  const size = sizeNote(live ?? props.page, draft, pageId || SIZED_ID);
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
    if (problems.length > 0 || failure !== null) problemsRef.current?.scrollIntoView({ block: "nearest" });
  }, [problems, failure]);

  // A pending save was sent as it is and still lands, so closing then discards nothing: no question, and a word on where the save stands.
  const askedClose = useAskedClose({ dirty, asking: leaving, ask: () => setLeaving(true), stay: () => setLeaving(false), close: props.onClose });
  const close = () => {
    if (saving) {
      ui.notify(pendingCloseText("page", connected));
      props.onClose();
      return;
    }
    askedClose();
  };

  /**
   * The draft stays until the server has taken it (draft.ts saveAnswer): a
   * refused page snaps back out of the view, and closing at once would lose
   * everything typed with it. The answer is shown here, not in a toast,
   * which this dialog would cover.
   */
  const save = () => {
    if (saving) return;
    // A new page whose earlier save went through, unheard, is now an edit of that page.
    const id = props.page?.id ?? newPageRef.current ?? actions.newId();
    const savedId = () => props.page?.id ?? newPageRef.current ?? id;
    const result = saveDraft(basis, draft, id, live ?? props.page);
    if (result.kind === "invalid") {
      setProblems(result.problems);
      return;
    }
    if (result.kind === "unchanged") {
      props.onSaved(savedId());
      return;
    }
    setProblems([]);
    if (result.op.t === "journal.update") {
      setState((s) => ({ ...s, failure: null }));
      edit.save(pageParts(basis!, result.op.patch), pageSeen(live && read(performance.now()) ? live : from!));
      return;
    }
    const n = actions.dispatch(result.op, {
      quiet: true,
      onAnswer: (answer, refusal) => {
        if (!mounted.current) {
          // Closed while pending: no draft is left to show why, so a failure says so in a toast.
          const text = closedAnswerText("page", answer, refusal);
          if (text) ui.notify(text, "error");
          return;
        }
        const outcome = saveAnswer(answer, refusal);
        if (outcome.kind === "saved") {
          props.onSaved(savedId());
          return;
        }
        setState((s) => saveAnswered(s, outcome).state);
      },
      // The store gives the page a fresh id where the room would refuse this one (OnRemint), and the editor follows it.
      onRemint: (ids) => {
        const next = ids.get(savedId());
        if (next && !props.page) keepPageId(next);
      },
    });
    if (n === null) {
      setState((s) => saveNotSent(s, "The page could not be sent. Your text is still here."));
      return;
    }
    if (!props.page && newPageRef.current === null) keepPageId(id);
    setState(saveSent);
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
        <AskRow about={aboutOf(state.draft)} leave="Keep editing" onLeave={() => setLeaving(false)} onRemove={props.onClose}>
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
  const news = useMemo(() => {
    if (!from || !live || saving || clash) return null;
    const target = { t: "journal.update", pageId } as const;
    // One who has not chosen who can read it changed nothing there, whatever the field says by now.
    const parts = chosenOver === null ? pageNow(from, live, { ...draftFields(draft), access: from.access }) : pageNow(basis!, live, draftFields(draft));
    const mine = Object.fromEntries(parts.filter((p) => !samePart(p.mine, p.base)).map((p) => [p.part, p]));
    return [editNews("This page has", target, parts), exposed({ journal: { [pageId]: live }, members }, { target, parts: mine, seen: pageSeen(from) })].filter((words) => words !== null).join(" ") || null;
  }, [from, basis, chosenOver, live, saving, clash, draft, pageId, members]);
  const read = useAnswersOnceRead(news ?? "");
  const status = leaving ? (
    <DiscardQuestion />
  ) : saving ? (
    <Loading text={connected ? "Saving the page…" : "Waiting for the connection to save…"} />
  ) : null;

  const dialog = { title: props.page ? `Edit ${props.page.title}` : "New page", width: "md", phone: "fill", onClose: close, news, footer, status } as const;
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
      {/* Disabled as a whole while a save is pending: every field, picker and block button at once, as editDraft refuses their edits. */}
      <Held held={saving} aria-busy={saving}>
        <Parts>
          <Part>
            {failure !== null ? (
              <div ref={problemsRef}>
                <Notice tone="danger" role="alert">
                  {failure}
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
            <Type label="Title" value={draft.title} maxLength={MAX_NAME} placeholder="Old map of the crypt" autoFocus={props.page === null} onChange={(e) => set({ title: e.target.value })} />
            <div>
              <Type
                label="Folder"
                hint="Pages in one folder sit together in the Journal. Leave it empty for none."
                value={draft.folder}
                maxLength={LIMITS.folderNameChars}
                placeholder="No folder"
                list={folderList}
                onChange={(e) => set({ folder: e.target.value })}
              />
              <datalist id={folderList}>
                {props.folders.map((f) => (
                  <option key={f} value={f} />
                ))}
              </datalist>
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
          <Part title="Text" about="Markdown: **bold**, *italic*, # headings, - lists, 1. numbered lists, &gt; quotes and [links](https://example.com). A secret stays hidden from players until you reveal it on the page.">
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
                  <Add disabled={full} onClick={() => addBlock("", false)}>
                    Add text
                  </Add>
                </Line>
                <Line>
                  <Add disabled={full} onClick={() => addBlock("", true)}>
                    Add a secret
                  </Add>
                </Line>
                {clocked && dateShown ? (
                  // Read when pressed, so the editor does not redraw at every clock change. The date is the clock's at this moment, as the Log would write it.
                  <Line>
                    <Add
                      disabled={full}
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
              {full ? <Help>A page holds at most {LIMITS.journalBlocksPerPage} blocks.</Help> : null}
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
