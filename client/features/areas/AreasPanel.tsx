import { pointerWords } from "../../lib/pointerWords.ts";
import { useMemo } from "react";
import type { AreaTemplate, RoomState } from "#shared/model.ts";
import { Act, ActionRow, Remove } from "../../components/kinds/index.ts";
import { Empty } from "../../components/Empty.tsx";
import { useGoneFocus } from "../../components/movedFocus.ts";
import { usePressGuard } from "../../components/rowsInPlace.ts";
import { displayName } from "../../lib/scene.ts";
import { theme } from "../../lib/theme.ts";
import { useRoomScope } from "../../state/scope.ts";
import { useRoomActions, useRoomUi, useRoomView } from "../../state/view.ts";
import { usePanelHere, type PanelProps } from "../panels.ts";
import { AreaSaveStart } from "./AreaSaveStart.tsx";
import { GroupSave } from "../dice/groupSave/GroupSave.tsx";
import { useGroupSave, useGroupSaveStore } from "../dice/groupSave/store.ts";
import { pickTemplate } from "./AreaTool.tsx";
import { useAreaCatch } from "./caught.ts";
import { caughtTokens, inAreaEntries, inAreaText } from "./coverage.ts";
import { namesAcross } from "./through.ts";
import { areaTitle } from "./labels.ts";
import { triggerSummary } from "./placement.ts";
import { canEdit, deleteAsks, deleteTemplate, openDamage, useAreaScope } from "./store.ts";
import { useAreaAsk } from "../dice/cast/AreaAsk.tsx";
import { useLabels } from "../../state/labels.ts";

/**
 * Every area on the scene and who is in it, kept live as tokens move. This
 * is where an aura such as Spirit Guardians or Conjure Minor Elementals is
 * watched while the party walks with the select tool, which is when the
 * area tool's own bar is closed. The DM also rolls an area's save and
 * applies its damage here, through the group save that takes the panel's
 * place (docs/design/design-v1-roll-options.md 5.6). An area over an
 * opening lists, and its save takes, the creatures it reaches on the floor
 * across (docs/design/design-v1-floors.md phase 4, 9.2).
 */

const EMPTY: RoomState["templates"] = {};

