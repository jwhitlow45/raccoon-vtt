import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { Scene } from "#shared/model.ts";
import { mainFloorId } from "#shared/rules/floors.ts";
import { LIMITS } from "#shared/limits.ts";
import { useSceneLoading } from "../../canvas/SceneLoading.tsx";
import { aboutOf, Act, ActionRow, Fold, GoRow, Leave, Line, Main, OpenLine, Together, Type } from "../../components/kinds/index.ts";
import { Said } from "../../components/kinds/Said.tsx";
import { ListHead } from "../../components/ListHead.tsx";
import { useDelayed } from "../../components/Loading.tsx";
import { useMovedFocus } from "../../components/movedFocus.ts";
import { Note } from "../../components/Panel.tsx";
import { useLeaveAsk } from "../../components/useLeaveAsk.tsx";
import { useQuestionUnder } from "../../components/questionUnder.ts";
import { useEscapeStep } from "../../components/useEscapeStep.ts";
import { usePressGuard } from "../../components/rowsInPlace.ts";
import { TAG_TONES } from "../../components/tones.ts";
import { useAnswersOnceRead } from "../../components/useAnswers.ts";
import { useAsked } from "../../components/useArmed.ts";
import { refitOn } from "../../components/WholeParts.tsx";
import { VISUALLY_HIDDEN } from "../../lib/a11y.ts";
import { deviceStorage } from "../../lib/deviceStorage.ts";
import { GAPS } from "../../lib/kindLooks.ts";
import { useLeaveFirst } from "../../lib/sheetSwipe.ts";
import { theme } from "../../lib/theme.ts";
import { useAssets, useRoomActions, useRoomView } from "../../state/view.ts";
import { recordPage } from "../search/route.ts";
import { cleanFolderName, FOLDER_NAME_RULE, groupScenes, moveFolder, moveScene, readCollapsed, renameMergesInto, sendFolderRename, writeCollapsed, type SceneGroup } from "./folders.ts";
import { SceneMenuButton } from "./SceneMenu.tsx";
import { sceneRowDetail } from "./sceneSummary.ts";
import { thumbSources } from "./thumbnail.ts";
import { MOVING_PLAYERS } from "./movePlayers.ts";
import { useMovePlayers } from "./useMovePlayers.ts";
import type { Stops } from "../../lib/drafts.ts";
import { seatStops } from "../tokens/formStops.ts";
import { LeaveRow } from "../tokens/LeaveRow.tsx";

/**
 * The room's scenes in order. Tapping one shows it to the DM (players stay
 * where they are). "Move players here", in the row's three dots, sends the
 * party there, with a one-line warning under the row first when that
 * scene's fog is off (design 13.2) or the party may see nothing there
 * (vision/moveWarning.ts).
 *
 * Scenes in no folder come first, then each folder under a header that
 * folds with a tap and stays folded on this device (folders.ts). Reorder
 * moves a scene within its folder, and a folder past the folder next to it.
 * Each row shows the scene's thumbnail (thumbs.ts), the name and the
 * detail, with "Players here" in the row they are on.
 *
 * A scene that is loading says so on its row as well as over the map,
 * because on a phone this list is a sheet that covers the map's middle.
 * The move waits for the server, which has every player's view to build,
 * so its row says "Moving players…" until the server confirms it.
 */
