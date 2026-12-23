import { useCallback, useMemo, useState, useSyncExternalStore, type ReactNode, type RefObject } from "react";
import { useStore } from "zustand";
import type { Member } from "#shared/model.ts";
import { Act, ChooseLong, Fold, Go, Line, Part, Together, TurnOn } from "../../components/kinds/index.ts";
import { Notice } from "../../components/Notice.tsx";
import { Help } from "../../components/Panel.tsx";
import { usePressGuard } from "../../components/rowsInPlace.ts";
import { GAPS } from "../../lib/kindLooks.ts";
import { chipDialogSlot } from "../../pages/chipDialog.ts";
import { CHIP_WORDS, notReached } from "../../pages/chipWords.ts";
import { useRoomScope, useScoped } from "../../state/scope.ts";
import { useRoomActions, useRoomStore, useRoomUi, useRoomView } from "../../state/view.ts";
import { bringEveryone, focusScene as sceneInFocus, subscribeFocus } from "./camera.ts";
import { followAtOf, sendFollow } from "./followReceipt.ts";
import { playersSceneName } from "./preview.ts";
import { SteadyLine } from "./SteadyLine.tsx";
import { viewAsSlot } from "./viewAs.tsx";
import { PartySightToggle } from "../vision/PartySightToggle.tsx";
import { partySightSlot, visionOn } from "../vision/sightMode.ts";
import { checkSummary } from "./summaries.ts";
import { onPlayersScene, openFloor } from "#shared/rules/floors.ts";
import { playersPlace } from "../floors/words.ts";

const BRING = "Everyone's map moves to what you see now, once.";
const BROUGHT = "Done. Everyone's map shows what you see now.";

/**
 * What the DM uses in play (features section 13), first in the DM panel and
 * never folded: Show a handout… and Bring everyone here, then Follow me and
 * the blackout. Undo and Redo sit in the top bar on every layout (M2), so the
 * panel has no copy of its own. `showButton` is where the focus comes back to
 * from a handout.
 */
export function TableNow(props: { showButton: RefObject<HTMLButtonElement | null> }) {
  const actions = useRoomActions();
  const store = useRoomStore();
  const ui = useRoomUi();
  const dialogs = useScoped(chipDialogSlot);
  const view = useRoomView((s) => s.view?.meta.view);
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
  const notice: ReactNode = !sceneHere ? (
    <>
      You are looking at a different scene than the players{playersAt ? `, who are on ${playersAt}` : ""}. Follow me and Bring everyone here move players only while you look at their scene.
    </>
  ) : !holdHere ? (
    notReached(floorName)
  ) : null;
  // The notice comes and goes with the scene, over all of it.
  const guard = usePressGuard([notice ? "notice" : "none"]);

  if (!view) return null;
  return (
    <div {...guard}>
      <Part>
        {notice ? <Notice role="status">{notice}</Notice> : null}
        <div style={{ display: "grid", gap: GAPS.label }}>
          {/* One under the other at every width, both as wide as the wider: beside or under both, the line would seem to explain both. */}
          <div style={{ display: "grid", gridTemplateColumns: "fit-content(100%)", gap: GAPS.group }}>
            <Act ref={props.showButton} search="dm.handouts.show" aria-haspopup="dialog" onClick={(e) => dialogs.setState({ open: { what: { t: "handout" }, returnFocus: e.currentTarget } })}>
              {CHIP_WORDS.showHandout}
            </Act>
            <Act
              players="show"
              search="dm.screens.bring"
              why={!holdHere ? "Only while you look at the players' scene." : focusScene !== sceneId ? "The map is still loading." : undefined}
              onClick={() => {
                if (sceneId && bringEveryone(scope, sceneId, actions)) setSent(true);
              }}
            >
              Bring everyone here
            </Act>
          </div>
          <SteadyLine other={sent ? BRING : BROUGHT}>{sent ? BROUGHT : BRING}</SteadyLine>
        </div>
        <Together>
          <TurnOn
            search="dm.screens.follow"
            help="Players' maps follow yours as you pan and zoom, until you turn this off."
            on={view.follow}
            onChange={(follow) => sendFollow(actions, (text, tone) => ui.notify(text, tone), follow, () => followAtOf(store.getState()))}
          >
            Follow me
          </TurnOn>
          <TurnOn
            search="dm.screens.blackout"
            help={'Players see only black and "The DM has paused the game." Use it for a break or before a reveal.'}
            on={view.blackout}
            onChange={(blackout) => actions.dispatch({ t: "view.blackout", blackout })}
          >
            Black out players' screens
          </TurnOn>
        </Together>
      </Part>
    </div>
  );
}

