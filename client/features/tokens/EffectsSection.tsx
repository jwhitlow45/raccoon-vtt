import { useEffect, useId, useMemo, useRef, useState, type CSSProperties, type MouseEvent } from "react";
import { fightStarted } from "#shared/calendar.ts";
import { CONDITION_KEYS, STATUS_KEYS, type ConditionKey, type Effect, type StatusKey } from "#shared/model.ts";
import { MAX_EFFECT_LEVEL, type ActorTarget, type ClientOp, type EffectInput } from "#shared/protocol.ts";
import { CONDITIONS, EXHAUSTION_MAX_LEVEL } from "#shared/srd/conditions.ts";
import type { RulesTextEntry } from "#shared/srd/rules-text.ts";
import { STATUSES } from "#shared/srd/statuses.ts";
import { aboutOf, Act, ActionRow, Add, Leave, Line, Main, Open, Remove, RemoveStep, Step, TickBox, TypeAlone } from "../../components/kinds/index.ts";
import { pictureTile } from "../../components/kinds/look.ts";
import { Markdown } from "../../components/Markdown.tsx";
import { useQuestionUnder } from "../../components/questionUnder.ts";
import { Swatches, type SwatchOption } from "../../components/Swatches.tsx";
import { useSwapGuard } from "../../components/swapGuard.ts";
import { dispatchGesture } from "../../state/actions.ts";
import { fireOps, MAX_TRIGGER, reactionTarget } from "../encounter/ready.ts";
import { ColorInput } from "../scenes/controls.tsx";
import { pressedControl } from "../../lib/handFocus.ts";
import { effectChip, effectCount } from "../../lib/tokenView.ts";
import { useSelectAgain } from "../../lib/selectAgain.ts";
import { useUnsavedSince } from "../../lib/sheetSwipe.ts";
import { GAPS } from "../../lib/kindLooks.ts";
import { theme } from "../../lib/theme.ts";
import { useRoomActions, useRoomUi, useRoomView } from "../../state/view.ts";
import {
  DURATION_MODES,
  MAX_ROUNDS,
  SELF_KEY,
  SPAN_MODES,
  SPAN_UNITS,
  anchorOptions,
  describeDuration,
  describeEnds,
  durationInput,
  emptyForm,
  openingForm,
  durationEdit,
  namesCreature,
  isSpanMode,
  spanSeconds,
  type DurationForm,
  type DurationMode,
  type SelfRef,
  type SpanUnit,
} from "./durations.ts";
import { usePendingNumbers } from "./characterPage.ts";
import { conditionLoss } from "./conditionLoss.ts";
import { effectDirty } from "./effectDirty.ts";
import { EffectIcon } from "./EffectIcon.tsx";
import { SaveEndsFields, sameSave, saveEndsForm, saveEndsText, saveOf, type SaveEndsForm } from "./SaveEndsFields.tsx";
import { FieldRow, Note, NumberField, Section, Select } from "./ui.tsx";
import { useHeld } from "../../components/Held.tsx";
import { usePreview } from "../dm/previewContext.ts";
import { noteConditionUsed, recentConditions } from "./recentConditions.ts";
import { useLabels } from "../../state/labels.ts";

/**
 * Conditions and statuses on a creature (features section 7): one line of
 * boxes that wraps, each with how long it lasts, and Add at its end, so a
 * creature with a few of them still shows its stat block's line without
 * scrolling. A box opens its form, with the SRD 5.2.1 rules text on tap,
 * exhaustion levels, the concentration spell, custom statuses and durations
 * (design 9.5), and Add a picker with the icons.
 */

type EffectKey = Effect["key"];

type Info = { name: string; summary: string; rules?: RulesTextEntry };

function infoOf(key: EffectKey): Info {
  if (key === "custom") return { name: "Custom status", summary: "Your own marker: an emoji or a few letters, a color and a label." };
  if ((CONDITION_KEYS as readonly string[]).includes(key)) {
    const c = CONDITIONS[key as ConditionKey];
    return { name: c.name, summary: c.summary, rules: c.rules };
  }
  const s = STATUSES[key as StatusKey];
  return { name: s.label, summary: s.summary, ...(s.rules ? { rules: s.rules } : {}) };
}

const SAVE_FIELDS = ["on", "ability", "dc", "spell"] as const;

const CUSTOM_COLORS = [
  { color: "#0f766e", name: "Teal" },
  { color: "#1d4ed8", name: "Blue" },
  { color: "#7e22ce", name: "Purple" },
  { color: "#be123c", name: "Red" },
  { color: "#b45309", name: "Orange" },
  { color: "#4d7c0f", name: "Green" },
  { color: "#374151", name: "Gray" },
  { color: "#0e7490", name: "Cyan" },
] as const satisfies readonly SwatchOption[];

