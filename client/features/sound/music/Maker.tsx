import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { DeletePart } from "../../../components/DeletePart.tsx";
import { DiscardQuestion } from "../../../components/Dialog.tsx";
import { aboutOf, Act, ActionRow, Add, AskRow, ChooseOne, Leave, Line, Main, Parts, SwitchView, Together, TurnOnInBar, Type, TypeAlone } from "../../../components/kinds/index.ts";
import { ListHead } from "../../../components/ListHead.tsx";
import { MeasuringContext } from "../../../components/measuring.ts";
import { useGoneFocus } from "../../../components/movedFocus.ts";
import { Help } from "../../../components/Panel.tsx";
import { RowList } from "../../../components/Row.tsx";
import { usePressGuard } from "../../../components/rowsInPlace.ts";
import { useAskedClose } from "../../../components/useAskedClose.ts";
import { useUnsavedInput } from "../../../lib/sheetSwipe.ts";
import { theme } from "../../../lib/theme.ts";
import type { RoomActions } from "../../../state/types.ts";
import type { Scene } from "#shared/model.ts";
import { MAX_NAME } from "#shared/protocol.ts";
import { SOUND_LIMITS } from "#shared/limits.ts";
import { FADES, REPEATS, type Fade, type Playlist, type Repeat, type SoundId } from "#shared/sound.ts";
import { send } from "../panel/ops.ts";
import { nameOf, orderFor, scenesNamingPlaylist, soundsByUse, totalMs, type Playlists, type Sounds } from "../panel/state.ts";
import { NO_MUSIC, PLAYING_CHANGES, playlistDetail, playlistLeavesScenes, REPEAT_CHOICES } from "../panel/words.ts";
import { keyMovedInList, movedInList } from "./dragOrder.ts";
import { matches } from "./Library.tsx";
import { changedFields, draftDirty, savedFields, savedTracks } from "./makerDraft.ts";
import { draftOf, type MakerDraft, type MakerFields, type MakerTab } from "./open.ts";
import { dragRowStyle, Handle, HandleHelp, MoveStatus, useRowDrag } from "./parts.tsx";
import { HANDLE_KEYS, OrderedList, OrderRow, TrackLine } from "./UpNext.tsx";
import {
  ADD_TRACKS,
  ADDED,
  addName,
  CANCEL,
  CREATE_PLAYLIST,
  CROSSFADE,
  DELETE_PLAYLIST,
  DELETED_ELSEWHERE,
  FADE_WORDS,
  handleName,
  MAKER_EMPTY_NARROW,
  MAKER_EMPTY_WIDE,
  movedLine,
  MUSIC_TO_ADD,
  NAME,
  NAME_PLACEHOLDER,
  noTrackMatches,
  PLAY,
  PLAYLIST_FULL,
  PLAYLIST_TABS,
  REPEAT,
  SAVE,
  SEARCH_MUSIC,
  SHUFFLE,
  takeOutName,
  TRACKS,
  TRACKS_IN_ORDER,
  TRACKS_STAY,
  tracksTab,
} from "./words.ts";

/*
 * The playlist maker (docs/design/design-v1-music-player.md 5), its own
 * pop-up from Library (docs/design/design-v1-sound-layout.md 4.5,
 * MakerDialog.tsx): a draft saved once, so making or changing a playlist
 * is one Setup step. The draft lives in the Room scope's maker slot
 * (open.ts), so a resize across 900 px keeps it.
 */

/** The status line's words (5), the most pressing first, or null. */
export function makerStatus(input: { draft: MakerDraft; stored: Playlist | undefined; playingIt: boolean }): string | null {
  if (input.draft.base !== null && input.stored === undefined) return DELETED_ELSEWHERE;
  if (input.playingIt) return PLAYING_CHANGES;
  return null;
}

/** A save the server took: the id it saved under. */
export type Saved = { playlistId: string };

