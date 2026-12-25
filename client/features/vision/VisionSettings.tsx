import { useEffect, useId, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent } from "react";
import type { Character, LightLevel, Scene } from "#shared/model.ts";
import { LIMITS } from "#shared/limits.ts";
import type { OpOf } from "#shared/protocol.ts";
import { sceneWalls } from "#shared/rules/walls.ts";
import { Button } from "../../components/Button.tsx";
import { Checkbox } from "../../components/Checkbox.tsx";
import { aboutOf } from "../../components/kinds/asking.ts";
import { Loading, useDelayed } from "../../components/Loading.tsx";
import { Help, Note, Section } from "../../components/Panel.tsx";
import { Segmented } from "../../components/Segmented.tsx";
import { lineAbove } from "../../components/Row.tsx";
import { usePressInPlace } from "../../components/pressInPlace.ts";
import { useHeldRows, usePressGuard, useRowPlaces, type HeldRows } from "../../components/rowsInPlace.ts";
import { SettingRow } from "../../components/SettingRow.tsx";
import { Switch } from "../../components/Switch.tsx";
import { useAsked } from "../../components/useArmed.ts";
import { isComposing } from "../../lib/composing.ts";
import { handFocusOn } from "../../lib/handFocus.ts";
import { displayName } from "../../lib/scene.ts";
import { theme } from "../../lib/theme.ts";
import { useRoomActions, useRoomStore, useRoomView } from "../../state/view.ts";
import { useMarkWarnings } from "../party/PartyHelp.tsx";
import { Select } from "../scenes/controls.tsx";
import { fogFoldSummary } from "../scenes/sceneSummary.ts";
import { CopySettingsButton } from "./CopySettings.tsx";
import { HOLDERS_UNDER, holderRows, holdersAfter, lendsText, sharedOnlyText, unsharedMounts, untickQuestion } from "./holders.ts";
import { AskFirst, PlayersSeeChoice, useAsk, WarningStatus } from "./PlayersSee.tsx";
import { CUSTOM_TEXT, exploredHere, holdersExploredHere, intentPatch, intentTo, leaveQuestion, playersSeeOf, sightQuestion, walllessImage, WALLLESS_TEXT, type PlayersSeeIntent } from "./playersSeeRules.ts";
import { lightText } from "./presets.ts";
import { sensesShort } from "./senses.ts";
import {
  carriedLightsNote,
  fogNote,
  LIGHT_LEVELS,
  lightChoiceOf,
  lightChoices,
  lightHelp,
  lightOf,
  lightPatch,
  phaseWithLight,
  SIGHT_CHOICES,
  sightOf,
  sightPatch,
  sightShown,
  sightWorkingText,
  timeOfDayPatch,
  visionOnHelp,
  visionPending,
  type LightChoice,
  type SightChoice,
} from "./settings.ts";
import { noSightText, outsideParty, outsideRows, type SourceRow } from "./sources.ts";
import { usePartyReport } from "./usePartyReport.ts";
import { useLabels } from "../../state/labels.ts";
import { usePanelShown } from "../panels.ts";

const PHASE_LIGHTS: readonly { value: LightLevel | "keep"; label: string }[] = [
  { value: "keep", label: "Leave the light" },
  ...LIGHT_LEVELS.map((l) => ({ value: l.value, label: l.label })),
];

const PHASE_LIGHT_HELP =
  "A phase's light becomes the scene's light when the map switches to it, and at once for the phase showing now, so Night can make the scene dark. A phase with its own light turns Time of day off.";

type Patch = OpOf<"scene.update">["patch"];

/**
 * The scene's light (docs/design/design-v1-scenes-reorg.md 3), first in Light
 * and weather, the group the DM changes in play: the level, the note on
 * party creatures that carry no light, and the light each map phase brings.
 * The level counts only while party vision is on (rules/vision.ts reads
 * `vision.light`), and Fog and vision, which sets it, now sits folded below,
 * so with party vision off each help says so and where to turn it on, in
 * place of the level's note (D-261102-933). The level still stores and picks.
 */