/** Four and four, the disks' edge on the column's edge, as each stands in the middle of its 44 px. */
const COLORS_AT_END = { maxWidth: 4 * theme.touch + 3 * theme.space(0.5), marginInlineEnd: -(theme.touch - 28) / 2 };

/** `tile` marks the picker's tile the form was opened from, where Back returns keyboard focus: a recent condition has a second tile in Recent. */
type Detail = { mode: "add"; key: EffectKey; tile: string } | { mode: "edit"; effectId: string };

export function EffectsSection(props: {
  effects: Effect[];
  target: ActorTarget;
  self: SelfRef;
  selfLabel: string;
  canEdit: boolean;
  title?: string;
  /** The room search's anchor id (features/search/entry.ts) on its heading, in both of its looks: the token panel's or a character page's. */
  search?: string;
}) {
  const labels = useLabels();
  const [detail, setDetail] = useState<Detail | null>(null);
  const [picking, setPicking] = useState(false);
  const view = useRoomView((s) => s.view);
  const editing = detail?.mode === "edit" ? props.effects.find((e) => e.id === detail.effectId) : undefined;
  const ui = useRoomUi();
  /** What the open form is of and whether it holds a change, for when the effect goes under it, by another device or an Undo. */
  const form = useRef({ name: "", unsent: false });
  if (editing) form.current.name = nameOf(editing);
  const gone = detail?.mode === "edit" && editing === undefined;
  useEffect(() => {
    if (!gone) return;
    if (form.current.unsent) ui.notify(`${form.current.name} was taken off meanwhile. What you changed on its page is not saved.`);
    setDetail(null);
  }, [gone, ui]);
  const box = useRef<HTMLDivElement>(null);
  const before = useRef({ detail, picking });
  // The form comes up where the boxes were, and Close where Add was, so the second tap of a double tap there does nothing.
  const guard = useSwapGuard(detail?.mode === "add" ? `add ${detail.key}` : editing ? `edit ${editing.id}` : picking ? "picker" : "list");
  /*
   * Opening an effect takes its box away, Back, Add, Save, Remove and It
   * fired take the form away, and Add and Close each other, so a keyboard's
   * focus would fall to the page. It moves to the form's first control,
   * Back, as the form opens, and as it closes to the box it was opened
   * from, else to the end of the line, Add or Close. Only when focus fell
   * to the page, never on the first draw, and only after a press on a
   * control that had focus, as lib/handFocus.ts's hand-offs do: a tap on a
   * phone focuses nothing, and the hand-off moves nothing then.
   */
  const pressFocused = useRef(false);
  const held = {
    onClickCapture(e: MouseEvent) {
      guard.onClickCapture(e);
      if (!e.isPropagationStopped()) pressFocused.current = pressedControl() !== null;
    },
  };
  useEffect(() => {
    const { detail: was, picking: picked } = before.current;
    if (was === detail && picked === picking) return;
    before.current = { detail, picking };
    const pressed = pressFocused.current;
    pressFocused.current = false;
    const at = box.current;
    const active = document.activeElement;
    if (!at || !pressed || (active !== null && active !== document.body)) return;
    // An effect's id may hold any character, a quote among them, so it goes into the selector escaped.
    const row = detail === null && was?.mode === "edit" ? at.querySelector<HTMLElement>(`[data-effect-row="${CSS.escape(was.effectId)}"]`) : null;
    // Back from a new condition's form leaves the picker open, so focus returns to the tile the form was opened from, not to Close.
    const tile = detail === null && was?.mode === "add" ? at.querySelector<HTMLElement>(`[data-effect-tile="${CSS.escape(was.tile)}"]`) : null;
    (row ?? tile ?? at.querySelector("[data-effects-end]")?.querySelector<HTMLElement>("button") ?? at.querySelector<HTMLElement>("button"))?.focus();
  }, [detail, picking]);

  if (detail && (detail.mode === "add" || editing)) {
    return (
      // No box of its own: a hold for the focus hand-off above and the presses it follows, around the section in both of its looks.
      <div ref={box} {...held} style={{ display: "contents" }}>
        <Section title={props.title ?? "Conditions"} search={props.search}>
          <EffectDetail
            key={detail.mode === "add" ? `add:${detail.key}` : `edit:${detail.effectId}`}
            effectKey={detail.mode === "add" ? detail.key : editing!.key}
            existing={editing}
            target={props.target}
            self={props.self}
            selfLabel={props.selfLabel}
            canEdit={props.canEdit}
            onDirty={(unsent) => {
              form.current.unsent = unsent;
            }}
            onDone={() => {
              setDetail(null);
              setPicking(false);
            }}
            // Back leaves the picker as it was, so a tap on it, which sits where the picker's own button was, costs nothing: the tiles are still there and nothing reads as added.
            onBack={() => setDetail(null)}
          />
        </Section>
      </div>
    );
  }

  return (
    <div ref={box} {...held} style={{ display: "contents" }}>
      <Section title={props.title ?? "Conditions"} search={props.search}>
        {props.effects.length === 0 && !props.canEdit ? <Note>None.</Note> : null}
        {props.effects.length > 0 || props.canEdit ? (
          // The role, since Safari drops a list with no markers from what VoiceOver reads.
          <ul role="list" style={{ listStyle: "none", margin: 0, padding: 0, display: "flex", flexWrap: "wrap", alignItems: "center", gap: GAPS.group }}>
            {props.effects.map((effect) => {
              const counted = props.canEdit && effectCount(effect) !== null;
              const lasts = effect.duration ? describeDuration(view, effect.duration, labels) : effect.ends ? describeEnds(view, effect.ends) : null;
              // Its counter has a step beside the box, which says the number.
              const words = counted ? nameOf(effect) : effectChip(effect).label;
              const more = [lasts, effect.hiddenFromPlayers ? "Hidden from players" : null].filter((part) => part !== null).join(" · ");
              return (
                <li key={effect.id} style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: GAPS.dense, minWidth: 0, maxWidth: "100%" }}>
                  <Open open={false} data-effect-row={effect.id} leading={<EffectIcon effect={counted ? { ...effect, level: undefined } : effect} size={24} />} detail={more || undefined} onClick={() => setDetail({ mode: "edit", effectId: effect.id })}>
                    {words}
                  </Open>
                  {counted ? <Count effect={effect} target={props.target} /> : null}
                </li>
              );
            })}
            {props.canEdit ? (
              <li data-effects-end="">
                <Line>{picking ? <Leave onClick={() => setPicking(false)}>Close</Leave> : <Add onClick={() => setPicking(true)}>Add a condition</Add>}</Line>
              </li>
            ) : null}
          </ul>
        ) : null}
        {picking ? (
          <EffectPicker
            present={props.effects}
            onPick={(key, tile) => {
              const existing = key === "custom" ? undefined : props.effects.find((e) => e.key === key);
              setDetail(existing ? { mode: "edit", effectId: existing.id } : { mode: "add", key, tile });
            }}
          />
        ) : null}
      </Section>
    </div>
  );
}