/**
 * The playlist as it stands once a save is answered (5): the stored one,
 * read from the room store as the answer comes. The store takes the
 * answer's batch before it calls back, so this holds the save and any
 * other DM's change committed with it, such as a track appended in the
 * same batch. Nothing is laid over it, since the fields this save sent
 * would put back a list the server no longer holds, and Play's order would
 * be refused. With nothing stored under the saved id (a playlist deleted
 * since), the draft's own.
 */
export function savedPlaylist(draft: MakerDraft, playlistId: string, stored: Playlist | undefined, sounds: Sounds): Playlist {
  if (stored?.id === playlistId) return stored;
  const fields = savedFields(draft, sounds);
  return { id: playlistId, rev: 0, name: fields.name, sounds: [...fields.sounds], repeat: fields.repeat, fade: fields.fade, ...(fields.shuffle ? { shuffle: true } : null) };
}

/**
 * Sends the draft as one Setup op: `playlist.create` for a new playlist,
 * or for one deleted elsewhere under a fresh id, so an undo of that delete
 * never meets it, else `update` with only the changed fields.
 * `onDone` hears the answer, with what was saved once the server took it.
 * A saved playlist with nothing changed sends nothing and is done at once.
 */
export function saveDraft(
  actions: Pick<RoomActions, "dispatch" | "newId">,
  draft: MakerDraft,
  stored: Playlist | undefined,
  sounds: Sounds,
  update: MakerUpdate["save"],
  onDone: (saved: Saved | null) => void,
  onRemint?: (playlistId: string) => void,
): void {
  const fields = savedFields(draft, sounds);
  if (draft.base === null || stored === undefined) {
    // A new playlist's id is made as its first save goes (useMakerControl). The store may give it a fresh one on the
    // way (OnRemint), and the answer names the one it was saved under.
    let playlistId = draft.base === null && draft.playlistId !== "" ? draft.playlistId : actions.newId();
    actions.dispatch(
      { t: "playlist.create", id: playlistId, name: fields.name, sounds: fields.sounds, repeat: fields.repeat, fade: fields.fade, ...(fields.shuffle ? { shuffle: true as const } : null) },
      {
        onAnswer: (answer) => onDone(answer === "taken" ? { playlistId } : null),
        onRemint: (ids) => {
          playlistId = ids.get(playlistId) ?? playlistId;
          onRemint?.(playlistId);
        },
      },
    );
    return;
  }
  const changed = changedFields(draft, sounds);
  if (Object.keys(changed).length === 0) {
    onDone({ playlistId: draft.playlistId });
    return;
  }
  update(changed, () => onDone({ playlistId: draft.playlistId }));
}

/** How a saved playlist's changes go out beside another DM's (MakerDialog.tsx, edits/useEditorSave.ts). */
export type MakerUpdate = {
  saving: boolean;
  /** Why the last one did not go through. */
  failure: string | null;
  /** The dialog shows both DMs' versions to choose from, and this takes it back to the maker. */
  back: (() => void) | null;
  save(changed: Partial<MakerFields>, saved: () => void): void;
};

/** The maker's footer and status for its Dialog, and what leaving does. */
export type MakerControl = {
  footer: ReactNode;
  status: ReactNode;
  /** Whether the status asks "Throw away your changes?". */
  asking: boolean;
  dirty: boolean;
  busy: "save" | "play" | null;
  /** Leaving by Cancel, Back, the close button, Escape or Android's Back: it asks first with changes, and means no while that question stands. */
  leave(): void;
  /** Takes the question about its changes back, as another one opens. */
  stay(): void;
  play(): void;
};

/**
 * The maker's controller, called by its dialog on every render, idle
 * while no draft is open. Save and Create show busy and refuse a second
 * press until answered (9). Play saves first when the draft changed and
 * plays once the save is answered, so a refused save never turns into a
 * refused play (5), and plays the playlist as it then stands
 * (savedPlaylist).
 */