export function LightSettings(props: { scene: Scene }) {
  const { scene } = props;
  const actions = useRoomActions();
  const update = (patch: Patch) => actions.dispatch({ t: "scene.update", sceneId: scene.id, patch });
  const on = scene.vision?.on === true;
  const light = lightOf(scene);
  const phases = scene.phases && scene.phases.length >= 2 ? scene.phases : null;
  // Only whether a clock exists and whether players see it, so a step of the clock re-renders nothing here.
  const hasClock = useRoomView((s) => s.floorView?.clock != null);
  const clockShown = useRoomView((s) => s.floorView?.clock?.shown);
  const clock = hasClock ? { shown: clockShown === true } : null;
  const tokens = useRoomView((s) => (on && light !== "bright" ? s.floorView?.tokens : undefined));
  const unlit = useMemo(() => (tokens ? carriedLightsNote(tokens, scene.id, light) : null), [tokens, scene.id, light]);
  return (
    <>
      <SettingRow name="Light" search="scenes.light.level" help={on ? lightHelp(scene, clock) : LIGHT_NEEDS_VISION} wide>
        <Segmented<LightChoice>
          label="Light level"
          value={lightChoiceOf(scene)}
          options={lightChoices(scene, hasClock)}
          // Each choice keeps the width its words ask for and the row wraps, so "Time of day" never sits cramped in a quarter of a narrow panel.
          grow
          onChange={(choice) => update({ vision: choice === "clock" ? timeOfDayPatch(scene) : lightPatch(scene, choice) })}
        />
      </SettingRow>
      {unlit ? <Note>{unlit}</Note> : null}

      {phases ? (
        <SettingRow
          name="Light per phase"
          help={on ? PHASE_LIGHT_HELP : LIGHT_NEEDS_VISION}
          wide
        >
          <div style={{ display: "grid", gap: theme.space(1), width: "100%", minWidth: 0 }}>
            {phases.map((phase) => (
              <div key={phase.id} style={{ display: "flex", alignItems: "center", gap: theme.space(2), minWidth: 0 }}>
                <span title={phase.name} style={{ flex: 1, minWidth: 0, fontSize: theme.font.body14, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                  {phase.name}
                </span>
                <Select<LightLevel | "keep">
                  label={`Light with ${phase.name}`}
                  value={phase.light ?? "keep"}
                  options={PHASE_LIGHTS}
                  onChange={(v) => {
                    const list = phaseWithLight(scene.phases, phase.id, v === "keep" ? null : v);
                    if (list) update({ phases: list });
                  }}
                />
              </div>
            ))}
          </div>
        </SettingRow>
      ) : null}
    </>
  );
}

/** Light's help while party vision is off, for the level and each phase's light alike. */
export const LIGHT_NEEDS_VISION = "Light works only with party vision, which is off here. Choose Explore in Fog and vision to use it.";

/**
 * Whether the scene warns that its map has no walls (playersSeeRules.ts
 * `walllessImage`): an Explore scene with a map image and nothing on it that
 * blocks sight. The settings work it out once, for Fog and vision's warning
 * and for the "No walls" tag its folded row wears, so the two never
 * disagree (docs/design/design-v1-scenes-reorg.md 3, D-261102-932).
 */
export function useWallless(scene: Scene): boolean {
  // Only an Explore scene with a map image needs its walls counted.
  const chunks = useRoomView((s) => (playersSeeOf(scene) === "explore" && scene.map ? s.floorView?.buildChunks : undefined));
  return useMemo(() => (chunks ? walllessImage(scene, sceneWalls(scene, chunks).sightPotential) : false), [chunks, scene]);
}

/**
 * Fog and vision, a group of the scene's settings
 * (docs/design/design-v1-scenes-reorg.md 3, docs/design/design-v1-maps-vision.md
 * 4.3.1), whose `Group` the settings page draws: Players see first, with
 * the no-walls warning (`wallless`, worked out by the page), then Sight,
 * who sees for themselves, and every party creature on the scene with its
 * senses, its light and whether it lends sight, so the DM sees what owners
 * set. The two switches a preset sets, Fog and Party vision, sit in the
 * Switches fold after them, open while they make Custom, and the group
 * ends with the copy onto other scenes. The light the preset works with is
 * in Light and weather (LightSettings).
 *
 * A change that leaves Explore where players explored, from the preset or
 * the switches, asks first, since players' remembered map goes with it.
 * The question holds what the DM chose, and its patch is built from the
 * scene in the store as the DM answers, so the light can change meanwhile.
 * Turning vision on makes the server work out what the party sees, which
 * can take a moment on a large scene, so Players see shows it is busy and
 * says so while the op is on its way.
 *
 * The Sight row makes the scene per player and back
 * (docs/design/design-v1-per-player-vision.md 7.1), and on a per-player scene
 * the list of who sees for themselves follows it. Each waits only on its
 * own changes.
 */
export function VisionSettings(props: { scene: Scene; wallless: boolean }) {
  const { scene, wallless } = props;
  const actions = useRoomActions();
  const update = (patch: Patch) => actions.dispatch({ t: "scene.update", sceneId: scene.id, patch });
  const on = scene.vision?.on === true;
  const working = useRoomView((s) => visionPending(s.pending, scene.id).vision);
  const sightWorking = useRoomView((s) => visionPending(s.pending, scene.id).sight);
  const perPlayer = scene.vision?.perPlayer === true;
  const showWorking = useDelayed(working);
  const choice = playersSeeOf(scene);
  const explored = useRoomView((s) => (s.floorView ? exploredHere(s.floorView, scene.id) : false));
  const store = useRoomStore();
  const ask = useAsk<{ where: "preset" | "fold"; intent: PlayersSeeIntent }>(aboutOf(scene.id, choice, explored));
  const fold = useFold(choice === "custom");

  const send = (intent: PlayersSeeIntent) => {
    const patch = intentPatch(store.getState().floorView?.scenes[scene.id] ?? scene, intent);
    if (patch) update(patch);
  };
  /** Sends a change of Players see or of its switches, asking first where it forgets what players remember. */
  const change = (where: "preset" | "fold", intent: PlayersSeeIntent) => {
    const question = leaveQuestion(choice, intentTo(scene, intent), explored);
    if (question) {
      ask.ask(question, { where, intent });
      return;
    }
    if (ask.asking) ask.dismiss();
    send(intent);
  };
  const confirm = () => {
    const held = ask.answer();
    if (held) send(held.intent);
  };
  const question = (where: "preset" | "fold") => (
    <AskFirst question={ask.asking?.change.where === where ? ask.asking.text : null} label="Change what players see?" busy={working} onCancel={ask.cancel} onConfirm={confirm} />
  );

  return (
    <>
      <div onKeyDown={ask.asking?.change.where === "preset" ? ask.onKeyDown : undefined} style={{ display: "grid", minWidth: 0 }}>
        <PlayersSeeChoice
          search="scenes.players.see"
          value={choice === "custom" ? null : choice}
          none={CUSTOM_TEXT}
          busy={working}
          working={showWorking ? sightWorkingText(perPlayer) : null}
          onChange={(preset) => {
            if (preset === "like" || preset === choice) return;
            change("preset", { preset });
          }}
        />
        <WarningStatus text={wallless ? WALLLESS_TEXT : null} />
        {question("preset")}
      </div>

      {sightShown(scene) ? <SightRow scene={scene} working={sightWorking} /> : null}
      {perPlayer ? <HolderList sceneId={scene.id} busy={sightWorking !== null} /> : null}
      {on ? <Sources sceneId={scene.id} perPlayer={perPlayer} /> : null}
      {perPlayer ? <MountNotes sceneId={scene.id} /> : null}

      {/* A part of the group that folds, so a Section's fold: chevron first, its label a level under the group's (docs/design/design-v1-design-pass.md 4.1).
          "Switches", since the group's own name already says Fog and vision (D-261102-931): its summary names the two. */}
      <Section
        label="Switches"
        fold={{
          open: fold.open,
          onToggle: () => {
            // Focus stays on the fold's header, which the Section gives it first, as the question goes with the fold.
            if (ask.asking?.change.where === "fold") ask.dismiss();
            fold.toggle();
          },
          summary: fold.open ? undefined : <span style={{ color: theme.color.textMuted, fontSize: theme.font.small }}>{fogFoldSummary(scene)}</span>,
        }}
      >
        <div onKeyDown={ask.asking?.change.where === "fold" ? ask.onKeyDown : undefined} style={{ display: "grid", minWidth: 0 }}>
          <Switch
            label="Fog"
            help={scene.fogEnabled ? "Players see only what you reveal. Use the fog tool to reveal." : "Players see the whole scene."}
            checked={scene.fogEnabled}
            onChange={(fog) => change("fold", { fog })}
          />
          <Switch
            label="Party vision"
            help={
              on
                ? visionOnHelp(scene)
                : "Off: players see everything you reveal. Turn it on for dynamic lighting: players see what their characters see, and remember what they explored. It turns fog on too."
            }
            checked={on}
            busy={showWorking}
            onChange={(partyVision) => change("fold", { partyVision })}
          />
          {on ? <FogLine scene={scene} /> : null}
          {question("fold")}
        </div>
      </Section>

      <CopySettingsButton scene={scene} />
    </>
  );
}

/** What the switches say about the scene's fog while party vision is on, under them. */
function FogLine(props: { scene: Scene }) {
  const fog = fogNote(props.scene);
  return fog.warning ? <Note style={{ paddingBottom: theme.space(2) }}>{fog.text}</Note> : <Help style={{ paddingBottom: theme.space(2) }}>{fog.text}</Help>;
}

/**
 * The Switches fold, of Fog and Party vision (8.4): closed, since Players see sets
 * both, and open while they make Custom, the one pair no preset names, so
 * the DM sees which switch did it. The settings mount anew for each scene
 * (ScenesPanel.tsx), so each scene starts the fold again.
 */
function useFold(custom: boolean): { open: boolean; toggle(): void } {
  const [open, setOpen] = useState(custom);
  useEffect(() => {
    if (custom) setOpen(true);
  }, [custom]);
  return { open, toggle: () => setOpen((o) => !o) };
}

/**
 * Sight: Whole party or Per player (7.1), a radio group named by the row
 * and described by the chosen option's help. While its change or the
 * list's is on the way it refuses another, and after the shared delay
 * its help says what the server is working out, as a polite status, so
 * focus stays on the option through it all. Whole party asks first while
 * players hold maps of their own here, since they join the party's for
 * good (docs/design/design-v1-map-discovery.md 8.1).
 */
function SightRow(props: { scene: Scene; working: SightChoice | null }) {
  const { scene, working } = props;
  const actions = useRoomActions();
  const showWorking = useDelayed(working !== null);
  const choice = sightOf(scene);
  const help = SIGHT_CHOICES.find((c) => c.value === choice)?.help;
  const holdersExplored = useRoomView((s) => (s.floorView ? holdersExploredHere(s.floorView, scene.id) : false));
  const store = useRoomStore();
  const ask = useAsk<boolean>(aboutOf(scene.id, choice, holdersExplored));
  // The patch carries party vision and the light as the store has them as it goes, which an open question may have outlived.
  const send = (perPlayer: boolean) => {
    const now = store.getState().floorView?.scenes[scene.id] ?? scene;
    actions.dispatch({ t: "scene.update", sceneId: scene.id, patch: { vision: sightPatch(now, perPlayer) } });
  };
  return (
    // The row's box, which the alignment sweep measures (e2e/alignmentRoom.ts).
    <div data-vision-sight onKeyDown={ask.asking ? ask.onKeyDown : undefined}>
      <SettingRow name="Sight" wide>
        {(ids) => (
          <div aria-busy={working !== null ? true : undefined} style={{ width: "100%", minWidth: 0 }}>
            <Segmented<SightChoice>
              labelledBy={ids.nameId}
              value={choice}
              options={SIGHT_CHOICES}
              onChange={(next) => {
                if (working !== null || next === choice) return;
                const question = sightQuestion(scene, next === "player", holdersExplored);
                if (question) ask.ask(question, next === "player");
                else send(next === "player");
              }}
              description={<SightStatus help={help} working={showWorking && working !== null ? sightWorkingText(working === "player") : null} />}
            />
          </div>
        )}
      </SettingRow>
      <AskFirst
        question={ask.asking?.text ?? null}
        label="Change Sight?"
        busy={working !== null}
        onCancel={ask.cancel}
        onConfirm={() => {
          const perPlayer = ask.answer();
          if (perPlayer !== null) send(perPlayer);
        }}
      />
    </div>
  );
}

/**
 * Sight's help, or once a change has waited the shared delay, what the
 * server is working out, as the small loading line
 * (docs/design/design-v1-design-pass.md 4.4). Its status stays mounted through
 * both, so a screen reader hears the change, and the line inside says
 * nothing of its own. It sits in the Segmented's description, a `p`, so
 * everything in it is a `span`.
 */
export function SightStatus(props: { help: string | undefined; working: string | null }) {
  return <span role="status">{props.working !== null ? <Loading small live={false} delay={0} text={props.working} /> : props.help}</span>;
}

/**
 * Who sees for themselves (7.1): every player of the roster, ticked while
 * they see and remember for themselves here. A seventh tick is refused on
 * the device with the server's words, and an untick asks once, since that
 * player forgets their map of the scene. Focus stays on the box through a
 * change, its wait and the question, and the question gives it back.
 */
function HolderList(props: { sceneId: string; busy: boolean }) {
  const { sceneId, busy } = props;
  const actions = useRoomActions();
  const members = useRoomView((s) => s.floorView?.members);
  const holders = useRoomView((s) => s.floorView?.holders);
  const rows = useMemo(() => holderRows({ members: members ?? {}, holders: holders ?? {} }, sceneId), [members, holders, sceneId]);
  const [refusal, setRefusal] = useState<string | null>(null);
  // Another DM may untick the player first, and there is nothing to ask then.
  const [asking, setAsking] = useAsked<string>((id) => (rows.some((r) => r.memberId === id && r.on) ? aboutOf(sceneId, id) : null));
  const boxes = useRef(new Map<string, HTMLInputElement>());
  const nameId = useId();
  const underId = useId();
  // Untick closes its question, and the next player's box comes up under the finger.
  const guard = usePressGuard([asking ?? ""]);
  const send = (on: string[]) => {
    setRefusal(null);
    actions.dispatch({ t: "vision.holders", sceneId, on, rev: holders?.[sceneId]?.rev ?? 0 });
  };
  const backTo = (memberId: string) => {
    setAsking(null);
    boxes.current.get(memberId)?.focus();
  };
  // Escape answers the question no wherever focus is in its row, the box included, where focus stays as it opens.
  const escapeFrom = (memberId: string) => (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== "Escape" || isComposing(e.nativeEvent)) return;
    e.preventDefault();
    e.stopPropagation();
    backTo(memberId);
  };
  const change = (memberId: string, tick: boolean) => {
    if (busy) return;
    if (!tick) {
      setRefusal(null);
      setAsking(memberId);
      return;
    }
    setAsking(null);
    const next = holdersAfter(rows, memberId, true);
    if ("refused" in next) setRefusal(next.refused);
    else send(next.on);
  };
  return (
    <div
      {...guard}
      role="group"
      aria-labelledby={nameId}
      aria-describedby={underId}
      aria-busy={busy ? true : undefined}
      style={{ display: "grid", gap: theme.space(1), padding: `${theme.space(2)}px 0`, minWidth: 0 }}
    >
      <span id={nameId} style={{ fontSize: theme.font.input, fontWeight: theme.weight.strong, lineHeight: theme.leading.tight }}>
        Who sees for themselves
      </span>
      <div style={{ display: "grid", minWidth: 0 }}>
        {rows.map((row) => (
          <div key={row.memberId} onKeyDown={asking === row.memberId ? escapeFrom(row.memberId) : undefined} style={{ display: "grid", minWidth: 0 }}>
            <Checkbox
              ref={(el) => {
                if (el) boxes.current.set(row.memberId, el);
                else boxes.current.delete(row.memberId);
              }}
              label={<span style={{ overflowWrap: "anywhere" }}>{row.name}</span>}
              help={!row.on && row.listed ? sharedOnlyText(row.name) : undefined}
              checked={row.on}
              onChange={(tick) => change(row.memberId, tick)}
            />
            <UntickQuestion
              open={asking === row.memberId}
              name={row.name}
              busy={busy}
              onCancel={() => backTo(row.memberId)}
              onConfirm={() => {
                const next = holdersAfter(rows, row.memberId, false);
                if ("on" in next) send(next.on);
                backTo(row.memberId);
              }}
            />
          </div>
        ))}
      </div>
      <div role="status">{refusal ? <Note>{refusal}</Note> : null}</div>
      <Help id={underId}>{HOLDERS_UNDER}</Help>
    </div>
  );
}

/**
 * The question an untick asks, under its box. Its words go in a status
 * that stays mounted, empty while nothing is asked, so a screen reader
 * hears them as they come. Escape answers no (HolderList's row). While
 * another change is on its way, Untick waits.
 */
function UntickQuestion(props: { open: boolean; name: string; busy: boolean; onCancel(): void; onConfirm(): void }) {
  const { open } = props;
  return (
    <div
      role={open ? "group" : undefined}
      aria-label={open ? `Untick ${props.name}?` : undefined}
      style={
        open
          ? {
              display: "grid",
              gap: theme.space(2),
              padding: theme.space(3),
              margin: `${theme.space(1)}px 0`,
              borderRadius: theme.radius.md,
              border: `${theme.line.border}px solid ${theme.color.border}`,
              background: theme.color.bg,
              minWidth: 0,
            }
          : undefined
      }
    >
      <p role="status" style={{ margin: 0, fontSize: theme.font.body14, lineHeight: theme.leading.body, overflowWrap: "anywhere" }}>
        {open ? untickQuestion(props.name) : null}
      </p>
      {open ? (
        <div style={{ display: "flex", gap: theme.space(2), flexWrap: "wrap" }}>
          <Button size="sm" onClick={props.onCancel}>
            Cancel
          </Button>
          <Button size="sm" variant="primary" busy={props.busy} onClick={props.onConfirm}>
            Untick
          </Button>
        </div>
      ) : null}
    </div>
  );
}

/** Riders whose controlled mount not every player sees, so they share no turn (7.1), each with what keeps it. */
function MountNotes(props: { sceneId: string }) {
  const labels = useLabels();
  const view = useRoomView((s) => s.floorView);
  const notes = useMemo(() => (view ? unsharedMounts(view, props.sceneId, labels) : []), [view, props.sceneId]);
  if (notes.length === 0) return null;
  return (
    <div style={{ display: "grid", gap: theme.space(1), paddingBottom: theme.space(2) }}>
      {notes.map((text) => (
        <Note key={text}>{text}</Note>
      ))}
    </div>
  );
}

/**
 * The party creatures on the scene, what each sees and carries, and whether it lends sight. On a per-player
 * scene each lending row says to whom (7.1). After them, each character here that shares nothing yet, with a
 * button that puts it in the party (docs/design/design-v1-prepared-party.md 3).
 */
function Sources(props: { sceneId: string; perPlayer: boolean }) {
  const labels = useLabels();
  const report = usePartyReport(props.sceneId, true);
  const feetPerCell = useRoomView((s) => s.floorView?.meta.settings.feetPerCell ?? 5);
  const members = useRoomView((s) => s.floorView?.members);
  const holders = useRoomView((s) => (props.perPlayer ? s.floorView?.holders : undefined));
  const characters = useRoomView((s) => s.floorView?.characters);
  const tokens = useRoomView((s) => s.floorView?.tokens);
  // The DM's view holds every owner and the scene's list, all lendsText reads.
  const owners = useMemo(() => (props.perPlayer && members ? { members, holders: holders ?? {}, characters: characters ?? {} } : null), [props.perPlayer, members, holders, characters]);
  const outside = useMemo(() => outsideParty({ tokens: tokens ?? {}, characters: characters ?? {}, members: members ?? {} }, props.sceneId, report.rows), [tokens, characters, members, props.sceneId, report.rows]);
  // One just added from the rows below is said there alone, so this list does not grow and push them down (OutsideParty).
  const answered = useHeldRows<Character>(usePanelShown());
  const added = [...answered.held.keys()].flatMap((id) => characters?.[id] ?? []).filter((c) => c.party === true);
  const listed = report.rows.filter(({ token }) => !added.some((c) => "ref" in token.actor && c.id === token.actor.ref));
  const lends = (rows: readonly SourceRow[]) => rows.some((r) => r.lends);
  return (
    <SettingRow name="Sight sources" wide>
      <div data-sight-sources style={{ display: "grid", gap: theme.space(2), width: "100%", minWidth: 0 }}>
        {report.rows.length === 0 && outside.length === 0 && added.length === 0 ? <Note>No party creature is on this scene. Players see only what they explored before.</Note> : null}
        {listed.length > 0 ? (
          <ul style={SOURCE_LIST}>
            {listed.map((row, i) => (
              <li key={row.token.id} style={sourceRow(i === 0)}>
                <span style={SOURCE_NAME}>{displayName(row.token, labels)}</span>
                <span style={{ color: theme.color.textMuted }}>
                  Senses: {sensesShort(row.senses, feetPerCell)}. Light: {row.light ? lightText(row.light, feetPerCell) : "none"}.
                </span>
                <span style={{ color: row.lends ? theme.color.textMuted : theme.color.warning }}>
                  {row.lends && owners ? lendsText(owners, props.sceneId, row.token) : noSightText(row)}
                  {row.lends && row.blinded ? ". Blinded: Blindsight only" : ""}
                </span>
              </li>
            ))}
          </ul>
        ) : null}
        {listed.length > 0 && !lends(listed) ? (
          // As many words either way, so the rows below stay where they are.
          <Note>{lends(report.rows) ? "No party creature above lends sight. Those you have just added to the party below do." : "No party creature here lends sight, so players see only what they explored before."}</Note>
        ) : null}
        {report.overCap > 0 ? (
          <Note>
            {report.overCap} {report.overCap === 1 ? "creature lends" : "creatures lend"} no sight: at most {LIMITS.partySourcesPerScene} do. They stay on players' maps.
          </Note>
        ) : null}
        {outside.length + added.length > 0 ? <OutsideParty characters={outside} added={added} answered={answered} /> : null}
      </div>
    </SettingRow>
  );
}

const SOURCE_LIST: CSSProperties = { listStyle: "none", margin: 0, padding: 0, display: "grid" };
const SOURCE_NAME: CSSProperties = { fontSize: theme.font.input, fontWeight: theme.weight.strong, lineHeight: theme.leading.tight, overflowWrap: "anywhere" };

function sourceRow(first: boolean): CSSProperties {
  return { display: "grid", gap: theme.space(0.5), padding: `${theme.space(2)}px 0`, ...lineAbove(first), fontSize: theme.font.small, lineHeight: theme.leading.body };
}

/**
 * The characters on the scene that share nothing yet, each with Add to the
 * party. Players then know the character by its name, and what it shows them
 * stays shown for good, so one line says both above the rows and each
 * button's description holds it.
 *
 * One added here keeps its row until the panel is next opened, and the row
 * says so: with the row gone, the next character's button came up under the
 * finger, and a double tap added that one too (D-261223-138). A press takes
 * its button away, so focus goes to those words.
 */
function OutsideParty(props: { characters: readonly Character[]; added: readonly Character[]; answered: HeldRows<Character> }) {
  const actions = useRoomActions();
  const staysId = useId();
  const { held, hold } = props.answered;
  const { shown, more } = outsideRows(props.characters);
  const rows = new Map([...shown, ...props.added].map((c) => [c.id, c]));
  const added = new Set(props.added.map((c) => c.id));
  const keys = useRowPlaces(
    shown.map((c) => c.id),
    held,
  ).filter((id) => rows.has(id));
  // By the rows alone, since an added one keeps its place and has no button left. The whole list still moves on a computer, where the character takes a row in the party's strip over the panel.
  const guard = usePressGuard(keys);
  const whole = usePressInPlace();
  const add = (character: Character, row: HTMLElement | null) => {
    hold(character.id, character, row);
    handFocusOn(row, ["[data-in-party]"]);
    actions.dispatch({ t: "character.update", characterId: character.id, patch: { party: true } });
  };
  return (
    <div {...whole} style={{ display: "grid", gap: theme.space(1), minWidth: 0 }}>
      <Help id={staysId}>In the party, players know a character by name. What it shows them stays shown if you take it out later.</Help>
      <ul {...guard} style={SOURCE_LIST}>
        {keys.map((id, i) => {
          const c = rows.get(id)!;
          return (
            <li key={id} style={{ ...sourceRow(i === 0), minHeight: held.get(id)?.height, boxSizing: "border-box", alignContent: "center" }}>
              <OutsideRow character={c} added={added.has(id)} staysId={staysId} onAdd={(row) => add(c, row)} />
            </li>
          );
        })}
      </ul>
      {more > 0 ? <Help>and {more} more characters with no player</Help> : null}
    </div>
  );
}

function OutsideRow(props: { character: Character; added: boolean; staysId: string; onAdd(row: HTMLElement | null): void }) {
  const { character, added } = props;
  const warnings = useMarkWarnings(character);
  const warningsId = useId();
  return (
    <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: theme.space(2), minWidth: 0 }}>
      {/* The words keep at least 8em beside the button, else it wraps under them. */}
      <div style={{ flex: "1 1 8em", minWidth: 0, display: "grid", gap: theme.space(0.5) }}>
        <span style={SOURCE_NAME}>{character.name}</span>
        {added ? (
          <span data-in-party="" tabIndex={-1} style={{ color: theme.color.textMuted, outline: "none" }}>
            In the party now
          </span>
        ) : (
          <span style={{ color: theme.color.warning }}>No player yet and not in the party: shares no sight</span>
        )}
        {warnings.length > 0 && !added ? (
          <span id={warningsId} style={{ marginTop: theme.space(0.5), display: "grid", gap: theme.space(0.5), color: theme.color.warning, overflowWrap: "anywhere" }}>
            {warnings.map((line, i) => (
              // The space keeps the sentences apart where a screen reader runs the lines together.
              <span key={line}>{i > 0 ? ` ${line}` : line}</span>
            ))}
          </span>
        ) : null}
      </div>
      {added ? null : (
        <Button size="sm" aria-label={`Add to the party, ${character.name}`} aria-describedby={warnings.length > 0 ? `${warningsId} ${props.staysId}` : props.staysId} onClick={(e) => props.onAdd(e.currentTarget.closest("li"))}>
          Add to the party
        </Button>
      )}
    </div>
  );
}
