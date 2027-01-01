import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type FocusEvent, type ReactNode } from "react";
import { bonusFor, type D20Test } from "#shared/dice/bonus.ts";
import type { AdvantageSource } from "#shared/dice/formula.ts";
import { uuidv7 } from "#shared/ids.ts";
import { ABILITY_KEYS, CONDITION_KEYS, SKILL_KEYS, type AbilityKey, type ConditionKey, type Effect, type RoomState, type SkillKey, type Token } from "#shared/model.ts";
import type { ActorTarget, OpOf } from "#shared/protocol.ts";
import { DAMAGE_TYPES, damageTypeName, type DamageType } from "#shared/rules/damage.ts";
import type { Proficiency } from "#shared/rules/proficiency.ts";
import { ABILITY_NAMES, SKILLS } from "#shared/rules/skills.ts";
import { effectName } from "#shared/logText.ts";
import { DamageSummary } from "../DamageSummary.tsx";
import { damageSummary, type DamageSummaryLines } from "../damageSummaryLines.ts";
import { Held } from "../../../components/Held.tsx";
import { aboutOf, Act, ActionRow, Add, ChooseLong, ChooseOne, FillIn, Fold, Foot, Go, Leave, Line, Main, Open, Pill, Remove, RemoveStep, Step, TickBox, TurnOn, TypeAlone } from "../../../components/kinds/index.ts";
import { Menu } from "../../../components/Menu.tsx";
import { Notice } from "../../../components/Notice.tsx";
import { Popover, usePopover } from "../../../components/Popover.tsx";
import { ProficiencyLabel } from "../../../components/ProficiencyMark.tsx";
import { useBoardFontEpoch } from "../../../canvas/boardFont.ts";
import { measureWords } from "../../../canvas/measureText.ts";
import { theme } from "../../../lib/theme.ts";
import { SHOWS_ATTR } from "../../../lib/doubleTap.ts";
import { handFocusNow } from "../../../lib/handFocus.ts";
import { INPUT_ATTR } from "../../../lib/inputModality.ts";
import { useScoped } from "../../../state/scope.ts";
import { useRoomActions, useRoomStore, useRoomView } from "../../../state/view.ts";
import { useRollModeMenu } from "../useRollModeMenu.tsx";
import { rollModeTo, resolveRollMode, type RollModeOverride, type RollModeCapability } from "../rollMode.ts";
import { usePanelHeader } from "../../panels.ts";
import { EffectPicker } from "../../tokens/EffectsSection.tsx";
import { SaveEndsFields, type SaveEndsForm } from "../../tokens/SaveEndsFields.tsx";
import { FieldRow, Note, NumberField } from "../../tokens/ui.tsx";
import { limitedUses } from "#shared/dice/uses.ts";
import { actorOf } from "../../combat/logic.ts";
import { creatureBlock, creatureProficiency, creatureRolls } from "../creature.ts";
import { creatureKey, holderTarget, markOnRoll, rechargeUseOf, signedText, targetRef, spendsFor } from "../options.ts";
import { presetFor } from "../presets.ts";
import { marksTest } from "../proficiencyPresentation.ts";
import { useRollSender } from "../send.ts";
import { useDicePanel, useRollPresses, type PanelRoll } from "../useDicePanel.ts";
import { useDiceView } from "../useDiceView.ts";
import { applySlot } from "../apply.ts";
import { askFor, askOutcome, choicesOf, damagedBy, damageRollKey, type SaveAsk } from "./landings.ts";
import { viewportBound } from "../../sound/music/parts.tsx";
import { SrdLoadFailed } from "../../monsters/SrdLoadFailed.tsx";
import { useReceipt, type ReceiptState } from "../useReceipt.ts";
import { useRollBlocked } from "../useRollOption.ts";
import { d20Text, informativeRollMode, RollResultLine, knownOrTyped, parseBonus, requestRollSource } from "../../rolls/card.ts";
import { lowestFirst, readRecentDcs, rememberSaveDc } from "../../rolls/logic.ts";
import { RecentDcs } from "../../rolls/RecentDcs.tsx";
import {
  pickWay,
  planResealed,
  applyAgain,
  castEndOf,
  castSeen,
  closeSettled,
  chooseForAll,
  closeTheAsk,
  mayApplyAgain,
  askAnswered,
  damageSent,
  discard,
  dmRoll,
  dmRollSettled,
  mark,
  holdsPageScene,
  markGone,
  rowPresent,
  results,
  roll,
  rollAgain,
  rollWords,
  setAmount,
  setDc,
  setupRows,
  followSelection,
  settleTag,
  publicName,
  sourceIds,
  stateOf,
  syncRequests,
  typeTotal,
  waitingTags,
  withState,
  type Command,
  type Settled,
  type Page,
  type ServerRoll,
  type Step as SaveStep,
} from "./chain.ts";
import { parseParts } from "./outcome.ts";
import { amountsOf, applyWaits, applyWords, ASK_REFUSED, askNow, asPressed, awayWords, buildPlan, damageTo, didWords, nobodyWords, NOTHING_TO_APPLY, openSaveState, pageBound, rowOutcome, rowWords, seated, SETTLE_WORDS } from "./plan.ts";
import { countWords, creatureCount, distinctCreatures, d20Of, listRows, listWay, neverRolled, rowBonus, type GroupTest, type HeldRow, type ListWay, type Mark, type RowBase, type RowState, type Way } from "./rows.ts";
import { useGroupSave, useGroupSaveStore } from "./store.ts";
import { actionFill, areaFill, casterActions } from "./fills.ts";
import { castFill } from "../cast/castStart.ts";
import { sentAny } from "./start.ts";
import { parseDamageOverride } from "./damageInput.ts";
import { Loading } from "../../../components/Loading.tsx";
import { useArmed } from "../../../components/useArmed.ts";
import { saveRechargeSpendSchema } from "#shared/saveOutcomeContract.ts";
import { LIMITS, serializedBytes } from "#shared/limits.ts";
import { noticeWords, prepareSave, reconcileSave, resumeSaveEdits, saveEditable, startedOver, SAVE_MEMORY_ONLY, OUTCOME_UNAVAILABLE, type SaveHistory, type SaveSession } from "./reopen.ts";
import { authorityOf, knownSaveHistory, serverTime } from "./lifecycle.ts";
import { askAgain, refusedAsk, rerollSaves } from "./reroll.ts";
import { useLabels } from "../../../state/labels.ts";
import { cutText } from "#shared/storable.ts";

export function RowDamageField(props: { name: string; value: number | string | undefined; computed: number | null; summary?: DamageSummaryLines; onChange(value: string | null): void }) {
  const errorId = useId();
  const parsed = props.value === undefined ? null : parseDamageOverride(props.value);
  const error = parsed?.ok === false ? parsed.error : null;
  return (
    <div style={{ display: "grid", gap: theme.space(1), minWidth: 0 }}>
      <div style={{ display: "flex", flexWrap: "wrap", gap: theme.space(1), alignItems: "center" }}>
        <div style={{ flex: "1 1 160px", width: 160, minWidth: 0 }}>
          <TypeAlone aria-label={`${props.name}'s damage`} inputMode="text" value={props.value ?? ""} placeholder={props.computed === null ? "10 fire" : `${props.computed} or 10 fire`} autoComplete="off" error={error !== null} aria-describedby={error ? errorId : undefined} onChange={(e) => props.onChange(e.target.value)} />
        </div>
        {props.value !== undefined ? <Act onClick={() => props.onChange(null)}>{props.computed === null ? "Clear override" : `Back to ${props.computed}`}</Act> : null}
      </div>
      {!error && (props.summary || parsed?.ok) ? <DamageSummary summary={props.summary ?? damageSummary(parsed?.ok ? parsed.parts ?? [{ amount: parsed.amount }] : [])} /> : null}
      {error ? <span id={errorId} role="status" style={{ fontSize: theme.font.small, color: theme.color.dangerText }}>{error}</span> : null}
    </div>
  );
}

/**
 * The group save (docs/design/design-v1-roll-options.md 5): rows rolled by the
 * server, asked, typed or failing outright, pass or fail against the DC,
 * then the outcome, each row overridable, and one Apply the server applies
 * as one op and one undo. A page of the Dice panel or of the Areas panel,
 * on the DM's device only. All its rules are chain.ts, rows.ts, outcome.ts
 * and plan.ts: this sends what they return and shows what they hold.
 */

const WAY_WORDS: Record<Way, string> = { fails: "Fails", ask: "Ask", server: "Server", type: "Type" };
/** The choice over the list, "Monsters roll" (rows.ts listRows). */
const LIST_WAYS: { value: ListWay; label: string }[] = [
  { value: "server", label: WAY_WORDS.server },
  { value: "type", label: WAY_WORDS.type },
];

/** The bonus the DM types for a row with no stat block that rolls on the server (rows.ts rowBonus). */
function RowBonusField(props: { name: string; value: number | undefined; onChange(bonus: number | undefined): void }) {
  // The field starts as the DM would type it, with a keyboard's hyphen, as every typed bonus reads.
  const [text, setText] = useState(props.value === undefined ? "" : props.value < 0 ? `${props.value}` : `+${props.value}`);
  const typed = parseBonus(text);
  return (
    <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: theme.space(1) }}>
      <div style={{ width: 64, flex: "none" }}>
        <TypeAlone
          aria-label={`Bonus for ${props.name}`}
          data-number=""
          value={text}
          placeholder="+0"
          enterKeyHint="done"
          autoComplete="off"
          maxLength={3}
          error={typed?.ok === false}
          onChange={(e) => {
            setText(e.target.value);
            const next = parseBonus(e.target.value);
            props.onChange(next?.ok ? next.bonus : undefined);
          }}
        />
      </div>
      <span style={{ fontSize: theme.font.small, color: typed?.ok === false ? theme.color.dangerText : theme.color.textMuted }}>{typed?.ok === false ? typed.error : "No stat block: type its bonus."}</span>
    </div>
  );
}

/**
 * What stands beside a creature's name before the roll: its bonus, and its
 * way where the choice over the list does not say it. `list` is that choice,
 * or null for a row it does not answer for.
 */
export function setupWords(row: Pick<RowBase, "bonus">, s: Pick<RowState, "way" | "mark" | "typedBonus">, list: Way | null): string {
  const bonus = row.bonus !== null ? signedText(row.bonus) : s.way !== "server" ? null : s.typedBonus !== undefined ? d20Text(s.typedBonus) : "d20";
  // A creature that takes no part rolls no way.
  const own = s.way !== list && s.mark !== "skip" ? WAY_WORDS[s.way] : null;
  return [bonus, own].filter((words) => words !== null).join(", ");
}

/** The server way's words: "Server +5", and for a creature with no stat block "Server d20", then "Server d20+3" once a bonus is typed. */
function serverWords(row: RowBase, s: RowState): string {
  if (row.bonus !== null) return `Server ${signedText(row.bonus)}`;
  return s.typedBonus !== undefined ? `Server ${d20Text(s.typedBonus)}` : "Server d20";
}
const MARKS: readonly { value: Mark; label: string }[] = [
  { value: "fail", label: "Fail" },
  { value: "pass", label: "Pass" },
  { value: "skip", label: "Skip" },
];

/**
 * The setup's roll button once its Damage field holds dice, so one press
 * rolls both (docs/design/design-v1-qol.md 3, Q8): "Roll 3 saves and damage", and where
 * the saves' words already join two parts, "Roll 3 saves, ask 2 players
 * and roll damage".
 */
