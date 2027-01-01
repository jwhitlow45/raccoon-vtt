import { d20Formula } from "#shared/dice/formula.ts";
import { dcOnLine } from "#shared/dice/secret.ts";
import { keys } from "#shared/keys.ts";
import { LIMITS } from "#shared/limits.ts";
import type { RollRequest, RollTarget } from "#shared/model.ts";
import type { ActorTarget, OpOf } from "#shared/protocol.ts";
import { guardHash } from "#shared/reducer/tx.ts";
import { cutText } from "#shared/storable.ts";
import type { SavePageAskFields } from "#shared/saveOutcomeContract.ts";
import { askOp, targetKey } from "../../rolls/logic.ts";
import { asSave, withExtra } from "../options.ts";
import { overrideRollSources, rollModeTo, type RollModeOverride } from "../rollMode.ts";
import { byCreature, firstLabel, publicName, stateOf, type Page, type ServerRoll, type Step } from "./chain.ts";
import { d20Of, neverRolled, type HeldRow, type RowBase } from "./rows.ts";

type RequestRef = Page["requests"][number] & { selected?: string[]; replaces?: string[]; dc?: number };

const answered = (target: RollTarget) => target.total !== undefined || target.result !== undefined || target.mark !== undefined || target.noRoll === true;
const editable = (page: Page) => page.phase === "rolled" && page.test.kind !== "none" && page.apply !== "sending" && page.apply !== "unknown" && page.apply !== "taken";

/** Keep the explicit reroll wording even when the public name fills its limit. */
function againLabel(page: Page, limit: number): string {
  const name = (page.fill?.publicName ?? page.fill?.name ?? "").replace(/\s+/g, " ").trim();
  const suffix = page.test.kind === "check" ? "check again" : "save again";
  return name ? `${cutText(name, limit - suffix.length - 2).trimEnd()}: ${suffix}` : suffix;
}

/** What the page keeps of a row for a fresh roll. One that starts on Skip gets here only once the DM took it in, and stays in. */
function withoutResult(row: RowBase, held: HeldRow = {}): HeldRow {
  const { rolled: _rolled, answer: _answer, typed: _typed, asked: _asked, mark: _mark, legendary: _legendary, batch: _batch, status: _status, says: _says, ...choices } = held;
  return row.skip ? { ...choices, mark: null } : choices;
}

export function rerollSaves(page: Page, input: { holders: readonly string[]; server: readonly ServerRoll[]; tag: string; override?: RollModeOverride }): Step {
  if (!editable(page)) return { page, send: [] };
  const rows = page.rows.filter(row => {
    const state = stateOf(page, row);
    return input.holders.includes(row.holder) && state.way === "server" && !state.gone && state.mark !== "skip"
      && !page.rolls.some(roll => roll.state === "sending" && roll.holders.includes(row.holder))
      && !page.dmRolls.some(roll => roll.state === "sending" && roll.holder === row.holder)
      && !page.requests.some(ask => ask.state === "sending" && ask.holders.includes(row.holder));
  });
  if (rows.length === 0) return { page, send: [] };
  if (page.rolls.some(roll => roll.tag === input.tag) || page.dmRolls.some(roll => roll.tag === input.tag) || page.damage?.tag === input.tag || page.plan?.plan === input.tag) {
    return { page, send: [], error: "Roll again needs a new roll id." };
  }
  const server = new Map(input.server.map(roll => [roll.holder, roll]));
  const untyped = rows.find(row => !server.has(row.holder));
  if (untyped) return { page, send: [], error: `Type ${untyped.name}'s bonus, or pick Type.` };
  const test = d20Of(page.test, page.spell)!;
  const ordinary = page.secret ? "dm" : "all";
  const to = rollModeTo(ordinary, ordinary, input.override);
  const dc = dcOnLine(to, page.dc ?? undefined, page.switches.dcShown);
  const again = againLabel(page, LIMITS.diceLabelChars);
  const first = firstLabel(page, test, input.override);
  const sent = [...rows].sort(byCreature(row => row.target));
  const rolls = sent.map(row => {
    const roll = server.get(row.holder)!;
    // One that was on Skip as the others rolled has nothing to roll again, as its own Roll says (chain.ts rollAgain).
    const label = neverRolled(stateOf(page, row)) ? first : again;
    return asSave({ formula: withExtra(d20Formula(roll.bonus), roll.extra), creature: roll.target, label, sources: overrideRollSources(roll.sources, [], input.override) }, test);
  });
  const states = { ...page.states };
  for (const row of rows) states[row.holder] = { ...withoutResult(row, page.states[row.holder]), batch: { tag: input.tag, part: 0 } };
  return {
    page: { ...page, states, rolls: [...page.rolls, { tag: input.tag, holders: sent.map(row => row.holder), state: "sending" }] },
    send: [{ kind: "dice", tag: input.tag, rolls, to, ...(dc === undefined ? {} : { dc }) }],
  };
}

