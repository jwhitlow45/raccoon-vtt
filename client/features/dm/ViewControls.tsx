import { useCallback, useId, useMemo, useState, useSyncExternalStore } from "react";
import { useStore } from "zustand";
import type { Member } from "#shared/model.ts";
import { Button } from "../../components/Button.tsx";
import { Select } from "../../components/Field.tsx";
import { Notice } from "../../components/Notice.tsx";
import { Group, Help } from "../../components/Panel.tsx";
import { Switch } from "../../components/Switch.tsx";
import { theme } from "../../lib/theme.ts";
import { useRoomScope, useScoped } from "../../state/scope.ts";
import { useRoomActions, useRoomStore, useRoomUi, useRoomView } from "../../state/view.ts";
import { currentFocus, focusEvent, focusScene as sceneInFocus, subscribeFocus } from "./camera.ts";
import { followAtOf, sendFollow } from "./followReceipt.ts";
import { viewAsSlot } from "./viewAs.tsx";
import { PartySightToggle } from "../vision/PartySightToggle.tsx";
import { partySightSlot, visionOn } from "../vision/sightMode.ts";
import { checkSummary, screensSummary } from "./summaries.ts";
import { onPlayersScene, openFloor } from "#shared/rules/floors.ts";
import { playersPlace } from "../floors/words.ts";
import { notReached } from "../../pages/chipWords.ts";

/** A DM panel group's fold, from the panel's store (lib/folds.ts). */
type GroupFold = { open: boolean; onToggle(): void };

/**
 * The DM's view tools (features section 13), in two groups by what they do
 * (docs/design/design-v1-layout-hierarchy.md M4). "Players' screens" acts on the
 * table: follow me, bring everyone here, black out. "Preview"
 * only looks: view as a player and party sight. Undo and Redo sit in the
 * top bar on every layout (M2), so the panel has no copy of its own. Each
 * is a group that folds (docs/design/design-v1-panel-groups.md 6.2), kept
 * mounted, so a sent Bring everyone here still says so when opened again.
 */