export function SceneList(props: {
  scenes: Scene[];
  viewingId: string | null;
  playerSceneId: string | null;
  /** The scene a row's Move players sends the players to: the floor the DM shows when the row is its scene, else the row's main floor (movePlayers.ts). */
  moveTarget?(row: Scene): Scene;
  /** A folder open for now, whatever this device keeps, for the search's route to a scene in it (features/search/route.ts). A tap on its header ends that. */
  shownFolder?: string | null;
  onShownFolderTap?(): void;
  /** A search on its way to a row's three dots, a new object for each: Reorder ends, whose arrows stand in their place. */
  dotsAsk?: object | null;
  /** Brings the list into sight, as the new name of a folder in it asks before it goes. */
  onAsk?(): void;
  /** What stands under the list: New scene. */
  end?: ReactNode;
}) {
  const { scenes, viewingId, playerSceneId } = props;
  const actions = useRoomActions();
  const roomId = useRoomView((s) => s.roomId);
  const allScenes = useRoomView((s) => s.view?.scenes);
  // Rows are main floors (D-261107-225), so a floor that is loading marks its scene's row, and a scene with floors says how many it holds.
  const floorCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const s of Object.values(allScenes ?? {})) if (s.floor?.of !== undefined) counts.set(s.floor.of, (counts.get(s.floor.of) ?? 0) + 1);
    return counts;
  }, [allScenes]);
  const [arranging, setArranging] = useState(false);
  const dotsAsk = props.dotsAsk ?? null;
  useEffect(() => {
    if (dotsAsk) setArranging(false);
  }, [dotsAsk]);
  const [renaming, setRenaming] = useState<string | null>(null);
  // One folder is renamed at a time, and none while the list is being ordered.
  const leaveFirst = useLeaveFirst();
  /** The folder whose Rename takes the focus back as its form goes. After a rename it is another folder's, by its new name. */
  const renamed = useRef<string | null>(null);
  const [collapsed, setCollapsed] = useState(() => readCollapsed(deviceStorage(), roomId));
  const groups = useMemo(() => groupScenes(scenes), [scenes]);
  const folderGroups = groups.filter((g) => g.folder !== null);
  const folders = useMemo(() => groups.flatMap((g) => (g.folder === null ? [] : [g.folder])), [groups]);
  const notice = useSceneLoading();
  const loadingFloor = useDelayed(notice !== null) ? (notice?.sceneId ?? null) : null;
  const loadingId = loadingFloor !== null && allScenes ? mainFloorId({ scenes: allScenes }, loadingFloor) : loadingFloor;
  const mover = useMovePlayers();
  const movingTo = mover.shownMovingTo;
  const moving = movingTo !== null && allScenes ? mainFloorId({ scenes: allScenes }, movingTo) : movingTo;
  const warningFor = (row: Scene) => mover.question(props.moveTarget?.(row) ?? row);
  /** The scene whose Move players asked, for as long as what it warns of holds: another DM may turn the fog on, move the players there or delete the scene. */
  const [confirmMove, setConfirmMove] = useAsked<string>((id) => {
    const row = scenes.find((s) => s.id === id);
    const warning = row && id !== playerSceneId ? warningFor(row) : null;
    return row && warning !== null ? aboutOf(id, (props.moveTarget?.(row) ?? row).id, warning) : null;
  });
  /** The question opens low in a sheet or under its foot, so the list scrolls for it. */
  const question = useQuestionUnder(confirmMove);
  const stood = useRef<string | null>(null);

  /** The scene whose Move players or question goes with the press on it. The focus then stays in that scene's row. */
  const answered = useRef<string | null>(null);
  const rows = useRef<HTMLDivElement>(null);
  // A press on a scene that warns shows the warning, and only Move anyway goes past it: another press here may be the second tap of a double tap.
  const movePlayers = (row: Scene, confirmed = false) => {
    if (confirmMove === row.id && !confirmed) return question.again();
    const scene = props.moveTarget?.(row) ?? row;
    const step = mover.move(scene, { confirmed });
    if (step.t !== "ask") answered.current = row.id;
    setConfirmMove(step.t === "ask" ? row.id : null);
  };
  const dropQuestion = (id: string) => {
    answered.current = id;
    setConfirmMove(null);
  };
  useEscapeStep(question.step, confirmMove, () => {
    if (confirmMove !== null) dropQuestion(confirmMove);
  });
  const underWay = mover.movingTo !== null;
  useLayoutEffect(() => {
    // One that closed by itself, over what it warned of, takes the focus with it just the same.
    const id = answered.current ?? (confirmMove === null ? stood.current : null);
    stood.current = confirmMove;
    if (id === null) return;
    if (!underWay) answered.current = null;
    if (document.activeElement !== null && document.activeElement !== document.body) return;
    const at = rows.current?.querySelector(`[data-search-page="${recordPage("scene", id)}"]`);
    (at?.querySelector<HTMLElement>("[aria-haspopup]") ?? at?.querySelector<HTMLElement>("button"))?.focus({ preventScroll: true });
  }, [confirmMove, underWay, moving, playerSceneId]);

  const places = groups.flatMap((g) => [`folder:${g.folder}`, ...g.scenes.map((s) => s.id)]);
  const moveFocus = useMovedFocus(places);
  const reorder = (order: string[] | null) => {
    if (!order) return;
    moveFocus();
    actions.dispatch({ t: "scene.reorder", order });
  };

  const saveCollapsed = (next: Set<string>) => {
    setCollapsed(next);
    writeCollapsed(deviceStorage(), roomId, next);
  };

  const toggleFolder = (folder: string) => {
    if (folder === props.shownFolder) {
      props.onShownFolderTap?.();
      // Open for now only, it folds again as this device kept it, and nothing is written.
      if (collapsed.has(folder)) return;
    }
    const next = new Set(collapsed);
    if (!next.delete(folder)) next.add(folder);
    saveCollapsed(next);
  };

  const renameFolder = (from: string, to: string) => {
    sendFolderRename(actions, scenes, from, to);
    renamed.current = to;
    if (collapsed.has(from)) {
      const next = new Set(collapsed);
      next.delete(from);
      saveCollapsed(next.add(to));
    }
  };

  // A question or a form that comes or goes, and Reorder, put something else under the finger that tapped.
  // A scene or a folder that an arrow has moved leaves another one's arrow there, and players who move take a line from one row and give it to another.
  const moved = usePressGuard([`players:${playerSceneId}`, ...places]);

  const row = (group: SceneGroup, scene: Scene, i: number) => {
    const viewing = scene.id === viewingId;
    const name = scene.name || "Untitled";
    const awaited = moving === scene.id;
    const playersHere = scene.id === playerSceneId && !awaited;
    return (
      <li key={scene.id} data-search-page={recordPage("scene", scene.id)}>
        <Together dense>
          <GoRow
            index
            level
            here={viewing}
            busy={scene.id === loadingId}
            busyWords="Loading"
            leading={<SceneThumb scene={scene} />}
            detail={<RowDetail about={sceneRowDetail(scene, floorCounts.get(scene.id))} viewing={viewing} players={awaited ? "coming" : playersHere ? "here" : null} />}
            beside={arranging ? arrows(name, i > 0 ? () => reorder(moveScene(groups, scene.id, -1)) : null, i < group.scenes.length - 1 ? () => reorder(moveScene(groups, scene.id, 1)) : null) : <SceneMenuButton scene={scene} viewing={viewing} scenes={scenes} folders={folders} onMovePlayers={awaited || playersHere ? null : () => movePlayers(scene)} />}
            onClick={() => actions.switchScene(scene.id, "floor")}
          >
            {name}
          </GoRow>
          <Said busy={awaited} busyWords={MOVING_PLAYERS} />
          {confirmMove === scene.id ? (
            <div ref={question.step}>
              <div role="group" aria-label={`Move players to ${name}?`} tabIndex={-1} style={{ outline: "none" }}>
                <Together>
                  <div role="alert">
                    <Note>{warningFor(scene)}</Note>
                  </div>
                  <ActionRow leave={<Leave onClick={() => dropQuestion(scene.id)}>Cancel</Leave>} main={<Main onClick={() => movePlayers(scene, true)}>Move anyway</Main>} />
                </Together>
              </div>
            </div>
          ) : null}
        </Together>
      </li>
    );
  };

  const isShut = (folder: string) => collapsed.has(folder) && folder !== props.shownFolder;
  /** A folder that shows its scenes has room of its own under them. */
  const lastFolder = groups.at(-1)?.folder ?? null;
  const endsOpen = lastFolder !== null && !isShut(lastFolder);

  // The sheet's header already says "Scenes", so the list's own label says which ones (F25).
  return (
    <div {...question.around} data-shows={`${arranging}|${confirmMove}|${renaming}`} style={{ paddingBottom: GAPS.sections }}>
      <Together>
        <ListHead
          action={
            scenes.length > 1 ? (
              <Act
                faces={REORDER_FACES}
                onClick={() =>
                  leaveFirst(() => {
                    setConfirmMove(null);
                    setRenaming(null);
                    renamed.current = null;
                    setArranging(!arranging);
                  })
                }
              >
                {arranging ? "Done" : "Reorder"}
              </Act>
            ) : null
          }
        >
          All scenes
        </ListHead>
        <div ref={rows} {...moved} style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr)" }}>
          {groups.map((group) => {
            const list = <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: theme.space(2) }}>{group.scenes.map((scene, i) => row(group, scene, i))}</ul>;
            const folder = group.folder;
            if (folder === null) {
              return (
                <div key="loose" style={{ paddingBottom: folderGroups.length > 0 ? theme.space(4) : 0 }}>
                  {list}
                </div>
              );
            }
            const shut = isShut(folder);
            const f = folderGroups.indexOf(group);
            const count = group.scenes.length;
            const holds = [`${count} ${count === 1 ? "scene" : "scenes"}`, ...(group.scenes.some((s) => s.id === playerSceneId) ? ["players here"] : []), ...(group.scenes.some((s) => s.id === viewingId) ? ["you are here"] : [])].join(" · ");
            const header = { open: !shut, value: holds, level: 3 as const };
            if (arranging) {
              return (
                <div key={`folder:${folder}`} style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: theme.space(2), paddingBottom: shut ? 0 : theme.space(4), borderTop: `${theme.line.border}px solid ${theme.color.border}` }}>
                  <div style={{ display: "flex", alignItems: "center", gap: theme.space(2) }}>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <OpenLine {...header} onClick={() => toggleFolder(folder)}>
                        {folder}
                      </OpenLine>
                    </div>
                    {arrows(`the folder ${folder}`, f > 0 ? () => reorder(moveFolder(groups, folder, -1)) : null, f < folderGroups.length - 1 ? () => reorder(moveFolder(groups, folder, 1)) : null)}
                  </div>
                  {shut ? null : list}
                </div>
              );
            }
            return (
              // A new name half typed waits in the folder while it is shut.
              <Fold key={`folder:${folder}`} {...header} title={folder} keep={renaming === folder} onToggle={() => toggleFolder(folder)}>
                {list}
                {renaming === folder ? (
                  <FolderRename
                    folder={folder}
                    folders={folders}
                    onAsk={props.onAsk}
                    onLeave={() => {
                      renamed.current = folder;
                      setRenaming(null);
                    }}
                    onRename={(to) => {
                      renameFolder(folder, to);
                      setRenaming(null);
                    }}
                  />
                ) : (
                  <Line>
                    <Act
                      quiet
                      icon="edit"
                      aria-label={`Rename folder ${folder}`}
                      ref={(el) => {
                        if (!el || renamed.current !== folder) return;
                        renamed.current = null;
                        el.focus({ preventScroll: true });
                      }}
                      onClick={() =>
                        leaveFirst(() => {
                          // The folder left by Discard would take the focus from this one's field.
                          renamed.current = null;
                          setRenaming(folder);
                        })
                      }
                    >
                      Rename folder
                    </Act>
                  </Line>
                )}
              </Fold>
            );
          })}
          <div style={{ paddingTop: endsOpen ? 0 : theme.space(4) }}>{props.end}</div>
        </div>
      </Together>
    </div>
  );
}

