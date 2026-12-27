import { useStore } from "zustand";
import type { RoomState, TokenKind } from "#shared/model.ts";
import type { TokenInput } from "#shared/protocol.ts";
import type { ToolContext, ToolDef, ToolPointer } from "../tools.ts";
import { pointerWords } from "../../lib/pointerWords.ts";
import { CANCEL } from "../../pages/optionsLayout.ts";
import { useRoomScope } from "../../state/scope.ts";
import { useRoomUi, useRoomView, type RoomView } from "../../state/view.ts";
import { ChoiceRows, OptionsStrip, PickCloses, ValueChip } from "../measure/controls.tsx";
import { HIDES, OptAct, OptLeave, OptTurnOn } from "../measure/optionKinds.tsx";
import { placeOnGround } from "../movement/ground.ts";
import { placingOpens, placingShows } from "../party/markOpens.ts";
import { placeHere, placeLine, useMarkerShown } from "../placing/PlaceRow.tsx";
import { placedNote, placersSlot, type Placed, type Placer } from "../placing/placers.ts";
import type { Point } from "./factory.ts";
import { pendingTokens } from "./placeInputs.ts";
import { noRoomFor } from "./spots.ts";
import { BLANK_KINDS, PLACE_TOOL_ID, describePending, placementSlot, placesHidden, placesKept, resetPending, setPending, stopPlacing, type Pending } from "./placement.ts";
import { placeCycle } from "../toolChoices.ts";
import { TOOL_ORDER } from "../toolbarOrder.ts";

/** A tap moves less than this on screen. More is a slip of the finger, and places nothing. */
const TAP_SLOP_PX = 10;

/**
 * Creates the tokens the pending choice describes, spread around the tapped
 * point so a batch of goblins never stacks, then selects the last one and
 * goes back to the select tool, so the next tap selects instead of placing
 * more by accident. With nothing placed it changes nothing, so the choice
 * still waits for a tap (D-261222-145). A tap and the placement marker's
 * Enter both end here. `saidHidden` is what the options said as a tap, or
 * the press of the options row's button, started: a finger may rest there
 * while another DM puts the character in the party, and the token goes down
 * hidden all the same.
 */
export function placeAt(world: Point, ctx: ToolContext, saidHidden = false): Placed {
  const view = ctx.getState().view;
  if (!view) return { placed: null, why: null };
  const held = ctx.scope.get(placementSlot).store.getState().pending;
  const pending = saidHidden && held.kind === "character" && held.hidden === undefined ? { ...held, hidden: true } : held;
  const out = pending.kind === "batch" ? pending.place(world, ctx) : placeTokens(pending, view, world, ctx);
  if (out.placed !== null) {
    ctx.ui.select(out.placed, { opens: true });
    ctx.ui.setTool("select");
  }
  return out;
}

type OwnPending = Exclude<Pending, { kind: "batch" }>;

function placeTokens(pending: OwnPending, view: RoomState, world: Point, ctx: ToolContext): Placed {
  if (pending.kind === "character" && !view.characters[pending.characterId]) return { placed: null, why: `${pending.name} was deleted, so nothing was placed.` };
  const tokens = plannedTokens(pending, view, world, ctx, ctx.actions.newId);
  if (tokens.length === 0) return { placed: null, why: noRoomFor(describePending(pending, view)) };
  let last: string | null = null;
  for (const token of tokens) if (ctx.actions.dispatch({ t: "token.create", token }) !== null) last = token.id;
  return last === null ? { placed: null, why: null } : { placed: last };
}

/** The tokens a tap at `world` creates, standing on the ground there. */
function plannedTokens(pending: OwnPending, view: RoomState, world: Point, ctx: ToolContext, newId: () => string): TokenInput[] {
  return pendingTokens(pending, { view, scene: ctx.scene, world, newId }).map((token) => placeOnGround(view.buildChunks, token));
}

/** What the placement marker draws and places for this tool. */
const tokenPlacer: Placer = {
  tool: PLACE_TOOL_ID,
  ghosts(world, ctx) {
    const view = ctx.getState().view;
    if (!view) return [];
    const pending = ctx.scope.get(placementSlot).store.getState().pending;
    let n = 0;
    const tokens = pending.kind === "batch" ? pending.preview(world, ctx) : plannedTokens(pending, view, world, ctx, () => `ghost${n++}`);
    return tokens.map((token) => ({ kind: "token", token }));
  },
  commit: placeAt,
  what: (ctx) => describePending(ctx.scope.get(placementSlot).store.getState().pending, ctx.getState().view),
  warns: (ctx) => warnsNow(ctx.getState(), ctx.scope.get(placementSlot).store.getState().pending),
};

/** What the next tap would show players, in words, or null: a floor it opens to them, or the name and picture of a character the DM keeps (features/party/markOpens.ts). */
function warnsNow(s: Pick<RoomView, "view" | "sceneId">, pending: Pending): string | null {
  if (!s.view) return null;
  // One the DM keeps opens a floor only through an owner who has left the room, and then both are said.
  const told = [placingOpens(s.view, pending, s.sceneId), placingShows(s.view, pending)].filter((words) => words !== null);
  return told.length > 0 ? told.join(" ") : null;
}