export default function AreasPanel(props: PanelProps) {
  const labels = useLabels();
  const view = useRoomView((s) => s.floorView);
  const sceneId = useRoomView((s) => s.sceneId);
  const you = useRoomView((s) => s.you);
  const templates = useRoomView((s) => s.floorView?.templates ?? EMPTY);
  const actions = useRoomActions();
  const ui = useRoomUi();
  const scope = useRoomScope();
  const area = useAreaScope();
  const here = usePanelHere();
  // Kept live while tokens are dragged, here or on another device, as this viewer reads the area (caught.ts).
  const caught = useAreaCatch();
  const list = useMemo(() => Object.values(templates).filter((t): t is AreaTemplate => !!t && t.sceneId === sceneId), [templates, sceneId]);
  // Delete brings the next area's Delete up under the finger.
  const ids = list.map((t) => t.id);
  const guard = usePressGuard(ids);
  const mine = you ? list.filter((t) => canEdit({ role: you.role, youId: you.memberId, view: view ?? undefined }, t)) : [];
  // A player has no Delete on another's area, so once their own last one goes the focus is for the first button of the area that took its place.
  const { list: rows, going } = useGoneFocus<HTMLUListElement>(ids, mine.length > 0 ? '[data-kind="removeIcon"]' : "[data-area-first]", "[data-no-areas]");
  const groupStore = useGroupSaveStore();
  const group = useGroupSave((s) => (s.shownIn === "areas" ? s.page : null));
  const asking = useGroupSave((s) => s.asking);
  if (!view || !caught || !you) return null;
  const { scene, ctx } = caught;
  const across = caught.through(scene.id);
  // The rows name creatures across an opening too, which the floor's own tokens lack.
  const named = namesAcross(caught.tokens, across);

  // Before the open save: the area's options on the map can start another one over it, whose question would wait unseen behind it (LP119-1).
  const asked = asking ? templates[asking] : undefined;
  if (you.role === "dm" && asked && asked.sceneId === scene.id) return <AreaSaveStart key={asked.id} template={asked} />;
  // The rows of an area's group save follow its caught creatures as they move, until the roll.
  if (you.role === "dm" && group) return <GroupSave parent="Areas" onBack={() => groupStore.setState({ shownIn: null })} areaIds={caught.caught} />;
  const env = { actions, view, labels, scene, role: you.role, youId: you.memberId, area };

  if (list.length === 0) {
    return (
      // Focusable from script alone: where focus goes when the last area is deleted.
      <div data-no-areas="" tabIndex={-1} style={{ outline: "none" }}>
        <Empty>{pointerWords("No areas on this map. Pick the Area tool, then tap a token to cast from it or search a spell.")}</Empty>
      </div>
    );
  }

  return (
    <ul ref={rows} {...guard} style={{ listStyle: "none", margin: 0, padding: 0, display: "grid", gap: theme.space(2) }}>
      {list.map((t) => {
        const entries = inAreaEntries(caughtTokens(t, ctx, scene.id, across), named, view.characters, labels);
        const caster = t.casterId ? view.tokens[t.casterId] : undefined;
        const attached = t.attachedTo ? view.tokens[t.attachedTo] : undefined;
        const editable = canEdit(env, t);
        return (
          <li
            key={t.id}
            style={{
              display: "grid",
              gap: theme.space(1),
              padding: theme.space(3),
              borderRadius: theme.radius.md,
              background: theme.color.surfaceRaised,
              // Longhands, so the stripe in the area's own color takes the left edge of the outline.
              borderTop: `${theme.line.border}px solid ${theme.color.border}`,
              borderRight: `${theme.line.border}px solid ${theme.color.border}`,
              borderBottom: `${theme.line.border}px solid ${theme.color.border}`,
              borderLeft: `${theme.line.stripe}px solid ${t.color}`,
            }}
          >
            <div style={{ display: "flex", alignItems: "baseline", gap: theme.space(2), flexWrap: "wrap" }}>
              <span style={{ fontSize: theme.font.input, fontWeight: theme.weight.strong, overflowWrap: "anywhere" }}>{areaTitle(t)}</span>
              <span style={{ color: theme.color.textMuted, fontSize: theme.font.small }}>
                {attached ? `on ${displayName(attached, labels)}` : caster ? `cast by ${displayName(caster, labels)}` : ""}
                {t.visibility === "dm" ? " · hidden from players" : ""}
              </span>
            </div>
            <div style={{ fontSize: theme.font.body14, lineHeight: theme.leading.body }}>
              <span style={{ color: theme.color.textMuted }}>In area{entries.length ? ` (${entries.length})` : ""}: </span>
              {inAreaText(entries)}
            </div>
            {triggerSummary(t.triggers) ? <div style={{ fontSize: theme.font.small, color: theme.color.textMuted }}>{triggerSummary(t.triggers)}</div> : null}
            <ActionRow
              act={
                <>
                  <Act
                    data-area-first=""
                    icon={editable ? "edit" : "focus"}
                    onClick={() => {
                      pickTemplate(scope, t.id, actions);
                      ui.setTool("area");
                      // The tool's bar shows only with no sheet open on a phone.
                      props.close({ placing: true });
                    }}
                  >
                    {editable ? "Edit" : "Show"}
                  </Act>
                  {/* Every area's button is named alike, so Back from its group save finds this one by its area's id (features/panels.ts useSubpageFocus). */}
                  {you.role === "dm" ? (
                    <Act onClick={() => openDamage(groupStore, ui, t.id, here)} data-opener={`area-${t.id}`}>
                      Save and damage
                    </Act>
                  ) : t.ownerId === you.memberId ? (
                    <AreaAskButton template={t} />
                  ) : null}
                </>
              }
              away={
                editable ? (
                  <Remove
                    alone
                    {...deleteAsks(you.role, t.id)}
                    onRemove={() => {
                      going((mine.length > 1 ? mine : list).indexOf(t));
                      deleteTemplate(env, t.id);
                    }}
                  >
                    {`Delete ${areaTitle(t)}`}
                  </Remove>
                ) : undefined
              }
            />
          </li>
        );
      })}
    </ul>
  );
}

/** A player's Ask for saves on their own area (docs/design/design-v1-player-save-spell.md 3.1). */
function AreaAskButton(props: { template: AreaTemplate }) {
  const ask = useAreaAsk(props.template);
  return (
    <Act aria-label={ask.name} title={ask.disabled ?? undefined} disabled={ask.disabled !== null} onClick={ask.open}>
      {ask.words}
    </Act>
  );
}