export function useMakerControl(input: {
  draft: MakerDraft | null;
  stored: Playlist | undefined;
  sounds: Sounds;
  playingIt: boolean;
  actions: Pick<RoomActions, "dispatch" | "newId">;
  /** The room store's playlists and sounds now, which an answer reads before React renders the batch it came with. */
  room(): { playlists: Playlists; sounds: Sounds };
  update: MakerUpdate;
  setDraft(draft: MakerDraft): void;
  onSaved(): void;
}): MakerControl {
  const { draft, sounds, actions, update } = input;
  // What was pressed for the save on its way: of a new playlist, whose answer ends it here, or of a saved one's changes.
  const [creating, setCreating] = useState(false);
  const [pressed, setPressed] = useState<"save" | "play">("save");
  const busy = creating || update.saving ? pressed : null;
  const [asking, setAsking] = useState(false);
  // Any edit after the question takes it back, as every editor's discard does (features/clock/useDiscard.ts).
  useEffect(() => setAsking(false), [draft]);
  const dirty = draft !== null && draftDirty(draft, sounds);
  const latest = useRef(input);
  latest.current = input;

  const save = (kind: "save" | "play", then: (saved: Saved) => void) => {
    setAsking(false);
    if (draft === null || busy !== null) return;
    setPressed(kind);
    const creates = draft.base === null || input.stored === undefined;
    if (creates) setCreating(true);
    // A new playlist takes its id as its first save goes, never as the maker opens (docs/design/design-v1-player-limits.md
    // 3.4), and keeps it in the draft, so a save sent again after a lost answer makes one playlist.
    const sending = draft.base === null && draft.playlistId === "" ? { ...draft, playlistId: actions.newId() } : draft;
    if (sending !== draft) input.setDraft(sending);
    const follow = (playlistId: string) => {
      const now = latest.current.draft;
      if (now && now.base === null) latest.current.setDraft({ ...now, playlistId });
    };
    saveDraft(actions, sending, input.stored, sounds, update.save, (saved) => {
      setCreating(false);
      if (saved) then(saved);
    }, follow);
  };
  const play = () => {
    if (draft === null || busy !== null) return;
    const start = (saved: Saved) => {
      const now = latest.current;
      // The store, not the last render's props: the answer comes before React renders the batch that holds the save (MB-ASTRA-02).
      const room = now.room();
      const playlist = savedPlaylist(draft, saved.playlistId, room.playlists[saved.playlistId], room.sounds);
      now.setDraft({ ...draftOf(playlist), tab: draft.tab });
      const order = orderFor({ playlistId: playlist.id, ...(playlist.shuffle ? { shuffle: true } : null) }, { [playlist.id]: playlist }, room.sounds);
      if (order.length === 0) return;
      send(actions, { t: "music.play", run: actions.newId(), playlistId: playlist.id, order, index: 0, repeat: playlist.repeat, fade: playlist.fade, ...(playlist.shuffle ? { shuffle: true as const } : null) });
    };
    if (!dirty && draft.base !== null && input.stored !== undefined) start({ playlistId: draft.playlistId });
    else save("play", start);
  };
  const stay = () => setAsking(false);
  const leave = useAskedClose({ dirty, asking, ask: () => setAsking(true), stay, close: input.onSaved });

  if (draft === null) return { footer: null, status: null, asking: false, dirty: false, busy: null, leave, stay, play };
  const creates = draft.base === null || input.stored === undefined;
  const line = update.back ? null : update.failure !== null ? <span role="alert" style={{ color: theme.color.dangerText }}>{update.failure}</span> : makerStatus({ draft, stored: input.stored, playingIt: input.playingIt });
  return {
    asking,
    dirty,
    busy,
    leave,
    stay,
    play,
    status: asking ? <DiscardQuestion /> : line,
    footer: (
      // Cancel asks, and Keep editing puts Save back, so the second tap of a double tap does nothing in either.
      <div data-shows={asking ? "asking" : "editing"} style={{ flex: "1 1 100%", minWidth: 0 }}>
        {asking ? (
          <AskRow about={aboutOf(draft)} leave="Keep editing" onLeave={stay} onRemove={input.onSaved}>
            Discard
          </AskRow>
        ) : update.back ? (
          <ActionRow leave={<Leave onClick={update.back}>Back to editing</Leave>} />
        ) : (
          <ActionRow
            leave={<Leave onClick={leave}>{CANCEL}</Leave>}
            main={
              <Main busy={busy === "save"} busyWords="Saving" onClick={() => save("save", () => latest.current.onSaved())}>
                {creates ? CREATE_PLAYLIST : SAVE}
              </Main>
            }
          />
        )}
      </div>
    ),
  };
}

