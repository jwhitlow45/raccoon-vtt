import assert from "node:assert/strict";
import { test } from "node:test";
import { LIMITS } from "#shared/limits.ts";
import type { DiceRoll, LogEntry, RollRequest, RollTarget, RoomState } from "#shared/model.ts";
import type { OpOf } from "#shared/protocol.ts";
import { resultOf } from "#shared/rules/rolls.ts";
import { actor, character, chance, customMonster, effect, int, pick, rng, room, token } from "#shared/testutil.ts";
import type { DiceView } from "../creature.ts";
import { creatureKey } from "../options.ts";
import {
  apply,
  applyAgain,
  applySettled,
  askAnswered,
  castEndOf,
  castSeen,
  closeSettled,
  closeTheAsk,
  restoredPage,
  damageSent,
  damageSettled,
  discard,
  dmRoll,
  dmRollSettled,
  mark,
  markGone,
  mayApplyAgain,
  newPage,
  pressed,
  replace,
  settleTag,
  waitingTags,
  results,
  roll,
  rollAgain,
  rollSettled,
  setDc,
  stateOf,
  syncRequests,
  typeTotal,
  type Command,
  type Page,
  type Settled,
  type ServerRoll,
  type Step,
} from "./chain.ts";
import { ANSWERED_MEANWHILE, ASK_CLOSED } from "#shared/permissions.ts";
import { castAsk } from "#shared/testutil.ts";
import type { CastAsk, CastEnd } from "#shared/model.ts";
import { deskAsks } from "../cast/castStart.ts";
import { applyWaits, buildPlan } from "./plan.ts";
import { holdsWork } from "./start.ts";
import { groupRows, type Mark, type RowBase } from "./rows.ts";

/** An hour after the time every id of this test carries, so Apply again is still offered. */
const NOW = parseInt("0192f0a86c1e", 16) + 60 * 60 * 1000;

/**
 * The group save's page over many random orders of events
 * (docs/design/design-v1-roll-options.md 11, "Randomized"): batches landing,
 * refused or unknown, answers, reopens, live-card marks, the DM's waiting
 * Roll landing or refused, requests closed elsewhere, creatures deleted,
 * the DC changed, marks and amounts, Apply, its answer taken, refused or
 * unknown, Apply again, a request refused at the cap after the check while
 * another went, discard, and a reload. The invariants, after every step:
 *
 * 1. The outcome commits at most once.
 * 2. After discard nothing is sent but one `roll.close` of the requests the
 *    room has open, or that are on their way.
 * 3. No creature is rolled twice by the server, except a refused row, or an
 *    unknown one the DM rolls again by hand.
 * 4. Nothing rolls or applies again on its own while a receipt is pending
 *    or unknown: only the DM's own steps send.
 * 5. A row's result always follows 5.3's order over the newest events.
 * 6. A resent plan is the frozen plan, never a rebuilt one.
 * 7. Apply's plan names each holder once, only creatures still present,
 *    never a skipped row.
 * 8. A reload shows the same rows and results.
 * 9. A request refused at the cap leaves exactly its rows unasked, and every
 *    request and roll that went stands.
 * 10. A row whose request is reopened has no answer, and a row waiting on
 *     its request takes the DM's Roll whenever no tap of the DM's is on its
 *     way to it, whatever order its receipt, a Reopen and the DM leaving
 *     the page and coming back arrive in (ASTRA-04, round 2).
 * 11. Apply waits on "Rolling…" only for a roll still on its way that it
 *     needs, never on the DM's tap at a row that has its answer, a reload
 *     between them included (ASTRA-02).
 * 12. Receipts landing together each settle what they name on the newest
 *     page, and none undoes another (ASTRA-03).
 * 13. Replacing the page closes every request it has open, sends nothing
 *     else, and never replaces a page Applying (ASTRA-05).
 * 14. Apply sends its outcome alone, which closes every request the page
 *     has open. Refused it closes none, and until it is answered no answer
 *     to one of them changes the page (docs/design/design-v1-one-roll-once.md 1.6).
 */

/** The page's requests that wait for answers, read off the room itself. */
const openNow = (page: Page, rolls: RoomState["rolls"]) => page.requests.filter((x) => x.state === "sending" || x.rollId in rolls).map((x) => x.rollId).sort();

const SEEDS = 2_000;
const STEPS = 40;

/** Four room monsters the server rolls, one Stunned, a hand-made token to type, a cart, and 52 party characters' tokens, so two requests go. */
function world(): RoomState {
  const tokens: RoomState["tokens"] = {};
  const characters: RoomState["characters"] = {};
  for (let i = 1; i <= 4; i++) {
    tokens[`m${i}`] = token(`m${i}`, { kind: "monster", name: "Lurker", number: i, actor: { inline: actor({ monsterId: "lurker", hp: { cur: 20, max: 20, temp: 0 }, ...(i === 4 ? { effects: [effect("st", { key: "stunned" })] } : {}) }) } });
  }
  tokens.hand = token("hand", { kind: "monster", name: "Bandit", actor: { inline: actor() } });
  tokens.cart = token("cart", { kind: "object", name: "Cart" });
  for (let i = 1; i <= 52; i++) {
    characters[`c${i}`] = character(`c${i}`, { name: `Hero ${i}`, ownerIds: ["p1"] });
    tokens[`p${i}`] = token(`p${i}`, { kind: "pc", name: `Hero ${i}`, ownerIds: ["p1"], actor: { ref: `c${i}` } });
  }
  return room({ monsters: { lurker: customMonster("lurker") }, tokens, characters });
}

const BASE = world();
const DICE: DiceView = { you: { memberId: "dm1", role: "dm" }, view: BASE, srd: { monsters: [], rolls: {} } };
const IDS = Object.keys(BASE.tokens);
const SAVE = { kind: "save" as const, ability: "dex" as const };
const ROWS: RowBase[] = groupRows(DICE, IDS, SAVE, false, new Map());
const key = (t: { tokenId?: string; characterId?: string }) => creatureKey(BASE, t);

function serverRolls(rows: readonly RowBase[]): ServerRoll[] {
  return rows.filter((r) => r.bonus !== null).map((r) => ({ holder: r.holder, target: r.target, bonus: r.bonus!, sources: [], extra: [] }));
}

