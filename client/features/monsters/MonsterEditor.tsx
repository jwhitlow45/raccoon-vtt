import { useEffect, useMemo, useRef, useState, type ChangeEvent, type ReactNode, type RefObject } from "react";
import { ABILITY_KEYS, CR_VALUES, type Actor, type Character, type CompanionBlock, type CustomMonster, type MonsterSize, type StatBlock, type StatBlockEntry } from "#shared/model.ts";
import { LIMITS, serializedBytes } from "#shared/limits.ts";
import type { EditTarget } from "#shared/edits.ts";
import { companionBlockInputSchema, MAX_LEGENDARY_USES, MAX_NAME, monsterInputSchema } from "#shared/protocol.ts";
import { tokenUses } from "#shared/srd/monsters.ts";
import { ABILITY_ABBR } from "#shared/rules/skills.ts";
import {
  abilityMod,
  hpAverage,
  legendaryUses,
  proficiencyBonus,
  SECTIONS,
  signed,
  SIZE_WORDS,
  SPEED_WORDS,
  speedsOf,
  statBlockMarkdown,
  type SectionKey,
} from "#shared/statBlock.ts";
import { Dialog, DiscardQuestion } from "../../components/Dialog.tsx";
import { Held } from "../../components/Held.tsx";
import { aboutOf, Act, ActFile, ActionRow, Acts, Add, AskRow, ChooseLong, FillIn, Leave, Line, Main, Part, Parts, Remove, Together, Type, TypeAlone, TypeLong } from "../../components/kinds/index.ts";
import { Markdown } from "../../components/Markdown.tsx";
import { Notice } from "../../components/Notice.tsx";
import { Loading } from "../../components/Loading.tsx";
import { useGoneFocus, useMovedFocus } from "../../components/movedFocus.ts";
import { Help } from "../../components/Panel.tsx";
import { usePressGuard } from "../../components/rowsInPlace.ts";
import { useAskedClose } from "../../components/useAskedClose.ts";
import { theme } from "../../lib/theme.ts";
import type { OpAnswer, OpRefusal, UnknownCause } from "../../state/types.ts";
import { useReloadHold } from "../../state/reloadHold.ts";
import { useRoomActions, useRoomStore, useRoomUi, useRoomView } from "../../state/view.ts";
import { usePreview } from "../dm/previewContext.ts";
import { meets, settleEdit, type Choice, type KeptEdit, type OnSaveEnd, type SaveEnd } from "../edits/kept.ts";
import { editNews } from "../edits/news.ts";
import { blockNow, blockParts } from "../edits/parts.ts";
import { useEdits } from "../edits/useEdits.ts";
import { VersionsPage } from "../edits/Versions.tsx";
import { pendingCloseText } from "../journal/pendingSave.ts";
import { ownsCharacter } from "../tokens/access.ts";
import { thisDevice } from "../uvtt/limits.ts";
import { answerSave, markSent, openSave, planSave, saveGone, saveHeld, settleSave, type BlockLive, type BlockSave, type SaveResult } from "./blockSave.ts";
import { blockLines, blockSaveOutcome, isDirty, issueText, lateBlockSaveText, tidy, withCr, withImage, withScore } from "./draft.ts";
import { MonsterImageField } from "./MonsterImage.tsx";
import { parseStatBlockText } from "./parse.ts";
import {
  DROP_TEXT,
  dropRead,
  FILE_ACCEPT,
  FILE_LABEL,
  FILE_REPLACE_LABEL,
  finishRead,
  guardDrops,
  NO_READS,
  noticeOf,
  readable,
  readFile,
  READING_TEXT,
  REFUSED_TEXT,
  saveWaits,
  startRead,
  type DropWindow,
  type FileNotice,
  type FileOutcome,
  type ReadGate,
} from "./statBlockFile.ts";

/**
 * The custom monster editor (features section 15): every line of a 2024
 * stat block, for a monster the DM enters from a book the group owns. A
 * pasted stat block fills every field at once, for the DM to check and fix,
 * and so does a stat block file, picked or dropped on the editor
 * (docs/design/design-v1-stat-block-file.md 2).
 *
 * The whole block is one draft in this dialog and one op on Save, so an
 * edit is one undo step and one change for any other DM's device. A new
 * monster is a `monster.create`. An edit sends only the lines it changed,
 * diffed against the block as the editor opened it, so a line someone
 * else changed meanwhile is kept. Where both changed one line in a way that
 * can't be put together, Save shows both versions to choose from
 * (edits/kept.ts).
 *
 * With `block` it edits a character's stat block for its companions
 * (docs/design/design-v1-companion-stat-blocks.md 6.2) for the DM or the
 * character's players, and its Save waits for the server's answer, so a
 * refusal (a cap, the saves budget, a full room) shows here with the draft
 * intact. A block or character that leaves this device's view meanwhile
 * keeps the draft for copying and can no longer be saved.
 */

const SIZE_OPTIONS = (Object.keys(SIZE_WORDS) as MonsterSize[]).map((value) => ({ value, label: SIZE_WORDS[value] }));

const PREVIEW_FACES = [{ words: "Preview" }, { words: "Edit" }];

const ADD_LABELS: Record<SectionKey, string> = {
  traits: "Add a trait",
  actions: "Add an action",
  bonusActions: "Add a Bonus Action",
  reactions: "Add a Reaction",
  legendaryActions: "Add a Legendary Action",
};

