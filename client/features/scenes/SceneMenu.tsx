import { useEffect, useState, type RefObject } from "react";
import type { RoomState, Scene } from "#shared/model.ts";
import { LIMITS } from "#shared/limits.ts";
import { floorsOf } from "#shared/rules/floors.ts";
import { DiscardQuestion } from "../../components/Dialog.tsx";
import { ErrorText } from "../../components/Field.tsx";
import { useHeldForm } from "../../components/heldForms.ts";
import { headerSections, type HeaderMenuItem } from "../../components/HeaderDots.tsx";
import { aboutOf, ActionRow, ChooseCards, Leave, Main, Open, Part, TickBox, Together, Type } from "../../components/kinds/index.ts";
import { Menu, type MenuPickResult } from "../../components/Menu.tsx";
import { Help } from "../../components/Panel.tsx";
import { Popover, usePopover } from "../../components/Popover.tsx";
import { UnsavedInput } from "../../lib/sheetSwipe.ts";
import { theme } from "../../lib/theme.ts";
import { useHere } from "../../lib/useHere.ts";
import { CHIP_WORDS } from "../../pages/chipWords.ts";
import { useRoomScope } from "../../state/scope.ts";
import { useAssets, useRoomActions, useRoomStore, useRoomUi, useRoomView } from "../../state/view.ts";
import { DiscardFoot } from "../clock/DiscardFoot.tsx";
import { useDiscard } from "../clock/useDiscard.ts";
import { sceneStops } from "../tokens/formStops.ts";
import { openMadeScene } from "./arrival.ts";
import { DUPLICATE_DEFAULTS, duplicateOp, fogHint, type DuplicateInclude } from "./duplicate.ts";
import { SCENES_FULL } from "./floorSource.ts";
import { cleanFolderName, FOLDER_NAME_RULE, folderNames } from "./folders.ts";
import { lostWith, SceneDeleteDialog, useSceneDelete } from "./SceneDelete.tsx";
import { SceneSheet } from "./SceneSheet.tsx";
import { makeThumbnail, thumbsSlot } from "./thumbs.ts";

type Step = "duplicate" | "folder" | "delete";

/**
 * The three dots on a scene's row. What asks for more first opens in a
 * dialog of its own, and the rest is done in the menu.
 *
 * `onMovePlayers` is null on the scene where the players are. What the move
 * asks opens under the row, in the list (SceneList.tsx).
 */
export function SceneMenuButton(props: { scene: Scene; viewing: boolean; scenes: readonly Scene[]; folders: readonly string[]; onMovePlayers: (() => void) | null }) {
  const { scene, viewing } = props;
  const [step, setStep] = useState<Step | null>(null);
  const popover = usePopover({ kind: "menu" });
  const deletion = useSceneDelete(scene, props.scenes, viewing);
  const thumbnail = useThumbnail(scene, viewing, popover.open);
  const more = `More for ${scene.name || "Untitled"}`;
  const close = () => setStep(null);
  const { onMovePlayers } = props;
  const items: HeaderMenuItem[] = [
    ...(onMovePlayers ? [{ id: "move", kind: "act", title: CHIP_WORDS.movePlayers, players: "show" } as const] : []),
    { id: "duplicate", kind: "act", title: "Duplicate…", icon: "duplicate", description: "A copy next to this scene, with what you choose." },
    { id: "folder", kind: "act", title: "Move to folder…", icon: "library", description: scene.folder === undefined ? "In no folder now." : `In ${scene.folder} now.` },
    {
      id: "thumbnail",
      kind: "act",
      title: "Update thumbnail",
      icon: "image",
      busy: thumbnail.busy,
      busyWords: "Updating",
      disabled: !viewing,
      note: viewing ? (thumbnail.done ? "Updated" : undefined) : "Open it first",
      description: viewing ? (thumbnail.done ? "Updated." : "Draws this scene's map and build again.") : "Open this scene first. Only the scene on screen can be drawn.",
    },
    {
      id: "delete",
      kind: "remove",
      title: "Delete scene",
      asks: "step",
      disabled: deletion.blocked !== null,
      note: deletion.blocked !== null ? "The last one" : undefined,
      description: deletion.blocked ?? lostWith(deletion.floors),
    },
  ];
  const pick = (id: string): MenuPickResult => {
    if (id === "move") return onMovePlayers?.();
    if (id === "thumbnail") {
      void thumbnail.run();
      return "stay";
    }
    setStep(id as Step);
  };
  return (
    <>
      {/* The search for Delete scene leads to the dots of the scene in view, and opens them. */}
      <Open {...popover.anchorProps} {...(viewing ? { search: "scenes.delete" } : null)} open={popover.open} sign="dots">
        {more}
      </Open>
      <Popover handle={popover} side="below" flip>
        <Menu label={more} sections={headerSections(items)} onPick={pick} />
      </Popover>
      {step === "duplicate" ? <DuplicateDialog scene={scene} opener={popover.anchor} onClose={close} /> : null}
      {step === "folder" ? <FolderDialog scene={scene} folders={props.folders} opener={popover.anchor} onClose={close} /> : null}
      {step === "delete" ? <SceneDeleteDialog scene={scene} deletion={deletion} opener={popover.anchor} onClose={close} /> : null}
    </>
  );
}