type Oracle = Record<string, { mark?: Mark; answer?: RollTarget; asked?: boolean; rolled?: DiceRoll; typed?: number }>;

function expected(page: Page, row: RowBase, o: Oracle): Mark | null {
  const s = o[row.holder] ?? {};
  if (s.mark) return s.mark;
  if (s.answer) return resultOf(s.answer, page.dc ?? undefined) ?? null;
  if (s.asked) return null;
  const way = stateOf(page, row).way;
  if (way === "fails" && row.fails) return "fail";
  if (s.rolled?.fails) return "fail";
  const total = s.rolled?.total ?? s.typed;
  if (total === undefined || page.dc === null) return null;
  return total >= page.dc ? "pass" : "fail";
}

test("the group save's page keeps its invariants over 2,000 random sequences", () => {
  const reached: Record<string, number> = {};
  const count = (k: string) => (reached[k] = (reached[k] ?? 0) + 1);
  let n = 0;
  const newId = () => `0192f0a8-6c1e-7a4b-9c3d-${String(++n).padStart(12, "0")}`;
  for (let seed = 1; seed <= SEEDS; seed++) {
    const r = rng(seed);
    let view: RoomState = BASE;
    let page: Page = newPage({ id: "page", sceneId: "s1", source: { kind: "selection", tokenIds: IDS }, test: SAVE, dc: int(r, 8, 16), secret: true, spell: false, switches: { dcShown: false, resultShown: true } });
    // Objects and the dead start marked Skip (5.2).
    const oracle: Oracle = Object.fromEntries(ROWS.filter((w) => w.skip).map((w) => [w.holder, { mark: "skip" as Mark }]));
    const rolledBy = new Map<string, number>();
    const allowedAgain = new Map<string, number>();
    const committedPlans = new Set<string>();
    const mayHave = new Set<string>();
    let applies = 0;
    let frozen: OpOf<"actor.outcome"> | null = null;
    let discarded = false;
    const servedRolls = new Map<string, { holders: string[] }>();
    /** The DM left the page: the view moves on and receipts settle in the tracker, and the page catches up on its return. */
    let away = false;
    const held: { tag: string; settled: Settled }[] = [];
    for (let step = 0; step < STEPS && !discarded; step++) {
      const at = `seed ${seed} step ${step}`;
      const kind = pick(r, ["roll", "settle", "settle", "ask", "sync", "sync", "close", "dmRoll", "dmRoll", "dmSettle", "together", "mark", "type", "dc", "again", "damage", "apply", "applySettle", "applyAgain", "gone", "reload", "discard", "replace", "leave", "return"] as const);
      const before = page;
      let send: Command[] = [];
      // Away from the page, only the room moves: answers and Reopen on the live card, closes, and receipts the tracker holds for the page.
      if (away && !["sync", "close", "dmSettle", "return"].includes(kind)) continue;
      switch (kind) {
        case "leave": {
          if (page.phase !== "rolled") break;
          away = true;
          count("leave");
          break;
        }
        case "return": {
          if (!away) break;
          away = false;
          // Back on the page, its watchers read every receipt that settled meanwhile, in any order, then the requests as they stand.
          for (const h of [...held].sort(() => (chance(r, 0.5) ? 1 : -1))) page = settleTag(page, h.tag, h.settled, key);
          held.length = 0;
          page = syncRequests(page, view.rolls, key);
          for (const req of page.requests) {
            if (!view.rolls[req.rollId]) continue;
            for (const h of req.holders) {
              const copied = page.states[h]?.answer;
              if (copied) (oracle[h] ??= {}).answer = copied;
              else delete (oracle[h] ??= {}).answer;
            }
          }
          count("return");
          break;
        }
        case "roll": {
          const open = chance(r, 0.2) ? LIMITS.openRollsPerRoom - 1 : int(r, 0, 5);
          const out = roll(page, { rows: ROWS, server: serverRolls(ROWS), tag: newId(), requestIds: newId, openRequests: open, taken: [], at: "2026-10-17T20:00:00.000Z" });
          if (out.error) {
            assert.equal(out.page, page, `${at}: a refused roll changed the page`);
            assert.deepEqual(out.send, [], `${at}: a refused roll sent something`);
            count("rollRefused");
          }
          page = out.page;
          send = out.send;
          for (const c of send) {
            if (c.kind === "dice") servedRolls.set(c.tag, { holders: page.rolls.find((x) => x.tag === c.tag)!.holders });
          }
          for (const row of page.rows) if (page.states[row.holder]?.asked) (oracle[row.holder] ??= {}).asked = true;
          break;
        }
        case "settle": {
          const sent = page.rolls.filter((x) => x.state === "sending");
          const x = sent.length > 0 ? pick(r, sent) : undefined;
          if (!x) break;
          const outcome = pick(r, ["all", "some", "refused", "unknown"] as const);
          const lines: LogEntry[] = [];
          const rolledNow: string[] = [];
          for (const holder of x.holders) {
            if (outcome === "refused" || outcome === "unknown" || (outcome === "some" && chance(r, 0.4))) continue;
            const row = ROWS.find((w) => w.holder === holder)!;
            const roll: DiceRoll = { formula: "1d20+2", faces: [int(r, 1, 20)], total: 0, ...("tokenId" in row.target ? { tokenId: row.target.tokenId } : {}) };
            roll.total = roll.faces[0]! + 2;
            lines.push({ id: `${step}:${lines.length}`, at: "", kind: "event", data: { type: "dice", by: "dm1", to: "dm", rolls: [roll], tag: x.tag } });
            rolledNow.push(holder);
            (oracle[holder] ??= {}).rolled = roll;
          }
          const settled = outcome === "refused" ? { state: "refused" as const, says: "you are going too fast" } : outcome === "unknown" ? { state: "unknown" as const } : { state: "committed" as const, lines, ...(outcome === "some" ? { refused: "you are going too fast" } : {}) };
          page = rollSettled(page, x.tag, settled, key);
          count(`settle:${outcome}`);
          break;
        }
        case "ask": {
          const sending = page.requests.filter((x) => x.state === "sending");
          const x = sending.length > 0 ? pick(r, sending) : undefined;
          if (!x) break;
          const ok = chance(r, 0.75);
          page = askAnswered(page, x.rollId, ok ? { ok: true } : { ok: false, message: "20 requests are open" });
          if (ok) {
            const request: RollRequest = { id: x.rollId, rev: 0, test: { kind: "save", choices: [{ ability: "dex" }] }, dc: page.dc ?? 12, dcShown: false, resultShown: true, at: "", targets: x.holders.map((h) => ({ characterId: (ROWS.find((w) => w.holder === h)!.askRef as { characterId: string }).characterId }) as RollTarget) };
            view = { ...view, rolls: { ...view.rolls, [x.rollId]: request } };
            count("askTaken");
          } else {
            // 9: exactly its rows unasked, everything else as it stood.
            for (const h of x.holders) {
              assert.equal(page.states[h]?.status, "notAsked", `${at}: 9, ${h} not marked unasked`);
              assert.equal(page.states[h]?.asked, undefined);
              delete (oracle[h] ??= {}).asked;
            }
            for (const other of before.requests) if (other.rollId !== x.rollId) assert.deepEqual(page.requests.find((q) => q.rollId === other.rollId), other, `${at}: 9, another request changed`);
            assert.deepEqual(page.rolls, before.rolls, `${at}: 9, a roll changed`);
            count("askRefused");
          }
          break;
        }
        case "sync": {
          // Answers, live-card marks and reopens land in the view's requests.
          const ids = Object.keys(view.rolls);
          const id = ids.length > 0 ? pick(r, ids) : undefined;
          if (!id) break;
          const request = view.rolls[id]!;
          // Half the time the answer lands on a row the DM's tap is on its way to, so the tap and the answer meet.
          const tapped = page.dmRolls.filter((d) => d.state === "sending").map((d) => ROWS.find((w) => w.holder === d.holder)?.askRef).filter((a): a is { characterId: string } => a !== undefined && "characterId" in a);
          const aimed = tapped.length > 0 && chance(r, 0.5) ? request.targets.findIndex((x) => tapped.some((a) => a.characterId === x.characterId)) : -1;
          const i = aimed >= 0 ? aimed : int(r, 0, request.targets.length - 1);
          const t = request.targets[i]!;
          const change = pick(r, ["typed", "rolled", "mark", "reopen"] as const);
          const next: RollTarget =
            change === "typed"
              ? { characterId: t.characterId!, tag: `a${step}`, total: int(r, 1, 25) }
              : change === "rolled"
                ? { characterId: t.characterId!, tag: `a${step}`, total: 14, dice: { formula: "1d20", faces: [14], total: 14, ...(chance(r, 0.2) ? { fails: "stunned" as const } : {}) } }
                : change === "mark"
                  ? { ...t, mark: pick(r, ["pass", "fail"] as const) }
                  : { characterId: t.characterId! };
          view = { ...view, rolls: { ...view.rolls, [id]: { ...request, targets: request.targets.map((x, j) => (j === i ? next : x)) } } };
          const holder = page.requests.find((q) => q.rollId === id)?.holders.find((h) => key((ROWS.find((w) => w.holder === h)!.askRef ?? {}) as { characterId?: string }) === key(t));
          if (away) {
            count(`away:${change}`);
            break;
          }
          const plannedOn = page;
          page = syncRequests(page, view.rolls, key);
          if (pressed(page)) {
            assert.equal(page, plannedOn, `${at}: 14, an answer changed a page whose plan is sent`);
            count("sync:pressed");
            break;
          }
          // The oracle reads the request as the view holds it: an answer it holds is the row's, and a reopened target has none.
          if (holder) {
            if (change === "reopen") {
              delete (oracle[holder] ??= {}).answer;
              // 10.
              assert.equal(page.states[holder]?.answer, undefined, `${at}: 10, a reopened row kept its old answer`);
            } else if (page.states[holder]?.answer) (oracle[holder] ??= {}).answer = page.states[holder]!.answer;
          }
          count(`sync:${change}`);
          break;
        }
        case "close": {
          // A request closed elsewhere: the page keeps what it copied.
          const ids = Object.keys(view.rolls);
          const id = ids.length > 0 ? pick(r, ids) : undefined;
          if (!id) break;
          const { [id]: _gone, ...rest } = view.rolls;
          view = { ...view, rolls: rest };
          page = syncRequests(page, view.rolls, key);
          count("closedElsewhere");
          break;
        }
        case "dmRoll": {
          const waiting = page.rows.filter((w) => page.states[w.holder]?.asked && !page.states[w.holder]?.answer);
          // Half the time the tap goes again where an earlier one settled, the order a reopen or a late receipt leaves.
          const tappedBefore = waiting.filter((w) => page.dmRolls.some((d) => d.holder === w.holder && d.state !== "sending"));
          const row = tappedBefore.length > 0 && chance(r, 0.5) ? pick(r, tappedBefore) : waiting.length > 0 ? pick(r, waiting) : undefined;
          if (!row) break;
          if (tappedBefore.includes(row)) count("dmRoll:again");
          const s = page.states[row.holder]!;
          const onItsWay = page.dmRolls.some((d) => d.holder === row.holder && d.state === "sending");
          const out = dmRoll(page, row.holder, { t: "roll.dice", tag: newId(), rollId: s.asked!.rollId, target: row.askRef!, unanswered: true });
          // 10.
          if (!onItsWay && page.phase === "rolled") assert.equal(out.send.length, 1, `${at}: 10, the DM's Roll on a waiting row was held back`);
          if (out.send.length > 0) count("dmRoll");
          page = out.page;
          send = out.send;
          break;
        }
        case "dmSettle": {
          const sending = page.dmRolls.filter((x) => x.state === "sending");
          const x = sending.length > 0 ? pick(r, sending) : undefined;
          if (!x) break;
          const outcome = pick(r, ["committed", "refused", "unknown"] as const);
          const settled: Settled = outcome === "committed" ? { state: "committed", lines: [] } : outcome === "refused" ? { state: "refused", says: "It was answered meanwhile.", message: ANSWERED_MEANWHILE } : { state: "unknown" };
          if (away) {
            if (!held.some((h) => h.tag === x.tag)) held.push({ tag: x.tag, settled });
            count("dmSettle:away");
            break;
          }
          page = settleTag(page, x.tag, settled, key);
          assert.notEqual(page.dmRolls.find((d) => d.tag === x.tag)?.state, "sending", `${at}: a receipt left the DM's tap on its way`);
          count("dmSettle");
          break;
        }
        case "together": {
          // 12: every receipt the page waits on lands in one flush, each settled on the page the one before it left.
          const tags = waitingTags(page).filter((tg) => tg !== page.plan?.plan);
          if (tags.length < 2) break;
          for (const tg of tags) {
            const sent = page.rolls.find((x) => x.tag === tg);
            const lines: LogEntry[] = [];
            for (const holder of sent?.holders ?? []) {
              const row = ROWS.find((w) => w.holder === holder)!;
              const roll: DiceRoll = { formula: "1d20+2", faces: [int(r, 1, 20)], total: 0, ...("tokenId" in row.target ? { tokenId: row.target.tokenId } : {}) };
              roll.total = roll.faces[0]! + 2;
              lines.push({ id: `${step}:${tg}:${lines.length}`, at: "", kind: "event", data: { type: "dice", by: "dm1", to: "dm", rolls: [roll], tag: tg } });
              (oracle[holder] ??= {}).rolled = roll;
            }
            if (page.damage?.tag === tg) lines.push({ id: `${step}:${tg}:dmg`, at: "", kind: "event", data: { type: "dice", by: "dm1", to: "dm", rolls: [{ formula: "3d6", faces: [3, 3, 3], total: 9, label: "Group save damage, fire" }], tag: tg } });
            page = settleTag(page, tg, { state: "committed", lines }, key);
          }
          for (const tg of tags) assert.ok(!waitingTags(page).includes(tg), `${at}: 12, ${tg} was left waiting after its receipt`);
          count("together");
          break;
        }
        case "mark": {
          const row = pick(r, ROWS);
          const m = pick(r, ["fail", "pass", "skip", null] as const);
          const next = mark(page, row.holder, m);
          if (next !== page) {
            if (m) (oracle[row.holder] ??= {}).mark = m;
            else delete (oracle[row.holder] ??= {}).mark;
          }
          page = next;
          break;
        }
        case "type": {
          const row = pick(r, ROWS);
          const total = chance(r, 0.8) ? int(r, 1, 25) : null;
          const next = typeTotal(page, row.holder, total);
          if (next !== page) {
            if (total === null) delete (oracle[row.holder] ??= {}).typed;
            else (oracle[row.holder] ??= {}).typed = total;
          }
          page = next;
          break;
        }
        case "dc":
          page = setDc(page, chance(r, 0.15) ? null : int(r, 5, 20));
          break;
        case "again": {
          const stuck = page.rows.filter((w) => page.states[w.holder]?.status === "notRolled" || page.states[w.holder]?.status === "unknown").map((w) => w.holder);
          if (stuck.length === 0) break;
          const holders = stuck.filter(() => chance(r, 0.6));
          for (const h of holders) allowedAgain.set(h, (allowedAgain.get(h) ?? 0) + 1);
          const out = rollAgain(page, { holders, server: serverRolls(ROWS), tag: newId() });
          page = out.page;
          send = out.send;
          for (const c of send) if (c.kind === "dice") servedRolls.set(c.tag, { holders: page.rolls.find((x) => x.tag === c.tag)!.holders });
          count("again");
          break;
        }
        case "damage": {
          if (page.damage?.state === "sending") {
            page = damageSettled(page, page.damage.tag, pick(r, [{ state: "committed" as const, amounts: [int(r, 3, 30)] }, { state: "unknown" as const }]));
          } else {
            page = damageSent({ ...page, outcome: { ...page.outcome, damage: "3d6 fire" } }, newId());
          }
          break;
        }
        case "apply": {
          const plan = buildPlan(page, { ...DICE, view }, [{ amount: 9, type: "fire" }], { plan: newId(), newId });
          if (!plan) break;
          // 7.
          const holders = plan.targets.map((t) => key(t.target));
          assert.equal(new Set(holders).size, holders.length, `${at}: 7, a holder twice`);
          for (const t of plan.targets) {
            const row = page.rows.find((w) => key(w.target) === key(t.target))!;
            assert.ok(row, `${at}: 7, a creature with no row`);
            assert.notEqual(stateOf(page, row).mark, "skip", `${at}: 7, a skipped row`);
            assert.ok(!stateOf(page, row).gone, `${at}: 7, a creature that is gone`);
          }
          const out = apply(page, plan, view.rolls);
          if (out.send.length > 0) {
            assert.deepEqual(out.send.map((c) => c.kind), ["outcome"], `${at}: 14`);
            assert.deepEqual([...(out.page.plan!.closes ?? [])].sort(), openNow(page, view.rolls), `${at}: 14, Apply left a request open`);
            if (out.page.plan!.closes) count("apply:closes");
          }
          if (out.send.length > 0) frozen = out.page.plan;
          page = out.page;
          send = out.send;
          count("apply");
          break;
        }
        case "applySettle": {
          if (page.phase !== "applying" || !page.plan) break;
          const outcome = pick(r, ["committed", "refused", "unknown"] as const);
          if (outcome === "committed") {
            committedPlans.add(page.plan.plan);
            const closes = page.plan.closes ?? [];
            view = { ...view, rolls: Object.fromEntries(Object.entries(view.rolls).filter(([id]) => !closes.includes(id))) };
          }
          // A receipt that reads refused says the plan never applied, so a new one may go.
          if (outcome === "refused") mayHave.delete(page.plan.plan);
          const open = Object.keys(view.rolls);
          page = applySettled(page, outcome === "refused" ? { state: "refused", says: "Too much for one step." } : { state: outcome });
          if (outcome === "refused") {
            assert.deepEqual(openNow(page, view.rolls), openNow(before, view.rolls), `${at}: 14, a refused Apply closed a request`);
            if (openNow(page, view.rolls).length > 0) count("apply:refused:open");
            // The page reads what was answered meanwhile as it comes back.
            page = syncRequests(page, view.rolls, key);
            for (const row of page.rows) {
              const s = page.states[row.holder];
              if (!s?.asked || !open.includes(s.asked.rollId)) continue;
              if (s.answer) (oracle[row.holder] ??= {}).answer = s.answer;
              else delete (oracle[row.holder] ??= {}).answer;
            }
          }
          count(`apply:${outcome}`);
          break;
        }
        case "applyAgain": {
          const out = applyAgain(page, NOW);
          if (out.send.length > 0) {
            // 6.
            const resent = out.send.find((c) => c.kind === "outcome");
            assert.deepEqual(resent && resent.kind === "outcome" ? resent.op : null, frozen, `${at}: 6, a rebuilt plan was resent`);
            count("applyAgain");
          }
          page = out.page;
          send = out.send;
          break;
        }
        case "gone": {
          if (page.phase === "setup") break;
          const row = pick(r, ROWS);
          const { [row.tokenId]: _gone, ...tokens } = view.tokens;
          view = { ...view, tokens };
          page = markGone(page, true, (w) => view.tokens[w.tokenId] !== undefined);
          count("gone");
          break;
        }
        case "reload": {
          // 8.
          const restored = JSON.parse(JSON.stringify(page)) as Page;
          assert.deepEqual([...results(restored)], [...results(page)], `${at}: 8, a reload changed the results`);
          // 11: whatever is on its way after the reload is watched again, the DM's taps included, so its receipt settles it.
          for (const d of restored.dmRolls) if (d.state === "sending") assert.ok(waitingTags(restored).includes(d.tag), `${at}: 11, a reload left the DM's tap unwatched`);
          if (restored.dmRolls.some((d) => d.state === "sending")) count("reload:tap");
          page = restored;
          count("reload");
          break;
        }
        case "replace": {
          const out = replace(page, view.rolls);
          // 13.
          if (page.phase === "applying") {
            assert.equal(out.ok, false, `${at}: 13, a page Applying was replaced`);
            count("replace:refused");
            break;
          }
          assert.ok(out.ok);
          const open = openNow(page, view.rolls);
          const closed = out.send.flatMap((c) => (c.kind === "op" && c.op.t === "roll.close" ? c.op.rollIds : []));
          assert.equal(out.send.length, closed.length > 0 ? 1 : 0, `${at}: 13, replacing sent something else`);
          assert.deepEqual([...closed].sort(), [...open].sort(), `${at}: 13, replacing left a request open`);
          discarded = true;
          count("replace");
          break;
        }
        case "discard": {
          const cmds = discard(page, view.rolls);
          // 2.
          const open = openNow(page, view.rolls);
          if (page.phase !== "applying") {
            assert.ok(cmds.every((c) => c.kind === "op" && c.op.t === "roll.close"), `${at}: 2, discard sent something else`);
            const closed = cmds.flatMap((c) => (c.kind === "op" && c.op.t === "roll.close" ? c.op.rollIds : []));
            assert.deepEqual([...closed].sort(), [...open].sort(), `${at}: 2, discard closed the wrong requests`);
            discarded = true;
            count("discard");
          }
          break;
        }
      }

      // 4: settling, syncing and the rest never send.
      if (!["roll", "dmRoll", "again", "apply", "applyAgain"].includes(kind)) assert.deepEqual(send, [], `${at}: 4, ${kind} sent on its own`);
      // 11.
      if (page.phase === "rolled") {
        const waits = applyWaits(page, { ...DICE, view }, [{ amount: 9, type: "fire" }]);
        const needed = page.rolls.some((x) => x.state === "sending") || page.dmRolls.some((d) => d.state === "sending" && !page.states[d.holder]?.answer);
        if (waits === "Rolling…") assert.ok(needed || page.damage?.state === "sending", `${at}: 11, Apply waits on nothing it needs`);
        else assert.ok(!needed, `${at}: 11, Apply went on while a roll it needs is on its way`);
      }
      // 3.
      for (const c of send) {
        if (c.kind !== "dice") continue;
        for (const h of servedRolls.get(c.tag)?.holders ?? []) {
          const times = (rolledBy.get(h) ?? 0) + 1;
          rolledBy.set(h, times);
          assert.ok(times <= 1 + (allowedAgain.get(h) ?? 0), `${at}: 3, ${h} rolled ${times} times`);
        }
      }
      // 1: once a plan may have committed (taken or unknown), no other plan is ever sent.
      for (const c of send) {
        if (c.kind !== "outcome") continue;
        for (const p of mayHave) assert.equal(c.op.plan, p, `${at}: 1, a second plan was sent after ${p}`);
        applies++;
      }
      if (page.plan && (page.apply === "taken" || page.apply === "unknown")) mayHave.add(page.plan.plan);
      assert.ok(committedPlans.size <= 1, `${at}: 1, two plans committed`);
      // 5: the page judges what it has seen, so not while the DM is away from it.
      if (page.phase !== "setup" && !away) {
        const got = results(page);
        for (const row of page.rows) {
          if (oracle[row.holder]?.rolled && page.states[row.holder]?.status) continue;
          assert.equal(got.get(row.holder), expected(page, row, oracle), `${at}: 5, ${row.holder} reads ${got.get(row.holder)}`);
        }
      }
    }
    void applies;
  }
  for (const k of ["rollRefused", "settle:all", "settle:some", "settle:refused", "settle:unknown", "askTaken", "askRefused", "sync:typed", "sync:rolled", "sync:mark", "sync:reopen", "closedElsewhere", "dmRoll", "dmSettle", "together", "again", "apply", "apply:committed", "apply:refused", "apply:unknown", "apply:closes", "apply:refused:open", "sync:pressed", "applyAgain", "gone", "reload", "reload:tap", "discard", "replace", "replace:refused", "leave", "return", "away:reopen", "dmSettle:away", "dmRoll:again"]) {
    assert.ok((reached[k] ?? 0) > 0, `never reached ${k}`);
  }
});