/** An effect's name without the number that counts on it, which its Step shows. */
const nameOf = (effect: Effect) => effectChip({ ...effect, level: undefined }).label;

/**
 * One tap to count a number on an effect up or down, such as rounds or
 * charges left, without opening it. An exhaustion level stays within 1 to 6.
 */
function Count(props: { effect: Effect; target: ActorTarget }) {
  const { effect, target } = props;
  const actions = useRoomActions();
  const exhaustion = effect.key === "exhaustion";
  return (
    <Step
      label={nameOf(effect)}
      value={effectCount(effect) ?? 0}
      min={exhaustion ? 1 : 0}
      max={exhaustion ? EXHAUSTION_MAX_LEVEL : MAX_EFFECT_LEVEL}
      onChange={(level) => actions.dispatch({ t: "actor.effect.update", target, effectId: effect.id, patch: { level } })}
    />
  );
}

const TILE: CSSProperties = { justifyContent: "center", minHeight: 64, fontSize: theme.font.tiny, fontWeight: theme.weight.regular, overflow: "hidden" };

/** Every condition and status as an icon tile. A tap opens its rules text and the form to add it. */
export function EffectPicker(props: { present: Effect[]; onPick(key: EffectKey, tile: string): void }) {
  const has = new Set(props.present.map((e) => e.key));
  // The three this device used last, as they stood when the picker opened, so nothing moves under a tap (docs/design/design-v1-qol.md 3, Q13).
  const [recent] = useState(() => recentConditions());
  // A raw button, so it reads the held group itself: the fieldset stops it but cannot draw it off.
  const off = useHeld();
  const tile = (key: EffectKey, mark: string = key) => {
    const info = infoOf(key);
    const on = has.has(key) && key !== "custom";
    return (
      <button
        key={key}
        type="button"
        data-effect-tile={mark}
        onClick={() => props.onPick(key, mark)}
        disabled={off}
        aria-pressed={on}
        title={info.summary}
        {...pictureTile(on, off, TILE)}
      >
        {/* With no color of its own, the custom tile takes the custom status's default from the effect palette (lib/tokenView.ts). */}
        <EffectIcon effect={{ key, ...(key === "custom" ? { glyph: "+", label: "Custom" } : {}) }} size={26} />
        <span style={{ maxWidth: "100%", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{info.name}</span>
      </button>
    );
  };
  const grid = { display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(76px, 1fr))", gap: theme.space(1) } as const;
  return (
    <div style={{ display: "grid", gap: theme.space(2) }}>
      {recent.length > 0 ? (
        <>
          <Note>Recent</Note>
          <div role="group" aria-label="Recent" style={grid}>
            {recent.map((key) => tile(key, `recent:${key}`))}
          </div>
        </>
      ) : null}
      <Note>Conditions</Note>
      <div style={grid}>{CONDITION_KEYS.map((key) => tile(key))}</div>
      <Note>Statuses</Note>
      <div style={grid}>
        {STATUS_KEYS.map((key) => tile(key))}
        {tile("custom")}
      </div>
    </div>
  );
}

function EffectDetail(props: {
  effectKey: EffectKey;
  existing: Effect | undefined;
  target: ActorTarget;
  self: SelfRef;
  selfLabel: string;
  canEdit: boolean;
  onDirty(dirty: boolean): void;
  onDone(): void;
  onBack(): void;
}) {
  const labels = useLabels();
  const { effectKey: key, existing, target, canEdit } = props;
  const actions = useRoomActions();
  // "View as a player" changes nothing on this device, its recent conditions included.
  const preview = usePreview() !== null;
  const view = useRoomView((s) => s.view);
  const dm = useRoomView((s) => s.you?.role === "dm");
  const info = infoOf(key);
  const options = useMemo(() => anchorOptions(view, props.self, props.selfLabel, labels), [view, props.self, props.selfLabel]);

  /**
   * The fields this user changed. `existing` is the live effect, so another device's change reaches it while this form is
   * open: a field left alone follows it, and one the user changed stays, so Save never sends a stale value over the other
   * device's edit nor drops the user's own.
   */
  const touched = useRef(new Set<string>());
  const touch = <T,>(field: string, set: (value: T) => void) => (value: T) => {
    touched.current.add(field);
    set(value);
  };
  const [level, setLevelRaw] = useState(existing?.level ?? 1);
  /** Any other effect's counter, or null for none. */
  const [counter, setCounterRaw] = useState<number | null>(key === "exhaustion" ? null : (existing?.level ?? null));
  const [spell, setSpellRaw] = useState(existing?.spell ?? "");
  const [label, setLabelRaw] = useState(existing?.label ?? "");
  const [glyph, setGlyphRaw] = useState(existing?.glyph ?? "");
  const [color, setColorRaw] = useState<string>(existing?.color ?? CUSTOM_COLORS[0].color);
  const [hidden, setHiddenRaw] = useState(existing?.hiddenFromPlayers ?? false);
  const [triggerShown, setTriggerShownRaw] = useState(existing?.triggerShown ?? false);
  const [saveForm, setSaveFormRaw] = useState(() => saveEndsForm(existing?.save));
  const setLevel = touch("level", setLevelRaw);
  const setCounter = touch("counter", setCounterRaw);
  const setSpell = touch("spell", setSpellRaw);
  const setLabel = touch("label", setLabelRaw);
  const setGlyph = touch("glyph", setGlyphRaw);
  const setColor = touch("color", setColorRaw);
  const setHidden = touch("hidden", setHiddenRaw);
  const setTriggerShown = touch("triggerShown", setTriggerShownRaw);
  // Each save field is tracked on its own: touching "Against a spell" must not freeze the DC another device changes.
  const setSaveForm = (next: SaveEndsForm) => {
    for (const field of SAVE_FIELDS) if (next[field] !== saveForm[field]) touched.current.add(`save.${field}`);
    setSaveFormRaw(next);
  };
  // A Ready action holds until the start of the creature's own next turn (SRD 5.2.1, "Ready").
  const [form, setForm] = useState<DurationForm>(() =>
    key === "readied" && !existing ? { ...emptyForm(view, options), mode: "turnStart", anchorKey: SELF_KEY } : openingForm(existing, view, options),
  );
  /** An existing duration is only re-resolved once Duration leaves Keep current duration, because resolving restarts its count. */
  const [edited, setEdited] = useState(!existing);
  const durationTouched = edited && form.mode !== "keep";
  const latest = useRef({ view, options });
  latest.current = { view, options };
  const synced = useRef(existing);
  // The text boxes of this form's own that follow. Its number fields look after themselves (ui.tsx).
  const spellBox = useRef<HTMLInputElement>(null);
  const labelBox = useRef<HTMLInputElement>(null);
  const glyphBox = useRef<HTMLInputElement>(null);
  const triggerBox = useRef<HTMLInputElement>(null);
  const selectAgain = useSelectAgain([spellBox, labelBox, glyphBox, triggerBox]);
  useEffect(() => {
    if (!existing || synced.current === existing) return;
    synced.current = existing;
    selectAgain();
    const own = touched.current;
    if (!own.has("level")) setLevelRaw(existing.level ?? 1);
    if (!own.has("counter")) setCounterRaw(key === "exhaustion" ? null : (existing.level ?? null));
    if (!own.has("spell")) setSpellRaw(existing.spell ?? "");
    if (!own.has("label")) setLabelRaw(existing.label ?? "");
    if (!own.has("glyph")) setGlyphRaw(existing.glyph ?? "");
    if (!own.has("color")) setColorRaw(existing.color ?? CUSTOM_COLORS[0].color);
    if (!own.has("hidden")) setHiddenRaw(existing.hiddenFromPlayers ?? false);
    if (!own.has("triggerShown")) setTriggerShownRaw(existing.triggerShown ?? false);
    const live = saveEndsForm(existing.save);
    setSaveFormRaw((now) => ({ on: own.has("save.on") ? now.on : live.on, ability: own.has("save.ability") ? now.ability : live.ability, dc: own.has("save.dc") ? now.dc : live.dc, spell: own.has("save.spell") ? now.spell : live.spell }));
    // An untouched Duration follows too: another device may have added or cleared the count, and Keep current duration only exists while one is there.
    if (!edited) setForm(openingForm(existing, latest.current.view, latest.current.options));
  }, [existing, edited, key, selectAgain]);
  const [rulesOpen, setRulesOpen] = useState(!canEdit);
  const [error, setError] = useState<string | null>(null);
  /** Under Other length of time's fields, so a screen reader reads it with them. */
  const [spanError, setSpanError] = useState<string | null>(null);
  // Only its button sends the effect, so a sheet's swipe springs back while the form holds a change (effectDirty.ts).
  const values = { level, counter, spell, label, glyph, color, hidden, triggerShown };
  const start = useRef(values);
  const startForm = useRef(form);
  const base: typeof values = existing
    ? { level: existing.level ?? 1, counter: key === "exhaustion" ? null : (existing.level ?? null), spell: existing.spell ?? "", label: existing.label ?? "", glyph: existing.glyph ?? "", color: existing.color ?? CUSTOM_COLORS[0].color, hidden: existing.hiddenFromPlayers ?? false, triggerShown: existing.triggerShown ?? false }
    : start.current;
  const baseSave = existing ? saveEndsForm(existing.save) : saveEndsForm(undefined);
  const baseForm = existing ? openingForm(existing, view, options) : startForm.current;
  const numbers = { level, counter, dc: saveForm.dc };
  const { typed, pending } = usePendingNumbers(numbers);
  /** A number still in its field, which the form has only once the field is left. Taken off by someone else before that, the effect takes the field with it. Rounds show only once Duration is a change already. */
  const typing = (Object.keys(numbers) as (keyof typeof numbers)[]).some((k) => typed[k] !== numbers[k]);
  const dirty = typing || effectDirty({ touched: touched.current, values, base, save: saveForm, baseSave, durationEdited: edited, form, baseForm });
  useUnsavedSince({ dirty });
  const { onDirty } = props;
  useEffect(() => {
    onDirty(dirty);
  });

  // Back leaves the form with what was chosen in it, and nothing is sent until Add or Save, so it asks.
  const [asking, setAsking] = useState(false);
  const under = useQuestionUnder(asking ? "asks" : null);
  const back = () => {
    if (!dirty) props.onBack();
    // Pressed again it means no, as every way out does while the question stands.
    else setAsking(!asking);
  };

  const shownLevel = key === "exhaustion" ? level : (counter ?? undefined);
  const chip = effectChip({ key, label: label || undefined, glyph: glyph || undefined, color, level: shownLevel, spell: spell || undefined });

  const submit = () => {
    setAsking(false);
    if (key === "custom" && !label.trim() && !glyph.trim()) {
      setError("Give the status a label or a glyph.");
      return;
    }
    // An untouched duration sends nothing, so an Other length left half typed on a form never opened stays quiet.
    const span = durationTouched ? spanSeconds(form) : null;
    if (span && !span.ok) {
      setSpanError(span.reason);
      return;
    }
    const duration = durationInput(form, options);
    const save = saveOf(saveForm);
    if (dm && !save.ok) {
      setError(save.error);
      return;
    }
    const saveValue = save.ok ? save.save : null;
    if (!existing) {
      const effect: EffectInput = { id: actions.newId(), key };
      if (key === "exhaustion") effect.level = level;
      else if (counter !== null) effect.level = counter;
      if (key === "concentrating" && spell.trim()) effect.spell = spell.trim();
      if (key === "readied" && label.trim()) effect.label = label.trim();
      if (key === "custom") {
        if (label.trim()) effect.label = label.trim();
        if (glyph.trim()) effect.glyph = glyph.trim();
        effect.color = color;
      }
      if (duration) effect.duration = duration;
      if (dm && hidden) effect.hiddenFromPlayers = true;
      if (dm && key === "readied" && triggerShown) effect.triggerShown = true;
      if (dm && saveValue) effect.save = saveValue;
      actions.dispatch({ t: "actor.effect.add", target, effect });
      if (!preview) noteConditionUsed(key);
    } else {
      const patch: Extract<ClientOp, { t: "actor.effect.update" }>["patch"] = {};
      if (key === "exhaustion" && level !== existing.level) patch.level = level;
      if (key !== "exhaustion" && counter !== (existing.level ?? null)) patch.level = counter;
      if (key === "concentrating" && spell.trim() !== (existing.spell ?? "")) patch.spell = spell.trim() || null;
      if (key === "readied" && label.trim() !== (existing.label ?? "")) patch.label = label.trim() || null;
      if (key === "custom") {
        if (label.trim() !== (existing.label ?? "")) patch.label = label.trim() || null;
        if (glyph.trim() !== (existing.glyph ?? "")) patch.glyph = glyph.trim() || null;
        if (color !== existing.color) patch.color = color;
      }
      const change = durationEdit(existing, form, options, edited);
      if (change !== undefined) patch.duration = change;
      if (dm && hidden !== (existing.hiddenFromPlayers ?? false)) patch.hiddenFromPlayers = hidden;
      if (dm && key === "readied" && triggerShown !== (existing.triggerShown ?? false)) patch.triggerShown = triggerShown;
      if (dm && !sameSave(saveValue, existing.save)) patch.save = saveValue;
      if (Object.keys(patch).length > 0) {
        actions.dispatch({ t: "actor.effect.update", target, effectId: existing.id, patch });
      }
    }
    props.onDone();
  };

  /** What a player's Remove asks about, null where it acts at once. */
  const loss = !dm && existing ? conditionLoss([existing]) : null;
  const remove = () => {
    if (existing) actions.dispatch({ t: "actor.effect.remove", target, effectId: existing.id });
    props.onDone();
  };

  // A readied action that fires spends the creature's Reaction, which lives on its initiative row.
  // Whose Reaction it spends: a companion listed under its character spends its own, never Bree's (docs/design/design-v1-combat-flow.md 3.6.8).
  const answer = key === "readied" && existing ? reactionTarget(view, props.self) : null;
  const fire = () => {
    if (existing && answer) dispatchGesture(actions, fireOps({ target, effectId: existing.id, answer }));
    props.onDone();
  };

  return (
    <div {...under.around} style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: theme.space(2) }}>
      <Line>
        <Leave sign="back" onClick={back}>
          Back
        </Leave>
        <EffectIcon effect={{ key, label: chip.label, glyph: chip.glyph, color: chip.color, level: shownLevel }} size={36} />
        <div style={{ flex: "1 1 96px", minWidth: 0, overflowWrap: "anywhere" }}>
          <div style={{ fontSize: theme.font.input, fontWeight: theme.weight.strong, lineHeight: theme.leading.tight }}>{key === "custom" ? chip.label : info.name}</div>
          {info.rules ? <div style={{ fontSize: theme.font.small, color: theme.color.textMuted }}>SRD 5.2.1, {info.rules.source}</div> : null}
        </div>
        {canEdit && existing ? (
          // Away from Save, which ends the form, and at the right, where what removes always stands. A plain condition is one tap to put back, so it has no bin and no red.
          loss !== null ? (
            <Remove about={loss} onRemove={remove}>
              Remove
            </Remove>
          ) : (
            <Act onClick={remove}>Remove</Act>
          )
        ) : null}
      </Line>
      {asking ? (
        <div ref={under.step}>
          <RemoveStep about={aboutOf(values, saveForm, form)} lost="Throw away your changes?" leave="Keep editing" onLeave={() => setAsking(false)} onRemove={props.onBack}>
            Discard
          </RemoveStep>
        </div>
      ) : null}
      <p style={{ margin: 0, fontSize: theme.font.body14 }}>{info.summary}</p>
      {info.rules ? (
        <div>
          <Open open={rulesOpen} onClick={() => setRulesOpen((o) => !o)}>{`Rules text: ${info.rules.title}`}</Open>
          {rulesOpen ? (
            <div
              style={{
                marginTop: theme.space(2),
                padding: `0 ${theme.space(3)}px`,
                borderLeft: `${theme.line.stripe}px solid ${theme.color.border}`,
                color: theme.color.text,
              }}
            >
              <Markdown text={info.rules.text} />
            </div>
          ) : null}
        </div>
      ) : null}
      {existing?.duration ? <Note tone="info">{describeDuration(view, existing.duration, labels)}</Note> : null}
      {existing?.ends ? <Note tone="info">{describeEnds(view, existing.ends)}</Note> : null}
      {existing?.save && !(dm && canEdit) ? <Note tone="info">{saveEndsText(existing.save)}</Note> : null}

      {canEdit ? (
        <>
          {key === "exhaustion" ? (
            <FieldRow label="Exhaustion level" hint={level >= EXHAUSTION_MAX_LEVEL ? "Level 6 is death." : `−${2 * level} to D20 Tests, −${5 * level} ft Speed`}>
              <Step label="Exhaustion level" value={level} min={1} max={EXHAUSTION_MAX_LEVEL} onChange={setLevel} onPending={pending("level")} />
            </FieldRow>
          ) : null}
          {key !== "exhaustion" ? (
            <FieldRow label="Counter" hint="A number on its icon, such as rounds or charges left. Empty for none.">
              <NumberField label="Counter" value={counter ?? undefined} min={0} max={MAX_EFFECT_LEVEL} nullable placeholder="None" onCommit={setCounter} onPending={pending("counter")} width={88} />
            </FieldRow>
          ) : null}
          {key === "readied" ? (
            <FieldRow label="Trigger" fill hint="What it waits for, such as “if the door opens”.">
              <TypeAlone ref={triggerBox} aria-label="Trigger" value={label} maxLength={MAX_TRIGGER} onChange={(e) => setLabel(e.target.value)} />
            </FieldRow>
          ) : null}
          {key === "concentrating" ? (
            <FieldRow label="Spell" fill>
              <TypeAlone ref={spellBox} aria-label="Spell" value={spell} maxLength={80} placeholder="Bless" onChange={(e) => setSpell(e.target.value)} />
            </FieldRow>
          ) : null}
          {key === "custom" ? (
            <>
              <FieldRow label="Label" fill>
                <TypeAlone ref={labelBox} aria-label="Label" value={label} maxLength={80} placeholder="Marked by Vex" onChange={(e) => setLabel(e.target.value)} />
              </FieldRow>
              <FieldRow label="Emoji or letters" hint="Up to 2 characters show on the token.">
                <div style={{ width: 100 }}>
                  <TypeAlone ref={glyphBox} valueAt="middle" aria-label="Emoji or letters" value={glyph} maxLength={8} placeholder="MV" onChange={(e) => setGlyph(e.target.value)} />
                </div>
              </FieldRow>
              <FieldRow label="Color">
                <Swatches label="Color" value={color} options={CUSTOM_COLORS} onChange={setColor} style={COLORS_AT_END} />
              </FieldRow>
              <FieldRow label="Any color">
                <ColorInput atOnce label="Any color" value={color.slice(0, 7)} onChange={setColor} />
              </FieldRow>
            </>
          ) : null}
          {dm && key === "readied" ? (
            <TickBox
              checked={triggerShown}
              onChange={setTriggerShown}
              label="Show the trigger to players"
              help="On a creature no player owns, players otherwise see only that it readied."
            />
          ) : null}
          {dm ? <SaveEndsFields form={saveForm} onChange={setSaveForm} onPending={pending("dc")} /> : null}
          {dm ? (
            <TickBox
              checked={hidden}
              onChange={setHidden}
              label="Hidden from players"
              help="Players never see it, the creature's owner included, and the log keeps it to the DM."
            />
          ) : null}
          <DurationFields
            form={form}
            options={options}
            onChange={(f) => {
              setForm(f);
              setEdited(true);
              setSpanError(null);
            }}
            spans={!!view?.clock}
            keep={!!existing && !!(existing.duration || existing.ends)}
            hint={durationHint({ existing, touched: durationTouched, dm, clock: view?.clock, encounter: view?.encounter })}
            spanError={spanError}
          />
          {error ? <Note tone="error">{error}</Note> : null}
          <ActionRow main={<Main onClick={submit}>{existing ? "Save" : "Add"}</Main>} act={answer ? <Act onClick={fire}>It fired: Reaction used</Act> : undefined} />
        </>
      ) : null}
    </div>
  );
}