export function ViewControls(props: { screens: GroupFold; check: GroupFold }) {
  const actions = useRoomActions();
  const store = useRoomStore();
  const ui = useRoomUi();
  const view = useRoomView((s) => s.view?.meta.view);
  const members = useRoomView((s) => s.view?.members);
  const sceneId = useRoomView((s) => s.sceneId);
  // The DM menu's two inputs (pages/chipMenus.ts DmMenuView, docs/design/design-v1-floors.md 7.3), so the panel and the menu show one of three states alike.
  const holdHere = useRoomView((s) => (s.view && s.sceneId ? openFloor(s.view, s.sceneId) : false));
  const sceneHere = useRoomView((s) => (s.view && s.sceneId ? onPlayersScene(s.view, s.sceneId) : false));
  const playersAt = useRoomView((s) => (s.view && s.view.meta.playerSceneId ? playersPlace(s.view, s.view.meta.playerSceneId, s.sceneId) : ""));
  const floorName = useRoomView((s) => (s.sceneId ? (s.view?.scenes[s.sceneId]?.floor?.name ?? "") : ""));
  const scope = useRoomScope();
  const subscribe = useCallback((listener: () => void) => subscribeFocus(scope, listener), [scope]);
  const focus = () => sceneInFocus(scope);
  // The same reader serves a render to markup, so a test can draw the panel (panels/DmPanel.test.ts).
  const focusScene = useSyncExternalStore(subscribe, focus, focus);
  const [sent, setSent] = useState(false);
  // Party sight says so while it veils the map, which it does only on a scene with party vision (PartySightToggle).
  const partySight = useStore(useScoped(partySightSlot), (s) => s.on);
  const sightShown = useRoomView((s) => {
    const scene = s.sceneId ? s.view?.scenes[s.sceneId] : undefined;
    return scene !== undefined && visionOn(scene);
  });

  if (!view) return null;
  const screens = screensSummary({ onPlayerScene: holdHere, playerSceneName: playersAt || null, follow: view.follow, blackout: view.blackout });
  return (
    <>
      <Group label="Players' screens" {...props.screens} keep wholeSummary summary={screens} search="dm.screens">
        {!sceneHere ? (
          <Notice role="status">
            You are looking at a different scene than the players{playersAt ? `, who are on ${playersAt}` : ""}. Follow
            me and Bring everyone here move players only while you look at their scene.
          </Notice>
        ) : !holdHere ? (
          <Notice role="status">{notReached(floorName)}</Notice>
        ) : null}
        <Switch
          label="Follow me"
          search="dm.screens.follow"
          help="Players' maps follow yours as you pan and zoom, until you turn this off."
          checked={view.follow}
          onChange={(follow) => sendFollow(actions, (text, tone) => ui.notify(text, tone), follow, () => followAtOf(store.getState()))}
        />
        <div style={{ display: "grid", gap: theme.space(1), padding: `${theme.space(2)}px 0` }}>
          <Button
            size="sm"
            search="dm.screens.bring"
            disabled={!holdHere || focusScene !== sceneId}
            onClick={() => {
              const f = currentFocus(scope);
              if (!f || f.sceneId !== sceneId) return;
              actions.sendEph(focusEvent(f));
              setSent(true);
            }}
            style={{ justifySelf: "start" }}
          >
            Bring everyone here
          </Button>
          <Help>{sent ? "Done. Players' maps moved to what you see now." : "Moves every player's map to what you see now, once."}</Help>
        </div>
        <Switch
          label="Black out players' screens"
          search="dm.screens.blackout"
          help={'Players see only black and "The DM has paused the game." Use it for a break or before a reveal.'}
          checked={view.blackout}
          onChange={(blackout) => actions.dispatch({ t: "view.blackout", blackout })}
        />
      </Group>
      <Group label="Preview" {...props.check} keep wholeSummary summary={checkSummary(partySight && sightShown)} search="dm.preview">
        <ViewAsPlayer members={members} />
        <PartySightToggle />
      </Group>
    </>
  );
}

/**
 * View as a player (docs/design/design-v1-per-player-vision.md 7.4): the server's preview of that player, from whichever scene the DM is on, which stays the DM's.
 * The general entry, for a player with no token on the scene. A token's bar and panel open the same one preview (viewAs.tsx).
 */
function ViewAsPlayer(props: { members: Record<string, Member | undefined> | undefined }) {
  const selectId = useId();
  const players = useMemo(
    () =>
      Object.values(props.members ?? {})
        .filter((m): m is Member => m !== undefined && m.kind === "player")
        .sort((a, b) => a.name.localeCompare(b.name)),
    [props.members],
  );
  const [picked, setPicked] = useState<string | null>(null);
  const viewAs = useScoped(viewAsSlot);
  const chosen = players.find((p) => p.id === picked) ?? players[0];

  if (players.length === 0) return <Help>View as a player: no players have joined yet.</Help>;
  return (
    <div style={{ display: "grid", gap: theme.space(1), padding: `${theme.space(1)}px 0 ${theme.space(2)}px` }}>
      <label htmlFor={selectId} style={{ fontSize: theme.font.input, fontWeight: theme.weight.strong }}>
        View as a player
      </label>
      <div style={{ display: "flex", gap: theme.space(2) }}>
        <Select id={selectId} search="dm.preview.view-as" value={chosen?.id ?? ""} onChange={(e) => setPicked(e.target.value)} style={{ flex: 1 }}>
          {players.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </Select>
        <Button
          size="sm"
          disabled={!chosen}
          onClick={(e) => {
            if (chosen) viewAs.open({ memberId: chosen.id, name: chosen.name, returnFocus: e.currentTarget });
          }}
        >
          View
        </Button>
      </div>
      <Help>Shows the scene as that player can see it: their sight, fog and own map, and only what they may see. It isn't a mirror of their screen. Nothing you do there is saved.</Help>
    </div>
  );
}