/** What a scene's row says under its name. It is all in one flow of text, which the row centers by its capitals. The players' line says where they are, or while the server takes long that they are on their way. */
function RowDetail(props: { about: string; viewing: boolean; players: "here" | "coming" | null }) {
  return (
    <>
      {props.about}
      {props.viewing ? <HereWords /> : null}
      {props.players === null ? null : (
        // Words alone in both, as a spinner beside the longer ones took a second line on a phone at 130%, and the row changed its height as the players came.
        <span style={{ display: "block", ...(props.players === "here" ? { color: TAG_TONES.turn.text, fontWeight: theme.weight.strong } : null) }}>{props.players === "here" ? "Players here" : MOVING_PLAYERS}</span>
      )}
    </>
  );
}

/**
 * An element's own style takes a size only with its unit. Without one the
 * hidden words kept their width, and at the end of a line they let the panel
 * scroll sideways.
 */
const OUT_OF_SIGHT = { ...VISUALLY_HIDDEN, width: "1px", height: "1px" };

/**
 * "you are here" at the end of a row's line. It is the first to go where
 * that line is short, since the row's edge and color say it too. A screen
 * reader hears it all the same. React gives the words no style, so what is
 * set here stays.
 */
function HereWords() {
  const words = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const own = words.current;
    const line = own?.parentElement;
    if (!own || !line) return;
    const fit = () => {
      Object.assign(own.style, OUT_OF_SIGHT);
      const without = line.offsetHeight;
      own.removeAttribute("style");
      own.style.whiteSpace = "nowrap";
      if (line.offsetHeight > without) Object.assign(own.style, OUT_OF_SIGHT);
    };
    fit();
    return refitOn(line, fit);
  }, []);
  return (
    <>
      {" "}
      <span ref={words}>· you are here</span>
    </>
  );
}

