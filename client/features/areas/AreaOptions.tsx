import { useEffect, useLayoutEffect, useState, type ReactNode } from "react";
import { useStore } from "zustand";
import type { AreaShape, AreaSlows, AreaTemplate, AreaTrigger } from "#shared/model.ts";
import { AREA_MAX_FT, AREA_MIN_FT, canPitch, emanationFootprint, MAX_PITCH, pitchOf, type AreaTemplateInput } from "#shared/rules/aoe.ts";
import { boxDistanceFt, pointCellBox, tokenCellBox } from "#shared/rules/distance.ts";
import { pointerWords } from "../../lib/pointerWords.ts";
import { displayName } from "../../lib/scene.ts";
import { useViewerFog } from "../../canvas/viewerFog.ts";
import { Icon, type IconName } from "../../components/Icon.tsx";
import { Act } from "../../components/kinds/index.ts";
import { Popover, usePopover } from "../../components/Popover.tsx";
import { dismissedBy } from "../../components/popoverRules.ts";
import { MEMBER_COLORS, theme } from "../../lib/theme.ts";
import { useRoomActions, useRoomUi, useRoomView } from "../../state/view.ts";
import { useRoomScope, type RoomScope } from "../../state/scope.ts";
import { trapAreaOf } from "../traps/rules.ts";
import { trapSlot } from "../traps/store.ts";
import { toolShown } from "../modules/gate.ts";
import {
  ChoiceTiles,
  OptInput,
  OptionsStrip,
  OptSwatches,
  PickCloses,
  useOpenInSlot,
  usePopoverFrame,
  useSlotPlace,
  ValueChip,
  type Slot,
  type SlotRun,
  type StripLine,
} from "../measure/controls.tsx";
import { HIDES, OptAct, OptChoose, OptLeave, OptMain, OptRemove, OptTurnOn, Stepper } from "../measure/optionKinds.tsx";
import { CANCEL, FINISH, POPOVER_MIN } from "../../pages/optionsLayout.ts";
import { castFrom, choiceOf, draftCaster, fromOffers, idleHint, withoutDeparted, type AreaCreature } from "./caster.ts";
import { caughtTokens, contextFrom, inAreaEntries, inAreaText } from "./coverage.ts";
import { useLiveGround } from "./liveGround.ts";
import { FromControl, NO_CREATURE } from "./FromControl.tsx";
import { useAreaAsk } from "../dice/cast/AreaAsk.tsx";
import { useGroupSaveStore } from "../dice/groupSave/store.ts";
import { areaTitle, shapeName, SHAPES } from "./labels.ts";
import {
  aimText,
  AREA_TRIGGERS,
  clampPitch,
  draftFromTemplate,
  liveOrigin,
  normalizeTriggers,
  usesFrom,
  wideSnapLabel,
  withSlows,
  type AreaDraft,
  type SnapMode,
} from "./placement.ts";
import { placementHint, presetDraft, searchAreaSpells } from "./presets.ts";
import {
  canEdit,
  cancelDraft,
  castsYours,
  currentTemplate,
  deleteAsks,
  deleteTemplate,
  liveContext,
  openDamage,
  pickAreaShape,
  placeDraft,
  resolvedChoice,
  samplesNow,
  select,
  setChoice,
  setDraft,
  setShared,
  startDraft,
  updateTemplate,
  useAreaScope,
  yourCreatures,
  type AreaEnv,
  type AreaToolState,
} from "./store.ts";
import { useLiveTokens } from "./useLiveTokens.ts";
import { isHex, sceneGrid } from "#shared/rules/grid.ts";
import { useLabels } from "../../state/labels.ts";

/**
 * The area tool's options (docs/design/design-v1-tool-options.md 9.3): its line
 * is the hint, or what the area catches, the "In area" list (features
 * section 9), names as this viewer sees them with allies marked,
 * recomputed as tokens move. Its row holds who the area comes from (the
 * From control, docs/design/design-v1-area-from-character.md), the shape, Place,
 * Cancel and the rest by priority, and its less used settings are always
 * in ⋯ under "More area options". The spell search and Size wait in the
 * shape chip's popover when the row has no room for them.
 */

const SNAPS: readonly { value: SnapMode; label: string }[] = [
  { value: "15", label: "15°" },
  { value: "45", label: "45°" },
  { value: "free", label: "Free" },
];

/** The Rotation snap's choices on this scene: on hexes the wide step is 30 degrees, and says so (placement.ts snapYaw). */
function snapsFor(env: Pick<AreaEnv, "scene">): readonly { value: SnapMode; label: string }[] {
  const grid = sceneGrid(env.scene);
  return isHex(grid) ? SNAPS.map((s) => (s.value === "45" ? { ...s, label: wideSnapLabel(grid) } : s)) : SNAPS;
}


