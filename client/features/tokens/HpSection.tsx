import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import { useStore } from "zustand";
import { keys } from "#shared/keys.ts";
import { hpHolder } from "#shared/landings.ts";
import { healRevivesDead } from "#shared/migrate.ts";
import type { Actor, HpVisibility, LifeState, Token, TokenKind } from "#shared/model.ts";
import { hpLess } from "#shared/rules/hp.ts";
import type { ActorTarget } from "#shared/protocol.ts";
import { createStore } from "zustand/vanilla";
import { fieldRoom, NUMBER_FIELD_WIDTH } from "../../components/Field.tsx";
import { Act, Acts, ChooseFolded, ChooseOne, FillIn, Line, Main, Pill, Remove, TypeAlone } from "../../components/kinds/index.ts";
import { Section as PanelSection, SectionLabel } from "../../components/Panel.tsx";
import { usePressGuard } from "../../components/rowsInPlace.ts";
import { Tag } from "../../components/Tag.tsx";
import { refitOn } from "../../components/WholeParts.tsx";
import { critSent, REST_FIELD_MIN, type EntryStatus, type WaysForm } from "../../canvas/barButtons.ts";
import { measureLabel } from "../../canvas/measureText.ts";
import { RestRow, type RestItem } from "../../canvas/RestRow.tsx";
import { VISUALLY_HIDDEN } from "../../lib/a11y.ts";
import { handFocusTo } from "../../lib/handFocus.ts";
import { keyboardFocus } from "../../lib/inputModality.ts";
import { GAPS, KIND_SIZES } from "../../lib/kindLooks.ts";
import { nearInScrollBox } from "../../lib/reveal.ts";
import { hpDisplay, hpLabel, hpText, type HpView } from "../../lib/tokenView.ts";
import { theme } from "../../lib/theme.ts";
import { useTypedText } from "../../state/reloadHold.ts";
import { scopeSlot, useScoped } from "../../state/scope.ts";
import { useRoomActions, useRoomStore, useRoomUi, useRoomView } from "../../state/view.ts";
import { useUiScale } from "../device/settings.ts";
import { offeredChips, useApplyEnv, type EntryHeard } from "../dice/apply.ts";
import { useChipOwners, useHpChips } from "../dice/hpChips.ts";
import { defenseSummaryText } from "../dice/damageSummaryLines.ts";
import { DamageSummary } from "../dice/DamageSummary.tsx";
import { resultWords, type HpChip } from "../dice/options.ts";
import { landingsRoom } from "../dice/roomLandings.ts";
import { returnedRollMode, RollResultLine } from "../rolls/card.ts";
import { useDicePanel, useRollPresses } from "../dice/useDicePanel.ts";
import { useRollModeMenu } from "../dice/useRollModeMenu.tsx";
import type { RollModeOverride } from "../dice/rollMode.ts";
import { presetFor } from "../dice/presets.ts";
import { useDiceView } from "../dice/useDiceView.ts";
import { useRollBlocked, useRollOption, useRowResult } from "../dice/useRollOption.ts";
import { useTurnWait } from "../combat/turnWait.ts";
import { actorOf, openRecord } from "../combat/logic.ts";
import { useDeathSaveWaits, WAITS_FOR_REGENERATION } from "../combat/state.ts";
import { damagePreview, deadCase, deadLines, entryOperation, entryRefusal, hpReach, leftOut, type HpTarget } from "./groupHp.ts";
import { answerEntry, applyEntry, editEntry, entryFor, entryWay, fillByChip, fillByUse, hpDraftKey, keptDraft, linkedChip, pickWay, settlePick, startEntry, useHpFill, useKeepHpDraft, useKeptHpDraft, useStandingPick, type EntryPress, type HpEntryState, type HpPlace } from "./hpDraft.ts";
import { FIELD_HINT, SHORT_HINT, wholeHintFits } from "./entryWords.ts";
import { whose } from "./companionBlocks.ts";
import { hpFocusSpot } from "./hpFocusSpot.ts";
import { MAX_HP_AMOUNT, parseHpInput, typedMode, waysOf, type HpMode } from "./hpInput.ts";
import { useMaxHpChoice } from "./MaxHpChoice.tsx";
import { FieldRow, Note, NumberField, Section } from "./ui.tsx";

/**
 * HP, temporary HP, death saves and life state (design section 9.6). Every
 * change goes through `actor.hp`, `actor.deathSave` or `actor.life`, so the
 * shared rules decide what 0 HP means for this kind of creature.
 */

type HpActor = HpView & Partial<Pick<Actor, "deathSaves">>;

export type HpAccessLevel = "all" | "relative" | "none";

/**
 * The HP entry's target for a single creature: its name, life and maximum feed the entry's lines on the dead (groupHp.ts deadLines).
 * A token names its holder as the Fill chips do (shared/landings.ts hpHolder), so a press marks the chip it filled from.
 */
export function oneTarget(target: { tokenId: string }, access: HpAccessLevel, atZero: boolean, vitals: Pick<HpTarget, "name" | "dead" | "max">, token: Pick<Token, "id" | "actor">): HpTarget;
export function oneTarget(target: { characterId: string }, access: HpAccessLevel, atZero: boolean, vitals: Pick<HpTarget, "name" | "dead" | "max">): HpTarget;
export function oneTarget(target: ActorTarget, access: HpAccessLevel, atZero: boolean, vitals: Pick<HpTarget, "name" | "dead" | "max">, token?: Pick<Token, "id" | "actor">): HpTarget {
  // A token target needs its token, since whether it shows a character decides the holder (a guessed "token:<id>" would miss the character's chips).
  const holder = "tokenId" in target ? hpHolder(token!) : keys.character(target.characterId);
  return { holder, target, access, atZero, ...vitals };
}

/**
 * An upright phone's bar around the entry (docs/design/design-v1-bar-compact.md
 * 3.3 and 5.3), while it rests as the strip or is expanded from it. The
 * field row stands in the strip's quick row (canvas/RestRow.tsx) in both,
 * so the same field, with its text, caret, focus and the phone's keyboard,
 * carries over as the bar expands and rests.
 */
export type HpRest = {
  /** The strip shows: the field and Apply in one row, with Crit and the newest rolled amount after them, and the feedback in the status line. False while expanded. */
  resting: boolean;
  /** How it shows the ways then (canvas/barButtons.ts waysForm). */
  ways: WaysForm;
  /** The strip scrolls (5.4), holding under its quick row whatever the row leaves out. */
  scrolls: boolean;
  /** The bar's own candidates, after the entry's in the quick row. */
  items: readonly RestItem[];
  /** The ids the quick row drew (RestRow's fit), or null before its first fit. */
  shown: readonly string[] | null;
  /** The header has room for Crit where the row has none left (canvas/barButtons.ts headHoldsCrit). */
  critInHead: boolean;
  /** It has room for Conditions as its icon, and none for Roll (headHoldsConditionsAlone). */
  conditionsInHead?: boolean;
  /** Where the header holds Crit, while it does. The toggle keeps the entry's own state there. */
  critPlace: HTMLElement | null;
  /** Hears the ids the strip's quick row draws, whenever they change. The row of an expanded bar holds the entry alone and isn't told, so as the bar rests the header offers only what the strip's row leaves out. */
  onFit?(shown: readonly string[]): void;
  /** What the entry has to say, for the status line (canvas/barButtons.ts restStatus). */
  onStatus(status: EntryStatus): void;
};

