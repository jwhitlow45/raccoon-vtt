import { useEffect, useRef, useState } from "react";
import { LIMITS } from "#shared/limits.ts";
import type { Scene } from "#shared/model.ts";
import { FLOOR_HEIGHT } from "#shared/protocol.ts";
import { FLOOR_WORDS } from "#shared/rules/floors.ts";
import { DeletePart } from "../../components/DeletePart.tsx";
import { Act, Acts, Leave, Line, Part, Step, Together, Type } from "../../components/kinds/index.ts";
import { Help } from "../../components/Panel.tsx";
import { useSwapGuard } from "../../components/swapGuard.ts";
import { useEscapeDiscard } from "../../lib/escape.ts";
import { SAVED_VALUE_ATTR } from "../../lib/sheetSwipe.ts";
import { SAVED_VALUE_ATTR } from "../../lib/sheetSwipe.ts";
import { theme } from "../../lib/theme.ts";
import { useRoomActions, useRoomView } from "../../state/view.ts";
import { FLOOR_ROOT_ATTR, FLOOR_ROOTS } from "../floors/ids.ts";
import { floorsTopFirst, GO_TO_FLOOR, heightOf, hideRefusal, moveBetweenRefusal, moveReasonsLine, orderAfterMove, PLAYERS_LINES, playersAt, removeRefusal, SHOW_HELP, wholeHeight } from "./floorWords.ts";

/**
 * One floor's page inside the Floors group (docs/design/design-v1-floors.md
 * 7.1): its name, its height above the floor below, whether players have it,
 * where it stands in the stack, which floor the DM looks at, and Remove.
 * Opens on the name, selected after an add, so the DM types over "New floor".
 * What is off says why in a line under the buttons, since a disabled
 * button alone does not (nothing here needs hover).
 *
 * The one button to players keeps its place and its width for both of its
 * states, and so does the one that shows the floor to the DM.
 */
export function FloorPage(props: { floor: Scene; selectName: boolean; onBack(): void }) {
  const { floor } = props;
  const actions = useRoomActions();
  const view = useRoomView((s) => s.view);
  const shownId = useRoomView((s) => s.sceneId);
  // The lowest floor has no height, so a move to and from the bottom shifts what stands under it, and the second tap of a double tap would land on another button.
  const swap = useSwapGuard(floor.floor?.level === 0 ? "lowest" : "above");
  if (!view || !floor.floor) return null;
  const floors = floorsTopFirst(view, floor.id);
  const bottomFirst = floors.slice().reverse();
  const level = floor.floor.level;
  const at = playersAt(view, floor);
  const shown = shownId === floor.id;
  const hide = hideRefusal(view, floor);
  const remove = removeRefusal(view, floor);
  const open = at !== "not";
  const height = heightOf(floor);
  // Stairs join floors next to each other, so a move that would put a floor between them is off, with the reason under the row.
  const moveUp = moveBetweenRefusal(view, bottomFirst, floor.id, true);
  const moveDown = moveBetweenRefusal(view, bottomFirst, floor.id, false);
  const moveReason = moveReasonsLine(moveUp, moveDown);

  const order = (up: boolean) => {
    const next = orderAfterMove(bottomFirst, floor.id, up);
    if (next) actions.dispatch({ t: "floor.order", sceneId: floor.id, floors: next });
  };
  const setHeight = (typed: number) => {
    const next = wholeHeight(typed);
    if (next !== height) actions.dispatch({ t: "scene.update", sceneId: floor.id, patch: { floor: { height: next } } });
  };
  const removeFloor = () => {
    // The view moves off a floor that is about to go, to the one below it, else the one above.
    if (shown) {
      const neighbor = bottomFirst[level - 1] ?? bottomFirst[level + 1];
      if (neighbor) actions.showFloor(neighbor.id);
    }
    actions.dispatch({ t: "scene.delete", sceneId: floor.id });
    props.onBack();
  };

  return (
    <div {...{ [FLOOR_ROOT_ATTR]: FLOOR_ROOTS.page }} {...swap} style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: theme.space(4), minWidth: 0 }}>
      <Line>
        <Leave onClick={props.onBack}>Back to Floors</Leave>
      </Line>
      <FloorName key={floor.id} floor={floor} others={floors} select={props.selectName} />
      {level === 0 ? null : (
        <Together>
          <div style={{ fontSize: theme.font.body14, fontWeight: theme.weight.strong }}>Height above the floor below</div>
          <Step label="Height above the floor below" value={height} min={FLOOR_HEIGHT.min} max={FLOOR_HEIGHT.max} by={FLOOR_HEIGHT.step} unit="ft" search="scenes.floor.height" onChange={setHeight} />
          <Help>
            {FLOOR_HEIGHT.min} to {FLOOR_HEIGHT.max} ft, in steps of {FLOOR_HEIGHT.step}.
          </Help>
        </Together>
      )}
      <Part title="Players" level={4}>
        <Together>
          <div style={{ fontSize: theme.font.body14, lineHeight: theme.leading.body }}>{PLAYERS_LINES[at]}</div>
          <Line>
            <Act search="scenes.floor.players" players={open ? "hide" : "show"} faces={PLAYERS_FACES} why={open ? (hide ?? undefined) : undefined} onClick={() => actions.dispatch({ t: "floor.open", sceneId: floor.id, open: !open })}>
              {open ? "Hide from players" : "Show to players"}
            </Act>
          </Line>
          <Help>{open && hide !== null ? hide : SHOW_HELP}</Help>
        </Together>
      </Part>
      <Together>
        <Acts>
          <Act icon="arrowUp" search="scenes.floor.order" why={level >= floors.length - 1 ? "It is the top floor." : (moveUp ?? undefined)} onClick={() => order(true)}>
            Move up
          </Act>
          <Act icon="arrowDown" why={level === 0 ? "It is the lowest floor." : (moveDown ?? undefined)} onClick={() => order(false)}>
            Move down
          </Act>
        </Acts>
        {moveReason !== null ? <Help>{moveReason}</Help> : null}
        {/* It moves the DM's view and not the floor, so it has a line apart from the stack's two moves. */}
        <Line>
          <Act search="scenes.floor.show" faces={SHOW_FACES} why={shown ? "It is on your screen now." : undefined} onClick={() => actions.showFloor(floor.id)}>
            {shown ? ON_YOUR_SCREEN : GO_TO_FLOOR}
          </Act>
        </Line>
      </Together>
      <DeletePart search="scenes.floor.remove" lost={`Removes ${floor.floor.name} with everything on it. Undo brings it back.`} why={remove} ask={`Remove ${floor.floor.name} and everything on it?`} deed="Remove floor" onRemove={removeFloor}>
        Remove floor
      </DeletePart>
    </div>
  );
}

