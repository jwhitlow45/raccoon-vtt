import { useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from "react";
import { useStore } from "zustand";
import { healRevivesDead } from "#shared/migrate.ts";
import type { Actor, HpVisibility, LifeState, Token, TokenKind } from "#shared/model.ts";
import { hpLess } from "#shared/rules/hp.ts";
import type { ActorTarget } from "#shared/protocol.ts";
import { Button, ButtonGhost } from "../../components/Button.tsx";
import { Checkbox } from "../../components/Checkbox.tsx";
import { Chip, ChipRow } from "../../components/Chip.tsx";
import { fieldStyle, NUMBER_FIELD_WIDTH } from "../../components/Field.tsx";
import { Segmented } from "../../components/Segmented.tsx";
import { Tag } from "../../components/Tag.tsx";
import { useTooltip } from "../../components/Tooltip.tsx";
import { usePressGuard } from "../../components/rowsInPlace.ts";
import { refitOn } from "../../components/WholeParts.tsx";
import { critSent, nextRestMode, REST_FIELD_MIN, type EntryStatus } from "../../canvas/barButtons.ts";
import { RestRow, type RestItem } from "../../canvas/RestRow.tsx";
import { VISUALLY_HIDDEN } from "../../lib/a11y.ts";
import { handFocusTo } from "../../lib/handFocus.ts";
import { keyboardFocus } from "../../lib/inputModality.ts";
import { hpDisplay, hpLabel, hpText, type HpView } from "../../lib/tokenView.ts";
import { theme } from "../../lib/theme.ts";
import { useTypedText } from "../../state/reloadHold.ts";
import { useScoped } from "../../state/scope.ts";
import { useRoomActions, useRoomStore, useRoomView } from "../../state/view.ts";
import { applySlot, offeredChips } from "../dice/apply.ts";
import { useChipOwners, useHpChips, useMarkChipApplied } from "../dice/hpChips.ts";
import { defenseSummaryText } from "../dice/damageSummaryLines.ts";
import { DamageSummary } from "../dice/DamageSummary.tsx";
import { resultWords, type HpChip } from "../dice/options.ts";
import { characterHolder, holderOf } from "../dice/targets.ts";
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
import { damagePreview, deadCase, deadLines, entryOperation, entryRefusal, type HpTarget } from "./groupHp.ts";
import { applyEntry, editEntry, entryFor, fillByChip, fillByUse, hpDraftKey, keptDraft, pickEntryMode, startEntry, useHpFill, useKeepHpDraft, useKeptHpDraft, type HpPlace } from "./hpDraft.ts";
import { FIELD_HINT, wholeHintFits, modesFit } from "./entryWords.ts";
import { whose } from "./companionBlocks.ts";
import { hpFocusSpot } from "./hpFocusSpot.ts";
import { HP_MODES, MAX_HP_AMOUNT, parseHpInput, type HpMode } from "./hpInput.ts";
import { useMaxHpChoice } from "./MaxHpChoice.tsx";
import { FieldRow, Note, NumberField, Section, SmallButton } from "./ui.tsx";

/**
 * HP, temporary HP, death saves and life state (design section 9.6). Every
 * change goes through `actor.hp`, `actor.deathSave` or `actor.life`, so the
 * shared rules decide what 0 HP means for this kind of creature.
 */

type HpActor = HpView & Partial<Pick<Actor, "deathSaves">>;

export type HpAccessLevel = "all" | "relative" | "none";

/**
 * The HP entry's target for a single creature: its name, life and maximum feed the entry's lines on the dead (groupHp.ts deadLines).
 * A token names its holder as the Fill chips do (targets.ts holderOf), so Apply marks the chip it filled from.
 */
export function oneTarget(target: { tokenId: string }, access: HpAccessLevel, atZero: boolean, vitals: Pick<HpTarget, "name" | "dead" | "max">, token: Pick<Token, "id" | "actor">): HpTarget;
export function oneTarget(target: { characterId: string }, access: HpAccessLevel, atZero: boolean, vitals: Pick<HpTarget, "name" | "dead" | "max">): HpTarget;
export function oneTarget(target: ActorTarget, access: HpAccessLevel, atZero: boolean, vitals: Pick<HpTarget, "name" | "dead" | "max">, token?: Pick<Token, "id" | "actor">): HpTarget {
  // A token target needs its token, since whether it shows a character decides the holder (a guessed "token:<id>" would miss the character's chips).
  const holder = "tokenId" in target ? holderOf(token!) : characterHolder(target.characterId);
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
  /** The strip shows: the mode toggle in the modes' place, Crit and the newest rolled amount in the quick row, and the feedback in the status line. False while expanded. */
  resting: boolean;
  /** The strip scrolls (5.4), holding under its quick row whatever the row leaves out. */
  scrolls: boolean;
  /** The bar's own candidates, after the entry's in the quick row. */
  items: readonly RestItem[];
  /** The ids the quick row drew (RestRow's fit), or null before its first fit. */
  shown: readonly string[] | null;
  /** Hears the ids the quick row draws, whenever they change. */
  onFit?(shown: readonly string[]): void;
  /** What the entry has to say, for the status line (canvas/barButtons.ts restStatus). */
  onStatus(status: EntryStatus): void;
};

/**
 * The quick entry: a mode, then a number, or math typed straight in
 * (`-7`, `+5`, `=20`, `t5`). `relative` access is the room's "players can
 * apply damage" setting, which allows damage and healing only. With several
 * creatures selected, one entry applies to each of them (groupHp.ts).
 */
export function HpEntry(props: {
  /** One creature, or each of a multi-selection. */
  targets: readonly HpTarget[];
  access: Exclude<HpAccessLevel, "none">;
  /** Where it stands, so the token bar and a panel showing the same creature each keep their own typing through a blackout (hpDraft.ts). */
  place: HpPlace;
  onApplied?(): void;
  /**
   * The field and Apply above the mode buttons, for a short bar, so Apply
   * shows without a scroll on a phone held sideways
   * (docs/design/design-v1-token-panel.md 3.3). Typed math works from the field alone.
   */
  fieldFirst?: boolean;
  rest?: HpRest;
  /** A group's standing note, which the status line shows while the field is empty. */
  standing?: string | null;
  /** More of the field's description, such as a group's notes while the strip rests. */
  describedBy?: string;
  /**
   * In the quick band (QuickBand.tsx): the rolled amounts and Crit in one
   * line of short buttons under the field, an amount's types left to the
   * preview once it is in the field. `oneLine` keeps that line from
   * wrapping, where the band sticks and must not grow. `onDrawn` hears each
   * drawing in its layout effect, since the entry draws a new amount or a
   * preview with no drawing of the band's own. `onUsed` hears an amount go
   * once the server has taken its Apply.
   */
  brief?: { oneLine: boolean; onDrawn(): void; onUsed(): void };
}) {
  const actions = useRoomActions();
  // What was typed before a blackout unmounted the entry comes back with it (hpDraft.ts).
  const key = hpDraftKey(props.place, props.targets);
  const kept = useKeptHpDraft(key);
  const [held, setEntry] = useState(() => startEntry(kept));
  // The words of the last Apply go for good once the entry stands for other creatures, so picking the first ones again asks afresh.
  useEffect(() => setEntry((now) => entryFor(now, key)), [key]);
  const entry = entryFor(held, key);
  const { mode, text, crit } = entry;
  useTypedText(text, "");
  const filled = entry.chip ?? null;
  const setCrit = (next: boolean) => setEntry((now) => ({ ...now, crit: next }));
  useKeepHpDraft(key, keptDraft(entry));
  const modes = props.access === "all" ? HP_MODES : HP_MODES.filter((m) => m.mode === "damage" || m.mode === "heal");
  const preview = text.trim() ? parseHpInput(text, mode, filled) : null;
  const typedDamage = preview?.ok && preview.change.kind === "damage" && preview.change.parts !== undefined;
  const { dice } = useDiceView(typedDamage ? props.targets.filter((target) => target.access !== "none").map((target) => target.target) : []);
  const damage = preview?.ok ? damagePreview(props.targets, preview.change, dice) : null;
  // At 0 HP and dying or stable, damage can be a critical hit: two failed death saves.
  const atZero = props.targets.some((t) => t.atZero);
  const showCrit = atZero && (preview?.ok ? preview.change.kind === "damage" : mode === "damage");
  const sendsCrit = critSent({ crit, atZero, mode, preview });
  const reach = new Set(props.targets.filter((t) => t.access !== "none").map((t) => t.holder)).size;
  const suffix = reach > 1 ? `, to each of ${reach}` : "";

  // Typed math such as =12 may ask for what this viewer cannot send, which shows at once in the summary's place.
  const refusal = preview?.ok ? entryRefusal(props.access, preview.change, props.targets.length) : null;
  // What will be sent decides the lines on the dead: the typed text once it parses and may go, the chosen mode otherwise.
  const revives = useRoomView((s) => healRevivesDead(s.view?.meta.settings ?? {}));
  const dm = useRoomView((s) => s.you?.role === "dm");
  const operation = entryOperation(props.access, mode, preview);
  const lines = deadLines(props.targets, operation, { revives, dm });
  // The newest rolled damage or healing, offered under Damage and Heal (docs/design/design-v1-roll-options.md 4.3).
  const rolled = useHpChips(mode === "damage" || mode === "heal" ? mode : null);
  const markApplied = useMarkChipApplied();
  const applies = useScoped(applySlot);
  const chips = offeredChips(rolled, useStore(applies, (s) => s.rolls), props.targets);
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

  const fillFrom = (chip: HpChip) => setEntry((now) => fillByUse(now, chip, props.targets));
  const pickMode = (next: HpMode) => setEntry((now) => pickEntryMode(now, next));
  const apply = (at: number) => {
    const used = (lineIds: readonly string[]) => {
      markApplied(lineIds);
      props.brief?.onUsed();
    };
    const next = applyEntry(entry, { env: { actions, applies, markApplied: used }, targets: props.targets, access: props.access, key, at });
    if (next.applied) {
      // Apply turns off with the field empty again, and a focused button that turns off drops the focus to the page. The field is where the next amount goes, as after Enter in it. A press that sent nothing leaves it on Apply.
      const form = formRef.current;
      const on = form?.ownerDocument.activeElement;
      if (on?.matches('[type="submit"]') && form?.contains(on) && keyboardFocus(on)) field.current?.focus();
    }
    setEntry(next.state);
    if (next.applied) props.onApplied?.();
  };
  // Why nothing went, or whom the last Apply left out, where the entry's errors stand.
  const why = entry.error ?? refusal ?? entry.told?.words ?? null;

  /*
   * The status line reads what the entry would say (canvas/barButtons.ts
   * restStatus), handed up before paint, so the strip's header never
   * draws a frame behind the field. The primitives key it, since a new
   * object each render would hand it up on every render.
   */
  const left = props.targets.filter((t) => t.access === "none").map((t) => t.name);
  const said = {
    error: why,
    dead: deadCase(props.targets, operation, { revives, dm }),
    preview: refusal === null && preview?.ok ? damage ? damage.parts.map((part) => `${part.original !== undefined ? `${part.original} to ` : ""}${part.amount} ${part.label}`).join(" + ") : preview.summary : null,
    defenseWords: damage ? [...damage.defenses.map(defenseSummaryText), ...damage.targets.map((target) => `${target.name}: ${target.amount} damage (${target.defenses.map(defenseSummaryText).join(". ")})`)] : [],
    typed: text.trim() !== "",
    crit: sendsCrit,
    reach,
    left,
    standing: props.standing ?? null,
  };
  const saidKey = JSON.stringify(said);
  const onStatus = rest?.onStatus;
  useLayoutEffect(() => {
    if (onStatus) onStatus(JSON.parse(saidKey) as EntryStatus);
  }, [onStatus, saidKey]);

  /*
   * Tab and a screen reader follow what shows: the field first in the
   * short layout, the modes first otherwise, in the page's own order. A
   * flip while focus is inside the entry, as the window is resized or alert
   * cards come and go, keeps that order and shows the new one by CSS order
   * alone, since moving the focused element would drop its focus
   * (docs/design/design-v1-token-window.md 5.8). Once focus leaves, the order
   * follows what shows again.
   */
  const fieldFirst = props.fieldFirst === true;
  const formRef = useRef<HTMLFormElement>(null);
  const words = useWholeWords(formRef, field);
  const onDrawn = props.brief?.onDrawn;
  useLayoutEffect(() => onDrawn?.());
  const [fieldFirstInPage, setFieldFirstInPage] = useState(fieldFirst);
  useLayoutEffect(() => {
    if (fieldFirstInPage === fieldFirst) return;
    const active = document.activeElement;
    if (active && formRef.current?.contains(active)) return;
    setFieldFirstInPage(fieldFirst);
  }, [fieldFirst, fieldFirstInPage]);
  const modeButtons = (
    <Segmented<HpMode>
      key="modes"
      label="What the number does"
      even
      value={mode}
      options={modes.map((m) => ({ value: m.mode, label: words.modes.whole ? m.label : m.short, name: m.name, chosenStyle: modeLook(m.mode) }))}
      pairs={words.modes.pairs}
      onChange={pickMode}
      style={{ order: fieldFirst ? 1 : 0 }}
    />
  );
  // The strip's own sentences show in its header, so the field is described by the entry's whole ones (3.3).
  const describedBy = [resting ? descriptionId : null, props.describedBy ?? null].filter((id) => id !== null).join(" ") || undefined;
  // The toggle's slot stays in place while it is empty, so the field after it is never mounted afresh.
  const leadParts = (
    <>
      {resting ? <ModeToggle mode={mode} onPick={() => pickMode(nextRestMode(mode))} /> : null}
      <input
        ref={field}
        aria-label="HP change"
        aria-describedby={describedBy}
        data-rest-field=""
        // An amount left half typed waits for the next press, so entering it keeps its caret (lib/numberEntry.ts).
        data-entry=""
        value={text}
        inputMode={mode === "damage" ? "text" : "numeric"}
        enterKeyHint="done"
        autoComplete="off"
        // The toggle names the mode in the strip, so its sample alone is enough there.
        placeholder={resting || (!words.hint && (mode === "set" || mode === "temp")) ? MODE_SAMPLE[mode] : FIELD_HINT[mode]}
        onChange={(e) => {
          const typed = e.target.value;
          setEntry((now) => editEntry(now, typed));
        }}
        style={{ ...fieldStyle(), flex: 1, width: 0, minWidth: resting ? REST_FIELD_MIN : undefined }}
      />
      <SmallButton type="submit" tone="primary" disabled={!text.trim() || refusal !== null}>
        Apply
      </SmallButton>
    </>
  );
  const lead = <div style={{ display: "flex", gap: theme.space(1), flex: "1 1 auto", minWidth: 0 }}>{leadParts}</div>;
  // The newest rolled amount for the mode, the one the strip offers (3.3).
  const newest = useNewestChip(chips);
  const shown = (id: string) => rest?.shown == null || rest.shown.includes(id);
  const restItems: RestItem[] = resting
    ? [
        { id: "mode", node: lead },
        ...(showCrit
          ? [
              {
                id: "crit",
                node: (
                  <Button size="sm" pressed={crit} aria-label={CRIT_WORDS} title={CRIT_WORDS} onClick={() => setCrit(!crit)}>
                    {CRIT_SHORT}
                  </Button>
                ),
              },
            ]
          : []),
        ...(newest
          ? [
              {
                id: "useRoll",
                node: (
                  <Button size="sm" aria-label={newest.text} title={newest.text} onClick={() => fillFrom(newest)}>
                    {`Use ${newest.amount}`}
                  </Button>
                ),
              },
            ]
          : []),
        ...rest!.items,
      ]
    : [{ id: "mode", node: lead }];
  // The same wrapper in both states of an upright bar, so the field under it is never mounted afresh.
  const fieldRow = rest ? (
    <div key="field" style={{ order: !resting && fieldFirst ? 0 : 1, minWidth: 0 }}>
      <RestRow items={restItems} onFit={rest.onFit} />
    </div>
  ) : (
    <div key="field" style={{ display: "flex", gap: theme.space(1), order: fieldFirst ? 0 : 1 }}>
      {leadParts}
    </div>
  );
  // The strip's quick row stands in the modes' place, and the scrolling strip holds what the row leaves out under it (5.4).
  const rows = resting ? [fieldRow] : fieldFirstInPage ? [fieldRow, modeButtons] : [modeButtons, fieldRow];
  const brief = props.brief;
  const chipRow = brief || (resting && !rest!.scrolls) ? [] : chips.filter((chip) => !(resting && chip === newest && shown("useRoll")));
  const critBox = showCrit && !brief && (!resting || (rest!.scrolls && !shown("crit")));
  const feedback =
    why ? (
      <Note tone="error">{why}</Note>
    ) : preview?.ok ? (
      damage ? <DamageSummary summary={damage} suffix={suffix} /> : preview.change.kind !== "damage" ? <DamageSummary change={{ kind: preview.change.kind, text: preview.summary }} suffix={suffix} /> : null
    ) : null;

  return (
    <form
      ref={formRef}
      onSubmit={(e) => {
        e.preventDefault();
        apply(e.timeStamp);
      }}
      onBlur={(e) => {
        if (!(e.relatedTarget instanceof Node && e.currentTarget.contains(e.relatedTarget))) setFieldFirstInPage(fieldFirst);
      }}
      style={{ position: "relative", display: "grid", gap: theme.space(1) }}
    >
      <div data-hp-rows="" style={{ display: "grid", gap: theme.space(1) }}>
        {rows}
      </div>
      {brief ? <BriefAmounts chips={chips} onUse={fillFrom} crit={showCrit ? { on: crit, set: setCrit } : null} oneLine={brief.oneLine} /> : null}
      {chipRow.length > 0 ? (
        <ChipRow label="Rolled amounts">
          {chipRow.map((chip) => (
            // A long label wraps inside its chip rather than pushing the entry wider than a phone.
            <div key={chip.lineId} style={{ display: "grid", maxWidth: "100%" }}>
              <Chip onClick={() => fillFrom(chip)}>
                <span style={{ whiteSpace: "normal", textAlign: "center" }}>{chip.text}</span>
              </Chip>
              {chip.breakdown ? <DamageSummary summary={chip.breakdown} /> : null}
            </div>
          ))}
        </ChipRow>
      ) : null}
      {critBox ? <Checkbox checked={crit} onChange={setCrit} label={CRIT_WORDS} /> : null}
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
      {/* Said once as it comes. The strip shows every error in its header, away from the field (3.3). Always mounted, so an Apply's words are heard in each layout. */}
      <span role="status" style={VISUALLY_HIDDEN}>
        {(resting ? why : entry.told?.words) ?? ""}
      </span>
    </form>
  );
}

/** The Crit toggle's and box's words: what a critical hit at 0 HP does. */
const CRIT_WORDS = "Critical Hit (two failed Death Saves)";
/** The same on a button in a line with others, whose name and tooltip are the whole words. */
const CRIT_SHORT = "Crit";

/** Which of the entry's words fit whole (entryWords.ts), measured once laid out and again as the entry or its field changes width, as the field does alone where a phone's strip expands, or the interface font loads. */
function useWholeWords(form: RefObject<HTMLFormElement | null>, field: RefObject<HTMLInputElement | null>): { modes: { whole: boolean; pairs: boolean }; hint: boolean } {
  const [words, setWords] = useState({ modes: { whole: true, pairs: false }, hint: true });
  useLayoutEffect(() => {
    const el = form.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const fit = () => {
      // Not on screen, as in a hidden pane: it is measured as it shows.
      if (el.clientWidth === 0) return;
      const style = field.current ? getComputedStyle(field.current) : null;
      const room = field.current && style ? field.current.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight) : 0;
      const next = { modes: modesFit(el.clientWidth), hint: wholeHintFits(room) };
      setWords((was) => (was.modes.whole === next.modes.whole && was.modes.pairs === next.modes.pairs && was.hint === next.hint ? was : next));
    };
    fit();
    const offs = [refitOn(el, fit), ...(field.current ? [refitOn(field.current, fit)] : [])];
    return () => offs.forEach((off) => off());
  }, [form, field]);
  return words;
}