/**
 * The maker's body: Name, then wide a settings row and two columns (the
 * tracks in order, and Add tracks with its search), narrow two tabs with
 * the settings under the tracks (5).
 */
export function MakerBody(props: {
  draft: MakerDraft;
  stored: Playlist | undefined;
  sounds: Sounds;
  scenes: Readonly<Record<string, Pick<Scene, "sound">>>;
  wide: boolean;
  dirty: boolean;
  playBusy: boolean;
  onChange(draft: MakerDraft): void;
  onPlay(): void;
  /** Its Delete has asked. */
  onAsk(): void;
  onDelete(): void;
}) {
  const { draft, sounds } = props;
  // The sheet's swipe and Put away sheet spring back while the draft holds a change (the dialog's draft registry).
  useUnsavedInput(props.dirty);
  const set = (patch: Partial<MakerDraft>) => props.onChange({ ...draft, ...patch });
  const tracks = draft.sounds.flatMap((id) => (sounds[id]?.use === "music" ? [sounds[id]!] : []));
  const [query, setQuery] = useState("");
  const views = useId();
  const inIt = new Set(draft.sounds);
  const music = soundsByUse(sounds, "music");
  // A track that is in keeps its row, so several can be added one after another with no row moving under the finger.
  const found = music.filter((s) => matches(nameOf(s), query));
  const full = draft.sounds.length >= SOUND_LIMITS.playlistTracks;
  const searching = query.trim() !== "";
  // A track that comes or goes on another device moves the rows. Typing does so too, and takes no press: nobody taps twice to type.
  const addGuard = usePressGuard(music.map((s) => s.id));
  // Add goes from its row once the track is in, and the focus goes on to the next one.
  const free = found.filter((s) => !inIt.has(s.id)).map((s) => s.id);
  const { list: addList, going: adding } = useGoneFocus<HTMLDivElement>(free, '[data-adds]', 'input[type="search"]');

  const tracksPart = (
    <Together>
      {props.wide ? <ListHead detail={playlistDetail(tracks.length, totalMs(tracks))}>{TRACKS}</ListHead> : <Help>{playlistDetail(tracks.length, totalMs(tracks))}</Help>}
      {tracks.length === 0 ? (
        <Help>{props.wide ? MAKER_EMPTY_WIDE : MAKER_EMPTY_NARROW}</Help>
      ) : (
        <MakerOrder playlist={draft.name.trim()} underClose={!props.wide} ids={tracks.map((s) => s.id)} sounds={sounds} onChange={(ids) => set({ sounds: ids })} />
      )}
    </Together>
  );
  const addPart = (
    <Together>
      {props.wide ? <ListHead>{ADD_TRACKS}</ListHead> : null}
      <TypeAlone type="search" aria-label={SEARCH_MUSIC} placeholder={SEARCH_MUSIC} enterKeyHint="search" value={query} onChange={(e) => setQuery(e.target.value)} />
      {full ? <Help>{PLAYLIST_FULL}</Help> : null}
      {found.length > 0 ? (
        <div ref={addList} {...addGuard}>
          <RowList label={MUSIC_TO_ADD}>
            {found.map((s) => {
              const name = nameOf(s);
              return (
                // Words at the column's edge, as Add tracks and the search above them stand, and as the order's rows beside them read.
                <div key={s.id} data-music-row="" style={{ display: "flex", alignItems: "center", gap: theme.space(1), minWidth: 0, minHeight: 56 }}>
                  <TrackLine name={name} ms={s.ms} />
                  {inIt.has(s.id) ? (
                    <Added />
                  ) : (
                    <Add
                      data-adds=""
                      aria-label={addName(name)}
                      disabled={full}
                      onClick={() => {
                        adding(free.indexOf(s.id));
                        set({ sounds: [...draft.sounds, s.id] });
                      }}
                    >
                      Add
                    </Add>
                  )}
                </div>
              );
            })}
          </RowList>
        </div>
      ) : (
        <Help>{searching ? noTrackMatches(query.trim()) : NO_MUSIC}</Help>
      )}
    </Together>
  );
  const leaves = props.stored ? playlistLeavesScenes(scenesNamingPlaylist(props.stored.id, props.scenes)) : null;
  // Play leads, and the row wraps between two pairs, the buttons and the choices, never inside one where the pair fits.
  const settings = (
    <div data-music-maker-settings="" style={TRANSPORT_ROW}>
      <Line>
        <Act icon="play" busy={props.playBusy} busyWords="Saving" disabled={tracks.length === 0} onClick={props.onPlay}>
          {PLAY}
        </Act>
        <TurnOnInBar on={draft.shuffle} onChange={(shuffle) => set({ shuffle })}>
          {SHUFFLE}
        </TurnOnInBar>
      </Line>
      <div style={TRANSPORT_ROW}>
        <Choice<Repeat> name={REPEAT} value={draft.repeat} choices={REPEATS.map((r) => ({ value: r, label: REPEAT_CHOICES[r] }))} onChange={(repeat) => set({ repeat })} />
        <Choice<Fade> name={CROSSFADE} value={draft.fade} choices={FADES.map((f) => ({ value: f, label: FADE_WORDS[f] }))} onChange={(fade) => set({ fade })} />
      </div>
    </div>
  );
  // The last thing in both layouts, under the settings, away from the buttons pressed most (5).
  const remove = props.stored ? (
    <DeletePart key={props.stored.id} about={props.stored.id} lost={leaves ? `${TRACKS_STAY} ${leaves}` : TRACKS_STAY} ask={`Delete ${props.stored.name}?`} deed={DELETE_PLAYLIST} onAsk={props.onAsk} onRemove={props.onDelete}>
      {DELETE_PLAYLIST}
    </DeletePart>
  ) : null;
  return (
    <div data-music-maker="" style={{ minWidth: 0 }}>
      <Parts>
        <Type label={NAME} value={draft.name} placeholder={NAME_PLACEHOLDER} maxLength={MAX_NAME} onChange={(e) => set({ name: e.target.value })} />
        {props.wide ? (
          <>
            {settings}
            <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr) minmax(0, 1fr)", gap: theme.space(6), alignItems: "start" }}>
              {tracksPart}
              {addPart}
            </div>
            {remove}
          </>
        ) : (
          <>
            <SwitchView<MakerTab>
              label={PLAYLIST_TABS}
              value={draft.tab}
              views={[
                { value: "tracks", label: tracksTab(tracks.length) },
                { value: "add", label: ADD_TRACKS },
              ]}
              partId={(tab) => `${views}-${tab}`}
              onChange={(tab) => set({ tab })}
            />
            <div id={`${views}-${draft.tab}`} role="tabpanel" aria-label={draft.tab === "tracks" ? tracksTab(tracks.length) : ADD_TRACKS} style={{ minWidth: 0 }}>
              {draft.tab === "tracks" ? (
                <Parts>
                  {tracksPart}
                  {settings}
                  {remove}
                </Parts>
              ) : (
                addPart
              )}
            </div>
          </>
        )}
      </Parts>
    </div>
  );
}