export function withDamageWords(saves: string): string {
  const parts = saves.split(" and ");
  if (parts.length === 1 && saves.startsWith("Roll ")) return `${saves} and damage`;
  return `${parts.join(", ")} and roll damage`;
}

/** The page's title: "Fireball's save", "Dexterity save for 6". The tokens turn a setup's source into creatures, since a page keeps no rows until its roll. */
export function pageTitle(page: Pick<Page, "fill" | "test" | "rows" | "source">, tokens: Readonly<Record<string, Token | undefined>> = {}): string {
  if (page.fill) return page.test.kind === "none" ? page.fill.name : `${page.fill.name}'s ${page.test.kind}`;
  const n = page.rows.length || distinctCreatures(page.source.tokenIds ?? [], tokens);
  if (page.test.kind === "none") return `Damage for ${n}`;
  const what = page.test.kind === "save" ? `${ABILITY_NAMES[page.test.ability]} save` : page.test.skill ? `${SKILLS[page.test.skill].name} check` : `${ABILITY_NAMES[page.test.ability]} check`;
  return `${what} for ${n}`;
}

/**
 * What Discard asks: "Discard the Dexterity save for 6?", and with no
 * "the" before a name, "Discard Fireball's save?", since a filled page's
 * title already names whose save it is. An unfilled damage page reads
 * "Discard the damage for 3?".
 */
export function discardQuestion(page: Pick<Page, "fill" | "test" | "rows" | "source">, tokens: Readonly<Record<string, Token | undefined>> = {}): string {
  if (page.fill) return `Discard ${pageTitle(page, tokens)}?`;
  // Only "Damage for 3" starts with a common word. The ability and skill names of the other titles stay capitalized.
  const title = pageTitle(page, tokens);
  return `Discard the ${page.test.kind === "none" ? title.charAt(0).toLowerCase() + title.slice(1) : title}?`;
}

/** What that question is about: which group save, what it tests and who makes it. A roll that lands meanwhile makes it no other. */
export function discardAbout(page: Pick<Page, "source" | "test" | "rows">): string {
  return aboutOf(page.source, page.test, page.rows.map((row) => row.holder).sort());
}

export function GroupSave(props: { parent: "Dice" | "Areas"; onBack(): void; areaIds?: (templateId: string) => string[] }) {
  const store = useGroupSaveStore();
  const page = useGroupSave((s) => s.page);
  if (!page) return null;
  return <GroupSavePage page={page} parent={props.parent} onBack={props.onBack} set={(p) => store.setState({ page: p })} {...(props.areaIds ? { areaIds: props.areaIds } : {})} />;
}

/** The bonus a creature adds to `test` by its numbers of now, or null with none known. */
function knownBonus(rolls: ReturnType<typeof creatureRolls>, test: D20Test): number | null {
  return rolls?.numbers ? bonusFor(rolls.numbers, test) : null;
}