type Replacement = { selected: RowBase[]; old: Set<string> };

/**
 * Selected rows can refer to multiple old requests restored separately. Keep
 * their connected requests in one atomic replacement, or refuse if they cannot
 * fit. Splitting a retirement would lose its still-unanswered creatures.
 */
function partitions(page: Page, selected: RowBase[], requests: Readonly<Record<string, RollRequest | undefined>>): Replacement[] {
  const linked: Replacement[] = [];
  const fresh: RowBase[] = [];
  for (const row of selected) {
    const ids = new Set(page.requests.filter(ask => ask.holders.includes(row.holder) && requests[ask.rollId]).map(ask => ask.rollId));
    const asked = page.states[row.holder]?.asked?.rollId;
    if (asked && requests[asked]) ids.add(asked);
    if (ids.size === 0) {
      fresh.push(row);
      continue;
    }
    const joined: Replacement = { selected: [row], old: ids };
    for (let i = linked.length - 1; i >= 0; i--) {
      const group = linked[i]!;
      if (![...group.old].some(id => joined.old.has(id))) continue;
      joined.selected.unshift(...group.selected);
      for (const id of group.old) joined.old.add(id);
      linked.splice(i, 1);
    }
    linked.push(joined);
  }
  for (let i = 0; i < fresh.length; i += LIMITS.rollTargets) linked.push({ selected: fresh.slice(i, i + LIMITS.rollTargets), old: new Set() });
  return linked;
}

/**
 * `askNow` gives whom a row is asked as today, or null where it cannot be
 * asked (plan.ts askNow). The old request and its answers still go by the
 * target it named. A creature that cannot be asked any more is left out,
 * picked or still waited for, since one such target has the server refuse
 * them all.
 */