/** In Add's place once its track is in. It keeps the button's room, or a name beside it would take one line fewer as its Add goes. */
function Added() {
  return (
    <span style={{ flex: "none", display: "grid", alignItems: "center" }}>
      <span style={{ gridArea: "1 / 1", justifySelf: "center", fontSize: theme.font.body14, color: theme.color.textMuted }}>{ADDED}</span>
      <MeasuringContext.Provider value>
        <span data-spare-room="" aria-hidden="true" inert style={{ gridArea: "1 / 1", display: "grid", visibility: "hidden" }}>
          <Add>Add</Add>
        </span>
      </MeasuringContext.Provider>
    </span>
  );
}

/** The maker's transport row and each of its pairs: one line where it fits, wrapping between its parts. */
const TRANSPORT_ROW = { display: "flex", flexWrap: "wrap", alignItems: "center", gap: theme.space(3), minWidth: 0 } as const;

/** A named choice of a few in one line: "Repeat All One Off". */
function Choice<T extends string | number>(props: { name: string; value: T; choices: readonly { value: T; label: string }[]; onChange(value: T): void }) {
  const id = useId();
  return (
    <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: theme.space(2), minWidth: 0 }}>
      <span id={id} style={{ fontSize: theme.font.body14, color: theme.color.textMuted }}>
        {props.name}
      </span>
      <ChooseOne<T> labelledBy={id} value={props.value} choices={props.choices} onChange={props.onChange} />
    </div>
  );
}