const SHAPE_GLYPHS: Record<AreaShape, IconName> = {
  cone: "areaCone",
  sphere: "areaSphere",
  cylinder: "areaCylinder",
  cube: "areaCube",
  line: "areaLine",
  emanation: "areaEmanation",
};

const SIZES = { words: (ft: number) => `${ft.toLocaleString("en-US")} ft`, all: [`${AREA_MIN_FT} ft`, `${AREA_MAX_FT.toLocaleString("en-US")} ft`] } as const;

const MORE = "More area options";

export function AreaOptions(props: { role: "dm" | "player" }) {
  const area = useAreaScope();
  const st = useStore(area.store);
  const view = useRoomView((s) => s.floorView);
  const sceneId = useRoomView((s) => s.sceneId);
  const youId = useRoomView((s) => s.you?.memberId);
  const actions = useRoomActions();
  const labels = useLabels();
  const scene = sceneId ? view?.scenes[sceneId] : undefined;
  if (!view || !scene || !youId) return null;
  const env: AreaEnv = { actions, view, labels, scene, role: props.role, youId, area };
  if (st.draft && st.forTrap) return <TrapAreaOptions env={env} st={st} draft={st.draft} trapId={st.forTrap} />;
  if (st.draft) return <DraftOptions env={env} st={st} draft={st.draft} />;
  const selected = st.selectedId ? view.templates[st.selectedId] : undefined;
  if (selected && selected.sceneId === scene.id) return <SelectedOptions env={env} st={st} template={selected} />;
  return <IdleOptions env={env} st={st} />;
}

/** What the area catches, as the line's reading: its title in bold, then the "In area" list and what follows it. */
function InArea(props: { env: AreaEnv; t: AreaTemplateInput; moving: boolean; title: string; extra?: ReactNode }) {
  const { env, t } = props;
  // Tokens other members are dragging count where they would drop.
  const live = useLiveTokens();
  // A player's list reads the walls they could know, as the rings the preview draws do (coverage.ts heldWalls).
  const fog = useViewerFog({ scene: env.scene, role: env.role, fog: env.scene.fogEnabled !== false });
  // And it lists only creatures whose rays lie on their live ground (coverage.ts raysLive).
  const ground = useLiveGround(env.scene, env.role);
  const ctx = contextFrom({ tokens: live.tokens, buildChunks: env.view.buildChunks, settings: env.view.meta.settings, live: ground }, env.scene, samplesNow(props.moving || live.moving), fog);
  const ids = caughtTokens(t, ctx, env.scene.id);
  const entries = inAreaEntries(ids, live.tokens, env.view.characters, env.labels);
  return (
    <>
      <strong>{props.title}</strong>
      <span style={{ color: theme.color.textMuted }}> · In area{entries.length ? ` (${entries.length})` : ""}: </span>
      {inAreaText(entries)}
      {props.extra}
    </>
  );
}

function inAreaLine(props: Parameters<typeof InArea>[0]): StripLine {
  return { tone: "reading", content: <InArea {...props} /> };
}

/**
 * The spell search. In the row it is a flexible field whose matches show
 * in a "Spells" popover anchored to it while it has focus and text. In
 * the shape chip's popover, or in ⋯, they show under it. Enter applies
 * the first match.
 *
 * Any close the person makes (Escape, Back, Tab or Shift+Tab out, a
 * press elsewhere, components/popoverRules.ts dismissedBy) dismisses the
 * results, and they stay closed while the field keeps its focus and its
 * words, until the words change, the field is pressed or Down asks for
 * them. Otherwise the focused field with text would open them again at
 * once.
 */
function SpellField(props: { env: AreaEnv; st: AreaToolState; base: () => AreaDraft }) {
  const { env, st } = props;
  const place = useSlotPlace();
  const inRow = place?.at === "row";
  const [dismissed, setDismissed] = useState(false);
  const results = usePopover({
    kind: "dialog",
    onClose: (reason) => {
      if (dismissedBy(reason)) setDismissed(true);
    },
  });
  const [focused, setFocused] = useState(false);
  const typed = st.query.trim() !== "";
  const { show, close, open } = results;
  useOpenInSlot(open);
  useEffect(() => {
    if (inRow && focused && typed && !open && !dismissed) show({ by: "pointer", from: "first" });
    else if (!typed && open) close("state");
  }, [inRow, focused, typed, open, dismissed, show, close]);
  const apply = (name: string) => {
    applySpell(env, props.base(), name);
    close("pick");
  };
  const field = (
    <OptInput
      ref={inRow ? results.anchorProps.ref : undefined}
      label="Spell"
      // In the row the field has no name in sight, so it says that, in a word that fits its least width.
      placeholder={inRow ? "Spell" : "e.g. fireball"}
      value={st.query}
      width={170}
      onChange={(query) => {
        setDismissed(false);
        env.area.store.setState({ query });
      }}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
      onReopen={() => setDismissed(false)}
      onEnter={() => {
        const first = searchAreaSpells(st.query, 1)[0];
        if (first) apply(first.name);
      }}
      popup={inRow ? { expanded: open, controls: results.anchorProps["aria-controls"] } : undefined}
    />
  );
  if (!inRow) {
    return (
      <div style={{ display: "grid", gap: theme.space(1) }}>
        {field}
        {typed ? <SpellResults query={st.query} onPick={apply} /> : null}
      </div>
    );
  }
  return (
    <>
      {field}
      <SpellsPopover handle={results} query={st.query} onPick={apply} />
    </>
  );
}