/**
 * The rolled amounts and Crit in one line of short buttons, 44 px tall, in
 * the quick band. Another member's amount is named, "Use Jake's 42", where
 * the whole line still fits, since two bare numbers do not say whose is
 * whose. An unseen copy of the named line measures that. Every button's
 * name and tooltip say the roll whole.
 */
function BriefAmounts(props: { chips: readonly HpChip[]; onUse(chip: HpChip): void; crit: { on: boolean; set(on: boolean): void } | null; oneLine: boolean }) {
  const { chips, crit } = props;
  const owners = useChipOwners(chips);
  const ghost = useRef<HTMLDivElement>(null);
  const [named, setNamed] = useState(false);
  const short = (chip: HpChip) => `Use ${chip.amount}`;
  const words = (chip: HpChip, whole: boolean) => {
    const owner = whole ? owners.get(chip.lineId) : null;
    return owner ? `Use ${whose(owner)} ${chip.amount}` : short(chip);
  };
  const wanted = chips.map((chip) => words(chip, true)).join("\n");
  useLayoutEffect(() => {
    const el = ghost.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const fit = () => setNamed(el.scrollWidth <= el.clientWidth);
    fit();
    return refitOn(el, fit);
  }, [wanted, crit === null]);
  if (chips.length === 0 && !crit) return null;
  const line: CSSProperties = { display: "flex", gap: theme.space(1), alignItems: "center" };
  return (
    <div {...(chips.length > 0 ? { role: "group", "aria-label": "Rolled amounts" } : null)} data-hp-amounts="" style={{ position: "relative", minWidth: 0 }}>
      {/* No taller than nothing and cut at the line's own width, so it never widens the panel. */}
      <div ref={ghost} aria-hidden style={{ position: "absolute", left: 0, right: 0, height: 0, overflow: "hidden", visibility: "hidden" }}>
        <div style={{ ...line, width: "max-content" }}>
          {chips.map((chip) => (
            <ButtonGhost key={chip.lineId} size="sm" style={{ whiteSpace: "nowrap" }}>
              {words(chip, true)}
            </ButtonGhost>
          ))}
          {crit ? <ButtonGhost size="sm">{CRIT_SHORT}</ButtonGhost> : null}
        </div>
      </div>
      <div style={{ ...line, flexWrap: props.oneLine ? "nowrap" : "wrap" }}>
        {chips.map((chip) => (
          // The whole roll's words after the ones shown, so speech input finds it by either form.
          <Button key={chip.lineId} size="sm" aria-label={chip.text.replace(short(chip), () => words(chip, named))} title={chip.text} onClick={() => props.onUse(chip)} style={{ whiteSpace: "nowrap" }}>
            {words(chip, named)}
          </Button>
        ))}
        {crit ? (
          <Button size="sm" pressed={crit.on} aria-label={CRIT_WORDS} title={CRIT_WORDS} onClick={() => crit.set(!crit.on)}>
            {CRIT_SHORT}
          </Button>
        ) : null}
      </div>
    </div>
  );
}