function GroupSavePage(props: { page: Page; parent: "Dice" | "Areas"; onBack(): void; set(page: Page | null): void; areaIds?: (templateId: string) => string[] }) {
  const labels = useLabels();
  const { page, set } = props;
  const groupStore = useGroupSaveStore();
  const roomStore = useRoomStore();
  const reopen = useGroupSave(s => s.reopen);
  const history = useRoomView((s) => s.history?.summary);
  const lastHistory = useRef<SaveHistory | undefined>(undefined);
  const knownHistory = knownSaveHistory(lastHistory.current, history);
  lastHistory.current = knownHistory;
  const notice = noticeWords(reopen, knownHistory);
  const confirmedRoom = () => roomStore.getState().you?.role === "dm" ? roomStore.getState().confirmed as RoomState | null | undefined : null;
  const currentSession = (): SaveSession => ({ page: groupStore.getState().page ?? pageRef.current, reopen: groupStore.getState().reopen });
  const roomId = useRoomView((s) => s.roomId);
  const viewing = useRoomView((s) => s.sceneId);
  const view = useRoomView((s) => s.view);
  // The DM projection contains complete actors. Never substitute the predicted view here.
  const confirmedView = useRoomView((s) => s.you?.role === "dm" ? s.confirmed as RoomState | null | undefined : null);
  const me = useRoomView((s) => s.you?.memberId ?? "");
  const actions = useRoomActions();
  const panel = useDicePanel();
  const presses = useRollPresses();
  const sender = useRollSender();
  const blocked = useRollBlocked();
  /** Why the last press did nothing, the page it was pressed on, and the row whose own button it was. */
  const [refused, setRefused] = useState<{ words: string; about: string; holder?: string | undefined } | null>(null);
  const applies = useScoped(applySlot);
  // What the last Apply said of creatures the damage roll already landed on.
  const [asked, setAsked] = useState<SaveAsk | null>(null);
  // This component outlives its page, so neither question goes on to the next one's.
  const [confirmDiscard, setConfirmDiscard] = useArmed(page.id);
  const [confirmStartOver, setConfirmStartOver] = useArmed(page.id);
  const startOverStep = useRef<HTMLDivElement>(null);
  // The question comes at the page's end, under its foot, which would take a press meant for the red answer. The page's scroll padding holds it clear of the foot (kinds/ActionRow.tsx Foot).
  useEffect(() => {
    if (confirmStartOver) void startOverStep.current?.scrollIntoView({ block: "nearest" });
  }, [confirmStartOver]);
  /*
   * Roll, Apply and Start over go as their step is done, and the keyboard's
   * focus would fall to the page with them (LP117-8). It goes to what
   * follows: the creatures, never a button whose Enter would change them,
   * and Done once the save applied. After a tap the page stays where it is
   * scrolled.
   */
  /** What last had the focus where they stand, a button's menu included. */
  const stepButton = useRef<Element | null>(null);
  const keepButton = (e: FocusEvent<HTMLElement>) => void (stepButton.current = e.target);
  const creaturesBox = useRef<HTMLDivElement>(null);
  const stepBox = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const pressed = stepButton.current;
    if (!pressed || pressed.isConnected) return;
    stepButton.current = null;
    const next = page.phase === "applied" ? stepBox.current?.querySelector<HTMLElement>('[data-kind="leave"]') : creaturesBox.current;
    const preventScroll = document.documentElement.getAttribute(INPUT_ATTR) === "pointer";
    if (next) handFocusNow({ isConnected: true, querySelector: () => null, focus: () => next.focus({ preventScroll }) }, pressed, [":scope"]);
  }, [page.id, page.phase]);
  const [seenOpen, setSeenOpen] = useState(false);
  const [picking, setPicking] = useState(false);
  const [outcomeOpen, setOutcomeOpen] = useState(page.phase === "setup");
  /*
   * The recent save DCs, read once as each page opens so a chip never moves
   * under the DM's finger (docs/design/design-v1-qol.md 3, Q9). Per page, not
   * per mount: a Dice panel that stays drawn opens the next page in this one,
   * which must offer the DC the last page just rolled (LP32-B-DC-1).
   */
  const recentDcs = useMemo(() => readRecentDcs(roomId), [roomId, page.id]);
  const pageRef = useRef(page);
  pageRef.current = page;
  const update = (next: Page) => {
    const active = groupStore.getState().page;
    if (!active || active.id !== next.id) return;
    const prev = active;
    // A roll belongs to the parts it rolled: new parts drop it, so its amounts never land on parts it did not roll.
    const checked = next.outcome.damage !== prev.outcome.damage && next.damage !== null && next.damage === prev.damage ? { ...next, damage: null } : next;
    pageRef.current = checked;
    set(checked);
  };

  const editableNow = () => {
    const current = currentSession();
    if (roomStore.getState().connection !== "open" || current.page.phase === "applying" || current.page.phase === "applied") return false;
    return current.reopen?.tracking || current.reopen?.check ? saveEditable(current, authorityOf(roomStore.getState(), current.page)) : true;
  };
  /** The page with what the DM set on it, which another start asks before it throws away (start.ts holdsWork). */
  const setByDm = (next: Page) => update(next.touched ? next : { ...next, touched: true });
  const edit = (next: Page) => { if (editableNow()) setByDm(next); };
  // A row's own edits (its total, mark and switches) send nothing, so a dropped connection or another scene on screen does not
  // stop them: a total typed and left as the connection drops still reaches Apply. A save that has applied, or whose outcome
  // cannot be checked, keeps them out as it keeps every edit.
  const editRow = (next: Page) => {
    const current = currentSession();
    if (current.page.phase === "applying" || current.page.phase === "applied" || current.reopen?.check === "unavailable" || current.reopen?.check === "applied") return;
    setByDm(next);
  };
  const lifecycleLocked = !!reopen?.check && reopen.check !== "undone";
  // An Apply the queue has let go of with no answer, and whose status cannot be checked, can only be left (D-261031-141).
  const queued = useRoomView((s) => s.pending?.some((pending) => pending.op.t === "actor.outcome" && pending.op.plan === page.plan?.plan) ?? false);
  const stranded = page.phase === "applying" && reopen?.check === "unavailable" && !queued;
  const frozen = page.phase === "applying" || page.phase === "applied" || lifecycleLocked || blocked !== null;

  const selected = useRoomView((s) => s.local.selectedIds);
  const fromSource = sourceIds(page.source, selected, props.areaIds);
  // The picks go into the page, and so into the draft, as the selection changes.
  useEffect(() => {
    const next = followSelection(pageRef.current, selected);
    if (next !== pageRef.current) update(next);
  }, [selected.join(","), page.phase]); // eslint-disable-line react-hooks/exhaustive-deps
  // A reopened page keeps the creatures its Apply named, each by the creature it was then, so a token that now stands for
  // another creature never takes its outcome. Start over is the way to change the DM's own picks, as it is to change the test.
  const reopened = reopen?.tracking !== undefined;
  const ids = page.phase === "setup" && !reopened ? fromSource : (view ? seated(page, view) : page).rows.map((r) => r.tokenId);
  const creatures = useMemo<ActorTarget[]>(() => ids.map((tokenId) => ({ tokenId })), [ids.join(",")]); // eslint-disable-line react-hooks/exhaustive-deps
  const { dice, loading, failed } = useDiceView(creatures);
  // Apply reads the recharge a fill came from in its creature's block, which loads with the page too, as after a reload (rechargeSpend). The SRD's blocks are one store, so `dice` reads them once loaded.
  const rechargeHolder = page.fill?.recharge?.holder;
  const casters = useMemo(() => {
    const caster = rechargeHolder ? holderTarget(rechargeHolder) : null;
    return caster ? [caster] : [];
  }, [rechargeHolder]);
  useDiceView(casters);
  const listing = dice && page.phase === "setup" && !reopened ? { ...page, rows: setupRows(dice, page, fromSource, labels) } : page;
  const rolling = d20Of(page.test, page.spell);
  // A bonus can change after the page first rolled, as when a character levels up. A new roll takes the one of now (serverRolls), so the row's words and buttons do too (US-16). While its own numbers are not here to read, a row keeps the one it had, and no row waits for another's (US-19). An applied one keeps its own for good.
  const rows = (view ? seated(listing, view) : listing).rows.map((row) => {
    if (!dice || !rolling || !view?.tokens[row.tokenId] || page.phase === "applying" || page.phase === "applied") return row;
    const own = creatureRolls(dice, row.target);
    if (own === null && loading) return row;
    const bonus = knownBonus(own, rolling);
    return bonus === row.bonus ? row : { ...row, bonus };
  });
  const tooMany = rows.length > 100;
  const shown: Page = page.phase === "setup" ? { ...page, rows } : page;
  const pageTest = rolling;
  const key = (t: { tokenId?: string; characterId?: string }) => (view ? creatureKey(view, t) : "");

  // Answers come from the requests in the view (5.3), and creatures that left are marked gone, after the roll. A reopened No save page is in setup and keeps its rows too.
  useEffect(() => {
    if (!confirmedView || (page.phase === "setup" && !reopened)) return;
    let next = syncRequests(pageRef.current, confirmedView.rolls, t => creatureKey(confirmedView, t));
    next = markGone(next, holdsPageScene(confirmedView, viewing, page), (row) => rowPresent(next, confirmedView, row));
    next = seated(next, confirmedView);
    if (next !== pageRef.current) update(next);
  }, [confirmedView?.rolls, confirmedView?.tokens, viewing, page.phase, page.rolls, reopened]); // eslint-disable-line react-hooks/exhaustive-deps

  // A player's ask the page holds, as the view holds it (docs/design/design-v1-player-save-spell.md 3.3): its end, read from its closing line, frees or stops Apply.
  useEffect(() => {
    const cast = pageRef.current.cast;
    if (!confirmedView || !cast) return;
    const id = cast.ask.id;
    const next = castSeen(pageRef.current, confirmedView.casts[id] ? { present: true } : { present: false, end: castEndOf(confirmedView.log, id) });
    if (next !== pageRef.current) update(next);
  }, [confirmedView?.casts, confirmedView?.log, page.phase, page.apply, page.cast?.ask.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const title = pageTitle(shown, view?.tokens);
  usePanelHeader({ title, parent: props.parent, onBack: props.onBack });
  const rollNowRef = useRef<() => void>(() => undefined);
  // A quick tap waits for the stat blocks, so a monster whose bonus is still loading is never left to be typed.
  const ready = view !== null && dice !== null && rows.length > 0 && !loading;
  useEffect(() => {
    if (ready && page.phase === "setup" && page.rollNow) rollNowRef.current();
  }, [ready, page.phase, page.rollNow]);
  if (!view || !dice) return <Note>Loading the creatures…</Note>;

  const offScene = !holdsPageScene(view, viewing, page) || !view.scenes[page.sceneId];
  const sceneName = view.scenes[page.sceneId]?.name ?? "another scene";
  const fillType = page.fill?.damageType;
  const amounts = amountsOf(shown, fillType);
  const outcomes = new Map(rows.map((r) => [r.holder, rowOutcome(shown, r, dice, amounts)]));
  const outcomeList = [...outcomes.values()];
  // Whom the page reaches where they stand now: the counts, the rolls and the plan take these alone.
  const away: ReadonlySet<string> = new Set(rows.filter((r) => outcomes.get(r.holder)!.away !== null).map((r) => r.holder));
  // A creature deleted since the Apply still took what it took, and "Applied to 2" counts it.
  const applied = page.phase === "applying" || page.phase === "applied";
  const reached = rows.filter((r) => !away.has(r.holder) && (applied || !stateOf(shown, r).gone));
  const count = countWords(reached.filter((r) => stateOf(shown, r).mark !== "skip").map((r) => outcomes.get(r.holder)!.result));
  const conditions = page.outcome.conditions as ConditionKey[];
  const bound = pageBound(shown, rows);
  const parsedParts = page.outcome.damage.trim() ? parseParts(page.outcome.damage, fillType) : null;

  /** All that can mend what a press was refused for: the page's choices, its creatures as they stand and the room's open requests. A refused quick roll drops `rollNow` alone, which mends nothing. */
  const pressedOn = ({ rollNow: _once, ...held }: Page) => JSON.stringify([held, rows, Object.keys(view.rolls)]);
  const setError = (words: string | null, holder?: string) => setRefused(words === null ? null : { words, about: pressedOn(pageRef.current), holder });
  const error = refused !== null && refused.about === pressedOn(page) ? refused : null;
  // The words go for good, since a change back is no press.
  if (refused !== null && error === null) setRefused(null);

  /** Takes a step of the page and sends its commands. True when something went. `holder` is the row whose own button it was, which then says why it was refused. */
  const run = (step: SaveStep, holder?: string): boolean => {
    if (step.error) {
      setError(step.error, holder);
      return false;
    }
    setError(null);
    update(step.page);
    send(step.send);
    return step.send.length > 0;
  };

  const send = (commands: readonly Command[]) => {
    for (const c of commands) {
      if (c.kind === "dice") panel.roll(c.rolls, { to: c.to, tag: c.tag, ...(c.dc !== undefined ? { dc: c.dc } : {}) });
      else if (c.kind === "outcome") sendOutcome(c.op);
      else if (c.op.t === "roll.ask") {
        const rollId = c.op.request.id;
        const n = actions.dispatch(c.op, {
          quiet: true,
          onAnswer: (answer, refusal) => {
            const active = groupStore.getState().page;
            if (!active || active.id !== page.id) return;
            let next = answer === "taken" ? askAnswered(active, rollId, { ok: true }) : answer === "refused" ? askAnswered(active, rollId, { ok: false, message: refusal?.text ?? refusal?.message ?? "the request was refused" }) : active;
            const confirmed = confirmedRoom();
            if (confirmed) next = syncRequests(next, confirmed.rolls, t => creatureKey(confirmed, t));
            update(next);
          },
        });
        if (n === null) update(askAnswered(groupStore.getState().page ?? pageRef.current, rollId, { ok: false, message: "Not sent." }));
      } else if (c.op.t === "roll.dice") {
        // The DM's tap on an asked row is settled by its receipt, as the page's other rolls are, so a reload in between settles it too.
        const tag = c.op.tag;
        sender.receipts.sending(tag, 0);
        const n = actions.dispatch(c.op, { quiet: true, onAnswer: (answer, refusal, cause) => sender.receipts.answer(tag, 0, answer, refusal, cause) });
        if (n === null) {
          sender.receipts.forget(tag, 0);
          update(dmRollSettled(pageRef.current, tag, "refused", "Not sent."));
        }
      } else if (c.op.t === "cast.close") {
        // The close has no receipt: its answer settles the page, and a reload leaves it to the view (restoredPage).
        const n = actions.dispatch(c.op, {
          quiet: true,
          onAnswer: (answer, refusal) =>
            update(
              closeSettled(
                pageRef.current,
                answer === "taken" ? { state: "taken" } : answer === "refused" ? { state: "refused", says: refusal?.text || refusal?.message || "The close was refused.", ...(refusal?.message ? { message: refusal.message } : {}) } : { state: "unknown" },
              ),
            ),
        });
        if (n === null) update(closeSettled(pageRef.current, { state: "refused", says: "Not sent." }));
      } else actions.dispatch(c.op);
    }
  };

  // The outcome is tagged by its plan (doc 1 1.2): its receipt settles it, and only the DM's Apply again sends it again.
  const sendOutcome = (op: NonNullable<Page["plan"]>) => {
    sender.receipts.sending(op.plan, 0);
    const n = actions.dispatch(op, {
      quiet: true,
      onAnswer: (answer, refusal, cause) => sender.receipts.answer(op.plan, 0, answer, refusal, cause),
      // Conditions made before this page held a key go under sealed ids, which the page's plan and its draft keep.
      onRemint: (ids) => {
        const active = groupStore.getState().page;
        if (active) update(planResealed(active, op.plan, ids));
      },
    });
    if (n === null) sender.receipts.answer(op.plan, 0, "refused", { code: "invalid", message: "Not sent.", text: "Not sent." });
  };

  const serverRolls = (holders: readonly RowBase[]): ServerRoll[] => {
    const d20 = d20Of(page.test, page.spell);
    if (!d20) return [];
    return holders.flatMap((r) => {
      const rolls = creatureRolls(dice, r.target);
      const bonus = knownBonus(rolls, d20) ?? stateOf(pageRef.current, r).typedBonus ?? null;
      if (bonus === null) return [];
      const preset = presetFor(dice, r.target, d20, { rolls });
      return [{ holder: r.holder, target: r.target, bonus, sources: preset.sources, extra: preset.extra }];
    });
  };

  /** Rolls the saves, or asks for them. True when the page took the roll. */
  const startRoll = (given?: AdvantageSource[], override?: RollModeOverride): boolean => {
    if (!editableNow() || blocked || offScene || loading) return false;
    if (bound) {
      setError(bound);
      return false;
    }
    // A quick roll keeps the choices captured before replacement confirmation. A menu pick only reads the current choices.
    const taken = given ? { sources: given, restore: () => undefined } : override ? panel.peek() : panel.take();
    const step = roll(pageRef.current, { rows, away, server: serverRolls(rows), tag: uuidv7(), requestIds: () => actions.newId(), openRequests: Object.keys(view.rolls).length, taken: taken.sources, at: new Date().toISOString(), ...(override ? { override } : {}) });
    if (step.error) taken.restore();
    run(step);
    setOutcomeOpen(false);
    if (step.error) return false;
    // A save's DC is offered again beside the next save's field, here and in Request a roll.
    if (step.page.test.kind === "save" && step.page.dc !== null) rememberSaveDc(roomId, step.page.dc);
    return true;
  };

  rollNowRef.current = () => {
    const sources = pageRef.current.rollNow?.sources ?? [];
    // Once only: a refusal leaves the page in setup without the flag, for the DM's own Roll.
    const { rollNow: _done, ...rest } = pageRef.current;
    pageRef.current = rest;
    startRoll(sources);
  };

  const rollDamage = (override?: RollModeOverride) => {
    if (!editableNow() || blocked || offScene) return;
    if (page.phase === "applying" || page.phase === "applied" || pageRef.current.damage?.state === "sending") return;
    const { rolls: rollsToSend, to } = groupDamageInvocation(pageRef.current, view, override);
    if (rollsToSend.length === 0) return;
    const tag = uuidv7();
    if (panel.roll(rollsToSend, { to, tag }) !== null) update(damageSent(pageRef.current, tag));
  };

  /**
   * The outcome Apply would send now, from the page as it stands and the
   * room as the server confirmed it, or why none goes. A null `op` with no
   * words means nothing would change.
   */
  const outcomeNow = (ids: { plan: string; newId: () => string }) => {
    const active = currentSession().page;
    const confirmed = confirmedRoom();
    if (!confirmed) return null;
    const frozenRows = active.phase === "setup" ? { ...active, rows } : active;
    const current = markGone(frozenRows, holdsPageScene(confirmed, roomStore.getState().sceneId, frozenRows), row => rowPresent(frozenRows, confirmed, row));
    const currentDice = { ...dice, view: confirmed };
    const currentAmounts = amountsOf(current, current.fill?.damageType);
    const now = { page: current, confirmed, damaged: (row: RowBase) => rowOutcome(current, row, currentDice, currentAmounts) };
    const waits = applyWaits(current, currentDice, currentAmounts);
    if (waits) return { ...now, op: null, says: waits };
    const plan = buildPlan(current, currentDice, currentAmounts, ids);
    if (!plan) return { ...now, op: null, says: null };
    const spend = rechargeSpend(current.fill);
    const recharge = spend ? saveRechargeSpendSchema.safeParse({ target: spend.target, use: { kind: "ability", key: spend.use.key, name: spend.use.name, limit: "recharge", max: 1, min: spend.use.min, ifReady: true }, ...(damageTo(current, confirmed) === "dm" ? { quiet: true } : {}) }) : null;
    if (recharge && !recharge.success) return { ...now, op: null, says: "This recharge ability could not be checked." };
    return { ...now, op: recharge?.success ? { ...plan, recharge: recharge.data } : plan, says: null };
  };

  /** What the words of an Apply that only asked are about: all it would send. Its fresh ids are left blank, so the same choices read the same. */
  const choicesNow = () => {
    const now = outcomeNow({ plan: "", newId: () => "" });
    return choicesOf(now?.page ?? page, now?.op ?? null);
  };

  /** `at` is the press's time on the page's clock (Event.timeStamp). */
  const doApply = (at: number) => {
    const active = currentSession();
    const authority = authorityOf(roomStore.getState(), active.page);
    if (!saveEditable(active, authority) || blocked || loading) return;
    // A first Apply's plan is its tracking id, which the server refuses from more than five minutes ahead of its own clock.
    const now = outcomeNow({ plan: uuidv7(serverTime(roomStore.getState())), newId: actions.newId });
    if (!now) return;
    const { page: current, confirmed, op } = now;
    if (now.says) { setError(now.says); return; }
    if (!op) {
      if (current.cast) closeAsk();
      else setError("Nothing would change.");
      return;
    }
    const did = didWords(current.rows.map(now.damaged), current.outcome.conditions);
    const step = prepareSave({ ...active, page: { ...asPressed(current, { ...dice, view: confirmed }), did } }, op, authority);
    if (step.error) { setError(step.error); return; }
    const outcome = step.send.find(command => command.kind === "outcome");
    if (outcome && serializedBytes(outcome.op) > LIMITS.outcomeOpBytes) { setError("That outcome is too large. Use fewer creatures or conditions."); return; }
    // The last question, since it takes the creatures the damage roll lands on: one roll changes a creature's HP once, whatever sent it (docs/design/design-v1-roll-clarity.md C8).
    const key = damageRollKey(current, me);
    if (key !== null) {
      const to = damagedBy(current, op, confirmed, now.damaged);
      const next = askOutcome(applies, { key, plan: op.plan, id: step.reopen?.tracking?.id ?? op.plan, to, about: choicesNow(), at }, asked);
      setAsked(next);
      if (next !== null) { setError(null); return; }
    }
    // Publish the checkpoint synchronously before any request close or outcome.
    pageRef.current = step.page;
    groupStore.setState({ page: step.page, reopen: step.reopen });
    setError(null);
    send(step.send);
  };

  /**
   * The recharge a fill came from, as its holder's use where this device
   * shows it ready: its name and range from that creature's block, else its
   * roll, spent by the token it was cast from. None once the creature no longer has the roll.
   */
  const rechargeSpend = (fill: Page["fill"]) => {
    const from = fill?.recharge;
    const confirmed = confirmedRoom();
    const target = from && confirmed ? holderTarget(from.holder, confirmed, fill?.caster) : null;
    if (!from || !target || !confirmed || !spendsFor(confirmed, dice.you, target)) return null;
    const confirmedDice = { ...dice, view: confirmed };
    const named = creatureRolls(confirmedDice, target)?.named.find((r) => r.key === from.key);
    const block = creatureBlock(confirmedDice, target);
    const use = markOnRoll(named ? rechargeUseOf(named, block ? limitedUses(block) : null) : null, actorOf(confirmed, target)?.uses);
    return use ? { target, use } : null;
  };

  const ask = asked === null ? null : askFor(asked, choicesNow());
  // The words go for good, so changing the choices back asks again.
  if (asked !== null && ask === null) setAsked(null);

  // Close the ask (3.3): where Apply would change nothing, the ask closes as done, with the page's open requests first.
  const closeAsk = () => {
    if (!editableNow() && !pageRef.current.cast?.closing || blocked || offScene) return;
    const base = page.phase === "setup" ? { ...pageRef.current, rows } : pageRef.current;
    run(closeTheAsk(asPressed(base, { ...dice, view: confirmedRoom() ?? view })));
  };

  const close = () => {
    send(discard(page));
    groupStore.setState({ page: null, reopen: null });
    props.onBack();
  };

  const rolledAny = sentAny(page);
  const doneWords =
    page.apply === "taken"
      ? page.plan
        ? page.plan.targets.length > 0
          ? `Applied to ${page.plan.targets.length}. Undo takes it all back.`
          : "Settled: it changed no one. Undo brings its card back."
        : page.cast
          ? `Closed ${page.cast.who}'s ask for saves.`
          : null
      : null;

  /** `row` is the one row whose own Ask again it is, else Roll saves again's. */
  const doReroll = (holders: string[], row?: string) => {
    if (!editableNow() || blocked || offScene) return;
    const confirmed = confirmedRoom();
    if (!confirmed) return;
    const current = pageRef.current;
    const ask = askAgain(current, { holders, requests: confirmed.rolls, requestIds: actions.newId, askNow: (row) => askNow(current, row, confirmed) });
    if (ask.error) { setError(ask.error, row); return; }
    const saves = rerollSaves(ask.page, { holders, server: serverRolls(rows), tag: uuidv7() });
    if (saves.error) { setError(saves.error, row); return; }
    // One that nobody can be asked for keeps what it had, and its row says so. Where that is all of them, the press would seem to do nothing.
    const refused = current.rows.some((row) => holders.includes(row.holder) && stateOf(current, row).way === "ask" && askNow(current, row, confirmed) === null);
    if (!run({ page: saves.page, send: [...ask.send, ...saves.send] }) && refused) setError(`${ASK_REFUSED}.`, row);
  };

  const startOver = () => {
    const held = groupStore.getState();
    const current = held.page;
    if (!current || current.id !== page.id || blocked) return;
    if (current.phase === "applying" && (held.reopen?.check !== "unavailable" || roomStore.getState().pending.some(pending => pending.op.t === "actor.outcome" && pending.op.plan === current.plan?.plan))) return;
    send(discard(current));
    const next = startedOver(current, uuidv7());
    pageRef.current = next;
    groupStore.setState({ page: next, reopen: null });
    setConfirmStartOver(false);
    setOutcomeOpen(true);
  };

  // ---- the parts

  const setupControls = page.phase === "setup" && !reopened ? <TestPicker page={page} onChange={edit} /> : null;
  // A save's DC takes the ones this device sent last, as Request a roll's does (docs/design/design-v1-qol.md 3, Q8 and Q9).
  const saveDcs = page.test.kind === "save" && recentDcs.length > 0 ? lowestFirst(recentDcs) : null;
  /*
   * The recent DCs take a line of their own under the field, at the row's
   * end as the field is: beside it they overran the row's 160 px of
   * controls, so their last chip wrapped alone, or the field went under
   * its label with them.
   */
  const dcRow = (
    <div style={{ display: "grid", gap: theme.space(1) }}>
      <FieldRow label="DC" fixed>
        <NumberField label="DC" enterStays value={page.dc ?? undefined} min={1} max={50} nullable placeholder="None" onCommit={(dc) => edit(setDc(pageRef.current, dc))} width={88} />
      </FieldRow>
      {saveDcs ? (
        <div style={{ display: "flex", justifyContent: "flex-end", minWidth: 0 }}>
          <RecentDcs dcs={saveDcs} onTap={(dc) => edit(setDc(pageRef.current, dc))} />
        </div>
      ) : null}
    </div>
  );
  const anyAsk = rows.some((r) => stateOf(shown, r).way === "ask");
  // Open server rolls carry the DC only when players may see it (chain.ts diceEnvelope), so the switch shows for them too.
  const openRolls = !page.secret && rows.some((r) => stateOf(shown, r).way === "server");
  const switches =
    page.phase === "setup" ? (
      <div style={{ display: "grid", gap: theme.space(1) }}>
        <TurnOn help="Their damage too, unless a player's creature cast it." on={page.secret} onChange={(secret) => setByDm({ ...pageRef.current, secret })}>
          Hide the monsters' rolls from players
        </TurnOn>
        {page.test.kind === "save" ? (
          <TurnOn help="A creature with Magic Resistance rolls with Advantage, asked or not." on={page.spell} onChange={(spell) => setByDm({ ...pageRef.current, spell })}>
            Against a spell
          </TurnOn>
        ) : null}
        {anyAsk || (openRolls && page.dc !== null) ? (
          // The request sheet's fold and words (LP7-PC-10): folded, what players will see.
          <Fold title="Player view" value={groupSeen(page.dc !== null && page.switches.dcShown, page.dc !== null, anyAsk && page.switches.resultShown)} open={seenOpen} onToggle={() => setSeenOpen((v) => !v)}>
            {page.dc !== null ? <TickBox checked={page.switches.dcShown} onChange={(dcShown) => setByDm({ ...pageRef.current, switches: { ...pageRef.current.switches, dcShown } })} label="Players see the DC" /> : null}
            {anyAsk ? <TickBox checked={page.switches.resultShown} onChange={(resultShown) => setByDm({ ...pageRef.current, switches: { ...pageRef.current.switches, resultShown } })} label="Players see pass or fail" /> : null}
          </Fold>
        ) : null}
      </div>
    ) : null;

  // The page's area while it is on the map. An area deleted since its Apply has no spell or caster left to fill from.
  const template = page.source.kind === "area" ? view.templates[page.source.templateId] : undefined;
  const outcomeSummary = `${page.outcome.damage.trim() || "No damage"}${page.outcome.damage.trim() ? `, ${page.outcome.onPass === "half" ? "half" : "none"} on a pass` : ""}${conditions.length > 0 ? `, ${conditions.map(effectName).join(", ")} on a fail` : ""}.`;
  const outcome = (
    <OutcomePanel
      page={page}
      open={outcomeOpen || page.phase === "setup"}
      summary={outcomeSummary}
      onOpen={() => setOutcomeOpen(true)}
      onChange={edit}
      onRoll={rollDamage}
      blocked={blocked !== null || offScene}
      locked={lifecycleLocked}
      picking={picking}
      setPicking={setPicking}
      parsed={parsedParts}
      view={view}
      me={me}
      onSlot={
        page.cast && page.outcome.slot !== undefined
          ? (slot) => {
              const cast = pageRef.current.cast;
              if (!cast) return;
              // A slot change refills the formula from the fill and drops the caster's roll, as a new formula would (3.3).
              const filled = castFill(dice, cast.ask, labels, slot, { imported: false }).input;
              const current = pageRef.current;
              setByDm({ ...current, fill: filled.fill, outcome: { ...current.outcome, damage: filled.outcome.damage ?? "", slot: filled.outcome.slot ?? slot }, damage: current.damage?.imported ? null : current.damage });
            }
          : template && page.outcome.slot !== undefined
          ? (slot) => {
              const filled = areaFill(dice, template, slot);
              // The fill holds the slot at the spell's own level or above, so the stepper never reads a slot it cannot be cast with (5.4).
              if (filled) setByDm({ ...pageRef.current, fill: filled.fill, outcome: { ...pageRef.current.outcome, damage: filled.outcome.damage ?? "", slot: filled.outcome.slot ?? slot } });
            }
          : undefined
      }
    />
  );
  // Each fill sets the test too, which a reopened page keeps (TestPicker above).
  const fillFrom =
    page.phase === "setup" && !reopened && template
      ? casterActions(dice, template).map((named) => (
          <FillIn
            key={named.key}
            onClick={() => {
              const casterId = template.casterId;
              const filled = actionFill(dice, named, { key: casterId ? `t:${casterId}` : "", ...(casterId ? { tokenId: casterId } : {}) });
              if (filled) setByDm({ ...pageRef.current, test: filled.test, dc: filled.dc, spell: filled.spell, fill: filled.fill, outcome: { ...pageRef.current.outcome, ...filled.outcome } });
            }}
          >
            {`Fill from ${named.name}`}
          </FillIn>
        ))
      : [];

  const rollContext = [page.id, page.sceneId, page.phase, page.test, page.spell, page.dc, page.secret, page.fill, page.switches];
  const rowSources = new Map(rows.map((row) => {
    const state = stateOf(shown, row);
    const request = state.asked ? view.rolls[state.asked.rollId] : undefined;
    const answer = request?.targets.find((target) => JSON.stringify(targetRef(target)) === JSON.stringify(row.askRef));
    return [row.holder, JSON.stringify([rollContext, row, state, serverRolls([row]), page.dmRolls.filter((r) => r.holder === row.holder), request && answer && requestRollSource(request, answer)])];
  }));
  const hasServerRoll = reached.some((r) => stateOf(shown, r).mark !== "skip" && stateOf(shown, r).way === "server");
  // Dice in the Damage field roll with the saves, in one press (docs/design/design-v1-qol.md 3, Q8). A damage line already rolled, or brought by a player's ask, stays.
  const withDamage = page.phase === "setup" && page.damage === null && groupDamageInvocation(page, view).rolls.length > 0;
  const rollButton = withDamage ? withDamageWords(rollWords(shown, away)) : rollWords(shown, away);
  const rolls = page.phase === "setup" && page.test.kind !== "none";
  const listed = rolls ? listRows(rows, page.states) : [];
  const listHolders = new Set(listed.map((r) => r.holder));
  const everyWay = listed.length > 0 ? listWay(page.monstersRoll, listed, loading) : null;
  const chooseAll = (way: ListWay) => {
    const current = pageRef.current;
    editRow({ ...chooseForAll({ ...current, rows }, way), rows: current.rows });
  };
  // A row with one way has no dots, and leaves their room, so that every row's buttons stand under each other.
  const anyDots = rolls && rows.some((r) => r.ways.length > 1);
  const nobody = rows.length === 0 ? nobodyWords(page, dice) : undefined;
  const rowList = (
    <div ref={creaturesBox} role="group" aria-label="Creatures" tabIndex={-1} style={{ display: "grid", gap: theme.space(1) }}>
      <div style={{ display: "grid", gap: theme.space(2) }}>
        {/* The count takes the line's spare room. Where the two boxes do not fit beside it they go under it as a pair, so neither stands alone under the other. */}
        <div style={{ display: "flex", alignItems: "center", gap: theme.space(2), flexWrap: "wrap" }}>
          <span style={{ fontWeight: theme.weight.strong, flex: "999 1 0%", fontVariantNumeric: "tabular-nums" }}>{rolls ? creatureCount(rows.length) : count}</span>
          <Line>
            <Act why={nobody} onClick={() => setByDm(rows.reduce((p, r) => (stateOf(p, r).mark === "skip" && r.skip ? p : mark(p, r.holder, "fail")), { ...pageRef.current, rows } as Page))}>All fail</Act>
            <Act why={nobody} onClick={() => setByDm(rows.reduce((p, r) => (stateOf(p, r).mark === "skip" && r.skip ? p : mark(p, r.holder, "pass")), { ...pageRef.current, rows } as Page))}>All pass</Act>
          </Line>
        </div>
        {tooMany ? <Note tone="error">At most 100 creatures in one group save.</Note> : null}
        {listed.length > 0 ? (
          <FieldRow label="Monsters roll" fixed>
            {/* A press on the way it has already still takes back the ways picked one by one. */}
            <ChooseOne<ListWay> label="Monsters roll" value={everyWay} choices={LIST_WAYS} onChange={chooseAll} onAgain={chooseAll} />
          </FieldRow>
        ) : null}
      </div>
      {rows.map((row) => (
        <GroupRow
          key={row.holder}
          page={shown}
          source={rowSources.get(row.holder)!}
          row={row}
          list={listHolders.has(row.holder) ? everyWay : null}
          dots={anyDots}
          level={dice && marksTest(pageTest) ? creatureProficiency(dice, row.target, pageTest) : undefined}
          outcome={outcomes.get(row.holder)!}
          loading={loading && row.bonus === null && creatureRolls(dice, row.target) === null}
          blocked={blocked ?? (lifecycleLocked ? "Wait for this save's confirmed state." : offScene ? "Go back to the scene first." : null)}
          locked={reopen?.check === "unavailable"}
          onChange={(next) => editRow(page.phase === "setup" ? { ...next, rows: pageRef.current.rows } : next)}
          onDmRoll={(typed, override) => {
            if (!editableNow() || blocked || offScene) return;
            const s = stateOf(page, row);
            const d20 = d20Of(page.test, page.spell);
            if (!s.asked || !d20 || !row.askRef) return;
            const preset = presetFor(dice, row.target, d20);
            // The request can still name a token deleted since, whose bonus the server no longer knows. The row reads it from the token the creature has left (US-12).
            const bonus = typed ?? ("tokenId" in row.askRef && row.askRef.tokenId !== row.tokenId ? row.bonus ?? undefined : undefined);
            const op: OpOf<"roll.dice"> = {
              t: "roll.dice",
              tag: uuidv7(),
              rollId: s.asked.rollId,
              target: row.askRef,
              unanswered: true,
              ...(preset.extra.length > 0 ? { extra: preset.extra.join("").replace(/^\+/, "") } : {}),
              ...(bonus !== undefined ? { bonus } : {}),
              ...resolveRollMode(preset.sources, [], override),
            };
            run(dmRoll(pageRef.current, row.holder, op), row.holder);
          }}
          reopened={reopen?.check === "undone"}
          askable={askNow(page, row, view) !== null}
          onRoll={(override) => {
            if (!editableNow() || blocked || offScene) return;
            run(rollAgain(pageRef.current, { holders: [row.holder], server: serverRolls([row]), tag: uuidv7(), ...(override ? { override } : {}) }), row.holder);
          }}
          onAskAgain={() => doReroll([row.holder], row.holder)}
          onRollAgain={(override) => {
            if (!editableNow() || blocked || offScene) return;
            run((reopen?.check === "undone" ? rerollSaves : rollAgain)(pageRef.current, { holders: [row.holder], server: serverRolls([row]), tag: uuidv7(), ...(override ? { override } : {}) }), row.holder);
          }}
          refused={error?.holder === row.holder ? error.words : refusedAsk(page, row)}
        />
      ))}
    </div>
  );

  // A stranded Apply is no longer on its way, so its button waits on nothing: it stays off, under the page's line that says why.
  const waits = page.phase === "applied" || stranded ? null : applyWaits(shown, dice, amounts);
  const words = applyWords(outcomeList, conditions);
  const settled = page.phase === "applied";
  const lost = page.apply === "unknown";
  const again = mayApplyAgain(page, Date.now());
  /** What the page is for now: roll the saves, apply them, or once the answer to an Apply was lost, send it again. */
  const sending = page.apply === "sending" && !stranded;
  const goal = () => {
    if (page.phase === "setup" && page.test.kind !== "none")
      return (
        <GroupRollButton main source={JSON.stringify([rollContext, rows.map((r) => [r, stateOf(shown, r)]), serverRolls(rows), panel.adv, panel.dis, panel.secret, withDamage])} name={rollButton} capability={{ d20: hasServerRoll, visibility: hasServerRoll ? "selectable" : "request", batch: true, manual: { mode: presses.mode } }} valid={() => pageRef.current.phase === "setup" && !offScene} busy={loading} busyWords="Loading the stat blocks" disabled={frozen || offScene || tooMany || bound !== null} why={nobody} onRoll={(override) => {
          // The damage goes only once the saves did, so a refused roll leaves both for the DM's next press.
          if (startRoll(undefined, override) && withDamage) rollDamage(override);
        }}>
          {bound ?? rollButton}
        </GroupRollButton>
      );
    if (settled) return undefined;
    if (!lost)
      return (
        // Busy, not off, while it sends, so the keyboard's focus stays on it.
        <Main busy={sending} busyWords="Applying" disabled={!sending && (frozen || offScene || waits !== null || bound !== null || tooMany || page.cast?.blocked !== undefined)} onClick={(e) => doApply(e.timeStamp)}>
          {waits ?? bound ?? (words !== NOTHING_TO_APPLY ? words : page.cast ? "Close the ask" : page.source.kind === "trap" || page.source.kind === "fall" ? SETTLE_WORDS : words)}
        </Main>
      );
    if (again)
      return (
        <Main onClick={() => run(applyAgain(pageRef.current))} disabled={blocked !== null}>
          Apply again
        </Main>
      );
    if (!page.cast?.closing) return undefined;
    return (
      <Main onClick={closeAsk} disabled={blocked !== null}>
        Close the ask
      </Main>
    );
  };
  /** What the page's end says over its buttons, in view where they were pressed. A page Redo locked again has no plan of its own to name. */
  const alert = error ? (error.holder === undefined ? error.words : null) : lost ? null : ask?.words;
  const says = settled ? doneWords : alert ? (
    <span role="alert" style={{ color: theme.color.dangerText }}>
      {alert}
    </span>
  ) : lost ? <span style={{ color: theme.color.dangerText }}>This may have happened. Check Chat.</span> : (nobody ?? null);
  const discards = (page.phase !== "applying" && page.phase !== "applied") || stranded;

  return (
    // As tall as its pane, so Apply stands at the foot under few rows too. In Areas it is the pane's own child, and in Dice it grows in the flex column around it, whose height is its content's.
    <div data-save-lifecycle={reopen?.check ?? "draft"} style={{ display: "flex", flexDirection: "column", flex: "1 0 auto", minHeight: "100%", gap: theme.space(3) }}>
      <Watchers page={page} settle={(tag, receipt) => { if (groupStore.getState().reopen?.tracking && tag === pageRef.current.plan?.plan) return; update(settleTag(pageRef.current, tag, settledOf(receipt), key)); }} />
      {reopen?.check === "checking" ? <Loading text="Checking this save's outcome…" /> : null}
      {notice ? <Note tone={reopen?.check === "unavailable" ? "error" : "info"}>{notice}</Note> : null}
      {reopen?.memoryOnly ? <Note tone="info">{SAVE_MEMORY_ONLY}</Note> : null}
      {/* A page that can no longer be checked offers none of the steps a refused request asks for. */}
      {reopen?.check !== "unavailable" ? page.requests.filter(request => request.state === "refused" && request.selected && request.selected.length !== 1 && request.says).map(request => <Note key={request.rollId} tone="error">{request.says}</Note>) : null}
      {page.requests.some(request => request.state === "sending" && request.selected) ? <Loading text={page.requests.some(request => request.state === "sending" && request.replaces?.length) ? "Asking again…" : "Asking…"} /> : null}
      {reopen?.check === "undone" && reopen.redoHeld ? <Act disabled={frozen || offScene} onClick={() => { const active = currentSession(); const next = resumeSaveEdits(active, authorityOf(roomStore.getState(), active.page)); pageRef.current = next.page; groupStore.setState(next); }}>Resume your edits</Act> : null}
      {page.fill ? <Note tone="info">{page.fill.from}</Note> : null}
      {page.fill?.note ? <Note>{page.fill.note}</Note> : null}
      {page.cast?.says && page.damage === null ? <Note>{page.cast.says}</Note> : null}
      {page.castNote ? <Note tone="info">{page.castNote}</Note> : null}
      {page.cast?.blocked ? <Note tone="error">{page.cast.blocked}</Note> : null}
      {failed ? <SrdLoadFailed what="The stat blocks" inline /> : null}
      {offScene ? <Note tone="error">{`This group save is on ${sceneName}. Go back to it to apply.`}</Note> : null}
      {page.apply === "refused" && page.applySays ? <Note tone="error">{page.applySays}</Note> : null}
      <Held held={frozen} style={{ display: "contents" }}>
      {page.phase === "setup" ? (
        <>
          {fillFrom.length > 0 ? <div style={{ display: "flex", flexWrap: "wrap", gap: theme.space(1) }}>{fillFrom}</div> : null}
          {setupControls}
          {page.test.kind !== "none" ? dcRow : null}
          {switches}
          {outcome}
          {rowList}
        </>
      ) : (
        <>
          {rowList}
          {page.test.kind !== "none" ? dcRow : null}
          {outcome}
        </>
      )}
      </Held>
      {reopen?.check === "undone" || reopen?.check === "unavailable" ? (
        <>
          <ActionRow
            act={reopen.check === "undone" && page.test.kind !== "none" ? (
              <Act busy={page.rolls.some((roll) => roll.state === "sending") || page.requests.some((request) => request.state === "sending")} busyWords="Rolling" disabled={frozen || offScene} onClick={() => doReroll(reached.map((row) => row.holder))}>
                Roll saves again
              </Act>
            ) : undefined}
            away={(
              <Remove asks="step" sign="over" aria-expanded={confirmStartOver} onRemove={() => setConfirmStartOver(true)}>
                Start over
              </Remove>
            )}
          />
          {confirmStartOver ? (
            <div ref={startOverStep} onFocusCapture={keepButton}>
              <RemoveStep about={discardAbout(page)} sign="over" lost="Start over? This replaces these save results." leave="Keep this save" onLeave={() => setConfirmStartOver(false)} onRemove={startOver}>
                Start over
              </RemoveStep>
            </div>
          ) : null}
        </>
      ) : null}
      {/* The end of the page stays in view while it scrolls, so the count, the first row and Apply share a phone's sheet (5.8, Appendix D), at 130% on a small one once it is expanded. */}
      <Foot line={confirmDiscard && discards ? undefined : says}>
        {confirmDiscard && discards ? (
          <RemoveStep about={discardAbout(shown)} lost={discardQuestion(shown, view?.tokens)} leave="Keep it" onLeave={() => setConfirmDiscard(false)} onRemove={close}>
            Discard
          </RemoveStep>
        ) : (
          // One button is each goal in turn, so the row names the goal it stands for by then: a double tap on Apply is no Apply again (lib/doubleTap.ts).
          <div ref={stepBox} onFocusCapture={keepButton} {...{ [SHOWS_ATTR]: settled ? "done" : lost ? "unknown" : page.phase }}>
            <ActionRow
              main={goal()}
              leave={settled ? <Leave onClick={close}>Done</Leave> : discards ? <Leave onClick={rolledAny ? () => setConfirmDiscard(true) : close}>{rolledAny ? "Discard…" : "Discard"}</Leave> : undefined}
            />
          </div>
        )}
      </Foot>
    </div>
  );
}

/**
 * One watcher for each tag the page waits on (doc 1 1.2), the plan's keyed
 * by its state so Apply again watches afresh. Each settles the newest page
 * when its receipt lands, never the page it was mounted with, so receipts
 * landing together never undo each other.
 */
function Watchers(props: { page: Page; settle(tag: string, receipt: ReceiptState): void }) {
  return (
    <>
      {waitingTags(props.page).map((tag) => (
        <ReceiptWatch key={tag === props.page.plan?.plan ? `plan:${tag}:${props.page.apply}` : tag} tag={tag} onSettled={(receipt) => props.settle(tag, receipt)} />
      ))}
    </>
  );
}

function settledOf(receipt: ReceiptState): Settled {
  if (receipt.state === "committed") return { state: "committed", lines: receipt.lines, ...(receipt.refused ? { refused: receipt.refused.text || receipt.refused.message } : {}) };
  if (receipt.state === "refused") return { state: "refused", says: receipt.text || receipt.message, message: receipt.message };
  return { state: "unknown" };
}

function ReceiptWatch(props: { tag: string; onSettled(receipt: ReceiptState): void }) {
  const receipt = useReceipt(props.tag);
  const said = useRef(false);
  useEffect(() => {
    if (said.current || !receipt || receipt.state === "sending" || receipt.state === "checking") return;
    said.current = true;
    props.onSettled(receipt);
  }, [receipt]); // eslint-disable-line react-hooks/exhaustive-deps
  return null;
}

/** The test: a save, a check or a skill, or "No save: everyone takes it" (5.1). */
function TestPicker(props: { page: Page; onChange(page: Page): void }) {
  const { page } = props;
  const kind = page.test.kind;
  const ability: AbilityKey = page.test.kind === "none" ? "dex" : page.test.ability;
  const skill = page.test.kind === "check" ? page.test.skill : undefined;
  const set = (test: GroupTest) => props.onChange({ ...page, test });
  return (
    <div style={{ display: "grid", gap: theme.space(1) }}>
      <ChooseOne<GroupTest["kind"]>
        label="What they roll"
        value={kind}
        choices={[
          { value: "save", label: "Save" },
          { value: "check", label: "Check" },
          { value: "none", label: "No save" },
        ]}
        onChange={(k) => set(k === "none" ? { kind: "none" } : k === "save" ? { kind: "save", ability } : { kind: "check", ability })}
        fill
      />
      {kind === "none" ? <Note>No save: everyone takes it.</Note> : null}
      {kind !== "none" ? (
        <ChooseLong label="Ability" value={ability} onChange={(e) => { const a = e.target.value as AbilityKey; set(kind === "save" ? { kind: "save", ability: a } : { kind: "check", ability: a }); }}>
          {ABILITY_KEYS.map((a) => (
            <option key={a} value={a}>
              {ABILITY_NAMES[a]}
            </option>
          ))}
        </ChooseLong>
      ) : null}
      {kind === "check" ? (
        <ChooseLong label="Skill" value={skill ?? ""} onChange={(e) => { const k = e.target.value as SkillKey | ""; set(k === "" ? { kind: "check", ability } : { kind: "check", ability: SKILLS[k].ability, skill: k }); }}>
          <option value="">None</option>
          {SKILL_KEYS.map((k) => (
            <option key={k} value={k}>
              {SKILLS[k].name}
            </option>
          ))}
        </ChooseLong>
      ) : null}
    </div>
  );
}

function OutcomePanel(props: {
  page: Page;
  open: boolean;
  summary: string;
  onOpen(): void;
  onChange(page: Page): void;
  onRoll(override?: RollModeOverride): void;
  blocked: boolean;
  /** A save whose outcome is checking or cannot be checked: the page's held group already stops these controls and draws them off, as on an applied page. */
  locked: boolean;
  picking: boolean;
  setPicking(v: boolean): void;
  parsed: ReturnType<typeof parseParts> | null;
  view: RoomState;
  me: string;
  onSlot?: (slot: number) => void;
}) {
  const { page } = props;
  const theirs = useMemo(() => othersDamage(props.view, props.me, page.fill?.name), [props.view.log, props.me, page.fill?.name]); // eslint-disable-line react-hooks/exhaustive-deps
  // Before the folded form's early return, so every render calls the same hooks.
  const damageId = useId();
  // Read from the page each render, so the form follows a fill, a DC typed later and a reload, never a copy taken once.
  const saveEnds = page.outcome.saveEnds;
  const save: SaveEndsForm = { on: saveEnds !== null, ability: saveEnds?.ability ?? (page.test.kind === "none" ? "wis" : page.test.ability), dc: saveEnds?.dc ?? null, spell: page.spell };
  const frozen = page.phase === "applying" || page.phase === "applied" || props.locked;
  const setOutcome = (patch: Partial<Page["outcome"]>) => props.onChange({ ...page, outcome: { ...page.outcome, ...patch } });
  const damageState = page.damage;
  const damageReceipt = useReceipt(damageState?.tag ?? null);
  const secretDamage = damageReceipt?.state === "committed" && damageReceipt.lines.some((line) => line.data?.type === "dice" && line.data.to === "dm");
  if (!props.open) {
    return (
      <div style={{ display: "flex", gap: theme.space(2), alignItems: "center", flexWrap: "wrap" }}>
        <span style={{ flex: 1, minWidth: 0 }}>{props.summary}</span>
        <Act onClick={props.onOpen}>Edit</Act>
      </div>
    );
  }
  const rolledText =
    damageState?.state === "committed" && damageState.amounts
      ? secretDamage && !page.secret ? "Rolled, Secret" : "Rolled"
      : damageState?.state === "sending" ? "Rolling…" : damageState?.state === "refused" ? damageState.says : damageState?.state === "unknown" ? "This may have happened. Check Chat." : null;
  const damageParts = amountsOf(page, page.fill?.damageType);
  const summaryParts = damageParts ?? (props.parsed?.ok ? props.parsed.parts : []);
  const hasDice = props.parsed?.ok === true && props.parsed.parts.some((p) => "formula" in p);
  const fight = props.view.encounter?.entries ?? [];
  return (
    <div role="group" aria-label="Outcome" style={{ display: "grid", gap: theme.space(2) }}>
      {/* A visible name, so the field never reads as part of the fold above it (LP7-PC-10). */}
      <label htmlFor={damageId} style={{ fontSize: theme.font.body14, fontWeight: theme.weight.strong }}>
        Damage
      </label>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (hasDice && !frozen && damageState?.state !== "sending") props.onRoll();
        }}
        style={{ display: "flex", gap: theme.space(2), marginTop: -theme.space(1) }}
      >
        <div style={{ flex: 1, minWidth: 0 }}>
          <TypeAlone id={damageId} value={page.outcome.damage} placeholder="8d6 fire, or 28" enterKeyHint="done" autoComplete="off" onChange={(e) => setOutcome({ damage: e.target.value })} error={props.parsed !== null && !props.parsed.ok} />
        </div>
        {hasDice ? (
          <GroupRollButton source={JSON.stringify([page.id, page.sceneId, page.phase, page.outcome.damage, page.fill, page.secret, damageState, damageTo(page, props.view)])} name="Group damage" capability={{ d20: false, visibility: damageTo({ ...page, secret: true }, props.view) === "dm" ? "selectable" : "creature", damage: true }} valid={() => !frozen && hasDice && !props.blocked} disabled={frozen} busy={damageState?.state === "sending"} onRoll={props.onRoll}>
            {damageState?.state === "committed" ? "Roll again" : "Roll"}
          </GroupRollButton>
        ) : null}
      </form>
      {props.parsed && !props.parsed.ok ? <Note tone="error">{props.parsed.error}</Note> : rolledText ? <Note><RollResultLine text={rolledText === "Rolled, Secret" ? "Rolled" : rolledText} expanded={rolledText} missing=" Secret" /></Note> : null}
      {summaryParts.length > 0 ? <DamageSummary summary={damageSummary(summaryParts)} /> : null}
      {theirs && !frozen ? (
        <Line label="Rolled by someone else">
          <FillIn onClick={() => setOutcome({ damage: theirs.text })}>{theirs.chip}</FillIn>
        </Line>
      ) : null}
      {props.onSlot && page.outcome.slot !== undefined ? (
        <FieldRow label="Slot level" fixed>
          <Step label="Slot level" value={page.outcome.slot} min={1} max={9} onChange={props.onSlot} />
        </FieldRow>
      ) : null}
      <FieldRow label="On a pass">
        <ChooseOne<"half" | "none">
          label="On a pass"
          value={page.outcome.onPass}
          choices={[
            { value: "half", label: "Half" },
            { value: "none", label: "None" },
          ]}
          onChange={(onPass) => setOutcome({ onPass })}
        />
      </FieldRow>
      <div style={{ display: "grid", gap: theme.space(1) }}>
        <Line label="On a fail">
          {page.outcome.conditions.map((k) => (
            <Pill key={k} out onClick={() => setOutcome({ conditions: page.outcome.conditions.filter((c) => c !== k) })}>
              {effectName(k)}
            </Pill>
          ))}
          {page.outcome.conditions.length < 3 && !frozen ? (
            <Add aria-expanded={props.picking} onClick={() => props.setPicking(!props.picking)}>
              Add a condition
            </Add>
          ) : null}
        </Line>
        {props.picking ? (
          <EffectPicker
            present={page.outcome.conditions.map((k) => ({ id: k, key: k }) as Effect)}
            onPick={(k) => {
              if ((CONDITION_KEYS as readonly string[]).includes(k) && !page.outcome.conditions.includes(k)) setOutcome({ conditions: [...page.outcome.conditions, k] });
              props.setPicking(false);
            }}
          />
        ) : null}
        {page.outcome.conditions.length > 0 ? (
          <>
            <ChooseLong label="It lasts" value={page.outcome.lasts.mode} onChange={(e) => setOutcome({ lasts: { ...page.outcome.lasts, mode: e.target.value as Page["outcome"]["lasts"]["mode"] } })}>
              <option value="none">Until removed</option>
              <option value="turnStart">Until the start of the next turn</option>
              <option value="turnEnd">Until the end of the next turn</option>
              <option value="rounds">For a number of rounds</option>
            </ChooseLong>
            {page.outcome.lasts.mode !== "none" ? (
              <ChooseLong label="Whose turn" value={page.outcome.lasts.anchor} onChange={(e) => setOutcome({ lasts: { ...page.outcome.lasts, anchor: e.target.value } })}>
                <option value="own">Each creature's own turn</option>
                {fight.map((e) => (
                  <option key={e.id} value={e.id}>
                    {e.label ?? entryName(props.view, e)}
                  </option>
                ))}
              </ChooseLong>
            ) : null}
            {page.outcome.lasts.mode === "rounds" ? (
              <FieldRow label="Rounds">
                <NumberField label="Rounds" enterStays value={page.outcome.lasts.rounds} min={1} max={1000} onCommit={(n) => n !== null && setOutcome({ lasts: { ...page.outcome.lasts, rounds: n } })} />
              </FieldRow>
            ) : null}
            <SaveEndsFields form={save} follows={{ dc: page.dc }} onChange={(f) => setOutcome({ saveEnds: f.on ? { ability: f.ability, dc: f.dc } : null })} />
          </>
        ) : null}
      </div>
    </div>
  );
}

