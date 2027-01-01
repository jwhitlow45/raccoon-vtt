import { SAVE_OUTCOME_RETENTION_MS, saveOutcomeRecordSchema, type SaveOutcomeFields, type SaveOutcomeLedger } from "#shared/saveOutcomeContract.ts";
import type { OpOf } from "#shared/protocol.ts";
import { stableStringify } from "#shared/project.ts";
import { apply, newPage, pressed, type OpenRolls, type OutcomeCommand, type Page, type Source, type Step } from "./chain.ts";
import { saveChoicesSchema, saveCheckpointSchema, type SaveChoices, type SaveDraft, type SaveOutcomeCheck } from "./reopenContract.ts";

export const OUTCOME_UNDONE = "Outcome undone. Change the DC, roll again, or apply again.";
export const OUTCOME_RESTORED = "Outcome restored. Undo it before changing this save.";
/** What OUTCOME_RESTORED says once no Play step for the outcome remains, so no Undo can reach it (D-261101-051). */
export const OUTCOME_APPLIED = "Applied. Start a new group save to change it.";
export const OUTCOME_UNAVAILABLE = "This save's outcome cannot be checked. Start a new group save to continue.";
export const SAVE_MEMORY_ONLY = "This save can reopen here until this tab closes.";

export type SaveReceipt = { plan: string; state: "sending" | "checking" | "unknown" | "committed" | "refused"; seq?: number; says?: string; /** What the room refused it for, such as the hits its roll had made already, where the refusal named any. */ ids?: readonly string[] };
export type SaveReopen = Omit<SaveDraft, "version" | "page"> & {
  check: SaveOutcomeCheck | null;
  receipt?: SaveReceipt;
  notice?: string;
  memoryOnly?: boolean;
};
export type SaveSession = { page: Page; reopen: SaveReopen | null };
/** This DM's Play history as the server last summed it up: its epoch, which a restart renews, and how many steps Undo holds. */
export type SaveHistory = { epoch: string; undoSteps: number };
export type SaveAuthority = {
  ready: boolean;
  seq: number;
  memberId: string;
  ledger: SaveOutcomeLedger;
  sceneAvailable: boolean;
  /** The room's open requests, which an Apply closes (chain.ts openRequests). */
  rolls: OpenRolls;
  /** The server's time as this device reckons it (lifecycle.ts serverTime), against which a record's retention ends. */
  now?: number;
  /** Plans of outcomes still in this device's queue, which may yet be answered. */
  pendingPlans?: ReadonlySet<string>;
  /** Undefined until the server's summary for the current state has come. */
  history?: SaveHistory;
};

/**
 * A page's source once its rows are frozen: the creatures of its rows. An
 * area stays the area, with what it caught then, so its page still reaches
 * its floors alone (chain.ts onPageScene). A trap's and a fall's keep their
 * own, so applying again settles the springing or the card an undo brought
 * back.
 */
function frozenSource(page: Page): Source {
  const { source } = page;
  if (source.kind === "trap" || source.kind === "fall") return source;
  const tokenIds = page.rows.map(r => r.tokenId);
  if (source.kind === "area") return { ...source, tokenIds };
  return { kind: "selection", tokenIds, ...(source.except !== undefined ? { except: source.except } : {}) };
}

/** The creatures the page's rows name, by holder. */
const namedBy = (page: Page): string[] => page.rows.map(r => r.holder);

/**
 * Start over: the same save as a page of its own, with nothing rolled. It
 * is the way to other creatures, so a save of the DM's own picks follows
 * the map's selection again, less the creature acting. Every other source
 * keeps the creatures its Apply named, since the DM never picked them and a
 * token selected meanwhile would take their place.
 */