/** A rolled amount the entry offers, and what it does there. */
type Offer = { chip: HpChip; mode: "damage" | "heal" };

/** What a screen reader hears as typed math or a rolled heal picks another way than damage. The frame shows it to the eye. */
const ENTER_SAYS: Record<HpMode, string> = { damage: "", heal: "Enter heals.", set: "Enter sets HP.", temp: "Enter gives Temporary HP." };

/**
 * The quick entry: a frame that says which way the number goes, the field
 * and Apply, or math typed straight in (`-7`, `+5`, `=20`, `t5`), which
 * lights its own way in the frame while it stands in the field. So the
 * frame always says what Apply and Enter will do. `relative` access is the
 * room's "players can apply damage" setting, which allows damage and
 * healing only. With several creatures selected, one entry applies to each
 * of them (groupHp.ts).
 *
 * The frame and the field are the entry's first two rows, and all that
 * comes and goes with what is typed or rolled stands under them, so neither
 * a way nor Apply moves between the number and the tap.
 */
export function HpEntry(props: {
  /** One creature, or each of a multi-selection. */
  targets: readonly HpTarget[];
  access: Exclude<HpAccessLevel, "none">;
  /** Where it stands, so the token bar and a panel showing the same creature each keep their own typing through a blackout (hpDraft.ts). */
  place: HpPlace;
  rest?: HpRest;
  /** How the entry shows the ways while it doesn't rest: a short card folds them into the field's row (canvas/barButtons.ts cardWaysForm). The frame where it isn't said. */
  ways?: WaysForm;
  /** A group's standing note, which the status line shows while the field is empty. */
  standing?: string | null;
  /** More of the field's description, such as a group's notes while the strip rests. */
  describedBy?: string;
  /** The card says what healing does for its one dead creature (groupHp.ts deadHealLine), so the entry doesn't say it again. */
  healingSaid?: boolean;
  /**
   * In the quick band (QuickBand.tsx): the rolled amounts and Crit in one
   * line of short buttons under the rows, an amount's types left to the
   * preview once it is in the field. `oneLine` keeps that line from
   * wrapping, where the band sticks and must not grow. `onDrawn` hears each
   * drawing in its layout effect, since the entry draws a new amount or a
   * preview with no drawing of the band's own. `onUsed` hears an amount go
   * once the server has taken it.
   */
  brief?: { oneLine: boolean; onDrawn(): void; onUsed(): void };
  /** Hears whether the field holds something, before paint, and that it no longer does as the entry goes. */
  onHolds?(holds: boolean): void;
}) {
  const ui = useRoomUi();
  const env = useApplyEnv();
  // What was typed before a blackout unmounted the entry comes back with it (hpDraft.ts).
  const key = hpDraftKey(props.place, props.targets);
  const kept = useKeptHpDraft(key);
  const [held, setEntry] = useState(() => startEntry(kept));
  const settled = (now: HpEntryState) => settlePick(entryFor(now, key), props.targets);
  const entry = settled(held);
  const { text, crit } = entry;
  // The words of the last press go for good once the entry stands for other creatures, so picking the first ones again asks afresh, and so does a way that was picked for creatures it has no more.
  useLayoutEffect(() => {
    if (entry !== held) setEntry(settled);
  });
  useStandingPick(props.place, props.targets, entry);
  useTypedText(text, "");
  const setCrit = (next: boolean) => setEntry((now) => ({ ...now, crit: next }));
  useKeepHpDraft(key, keptDraft(entry));
  const way = entryWay(entry, props.access);
  const preview = text.trim() ? parseHpInput(text, way, linkedChip(entry, way) ?? null) : null;
  const typedDamage = preview?.ok && preview.change.kind === "damage" && preview.change.parts !== undefined;
  const reached = hpReach(props.targets);
  const { dice } = useDiceView(typedDamage ? reached.map((target) => target.target) : []);
  const damage = preview?.ok ? damagePreview(props.targets, preview.change, dice) : null;
  // At 0 HP and dying or stable, damage can be a critical hit: two failed death saves.
  const atZero = entry.waits?.holds?.atZero ?? props.targets.some((t) => t.atZero);
  const showCrit = atZero && way === "damage";
  const sendsCrit = critSent({ crit, atZero, mode: way, preview });
  const reach = reached.length;
  const suffix = reach > 1 ? `, to each of ${reach}` : "";

  // Typed math such as =12 may ask for what this viewer cannot send, and so may a way picked while they had it. It shows at once in the summary's place.
  const refusal = preview ? entryRefusal(props.access, { kind: way }, reach) : null;
  const revives = useRoomView((s) => healRevivesDead(s.view?.meta.settings ?? {}));
  const dm = useRoomView((s) => s.you?.role === "dm");
  const operation = entryOperation(props.access, way, preview);
  const lines = deadLines(props.targets, operation, { revives, dm, healingSaid: props.healingSaid });
  // The newest rolled damage and the newest rolled healing, this viewer's own and another's (docs/design/design-v1-roll-options.md 4.3).
  const rolledDamage = useHpChips("damage");
  const rolledHealing = useHpChips("heal");
  const rolls = useStore(env.applies, (s) => s.rolls);
  const known = useRoomView(landingsRoom);
  const offers: readonly Offer[] = [
    ...offeredChips(rolledDamage, rolls, known, props.targets).map((chip): Offer => ({ chip, mode: "damage" })),
    ...offeredChips(rolledHealing, rolls, known, props.targets).map((chip): Offer => ({ chip, mode: "heal" })),
  ];
  const rest = props.rest;
  const resting = rest?.resting === true;
  const descriptionId = useId();

  // A player's Apply to chip fills the bar's entry of the token it names, as Use would (hpDraft.ts HpFill).
  const fillTarget = props.place === "bar" && props.targets.length === 1 ? props.targets[0]!.target : null;
  const asked = useHpFill(fillTarget && "tokenId" in fillTarget ? fillTarget.tokenId : null);
  const field = useRef<HTMLInputElement>(null);
  const { fill, take } = asked;
  useEffect(() => {
    if (!fill) return;
    take(fill);
    setEntry((now) => fillByChip(now, fill.chip, props.targets));
    if (fill.focus) field.current?.focus();
  }, [fill, take, props.targets]);

  const fillFrom = (offer: Offer) => setEntry((now) => fillByUse(now, offer.chip, props.targets, offer.mode));
  // The entry and what it hears as they stand now, for an answer that comes long after its press. None once it is gone.
  const latest = useRef<{ entry: HpEntryState; used?: (() => void) | undefined } | null>(null);
  useLayoutEffect(() => {
    latest.current = { entry, used: props.brief?.onUsed };
  });
  useLayoutEffect(() => () => void (latest.current = null), []);
  const apply = (at: number, pressed?: HTMLElement) => {
    // Apply goes quiet with the field empty again. The field is where the next amount goes, as after Enter in it.
    const cleared = () => {
      if (pressed?.isConnected && keyboardFocus(pressed)) field.current?.focus();
    };
    const heard = (press: EntryPress, answer: EntryHeard) => {
      for (const words of new Set(answer.refusals.map((refusal) => refusal.text))) ui.notify(words, "error");
      const mine = latest.current?.entry.waits === press;
      // The number was changed meanwhile, or the entry is gone with the selection, so nothing else says what its press came to.
      if (!mine && answer.ask) ui.notify(answer.ask.words, "info");
      if (mine) setEntry((now) => answerEntry(now, press, answer, performance.now()));
      if (!answer.taken) return;
      if (mine && press.holds) cleared();
      latest.current?.used?.();
    };
    const next = applyEntry(entry, { env, targets: props.targets, access: props.access, key, at, heard });
    setEntry(next.state);
    if (next.applied) cleared();
  };
  // Why nothing went, whom the last press left out, or that it changed nothing, where the entry's errors stand.
  const why = entry.error ?? refusal ?? entry.told?.words ?? null;

  /*
   * The status line reads what the entry would say (canvas/barButtons.ts
   * restStatus), handed up before paint, so the strip's header never
   * draws a frame behind the field. The primitives key it, since a new
   * object each render would hand it up on every render.
   */
  const left = props.targets.filter(leftOut).map((t) => t.name);
  const said = {
    error: why,
    dead: deadCase(props.targets, operation, { revives, dm }),
    preview: refusal === null && preview?.ok ? damage ? damage.parts.map((part) => `${part.original !== undefined ? `${part.original} to ` : ""}${part.amount} ${part.label}`).join(" + ") : preview.summary : null,
    defenseWords: damage ? [...damage.defenses.map(defenseSummaryText), ...damage.targets.map((target) => `${target.name}: ${target.amount} damage (${target.defenses.map(defenseSummaryText).join(". ")})`)] : [],
    typed: text.trim() !== "",
    crit: sendsCrit,
    critOffered: showCrit,
    reach,
    left,
    standing: props.standing ?? null,
  };
  const saidKey = JSON.stringify(said);
  const onStatus = rest?.onStatus;
  useLayoutEffect(() => {
    if (onStatus) onStatus(JSON.parse(saidKey) as EntryStatus);
  }, [onStatus, saidKey]);

  const { onHolds } = props;
  useLayoutEffect(() => {
    onHolds?.(said.typed);
    return () => onHolds?.(false);
  }, [onHolds, said.typed]);

  const wholeHint = useWholeHint(field);
  const onDrawn = props.brief?.onDrawn;
  useLayoutEffect(() => onDrawn?.());
  const choices = waysOf(props.access).map((w) => ({ value: w.mode, label: w.label, title: w.name, sign: w.sign, effect: w.mode === "damage" ? ("harm" as const) : w.mode === "heal" ? ("heal" as const) : undefined }));
  const ways = {
    label: "What the number does",
    // What this viewer cannot send is no way of the frame, so nothing in it is lit then, and Apply is off.
    value: choices.some((c) => c.value === way) ? way : null,
    choices,
    onChange: (mode: HpMode) => setEntry((now) => pickWay(now, mode, props.targets)),
  };
  // The bar's one box, where the frame has no room for a row of its own.
  const form = (resting ? rest!.ways : props.ways) ?? "frame";
  const folds = form !== "frame";
  // The strip's own sentences show in its header, so the field is described by the entry's whole ones (3.3).
  const describedBy = [resting ? descriptionId : null, props.describedBy ?? null].filter((id) => id !== null).join(" ") || undefined;
  const leadParts = (
    <>
      {/* Its place stays while it is empty, so the field after it is never mounted afresh. */}
      {folds ? <ChooseFolded<HpMode> {...ways} short={form === "sign"} /> : null}
      <div style={{ flex: "1 1 0", minWidth: resting ? REST_FIELD_MIN : 0, display: "flex" }}>
        <TypeAlone
          ref={field}
          // Beside a sheet on a phone held sideways the card leaves it 46 px, which so still show three digits.
          tight={form === "sign"}
          aria-label="HP change"
          aria-describedby={describedBy}
          data-rest-field=""
          // An amount left half typed waits for the next press, so entering it keeps its caret (lib/numberEntry.ts).
          data-entry=""
          value={text}
          inputMode="text"
          enterKeyHint="done"
          autoComplete="off"
          placeholder={wholeHint && way === "damage" ? FIELD_HINT : SHORT_HINT}
          onChange={(e) => {
            const typed = e.target.value;
            setEntry((now) => editEntry(now, typed));
          }}
        />
      </div>
      <Main busy={entry.waits?.holds != null} busyWords="Applying" busyIn="words" why={text.trim() === "" ? "Type a number first." : refusal !== null ? "What is typed can't be sent." : undefined} onClick={(e) => apply(e.timeStamp, e.currentTarget)}>
        Apply
      </Main>
    </>
  );
  const lead = <div style={{ display: "flex", gap: theme.space(1), flex: "1 1 auto", minWidth: 0 }}>{leadParts}</div>;
  // The newest rolled amount, the one the strip offers (3.3).
  const newest = useNewest(offers);
  const shown = (id: string) => rest?.shown == null || rest.shown.includes(id);
  const restItems: RestItem[] = resting
    ? [
        { id: "mode", node: lead },
        ...(showCrit ? [{ id: "crit", node: <CritPill on={crit} onChange={setCrit} /> }] : []),
        ...(newest
          ? [
              {
                id: "useRoll",
                node: (
                  <FillIn aria-label={newest.chip.text.replace(shortAmount(newest), () => amountWords(newest))} title={newest.chip.text} onClick={() => fillFrom(newest)}>
                    {amountWords(newest)}
                  </FillIn>
                ),
              },
            ]
          : []),
        ...rest!.items,
      ]
    : [{ id: "mode", node: lead }];
  // The same wrapper in both states of an upright bar, so the field under it is never mounted afresh.
  const fieldRow = rest ? <RestRow items={restItems} critInHead={rest.critInHead} conditionsInHead={rest.conditionsInHead} onFit={rest.resting ? rest.onFit : undefined} /> : lead;
  const brief = props.brief;
  // The scrolling strip holds under its quick row what the row leaves out (5.4).
  const offered = brief || (resting && !rest!.scrolls) ? [] : offers.filter((offer) => !(resting && offer === newest && shown("useRoll")));
  const critBox = showCrit && !brief && (!resting || (rest!.scrolls && !shown("crit")));
  const feedback =
    why ? (
      <Note tone="error">{why}</Note>
    ) : preview?.ok ? (
      damage ? <DamageSummary summary={damage} suffix={suffix} /> : preview.change.kind !== "damage" ? <DamageSummary change={{ kind: preview.change.kind, text: preview.summary }} suffix={suffix} /> : null
    ) : null;

  return (
    // Enter in the field sends the form, whose one field needs no submit button for that.
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (text.trim() && refusal === null) apply(e.timeStamp);
      }}
      style={{ position: "relative", display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: theme.space(1) }}
    >
      <div data-hp-rows="" style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: theme.space(1) }}>
        {folds ? null : <ChooseOne<HpMode> {...ways} fill />}
        {fieldRow}
      </div>
      {brief ? <BriefAmounts offers={offers} onUse={fillFrom} crit={showCrit ? { on: crit, set: setCrit } : null} oneLine={brief.oneLine} /> : null}
      {offered.length > 0 ? (
        <Line dense label="Rolled amounts">
          {offered.map((offer) => (
            // A long label wraps inside its box rather than pushing the entry wider than a phone.
            <div key={offer.chip.lineId} style={{ display: "grid", maxWidth: "100%" }}>
              <FillIn onClick={() => fillFrom(offer)}>{offer.chip.text}</FillIn>
              {offer.chip.breakdown ? <DamageSummary summary={offer.chip.breakdown} /> : null}
            </div>
          ))}
        </Line>
      ) : null}
      {resting && showCrit && rest!.critPlace ? createPortal(<CritPill on={crit} onChange={setCrit} />, rest!.critPlace) : null}
      {critBox ? (
        <Line>
          <CritPill on={crit} onChange={setCrit} />
          <span aria-hidden style={{ fontSize: theme.font.small, color: theme.color.textMuted }}>
            {CRIT_DOES}
          </span>
        </Line>
      ) : null}
      {resting ? (
        <>
          {/* Keep the clipped preview at the field's width. Its amount columns cannot fit in a 1 px text box. */}
          <div id={descriptionId} style={{ ...VISUALLY_HIDDEN, width: "100%", whiteSpace: "normal" }}>
            {feedback}
            {lines.map((line) => (
              <Note key={line}>{line}</Note>
            ))}
          </div>
        </>
      ) : (
        <>
          {feedback}
          {lines.map((line) => (
            <Note key={line}>{line}</Note>
          ))}
        </>
      )}
      {/* Said once as it comes. The strip shows every error in its header, away from the field (3.3). Always mounted, so a press's words are heard in each layout. */}
      <span role="status" style={VISUALLY_HIDDEN}>
        {(resting ? why : entry.told?.words) ?? ""}
      </span>
      <span role="status" data-enter-says="" style={VISUALLY_HIDDEN}>
        {refusal === null && (typedMode(text) !== null || entry.chip) ? ENTER_SAYS[way] : ""}
      </span>
    </form>
  );
}