export function MonsterEditor(props: {
  /** The monster being edited, or null for a new one. */
  monster: CustomMonster | null;
  initial: StatBlock;
  /** A character's companion stat block instead of a room monster: the one being edited, or null for a new one, and the SRD monster a copy came from. */
  block?: { character: Pick<Character, "id" | "name">; existing: CompanionBlock | null; fromSrd?: string };
  /** Opens with the paste box ready, for "Paste a stat block". */
  paste?: boolean;
  onClose(): void;
  /** The draft is saved. A character's block comes with the block as the view holds it then. */
  onSaved(id: string, block?: CompanionBlock): void;
}) {
  const actions = useRoomActions();
  const ui = useRoomUi();
  const store = useRoomStore();
  /*
   * What the editor opened with, kept whatever the props say later: the
   * block or monster it saves, and the lines its draft started from. A
   * caller passing the live block, or a link that moves to another block
   * meanwhile, never retargets the save or moves the baseline.
   */
  const [opened] = useState(() => ({ monster: props.monster, block: props.block, initial: props.initial }));
  const target = opened.block;
  const [draft, setDraft] = useState<StatBlock>(opened.initial);
  const [pasteOpen, setPasteOpen] = useState(props.paste ?? false);
  const [pasted, setPasted] = useState("");
  const [readBack, setReadBack] = useState<string[] | null>(null);
  const [errors, setErrors] = useState<string[]>([]);
  // The server's refusal of a block's save, which the problem list heads as not saved rather than as fields to fix.
  const [refused, setRefused] = useState(false);
  const [preview, setPreview] = useState(false);
  const [leaving, setLeaving] = useState(false);
  // While the image picker or crop dialog is open over this one, Escape is theirs to close.
  const [imageOpen, setImageOpen] = useState(false);
  // A stat block file's read (statBlockFile.ts). Its answer and the drop guard arrive between renders, so the read in progress lives in a ref.
  const [fileNotice, setFileNotice] = useState<FileNotice | null>(null);
  const reads = useRef(NO_READS);
  const [reading, setReading] = useState(false);
  const [dragging, setDragging] = useState(false);
  const draggingNow = useRef(false);
  const topBox = useRef<HTMLElement>(null);
  const [accept] = useState(() => (thisDevice() === "computer" ? FILE_ACCEPT : ""));
  const problems = useRef<HTMLDivElement>(null);
  // Past the saves budget, Save stays off until this moment (docs/design/design-v1-companion-stat-blocks.md 3.5).
  const [retryAt, setRetryAt] = useState<number | null>(null);
  // A new block's id, made as its first save is sent and kept, so a save sent again after a lost answer finds the
  // first one rather than making two. Never made as the editor opens: the room takes a new id only within minutes
  // of its making (docs/design/design-v1-player-limits.md 3.4), and an editor can stay open far longer. Answers
  // arrive between renders, so they read the ref, and the render reads the state.
  const [newBlockId, setNewBlockId] = useState<string | null>(null);
  const blockIdRef = useRef<string | null>(target?.existing?.id ?? null);
  const blockId = target?.existing?.id ?? newBlockId ?? "";
  const keepBlockId = (id: string) => {
    blockIdRef.current = id;
    setNewBlockId(id);
  };
  // A block's save waits for its answer (blockSave.ts). The machine's state is read by answers that arrive between renders, so it lives in a ref.
  const machine = useRef<BlockSave>(openSave(target?.existing ? blockLines(target.existing) : null));
  const [creating, setCreating] = useState(false);
  const [checking, setChecking] = useState(false);
  const stored = useRoomView((s) => (target ? s.view?.companionBlocks?.[blockId] : undefined));
  const keeper = useRoomView((s) => (target ? s.view?.characters?.[target.character.id] : undefined));
  const monsterNow = useRoomView((s) => (opened.monster ? s.view?.monsters?.[opened.monster.id] : undefined));
  const snapshots = useRoomView((s) => s.snapshots ?? 0);
  const you = useRoomView((s) => s.you);
  const characterYours = keeper !== undefined && (you?.role === "dm" || ownsCharacter(you?.memberId, keeper));
  const gone = target ? saveGone(machine.current, { stored: stored ? blockLines(stored) : undefined, snapshots }, characterYours) : opened.monster !== null && monsterNow === undefined;
  /*
   * An answer that comes after Cancel may only say what became of the save:
   * the editor that would have shown it is gone.
   */
  const open = useRef(true);
  // An edit on its way, whose answer a block's editor waits for, and one that met someone else's change of the same line.
  const edits = useEdits();
  const viewingAs = usePreview() !== null;
  const [updating, setUpdating] = useState(false);
  const [clash, setClash] = useState<KeptEdit | null>(null);
  const held = creating || updating;
  useEffect(() => {
    open.current = true;
    return () => {
      open.current = false;
    };
  }, []);
  useEffect(() => {
    if (retryAt === null) return;
    const timer = setTimeout(() => setRetryAt(null), Math.max(0, retryAt - Date.now()));
    return () => clearTimeout(timer);
  }, [retryAt]);

  // What decides whether a file may be read now, as of the last render, for the answers and drops that arrive between renders.
  const fieldsAway = preview || clash !== null;
  const gate = useRef<ReadGate>({ open: true, held, leaving, gone, preview: fieldsAway });
  gate.current = { open: true, held, leaving, gone, preview: fieldsAway };
  const gateNow = (): ReadGate => ({ ...gate.current, open: open.current });
  const dropReading = () => {
    reads.current = dropRead(reads.current);
    setReading(false);
  };
  // A read in progress as the editor is held, asks to discard, goes or shows its preview is thrown away, even if the editor comes back before it answers.
  useEffect(() => {
    if (!readable(gateNow())) dropReading();
  }, [held, leaving, gone, fieldsAway]);

  const showFile = (outcome: FileOutcome) => {
    if (outcome.kind === "read") {
      // A file's block holds no image, so a read keeps the one already chosen, as a paste does.
      setDraft((d) => withImage(outcome.block, d.defaultImage ?? null));
      setReadBack(null);
      setErrors([]);
    }
    setFileNotice(noticeOf(outcome));
  };
  const pick = (file: File) => {
    const started = startRead(reads.current, gateNow());
    if (!started) return;
    reads.current = started.reads;
    setReading(true);
    void readFile(file).then((outcome) => {
      const done = finishRead(reads.current, started.ticket, gateNow());
      reads.current = done.reads;
      if (!open.current) return;
      setReading(done.reads.reading !== null);
      if (done.fill) showFile(outcome);
    });
  };
  // Reads only refs and state setters, so the listeners added once see the editor as it is now.
  useEffect(
    () =>
      guardDrops(window as unknown as DropWindow, {
        inside: (target) => {
          const dialog = topBox.current?.closest("dialog");
          return dialog != null && target instanceof Node && dialog.contains(target);
        },
        takes: () => reads.current.reading === null && readable(gateNow()),
        dragging: (over) => {
          if (draggingNow.current === over) return;
          draggingNow.current = over;
          setDragging(over);
        },
        pick,
        refuse: showFile,
      }),
    [],
  );

  const tidied = useMemo(() => tidy(draft), [draft]);
  // The draft as answers read it: they arrive between renders.
  const latest = useRef(tidied);
  latest.current = tidied;
  const dirty = isDirty(opened.initial, draft, pasted);
  useReloadHold(dirty);
  const bytes = serializedBytes(tidied);
  const byteLimit = target ? LIMITS.companionBlockBytes : LIMITS.monsterBytes;
  const set = (patch: Partial<StatBlock>) => setDraft((d) => ({ ...d, ...patch }));

  // After the render that shows them: scrolling first would let the browser keep the fields in place and push the list out of sight.
  useEffect(() => {
    if (errors.length > 0) problems.current?.scrollIntoView({ block: "nearest" });
  }, [errors]);

  /** What the view holds of this block now, read from the store, since answers arrive between renders. */
  const live = (): BlockLive => {
    const s = store.getState();
    const now = blockIdRef.current === null ? undefined : s.view?.companionBlocks?.[blockIdRef.current];
    return { stored: now ? blockLines(now) : undefined, snapshots: s.snapshots ?? 0 };
  };
  const commit = (next: BlockSave) => {
    machine.current = next;
    setCreating(saveHeld(next));
    setChecking(next.unsure !== null);
  };
  const saved = () => {
    const id = blockIdRef.current ?? "";
    props.onSaved(id, store.getState().view?.companionBlocks?.[id]);
  };
  const show = (result: SaveResult) => {
    if (result.kind === "saved") {
      saved();
      return;
    }
    if (result.kind !== "problem") return;
    setErrors([result.text]);
    setRefused(true);
    if (result.retryInMs !== undefined) setRetryAt(Date.now() + result.retryInMs);
  };

  // A snapshot settles an op whose answer was lost while the view could not yet say what it did.
  useEffect(() => {
    if (!target || machine.current.unsure === null) return;
    const settled = settleSave(machine.current, latest.current, live());
    if (!settled.result) return;
    commit(settled.save);
    show(settled.result);
    // Only a new snapshot can settle it, so the snapshot count alone runs this.
  }, [snapshots]);

  const askedClose = useAskedClose({
    dirty,
    asking: leaving,
    ask: () => {
      dropReading();
      setLeaving(true);
    },
    stay: () => setLeaving(false),
    close: props.onClose,
  });
  const close = () => {
    if (!updating) return askedClose();
    // It was sent as it is and still lands, so closing discards nothing.
    ui.notify(pendingCloseText("stat block", store.getState().connection === "open"));
    props.onClose();
  };

  const read = () => {
    const parsed = parseStatBlockText(pasted);
    // The paste is the later choice, so a file still being read never replaces it.
    dropReading();
    // A stat block's text has no image, so a paste keeps the one already chosen.
    setDraft((d) => withImage(parsed.block, d.defaultImage ?? null));
    setReadBack(parsed.warnings);
    setFileNotice(null);
    setErrors([]);
  };

  const save = () => {
    // A file being read would replace the fields this would send.
    if (saveWaits(reads.current)) return;
    if (target) {
      saveBlock(target);
      return;
    }
    if (gone) return;
    const id = opened.monster?.id ?? actions.newId();
    const checked = monsterInputSchema.safeParse({ id, ...tidied });
    if (!checked.success) {
      setErrors(issueText(checked.error.issues));
      setPreview(false);
      return;
    }
    if (opened.monster) return update(opened.initial);
    if (actions.dispatch({ t: "monster.create", monster: checked.data }) === null) return;
    props.onSaved(id);
  };

  /** What an edit saves to: the room's monster, or the character's block. */
  const editOf: EditTarget = opened.monster ? { t: "monster.update", monsterId: opened.monster.id } : { t: "companionBlock.update", blockId };
  const editSaved = () => (opened.monster ? props.onSaved(opened.monster.id) : saved());
  /** How an edit ended. One that ends after the editor closed waits for its writer in Unsaved writing. */
  const editEnded = (end: SaveEnd): boolean => {
    if (!open.current) return false;
    setUpdating(false);
    if (end.kind === "saved") {
      editSaved();
      return false;
    }
    const { edit, refusal } = end;
    const room = store.getState().view;
    const met = !refusal && room !== null && meets(room, edit);
    setClash(met ? edit : null);
    // In "view as a player" nothing is sent, and the preview says so itself.
    if (met || viewingAs) return true;
    const words = target && refusal ? blockSaveOutcome("refused", refusal, target.character.name) : { kind: "problem" as const, text: edit.why ?? "The connection dropped before these changes were saved. Save them again." };
    show(words);
    return true;
  };
  /** Sends an edit. A block's editor stays until the answer, where its player can act on a refusal, and a monster's closes at once unless the edit goes nowhere. */
  const sendEdit = (send: (onEnd: OnSaveEnd) => void) => {
    let ended = false;
    setErrors([]);
    setRefused(false);
    setUpdating(true);
    send((end) => {
      ended = true;
      return editEnded(end);
    });
    if (!ended && opened.monster) editSaved();
  };
  const update = (base: StatBlock) => {
    const parts = blockParts(base, tidied);
    if (Object.keys(parts).length === 0) return editSaved();
    sendEdit((onEnd) => edits.save({ name: `Stat block of ${base.name}`, target: editOf, parts }, onEnd));
  };
  const settle = (choice: Choice) => {
    if (choice === "discard") return props.onClose();
    sendEdit((onEnd) => settleEdit(edits.kept, edits.host, clash!, choice, onEnd));
  };

  /**
   * A companion block's save, which waits for the server: a refusal keeps
   * the draft here, where its player can act on it, and the editor closes
   * only once the draft it holds is stored (blockSave.ts).
   */
  const saveBlock = (block: NonNullable<typeof target>) => {
    if (held || gone || retryAt !== null) return;
    const id = blockIdRef.current ?? actions.newId();
    const checked = companionBlockInputSchema.safeParse({ id, characterId: block.character.id, ...(block.fromSrd ? { fromSrd: block.fromSrd } : {}), ...tidied });
    if (!checked.success) {
      setRefused(false);
      setErrors(issueText(checked.error.issues));
      setPreview(false);
      return;
    }
    const planned = planSave(machine.current, live());
    const intent = planned.intent;
    if (intent.kind === "busy") return;
    if (intent.kind === "update") {
      commit(planned.save);
      update(intent.base);
      return;
    }
    const name = tidied.name;
    const onAnswer = (answer: OpAnswer, refusal?: OpRefusal, cause?: UnknownCause) => {
      if (!open.current) {
        const text = lateBlockSaveText(name, block.character.name, answer, refusal);
        if (text) ui.notify(text, "error");
        return;
      }
      const answered = answerSave(machine.current, { answer, ...(refusal ? { refusal } : {}), ...(cause ? { cause } : {}) }, latest.current, live(), block.character.name);
      commit(answered.save);
      show(answered.result);
    };
    setErrors([]);
    setRefused(false);
    // In "view as a player" nothing is sent: the preview says so, and the draft stays.
    // The store gives the block a fresh id where the room would refuse this one (OnRemint), and the editor follows it.
    const onRemint = (ids: ReadonlyMap<string, string>) => {
      const next = blockIdRef.current === null ? undefined : ids.get(blockIdRef.current);
      if (next) keepBlockId(next);
    };
    if (actions.dispatch({ t: "companionBlock.create", block: checked.data }, { onAnswer, quiet: true, onRemint }) === null) return;
    if (blockIdRef.current === null) keepBlockId(id);
    commit(markSent(planned.save, tidied));
  };

  // The lines it edits, as the room holds them now, and what became of them since the editor took them.
  const inRoom = monsterNow ?? stored;
  const base = opened.monster ? opened.initial : machine.current.base;
  const news = useMemo(() => (inRoom && base && !gone && !held && !clash ? editNews(target ? "This stat block has" : "This monster has", editOf, blockNow(base, inRoom, tidied)) : null), [inRoom, base, gone, held, clash, tidied]);

  const title = target ? (target.existing ? `Edit ${target.existing.name}` : `New stat block for ${target.character.name}`) : opened.monster ? `Edit ${opened.monster.name}` : "New monster";
  // Close asks, and Keep editing puts Save back, so the second tap of a double tap does nothing in either.
  const footer = (
    <div data-shows={leaving ? "leaving" : "editing"} style={{ flex: "1 1 100%", minWidth: 0 }}>
      {leaving ? (
        <AskRow about={aboutOf(draft, pasted)} leave="Keep editing" onLeave={() => setLeaving(false)} onRemove={props.onClose}>
          Discard
        </AskRow>
      ) : clash ? (
        <ActionRow leave={<Leave onClick={() => setClash(null)}>Back to editing</Leave>} />
      ) : (
        <ActionRow
          away={
            <Act
              faces={PREVIEW_FACES}
              onClick={() => {
                if (!preview) dropReading();
                setPreview((p) => !p);
              }}
            >
              {preview ? "Edit" : "Preview"}
            </Act>
          }
          leave={<Leave onClick={close}>Cancel</Leave>}
          main={
            <Main busy={held || reading} busyWords={held ? "Saving" : "Reading"} disabled={gone || retryAt !== null} onClick={save}>
              Save
            </Main>
          }
        />
      )}
    </div>
  );
  const status = leaving ? <DiscardQuestion /> : checking ? "The connection dropped. Checking whether it was saved…" : retryAt !== null ? "You can save again in a few seconds." : null;

  return (
    <Dialog title={title} onClose={imageOpen ? () => {} : close} backClose news={news} footer={footer} status={status} phone="fill" width="lg">
      {/* While a save waits, the draft it sent is the draft: the fields hold still until its answer, so nothing typed meanwhile is lost to a close. */}
      <Held held={held} style={{ fontSize: theme.font.body14 }}>
        <Parts>
          {gone ? (
            <Notice tone="warning" role="alert">
              {target ? "This stat block was deleted or is no longer yours, so it cannot be saved." : "This monster was deleted, so it cannot be saved."}
            </Notice>
          ) : null}
          {errors.length > 0 ? (
            <div ref={problems}>
              <Notice tone="danger" role="alert">
                <strong>{refused ? "Not saved." : "Fix these first:"}</strong>
                {errors.map((e) => (
                  <p key={e} style={{ margin: `${theme.space(1)}px 0 0` }}>
                    {e}
                  </p>
                ))}
              </Notice>
            </div>
          ) : null}
          {bytes > byteLimit * 0.75 ? (
            <Notice tone={bytes > byteLimit ? "danger" : "warning"}>
              {`This stat block is ${(bytes / 1024).toFixed(1)} KiB of the ${byteLimit / 1024} KiB ${target ? "a stat block" : "a monster"} may hold.`}
            </Notice>
          ) : null}
          {clash ? (
            <VersionsPage edit={clash} onSettle={settle} />
          ) : preview ? (
            <Markdown text={statBlockMarkdown(tidied)} />
          ) : (
            <>
              <PasteBox
                boxRef={topBox}
                open={pasteOpen}
                onToggle={() => setPasteOpen((o) => !o)}
                text={pasted}
                onText={setPasted}
                onRead={read}
                readBack={readBack}
                replacing={(target ? target.existing : opened.monster) !== null}
                focus={props.paste ?? false}
                file={{ accept, reading, locked: leaving || gone, dragging, notice: fileNotice, onFile: pick }}
              />
              <Part title={target ? "Picture" : "Token image"}>
                <MonsterImageField about={aboutOf(target, opened.monster?.id)} value={draft.defaultImage} onChange={(image) => setDraft((d) => withImage(d, image))} name={draft.name} onOpen={setImageOpen} />
                <Help>
                  {target
                    ? "Each companion added from this stat block starts with this picture."
                    : "Every token placed from this monster starts with this image. After you save, its page offers to put it on its tokens already on this scene."}
                </Help>
              </Part>
              <Basics draft={draft} set={set} />
              <Abilities draft={draft} setDraft={setDraft} />
              <Details draft={draft} set={set} setDraft={setDraft} />
              {SECTIONS.map(({ key, title: heading }) => (
                <Entries
                  key={key}
                  section={key}
                  title={heading}
                  entries={draft[key]}
                  onChange={(list) => set({ [key]: list })}
                  hint={<SectionHint section={key} draft={tidied} companion={target !== undefined} />}
                />
              ))}
            </>
          )}
        </Parts>
      </Held>
    </Dialog>
  );
}