export function startedOver(page: Page, id: string): Page {
  const { sceneId, test, dc, secret, spell, switches, fill, outcome, monstersRoll, cast } = page;
  const picked = page.source.kind === "trap" ? page.source.live === true : page.source.kind === "selection" && !page.named && !cast && page.castNote === undefined;
  const source = frozenSource(page);
  const fresh = newPage({
    id, sceneId, test, dc, secret, spell, switches, fill, outcome,
    source: picked && source.kind === "selection" ? { ...source, live: true } : source,
    ...(picked ? {} : { named: namedBy(page) }),
    ...(monstersRoll ? { monstersRoll } : {}),
    ...(cast && !cast.blocked ? { cast } : {}),
  });
  return page.touched ? { ...fresh, touched: true } : fresh;
}

function copiedChoices(page: Page): SaveChoices {
  const { id: _id, plan: _plan, apply: _apply, applySays: _says, hurt: _hurt, did: _did, touched: _touched, rollNow: _now, ...fields } = page;
  const source = frozenSource(page);
  const cast = page.cast ? (({ closing: _closing, ...kept }) => kept)(page.cast) : undefined;
  return structuredClone({
    ...fields, source, ...(page.source.kind === "area" ? { named: namedBy(page) } : {}), phase: page.test.kind === "none" && page.phase === "setup" ? "setup" : "rolled",
    states: Object.fromEntries(Object.entries(page.states).map(([key, { batch: _batch, status: _status, says: _why, ...state }]) => [key, state])),
    rolls: page.rolls.filter(r => r.state === "committed").map(({ tag, holders }) => ({ tag, holders })),
    requests: page.requests.filter(r => r.state === "open").map(({ rollId, holders }) => ({ rollId, holders })),
    dmRolls: page.dmRolls.filter(r => r.state === "committed").map(({ tag, holder }) => ({ tag, holder })),
    damage: page.damage?.state === "committed" ? { tag: page.damage.tag, amounts: page.damage.amounts?.map(n => n ?? null) ?? [], ...(page.damage.imported ? { imported: true as const } : {}), ...(page.damage.by !== undefined ? { by: page.damage.by } : {}) } : null,
    ...(cast ? { cast } : {}),
  });
}

/** An Apply checkpoint must fit the persisted contract before the outcome goes out. */
export function captureChoices(page: Page): SaveChoices {
  return saveChoicesSchema.parse(copiedChoices(page));
}

function restoredChoices(pageId: string, copied: SaveChoices): Page {
  return {
    ...copied, id: pageId, plan: null, apply: "idle", touched: true,
    rolls: copied.rolls.map(r => ({ ...r, state: "committed" })),
    requests: copied.requests.map(r => ({ ...r, state: "open" })),
    dmRolls: copied.dmRolls.map(r => ({ ...r, state: "committed" })),
    damage: copied.damage ? { ...copied.damage, state: "committed", amounts: copied.damage.amounts.map(n => n ?? undefined) } : null,
  };
}

export function restoreChoices(pageId: string, choices: SaveChoices): Page {
  return restoredChoices(pageId, saveChoicesSchema.parse(choices));
}

export function draftOf({ page, reopen }: SaveSession): SaveDraft {
  return {
    version: 3, page,
    ...(reopen?.tracking ? { tracking: reopen.tracking } : {}),
    ...(reopen?.beforeApply ? { beforeApply: reopen.beforeApply } : {}),
    ...(reopen?.redoHeld ? { redoHeld: reopen.redoHeld } : {}),
    ...(reopen?.observed ? { observed: reopen.observed } : {}),
    ...(reopen?.announced?.length ? { announced: reopen.announced } : {}),
  };
}

export function sessionOfDraft(draft: SaveDraft): SaveSession {
  const { version: _version, page, ...metadata } = draft;
  return { page, reopen: { ...metadata, check: metadata.tracking || page.apply === "taken" || page.phase === "applying" ? "checking" : null } };
}

