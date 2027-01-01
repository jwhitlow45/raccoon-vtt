import type { StoreApi } from "zustand/vanilla";
import { ALREADY_APPLIED, ROLL_TOO_OLD } from "#shared/landings.ts";
import type { RoomState } from "#shared/model.ts";
import { ASK_CLOSED } from "#shared/permissions.ts";
import type { SaveOutcomeLedger } from "#shared/saveOutcomeContract.ts";
import type { HistoryMessage } from "#shared/undoContract.ts";
import type { RoomView } from "../../../state/types.ts";
import { realClock, type Clock } from "../../../state/timing.ts";
import type { RoomViewStore } from "../../../state/view.ts";
import type { ReceiptTracker } from "../useReceipt.ts";
import { creatureKey } from "../options.ts";
import { askAnswered, closedMeanwhile, holdsPageScene, markGone, rowPresent, syncRequests, type Page } from "./chain.ts";
import { writeSaveDraft } from "./draftStorage.ts";
import { refusedOutcome, withTook } from "./landings.ts";
import { SAVE_ANNOUNCED, type SaveDraft } from "./reopenContract.ts";
import { draftOf, reconcileSave, SAVE_MEMORY_ONLY, type SaveAuthority, type SaveHistory, type SaveReceipt, type SaveReopen, type SaveSession } from "./reopen.ts";
import { askOf, type GroupSaveState } from "./store.ts";

export type SaveLifecycleOptions = {
  store: StoreApi<GroupSaveState>;
  room: RoomViewStore;
  /** Whose draft it is, as the page is bound. */
  memberId: string;
  receipts: ReceiptTracker;
  notify?(text: string): void;
  /** Takes down what `notify` said, where it still shows. */
  withdraw?(text: string): void;
  persist?(roomId: string, memberId: string, draft: SaveDraft | null): boolean;
};

/**
 * The server's time as this device reckons it: the page's monotonic clock
 * moved by the offset it learned, which no correction of the device's own
 * clock moves, or the device's own clock until it has one.
 */
export function serverTime(room: Pick<RoomView, "serverOffset">, clock: Pick<Clock, "now" | "elapsed"> = realClock): number {
  return room.serverOffset === undefined ? clock.now() : clock.elapsed() + room.serverOffset;
}

/** The DM's Play history from the server's summary, undefined until one for the current state has come. */
export function saveHistoryOf(summary: HistoryMessage | null | undefined): SaveHistory | undefined {
  return summary ? { epoch: summary.epoch, undoSteps: summary.play.undo.depth } : undefined;
}

/**
 * The Play history to word the page's notice by. The controller drops its summary
 * after every room op until that op's own history message comes, so between the
 * two the last one known stands, and the notice never flips back for the gap.
 */
export function knownSaveHistory(last: SaveHistory | undefined, summary: HistoryMessage | null | undefined): SaveHistory | undefined {
  return saveHistoryOf(summary) ?? last;
}

export function authorityOf(room: RoomView, page: Page): SaveAuthority {
  const history = saveHistoryOf(room.history?.summary);
  const confirmed = room.confirmed as (NonNullable<RoomView["confirmed"]> & { saveOutcomes?: SaveOutcomeLedger }) | null | undefined;
  const seq = room.seq;
  return {
    ready: room.confirmedReady === true && confirmed !== null && confirmed !== undefined && room.connection === "open" && !room.ended && room.you?.role === "dm" && typeof seq === "number" && Number.isSafeInteger(seq) && seq >= 0,
    seq: seq ?? 0,
    memberId: room.you?.memberId ?? "",
    ledger: confirmed?.saveOutcomes ?? {},
    rolls: confirmed?.rolls ?? {},
    sceneAvailable: !!confirmed && holdsPageScene(confirmed, room.sceneId ?? null, page) && !!confirmed.scenes[page.sceneId] && !room.sceneLoad?.requested,
    now: serverTime(room),
    pendingPlans: new Set(room.pending?.flatMap(pending => pending.op.t === "actor.outcome" ? [pending.op.plan] : []) ?? []),
    ...(history ? { history } : {}),
  };
}

type Binding = { count: number; stop(): void };
const bindings = new WeakMap<StoreApi<GroupSaveState>, Binding>();
// Keep announcement identities through React's effect remounts for this room.
const announcements = new WeakMap<StoreApi<GroupSaveState>, Set<string>>();

function sameReceipt(a: SaveReceipt | undefined, b: SaveReceipt): boolean {
  return a?.plan === b.plan && a.state === b.state && a.seq === b.seq && a.says === b.says;
}