/** Each mode's sample, the strip's placeholder, since its toggle names the mode, and a narrow entry's. */
const MODE_SAMPLE: Record<HpMode, string> = { damage: "7", heal: "5", set: "20", temp: "5" };

/** Each mode as the strip's toggle draws it, a sign in the mode's color. */
const MODE_SIGN: Record<HpMode, string> = { damage: "\u2212", heal: "+", set: "=", temp: "T" };

/**
 * The strip's mode toggle (3.3, D-261024-10 and 13): one 44 px button that
 * draws the entry's mode as its sign, named and tipped by the mode, and a
 * tap switches Damage and Heal, so an iPhone's number pad, which has no
 * plus key, can heal.
 */
function ModeToggle(props: { mode: HpMode; onPick(): void }) {
  const name = HP_MODES.find((m) => m.mode === props.mode)?.name ?? props.mode;
  const tooltip = useTooltip(name);
  return (
    <>
      <button
        type="button"
        aria-label={name}
        data-rest-mode={props.mode}
        {...tooltip.anchor()}
        onClick={props.onPick}
        style={{
          flex: "none",
          width: theme.touch,
          height: theme.touch,
          display: "grid",
          placeItems: "center",
          padding: 0,
          borderRadius: theme.radius.md,
          ...modeLook(props.mode),
          color: modeColor(props.mode),
          fontFamily: theme.font.body,
          fontSize: theme.font.heading,
          fontWeight: theme.weight.bold,
          lineHeight: 1,
          cursor: "pointer",
        }}
      >
        <span aria-hidden>{MODE_SIGN[props.mode]}</span>
      </button>
      {tooltip.tip}
    </>
  );
}