/** The page's bounded announcement history, which every metadata it rebuilds carries on, so a reload never repeats one. */
function said(reopen: SaveReopen | null): Pick<SaveReopen, "announced"> {
  return reopen?.announced?.length ? { announced: reopen.announced } : {};
}

function locked(input: SaveSession, check: "checking" | "unavailable"): SaveSession {
  const reopen = input.reopen;
  const notice = check === "unavailable" ? OUTCOME_UNAVAILABLE : undefined;
  if (reopen?.check === check && reopen.notice === notice) return { page: input.page, reopen };
  return { page: input.page, reopen: { ...reopen, check, notice } };
}

/** Only confirmed lifecycle metadata can authorize edits. Reconciliation emits no commands. */
export function reconcileSave(input: SaveSession, authority: SaveAuthority): SaveSession {
  const { page, reopen } = input;
  const tracking = reopen?.tracking;
  // Close the ask is final and has no outcome to reopen. On a reopened page it
  // is its own step, apart from the outcome the page reopened from, which it
  // keeps only to go back to should the close be refused.
  if (page.cast?.closing) return { page, reopen: reopen?.check ? { ...reopen, check: null, notice: undefined } : reopen };
  if (!tracking) {
    if (pressed(page) || page.apply === "taken") return locked(input, authority.ready ? "unavailable" : "checking");
    return { page, reopen };
  }
  if (!authority.ready) return locked(input, "checking");
  const attempt = page.phase === "applying" ? page.plan?.plan : undefined;
  const receipt = reopen.receipt?.plan === (attempt ?? tracking.plan) ? reopen.receipt : undefined;
  if (receipt?.seq !== undefined && authority.seq < receipt.seq) return locked(input, "checking");
  const raw = authority.ledger[tracking.id];
  const parsed = saveOutcomeRecordSchema.safeParse(raw);
  const current = parsed.success ? parsed.data : undefined;
  if (raw !== undefined && !current) return locked(input, "unavailable");
  if (current && (current.seq > authority.seq || current.revision < tracking.revision)) return locked(input, "checking");
  if (current && current.memberId !== authority.memberId) return locked(input, "unavailable");
  // The server forgets a record a day after its first Apply, and refuses it from then, even before a later write prunes it.
  if (current && authority.now !== undefined && Date.parse(current.firstAppliedAt) + SAVE_OUTCOME_RETENTION_MS <= authority.now) return locked(input, "unavailable");

  // A refused replacement leaves the older undone outcome intact. While B is
  // pending, redoHeld temporarily retains A's checkpoint, not a command queue.
  // A later Apply refused because its record can no longer be checked stays locked: going back would offer the same refusal again.
  if (attempt && receipt?.state === "refused" && tracking.revision > 0 && receipt.says === OUTCOME_UNAVAILABLE) return locked(input, "unavailable");
  if (attempt && receipt?.state === "refused" && (!current && tracking.revision === 0 || tracking.revision > 0 && current?.plan === tracking.plan && current.revision >= tracking.revision)) {
    const checkpoint = reopen.beforeApply;
    if (!checkpoint || checkpoint.plan !== attempt || checkpoint.pageId !== page.id) return locked(input, "unavailable");
    const restored = restoreChoices(page.id, checkpoint.choices);
    if (tracking.revision === 0) return { page: { ...restored, apply: "refused", applySays: receipt.says }, reopen: { check: null, memoryOnly: reopen.memoryOnly, ...said(reopen) } };
    const previous = reopen.redoHeld;
    if (!previous) return locked(input, "unavailable");
    return reconcileSave({
      page: { ...restored, apply: "refused", applySays: receipt.says },
      reopen: { tracking, check: "undone", observed: { revision: tracking.revision, state: "undone" }, beforeApply: { version: 1, pageId: page.id, plan: tracking.plan, choices: previous }, ...(current && current.revision > tracking.revision ? { redoHeld: checkpoint.choices } : {}), memoryOnly: reopen.memoryOnly, ...said(reopen) },
    }, authority);
  }
  if (!current) {
    if (tracking.revision === 0 && attempt && (!receipt || receipt.state === "sending" || receipt.state === "checking")) return locked(input, "checking");
    return locked(input, "unavailable");
  }
  if (attempt && current.plan === tracking.plan && attempt !== tracking.plan && current.revision === tracking.revision && current.state === "undone") {
    // Once the queue has let go of the attempt with no receipt, nothing more will say what became of it. The page then offers
    // Start over and Discard, without taking the missing receipt for a refusal (D-261031-141).
    const settled = receipt?.state === "unknown" && !authority.pendingPlans?.has(attempt);
    return locked(input, settled ? "unavailable" : "checking");
  }
  if (current.plan !== (attempt ?? tracking.plan)) return locked(input, "unavailable");
  if (reopen.observed?.revision === current.revision && reopen.observed.state !== current.state) return locked(input, "unavailable");
  const checkpoint = reopen.beforeApply;
  if (!checkpoint || checkpoint.pageId !== page.id || checkpoint.plan !== current.plan || !saveCheckpointSchema.safeParse(checkpoint).success) return locked(input, "unavailable");
  const nextTracking = { id: tracking.id, plan: current.plan, revision: current.revision };
  const newer = current.revision > tracking.revision;
  const replaceAttempt = attempt !== undefined && attempt !== tracking.plan;
  const wasEditable = page.phase === "setup" || page.phase === "rolled";
  // Redo restores an outcome from undone: an editable page, or a newer applied status read after an undone one. A page locked
  // by its own later Apply was never undone in between, and keeps no "Outcome restored" line through a reload or reconnect.
  const restored = current.state === "applied" && !attempt && (wasEditable || (newer ? reopen.observed?.state === "undone" : reopen.observed?.revision === current.revision && reopen.observed.restored === true));
  // The Redo's step lives in the history epoch the page first read the outcome restored in.
  const epoch = restored ? (reopen.observed?.restored && reopen.observed.revision === current.revision ? reopen.observed.epoch : undefined) ?? authority.history?.epoch : undefined;
  const metadata: SaveReopen = { ...reopen, tracking: nextTracking, check: current.state, observed: { revision: current.revision, state: current.state, ...(restored ? { restored: true as const } : {}), ...(epoch !== undefined ? { epoch } : {}) }, ...(replaceAttempt ? { redoHeld: undefined } : {}) };
  if (current.state === "undone") {
    if (newer || pressed(page) || page.apply === "taken") return { page: restoreChoices(page.id, checkpoint.choices), reopen: { ...metadata, notice: OUTCOME_UNDONE } };
    if (reopen.check === "undone" && !newer && reopen.notice !== OUTCOME_UNAVAILABLE) return { page, reopen };
    return { page, reopen: { ...metadata, notice: OUTCOME_UNDONE } };
  }
  let held = metadata.redoHeld;
  if (wasEditable) {
    // New edits can exceed the storage budget. Keep them in memory while the
    // draft writer reports that they cannot survive this tab closing. A page
    // still as Undo left it has no new edits, so Resume your edits is not
    // offered for nothing, and edits an earlier Redo set aside stay held.
    const edits = copiedChoices(page);
    if (stableStringify(edits) !== stableStringify(checkpoint.choices)) held = edits;
  }
  if (!newer && reopen.check === "applied" && page.phase === "applied") {
    // A restored outcome read before the history's summary came takes its epoch once the summary does.
    if (epoch === undefined || !reopen.observed || reopen.observed.epoch === epoch) return { page, reopen };
    return { page, reopen: { ...reopen, observed: { ...reopen.observed, epoch } } };
  }
  // A page relocked from editable shows the confirmed outcome's own choices, whatever it was edited to meanwhile, and the
  // edits live on only in redoHeld (D-261031-180). An applying page could not be edited, so it shows them already, with
  // the plan that says what it applied.
  const shown = wasEditable ? restoreChoices(page.id, checkpoint.choices) : page;
  return { page: { ...shown, phase: "applied", apply: "taken" }, reopen: { ...metadata, redoHeld: held, notice: restored ? OUTCOME_RESTORED : undefined } };
}