/** What a critical hit at 0 HP does, and the whole words of the toggle that makes one. */
const CRIT_DOES = "Two failed Death Saves";
const CRIT_WORDS = "Critical Hit (two failed Death Saves)";

/** Crit, the same toggle on a card, in the sheet's band and in a phone's strip. Its name and tooltip are the whole words, which only a card has room to show. */
function CritPill(props: { on: boolean; onChange(on: boolean): void }) {
  return (
    <Pill picked={props.on} aria-label={CRIT_WORDS} title={CRIT_WORDS} onClick={() => props.onChange(!props.on)}>
      Crit
    </Pill>
  );
}

/** Whether the field's whole hint fits it (entryWords.ts), measured once laid out and again as the field changes width, as it does where a phone's strip expands, or the interface font loads, and at another interface size. */
function useWholeHint(field: RefObject<HTMLInputElement | null>): boolean {
  const [whole, setWhole] = useState(true);
  const scale = useUiScale();
  useLayoutEffect(() => {
    const el = field.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const fit = () => {
      // Not on screen, as in a hidden pane: it is measured as it shows.
      if (el.clientWidth === 0) return;
      setWhole(wholeHintFits(fieldRoom(el), scale));
    };
    fit();
    return refitOn(el, fit);
  }, [field, scale]);
  return whole;
}