/**
 * The draft's tracks in order, each with its handle and a cross, reordered
 * by drag and keys as Up next is (4.3), on the draft. A track taken out stays
 * in the Library, so nothing is lost and it has no bin.
 *
 * `underClose` is for the narrow dialog, where the list's end is the edge the
 * dialog's own cross stands on: the rows' crosses stand in from it, or a tap
 * meant for one would look like it closes the other.
 */
function MakerOrder(props: { playlist: string; underClose: boolean; ids: readonly SoundId[]; sounds: Sounds; onChange(ids: SoundId[]): void }) {
  const helpId = useId();
  // A track that goes brings up the next one's cross.
  const guard = usePressGuard(props.ids);
  const { list, going } = useGoneFocus<HTMLDivElement>(props.ids, '[data-kind="leaveIcon"]', '[role="tab"], [data-kind="add"]');
  const handles = useRef(new Map<SoundId, HTMLButtonElement>());
  const focusAfter = useRef<SoundId | null>(null);
  const [status, setStatus] = useState("");
  const drag = useRowDrag({
    ids: props.ids,
    lists: props.ids.map(() => 0),
    key: props.ids.join(","),
    onDrop(id, slot) {
      const next = movedInList(props.ids, id, slot);
      if (next) props.onChange(next);
    },
  });
  useLayoutEffect(() => {
    const id = focusAfter.current;
    if (id === null) return;
    focusAfter.current = null;
    const el = handles.current.get(id);
    if (el && el.ownerDocument.activeElement !== el) el.focus();
  });
  const onKey = (id: SoundId) => (e: KeyboardEvent<HTMLButtonElement>) => {
    if (!HANDLE_KEYS.has(e.key)) return;
    e.preventDefault();
    const next = keyMovedInList(props.ids, id, e.key);
    if (!next) return;
    props.onChange(next);
    focusAfter.current = id;
    setStatus(movedLine(nameOf(props.sounds[id]), next.indexOf(id) + 1, next.length));
  };
  return (
    <div ref={list} {...guard}>
      <HandleHelp id={helpId} />
      <OrderedList label={TRACKS_IN_ORDER}>
        {props.ids.map((id, i) => {
          const name = nameOf(props.sounds[id]);
          const lifted = drag.drag?.id === id;
          return (
            <OrderRow key={id} rowRef={drag.rowRef(id)} style={dragRowStyle(drag.offsetOf(id), lifted, drag.drag !== null)}>
              <Handle
                label={handleName(name, i + 1, props.ids.length)}
                helpId={helpId}
                lifted={lifted}
                buttonRef={(el) => {
                  if (el) handles.current.set(id, el);
                  else handles.current.delete(id);
                }}
                onKeyDown={onKey(id)}
                events={drag.handle(id)}
              />
              <TrackLine name={name} ms={props.sounds[id]?.ms ?? 0} />
              <span style={{ flex: "none", display: "flex", marginInlineEnd: props.underClose ? theme.space(4) : 0 }}>
                <Leave
                  sign="close"
                  onClick={() => {
                    going(i);
                    props.onChange(props.ids.filter((x) => x !== id));
                  }}
                >
                  {takeOutName(name, props.playlist)}
                </Leave>
              </span>
            </OrderRow>
          );
        })}
      </OrderedList>
      <MoveStatus text={status} />
    </div>
  );
}