/** The newest of the entry's rolled amounts, by its place in the log: this viewer's own or another's. */
function useNewestChip(chips: readonly HpChip[]): HpChip | null {
  const log = useRoomView((s) => s.view?.log);
  if (chips.length <= 1) return chips[0] ?? null;
  const at = (chip: HpChip) => log?.findLastIndex((e) => e.id === chip.lineId) ?? -1;
  return chips.reduce((a, b) => (at(b) > at(a) ? b : a));
}

function modeColor(mode: HpMode): string {
  switch (mode) {
    case "damage":
      return theme.color.danger;
    case "heal":
      return theme.color.success;
    case "set":
      return theme.color.accent;
    case "temp":
      return theme.color.ally;
  }
}

/** The chosen mode's faint fill, its color at 20%. Set takes the accent's own tint. The colors are CSS variables, so no alpha can be appended to their hex. */
function modeFill(mode: HpMode): string {
  return mode === "set" ? theme.color.accentTint : `color-mix(in srgb, ${modeColor(mode)} 20%, transparent)`;
}

/** The chosen mode in its own color rather than the accent: red for damage and green for healing carry meaning (docs/design/design-v1-visual.md 2.3). */
function modeLook(mode: HpMode): CSSProperties {
  return { border: `${theme.line.border}px solid ${modeColor(mode)}`, background: modeFill(mode), color: theme.color.text };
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
  return `${hp.cur} of ${hp.max}, ${LIFE_TEXT[life] || hpLabel({ hp, life })}`;
}