test("Apply again resends the frozen plan only while it is younger than a pending op may be, 12 hours", () => {
  const made = parseInt("0192f0a86c1e", 16);
  const plan: OpOf<"actor.outcome"> = { t: "actor.outcome", plan: "0192f0a8-6c1e-7a4b-9c3d-000000000001", targets: [{ target: { tokenId: "g1" }, amount: 9 }] };
  const page = { ...newPage({ id: "p", sceneId: "s", source: { kind: "selection", tokenIds: ["g1"] }, test: { kind: "none" }, dc: null, secret: true, spell: false, switches: { dcShown: true, resultShown: true } }), phase: "applying", apply: "unknown", plan } as Page;
  assert.equal(mayApplyAgain(page, made + 11 * 60 * 60 * 1000), true);
  assert.deepEqual(applyAgain(page, made + 11 * 60 * 60 * 1000).send, [{ kind: "outcome", op: plan }]);
  assert.equal(mayApplyAgain(page, made + 12 * 60 * 60 * 1000), false);
  assert.deepEqual(applyAgain(page, made + 13 * 60 * 60 * 1000).send, []);
});

test("the server rolls carry the DC in the open only while players see it, and always in secret, the page judging totals itself", () => {
  const monsters = ROWS.filter((r) => ["m1", "m2", "m3"].some((id) => r.holder === `token:${id}`));
  assert.equal(monsters.length, 3);
  let n = 0;
  const tag = "0192f0a8-6c1e-7a4b-9c3d-2e1f0a9b8c7d";
  for (const secret of [true, false]) {
    for (const dcShown of [true, false]) {
      const page = newPage({ id: "p", sceneId: "s1", source: { kind: "selection", tokenIds: ["m1", "m2", "m3"] }, test: SAVE, dc: 14, secret, spell: false, switches: { dcShown, resultShown: true } });
      const step = roll(page, { rows: monsters, server: serverRolls(monsters), tag, requestIds: () => `0192f0a8-6c1e-7a4b-9c3d-${String(++n).padStart(12, "0")}`, openRequests: 0, taken: [], at: "2026-10-17T20:00:00.000Z" });
      const dice = step.send.find((c): c is Extract<Command, { kind: "dice" }> => c.kind === "dice");
      assert.ok(dice, `${secret}/${dcShown}: the monsters roll`);
      assert.equal(dice.to, secret ? "dm" : "all");
      assert.ok(dice.rolls.every((r) => r.save === "dex"), "each is a Dexterity save of its creature, so the server records a condition that fails it");
      assert.equal(dice.dc, secret || dcShown ? 14 : undefined, `secret ${secret}, players see the DC ${dcShown}`);
      const m1 = "token:m1";
      const again = rollAgain({ ...step.page, states: { ...step.page.states, [m1]: { ...stateOf(step.page, monsters[0]!), status: "notRolled" } } }, { holders: [m1], server: serverRolls(monsters), tag });
      const resent = again.send.find((c): c is Extract<Command, { kind: "dice" }> => c.kind === "dice");
      assert.equal(resent?.dc, secret || dcShown ? 14 : undefined, "Roll again follows the same rule");
    }
  }
});