function SpellsPopover(props: { handle: ReturnType<typeof usePopover>; query: string; onPick(name: string): void }) {
  const frame = usePopoverFrame();
  return (
    <Popover handle={props.handle} side="above" bound={frame.bound} rise={frame.rise} gap={frame.gap} minHeight={POPOVER_MIN} title="Spells">
      <SpellResults query={props.query} onPick={props.onPick} />
    </Popover>
  );
}

/**
 * A spell picked while placing takes the area's caster, or none while From
 * is off, and never falls back to the saved choice. While idle its draft is
 * a new area, which starts from the saved choice (startDraft).
 */
function applySpell(env: AreaEnv, base: AreaDraft, name: string): void {
  const spell = searchAreaSpells(name, 1)[0];
  if (!spell) return;
  setDraft(env, presetDraft(spell, base, draftCaster(base) ?? undefined));
  env.area.store.setState({ query: "" });
}

function SpellResults(props: { query: string; onPick(name: string): void }) {
  const results = searchAreaSpells(props.query, 8);
  return (
    <div role="group" aria-label="Spells" style={{ display: "grid", gap: theme.space(1) }}>
      {results.length === 0 ? <span style={{ color: theme.color.textMuted, fontSize: theme.font.body14 }}>No area spell by that name.</span> : null}
      {results.map((s) => (
        <Act key={s.srdId} line="list" onClick={() => props.onPick(s.name)}>
          {`${s.name}, ${s.size} ft ${shapeName(s.shape)}`}
        </Act>
      ))}
    </div>
  );
}

/**
 * The shape chip, "Shape: Sphere", with the shapes as tiles. Its glyph
 * shows where the row has room, and alone where it has little. While the
 * size waits in its popover, it reads "Sphere 20 ft" where the row holds it.
 */
function ShapeChip(props: { value: AreaShape; size?: number; onChange(shape: AreaShape): void }) {
  return (
    <ValueChip
      label="Shape"
      kind="choice"
      value={props.value}
      options={SHAPES.map((s) => ({ key: s.value, words: s.label, glyph: <Icon name={SHAPE_GLYPHS[s.value]} /> }))}
      hosted={props.size !== undefined ? { words: SIZES.words(props.size), all: SIZES.all } : undefined}
    >
      <PickCloses>
        <ChoiceTiles<AreaShape> label="Shape" value={props.value} options={SHAPES.map((s) => ({ value: s.value, label: s.label, glyph: <Icon name={SHAPE_GLYPHS[s.value]} /> }))} onChange={props.onChange} />
      </PickCloses>
    </ValueChip>
  );
}

/** Degrees per tap when aiming a cone or line up or down. */
const AIM_STEP = 5;

/**
 * Aims a cone or line up or down (features section 9), so a cone can reach
 * a flier. The readout says "30° up" rather than a signed number, which
 * reads as a typo on a phone.
 */
function AimControl(props: { pitch: number; onChange(pitch: number): void }) {
  return (
    <Stepper
      label="Aim up or down"
      value={props.pitch}
      step={AIM_STEP}
      min={-MAX_PITCH}
      max={MAX_PITCH}
      format={aimText}
      less="Aim lower"
      more="Aim higher"
      icons={["chevronDown", "chevronUp"]}
      valueWidth={84}
      onChange={(pitch) => props.onChange(clampPitch(pitch))}
    />
  );
}

/** The line says who hears of it (reminders.ts remindsYou), and starts each switch's words. */
const REMINDERS: SlotRun = { label: "Reminders", help: "The DM and the creature's player are told when it:" };

const TRIGGER_BUTTONS: Record<AreaTrigger, { label: string; hint: string }> = {
  enter: { label: "Enters", hint: "Remind when a creature enters it during a turn" },
  turnStart: { label: "Starts its turn in it", hint: "Remind when a creature starts its turn in it" },
  turnEnd: { label: "Ends its turn in it", hint: "Remind when a creature ends its turn in it" },
};