/**
 * The editor's top box: "Paste a stat block" and "Open a stat block file"
 * side by side, the file's notice under them whether the paste box is open
 * or not, then the paste box. While files are dragged over the editor it
 * takes the accent outline and says so.
 */
function PasteBox(props: {
  boxRef: RefObject<HTMLElement | null>;
  open: boolean;
  onToggle(): void;
  text: string;
  onText(text: string): void;
  onRead(): void;
  readBack: string[] | null;
  replacing: boolean;
  /** Opened with "Paste a stat block", so the text goes straight in. */
  focus: boolean;
  /** The stat block file's control: `locked` while the editor asks to discard or can no longer save. */
  file: { accept: string; reading: boolean; locked: boolean; dragging: boolean; notice: FileNotice | null; onFile(file: File): void };
}) {
  const { file } = props;
  return (
    <section
      ref={props.boxRef}
      style={{
        display: "grid",
        gap: theme.space(2),
        padding: theme.space(3),
        borderRadius: theme.radius.md,
        background: file.dragging ? theme.color.accentTint : theme.color.surfaceRaised,
        border: `${theme.line.border}px solid ${file.dragging ? theme.color.accent : theme.color.border}`,
      }}
    >
      <Acts>
        <Act faces={PASTE_FACES} onClick={props.onToggle}>
          {props.open ? HIDE_PASTE : PASTE}
        </Act>
        <ActFile accept={file.accept} busy={file.reading} busyWords="Reading the file" disabled={file.locked} onFiles={(files) => files[0] && file.onFile(files[0])}>
          {props.replacing ? FILE_REPLACE_LABEL : FILE_LABEL}
        </ActFile>
      </Acts>
      {file.dragging ? <Help>{DROP_TEXT}</Help> : null}
      {/* The button over it says the same, so a screen reader hears it once. */}
      <Loading text={READING_TEXT} active={file.reading} live={false} />
      {file.notice?.kind === "read" ? (
        <div role="status" style={{ display: "grid", gap: theme.space(1) }}>
          <Notice>{file.notice.text}</Notice>
          {file.notice.srd ? <Help>{file.notice.srd}</Help> : null}
        </div>
      ) : file.notice ? (
        <Notice tone="danger" role="alert">
          <strong>{REFUSED_TEXT}</strong>
          {file.notice.lines.map((line) => (
            <p key={line} style={{ margin: `${theme.space(1)}px 0 0` }}>
              {line}
            </p>
          ))}
        </Notice>
      ) : null}
      {props.open ? (
        <>
          <TypeLong
            label="Stat block text"
            hint="Copy a whole stat block from a web page or a PDF of a book the group owns, and paste it here. It is read on this device and fills the fields below."
            value={props.text}
            onChange={(e) => props.onText(e.target.value)}
            rows={8}
            spellCheck={false}
            autoFocus={props.focus}
            placeholder={"Cave Lurker\nLarge Monstrosity, Unaligned\nAC 14  Initiative +2 (12)\nHP 22 (4d10)\n…"}
          />
          <Line>
            <Act onClick={props.onRead} disabled={props.text.trim() === ""}>
              {props.replacing ? "Read it and replace every field" : "Read the stat block"}
            </Act>
          </Line>
          {props.readBack ? (
            <div role="status" style={{ display: "grid", gap: theme.space(1) }}>
              <Notice>Read. Check every field below against the book before you save.</Notice>
              {props.readBack.map((w) => (
                <Help key={w}>{w}</Help>
              ))}
            </div>
          ) : null}
        </>
      ) : null}
    </section>
  );
}