/**
 * A player's ask for saves through the DM's page (docs/design/design-v1-player-save-spell.md
 * 3.3 and 8), over random orders: Open from the card (replacing a page that
 * holds rolls, or not), the roll and its requests, marks, Apply and its
 * answer taken, refused or lost, Apply again, Close the ask and its answer,
 * Close the ask again, Discard, the card's Dismiss, another DM's dismissal
 * or resolve, the player's Withdraw, an undo bringing the ask back, the log
 * pruned while the DM is away, a reconnect that loses every answer, and a
 * reload. The page reads the view after every step it is open for, as its
 * effect does. Invariants, after every step:
 *
 * A. An ask closes only through Apply, Close the ask, Dismiss or Withdraw
 *    (here or on another device): the page's own steps send a close or an
 *    outcome only from Apply, Apply again and Close the ask, and Discard
 *    sends only its requests' closes.
 * B. After Close the ask lands, neither the ask nor the page's requests remain.
 * C. A page never applies an ask that was resolved or whose end it cannot
 *    read: an outcome carries only the ask the page holds, never a blocked
 *    one, and once the page has read that its ask was resolved elsewhere, or
 *    cannot read its end, Apply and Close the ask send nothing.
 * D. An ask withdrawn or dismissed under the page leaves it, and no plan
 *    after carries it.
 * E. The card shows exactly while the ask is open and no live page holds it,
 *    and opening it with the caster's roll seeded never reads as rolls held.
 */