export function askAgain(page: Page, input: { holders: readonly string[]; requests: Readonly<Record<string, RollRequest | undefined>>; requestIds: () => string; askNow?: (row: RowBase) => ActorTarget | null }): Step {
  if (!editable(page)) return { page, send: [] };
  if (page.requests.some(ask => ask.state === "sending")) return { page, send: [], error: "Wait for the current request to finish." };
  const askNow = input.askNow ?? ((row: RowBase) => row.askRef ?? null);
  const selected = page.rows.filter(row => {
    const state = stateOf(page, row);
    return input.holders.includes(row.holder) && state.way === "ask" && askNow(row) && !state.gone && state.mark !== "skip";
  }).sort(byCreature(row => row.askRef!));
  if (selected.length === 0 || page.test.kind === "none") return { page, send: [] };
  if (page.dmRolls.some(roll => roll.state === "sending" && selected.some(row => row.holder === roll.holder))) return { page, send: [], error: "Wait for the current roll to finish." };
  const rowAsked = new Map(page.rows.flatMap(row => row.askRef ? [[targetKey(row.askRef), row] as const] : []));
  const groups = partitions(page, selected, input.requests);
  const retired = new Set(groups.flatMap(group => [...group.old]));
  const open = Object.values(input.requests).filter(Boolean).length;
  const excess = open - retired.size + groups.length - LIMITS.openRollsPerRoom;
  if (excess > 0) return { page, send: [], error: `Close ${excess} request${excess === 1 ? "" : "s"} first.` };
  const usedIds = new Set([...Object.keys(input.requests), ...page.requests.map(ask => ask.rollId)]);
  const send: Step["send"] = [];
  const pending: RequestRef[] = [];
  for (const group of groups) {
    const refs = new Map(group.selected.map(row => [row.holder, askNow(row)!]));
    const targets = new Map<string, ActorTarget>([...refs.values()].map(ref => [targetKey(ref), ref]));
    const selectedKeys = new Set(group.selected.map(row => targetKey(row.askRef!)));
    const old = [...group.old].map(id => input.requests[id]!);
    const answeredKeys = new Set(old.flatMap(ask => ask.targets.filter(answered).map(targetKey)));
    for (const ask of old) {
      for (const target of ask.targets) {
        const key = targetKey(target);
        if (selectedKeys.has(key) || answeredKeys.has(key)) continue;
        const row = rowAsked.get(key);
        const ref = row && askNow(row);
        if (!ref) continue;
        targets.set(targetKey(ref), ref);
        refs.set(row.holder, ref);
      }
    }
    if (targets.size > LIMITS.rollTargets || group.old.size > LIMITS.openRollsPerRoom) {
      return { page, send: [], error: `The replacement and its waiting creatures must fit in one request of at most ${LIMITS.rollTargets}.` };
    }
    // A row that was on Skip as the others were asked is asked for the first time.
    const first = group.selected.every(row => neverRolled(stateOf(page, row)));
    const note = first ? page.fill && publicName(page.fill) : againLabel(page, LIMITS.rollNoteChars);
    const id = input.requestIds();
    if (!id || id.length > 64 || usedIds.has(id)) return { page, send: [], error: "Ask again needs a new request id." };
    usedIds.add(id);
    const made = askOp({
      test: { kind: page.test.kind, choices: [{ ability: page.test.ability, ...(page.test.kind === "check" && page.test.skill ? { skill: page.test.skill } : {}) }] },
      ...(page.dc === null ? {} : { dc: page.dc }),
      dcShown: page.switches.dcShown,
      resultShown: page.switches.resultShown,
      ...(page.spell && page.test.kind === "save" ? { spell: true } : {}),
      ...(note ? { note } : {}),
      targets: [...targets.values()].sort(byCreature((t) => t)),
    }, id, 0);
    if (!made.ok) return { page, send: [], error: made.error };
    const replaces = old.map(ask => ({ id: ask.id, expectHash: guardHash(keys.roll(ask.id), ask) }));
    const op: OpOf<"roll.ask"> & SavePageAskFields = { ...made.op, reason: "savePage", ...(replaces.length ? { replaces } : {}) };
    send.push({ kind: "op", op });
    const holding = page.rows.filter(row => refs.has(row.holder) && stateOf(page, row).way === "ask");
    const moved = holding.filter(row => targetKey(refs.get(row.holder)!) !== targetKey(row.askRef!));
    pending.push({ rollId: id, holders: holding.map(row => row.holder), selected: group.selected.map(row => row.holder), replaces: [...group.old], ...(page.dc === null ? {} : { dc: page.dc }), ...(moved.length ? { refs: Object.fromEntries(moved.map(row => [row.holder, refs.get(row.holder)!])) } : {}), state: "sending" });
  }
  return { page: { ...page, requests: [...page.requests, ...pending] }, send };
}

/** Why the room refused a row's own last ask, until the row is asked anew or takes its result another way. One that asked for several rows is the page's to say. */
export function refusedAsk(page: Page, row: RowBase): string | null {
  const last = page.requests.findLast((ask) => ask.holders.includes(row.holder)) as RequestRef | undefined;
  const own = last?.state === "refused" && last.selected?.length === 1 && last.selected[0] === row.holder;
  return own && stateOf(page, row).way === "ask" ? (last.says ?? null) : null;
}

export function settleAskAgain(page: Page, rollId: string, answer: { ok: true } | { ok: false; message: string }): Page {
  const request = page.requests.find(ask => ask.rollId === rollId) as RequestRef | undefined;
  if (!request?.selected || request.state !== "sending") return page;
  if (!answer.ok) {
    return { ...page, requests: page.requests.map(ask => ask.rollId === rollId ? { ...ask, state: "refused", says: answer.message } : ask) };
  }
  const states = { ...page.states };
  for (const holder of request.holders) {
    const row = page.rows.find(row => row.holder === holder);
    if (!row) continue;
    const held = page.states[holder];
    states[holder] = { ...(request.selected.includes(holder) ? withoutResult(row, held) : held), asked: { rollId, ...(request.dc === undefined ? {} : { dc: request.dc }) } };
  }
  // One the replacement left out waits for nothing any more, so that it offers its own Ask once it can be asked again.
  for (const [holder, held] of Object.entries(page.states)) {
    if (request.holders.includes(holder) || !held.asked || held.answer || !request.replaces?.includes(held.asked.rollId)) continue;
    const { asked: _asked, ...rest } = held;
    states[holder] = rest;
  }
  const { refs } = request;
  return {
    ...page,
    ...(refs ? { rows: page.rows.map(row => refs[row.holder] ? { ...row, askRef: refs[row.holder]! } : row) } : {}),
    states,
    requests: page.requests.map(ask => ask.rollId === rollId ? { ...ask, state: "open" } : request.replaces?.includes(ask.rollId) ? { ...ask, state: "closed" } : ask),
  };
}