/**
 * When the log reminds the table that the area hits a creature again
 * (features section 9), under "Reminders" in ⋯. A spell preset sets them
 * where the spell says so, Spirit Guardians on entering and at the end of
 * a turn, and once a turn where the spell says "only once per turn". Once
 * a turn means nothing without a trigger, so it shows only with one.
 */
function triggerSlots(props: {
  value: readonly AreaTrigger[] | undefined;
  once: boolean;
  onChange(next: AreaTrigger[]): void;
  onOnce(next: boolean): void;
}): Slot[] {
  const on = normalizeTriggers(props.value);
  const group = MORE;
  const sub = REMINDERS;
  return [
    ...AREA_TRIGGERS.map(
      (t): Slot => ({
        id: `remind-${t}`,
        priority: 9,
        always: true,
        group,
        sub,
        control: (
          <OptTurnOn on={on.includes(t)} title={TRIGGER_BUTTONS[t].hint} onChange={(next) => props.onChange(next ? normalizeTriggers([...on, t]) : on.filter((x) => x !== t))}>
            {TRIGGER_BUTTONS[t].label}
          </OptTurnOn>
        ),
      }),
    ),
    ...(on.length > 0
      ? [
          {
            id: "remind-once",
            priority: 9,
            always: true,
            group,
            sub,
            control: (
              <OptTurnOn on={props.once} title="Remind about a creature once a turn, whichever comes first" onChange={props.onOnce}>
                Once a turn
              </OptTurnOn>
            ),
          },
        ]
      : []),
  ];
}

type SlowsChoice = AreaSlows["kind"] | "normal";

const SLOWS: readonly { value: SlowsChoice; label: string }[] = [
  { value: "normal", label: "Normal" },
  { value: "difficult", label: "Difficult terrain" },
  { value: "halfSpeed", label: "Half Speed" },
  { value: "quarter", label: "4 ft per foot" },
];

/**
 * How the area changes movement inside it (docs/design/design-v1-movement.md
 * 3.5), in ⋯: Normal, difficult terrain, Spirit Guardians' halved Speed or
 * Plant Growth's 4 ft per foot, set from the spell's preset. "Only the
 * caster's enemies" shows only with a caster to leave out, and a change of
 * kind keeps it, so a player whose copy hides the caster cannot clear it
 * by picking another kind.
 */
function slowSlots(props: { value: AreaSlows | undefined; caster: boolean; onChange(next: AreaSlows | null): void }): Slot[] {
  const v = props.value;
  const kind = (next: SlowsChoice) => props.onChange(next === "normal" ? null : { kind: next, ...(v?.foes ? { foes: true as const } : {}) });
  return [
    more("slows", <OptChoose label="Movement inside" value={v?.kind ?? "normal"} choices={SLOWS} onChange={kind} />),
    ...(v && props.caster
      ? [
          more(
            "slowsFoes",
            <OptTurnOn on={v.foes === true} title="Leave out the caster and creatures on its side" onChange={(foes) => props.onChange({ kind: v.kind, ...(foes ? { foes: true as const } : {}) })}>
              Only the caster's enemies
            </OptTurnOn>,
          ),
        ]
      : []),
  ];
}

/** ", aimed 30° up" after an area's name, or nothing when it is level. */
function aimSuffix(pitch: number): string {
  return pitch === 0 ? "" : `, aimed ${aimText(pitch)}`;
}

/** A slot always in ⋯ under "More area options". */
function more(id: string, control: ReactNode): Slot {
  return { id, priority: 9, always: true, group: MORE, control };
}

/** The idle line without a caster: today's taps. */
const IDLE_HINT = "Tap a token to cast from it, or tap the map. Tap an area on the map to pick it.";

/**
 * The From control's choice: while idle the saved choice, and while placing
 * the area's caster at once (3.4). Off and No caster, and a pick of one of
 * the player's creatures, set the saved choice too. A pick of someone
 * else's token, the area's own caster, does not.
 */
function pickFrom(env: AreaEnv, d: AreaDraft | null, offer: AreaCreature | null): void {
  if (d) setDraft(env, castFrom(sceneGrid(env.scene), d, offer?.tokenId ?? null, env.view.tokens, env.view.meta.settings.feetPerCell));
  if (offer === null) setChoice(env, "none");
  else if (offer.yours) setChoice(env, choiceOf(offer));
}