/**
 * The page's notice as it reads now. "Outcome restored" points at Undo, so
 * once no Play step for the outcome remains it says the outcome stands
 * instead (D-261101-051): Undo holds no steps, or the history is a new
 * epoch, as after a restart cleared it. While the summary is still to come
 * the notice stands as it is.
 */
export function noticeWords(reopen: SaveReopen | null | undefined, history: SaveHistory | undefined): string | undefined {
  const notice = reopen?.notice;
  if (notice !== OUTCOME_RESTORED || !history) return notice;
  const epoch = reopen?.observed?.epoch;
  return history.undoSteps === 0 || (epoch !== undefined && epoch !== history.epoch) ? OUTCOME_APPLIED : notice;
}

export function saveEditable(input: SaveSession, authority: SaveAuthority): boolean {
  if (!authority.ready || !authority.sceneAvailable) return false;
  const checked = reconcileSave(input, authority);
  if (checked.page.phase !== "setup" && checked.page.phase !== "rolled" || checked.page.apply === "unknown" || checked.page.apply === "sending" || checked.page.apply === "taken") return false;
  return checked.reopen?.tracking ? checked.reopen.check === "undone" : checked.reopen?.check !== "unavailable" && checked.reopen?.check !== "checking";
}

export function prepareSave(input: SaveSession, plan: OpOf<"actor.outcome"> & SaveOutcomeFields, authority: SaveAuthority): SaveSession & Pick<Step<OutcomeCommand>, "send" | "error"> {
  const current = reconcileSave(input, authority);
  if (!saveEditable(current, authority)) return { ...current, send: [], error: current.reopen?.check === "unavailable" ? OUTCOME_UNAVAILABLE : "Wait for this save's confirmed state." };
  if (current.page.requests.some(request => request.state === "sending") || current.page.rolls.some(roll => roll.state === "sending") || current.page.damage?.state === "sending") return { ...current, send: [], error: "Wait for the current rolls and requests to finish." };
  let choices: SaveChoices;
  try { choices = captureChoices(current.page); } catch { return { ...current, send: [], error: "This save's choices could not be kept. Check the save before applying." }; }
  const beforeApply = saveCheckpointSchema.safeParse({ version: 1, pageId: current.page.id, plan: plan.plan, choices });
  if (!beforeApply.success) return { ...current, send: [], error: "This save's choices could not be kept. Check the save before applying." };
  const tracking = current.reopen?.tracking ?? { id: plan.plan, plan: plan.plan, revision: 0 };
  const op = { ...plan, page: { id: tracking.id, expectRevision: tracking.revision } };
  const step = apply(current.page, op, authority.rolls);
  if (!step.send.length) return { ...current, send: [], ...(step.error ? { error: step.error } : {}) };
  return {
    page: step.page, send: step.send,
    reopen: { tracking, beforeApply: beforeApply.data, ...(current.reopen?.beforeApply && tracking.revision > 0 ? { redoHeld: current.reopen.beforeApply.choices } : {}), check: "checking", receipt: { plan: plan.plan, state: "sending" }, memoryOnly: current.reopen?.memoryOnly, ...said(current.reopen) },
  };
}

export function resumeSaveEdits(input: SaveSession, authority: SaveAuthority): SaveSession {
  const current = reconcileSave(input, authority);
  if (!saveEditable(current, authority) || !current.reopen?.redoHeld) return current;
  return { page: restoredChoices(current.page.id, structuredClone(current.reopen.redoHeld)), reopen: { ...current.reopen, redoHeld: undefined, notice: OUTCOME_UNDONE } };
}