const PASTE = "Paste a stat block";
const HIDE_PASTE = "Hide the paste box";
const PASTE_FACES = [{ words: PASTE }, { words: HIDE_PASTE }];

/** Fields side by side where they fit, one per row on a narrow phone. A line under one never spreads the label and the box of the one beside it. */
function Row(props: { children: ReactNode; min?: number }) {
  return <div style={{ display: "grid", alignItems: "start", gap: theme.space(2), gridTemplateColumns: `repeat(auto-fit, minmax(${props.min ?? 130}px, 1fr))` }}>{props.children}</div>;
}

function Text(props: { label: string; value: string; onChange(value: string): void; placeholder?: string; hint?: ReactNode; maxLength?: number }) {
  return <Type label={props.label} hint={props.hint} type="text" value={props.value} placeholder={props.placeholder} maxLength={props.maxLength} onChange={(e) => props.onChange(e.target.value)} />;
}

/**
 * A whole number. The text is the field's own while it has focus, so a
 * half-typed "-" or an empty field never fights the draft, and it settles
 * to the draft's number on blur.
 */
function useNumberText(props: NumberProps) {
  const [text, setText] = useState<string | null>(null);
  const shown = text ?? (props.value === undefined ? "" : String(props.value));
  return {
    type: "text",
    inputMode: props.min < 0 ? "text" : "numeric",
    enterKeyHint: "next",
    value: shown,
    onFocus: () => setText(shown),
    onBlur: () => setText(null),
    onChange: (e: ChangeEvent<HTMLInputElement>) => {
      const raw = e.target.value;
      setText(raw);
      const trimmed = raw.trim().replace(/[−–]/g, "-");
      if (trimmed === "") {
        if (props.optional) props.onChange(undefined);
        return;
      }
      const n = Number(trimmed);
      if (Number.isFinite(n)) props.onChange(Math.min(props.max, Math.max(props.min, Math.round(n))));
    },
  } as const;
}