/** What a taken Apply did. A trap's or a fall's settles its card even where it names no creature (plan.ts SETTLE_WORDS). A draft from before the page kept the words has none. */
function appliedWords(page: Page): string {
  const did = page.did === undefined ? "applied" : [page.hurt ? `${page.hurt} took damage` : "", page.did].filter(Boolean).join(", ") || "it changed no one";
  return `${did}. ${page.plan?.targets.length === 0 ? "Undo brings its card back." : "Undo takes it all back."}`;
}

/** A retained draft follows confirmed state even while its panel is closed. */
export function bindSaveLifecycle(options: SaveLifecycleOptions): () => void {
  const { store, room, memberId, receipts } = options;
  let binding = bindings.get(store);
  if (!binding) {
    const notices = announcements.get(store) ?? new Set<string>();
    announcements.set(store, notices);
    const persist = options.persist ?? writeSaveDraft;
    let savedPage: Page | null | undefined;
    let savedReopen: SaveReopen | null | undefined;
    let running = false;
    let again = false;
    let stopped = false;
    const lookedUp = new Set<string>();
    const outcomePlans = new Set<string>();
    const initial = store.getState();
    for (const key of initial.reopen?.announced ?? []) notices.add(key);
    const restoredRequests = new Set(initial.restored ? initial.page?.requests.filter(request => request.state === "sending").map(request => request.rollId) : []);
    const queuedRequests = new Map<string, number>();
    /** The question of a refused Apply, as the notice says it. It tells of a next Apply, so it goes as the foot's goes (store.ts askOf): with that press, or with any change of the page. */
    let question: string | null = null;

    const announce = (key: string, text: string) => {
      if (notices.has(key)) return;
      notices.add(key);
      options.notify?.(text);
    };

    const update = () => {
      if (stopped) return;
      if (running) { again = true; return; }
      running = true;
      try {
        do {
          again = false;
          const held = store.getState();
          const view = room.getState();
          if (question !== null && askOf(held)?.words !== question) {
            options.withdraw?.(question);
            question = null;
          }
          const pendingAsks = new Set(view.pending?.flatMap(pending => pending.op.t === "roll.ask" ? [pending.op.request.id] : []) ?? []);
          for (const id of pendingAsks) queuedRequests.set(id, view.snapshots ?? 0);
          if (!held.page) {
            if (held.reopen) store.setState({ reopen: null });
            if ((held.restored || savedPage !== undefined) && (savedPage !== null || savedReopen !== null)) {
              persist(view.roomId, memberId, null);
              savedPage = null;
              savedReopen = null;
            }
            continue;
          }

          let current: SaveSession = { page: held.page, reopen: held.reopen };
          const plan = current.page.phase === "applying" ? current.page.plan?.plan : undefined;
          if (plan) outcomePlans.add(plan);
          if (current.reopen?.tracking) outcomePlans.add(current.reopen.tracking.plan);
          for (const ownedPlan of outcomePlans) receipts.announced(ownedPlan);
          if (plan) {
            let receipt = receipts.state(plan);
            // A restored in-flight Apply has no mounted watcher to look it up.
            // Fresh preparation keeps its sending marker until dispatch starts.
            if (!receipt && !lookedUp.has(plan) && current.reopen?.receipt?.state !== "sending") {
              lookedUp.add(plan);
              void receipts.lookup(plan);
              receipt = receipts.state(plan);
            }
            if (receipt) {
              const next: SaveReceipt = {
                plan,
                state: receipt.state,
                ...((receipt.state === "committed" || receipt.state === "refused") && receipt.seq !== undefined ? { seq: receipt.seq } : {}),
                ...(receipt.state === "refused" ? { says: receipt.message === ASK_CLOSED && current.page.cast ? closedMeanwhile(current.page.cast) : receipt.text, ...(receipt.ids ? { ids: receipt.ids } : {}) } : {}),
              };
              if (!sameReceipt(current.reopen?.receipt, next)) current = { ...current, reopen: { ...current.reopen, check: current.reopen?.check ?? "checking", receipt: next } };
            }
          }

          const authority = authorityOf(view, current.page);
          const receipt = current.reopen?.receipt;
          current = reconcileSave(current, authority);
          if (authority.ready) current = withTook(current, view.confirmed as RoomState);
          if (authority.ready && authority.sceneAvailable && (current.page.phase === "setup" || current.page.phase === "rolled") && (!current.reopen?.tracking || current.reopen.check === "undone")) {
            const confirmed = view.confirmed as RoomState;
            let page = syncRequests(current.page, confirmed.rolls, (target) => creatureKey(confirmed, target));
            for (const request of page.requests) {
              const queuedAt = queuedRequests.get(request.rollId);
              // A fresh preparation precedes dispatch. Only a reloaded request
              // or a covering snapshot can settle an ask whose answer was lost.
              const settledQueue = restoredRequests.has(request.rollId) || queuedAt !== undefined && (view.snapshots ?? 0) > queuedAt;
              if (request.state === "sending" && settledQueue && view.pending && !pendingAsks.has(request.rollId) && !confirmed.rolls[request.rollId]) {
                page = askAnswered(page, request.rollId, { ok: false, message: "The ask could not be confirmed. Ask again to continue." });
              }
              if (page.requests.find(held => held.rollId === request.rollId)?.state !== "sending") {
                restoredRequests.delete(request.rollId);
                queuedRequests.delete(request.rollId);
              }
            }
            page = markGone(page, holdsPageScene(confirmed, view.sceneId, page), (row) => rowPresent(page, confirmed, row));
            current = { ...current, page };
          }

          // A refusal over what the roll has hit brings the page back with a question in its foot. That holds to the page as it stands now.
          const answered = held.page.phase === "applying" && current.page.apply === "refused" && view.confirmed;
          const old = receipt?.says === ROLL_TOO_OLD;
          const asked = answered && (old || receipt?.says === ALREADY_APPLIED) ? refusedOutcome(view.confirmed as RoomState, memberId, held.page, old, receipt!.ids) : null;
          if (asked) {
            const { applySays: _raw, ...page } = current.page;
            current = { ...current, page: { ...page, apply: "idle" } };
          }

          // The page's own announcements, chosen before the draft is written, so a reload that restores the draft never makes them again.
          const said: { key: string; text: string }[] = [];
          // The receipt as it stood before reconciliation, which drops it once a refusal has restored the choices.
          if (receipt?.state === "refused" && receipt.says && authority.ready && (receipt.seq === undefined || authority.seq >= receipt.seq)) said.push({ key: JSON.stringify([current.page.id, receipt.plan, "refused"]), text: asked?.words ?? receipt.says });
          const tracked = current.reopen?.tracking;
          if (current.reopen?.notice) said.push({ key: JSON.stringify([current.page.id, tracked?.id, tracked?.plan, tracked?.revision, current.reopen.notice]), text: current.reopen.notice });
          else if (tracked && current.reopen?.check === "applied") said.push({ key: JSON.stringify([current.page.id, tracked.id, tracked.plan, tracked.revision, "applied"]), text: `${current.page.fill?.name ?? "Group save"}: ${appliedWords(current.page)}` });
          const fresh = said.filter(item => !notices.has(item.key));
          if (fresh.length > 0 && current.reopen) current = { ...current, reopen: { ...current.reopen, announced: [...(current.reopen.announced ?? []), ...fresh.map(item => item.key)].slice(-SAVE_ANNOUNCED) } };

          if (current.page !== savedPage || current.reopen !== savedReopen) {
            const saved = persist(view.roomId, memberId, draftOf(current));
            if (!saved && !current.reopen?.memoryOnly) current = { ...current, reopen: { ...current.reopen, check: current.reopen?.check ?? null, memoryOnly: true } };
            else if (saved && current.reopen?.memoryOnly) current = { ...current, reopen: { ...current.reopen, memoryOnly: false } };
            savedPage = current.page;
            savedReopen = current.reopen;
          }
          // Nothing may stand over a page that a refusal brought back (store.ts asking).
          const shown = answered ? { asking: null, ...(asked ? { ask: { ...asked, page: current.page, at: performance.now() } } : {}) } : {};
          if (current.page !== held.page || current.reopen !== held.reopen) store.setState({ ...current, ...shown });
          for (const item of fresh) announce(item.key, item.text);
          if (asked) question = asked.words;
          if (current.reopen?.memoryOnly) announce(`${current.page.id}:memory`, SAVE_MEMORY_ONLY);
        } while (again);
      } finally {
        running = false;
      }
    };

    const subscriptions = [store.subscribe(update), room.subscribe(update), receipts.subscribe(update)];
    binding = { count: 0, stop: () => { stopped = true; for (const stop of subscriptions) stop(); } };
    bindings.set(store, binding);
    update();
  }
  binding.count++;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    if (--binding.count === 0) {
      binding.stop();
      bindings.delete(store);
    }
  };
}