/** How a rolled amount's own words begin (dice/options.ts hpChips). */
function shortAmount(offer: Offer): string {
  return `Use ${offer.chip.amount}`;
}

/** A rolled amount in a line of short buttons. A bare number is damage, so healing says so. */
function amountWords(offer: Offer, owner?: string | null): string {
  return `Use ${owner ? `${whose(owner)} ` : ""}${offer.chip.amount}${offer.mode === "heal" ? " healing" : ""}`;
}

/** The newest rolled damage and the newest rolled healing, whoever rolled them. */
function useNewestOfEach(offers: readonly Offer[]): Offer[] {
  const damage = useNewest(offers.filter((o) => o.mode === "damage"));
  const healing = useNewest(offers.filter((o) => o.mode === "heal"));
  return [damage, healing].filter((o): o is Offer => o !== null);
}

/**
 * The rolled amounts and Crit in one line of short buttons, 44 px tall, in
 * the quick band: with more than two, the newest damage and the newest
 * healing. One amount alone says what it is, "Use 9 (Longsword damage)".
 * Beside another, or where that does not fit, another member's is named,
 * "Use Jake's 42", since two bare numbers do not say whose is whose, and
 * where the names do not fit either the numbers stand bare. Every button's
 * name and tooltip say the roll whole.
 */
function BriefAmounts(props: { offers: readonly Offer[]; onUse(offer: Offer): void; crit: { on: boolean; set(on: boolean): void } | null; oneLine: boolean }) {
  const { crit } = props;
  const each = useNewestOfEach(props.offers);
  const offers = props.offers.length > 2 ? each : props.offers;
  const owners = useChipOwners(offers.map((o) => o.chip));
  const line = useRef<HTMLDivElement>(null);
  // How much the words say: 0 the bare amounts, 1 with their owners' names, 2 the whole roll.
  const [says, setSays] = useState(0);
  const wordsOf = (offer: Offer, much: number) => (much === 2 ? offer.chip.text : amountWords(offer, much === 1 ? owners.get(offer.chip.lineId) : null));
  const most = offers.length === 1 ? 2 : 1;
  const now = Math.min(says, most);
  // The forms differ by their letters alone, so what the line would need with another one is what it needs now and the letters' difference.
  const wider = Array.from({ length: most + 1 }, (_, much) => offers.reduce((sum, o) => sum + Math.ceil(measureLabel(wordsOf(o, much), KIND_SIZES.letters) - measureLabel(wordsOf(o, now), KIND_SIZES.letters)), 0));
  const words = offers.map((o) => wordsOf(o, now)).join("\n");
  useLayoutEffect(() => {
    const el = line.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const fit = () => {
      const boxes = [...el.children] as HTMLElement[];
      const needs = boxes.reduce((sum, b) => sum + b.offsetWidth, 0) + theme.space(1) * Math.max(0, boxes.length - 1);
      if (el.clientWidth > 0) setSays(Math.max(0, wider.findLastIndex((more) => needs + more <= el.clientWidth)));
    };
    fit();
    return refitOn(el, fit);
  }, [words, wider.join(" "), crit === null]); // eslint-disable-line react-hooks/exhaustive-deps
  if (offers.length === 0 && !crit) return null;
  // Each box is as wide as its words on one line, so none grows a second line where the band must not grow.
  const box: CSSProperties = { display: "flex", flex: "none", maxWidth: props.oneLine ? undefined : "100%" };
  return (
    <div ref={line} {...(offers.length > 0 ? { role: "group", "aria-label": "Rolled amounts" } : null)} data-hp-amounts="" style={{ display: "flex", gap: theme.space(1), alignItems: "center", minWidth: 0, flexWrap: props.oneLine ? "nowrap" : "wrap" }}>
      {offers.map((offer) => (
        <div key={offer.chip.lineId} style={box}>
          {/* The whole roll's words after the ones shown, so speech input finds it by either form. */}
          <FillIn aria-label={now === 2 ? offer.chip.text : offer.chip.text.replace(shortAmount(offer), () => wordsOf(offer, now))} title={offer.chip.text} onClick={() => props.onUse(offer)}>
            {wordsOf(offer, now)}
          </FillIn>
        </div>
      ))}
      {crit ? (
        <div style={box}>
          <CritPill on={crit.on} onChange={crit.set} />
        </div>
      ) : null}
    </div>
  );
}