const MODE_OPTIONS = DURATION_MODES.map((m) => ({ value: m.mode, label: m.label }));
const KEEP_OPTION = { value: "keep" as DurationMode, label: "Keep current duration" };
const SPAN_OPTIONS = SPAN_MODES.map((m) => ({ value: m.mode as DurationMode, label: m.label }));

/** The help under Duration: what keeping a count does, and what the clock means for a time span (docs/design/design-v1-calendar-c2c3.md 3.1). */
function durationHint(o: {
  existing: Effect | undefined;
  touched: boolean;
  dm: boolean;
  clock: { shown?: boolean } | null | undefined;
  encounter: Parameters<typeof fightStarted>[0];
}): string | undefined {
  const lines: string[] = [];
  if (o.existing && !o.touched) {
    if (o.existing.duration) lines.push("Leave as is to keep the current count.");
    else if (o.existing.ends) lines.push("Leave as is to keep its end.");
  }
  if (!o.clock) {
    if (o.dm) lines.push("Start the clock in Time to count minutes and hours.");
  } else {
    if (fightStarted(o.encounter)) lines.push("A length of time ends at the start of the round it reaches. A number of rounds ends on a creature's turn.");
    if (o.dm && o.clock.shown === false) lines.push("Players don't see the date and time, but they see how long this lasts and when it ends.");
  }
  return lines.length > 0 ? lines.join(" ") : undefined;
}

