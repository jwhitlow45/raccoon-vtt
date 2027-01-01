import { useEffect, useMemo } from "react";
import { uuidv7 } from "#shared/ids.ts";
import type { AdvantageSource } from "#shared/dice/formula.ts";
import type { RoomState } from "#shared/model.ts";
import { closeAlertsOverlay } from "../../../canvas/barDock.ts";
import { useRoomScope, useScoped } from "../../../state/scope.ts";
import { useRoomActions, useRoomStore, useRoomUi, useRoomView } from "../../../state/view.ts";
import { askSwitches } from "../../rolls/logic.ts";
import { newPage, replace, restoredPage, type Fill, type OutcomeForm, type Page, type PageCast, type Source } from "./chain.ts";
import { readSaveDraft } from "./draftStorage.ts";
import { bindSaveLifecycle } from "./lifecycle.ts";
import { sessionOfDraft } from "./reopen.ts";
import { rollModeSources, rollModeTo, type RollModeOverride } from "../rollMode.ts";
import type { Taken } from "../useDicePanel.ts";
import { useReceipts } from "../useReceipt.ts";
import { applySlot } from "../apply.ts";
import { followOutcomes } from "./landings.ts";
import type { GroupTest } from "./rows.ts";
import { useGroupSaveStore } from "./store.ts";
import { areaSlot } from "../../areas/store.ts";
import { pageFloors } from "../../areas/through.ts";
import { claimShown } from "../../modules/gate.ts";
import type { Role } from "../../modules/registry.ts";
import type { FeatureChoices } from "../../modules/store.ts";

/**
 * Reads the tab's draft back once after a reload (5.10). The DM's alerts
 * column does it as the room opens, not only the Dice panel, so the ask a
 * kept page holds shows no card to open a second page from
 * (docs/design/design-v1-player-save-spell.md 3.3), and a start reads it first, so
 * a kept page with rolls or choices on it is never replaced unasked.
 */
function restoreDraft(store: ReturnType<typeof useGroupSaveStore>, roomId: string, memberId: string | undefined): void {
  const now = store.getState();
  if (now.page || now.restored || memberId === undefined) return;
  const draft = readSaveDraft(roomId, memberId);
  const session = draft ? sessionOfDraft(draft) : null;
  store.setState({ restored: true, ...(session ? { ...session, page: restoredPage(session.page) } : {}) });
}

/** A reload brings the tab's group save back from its draft, once, for the DM. */
export function useRestoreGroupSave(): void {
  const store = useGroupSaveStore();
  const roomId = useRoomView((s) => s.roomId);
  const dm = useRoomView((s) => s.you?.role === "dm");
  const memberId = useRoomView((s) => s.you?.memberId);
  const room = useRoomStore();
  const receipts = useReceipts();
  const applies = useScoped(applySlot);
  const ui = useRoomUi();
  useEffect(() => {
    if (!dm || memberId === undefined) return;
    restoreDraft(store, roomId, memberId);
    return bindSaveLifecycle({ store, room, memberId, receipts, notify: (text) => ui.notify(text, "info") });
  }, [dm, roomId, memberId, store, room, receipts, ui]);
  useEffect(() => (dm ? followOutcomes({ applies, room, receipts }) : undefined), [dm, applies, room, receipts]);
}

/**
 * Whether the page sent anything: rolls, requests or its damage line. The
 * caster's roll an ask brought is not the page's own until the DM rolls or
 * the page sends anything, so opening an ask never asks to discard nothing
 * (docs/design/design-v1-player-save-spell.md 3.3).
 */
export function sentAny(page: Pick<Page, "rolls" | "requests" | "damage">): boolean {
  return page.rolls.length > 0 || page.requests.length > 0 || (page.damage !== null && !page.damage.imported);
}

/**
 * The panel a group save shows in: an area's in Areas, which holds the
 * area, and every other in Dice. While Areas hides on this device an area's
 * shows in Dice too, its rows still the area's caught creatures
 * (docs/design/design-v1-features.md 4 and 8, D-261127-305). A start reads
 * this device's choices as it starts, as the room store's setTool and
 * openPanel do.
 */
export function groupSavePanel(source: Source, role: Role | null, choices?: FeatureChoices): "dice" | "areas" {
  if (source.kind !== "area") return "dice";
  return role === null || claimShown("panel", "areas", role, choices) ? "areas" : "dice";
}

/** Whether a page not yet applied holds anything a start would throw away: rolls or requests it sent, or what the DM set on it. */
export function holdsWork(page: Page | null): boolean {
  return page !== null && page.phase !== "applied" && (page.touched === true || sentAny(page));
}

export type StartInput = {
  source: Source;
  test: GroupTest;
  dc: number | null;
  fill?: Fill | null;
  outcome?: Partial<OutcomeForm>;
  spell?: boolean;
  panel: "dice" | "areas";
  /** A quick roll (4.4): roll at once with the choices captured by this gesture. */
  rollNow?: { sources: AdvantageSource[]; secret: boolean };
  /** A player's ask the page answers, and the caster's roll it brought (dice/cast/castStart.ts). */
  cast?: PageCast;
  damage?: Page["damage"];
};