/** The newest of the entry's rolled amounts, by its place in the log: this viewer's own or another's. */
function useNewest(offers: readonly Offer[]): Offer | null {
  const log = useRoomView((s) => s.view?.log);
  if (offers.length <= 1) return offers[0] ?? null;
  const at = (offer: Offer) => log?.findLastIndex((e) => e.id === offer.chip.lineId) ?? -1;
  return offers.reduce((a, b) => (at(b) > at(a) ? b : a));
}

const LIFE_TEXT: Record<LifeState, string> = { alive: "", dying: "Dying", stable: "Stable", dead: "Dead" };

export type HpSectionProps = {
  actor: HpActor | undefined;
  hpVisibility: HpVisibility | undefined;
  target: ActorTarget;
  access: { full: boolean; hp: HpAccessLevel; deathSaves: boolean; life: boolean };
  /** The creature's name, for the entry's lines on the dead. */
  name?: string;
  /** The token, when there is one: an effect companion and every object have no life controls (docs/design/design-v1-combat-flow.md 3.6.6). */
  token?: Pick<Token, "id" | "actor"> & { kind: TokenKind; companion?: unknown };
  /** The room search's anchor id (features/search/entry.ts): the token panel's or a character page's. On the section's heading, or on the entry in the band. */
  search?: string;
};

/** The entry's one target, with what its lines on the dead read, or null for a viewer who may not change the creature's HP. */
function entryTarget(props: HpSectionProps): { target: HpTarget; access: Exclude<HpAccessLevel, "none"> } | null {
  const { actor, target, access, token } = props;
  if (access.hp === "none") return null;
  const hp = actor?.hp;
  const life = actor?.life ?? "alive";
  const atZero = !!hp && hp.cur === 0 && (life === "dying" || life === "stable");
  const vitals = { name: props.name ?? "it", dead: life === "dead", max: hp?.max };
  if ("characterId" in target) return { target: oneTarget(target, access.hp, atZero, vitals), access: access.hp };
  return token ? { target: oneTarget(target, access.hp, atZero, vitals, token), access: access.hp } : null;
}

/** What a creature's HP and state read as in one line, "21 of 27, Healthy". */
function vitalsWords(hp: { cur: number; max: number; temp: number }, life: LifeState): string {
  return `${hp.cur} of ${hp.max}, ${stateWords(hp, life)}`;
}

/** "Healthy", "Bloodied", "Dying", "Stable" or "Dead". */
const stateWords = (hp: { cur: number; max: number; temp: number }, life: LifeState) => LIFE_TEXT[life] || hpLabel({ hp, life });

/**
 * Whose Max HP and Temp HP fields the pencil has open, by creature
 * (hpDraft.ts hpDraftKey), kept for the Room: the pencil stands in the quick
 * band and the fields under it, in Hit Points.
 */
const hpFieldsSlot = scopeSlot(() => createStore<{ open: string | null }>(() => ({ open: null })));

/** Whether a creature's Max HP and Temp HP fields are open, and the pencil's tap. */
function useHpFields(target: ActorTarget): { open: boolean; toggle(): void; show(): void } {
  const store = useScoped(hpFieldsSlot);
  const key = "tokenId" in target ? target.tokenId : target.characterId;
  const open = useStore(store, (s) => s.open === key);
  const show = useCallback(() => store.setState({ open: key }), [store, key]);
  return { open, toggle: () => (open ? store.setState({ open: null }) : show()), show };
}

/** The pencil beside the HP numbers, for whoever may set both. It opens the two fields under the entry's rows, so neither it nor a button of theirs moves. */
function EditHp(props: { target: ActorTarget }) {
  const fields = useHpFields(props.target);
  return (
    <span style={{ marginInlineStart: -theme.space(2) }}>
      <Act alone="bare" icon="edit" aria-expanded={fields.open} onClick={fields.toggle}>
        Edit Max HP and Temp HP
      </Act>
    </span>
  );
}

/**
 * The HP line: "21 / 27", the Temporary HP, the pencil and the state.
 * Focusable from script alone: where focus goes once a life button takes
 * itself away (hpFocusSpot.ts). `brief` is the quick band's, whose one line
 * holds the heading and Mark dead too: the header shows the state there
 * (LifeTag), so this only says it. There "temp" is left out where Mark dead
 * needs its room (globals.css), except for a player, whose own page always
 * says what the number is.
 */
function Vitals(props: { hp: { cur: number; max: number; temp: number }; life: LifeState; size: number; brief?: "roomy" | "always"; edit?: ReactNode }) {
  const { hp, life } = props;
  return (
    <div data-hp-vitals="" tabIndex={-1} style={{ display: "flex", alignItems: "center", gap: theme.space(2), flexWrap: "wrap", fontVariantNumeric: "tabular-nums" }}>
      <span style={{ display: "flex", alignItems: "center", gap: theme.space(2), minWidth: 0 }}>
        {/* The numbers share a baseline, and the pencil centers on them and stays beside them. */}
        <span style={{ display: "flex", alignItems: "baseline", gap: props.brief ? theme.space(1) : theme.space(2), flexWrap: "wrap", minWidth: 0 }}>
          <span style={{ fontSize: props.size, fontWeight: theme.weight.bold }}>{hp.cur}</span>
          <span style={{ color: theme.color.textMuted }}>/ {hp.max}</span>
          {hp.temp > 0 ? (
            <span style={{ color: theme.color.ally, fontWeight: theme.weight.strong }}>
              +{hp.temp}
              <span data-temp-word={props.brief}> temp</span>
            </span>
          ) : null}
        </span>
        {props.edit}
      </span>
      {props.brief ? (
        <span style={VISUALLY_HIDDEN}>{stateWords(hp, life)}</span>
      ) : (
        <>
          <span style={{ flex: 1 }} />
          <LifeTag hp={hp} life={life} />
        </>
      )}
    </div>
  );
}

/**
 * Hit Points' part in the quick band (QuickBand.tsx): one line with the
 * heading, the HP and Mark dead, `slots` on a line of their own, and the
 * entry. It shows and changes the same HP as the section under it, which
 * leaves both out (`rest`). A creature draws it only where HpSection would
 * draw both.
 *
 * The heading and the HP share a line, so the stat block's line under the
 * entry stands high enough to see it open. The heading is as tall as Mark
 * dead, so the two stay in line where long numbers wrap under it. Those
 * come up 4 px under the heading, where nothing is pressed, or a caster's
 * band is too tall to stay at the panel's top (bandSticks.ts). A narrow
 * panel puts the numbers, and the slots beside them, on a line
 * under the two (globals.css).
 */