export function DurationFields(props: {
  form: DurationForm;
  options: { key: string; label: string }[];
  onChange(form: DurationForm): void;
  hint?: string;
  /** Whether the viewer's room view holds a clock, so the time spans are listed. */
  spans?: boolean;
  /** Whether the effect has a count or an end to keep, so Keep current duration is the first choice. */
  keep?: boolean;
  /** Why Other length of time's fields hold no time span, linked to them. */
  spanError?: string | null;
}) {
  const { form } = props;
  const errorId = useId();
  const listed = props.spans || isSpanMode(form.mode) ? [...MODE_OPTIONS, ...SPAN_OPTIONS] : MODE_OPTIONS;
  const modes = props.keep ? [KEEP_OPTION, ...listed] : listed;
  return (
    <div style={{ display: "grid", gap: theme.space(1) }}>
      <FieldRow label="Duration" stack hint={props.hint}>
        <Select<DurationMode> label="Duration" value={form.mode} options={modes} onChange={(mode) => props.onChange({ ...form, mode })} />
      </FieldRow>
      {namesCreature(form.mode) ? (
        <FieldRow label={form.mode === "rounds" ? "Counted on" : "Whose turn"} stack>
          <Select<string>
            label={form.mode === "rounds" ? "Counted on whose turns" : "Whose turn"}
            value={form.anchorKey}
            options={props.options.map((o) => ({ value: o.key, label: o.label }))}
            onChange={(anchorKey) => props.onChange({ ...form, anchorKey })}
          />
        </FieldRow>
      ) : null}
      {form.mode === "rounds" ? (
        <FieldRow label="Rounds">
          <NumberField label="Rounds" value={form.rounds} min={1} max={MAX_ROUNDS} onCommit={(n) => n !== null && props.onChange({ ...form, rounds: n })} />
        </FieldRow>
      ) : null}
      {form.mode === "spanOther" ? (
        <>
          {/* The number and its unit share a line that wraps only where the sheet is narrower than 300 px of content. */}
          <div style={{ display: "flex", flexWrap: "wrap", gap: theme.space(2), alignItems: "center" }}>
            <div style={{ flex: "1 1 120px", minWidth: 0 }}>
              <TypeAlone
                type="text"
                inputMode="numeric"
                valueAt="end"
                aria-label="Length"
                aria-describedby={props.spanError ? errorId : undefined}
                value={form.length}
                error={props.spanError != null}
                onChange={(e) => props.onChange({ ...form, length: e.target.value })}
              />
            </div>
            <div style={{ flex: "1 1 140px", minWidth: 0 }}>
              <Select<SpanUnit> label="Unit" value={form.unit} options={SPAN_UNITS} onChange={(unit) => props.onChange({ ...form, unit })} />
            </div>
          </div>
          {props.spanError ? (
            <p id={errorId} style={{ margin: 0, fontSize: theme.font.small, color: theme.color.dangerText }}>
              {props.spanError}
            </p>
          ) : null}
        </>
      ) : null}
    </div>
  );
}