function entryName(view: RoomState, entry: { tokenId?: string; characterId?: string }): string {
  if (entry.tokenId) return view.tokens[entry.tokenId]?.name ?? "A creature";
  if (entry.characterId) return view.characters[entry.characterId]?.name ?? "A character";
  return "A creature";
}

/** The dots with their share of the row, for a row that has none. */
const DOTS_ROOM = 32;

/** The px of its line that a row's name keeps before the line wraps. */
const NAME_ROOM = 72;

/** One creature's own way, for the few that roll otherwise than the choice over the list says. */
function RowWays(props: { row: RowBase; state: RowState; onPick(way: Way): void }) {
  const { row, state } = props;
  const popover = usePopover({ kind: "menu" });
  const label = `How ${row.name} rolls`;
  return (
    <>
      <Open {...popover.anchorProps} open={popover.open} sign="dots">
        {label}
      </Open>
      <Popover handle={popover} side="below" flip bound={viewportBound}>
        <Menu
          label={label}
          sections={[{ key: "ways", items: row.ways.map((way) => ({ id: way, title: way === "server" ? serverWords(row, state) : WAY_WORDS[way], checked: state.way === way })) }]}
          onPick={(id) => props.onPick(id as Way)}
        />
      </Popover>
    </>
  );
}

/**
 * One row (5.2, 5.4, 5.8): its name with what it rolls or its amount, its
 * Fail, Pass and Skip and the dots that hold its own way, then its details:
 * its total and dice, its outcome in words, and the switches only it needs.
 */