function DuplicateDialog(props: { scene: Scene; opener: RefObject<HTMLElement | null>; onClose(): void }) {
  const { scene, onClose } = props;
  const duplicate = useDuplicate(scene, onClose);
  const name = scene.name || "Untitled";
  const floors = useRoomView((s) => (s.view ? floorsOf(s.view, scene.id).length : 1));
  const full = useRoomView((s) => (s.view ? !copyFits(s.view, scene.id) : false));
  const unsaved = !duplicate.busy && duplicate.changed;
  const { armed, leave, onClose: askedClose, stay } = useDiscard(unsaved, onClose, duplicate.include);
  useHeldForm(unsaved ? { of: `your choices for a copy of ${name}`, stops: sceneStops(scene.id) } : null);
  return (
    <SceneSheet
      title={`Duplicate ${name}`}
      onClose={askedClose}
      opener={props.opener}
      question={armed ? <DiscardQuestion /> : undefined}
      footer={
        <DiscardFoot asking={armed} about={aboutOf(duplicate.include)} onStay={stay} onDiscard={onClose}>
          <ActionRow
            main={
              <Main disabled={full} busy={duplicate.busy} busyWords="Duplicating" onClick={duplicate.start}>
                Duplicate
              </Main>
            }
            leave={<Leave onClick={leave}>Cancel</Leave>}
          />
        </DiscardFoot>
      }
    >
      {/* Only Duplicate sends the choices, so a swipe springs back once any changed, inside the sheet whose swipe it holds (docs/design/design-v1-sheet-swipe.md 4.5). */}
      <UnsavedInput unsaved={unsaved} />
      <Part>
        <Help>
          The copy, {`"${name} (copy)"`}, always gets the map and its phases, the build, labels, stamps and lights{floors > 1 ? ` of each of its ${floors} floors, with their weather and sound` : ""}. Also copy:
        </Help>
        <div style={{ display: "grid", gap: theme.space(1) }}>
          <TickBox label="Monsters, NPCs and objects" checked={duplicate.include.creatures} disabled={duplicate.busy} onChange={(creatures) => duplicate.set({ creatures })} />
          <TickBox
            label="Player characters"
            help="Their tokens point at the same characters. Moving the players brings no tokens: copy them here, or place them after the move."
            checked={duplicate.include.characters}
            disabled={duplicate.busy}
            onChange={(characters) => duplicate.set({ characters })}
          />
          <TickBox label="Fog" help={fogHint(scene, duplicate.include.fog)} checked={duplicate.include.fog} disabled={duplicate.busy} onChange={(fog) => duplicate.set({ fog })} />
          <TickBox label="Drawings and placed areas" checked={duplicate.include.drawings} disabled={duplicate.busy} onChange={(drawings) => duplicate.set({ drawings })} />
        </div>
        {full ? <Help>{SCENES_FULL}</Help> : null}
        {duplicate.error ? <ErrorText>{duplicate.error}</ErrorText> : null}
      </Part>
    </SceneSheet>
  );
}