export function HpBand(props: HpSectionProps & { slots: ReactNode; sticks: boolean; onDrawn(): void; onUsed(): void }) {
  const hp = props.actor?.hp;
  const entry = entryTarget(props);
  const spokenId = useId();
  const dm = useRoomView((s) => s.you?.role === "dm");
  if (!hp || !entry) return null;
  const life = props.actor?.life ?? "alive";
  return (
    <>
      <div style={{ containerType: "inline-size", minWidth: 0 }}>
        <section data-hp-line="" style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr) auto", alignItems: "start", columnGap: theme.space(2), rowGap: theme.space(1) }}>
          <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", columnGap: theme.space(2) }}>
            {/* The numbers beside it say the HP to the eye, so the heading says them only to a screen reader. */}
            <span style={{ alignSelf: "flex-start", display: "flex", alignItems: "center", boxSizing: "border-box", minHeight: theme.touch - theme.space(1), paddingTop: theme.space(1) }}>
              <SectionLabel describedBy={spokenId}>Hit Points</SectionLabel>
            </span>
            <span id={spokenId} data-hp-said="" hidden>
              {vitalsWords(hp, life)}
            </span>
            <Vitals hp={hp} life={life} size={theme.font.heading} brief={dm ? "roomy" : "always"} edit={props.access.hp === "all" ? <EditHp target={props.target} /> : null} />
          </div>
          {changesLife(props) ? <DeadOrBack {...props} /> : null}
          {props.slots ? <div data-band-slots="" style={{ gridColumn: "1 / -1", display: "flex", minWidth: 0 }}>{props.slots}</div> : null}
        </section>
      </div>
      <div data-search={props.search}>
        <HpEntry targets={[entry.target]} access={entry.access} place="panel" brief={{ oneLine: props.sticks, onDrawn: props.onDrawn, onUsed: props.onUsed }} />
      </div>
    </>
  );
}

/**
 * A creature's Hit Points. `rest` leaves out the HP line and the
 * entry, which the quick band over it draws (HpBand), and keeps what a turn
 * asks for less often: Max HP and Temporary HP once the pencil opens them,
 * Death Saves and the life buttons. With none of these it draws nothing. `onLone` hears whether the one Max HP field of a creature with no
 * HP stands, which the band waits for (QuickBand.tsx useBandWaits).
 */