function IdleOptions(props: { env: AreaEnv; st: AreaToolState }) {
  const { env, st } = props;
  const base = () => startDraft(env, resolvedChoice(env));
  const creatures = yourCreatures(env);
  const resolved = resolvedChoice(env, creatures);
  const control = fromOffers({ labels: env.labels, creatures, draft: null, saved: resolved, view: env.view, sceneId: env.scene.id, you: { memberId: env.youId, role: env.role } });
  const casting = resolved !== null ? creatures.find((c) => c.tokenId === resolved) : undefined;
  const hint = pointerWords(control.form === "disabled" ? `${NO_CREATURE} ${IDLE_HINT}` : casting ? idleHint(st.shape, "{caster}") : IDLE_HINT, { caster: casting?.name ?? "" });
  return (
    <OptionsStrip
      tool="Area"
      line={{ tone: "hint", content: hint, worded: true }}
      slots={[
        control.form !== "none" && { id: "from", priority: 1, compact: true, control: <FromControl control={control} onPick={(offer) => pickFrom(env, null, offer)} /> },
        { id: "shape", priority: 1, compact: true, glyph: true, control: <ShapeChip value={st.shape} onChange={(shape) => pickAreaShape(env, shape)} /> },
        { id: "spell", priority: 3, flex: theme.layout.options.field, home: "shape", control: <SpellField env={env} st={st} base={base} /> },
      ]}
    />
  );
}