/** Whether the room has room for a copy of the scene: each floor is a scene of its own to the limit, in the room and in the copy. */
export function copyFits(view: Pick<RoomState, "scenes">, sceneId: string): boolean {
  return Object.keys(view.scenes).length + floorsOf(view, sceneId).length <= LIMITS.scenesPerRoom;
}

/**
 * Sends the duplicate and waits for the server, which copies everything in
 * one step. The button ignores taps meanwhile, so a second tap never makes
 * a second copy. Once the copy is taken it opens, under the scene loading
 * notice like any switch (design 14.7), even if the DM closed the sheet.
 */
function useDuplicate(scene: Scene, close: () => void) {
  const actions = useRoomActions();
  const store = useRoomStore();
  const scope = useRoomScope();
  const [include, setInclude] = useState<DuplicateInclude>(DUPLICATE_DEFAULTS);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const mounted = useHere();

  const finish = (newSceneId: string, opened: boolean, message: string | null) => {
    if (opened) {
      close();
      openMadeScene(scope, actions, newSceneId);
      return;
    }
    if (!mounted.current) return;
    setBusy(false);
    setError(message);
  };

  const start = () => {
    if (busy) return;
    const newSceneId = actions.newId();
    setBusy(true);
    setError(null);
    const n = actions.dispatch(duplicateOp(scene.id, newSceneId, scene.name, include), {
      onAnswer: (answer) => {
        if (answer === "taken") finish(newSceneId, true, null);
        // The answer was lost with the connection. The snapshot that followed says whether the copy exists.
        else if (answer === "unknown") finish(newSceneId, store.getState().view?.scenes[newSceneId] !== undefined, "The connection dropped before the server answered, and the copy was not made. Try again.");
        else finish(newSceneId, false, "The scene was not duplicated.");
      },
    });
    if (n === null) finish(newSceneId, false, "The scene could not be duplicated.");
  };

  const changed = (Object.keys(DUPLICATE_DEFAULTS) as (keyof DuplicateInclude)[]).some((k) => include[k] !== DUPLICATE_DEFAULTS[k]);
  return { include, set: (patch: Partial<DuplicateInclude>) => setInclude((i) => ({ ...i, ...patch })), busy, error, start, changed };
}

/** Where the dialog files a scene: outside every folder, in one that exists, or in one named there. */
type Place = "none" | "new" | `in:${string}`;

/** Whether a pick is still among the choices. Another DM may rename a folder, or empty it, while the dialog is open. */
const offers = (folders: readonly string[], place: Place) => place === "new" || (folders.length > 0 && (place === "none" || folders.includes(place.slice("in:".length))));

/**
 * The folders that exist, plus a new one by name. A folder is only a name
 * on its scenes, so typing an existing name moves the scene into it, and a
 * Move to a folder that has gone would make it again. The pick moves
 * nothing before Move, so the arrow keys can go through it.
 */