export function HpSection(props: HpSectionProps & { rest?: boolean; onLone?(stands: boolean): void }) {
  const { actor, access, target } = props;
  const rest = props.rest === true;
  const actions = useRoomActions();
  const display = hpDisplay({ actor, hpVisibility: props.hpVisibility, fullAccess: access.full });
  const hp = actor?.hp;
  const life = actor?.life ?? "alive";
  const entry = entryTarget(props);

  // Raising the maximum asks about HP in a row under the field (maxRaise.ts), from either of the two fields below.
  const maxHp = useMaxHpChoice(target, actor);
  // The two draw the field in different places, so a change from elsewhere waits for a number being typed, and for the question it may end in: the field taken away would send it half typed, or lose the number asked about.
  const noHp = hpLess(actor, props.token);
  const less = useRef(false);
  if (!maxHp.typing && !maxHp.row) less.current = noHp;
  const lone = less.current;
  const fields = useHpFields(target);
  // The first HP takes the lone field away, maybe from under someone's focus, so the two fields open in its place.
  const creature = "tokenId" in target ? target.tokenId : target.characterId;
  const loneFor = useRef<string | null>(null);
  if (lone) loneFor.current = creature;
  const gave = !lone && loneFor.current === creature;
  // A number being typed and the question it may end in keep the fields, whatever the pencil says.
  const fieldsOpen = access.hp === "all" && hp !== undefined && !lone && (fields.open || gave || maxHp.typing || maxHp.row !== null);
  const { show } = fields;
  useLayoutEffect(() => {
    if (!gave) return;
    loneFor.current = null;
    show();
  }, [gave, show]);
  const pair = useRef<HTMLDivElement>(null);
  const wereOpen = useRef(fieldsOpen);
  useLayoutEffect(() => {
    // The band may be stuck far down the panel, and the fields then open out of sight above.
    if (fieldsOpen && !wereOpen.current && pair.current) nearInScrollBox(pair.current);
    wereOpen.current = fieldsOpen;
  }, [fieldsOpen]);
  const { onLone } = props;
  useLayoutEffect(() => {
    onLone?.(lone);
    // Once the section goes, the band need not wait for a field that is gone.
    return () => onLone?.(false);
  }, [onLone, lone]);

  // No HP to show (hpLess): one line, and for a maximum of 0 the field that gives it HP, and nothing else.
  if (less.current) {
    const effect = props.token?.companion !== undefined && props.token.kind === "object";
    return (
      <div style={UNDER_HP}>
        <Section title="Hit Points" search={props.search}>
          <Note>{effect ? "No HP: it is an effect." : hp && !noHp ? `HP is ${hp.cur} of ${hp.max}.` : "No HP yet."}</Note>
          {!effect && access.hp === "all" ? (
            <FieldRow label="Max HP">
              <NumberField
                label="Max HP"
                value={hp?.max ?? 0}
                min={0}
                max={MAX_HP_AMOUNT}
                {...maxHp.field}
              />
            </FieldRow>
          ) : null}
          {maxHp.row}
        </Section>
      </div>
    );
  }

  const down = life === "dying" || life === "stable";
  const body = (
    <>
      {rest ? null : access.full && hp ? (
        <Vitals hp={hp} life={life} size={theme.font.display} edit={access.hp === "all" ? <EditHp target={target} /> : null} />
      ) : (
        <div style={{ display: "flex", alignItems: "center", gap: theme.space(2) }}>
          <span style={{ fontSize: theme.font.heading, fontWeight: theme.weight.strong, fontVariantNumeric: "tabular-nums" }}>{hpText(display) ?? "Hidden"}</span>
          {display.kind === "bar" ? <Bar fraction={display.fraction} /> : null}
        </div>
      )}

      {entry && !rest ? <HpEntry targets={[entry.target]} access={entry.access} place="panel" /> : null}

      {fieldsOpen ? (
        // Side by side at every width (docs/design/design-v1-token-panel.md 3.7): two equal columns, and where a column cannot hold a
        // label beside its field, both labels go above their fields together (globals.css), so the pair never staggers.
        <div
          ref={pair}
          role="group"
          aria-label="Maximum and Temporary HP"
          data-rvtt-hp-pair=""
          style={{ display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", columnGap: theme.space(4), containerType: "inline-size" }}
        >
          <LabeledNumber label="Max HP">
            <NumberField
              label="Max HP"
              width="100%"
              value={hp.max}
              min={0}
              max={MAX_HP_AMOUNT}
              {...maxHp.field}
            />
          </LabeledNumber>
          <LabeledNumber label="Temp HP">
            <NumberField
              label="Temporary HP"
              width="100%"
              value={hp.temp}
              min={0}
              max={MAX_HP_AMOUNT}
              onCommit={(n) => n !== null && actions.dispatch({ t: "actor.hp", target, change: { kind: "temp", amount: n } })}
              enterStays
            />
          </LabeledNumber>
        </div>
      ) : null}
      {maxHp.row}

      {life === "dying" && actor?.deathSaves ? (
        <DeathSaves
          saves={actor.deathSaves}
          canEdit={access.deathSaves}
          target={target}
          onChange={(ok, fail) => actions.dispatch({ t: "actor.deathSave", target, ok, fail })}
        />
      ) : null}
      {life === "stable" ? <Note>Stable: Unconscious, but no more Death Saving Throws.</Note> : null}

      {down && changesLife(props) ? <WhileDown life={life} target={target} /> : null}
    </>
  );
  if (!rest)
    return (
      <div style={UNDER_HP}>
        <Section title="Hit Points" search={props.search} aside={changesLife(props) ? <DeadOrBack {...props} /> : undefined}>
          {body}
        </Section>
      </div>
    );
  // It stays with nothing to show, since focus is handed on from it as its last control goes (hpFocusSpot.ts).
  return <PanelSection style={fieldsOpen || down ? UNDER_HP : { display: "none" }}>{body}</PanelSection>;
}

/** The room Hit Points keep from what follows. Their own and not the panel's, since under the quick band they often draw nothing. */
const UNDER_HP: CSSProperties = { paddingBottom: GAPS.groups };

/** Whether the viewer may mark the creature dead or bring it back by hand. Not an object: no HP rule kills one (docs/design/design-v1-combat-flow.md 3.6.6). */
const changesLife = (props: Pick<HpSectionProps, "access" | "token">) => props.access.life && props.token?.kind !== "object";

/**
 * The line over the HP rows of a token's card, for whoever may mark the
 * creature dead. For anyone else the numbers over the rows say what they are.
 * The card stands on the page itself and its name is no heading, so this one
 * comes right after the room's. `alone` it is Mark dead or Revive without
 * the words, where the numbers name the rows or the rows stand over it.
 */
export function HpCardHead(props: Pick<HpSectionProps, "access" | "token" | "actor" | "target"> & { describedBy?: string; alone: boolean; style?: CSSProperties }) {
  if (!props.actor?.hp || !changesLife(props)) return null;
  if (props.alone) return <DeadOrBack {...props} />;
  return <SectionLabel level={2} action={<DeadOrBack {...props} />}>Hit Points</SectionLabel>;
}

/**
 * A number field with its short visible label beside it, one column of the
 * HP pair. The field keeps its own accessible name ("Temporary HP" under
 * the visible "Temp HP"). Its box gives up a few pixels before the label
 * would push it out of its column, for a font whose label runs wider than
 * the pair's switch to labels above allows for.
 */
function LabeledNumber(props: { label: string; children: ReactNode }) {
  return (
    <div data-rvtt-labeled="" style={{ display: "flex", alignItems: "center", columnGap: theme.space(2), rowGap: theme.space(1), minHeight: theme.touch, minWidth: 0 }}>
      <span aria-hidden style={{ fontSize: theme.font.body14, color: theme.color.text, whiteSpace: "nowrap" }}>
        {props.label}
      </span>
      <span style={{ display: "flex", width: NUMBER_FIELD_WIDTH, maxWidth: "100%", minWidth: 0, flexShrink: 1 }}>{props.children}</span>
    </div>
  );
}

/** A creature's state in a word: in its header while the quick band stands under it, else at the end of the HP line. */
export function LifeTag(props: { hp: { cur: number; max: number; temp: number }; life: LifeState }) {
  const { hp, life } = props;
  const tone = life === "dead" || life === "dying" ? "danger" : hpLabel({ hp, life }) === "Bloodied" ? "warning" : "success";
  return <Tag tone={tone}>{stateWords(hp, life)}</Tag>;
}

function Bar(props: { fraction: number }) {
  const color = props.fraction > 0.5 ? theme.color.success : props.fraction > 0.25 ? theme.color.warning : theme.color.danger;
  return (
    <span style={{ flex: 1, height: 8, borderRadius: theme.radius.xs, background: theme.color.surfaceRaised, overflow: "hidden", forcedColorAdjust: "none" }}>
      <span style={{ display: "block", width: `${Math.round(props.fraction * 100)}%`, height: "100%", background: color }} />
    </span>
  );
}

/**
 * Three success and three failure pips. Tapping the third pip of a row
 * fills three, tapping a filled last pip empties it again, so a mistap is
 * one more tap to undo. The rules turn three of either into stable or dead.
 * With the creature as `target`, whoever may change the counts also gets
 * Roll (DeathRoll).
 */
export function DeathSaves(props: { saves: { ok: number; fail: number }; canEdit: boolean; target?: ActorTarget; onChange(ok: number, fail: number): void }) {
  const { ok, fail } = props.saves;
  const pip = (kind: "ok" | "fail", i: number) => (
    <DeathSavePip key={`${kind}${i}`} kind={kind} count={kind === "ok" ? ok : fail} i={i} canEdit={props.canEdit} onSet={(next) => (kind === "ok" ? props.onChange(next, fail) : props.onChange(ok, next))} />
  );
  const note = <Note tapWords>Death Saves{props.canEdit ? ": tap to fill" : ""}</Note>;
  return (
    <div style={{ display: "grid", gap: theme.space(0.5) }}>
      {props.canEdit && props.target ? <DeathRoll target={props.target}>{note}</DeathRoll> : note}
      <div style={{ display: "flex", alignItems: "center", flexWrap: "wrap" }}>
        <span style={{ width: 72, fontSize: theme.font.small, color: theme.color.textMuted }}>Successes</span>
        {[0, 1, 2].map((i) => pip("ok", i))}
      </div>
      <div style={{ display: "flex", alignItems: "center", flexWrap: "wrap" }}>
        <span style={{ width: 72, fontSize: theme.font.small, color: theme.color.textMuted }}>Failures</span>
        {[0, 1, 2].map((i) => pip("fail", i))}
      </div>
    </div>
  );
}

/** One pip. A filled last pip empties on the next press, so its own change holds the second tap of a double tap off, while the pips beside it take a press at once. */
function DeathSavePip(props: { kind: "ok" | "fail"; count: number; i: number; canEdit: boolean; onSet(next: number): void }) {
  const { kind, count, i } = props;
  const filled = i < count;
  const next = filled && i === count - 1 ? i : i + 1;
  const guard = usePressGuard([`${next}`]);
  const color = kind === "ok" ? theme.color.success : theme.color.danger;
  return (
    <button
      type="button"
      {...guard}
      disabled={!props.canEdit}
      // A pip shows a state the reader may not change, so it keeps its colors (D-261101-302). The mark tells the disabled-look sweep.
      data-disabled-look={props.canEdit ? undefined : "readonly"}
      aria-label={`${kind === "ok" ? "Successes" : "Failures"}: set to ${next}`}
      onClick={() => props.onSet(next)}
      style={{
        width: theme.touch,
        height: theme.touch,
        display: "grid",
        placeItems: "center",
        background: "transparent",
        border: "none",
        padding: 0,
        cursor: props.canEdit ? "pointer" : "default",
      }}
    >
      <span style={{ width: 24, height: 24, borderRadius: theme.radius.round, border: `${theme.line.strong}px solid ${color}`, background: filled ? color : "transparent" }} />
    </button>
  );
}

/**
 * The death save row's Roll (docs/design/design-v1-roll-options.md 4.5), beside
 * the row's note, with its result on one line under it. It sends
 * `actor.deathRoll`, which the server rolls and counts from the state
 * then, so nothing follows once the line lands and a heal meanwhile is
 * never overwritten. The row key is the Dice panel's own, so both show
 * the same newest result. It waits, saying why, while this device shows
 * the creature's Regeneration open (docs/design/design-v1-combat-controls.md 2.3).
 */
function DeathRoll(props: { target: ActorTarget; children: ReactNode }) {
  const { target } = props;
  const room = useRoomStore();
  const fallback = useRef<HTMLElement | null>(null);
  const panel = useDicePanel();
  const presses = useRollPresses();
  const dm = useRoomView((s) => s.you?.role === "dm");
  const option = useRollOption();
  const waits = useDeathSaveWaits(target);
  const turnWait = useTurnWait();
  const blocked = useRollBlocked() ?? (waits ? WAITS_FOR_REGENERATION : null);
  const { dice } = useDiceView([target]);
  const row = `deathSave:${"tokenId" in target ? target.tokenId : target.characterId}`;
  const { receipt, rolls, waiting } = useRowResult(row);
  const valid = () => {
    const state = room.getState();
    return state.connection === "open" && !!state.view && actorOf(state.view, target)?.life === "dying";
  };
  const roll = (override?: RollModeOverride) => {
    if (waiting || blocked || !dice) return;
    if (override && !valid()) return;
    // The preset is read at the tap, from the creature's effects then (presets.ts). While its turn's death save is open, the roll settles it (docs/design/design-v1-combat-controls.md 2.3).
    option.deathSave(target, presetFor(dice, target, { kind: "deathSave" }), row, openRecord(dice.view.encounter, actorOf(dice.view, target), "deathSave", turnWait.waits), override);
  };
  const menu = useRollModeMenu({
    source: JSON.stringify([target, dice && actorOf(dice.view, target), dice && openRecord(dice.view.encounter, actorOf(dice.view, target), "deathSave", turnWait.waits), waits, blocked, panel.adv, panel.dis, panel.secret]), name: "Death Save",
    capability: { d20: true, visibility: "creature", manual: { mode: presses.mode } }, dm,
    disabled: waiting || !!blocked || !dice || turnWait.waits, valid,
    // Read as focus moves, since the quick band may have begun or stopped sticking since the row was drawn.
    fallbackFocus: () => (fallback.current ? (hpFocusSpot(fallback.current) ?? fallback.current.closest<HTMLElement>("[role='dialog'][data-bar-mode]")) : null),
    onTap: () => roll(), onRoll: roll,
  });
  const mode = receipt?.state === "committed" && !rolls[0]?.cancelled ? returnedRollMode(receipt.lines) : "";
  const said = blocked
    ? null
    : receipt?.state === "refused"
      ? receipt.text || receipt.message
      : receipt?.state === "unknown"
        ? "This may have happened. Check Chat."
        : rolls.length > 0
          ? resultWords(rolls, "d20")
          : null;
  return (
    <>
      <div style={{ display: "flex", alignItems: "center", flexWrap: "wrap", gap: theme.space(2) }}>
        {props.children}
        <Act
          {...menu.kindProps}
          ref={(node) => {
            // What holds the row, since the row itself goes with the state it changes.
            if (node) fallback.current = node.closest<HTMLElement>("section") ?? node.closest<HTMLElement>("[role='dialog'][data-bar-mode]");
            menu.buttonProps.ref(node);
          }}
          busy={waiting || turnWait.shown}
          busyWords="Rolling a Death Save"
          aria-busy={waiting || turnWait.waits || undefined}
          disabled={!dice}
          why={blocked ?? undefined}
          aria-label="Roll a Death Save"
          aria-describedby={menu.describe()}
        >
          Roll
        </Act>
        {menu.menu}
      </div>
      {blocked ? (
        <span style={{ fontSize: theme.font.small, color: theme.color.textMuted }}>
          {blocked}
        </span>
      ) : said ? (
        <span role="status" style={{ fontSize: theme.font.small, color: receipt?.state === "refused" ? theme.color.dangerText : theme.color.textMuted, overflowWrap: "anywhere" }}>
          <RollResultLine text={said} suffix={mode ? `. ${mode}.` : ""} />
        </span>
      ) : null}
    </>
  );
}

/**
 * Sends a change of a creature's life by the DM's own hand. Reviving at 0 HP
 * gives 1 HP, so nobody stands alive at 0. The button goes with the state it
 * changes, so focus moves to what reads the new state (hpFocusSpot.ts). Not
 * to the HP field, where Ctrl+Z would not reach the room's undo, and not to
 * the button that comes in its place, where a second Enter would undo the
 * change. A double tap has its second half refused there for the same
 * reason.
 */
function useLifePress(target: ActorTarget): { place: RefObject<HTMLSpanElement | null>; press(life: LifeState): void } {
  const actions = useRoomActions();
  const place = useRef<HTMLSpanElement>(null);
  const press = (life: LifeState) => {
    // Read before the change, which on a short token card may draw the button's whole place anew (canvas/TokenActionBar.tsx useBesideHp). The card has no sections.
    const from = place.current?.closest('section, [role="dialog"][data-bar-mode]') ?? place.current;
    actions.dispatch({ t: "actor.life", target, life });
    if (from) handFocusTo(() => hpFocusSpot(from));
  };
  return { place, press };
}

/**
 * Mark dead, or Revive once the creature is dead, at the end of the line
 * that says "Hit Points", or with the numbers on a short card. It stands
 * there in every state, so it is always found in one place and never moves
 * with what a roll offers under the HP.
 */
function DeadOrBack(props: Pick<HpSectionProps, "actor" | "target"> & { describedBy?: string; style?: CSSProperties }) {
  const { place, press } = useLifePress(props.target);
  const dead = props.actor?.life === "dead";
  // One takes the other's place, so the second tap of a double tap would take the first one back.
  const guard = usePressGuard([dead ? "Revive" : "Mark dead"]);
  return (
    <span ref={place} data-dead-or-back="" data-line="" {...guard} style={{ display: "flex", marginInlineStart: "auto", ...props.style }}>
      {dead ? (
        <Act icon="revive" aria-describedby={props.describedBy} onClick={() => press("alive")}>
          Revive
        </Act>
      ) : (
        <Remove quiet sign="dead" asks="undo" onRemove={() => press("dead")}>
          Mark dead
        </Remove>
      )}
    </span>
  );
}

/** What else the DM may do for a creature at 0 HP that is not dead, under its Death Saves. */
function WhileDown(props: { life: LifeState; target: ActorTarget }) {
  const { place, press } = useLifePress(props.target);
  const dying = props.life === "dying";
  const guard = usePressGuard(dying ? ["Stabilize", "Revive"] : ["Revive"]);
  return (
    <span ref={place} data-while-down="" {...guard} style={{ display: "block" }}>
      <Acts>
        {dying ? <Act onClick={() => press("stable")}>Stabilize</Act> : null}
        <Act onClick={() => press("alive")}>Revive</Act>
      </Acts>
    </span>
  );
}