function DraftOptions(props: { env: AreaEnv; st: AreaToolState; draft: AreaDraft }) {
  const labels = useLabels();
  const { env, st } = props;
  // A creature the draft names that left the scene or was deleted goes from it, and nothing stands in for it (3.3).
  const d = withoutDeparted(props.draft, (id) => env.view.tokens[id]?.sceneId === env.scene.id);
  useLayoutEffect(() => {
    if (d !== props.draft) setDraft(env, d);
  });
  const t = currentTemplate(env, d);
  const fpc = env.view.meta.settings.feetPerCell;
  const set = (patch: Partial<AreaDraft>) => setDraft(env, { ...d, ...patch });
  const casterId = draftCaster(d);
  const caster = casterId ? env.view.tokens[casterId] : undefined;
  const creatures = yourCreatures(env);
  const control = fromOffers({ labels: env.labels, creatures, draft: d, saved: null, view: env.view, sceneId: env.scene.id, you: { memberId: env.youId, role: env.role } });

  let range: ReactNode = null;
  if (t && caster && !usesFrom(d.shape)) {
    const grid = sceneGrid(env.scene);
    const ft = boxDistanceFt(tokenCellBox(grid, caster, fpc), pointCellBox(grid, t.origin, fpc), env.view.meta.settings);
    const over = d.rangeFt !== undefined && ft > d.rangeFt;
    range = (
      <span style={{ color: over ? theme.color.warning : theme.color.textMuted }}>
        {" "}
        · {ft} ft from {displayName(caster, labels)}
        {d.rangeFt !== undefined ? (over ? `, past its ${d.rangeFt} ft range` : ` of ${d.rangeFt} ft`) : ""}
      </span>
    );
  }
  const note = d.note ? <span style={{ color: theme.color.textMuted }}> · {d.note}</span> : null;
  const title = (d.spell ?? `${d.size} ft ${shapeName(d.shape)}`) + (canPitch(d.shape) ? aimSuffix(clampPitch(d.pitch)) : "");
  const line: StripLine = t
    ? inAreaLine({ env, t, moving: st.moving, title, extra: <>{range}{note}</> })
    : {
        tone: "hint",
        content: (
          <>
            {st.pickCaster
              ? pointerWords("Tap the caster.")
              : pointerWords(`${caster ? "Cast by {caster}. " : ""}${placementHint({ ...d, targetName: "{target}" }, castsYours(env, d, creatures))}`, {
                  caster: caster ? displayName(caster, labels) : "",
                  target: d.targetName ?? "target",
                })}
            {note}
          </>
        ),
      };

  return (
    <OptionsStrip
      tool="Area"
      line={line}
      task
      slots={[
        control.form !== "none" && { id: "from", priority: 1, yields: true, compact: true, control: <FromControl control={control} onPick={(offer) => pickFrom(env, d, offer)} /> },
        { id: "shape", priority: 1, compact: true, glyph: true, hosts: "size", control: <ShapeChip value={d.shape} size={d.size} onChange={(shape) => pickAreaShape(env, shape)} /> },
        { id: "size", priority: 3, home: "shape", control: <Stepper label="Size" unit="ft" value={d.size} step={5} min={AREA_MIN_FT} max={AREA_MAX_FT} onChange={(size) => set({ size })} /> },
        { id: "spell", priority: 5, flex: theme.layout.options.field, home: "shape", control: <SpellField env={env} st={st} base={() => d} /> },
        {
          id: "shared",
          priority: 4,
          control: (
            // A fixed name that says what pressed means (docs/design/design-v1-visual.md 3.7). It has no eye: crossed out beside Place, that would say the placed area stays unseen.
            <OptTurnOn on={st.shared} disabled={!t} title="Everyone sees the area while you aim it" onChange={(shared) => setShared(env, shared)}>
              Share preview
            </OptTurnOn>
          ),
        },
        {
          id: "cancel",
          priority: CANCEL,
          compact: true,
          control: (
            <OptLeave ends onClick={() => cancelDraft(env)}>
              Cancel
            </OptLeave>
          ),
        },
        {
          id: "place",
          priority: FINISH,
          control: (
            <OptMain disabled={!t} ends onClick={() => placeDraft(env)}>
              Place
            </OptMain>
          ),
        },
        more("snap", <OptChoose label="Rotation snap" value={st.snap} choices={snapsFor(env)} onChange={(snap) => env.area.store.setState({ snap })} />),
        canPitch(d.shape) && more("aim", <AimControl pitch={clampPitch(d.pitch)} onChange={(pitch) => set({ pitch })} />),
        d.shape === "line" && more("width", <Stepper label="Width" unit="ft" value={d.width} step={5} min={AREA_MIN_FT} max={AREA_MAX_FT} onChange={(width) => set({ width })} />),
        d.shape === "cylinder" && more("height", <Stepper label="Height" unit="ft" value={d.height} step={5} min={AREA_MIN_FT} max={AREA_MAX_FT} onChange={(height) => set({ height })} />),
        d.shape === "cylinder" &&
          more(
            "pointOn",
            <OptChoose
              label="Point on"
              value={d.anchor}
              choices={[
                { value: "bottom", label: "Bottom" },
                { value: "top", label: "Top" },
              ]}
              onChange={(anchor) => set({ anchor })}
            />,
          ),
        d.shape === "cube" &&
          d.fromId &&
          more(
            "cubeReaches",
            <OptChoose
              label="Cube reaches"
              value={d.faceU > 0 ? "left" : d.faceU < 0 ? "right" : "center"}
              choices={[
                { value: "left", label: "Left" },
                { value: "center", label: "Center" },
                { value: "right", label: "Right" },
              ]}
              onChange={(v) => set({ faceU: v === "left" ? 0.5 : v === "right" ? -0.5 : 0 })}
            />,
          ),
        d.point && !d.fromId && more("elevation", <Stepper label="Elevation" unit="ft" value={d.point.z} step={5} min={-1000} max={1000} onChange={(z) => set({ point: { ...d.point!, z } })} />),
        d.shape !== "sphere" &&
          d.shape !== "cylinder" &&
          more(
            "includes",
            <OptTurnOn on={d.includeOrigin} onChange={(includeOrigin) => set({ includeOrigin })}>
              {d.targetsOther ? `Includes ${d.targetName ?? "target"}` : "Includes caster"}
            </OptTurnOn>,
          ),
        d.shape === "emanation" &&
          d.fromId &&
          !d.targetsOther &&
          more(
            "attached",
            <OptTurnOn on={d.attached} onChange={(attached) => set({ attached })}>
              Moves with token
            </OptTurnOn>,
          ),
        more(
          "caster",
          st.pickCaster ? (
            <OptLeave onClick={() => env.area.store.setState({ pickCaster: false })}>Cancel setting the caster</OptLeave>
          ) : (
            <OptAct icon="person" ends onClick={() => env.area.store.setState({ pickCaster: true })}>
              {caster ? `Caster: ${displayName(caster, labels)}…` : "Set caster…"}
            </OptAct>
          ),
        ),
        ...triggerSlots({ value: d.triggers, once: d.oncePerTurn, onChange: (triggers) => set({ triggers }), onOnce: (oncePerTurn) => set({ oncePerTurn }) }),
        ...slowSlots({ value: d.slows, caster: !!casterId, onChange: (slows) => setDraft(env, withSlows(d, slows)) }),
        more("color", <OptSwatches label="Color" value={d.color} options={MEMBER_COLORS} onChange={(color) => set({ color })} />),
        env.role === "dm" &&
          more(
            "dmOnly",
            <OptTurnOn icons={HIDES} on={d.visibility === "dm"} onChange={(hidden) => set({ visibility: hidden ? "dm" : "all" })}>
              DM only
            </OptTurnOn>,
          ),
      ]}
    />
  );
}

/**
 * The aim's Save or Cancel: back to the trap's pane with the Trap tool,
 * which ends the borrow. Where Traps hid meanwhile the store refuses the
 * Trap tool, so the borrow ends at Select instead, and no Save is left to
 * send to a hidden part (D-261127-659).
 */