const ON_YOUR_SCREEN = "On your screen";
const PLAYERS_FACES = [{ words: "Show to players", players: "show" as const }, { words: "Hide from players", players: "hide" as const }];
const SHOW_FACES = [{ words: GO_TO_FLOOR }, { words: ON_YOUR_SCREEN }];

/**
 * The floor's name, saved on Enter or blur like the scene's. A name another
 * floor of the scene has is refused here in the server's words, before it is sent.
 */
function FloorName(props: { floor: Scene; others: readonly Scene[]; select: boolean }) {
  const { floor } = props;
  const actions = useRoomActions();
  const name = floor.floor?.name ?? "";
  const [text, setText] = useState(name);
  const [error, setError] = useState<string | null>(null);
  const saved = useRef(name);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    setText(name);
    saved.current = name;
  }, [name]);
  // A page opens on its name (design 12), after an add with the placeholder name selected.
  useEffect(() => {
    input.current?.focus({ preventScroll: false });
    if (props.select) input.current?.select();
  }, [props.select]);
  const save = () => {
    const trimmed = text.trim();
    if (!trimmed) {
      setText(name);
      setError(null);
      return;
    }
    if (trimmed === saved.current) {
      setError(null);
      return;
    }
    if (props.others.some((o) => o.id !== floor.id && o.floor?.name === trimmed)) {
      setError(FLOOR_WORDS.sameName(floor.name, trimmed));
      return;
    }
    setError(null);
    saved.current = trimmed;
    actions.dispatch({ t: "scene.update", sceneId: floor.id, patch: { floor: { name: trimmed } } });
  };
  const drop = useEscapeDiscard(() => {
    setText(name);
    setError(null);
  });
  return (
    <Type
      ref={input}
      label="Floor name"
      search="scenes.floor.name"
      typedOver={name}
      {...{ [SAVED_VALUE_ATTR]: name }}
      value={text}
      maxLength={LIMITS.floorNameChars}
      error={error}
      onChange={(e) => {
        drop.onType();
        setText(e.target.value);
        setError(null);
      }}
      onFocus={drop.onFocus}
      onBlur={() => (drop.blurSaves() ? save() : undefined)}
      onKeyDown={(e) => {
        drop.onKeyDown(e);
        if (e.key === "Enter") save();
      }}
    />
  );
}