/** What only the DM sees: the party's view, the TV's and one player's, and Party sight on a scene with party vision. */
export function PreviewSection(props: { fold: { open: boolean; onToggle(): void } }) {
  const members = useRoomView((s) => s.view?.members);
  // Party sight veils the map only on a scene with party vision (PartySightToggle).
  const partySight = useStore(useScoped(partySightSlot), (s) => s.on);
  const sightShown = useRoomView((s) => {
    const scene = s.sceneId ? s.view?.scenes[s.sceneId] : undefined;
    return scene !== undefined && visionOn(scene);
  });
  const elsewhere = useRoomView((s) => (s.view && s.sceneId && !onPlayersScene(s.view, s.sceneId) ? playersSceneName(s.view) : null));
  return (
    <Fold title="Preview" {...props.fold} keep value={checkSummary(sightShown ? partySight : null)} search="dm.preview">
      <ViewAsAudience elsewhere={elsewhere} />
      <ViewAsPlayer members={members} />
      <PartySightToggle />
    </Fold>
  );
}

/**
 * View as the party and View as the TV (docs/design/design-v1-audience-previews.md
 * 3), before anyone has joined. Both show the players' scene, so while the
 * DM looks at another one (`elsewhere` names the players') they say so. It
 * names no floor, since a TV shows the floor the party stands on.
 */
function ViewAsAudience(props: { elsewhere: string | null }) {
  const viewAs = useScoped(viewAsSlot);
  return (
    <Together>
      {/* A line each, as the side panel never has room for both: a second one in the same line would wrap with its letters past the first one's. */}
      <Line>
        <Go icon="person" search="dm.preview.party" onClick={(e) => viewAs.open({ kind: "party", returnFocus: e.currentTarget })}>
          {CHIP_WORDS.viewAsParty}
        </Go>
      </Line>
      <Line>
        <Go icon="person" search="dm.preview.tv" onClick={(e) => viewAs.open({ kind: "tv", returnFocus: e.currentTarget })}>
          {CHIP_WORDS.viewAsTv}
        </Go>
      </Line>
      <Help>See what every player sees, or what a TV at the table shows, before anyone joins. Nothing you do there is saved.</Help>
      {props.elsewhere ? <Help>{`Players are on ${props.elsewhere}, so a preview shows ${props.elsewhere}.`}</Help> : null}
    </Together>
  );
}

/**
 * View as a player (docs/design/design-v1-per-player-vision.md 7.4): the server's preview of that player, from whichever scene the DM is on, which stays the DM's.
 * The general entry, for a player with no token on the scene. A token's bar and panel open the same one preview (viewAs.tsx).
 */
function ViewAsPlayer(props: { members: Record<string, Member | undefined> | undefined }) {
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

  // With nobody joined the two above work, and this has nobody to offer.
  if (!chosen) return null;
  return (
    <Together>
      <ChooseLong
        label="View as a player"
        search="dm.preview.view-as"
        value={chosen.id}
        onChange={(e) => setPicked(e.target.value)}
        hint="Shows the scene as that player can see it: their sight, fog and own map, and only what they may see. It isn't a mirror of their screen. Nothing you do there is saved."
      >
        {players.map((p) => (
          <option key={p.id} value={p.id}>
            {p.name}
          </option>
        ))}
      </ChooseLong>
      <Line>
        <Go icon="person" onClick={(e) => viewAs.open({ kind: "member", memberId: chosen.id, name: chosen.name, returnFocus: e.currentTarget })}>{`View as ${chosen.name}`}</Go>
      </Line>
    </Together>
  );
}