type NumberProps = { label: string; value: number | undefined; onChange(value: number | undefined): void; min: number; max: number; optional?: boolean };

function Num(props: NumberProps & { hint?: ReactNode }) {
  return <Type label={props.label} hint={props.hint} data-number="" {...useNumberText(props)} />;
}

function NumberAlone(props: NumberProps) {
  return <TypeAlone aria-label={props.label} data-number="" {...useNumberText(props)} />;
}

function Choice<T extends string>(props: { label: string; value: T; options: readonly { value: T; label: string }[]; onChange(value: T): void }) {
  return (
    <ChooseLong label={props.label} value={props.value} onChange={(e) => props.onChange(e.target.value as T)}>
      {props.options.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </ChooseLong>
  );
}

function speedSummary(speeds: Actor["speeds"]): string {
  const parts = [`Walk ${speeds.walk} ft.`];
  for (const kind of ["burrow", "climb", "fly", "swim"] as const) {
    const feet = speeds[kind];
    if (feet !== undefined) parts.push(`${SPEED_WORDS[kind]} ${feet} ft.${kind === "fly" && speeds.hover ? " (hover)" : ""}`);
  }
  return parts.join(", ");
}

function Basics(props: { draft: StatBlock; set(patch: Partial<StatBlock>): void }) {
  const { draft, set } = props;
  const average = hpAverage(draft.hp.formula);
  return (
    <Part title="Basics">
      <Text label="Name" value={draft.name} onChange={(name) => set({ name })} maxLength={80} />
      <Row>
        <Choice label="Size" value={draft.size} options={SIZE_OPTIONS} onChange={(size) => set({ size })} />
        <Choice<MonsterSize | "">
          label="Or a second size"
          value={draft.sizeAlt ?? ""}
          options={[{ value: "", label: "None" }, ...SIZE_OPTIONS]}
          onChange={(value) => set({ sizeAlt: value === "" ? undefined : value })}
        />
      </Row>
      <Row>
        <Text label="Type" value={draft.type} onChange={(type) => set({ type })} placeholder="Dragon (Chromatic)" hint={cutNote(draft.type)} />
        <Text label="Alignment" value={draft.alignment} onChange={(alignment) => set({ alignment })} placeholder="Chaotic Evil" />
      </Row>
      <Row min={110}>
        <Num label="AC" value={draft.ac} min={0} max={100} onChange={(ac) => set({ ac: ac ?? 0 })} />
        <Num label="Initiative" value={draft.initiative} min={-20} max={40} onChange={(n) => set({ initiative: n ?? 0 })} hint={`Score ${10 + draft.initiative}`} />
      </Row>
      <Row min={110}>
        <Num label="HP" value={draft.hp.average} min={0} max={100_000} onChange={(n) => set({ hp: { ...draft.hp, average: n ?? 0 } })} />
        <div>
          <Text label="Hit Point Dice" value={draft.hp.formula} placeholder="4d10 + 4" onChange={(formula) => set({ hp: { ...draft.hp, formula } })} />
          {average !== null && average !== draft.hp.average ? (
            <Line>
              <FillIn onClick={() => set({ hp: { ...draft.hp, average } })}>{`Use their average, ${average}`}</FillIn>
            </Line>
          ) : null}
        </div>
      </Row>
      <Text label="Speed" value={draft.speed} onChange={(speed) => set({ speed })} placeholder="30 ft., Fly 60 ft. (hover)" hint={`Tokens get ${speedSummary(speedsOf(draft.speed))}`} />
    </Part>
  );
}

/** Three across, like the 2024 block's two rows of three. A save that was the plain modifier follows its score. */
function Abilities(props: { draft: StatBlock; setDraft(update: (d: StatBlock) => StatBlock): void }) {
  const { draft, setDraft } = props;
  return (
    <Part title="Ability scores" about="The save is the modifier unless the monster is proficient. Type the printed save when it differs.">
      <div style={{ display: "grid", gap: theme.space(2), gridTemplateColumns: "repeat(3, minmax(0, 1fr))" }}>
        {ABILITY_KEYS.map((key) => {
          const row = draft.abilities[key];
          return (
            <div key={key} style={{ display: "grid", gap: theme.space(1), padding: theme.space(2), borderRadius: theme.radius.md, background: theme.color.surfaceRaised }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline" }}>
                <strong>{ABILITY_ABBR[key]}</strong>
                <span style={{ fontSize: theme.font.small, color: theme.color.textMuted }}>mod {signed(abilityMod(row.score))}</span>
              </div>
              <NumberAlone label={`${ABILITY_ABBR[key]} score`} value={row.score} min={0} max={99} onChange={(n) => setDraft((d) => withScore(d, key, n ?? 10))} />
              <span style={{ fontSize: theme.font.small, color: theme.color.textMuted }}>Save</span>
              <NumberAlone
                label={`${ABILITY_ABBR[key]} save`}
                value={row.save}
                min={-20}
                max={40}
                onChange={(n) => setDraft((d) => ({ ...d, abilities: { ...d.abilities, [key]: { ...d.abilities[key], save: n ?? abilityMod(d.abilities[key].score) } } }))}
              />
            </div>
          );
        })}
      </div>
    </Part>
  );
}

const CR_OPTIONS = CR_VALUES.map((value) => ({ value, label: value }));

function Details(props: { draft: StatBlock; set(patch: Partial<StatBlock>): void; setDraft(update: (d: StatBlock) => StatBlock): void }) {
  const { draft, set } = props;
  return (
    <Part title="Details">
      <Text label="Skills" value={draft.skills} onChange={(skills) => set({ skills })} placeholder="Perception +5, Stealth +6" />
      <Row>
        <Text label="Vulnerabilities" value={draft.vulnerabilities} onChange={(vulnerabilities) => set({ vulnerabilities })} />
        <Text label="Resistances" value={draft.resistances} onChange={(resistances) => set({ resistances })} />
      </Row>
      <Text label="Immunities" value={draft.immunities} onChange={(immunities) => set({ immunities })} placeholder="Poison; Charmed, Poisoned" hint="Damage types, then a semicolon, then conditions." />
      <Text label="Gear" value={draft.gear} onChange={(gear) => set({ gear })} />
      <Row>
        <Text
          label="Senses"
          value={draft.senses}
          onChange={(senses) => set({ senses })}
          placeholder="Darkvision 60 ft."
          hint={cutNote(draft.senses) ?? "Without Passive Perception, which has its own field."}
        />
        <Num label="Passive Perception" value={draft.passivePerception} min={0} max={60} onChange={(n) => set({ passivePerception: n ?? 10 })} />
      </Row>
      <Text label="Languages" value={draft.languages} onChange={(languages) => set({ languages })} placeholder="Common, Draconic" />
      <Row min={96}>
        <Choice label="CR" value={draft.cr} options={CR_OPTIONS} onChange={(cr) => props.setDraft((d) => withCr(d, cr))} />
        <Num label="XP" value={draft.xp} min={0} max={1_000_000} onChange={(xp) => set({ xp: xp ?? 0 })} hint={`Proficiency Bonus +${proficiencyBonus(draft.cr)}`} />
        <Num label="XP in lair" value={draft.xpInLair} min={0} max={1_000_000} optional onChange={(xpInLair) => set({ xpInLair })} />
      </Row>
    </Part>
  );
}

/**
 * Said under a line longer than a token's field holds, so the DM knows
 * before placing one that its card shows the line cut short (fitLine).
 */
function cutNote(text: string): string | undefined {
  return text.length > MAX_NAME ? `Tokens show the first ${MAX_NAME} characters. The stat block keeps all of it.` : undefined;
}

/**
 * What tokens take from this section's entries, so the DM sees the names
 * that set them were typed right. A companion's block promises no
 * legendary uses, since attaching never sets them.
 */
function SectionHint(props: { section: SectionKey; draft: StatBlock; companion: boolean }) {
  if (props.companion && (props.section === "traits" || props.section === "legendaryActions")) return null;
  const uses = legendaryUses(props.draft);
  const lair = (u: { uses: number; usesInLair?: number }) =>
    u.usesInLair !== undefined ? `${tokenUses(u.uses)} (${tokenUses(u.usesInLair)} in lair)` : String(tokenUses(u.uses));
  const cap = (u: { uses: number; usesInLair?: number }) => (Math.max(u.uses, u.usesInLair ?? 0) > MAX_LEGENDARY_USES ? ` A token holds at most ${MAX_LEGENDARY_USES}.` : "");
  if (props.section === "traits") {
    return uses.legendaryResistance ? (
      <Notice>
        Tokens get Legendary Resistance {lair(uses.legendaryResistance)} a day.{cap(uses.legendaryResistance)}
      </Notice>
    ) : (
      <Help>A trait named “Legendary Resistance (3/Day)” or “Legendary Resistance (3/Day, or 4/Day in Lair)” gives tokens its uses.</Help>
    );
  }
  if (props.section === "legendaryActions") {
    return uses.legendaryActions ? (
      <Notice>
        Tokens get {lair(uses.legendaryActions)} Legendary Actions a round.{cap(uses.legendaryActions)}
      </Notice>
    ) : (
      <Help>Start with an entry named “Legendary Action Uses: 3”, or “Legendary Action Uses: 3 (4 in Lair)”, so tokens get their uses.</Help>
    );
  }
  if (props.section === "actions") return <Help>Each line of an entry's text is a paragraph. Lines starting “At Will:” or “1/Day Each:” are a spell list, and lines starting “• ” are bullets.</Help>;
  return null;
}

let entriesMade = 0;
/** A name for an entry's row, since entries have none of their own and two may read the same. */
const rowId = () => `entry-${++entriesMade}`;

function Entries(props: { section: SectionKey; title: string; entries: StatBlockEntry[]; onChange(entries: StatBlockEntry[]): void; hint: ReactNode }) {
  const { entries, onChange } = props;
  const [ids, setIds] = useState(() => entries.map(rowId));
  // A paste or a file brought other entries.
  if (ids.length !== entries.length) setIds(entries.map(rowId));
  const moveFocus = useMovedFocus(ids);
  const { list, going } = useGoneFocus<HTMLDivElement>(ids, '[data-kind="removeIcon"]', '[data-kind="add"]');
  const guard = usePressGuard(ids);
  const update = (i: number, patch: Partial<StatBlockEntry>) => onChange(entries.map((e, k) => (k === i ? { ...e, ...patch } : e)));
  /** Sets the rows' names and what they hold together, so a row keeps its fields and its focus where it goes. */
  const change = (order: <T>(rows: readonly T[]) => T[]) => {
    setIds(order(ids));
    onChange(order(entries));
  };
  const move = (i: number, by: number) => {
    moveFocus();
    change((rows) => {
      const next = [...rows];
      next.splice(i + by, 0, ...next.splice(i, 1));
      return next;
    });
  };
  return (
    <Part title={props.title}>
      {props.hint}
      <div ref={list} style={{ display: "contents" }}>
        {entries.length > 0 ? (
          <div {...guard}>
            <Together>
              {entries.map((entry, i) => (
                <EntryEditor
                  key={ids[i]!}
                  id={ids[i]!}
                  entry={entry}
                  index={i}
                  count={entries.length}
                  section={props.title}
                  onChange={(patch) => update(i, patch)}
                  onMove={(by) => move(i, by)}
                  onRemove={() => {
                    going(i);
                    change((rows) => rows.filter((_, k) => k !== i));
                  }}
                />
              ))}
            </Together>
          </div>
        ) : null}
        <Line>
          <Add
            onClick={() => {
              setIds([...ids, rowId()]);
              onChange([...entries, { name: "", text: "" }]);
            }}
          >
            {ADD_LABELS[props.section]}
          </Add>
        </Line>
      </div>
    </Part>
  );
}

function EntryEditor(props: {
  id: string;
  entry: StatBlockEntry;
  index: number;
  count: number;
  section: string;
  onChange(patch: Partial<StatBlockEntry>): void;
  onMove(by: -1 | 1): void;
  onRemove(): void;
}) {
  const where = `${props.section} ${props.index + 1}`;
  return (
    <section aria-label={where} style={{ display: "grid", gap: theme.space(2), padding: theme.space(3), borderRadius: theme.radius.md, background: theme.color.surfaceRaised }}>
      <div style={{ display: "flex", justifyContent: "flex-end" }}>
        <Line dense>
          <Act alone="boxed" icon="arrowUp" why={props.index === 0 ? "It is the first already." : undefined} onClick={() => props.onMove(-1)}>
            {`Move ${where} up`}
          </Act>
          <Act alone="boxed" icon="arrowDown" why={props.index === props.count - 1 ? "It is the last already." : undefined} onClick={() => props.onMove(1)}>
            {`Move ${where} down`}
          </Act>
          <Remove about={aboutOf(props.id, props.entry)} alone onRemove={props.onRemove}>
            {`Remove ${where}`}
          </Remove>
        </Line>
      </div>
      <Type type="text" label={`${where}, name`} value={props.entry.name} placeholder="Name, such as Bite" maxLength={120} onChange={(e) => props.onChange({ name: e.target.value })} />
      <TypeLong
        label={`${where}, text`}
        value={props.entry.text}
        rows={Math.min(10, Math.max(3, props.entry.text.split("\n").length + 1))}
        onChange={(e) => props.onChange({ text: e.target.value })}
      />
    </section>
  );
}