/** The HP line: "21 / 27", the Temporary HP and the state. Focusable from script alone: where focus goes once a life button takes itself away (hpFocusSpot.ts). */
function Vitals(props: { hp: { cur: number; max: number; temp: number }; life: LifeState; size: number; style?: CSSProperties; end?: boolean }) {
  const { hp, life } = props;
  return (
    <div data-hp-vitals="" tabIndex={-1} style={{ display: "flex", alignItems: "baseline", gap: theme.space(2), flexWrap: "wrap", fontVariantNumeric: "tabular-nums", ...props.style }}>
      <span style={{ fontSize: props.size, fontWeight: theme.weight.bold }}>{hp.cur}</span>
      <span style={{ color: theme.color.textMuted }}>/ {hp.max}</span>
      {hp.temp > 0 ? <span style={{ color: theme.color.ally, fontWeight: theme.weight.strong }}>+{hp.temp} temp</span> : null}
      {props.end ? <span style={{ flex: 1 }} /> : null}
      <LifeBadge life={life} label={hpLabel({ hp, life })} />
    </div>
  );
}

/**
 * Hit Points' part in the quick band (QuickBand.tsx): the HP line, with
 * `slots` at its right end, and the entry. It shows and changes the same HP
 * as the section in Combat under it, which leaves both out (`rest`). A
 * creature draws it only where HpSection would draw both.
 */