export function FolderDialog(props: { scene: Scene; folders: readonly string[]; opener: RefObject<HTMLElement | null>; onClose(): void }) {
  const { scene } = props;
  const actions = useRoomActions();
  const store = useRoomStore();
  const here: Place = scene.folder === undefined ? "none" : `in:${scene.folder}`;
  const none = props.folders.length === 0;
  // In a room with no folder there is only a name to give, and one typed stays though another DM makes a folder meanwhile.
  const [picked, setPicked] = useState<Place | null>(none ? "new" : null);
  const start: Place = none ? "new" : here;
  const stands = picked !== null && offers(props.folders, picked);
  const pick = stands ? picked : start;
  // For good, since a folder that comes back under its old name would be chosen again by itself.
  useEffect(() => {
    if (!stands) setPicked(null);
  }, [stands]);
  const [draft, setDraft] = useState("");
  const [invalid, setInvalid] = useState(false);
  const why = pick === here ? HERE_NOW : pick === "new" && draft.trim() === "" ? "Name the new folder first." : undefined;
  const unsaved = pick !== start || draft.trim() !== "";
  const { armed, leave, onClose, stay } = useDiscard(unsaved, props.onClose, pick, draft);
  useHeldForm(unsaved ? { of: `the folder you picked for ${scene.name || "Untitled"}`, stops: sceneStops(scene.id) } : null);
  const move = () => {
    // Enter in the name sends it with the question up too, and is its answer.
    stay();
    if (why !== undefined) return;
    const folder = pick === "none" ? null : pick === "new" ? cleanFolderName(draft) : pick.slice("in:".length);
    if (pick === "new" && folder === null) return setInvalid(true);
    const now = folderNames(Object.values(store.getState().view?.scenes ?? {}).filter((s) => s !== undefined));
    if (!offers(now, pick)) return setPicked(null);
    if (folder !== (scene.folder ?? null)) actions.dispatch({ t: "scene.update", sceneId: scene.id, patch: { folder } });
    props.onClose();
  };
  const option = (value: Place, label: string, help?: string) => ({ value, label, help: value === here ? HERE_NOW : help });
  return (
    <SceneSheet
      title={`Move ${scene.name || "Untitled"} to a folder`}
      onClose={onClose}
      opener={props.opener}
      question={armed ? <DiscardQuestion /> : undefined}
      footer={
        <DiscardFoot asking={armed} about={aboutOf(pick, draft)} onStay={stay} onDiscard={props.onClose}>
          {/* Why Move is off stands over it, as over Show in Show a handout. The scene's own folder says so in its card. */}
          <div style={{ minWidth: 0, display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: theme.space(2) }}>
            {why !== undefined && pick !== here ? <Help>{why}</Help> : null}
            <ActionRow
              main={
                <Main why={why} onClick={move}>
                  Move
                </Main>
              }
              leave={<Leave onClick={leave}>Cancel</Leave>}
            />
          </div>
        </DiscardFoot>
      }
    >
      {/* A pick or a name that only Move sends keeps the sheet from a swipe's close, inside the sheet whose swipe it holds (docs/design/design-v1-sheet-swipe.md 4.5). */}
      <UnsavedInput unsaved={unsaved} />
      <Together>
        {props.folders.length > 0 ? (
          <ChooseCards<Place>
            legend="Folder"
            titled
            value={pick}
            options={[...props.folders.map((folder) => option(`in:${folder}`, folder)), option("none", "No folder", "At the top of the list, over the folders."), option("new", "New folder")]}
            onChange={setPicked}
          />
        ) : null}
        {pick === "new" ? (
          <Type
            label="New folder"
            aria-label="New folder name"
            placeholder="Act one"
            value={draft}
            maxLength={LIMITS.folderNameChars}
            error={invalid ? FOLDER_NAME_RULE : null}
            onChange={(e) => {
              setDraft(e.target.value);
              setInvalid(false);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") move();
            }}
          />
        ) : null}
      </Together>
    </SceneSheet>
  );
}

const HERE_NOW = "This scene is here now.";

/**
 * "Update thumbnail": a wait the DM asked for, so its line shows it until
 * done and says so if it fails (docs/design/design-v1-maps-vision.md section 3.3).
 * Only the scene on screen can be drawn, since the DM's view holds no other
 * scene's build. It goes on while the menu is shut, whose close ends the
 * word that it is done: the next menu opened offers the update again.
 */
export function useThumbnail(scene: Scene, viewing: boolean, open: boolean): { busy: boolean; done: boolean; run(): Promise<void> } {
  const store = useRoomStore();
  const actions = useRoomActions();
  const ui = useRoomUi();
  const assets = useAssets();
  const scope = useRoomScope();
  const [status, setStatus] = useState<"idle" | "busy" | "done">("idle");
  if (status === "done" && !open) setStatus("idle");
  const mounted = useHere();
  const run = async () => {
    const room = store.getState().view;
    if (status === "busy" || !viewing || !room) return;
    setStatus("busy");
    try {
      await makeThumbnail(scope.get(thumbsSlot), { store, actions, assets }, scene.id, room);
      if (mounted.current) setStatus("done");
    } catch {
      ui.notify("The thumbnail could not be updated. Check the connection and try again.");
      if (mounted.current) setStatus("idle");
    }
  };
  return { busy: status === "busy", done: status === "done", run };
}