export function endTrapAim(scope: RoomScope, ui: { setTool(id: string): void }, trapId: string, role: "dm" | "player"): void {
  if (!toolShown("trap", role)) return ui.setTool("select");
  ui.setTool("trap");
  scope.get(trapSlot).store.setState({ paneId: trapId });
}

/**
 * Aiming the area a trap hits (docs/design/design-v1-traps.md 4.1): the area's
 * shapes, size and handles, then Save puts the shape into the trap and
 * goes back to its pane, as Cancel does without saving. No caster, owner,
 * look or preview for players: a trap's area is only its shape.
 */
function TrapAreaOptions(props: { env: AreaEnv; st: AreaToolState; draft: AreaDraft; trapId: string }) {
  const { env, st, draft: d, trapId } = props;
  const ui = useRoomUi();
  const scope = useRoomScope();
  const t = currentTemplate(env, d);
  const set = (patch: Partial<AreaDraft>) => setDraft(env, { ...d, ...patch });
  const trapName = env.view.traps[trapId]?.name ?? "The trap";
  const back = () => endTrapAim(scope, ui, trapId, env.role);
  const save = () => {
    if (!t) return;
    if (env.actions.dispatch({ t: "trap.update", trapId, patch: { rig: { hits: { area: trapAreaOf(t) } } } }) !== null) back();
  };
  const title = `${trapName} hits ${d.size} ft ${shapeName(d.shape)}` + (canPitch(d.shape) ? aimSuffix(clampPitch(d.pitch)) : "");
  return (
    <OptionsStrip
      tool="Area"
      task
      line={t ? inAreaLine({ env, t, moving: st.moving, title }) : { tone: "hint", content: pointerWords("Tap the map where {trap}'s area starts.", { trap: trapName }), worded: true }}
      slots={[
        { id: "shape", priority: 1, compact: true, glyph: true, hosts: "size", control: <ShapeChip value={d.shape} size={d.size} onChange={(shape) => pickAreaShape(env, shape)} /> },
        { id: "size", priority: 3, home: "shape", control: <Stepper label="Size" unit="ft" value={d.size} step={5} min={AREA_MIN_FT} max={AREA_MAX_FT} onChange={(size) => set({ size })} /> },
        {
          id: "cancel",
          priority: CANCEL,
          compact: true,
          control: (
            <OptLeave ends onClick={back}>
              Cancel
            </OptLeave>
          ),
        },
        {
          id: "save",
          priority: FINISH,
          control: (
            <OptMain disabled={!t} ends onClick={save}>
              Save to trap
            </OptMain>
          ),
        },
        more("snap", <OptChoose label="Rotation snap" value={st.snap} choices={snapsFor(env)} onChange={(snap) => env.area.store.setState({ snap })} />),
        canPitch(d.shape) && more("aim", <AimControl pitch={clampPitch(d.pitch)} onChange={(pitch) => set({ pitch })} />),
        d.shape === "line" && more("width", <Stepper label="Width" unit="ft" value={d.width} step={5} min={AREA_MIN_FT} max={AREA_MAX_FT} onChange={(width) => set({ width })} />),
        d.shape === "cylinder" && more("height", <Stepper label="Height" unit="ft" value={d.height} step={5} min={AREA_MIN_FT} max={AREA_MAX_FT} onChange={(height) => set({ height })} />),
        d.point && !d.fromId && more("elevation", <Stepper label="Elevation" unit="ft" value={d.point.z} step={5} min={-1000} max={1000} onChange={(z) => set({ point: { ...d.point!, z } })} />),
      ]}
    />
  );
}