/** Reorder turns into Done where it stands, so it is as wide for both. */
const REORDER_FACES = [{ words: "Reorder" }, { words: "Done" }];

/** The two arrows that move a scene or a folder while arranging, null for the way it cannot go. That arrow keeps the focus, as the last press of a run of them leaves it there. */
function arrows(what: string, up: (() => void) | null, down: (() => void) | null) {
  return [
    <Act key="up" alone="boxed" icon="arrowUp" why={up ? undefined : "It is the first already."} onClick={() => up?.()}>
      {`Move ${what} up`}
    </Act>,
    <Act key="down" alone="boxed" icon="arrowDown" why={down ? undefined : "It is the last already."} onClick={() => down?.()}>
      {`Move ${what} down`}
    </Act>,
  ] as const;
}

/**
 * A scene's picture, 64 by 48 px: its own thumbnail, or until it has one the
 * map's small copy, or for a blank mat its background color. A picture
 * that fails to load falls through to the next.
 */
function SceneThumb(props: { scene: Scene }) {
  const { scene } = props;
  const assets = useAssets();
  const [failed, setFailed] = useState<ReadonlySet<string>>(() => new Set());
  const src = thumbSources(scene)
    .map((s) => assets.url(s.assetId, s.variant))
    .find((url) => !failed.has(url));
  return (
    <span
      aria-hidden
      style={{
        flex: "none",
        width: THUMB_WIDTH,
        height: 48,
        overflow: "hidden",
        borderRadius: theme.radius.sm,
        border: `${theme.line.border}px solid ${theme.color.border}`,
        background: scene.background,
      }}
    >
      {src ? (
        <img
          src={src}
          alt=""
          loading="lazy"
          decoding="async"
          draggable={false}
          onError={() => setFailed((f) => new Set(f).add(src))}
          style={{ display: "block", width: "100%", height: "100%", objectFit: "cover" }}
        />
      ) : null}
    </span>
  );
}