test("a player's ask through the DM's page keeps its invariants over 1,500 random sequences", () => {
  const reached: Record<string, number> = {};
  const count = (k: string) => (reached[k] = (reached[k] ?? 0) + 1);
  const ids = ["m1", "m2", "p1"];
  const rows = groupRows(DICE, ids, SAVE, false, new Map());
  let n = 0;
  const newId = () => `0192f0a8-6c1e-7a4b-9c3d-${String(++n).padStart(12, "0")}`;
  for (let seed = 1; seed <= 1_500; seed++) {
    const r = rng(seed);
    // The room: the one ask, open or not, its closing lines, and the requests the page opened.
    let ask: CastAsk | null = castAsk("k1", { caster: "p1", area: undefined, targets: ["m1", "m2"], ...(chance(r, 0.6) ? { damage: { tag: "r1", parts: 1 }, rolled: [{ formula: "9d6", total: 31, type: "fire" as const }] } : {}) });
    const theAsk = ask;
    let log: LogEntry[] = [];
    let line = 0;
    const end = (e: CastEnd) => {
      log = [...log, { id: `${++line}:0`, at: "", kind: "event", data: { type: "cast", castId: theAsk.id, tokenId: theAsk.caster, spell: theAsk.spell, end: e } }];
      ask = null;
    };
    let closedBy: "done" | "dismissed" | "withdrawn" | null = null;
    const openRequests = new Set<string>();
    let page: Page | null = null;
    let away = false;
    // What the page sent and has no answer for yet: outcomes by plan (their receipts survive a reload), and the close (whose answer does not).
    const outcomes = new Map<string, OpOf<"actor.outcome">>();
    let close: { castId: string } | null = null;
    const closedIds = new Set<string>();
    const openRolls = () => Object.fromEntries([...openRequests].map((id) => [id, {} as RollRequest]));
    let closeLanded = false;
    const damage = () => (page?.outcome.damage ? [{ amount: 9, type: "fire" as const }] : []);

    for (let step = 0; step < 30; step++) {
      const at = `ask seed ${seed} step ${step}`;
      const before: Page | null = page;
      const kind = pick(r, ["open", "open", "plain", "roll", "roll", "answer", "mark", "mark", "apply", "apply", "apply", "outcomeAnswer", "outcomeAnswer", "closeAnswer", "closeAnswer", "again", "discard", "dismissCard", "dismissElsewhere", "resolveElsewhere", "withdraw", "undo", "leave", "prune", "back", "reconnect", "reload"] as const);
      // The rarer events, so a page lives long enough to reach Apply and its answer.
      if (["discard", "plain", "reconnect", "reload"].includes(kind) && !chance(r, 0.35)) continue;
      let send: Command[] = [];
      let error: string | undefined;
      switch (kind) {
        case "open": {
          if (!ask || away || deskAsks({ [ask.id]: ask }, page && page.phase !== "applied" ? (page.cast?.ask.id ?? null) : null).length === 0) break;
          if (page && holdsWork(page)) {
            if (!chance(r, 0.5)) break;
            const out = replace(page, openRolls());
            if (!out.ok) break;
            send = out.send;
            count("open:replace");
          }
          const seeded = ask.rolled && ask.damage ? { tag: ask.damage.tag, state: "committed" as const, amounts: [ask.rolled[0]!.total], imported: true as const } : null;
          page = newPage({ id: newId(), sceneId: "s1", source: { kind: "selection", tokenIds: ids }, test: SAVE, dc: 12, secret: true, spell: true, switches: { dcShown: false, resultShown: true }, outcome: { damage: chance(r, 0.5) ? "9 fire" : "" }, cast: { ask, who: "Hero 1" }, ...(seeded ? { damage: seeded } : {}) });
          // E: a seeded roll is the caster's, not the page's.
          assert.equal(holdsWork(page), false, `${at}: E, a new page from an ask reads as holding rolls`);
          count(seeded ? "open:seeded" : "open");
          break;
        }
        case "plain": {
          // The DM's own group save, which the card's Open then asks to replace once it holds work.
          if (away || (page && page.phase !== "applied")) break;
          page = newPage({ id: newId(), sceneId: "s1", source: { kind: "selection", tokenIds: ids }, test: SAVE, dc: 12, secret: true, spell: false, switches: { dcShown: false, resultShown: true } });
          count("plain");
          break;
        }
        case "roll": {
          if (!page || page.phase !== "setup") break;
          const out = roll(page, { rows, server: serverRolls(rows), tag: newId(), requestIds: newId, openRequests: openRequests.size, taken: [], at: "2026-10-17T20:00:00.000Z" });
          page = out.page;
          send = out.send;
          count("roll");
          break;
        }
        case "answer": {
          const sending = page?.requests.filter((q) => q.state === "sending") ?? [];
          if (!page || sending.length === 0) break;
          const q = pick(r, sending);
          page = askAnswered(page, q.rollId, { ok: true });
          // The room takes a page's ops in their order, so an ask whose close went out after it is open for a moment alone.
          if (!closedIds.has(q.rollId)) openRequests.add(q.rollId);
          break;
        }
        case "mark": {
          if (!page || page.phase !== "rolled") break;
          for (const row of rows) page = mark(page, row.holder, chance(r, 0.5) ? "pass" : "fail");
          break;
        }
        case "apply": {
          if (!page || away) break;
          // Most often the DM marks what is left, then applies.
          if (page.phase === "rolled" && chance(r, 0.7)) for (const row of rows) page = mark(page, row.holder, chance(r, 0.5) ? "pass" : "fail");
          const plan = buildPlan(page, { ...DICE }, damage(), { plan: newId(), newId });
          const out: Step = plan ? apply(page, plan, openRolls()) : closeTheAsk(page, openRolls());
          if (out.error) error = out.error;
          page = out.page;
          send = out.send;
          if (send.length > 0) count(plan ? "apply" : "closeTheAsk");
          break;
        }
        case "again": {
          if (!page || away) break;
          const closing = page.cast?.closing !== undefined;
          const out: Step = closing ? closeTheAsk(page, openRolls()) : applyAgain(page, NOW);
          page = out.page;
          send = out.send;
          if (send.length > 0) count(closing ? "closeAgain" : "applyAgain");
          break;
        }
        case "outcomeAnswer": {
          const [planId, op] = [...outcomes.entries()][0] ?? [];
          if (!planId || !op) break;
          outcomes.delete(planId);
          const taken = op.cast === undefined || (ask !== null && ask.id === op.cast);
          if (taken && op.cast !== undefined) {
            end("done");
            closedBy = "done";
          }
          if (taken) for (const id of op.closes ?? []) openRequests.delete(id);
          const lost = chance(r, 0.25);
          if (page && !away) page = settleTag(page, planId, lost ? { state: "unknown" } : taken ? { state: "committed", lines: [] } : { state: "refused", says: "The ask was closed meanwhile.", message: ASK_CLOSED }, key);
          count(lost ? "outcome:unknown" : taken ? "outcome:taken" : "outcome:refused");
          break;
        }
        case "closeAnswer": {
          if (!close) break;
          const taken = ask !== null && ask.id === close.castId;
          if (taken) {
            end("done");
            closedBy = "done";
            closeLanded = true;
          }
          close = null;
          const lost = chance(r, 0.25);
          if (page) page = closeSettled(page, lost ? { state: "unknown" } : taken ? { state: "taken" } : { state: "refused", says: "The ask was closed meanwhile.", message: ASK_CLOSED });
          count(lost ? "close:unknown" : taken ? "close:taken" : "close:refused");
          break;
        }
        case "discard": {
          if (!page || page.phase === "applying") break;
          send = discard(page, openRolls());
          page = null;
          count("discard");
          break;
        }
        case "dismissCard": {
          // Only a card shows Dismiss, and the page that holds the ask hides its card.
          if (!ask || (page && page.phase !== "applied" && page.cast?.ask.id === ask.id) || !chance(r, 0.15)) break;
          end("dismissed");
          closedBy = "dismissed";
          count("dismissCard");
          break;
        }
        case "dismissElsewhere":
        case "resolveElsewhere":
        case "withdraw": {
          // Less often than the page's own steps, so an ask lives long enough to reach Apply.
          if (!ask || !chance(r, 0.12)) break;
          const e = kind === "dismissElsewhere" ? "dismissed" : kind === "resolveElsewhere" ? "done" : "withdrawn";
          end(e);
          closedBy = e;
          count(kind);
          break;
        }
        case "undo": {
          // The DM's undo of an outcome that closed it brings the ask back, its closing line kept.
          if (ask || closedBy !== "done") break;
          ask = theAsk;
          closedBy = null;
          closeLanded = false;
          count("undo");
          break;
        }
        case "leave":
          away = true;
          break;
        case "prune": {
          if (!away) break;
          log = [];
          count("prune");
          break;
        }
        case "back":
          away = false;
          break;
        case "reconnect": {
          // Every answer on its way is lost, after the server took or refused it.
          for (const [planId, op] of outcomes) {
            if (op.cast !== undefined && ask?.id === op.cast) {
              end("done");
              closedBy = "done";
            }
            if (page && !away) page = settleTag(page, planId, { state: "unknown" }, key);
          }
          outcomes.clear();
          if (close) {
            if (ask?.id === close.castId && chance(r, 0.5)) {
              end("done");
              closedBy = "done";
              closeLanded = true;
            }
            close = null;
            if (page) page = closeSettled(page, { state: "unknown" });
          }
          count("reconnect");
          break;
        }
        case "reload": {
          if (!page) break;
          if (close && ask?.id === close.castId && chance(r, 0.5)) {
            end("done");
            closedBy = "done";
            closeLanded = true;
          }
          close = null;
          page = restoredPage(JSON.parse(JSON.stringify(page)) as Page);
          count("reload");
          break;
        }
      }

      // A: who sends what.
      const closes = send.filter((c) => c.kind === "op" && c.op.t === "cast.close");
      const sentOutcomes = send.filter((c): c is Extract<Command, { kind: "outcome" }> => c.kind === "outcome");
      if (kind !== "apply" && kind !== "again") {
        assert.deepEqual(closes, [], `${at}: A, ${kind} closed the ask`);
        assert.deepEqual(sentOutcomes, [], `${at}: A, ${kind} applied`);
      }
      if (kind === "discard" || kind === "open") assert.ok(send.every((c) => c.kind === "op" && c.op.t === "roll.close"), `${at}: A, ${kind} sent more than closes of its requests`);
      for (const c of closes) assert.ok(c.kind === "op" && c.op.t === "cast.close" && c.op.end === "done", `${at}: A, the page closes an ask only as done`);
      // C: an outcome carries only the ask the page held, and never a blocked one.
      for (const c of sentOutcomes) {
        assert.equal(c.op.cast, before?.cast?.ask.id, `${at}: C, the outcome named another ask than the page's`);
        assert.equal(before?.cast?.blocked, undefined, `${at}: C, an outcome went for a blocked ask`);
      }
      if (before?.cast?.blocked) assert.equal(closes.length + sentOutcomes.length, 0, `${at}: C, a blocked page sent`);
      if (kind === "apply" && before?.cast?.blocked && send.length === 0) count("blockedApply");
      void error;

      // The room takes what was sent.
      for (const c of send) {
        if (c.kind === "op" && c.op.t === "roll.close") for (const id of c.op.rollIds) (openRequests.delete(id), closedIds.add(id));
        if (c.kind === "op" && c.op.t === "cast.close") close = { castId: c.op.castId };
        if (c.kind === "outcome") outcomes.set(c.op.plan, c.op);
      }

      // The page reads the view, as its effect does while it is open.
      if (page && !away) {
        const was = page;
        page = castSeen(page, ask ? { present: true } : { present: false, end: castEndOf(log, theAsk.id) });
        // D.
        if (was.cast && !ask && (closedBy === "withdrawn" || closedBy === "dismissed") && log.length > 0 && was.phase !== "applied" && !(was.phase === "applying" && (was.cast.closing === undefined || was.apply === "sending"))) {
          assert.equal(page.cast, undefined, `${at}: D, a ${closedBy} ask stayed on the page`);
          count(`seen:${closedBy}`);
        }
        // C: an ask resolved elsewhere, or an end lost from the log, stops the page.
        if (was.cast && !ask && (was.phase === "setup" || was.phase === "rolled") && (closedBy === "done" || log.length === 0) && !closeLanded) {
          assert.ok(page.cast?.blocked, `${at}: C, an ask closed elsewhere left Apply free`);
          count(log.length === 0 ? "seen:unread" : "seen:resolved");
        }
        if (page.cast?.blocked) assert.equal(ask, null, `${at}: C, an open ask read as closed`);
      }
      // D: no plan after carries an ask the page let go.
      if (page && !page.cast && page.plan && page.apply === "sending") assert.equal(page.plan.cast, undefined, `${at}: D, a plan carried an ask the page let go`);

      // B: after Close the ask lands, no ask and no request of the page's remains.
      if (closeLanded && page?.phase === "applied" && page.plan === null && page.cast) {
        assert.equal(ask, null, `${at}: B, the ask stayed after Close the ask`);
        assert.equal(openRequests.size, 0, `${at}: B, a request stayed open after Close the ask`);
        count("closed");
      }
      // E: the card.
      const held: string | null = page && page.phase !== "applied" ? (page.cast?.ask.id ?? null) : null;
      const cards: CastAsk[] = ask ? deskAsks({ [ask.id]: ask }, held) : [];
      assert.equal(cards.length, ask && held !== ask.id ? 1 : 0, `${at}: E, the card`);
    }
  }
  for (const k of ["open", "open:seeded", "open:replace", "roll", "apply", "closeTheAsk", "closeAgain", "applyAgain", "outcome:taken", "outcome:refused", "outcome:unknown", "close:taken", "close:refused", "close:unknown", "discard", "dismissCard", "dismissElsewhere", "resolveElsewhere", "withdraw", "undo", "prune", "reconnect", "reload", "seen:withdrawn", "seen:dismissed", "seen:resolved", "seen:unread", "closed", "blockedApply"]) {
    assert.ok((reached[k] ?? 0) > 0, `never reached ${k}`);
  }
});