function SelectedOptions(props: { env: AreaEnv; st: AreaToolState; template: AreaTemplate }) {
  const labels = useLabels();
  const { env, st, template } = props;
  const ui = useRoomUi();
  const saves = useGroupSaveStore();
  const t = st.live ? ({ ...template, ...st.live } as AreaTemplate) : template;
  const editable = canEdit(env, template);
  const update = (patch: Parameters<typeof updateTemplate>[2]) => updateTemplate(env, template.id, patch);
  const caster = t.casterId ? env.view.tokens[t.casterId] : undefined;
  const fpc = env.view.meta.settings.feetPerCell;
  const copy = () => {
    select(env.area, null);
    setDraft(env, draftFromTemplate(sceneGrid(env.scene), template, env.actions.newId(), env.view.tokens, fpc));
  };
  const ask = useAreaAsk(template);
  const by = (
    <>
      {caster ? <span style={{ color: theme.color.textMuted }}> · cast by {displayName(caster, labels)}</span> : null}
      {ask.asked ? <span style={{ color: theme.color.textMuted }}> · Saves asked</span> : null}
    </>
  );
  return (
    <OptionsStrip
      tool="Area"
      line={inAreaLine({ env, t, moving: st.moving, title: areaTitle(t) + aimSuffix(pitchOf(t)), extra: by })}
      slots={[
        editable && { id: "size", priority: 3, control: <Stepper label="Size" unit="ft" value={t.size} step={5} min={AREA_MIN_FT} max={AREA_MAX_FT} onChange={(size) => update({ size })} /> },
        editable &&
          env.role === "dm" && {
            id: "hidden",
            priority: 4,
            control: (
              // A fixed name that says what pressed means (docs/design/design-v1-visual.md 3.7).
              <OptTurnOn icons={HIDES} on={t.visibility === "dm"} title="Hide it from players" onChange={(hidden) => update({ visibility: hidden ? "dm" : "all" })}>
                Hidden
              </OptTurnOn>
            ),
          },
        env.role === "dm" && {
          id: "damage",
          priority: 3,
          control: (
            <OptAct lineIcon="dice" ends onClick={() => openDamage(saves, ui, template.id)}>
              Save and damage
            </OptAct>
          ),
        },
        // A player's own area asks the DM for its saves in the DM's slot, so the row never holds more than the DM's (docs/design/design-v1-player-save-spell.md 6).
        env.role === "player" &&
          template.ownerId === env.youId && {
            id: "damage",
            priority: 3,
            control: (
              <OptAct lineIcon="dice" ends title={ask.name} why={ask.disabled ?? undefined} onClick={ask.open}>
                {ask.words}
              </OptAct>
            ),
          },
        {
          id: "copy",
          priority: 2,
          control: (
            <OptAct ends icon="duplicate" alone="mouse" onClick={copy}>
              Copy
            </OptAct>
          ),
        },
        editable && {
          id: "delete",
          priority: 3,
          compact: true,
          control: (
            <OptRemove {...deleteAsks(env.role, template.id)} alone ends onRemove={() => deleteTemplate(env, template.id)}>
              Delete
            </OptRemove>
          ),
        },
        {
          id: "done",
          priority: 1,
          control: (
            <OptLeave ends onClick={() => select(env.area, null)}>
              Done
            </OptLeave>
          ),
        },
        editable && more("snap", <OptChoose label="Rotation snap" value={st.snap} choices={snapsFor(env)} onChange={(snap) => env.area.store.setState({ snap })} />),
        editable && canPitch(t.shape) && more("aim", <AimControl pitch={pitchOf(t)} onChange={(pitch) => update({ pitch: pitch === 0 ? null : pitch })} />),
        editable && t.shape === "line" && more("width", <Stepper label="Width" unit="ft" value={t.width ?? 5} step={5} min={AREA_MIN_FT} max={AREA_MAX_FT} onChange={(width) => update({ width })} />),
        editable && t.shape === "cylinder" && more("height", <Stepper label="Height" unit="ft" value={t.height ?? 40} step={5} min={AREA_MIN_FT} max={AREA_MAX_FT} onChange={(height) => update({ height })} />),
        editable &&
          t.shape !== "sphere" &&
          t.shape !== "cylinder" &&
          more(
            "includes",
            <OptTurnOn on={t.includeOrigin} onChange={(includeOrigin) => update({ includeOrigin })}>
              Includes caster
            </OptTurnOn>,
          ),
        editable &&
          t.shape === "emanation" &&
          (t.attachedTo || caster) &&
          more(
            "attached",
            <OptTurnOn
              on={!!t.attachedTo}
              onChange={() => {
                if (t.attachedTo) {
                  // Let go where it stands now, so it does not jump back to
                  // where it was first cast, and keep the token's footprint there.
                  const o = liveOrigin(t, liveContext(env.view, env.scene, false));
                  const token = env.view.tokens[t.attachedTo];
                  update({ attachedTo: null, origin: { x: o.x, y: o.y, z: Math.round(o.z) }, ...(token ? { footprint: emanationFootprint(sceneGrid(env.scene), token, fpc) } : {}) });
                } else if (caster) {
                  update({ attachedTo: caster.id });
                }
              }}
            >
              Moves with token
            </OptTurnOn>,
          ),
        ...(editable
          ? triggerSlots({
              value: t.triggers,
              once: t.oncePerTurn === true,
              onChange: (triggers) => update({ triggers: triggers.length > 0 ? triggers : null }),
              onOnce: (once) => update({ oncePerTurn: once ? true : null }),
            })
          : []),
        ...(editable ? slowSlots({ value: t.slows, caster: t.casterId !== undefined, onChange: (slows) => update({ slows }) }) : []),
        editable && more("color", <OptSwatches label="Color" value={t.color} options={MEMBER_COLORS} onChange={(color) => update({ color })} />),
      ]}
    />
  );
}