export const placeTool: ToolDef = {
  id: PLACE_TOOL_ID,
  label: "Add token",
  shortLabel: "Add",
  icon: { path: "M11 4h2v7h7v2h-7v7h-2v-7H4v-2h7z" },
  roles: ["dm"],
  order: TOOL_ORDER[PLACE_TOOL_ID],
  cursor: "copy",
  pointer: {
    down(p: ToolPointer, ctx: ToolContext) {
      const slot = ctx.scope.get(placementSlot);
      slot.downAt = p.screen;
      slot.downHidden = placesHidden(slot.store.getState().pending, ctx.getState().view);
    },
    up(p: ToolPointer, ctx: ToolContext) {
      const tool = ctx.scope.get(placementSlot);
      const start = tool.downAt;
      tool.downAt = null;
      if (!start || Math.hypot(p.screen.x - start.x, p.screen.y - start.y) > TAP_SLOP_PX) return;
      const note = placedNote(placeAt(p.world, ctx, tool.downHidden));
      if (note !== null) ctx.ui.notify(note);
    },
    cancel(ctx) {
      ctx.scope.get(placementSlot).downAt = null;
    },
  },
  activate(ctx) {
    ctx.scope.get(placersSlot).set(PLACE_TOOL_ID, tokenPlacer);
  },
  deactivate(ctx) {
    ctx.scope.get(placementSlot).downAt = null;
    resetPending(ctx.scope);
  },
  Options: PlaceOptions,
  cycle: placeCycle,
};

/**
 * What the next tap will place, and the ways to pick something else
 * (docs/design/design-v1-tool-options.md 9.7): the blank kind as a chip, then
 * Monster… and Character…, or Cancel once something is chosen. Before a
 * tap that would open a floor to players, or show them a character the DM
 * keeps, a second line says so (docs/design/design-v1-prepared-party.md 3).
 * Such a character is placed hidden unless the DM turns that off.
 */
function PlaceOptions() {
  const scope = useRoomScope();
  const pending = useStore(scope.get(placementSlot).store, (s) => s.pending);
  const ui = useRoomUi();
  const marked = useMarkerShown();
  const what = useRoomView((s) => describePending(pending, s.view));
  const warns = useRoomView((s) => warnsNow(s, pending));
  const kept = useRoomView((s) => s.view !== null && placesKept(s.view, pending) !== null);
  const hidden = useRoomView((s) => placesHidden(pending, s.view));
  if (pending.kind !== "blank") {
    return (
      <OptionsStrip
        tool="Add token"
        task
        line={placeLine(marked, what, { tone: "hint", content: pointerWords("Tap the map to place {what}.", { what }), worded: true, ...(warns === null ? {} : { under: warns }) })}
        slots={[
          // It stays while the DM's own choice is on, so a character another DM puts in the party meanwhile is never placed hidden unsaid.
          pending.kind === "character" && (kept || hidden) && {
            id: "hidden",
            // Above Place, so a phone's row keeps it in its short form beside the warning it answers, and Place gives way.
            priority: 1,
            compact: true,
            control: (
              <OptTurnOn icons={HIDES} on={hidden} short="Hidden" onChange={(on) => setPending(scope, { ...pending, hidden: on })}>
                Hidden from players
              </OptTurnOn>
            ),
          },
          {
            id: "cancel",
            priority: CANCEL,
            compact: true,
            control: (
              <OptLeave ends onClick={() => stopPlacing(scope, ui, { restore: true })}>
                Cancel
              </OptLeave>
            ),
          },
          placeHere(2, warns, hidden),
        ]}
      />
    );
  }
  const kind = BLANK_KINDS.find((o) => o.value === pending.tokenKind)?.label ?? "";
  return (
    <OptionsStrip
      tool="Add token"
      line={placeLine(marked, what, { tone: "hint", content: "Pick a blank token, a monster or a character, then tap the map." })}
      slots={[
        {
          id: "kind",
          priority: 1,
          control: (
            // No compact form: short words would read "Monster" beside "Monster…".
            <ValueChip label="Blank token kind" kind="choice" value={pending.tokenKind} valueName={kind} options={BLANK_KINDS.map((o) => ({ key: o.value, words: o.label }))}>
              <PickCloses>
                <ChoiceRows<TokenKind> label="Blank token kind" value={pending.tokenKind} options={BLANK_KINDS} onChange={(tokenKind) => setPending(scope, { kind: "blank", tokenKind } satisfies Pending)} />
              </PickCloses>
            </ValueChip>
          ),
        },
        { id: "monster", priority: 2, control: <OptAct lineIcon="monsters" onClick={() => ui.openPanel("monsters")}>Monster…</OptAct> },
        { id: "character", priority: 3, control: <OptAct lineIcon="characters" onClick={() => ui.openPanel("characters")}>Character…</OptAct> },
        // Last to stay in the row, so on a phone it waits in ⋯ and the row looks as it did.
        placeHere(4),
      ]}
    />
  );
}