export function HpBand(props: HpSectionProps & { slots: ReactNode; sticks: boolean; onDrawn(): void; onUsed(): void }) {
  const hp = props.actor?.hp;
  const entry = entryTarget(props);
  if (!hp || !entry) return null;
  return (
    <>
      <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: `${theme.space(1)}px ${theme.space(2)}px`, minHeight: theme.touch }}>
        <Vitals hp={hp} life={props.actor?.life ?? "alive"} size={theme.font.heading} style={{ flex: "1 1 auto", minWidth: 0 }} />
        {props.slots}
      </div>
      <div data-search={props.search}>
        <HpEntry targets={[entry.target]} access={entry.access} place="panel" brief={{ oneLine: props.sticks, onDrawn: props.onDrawn, onUsed: props.onUsed }} />
      </div>
    </>
  );
}

/**
 * A creature's Hit Points in Combat. `rest` leaves out the HP line and the
 * entry, which the quick band over it draws (HpBand), and keeps what a turn
 * asks for less often: Max HP and Temporary HP, Death Saves and the life
 * buttons. `onLone` hears whether the one Max HP field of a creature with no
 * HP stands, which the band waits for (QuickBand.tsx useBandWaits).
 */
export function HpSection(props: HpSectionProps & { rest?: boolean; onLone?(stands: boolean): void }) {
  const { actor, access, target } = props;
  const rest = props.rest === true;
  const actions = useRoomActions();
  const spokenId = useId();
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
  const { onLone } = props;
  useLayoutEffect(() => {
    onLone?.(lone);
    // Combat folded shut takes the field with it, and the band need not wait for a field that is gone.
    return () => onLone?.(false);
  }, [onLone, lone]);

  // No HP to show (hpLess): one line, and for a maximum of 0 the field that gives it HP, and nothing else.
  if (less.current) {
    const effect = props.token?.companion !== undefined && props.token.kind === "object";
    return (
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
    );
  }

  return (
    <Section title="Hit Points" search={rest ? undefined : props.search} describedBy={rest && hp ? spokenId : undefined}>
      {rest ? (
        hp ? (
          <span id={spokenId} hidden>
            {vitalsWords(hp, life)}
          </span>
        ) : null
      ) : access.full && hp ? (
        <Vitals hp={hp} life={life} size={theme.font.display} end />
      ) : (
        <div style={{ display: "flex", alignItems: "center", gap: theme.space(2) }}>
          <span style={{ fontSize: theme.font.heading, fontWeight: theme.weight.strong, fontVariantNumeric: "tabular-nums" }}>{hpText(display) ?? "Hidden"}</span>
          {display.kind === "bar" ? <Bar fraction={display.fraction} /> : null}
        </div>
      )}

      {entry && !rest ? <HpEntry targets={[entry.target]} access={entry.access} place="panel" /> : null}

      {access.hp === "all" && hp ? (
        // Side by side at every width (docs/design/design-v1-token-panel.md 3.7): two equal columns, and where a column cannot hold a
        // label beside its field, both labels go above their fields together (globals.css), so the pair never staggers.
        <div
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

      {/* No HP rule kills an object, so its life controls would only ever mark one dead by hand (3.6.6). */}
      {access.life && props.token?.kind !== "object" ? <LifeControls life={life} onLife={(next) => actions.dispatch({ t: "actor.life", target, life: next })} /> : null}
    </Section>
  );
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

function LifeBadge(props: { life: LifeState; label: string }) {
  const text = LIFE_TEXT[props.life] || props.label;
  const tone = props.life === "dead" || props.life === "dying" ? "danger" : props.label === "Bloodied" ? "warning" : "success";
  return <Tag tone={tone}>{text}</Tag>;
}

function Bar(props: { fraction: number }) {
  const color = props.fraction > 0.5 ? theme.color.success : props.fraction > 0.25 ? theme.color.warning : theme.color.danger;
  return (
    <span style={{ flex: 1, height: 8, borderRadius: theme.radius.xs, background: theme.color.surfaceRaised, overflow: "hidden" }}>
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
  const blockedId = useId();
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
        ? "This may have happened. Check the log."
        : rolls.length > 0
          ? resultWords(rolls, "d20")
          : null;
  return (
    <>
      <div style={{ display: "flex", alignItems: "center", flexWrap: "wrap", gap: theme.space(2) }}>
        {props.children}
        <Button
          {...menu.buttonProps}
          ref={(node) => {
            // What holds the row, since the row itself goes with the state it changes.
            if (node) fallback.current = node.closest<HTMLElement>("section") ?? node.closest<HTMLElement>("[role='dialog'][data-bar-mode]");
            menu.buttonProps.ref(node);
          }}
          size="sm"
          busy={waiting || turnWait.shown}
          aria-busy={waiting || turnWait.waits || undefined}
          disabled={blocked !== null || !dice}
          aria-label={waiting ? "Rolling a Death Save" : "Roll a Death Save"}
          aria-describedby={menu.describe(blocked ? blockedId : undefined)}
          style={{ flex: "none", whiteSpace: "nowrap", ...menu.pressStyle }}
        >
          {waiting ? "Rolling…" : "Roll"}
        </Button>
        {menu.menu}
      </div>
      {blocked ? (
        <span id={blockedId} style={{ fontSize: theme.font.small, color: theme.color.textMuted }}>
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
 * The DM's direct life changes. Reviving at 0 HP gives 1 HP, so nobody
 * stands alive at 0. Each button goes with the state it changes, so focus
 * moves to what reads the new state (hpFocusSpot.ts). Not the HP field,
 * where Ctrl+Z would not reach the room's undo, and not the button that
 * comes in its place, where a second Enter would undo the change. A double
 * tap has its second half refused there for the same reason.
 */
function LifeControls(props: { life: LifeState; onLife(life: LifeState): void }) {
  const { life } = props;
  const root = useRef<HTMLDivElement>(null);
  const press = (next: LifeState) => {
    props.onLife(next);
    handFocusTo(() => (root.current ? hpFocusSpot(root.current) : null));
  };
  // Two or three grow to fill their line, so where they do not fit on one, Mark dead never stands alone under the others (LP22-ALIGN-4). Mark dead alone keeps its own width.
  const several = life !== "alive" && life !== "dead";
  const guard = usePressGuard([life]);
  return (
    <div ref={root} data-life-controls="" {...guard} style={{ display: "flex", flexWrap: "wrap", gap: theme.space(1) }}>
      {life !== "alive" ? (
        <SmallButton grow={several} onClick={() => press("alive")}>
          Revive
        </SmallButton>
      ) : null}
      {life === "dying" ? (
        <SmallButton grow={several} onClick={() => press("stable")}>
          Stabilize
        </SmallButton>
      ) : null}
      {life !== "dead" ? (
        <SmallButton grow={several} tone="danger" onClick={() => press("dead")}>
          Mark dead
        </SmallButton>
      ) : null}
    </div>
  );
}