/** Freeze a quick roll before replacement confirmation, using only the existing page shape. */
export function quickRollNow(taken: Pick<Taken, "sources" | "secret">, baseline: boolean, override?: RollModeOverride): NonNullable<StartInput["rollNow"]> {
  return { sources: rollModeSources([], taken.sources, override), secret: rollModeTo(taken.secret ? "dm" : "all", baseline ? "dm" : "all", override) === "dm" };
}

/**
 * The scene a page belongs to: the one its source names, since the DM holds
 * every floor of the scene on screen and a trap card, an area or a player's
 * ask can belong to a floor that is not the one shown. A page stamped with
 * the floor shown would drop every row of a creature on the source's floor
 * (buildPlan) yet still settle a trap. A selection takes its first
 * creature's floor, else the floor shown. The plan reaches creatures on any
 * floor of the page's scene (plan.ts), so a selection across floors loses none.
 * A fall card's page takes its creature's floor now, not the one it landed
 * on, since it may have climbed back up before the DM applies it
 * (docs/design/design-v1-floors.md phase 4, 4.4).
 */
export function sourceScene(input: Pick<StartInput, "source" | "cast">, view: Pick<RoomState, "traps" | "templates" | "tokens"> | null | undefined, shown: string | null): string {
  const source = input.source;
  const named =
    input.cast?.ask.sceneId ??
    (source.kind === "trap" ? view?.traps[source.trapId]?.sceneId : source.kind === "area" ? view?.templates[source.templateId]?.sceneId : source.tokenIds[0] !== undefined ? view?.tokens[source.tokenIds[0]]?.sceneId : undefined);
  return named ?? shown ?? "";
}

/**
 * The source a page holds: an area's with its floors, its own and each
 * floor an opening joins to it by the gate every device reads alike
 * (areas/through.ts), read now, as the page starts
 * (docs/design/design-v1-floors.md phase 4, 9.2, D-261119-110), so its
 * creatures across an opening are on the page's floors (plan.ts). Every
 * other source as it is: a trap's page keeps its one floor, a fall's its
 * creature's, and a selection takes any floor of the scene.
 */
export function pageSource(source: Source, view: RoomState | null | undefined, sceneId: string): Source {
  if (source.kind !== "area" || !view) return source;
  const floors = pageFloors(view, sceneId);
  return floors.length > 1 ? { kind: "area", templateId: source.templateId, floors } : { kind: "area", templateId: source.templateId };
}

/**
 * Starts a group save (5.1): one at a time in a browser tab, so a start
 * while one holds work returns false, and the caller asks "Discard the
 * Dexterity save for 6?" first (ReplaceConfirm), then starts again with
 * `replace`, which closes the old one's requests as its Discard would. A
 * page Applying is never replaced: that start returns false too.
 */
export function useStartGroupSave(): (input: StartInput, opts?: { replace?: boolean }) => boolean {
  const store = useGroupSaveStore();
  const roomId = useRoomView((s) => s.roomId);
  const sceneId = useRoomView((s) => s.sceneId);
  const room = useRoomStore();
  const ui = useRoomUi();
  const actions = useRoomActions();
  const scope = useRoomScope();
  return useMemo(
    () => (asked: StartInput, opts: { replace?: boolean } = {}) => {
      const input: StartInput = asked.panel === "areas" ? { ...asked, panel: groupSavePanel(asked.source, room.getState().you?.role ?? null) } : asked;
      restoreDraft(store, roomId, room.getState().you?.memberId);
      const old = store.getState().page;
      if (!opts.replace && holdsWork(old)) return false;
      const out = replace(old);
      if (!out.ok) return false;
      for (const c of out.send) if (c.kind === "op") actions.dispatch(c.op);
      const view = room.getState().view;
      const pageScene = sourceScene(input, view, sceneId);
      const page = newPage({
        id: uuidv7(),
        sceneId: pageScene,
        source: pageSource(input.source, view, pageScene),
        test: input.test,
        dc: input.dc,
        // The page rolls the monsters, a player's creature being asked, and a DM's roll for a monster starts hidden from players (doc 1 17).
        secret: input.rollNow?.secret ?? true,
        spell: input.spell ?? false,
        switches: askSwitches(roomId),
        fill: input.fill ?? null,
        ...(input.outcome ? { outcome: input.outcome } : {}),
        ...(input.rollNow ? { rollNow: { sources: input.rollNow.sources } } : {}),
        ...(input.cast ? { cast: input.cast } : {}),
        ...(input.damage ? { damage: input.damage } : {}),
      });
      store.setState({ page, reopen: null, shownIn: input.panel, restored: false });
      // An area's start still asking about the old page would stand over this one (AreasPanel.tsx).
      scope.get(areaSlot).store.setState({ damageId: null });
      ui.openPanel(input.panel);
      // Started from a card in the alerts over the screen, the panel would open behind them, out of reach.
      closeAlertsOverlay(scope, input.panel);
      return true;
    },
    [store, room, roomId, sceneId, ui, actions, scope],
  );
}