/** The thumbnail's width. */
const THUMB_WIDTH = 64;

/** The folder goes with its last scene, or with its name, which another DM may have changed. */
const folderStops =
  (folder: string): Stops =>
  (s) =>
    seatStops(s) ?? (s.view && !Object.values(s.view.scenes).some((scene) => scene.folder === folder) ? "The folder is gone." : null);

/**
 * The new name of a folder, at the end of its scenes where Rename folder
 * stood. It renames the folder on every scene in it as one undo step, and
 * says first when the new name is another folder's, which merges the two.
 */
function FolderRename(props: { folder: string; folders: readonly string[]; onAsk?(): void; onLeave(): void; onRename(to: string): void }) {
  const { folder } = props;
  const [draft, setDraft] = useState(folder);
  const [invalid, setInvalid] = useState(false);
  // A rename only Save sends keeps the sheet from a swipe's close (docs/design/design-v1-sheet-swipe.md 4.5), and every other way out asks.
  const leaving = useLeaveAsk({ unsaved: draft !== folder, about: aboutOf(folder, draft), leave: props.onLeave, opens: props.onAsk, of: `the new name of the folder ${folder}`, stops: folderStops(folder) });
  const merge = renameMergesInto(props.folders, folder, draft);
  // Another DM may give a folder this very name while the form is open, and Save would then merge the two unread.
  const read = useAnswersOnceRead(aboutOf([...props.folders].sort()));
  const save = (pressedAt: number) => {
    if (!read(pressedAt)) return;
    const name = cleanFolderName(draft);
    if (name === null) return setInvalid(true);
    // The old folder goes with the press.
    leaving.sent();
    props.onRename(name);
  };
  return (
    <Together>
      <Type
        label="Folder name"
        autoFocus
        value={draft}
        maxLength={LIMITS.folderNameChars}
        error={invalid ? FOLDER_NAME_RULE : null}
        hint={merge !== null ? <span style={{ color: theme.color.warning }}>{merge} already exists. Its scenes and these will share one folder.</span> : undefined}
        onChange={(e) => {
          setDraft(e.target.value);
          setInvalid(false);
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter") save(e.timeStamp);
        }}
      />
      <LeaveRow leave={leaving} main={<Main onClick={(e) => save(e.timeStamp)}>Save</Main>} />
    </Together>
  );
}