function GroupRow(props: {
  page: Page;
  source: string;
  row: RowBase;
  /** The way the choice over the list has, or null for a row it does not answer for. */
  list: Way | null;
  /** Some row of the list has the dots, so one without leaves their room. */
  dots: boolean;
  outcome: ReturnType<typeof rowOutcome>;
  /** Its stat block is still loading, so how it rolls is not known yet. */
  loading: boolean;
  /** How proficient it is in the page's save or skill, which its name carries: the page names the test once for every row (D-261029-415). */
  level?: Proficiency | undefined;
  /** Why its actions wait, as while the connection is down or the page is off its scene. The row stays, so a total being typed survives. */
  blocked: string | null;
  /**
   * The save's outcome cannot be checked, which freezes the row as an
   * applied page's. A check that only waits, as through a connection's
   * blip, leaves the row as it is, with its actions waiting.
   */
  locked: boolean;
  onChange(page: Page): void;
  /** The DM's roll of an asked row, with the bonus typed for a creature with no stat block. */
  onDmRoll(typed?: number, override?: RollModeOverride): void;
  onRollAgain(override?: RollModeOverride): void;
  /** The server would take an ask for the row's creature now (plan.ts askNow). */
  askable: boolean;
  /** The first roll of a row that was on Skip as the others rolled. */
  onRoll(override?: RollModeOverride): void;
  reopened?: boolean;
  onAskAgain(): void;
  /** Why the last press of one of the row's own buttons did nothing. */
  refused: string | null;
}) {
  const { page, row, outcome } = props;
  const s = stateOf(page, row);
  const setup = page.phase === "setup";
  const frozen = page.phase === "applying" || page.phase === "applied" || props.locked;
  const waits = props.blocked !== null;
  const unrolled = !setup && page.test.kind !== "none" && outcome.away === null && neverRolled(s);
  const words = rowWords(page, row, outcome);
  const details: string[] = [];
  if (s.says) details.push(s.says);
  if (row.why && setup) details.push(`Not asked: ${row.why}`);
  // The slip explains typed parts and defenses. A plain override still needs its comparison in words.
  const slipSaysIt = outcome.summary !== undefined && (s.amount === undefined || outcome.damage !== undefined);
  const offersAsk = !setup && !frozen && !s.gone && outcome.away === null && s.way === "ask" && (unrolled || props.reopened === true && s.mark !== "skip");
  // The same words as a refused press says, which then stand under its button alone.
  if (offersAsk && !props.askable && props.refused === null) details.push(ASK_REFUSED);
  const rollsAgain = !setup && !frozen && !s.gone && outcome.away === null && (s.status === "notRolled" || s.status === "unknown" || props.reopened === true && s.way === "server" && s.mark !== "skip");
  details.push(...words.notes.filter((note) => !slipSaysIt || note !== outcome.words));
  if (s.amount !== undefined && outcome.damage && outcome.computed !== null) details.push(`Typed override, worked out ${outcome.computed}`);
  // The control shows the DM's own mark alone: a computed pass or fail is the verdict beside the total, which a DC change judges again.
  const markValue: Mark | null = s.mark ?? null;
  const waitingAsk = s.asked && !s.answer && !page.requests.some(request => request.rollId === s.asked?.rollId && (request.state === "closed" || request.state === "refused"));
  const set = (patch: Partial<HeldRow>) => props.onChange(withState(page, row.holder, patch));
  const conditionsAnyway = outcome.skips.length > 0 || (s.conditions === "off" && page.outcome.conditions.length > 0);
  const switches = outcome.legendaryLeft > 0 || outcome.evasionApplies || outcome.qualified.length > 0 || conditionsAnyway;
  // The amount opens a field of its own (5.4): what the DM types there wins, and going back takes the worked-out amount again.
  const [editing, setEditing] = useState(false);
  // The DM's roll for an asked creature with no stat block takes the bonus typed beside it (knownOrTyped).
  const [bonusText, setBonusText] = useState("");
  const typed = knownOrTyped(row.bonus, bonusText, !props.loading);
  const receipt = useReceipt(s.batch?.tag ?? null);
  const returned = s.answer?.dice ?? s.rolled;
  const secret = receipt?.state === "committed" && receipt.lines.some((line) => line.data?.type === "dice" && line.data.to === "dm");
  const how = words.how;
  const rolls = setup && page.test.kind !== "none";
  const text = how ?? (s.way === "server" ? serverWords(row, s) : WAY_WORDS[s.way]);
  const effective = returned ? informativeRollMode({ ...returned, mode: undefined, cancelled: undefined }, secret && !page.secret) : "";
  // A page with No save has no roll, so it is in setup until Apply: its rows' amounts open there too.
  useBoardFontEpoch();
  // What the name keeps beside the rest of its line, or its own width where that is less. A proficiency mark frames the words and takes no room.
  const nameRoom = Math.min(NAME_ROOM, Math.ceil(measureWords(row.name, theme.font.input, theme.weight.strong)) + 1);
  const takes = (!setup || page.test.kind === "none") && !frozen && !s.gone && (outcome.result === "fail" || outcome.result === "pass");
  return (
    <div style={{ display: "grid", gap: theme.space(1), padding: `${theme.space(1)}px 0`, borderTop: `${theme.line.border}px solid ${theme.color.border}` }}>
      <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", columnGap: theme.space(2), rowGap: theme.space(1) }}>
        <span style={{ fontSize: theme.font.input, fontWeight: theme.weight.strong, minWidth: nameRoom, flex: `999 1 ${nameRoom}px`, overflowWrap: "anywhere" }}>
          {props.level ? <ProficiencyLabel level={props.level}>{row.name}</ProficiencyLabel> : row.name}
          {rolls ? (
            // One piece, so that a way never stands on a line apart from its bonus.
            <>
              {" "}
              <span style={{ display: "inline-block", fontSize: theme.font.small, fontWeight: theme.weight.regular, color: theme.color.textMuted }}>{props.loading ? "Loading" : setupWords(row, s, props.list)}</span>
            </>
          ) : null}
        </span>
        {takes ? (
          <Open open={editing} aria-label={`${row.name}'s damage, ${outcome.amount}${s.amount !== undefined ? ", typed" : ""}. Change it`} onClick={() => setEditing((e) => !e)}>
            {String(outcome.amount)}
          </Open>
        ) : rolls ? null : (
          // Room for three digits from the start, so an amount that comes moves nothing.
          <span style={{ fontVariantNumeric: "tabular-nums", minWidth: "3ch", textAlign: "right" }}>{s.gone ? "Gone" : outcome.amount > 0 ? outcome.amount : ""}</span>
        )}
        {/* The name takes the room of a line they share, and at 72 px the three still fit beside a three-digit amount in a computer's side panel (327 px). Where they do not fit, the line under it is theirs whole. */}
        <div style={{ flex: "1 1 auto", display: "flex", alignItems: "center", gap: theme.space(1) }} data-line="">
          <div style={{ flex: "1 1 auto" }}>
            <ChooseOne<Mark> label={`${row.name}: fail, pass or skip`} value={markValue} choices={MARKS} disabled={waits} onChange={(m) => props.onChange(mark(page, row.holder, m))} onClear={() => props.onChange(mark(page, row.holder, null))} />
          </div>
          {rolls && row.ways.length > 1 && !props.loading ? <RowWays row={row} state={s} onPick={(way) => props.onChange(pickWay(page, row, way))} /> : props.dots ? <span style={{ width: DOTS_ROOM, flex: "none" }} /> : null}
        </div>
      </div>
      {takes && editing ? (
        <RowDamageField name={row.name} value={s.amount} computed={outcome.computed} summary={outcome.summary} onChange={(value) => props.onChange(setAmount(page, row.holder, value))} />
      ) : null}
      {/* A bonus typed for the server's roll is the DM's pick of it, so the field stays while it is empty between two numbers. */}
      {(rolls || unrolled && !frozen || rollsAgain) && s.way === "server" && row.bonus === null && !props.loading ? <RowBonusField name={row.name} value={s.typedBonus} onChange={(typedBonus) => props.onChange(withState(pickWay(page, row, "server"), row.holder, { typedBonus }))} /> : null}
      {setup ? null : (
        <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: theme.space(1) }}>
          <RollResultLine text={text} suffix={effective ? `, ${effective}` : ""} style={{ fontSize: theme.font.small, color: theme.color.textMuted }} />
          {words.verdict ? (
            <span data-verdict="" style={{ fontSize: theme.font.small, color: theme.color.text, border: `${theme.line.border}px solid ${theme.color.controlBorder}`, borderRadius: theme.radius.sm, padding: `0 ${theme.space(1)}px` }}>
              {words.verdict}
            </span>
          ) : null}
        </div>
      )}
      {outcome.summary && !(takes && editing) ? <DamageSummary summary={outcome.summary} /> : null}
      {details.length > 0 ? <div style={{ fontSize: theme.font.small, color: theme.color.textMuted, display: "grid", gap: theme.space(1) }}>{details.map((d, i) => <span key={i}>{d}</span>)}</div> : null}
      {/* Over the row's buttons, in view where one of them was pressed. */}
      {props.refused !== null && !frozen ? (
        <div role="alert" style={{ fontSize: theme.font.small, color: theme.color.dangerText }}>
          {props.refused}
        </div>
      ) : null}
      {!setup && !frozen && !s.gone && outcome.away === null ? (
        <div style={{ display: "flex", flexWrap: "wrap", gap: theme.space(1), alignItems: "center" }}>
          {waitingAsk && (row.bonus !== null || typed.typing) ? (
            // The typed bonus and the roll it feeds wrap as one.
            <div style={{ display: "flex", alignItems: "center", gap: theme.space(1), flex: "none" }}>
              {typed.typing ? (
                <div style={{ width: 64, flex: "none" }}>
                  <TypeAlone aria-label={`Bonus for ${row.name}`} data-number="" value={bonusText} typedOver="" placeholder="+0" enterKeyHint="done" autoComplete="off" maxLength={3} error={typed.error} onChange={(e) => setBonusText(e.target.value)} />
                </div>
              ) : null}
              <GroupRollButton
                source={JSON.stringify([props.source, bonusText])} name={`${row.name}'s requested roll`}
                capability={{ d20: true, visibility: "request" }} valid={() => !!waitingAsk && typed.bonus !== null && !frozen}
                onRoll={(override) => typed.bonus !== null && props.onDmRoll(typed.typing ? typed.bonus : undefined, override)}
                disabled={(props.blocked ?? typed.waits) !== null}
                title={props.blocked ?? typed.waits ?? undefined}
                busy={page.dmRolls.some((r) => r.holder === row.holder && r.state === "sending")}
              >
                {row.bonus !== null ? `Roll ${signedText(row.bonus)}` : typed.bonus !== null ? `Roll ${d20Text(typed.bonus)}` : "Roll d20"}
              </GroupRollButton>
            </div>
          ) : null}
          {unrolled && s.way === "server" ? (
            <GroupRollButton source={props.source} name={`${row.name}'s roll`} capability={{ d20: true, visibility: "selectable" }} valid={() => !frozen && unrolled} busy={page.rolls.some(roll => roll.state === "sending" && roll.holders.includes(row.holder))} disabled={props.blocked !== null || rowBonus(row, s) === null} title={props.blocked ?? undefined} onRoll={props.onRoll}>
              {row.bonus !== null ? `Roll ${signedText(row.bonus)}` : s.typedBonus !== undefined ? `Roll ${d20Text(s.typedBonus)}` : "Roll d20"}
            </GroupRollButton>
          ) : rollsAgain ? (
            <GroupRollButton source={props.source} name={`${row.name}'s roll`} capability={{ d20: true, visibility: "selectable" }} valid={() => !frozen && !s.gone && (props.reopened || s.status === "notRolled" || s.status === "unknown") === true} busy={page.rolls.some(roll => roll.state === "sending" && roll.holders.includes(row.holder))} disabled={props.blocked !== null || rowBonus(row, s) === null} title={props.blocked ?? undefined} onRoll={props.onRollAgain}>
              {props.reopened || s.status === "unknown" ? "Roll again" : "Roll them"}
            </GroupRollButton>
          ) : null}
          {offersAsk ? (
            <Act disabled={props.blocked !== null || page.requests.some(request => request.state === "sending")} why={props.askable ? undefined : ASK_REFUSED} title={props.blocked ?? undefined} onClick={props.onAskAgain}>
              {unrolled ? "Ask" : "Ask again"}
            </Act>
          ) : null}
          {s.way === "type" || s.status ? (
            <NumberField label={`${row.name}'s total`} enterStays value={s.typed} min={-50} max={100} nullable placeholder="Total" onCommit={(n) => props.onChange(typeTotal(page, row.holder, n))} width={88} unavailable={waits} />
          ) : null}
          {switches ? (
            // The row's switches grow to fill a line they wrap onto, so one that wraps reads as a line of its own, not as left behind by the buttons above it.
            <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: theme.space(1), flex: "1 1 auto" }}>
              {outcome.legendaryLeft > 0 ? (
                <TickBox checked={s.legendary === true} onChange={(legendary) => set({ legendary })} label={`Use Legendary Resistance (${outcome.legendaryLeft} left)`} disabled={waits} />
              ) : null}
              {outcome.evasionApplies ? <TickBox checked={outcome.evasion} onChange={(evasion) => set({ evasion })} label="Evasion" disabled={waits} /> : null}
              {outcome.qualified.map((q) => (
                <TickBox
                  key={q.key}
                  checked={(s.qualifiedOn ?? []).includes(q.key)}
                  onChange={(on) => set({ qualifiedOn: on ? [...(s.qualifiedOn ?? []), q.key] : (s.qualifiedOn ?? []).filter((k) => k !== q.key) })}
                  label={q.words}
                  disabled={waits}
                />
              ))}
              {conditionsAnyway ? (
                <TickBox checked={s.conditions === "on"} onChange={(on) => set({ conditions: on ? "on" : undefined })} label="Give the conditions anyway" disabled={waits} />
              ) : null}
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

export { DAMAGE_TYPES, type DamageType };

/**
 * The Dice panel's notice of the open group save (5.1): "Fireball's save: 2
 * waiting." with Open. An info notice between the roll modes and the
 * creature card, so the DM reads an unfinished group save as a status
 * rather than one more line of the panel (docs/design/design-v1-dice-pass.md 7.8).
 */
export function OpenGroupSave(props: { page: Page; tokens?: RoomState["tokens"] | undefined; scenes?: RoomState["scenes"] | undefined; viewing?: string | null; onOpen(): void }) {
  const view = { tokens: props.tokens ?? {}, scenes: props.scenes ?? {} };
  // The page marks who is gone only while it is open, and a creature can be deleted, or brought back, with this notice alone on screen (US-08).
  const page = markGone(props.page, holdsPageScene(view, props.viewing ?? null, props.page), (row) => rowPresent(props.page, view, row));
  const now = results(page);
  const waiting = page.phase === "setup" ? 0 : page.rows.filter((r) => now.get(r.holder) === null && !stateOf(page, r).gone && awayWords(page, r, view) === null).length;
  const state = openSaveState(page, waiting);
  return (
    // A notice draws no marks of its own, so a plain box carries the one the alignment sweep and the e2e suites find it by.
    <div data-open-group-save="" style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr)" }}>
      <Notice
        tone="info"
        action={
          <Go onClick={props.onOpen}>Open</Go>
        }
      >
        {`${pageTitle(page, props.tokens)}: ${state}.`}
      </Notice>
    </div>
  );
}

/**
 * The newest damage line labelled with the fill's name that someone else
 * rolled (5.4): "Use Bree's 28 (Fireball damage)", whose tap takes its
 * totals, each with its type.
 */
function othersDamage(view: RoomState, me: string, name: string | undefined): { chip: string; text: string } | null {
  if (!name) return null;
  for (let i = view.log.length - 1; i >= 0; i--) {
    const data = view.log[i]!.data;
    if (data?.type !== "dice" || data.rolls.length === 0) continue;
    if (!data.rolls.every((r) => r.label?.startsWith(`${name} damage`))) continue;
    if (data.by === me) return null;
    const total = data.rolls.reduce((n, r) => n + r.total, 0);
    const who = view.members[data.by]?.name ?? "Someone";
    const text = data.rolls.map((r) => `${r.total}${r.label?.includes(", ") ? ` ${r.label.split(", ").at(-1)}` : ""}`).join(" + ");
    return { chip: `Use ${who}'s ${total} (${name} damage)`, text };
  }
  return null;
}

/** The folded "Player view" in the request sheet's words (rolls/logic.ts seenSummary), for a group save's two switches. */
function groupSeen(dcShown: boolean, hasDc: boolean, resultShown: boolean): string {
  if (hasDc && dcShown) return resultShown ? "The DC and pass or fail." : "The DC. Pass or fail hidden.";
  if (hasDc) return resultShown ? "DC hidden. Pass or fail shown." : "DC and pass or fail hidden.";
  return resultShown ? "Pass or fail shown." : "Pass or fail hidden.";
}

/** A roll of this page with its menu of one-roll choices: an Act, or `main` for what the page is for. */
function GroupRollButton(props: { main?: boolean; source: string; name: string; capability: RollModeCapability; valid(): boolean; onRoll(override?: RollModeOverride): void; disabled?: boolean; why?: string; busy?: boolean; busyWords?: string; title?: string; children: string }) {
  const { main, source, name, capability, valid, onRoll, busy = false, busyWords = "Rolling", ...button } = props;
  const room = useRoomStore();
  const viewing = useRoomView((s) => s.sceneId);
  const liveView = useRoomView((s) => s.view);
  const binding = useRollModeMenu({ source: `${viewing}|${source}`, name, capability, dm: true, disabled: button.disabled || busy || button.why !== undefined, valid: () => room.getState().connection === "open" && room.getState().sceneId === viewing && room.getState().view === liveView && valid(), onTap: () => onRoll(), onRoll });
  const own = { ...button, ...binding.kindProps, busy, busyWords, "aria-describedby": binding.describe() };
  return (
    <>
      {main ? <Main {...own} /> : <Act {...own} />}
      {binding.menu}
    </>
  );
}

/** Player-caster damage keeps its public route, including from an older open menu. */
export function groupDamageInvocation(page: Page, view: RoomState, override?: RollModeOverride): { to: "all" | "dm"; rolls: PanelRoll[] } {
  const baseline = damageTo(page, view);
  const selectable = damageTo({ ...page, secret: true }, view) === "dm";
  const to = selectable ? rollModeTo(baseline, baseline, override) : baseline;
  const parsed = parseParts(page.outcome.damage, page.fill?.damageType);
  const named = page.fill ? (to === "dm" ? page.fill.name : publicName(page.fill)) : "Group save";
  return { to, rolls: parsed.ok ? parsed.parts.flatMap((p) => "formula" in p ? [{ formula: p.formula, modeEligible: false, label: cutText(`${named} damage${p.type ? `, ${damageTypeName(p.type)}` : ""}`, 60), ...(p.type ? { type: p.type } : {}) }] : []) : [] };
}
