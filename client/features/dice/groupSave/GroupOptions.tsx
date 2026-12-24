import { useEffect, useId, useMemo, useState, useSyncExternalStore, type ReactNode } from "react";
import { useStore } from "zustand";
import { createStore, type StoreApi } from "zustand/vanilla";
import type { NamedRoll } from "#shared/dice/bonus.ts";
import { d20Formula, type AdvantageSource } from "#shared/dice/formula.ts";
import { attackTest } from "#shared/dice/named.ts";
import { ABILITY_KEYS, SKILL_KEYS, type AbilityKey, type SkillKey } from "#shared/model.ts";
import type { ActorTarget } from "#shared/protocol.ts";
import { ABILITY_ABBR as ABILITY_SHORT } from "#shared/rules/skills.ts";
import { SKILLS } from "#shared/rules/skills.ts";
import { loadedMonsters } from "#shared/srd/monsters.ts";
import { Group, Help, sectionLabelLook } from "../../../components/Panel.tsx";
import { displayName } from "../../../lib/scene.ts";
import { useUnsavedInput } from "../../../lib/sheetSwipe.ts";
import { theme } from "../../../lib/theme.ts";
import { scopeSlot, useScoped } from "../../../state/scope.ts";
import type { RoomView } from "../../../state/types.ts";
import { useRoomStore, useRoomUi, useRoomView, type RoomViewStore } from "../../../state/view.ts";
import { followReloadHold } from "../../../state/reloadHold.ts";
import type { RoomUi } from "../../../state/store.ts";
import { FieldRow, Note, NumberField } from "../../tokens/ui.tsx";
import { CARD_PICTURES, CreatureCard } from "../CreatureCard.tsx";
import { creatureLook } from "../creatureLook.ts";
import { creatureRolls, type DiceView } from "../creature.ts";
import { severalKey, useDiceFolds } from "../diceFolds.ts";
import { rollsOf } from "../logic.ts";
import { creatureKey, cutLabel, damageRolls, joinSentences, presetLine, presetNotes, withExtra } from "../options.ts";
import { attackRow } from "../rowCritical.ts";
import { presetFor } from "../presets.ts";
import { secretStartIn, useDicePanel, useRollPresses, type PanelRoll } from "../useDicePanel.ts";
import { joinNames } from "../../clock/words.ts";
import { loadedSrdRolls, useDiceView } from "../useDiceView.ts";
import { useReceipt, useReceipts, type ReceiptState } from "../useReceipt.ts";
import { useRollBlocked } from "../useRollOption.ts";
import { informativeRollMode, RollResultLine } from "../../rolls/card.ts";
import { attackResults } from "./outcome.ts";
import { ReplaceConfirm } from "./ReplaceConfirm.tsx";
import { useAutoInitiativeFor } from "../../encounter/AutoInitiative.tsx";
import { useStartGroupSave, type StartInput } from "./start.ts";
import { d20Of, distinctCreatures, groupRows, type GroupTest } from "./rows.ts";
import { quickRollNow } from "./start.ts";
import { useRollModeMenu } from "../useRollModeMenu.tsx";
import type { RollModeOverride, RollModeCapability } from "../rollMode.ts";
import { useLabels } from "../../../state/labels.ts";
import type { Labels } from "../../../lib/labels.ts";

/**
 * Several selected creatures (docs/design/design-v1-roll-options.md 4.4): a DC,
 * then one tap rolls a save or check for every monster and asks every
 * player's creature, opening the group save with its results coming in.
 * The attacks every selected block shares by name roll each with its own
 * bonus against an optional AC, and the hits' damage rolls in one line.
 *
 * Drawn as the Dice panel draws one creature (docs/design/design-v1-dice-pass.md
 * 5.3): a card with their pictures, "3 selected" and their names, holding
 * what acts on the whole selection, then Saves and checks, Skills and
 * Shared attacks as folding groups, each remembered for the device.
 */
export function GroupOptions(props: { tokenIds: readonly string[] }) {
  const labels = useLabels();
  const view = useRoomView((s) => s.view);
  const panel = useDicePanel();
  const start = useStartGroupSave();
  const blocked = useRollBlocked();
  const { fold } = useDiceFolds();
  const [dc, setDc] = useState<number | null>(null);
  const [pending, setPending] = useState<StartInput | null>(null);
  const creatures = useMemo<ActorTarget[]>(() => props.tokenIds.map((tokenId) => ({ tokenId })), [props.tokenIds]);
  // A quick save's Secret starts from these creatures (quickRollNow), as the panel's take reads it.
  const presses = useRollPresses(creatures);
  const { dice, loading } = useDiceView(creatures);
  const shared = useMemo(() => (dice ? sharedAttacksOf(dice, creatures) : []), [dice, creatures]);
  const slot = useScoped(sharedAttacksSlot);
  const attacks = slot.store;
  const attackState = useStore(attacks, (s) => s.byName);
  const room = useRoomStore();
  const ui = useRoomUi();
  // Only a tap below sends the DC or an attack's AC, so a sheet's swipe springs back once one is typed (docs/design/design-v1-sheet-swipe.md 4.6). The page it starts takes the DC with it.
  // An attack's AC is read here rather than in its row, so folding Shared attacks keeps the sheet from a swipe that would lose it.
  useUnsavedInput(dc !== null || shared.some((s) => unsentAc(attackState[s.name])));
  // The attacks' state belongs to the view of several, which goes once fewer than two are selected. A phone's Dice sheet closed to pick on the map is not that, so the watch outlives this view.
  useEffect(() => {
    slot.stop ??= watchShared(attacks, room, ui, () => ({ monsters: loadedMonsters(), rolls: loadedSrdRolls() }));
  }, [slot, attacks, room, ui]);
  const sharedNames = shared.map((s) => s.name).join("\n");
  useEffect(() => {
    // While a block loads, no attack is shared yet, which is not the attack stopping being shared.
    if (loading) return;
    attacks.setState((s) => keepShared(s, sharedNames === "" ? [] : sharedNames.split("\n")));
  }, [attacks, sharedNames, loading]);
  const tracker = useReceipts();
  useSyncExternalStore(tracker.subscribe, tracker.version, tracker.version);
  if (!view) return null;
  const tokens = props.tokenIds.flatMap((id) => {
    const token = view.tokens[id];
    return token ? [token] : [];
  });
  const names = tokens.map((t) => displayName(t, labels));
  const n = distinctCreatures(props.tokenIds, view.tokens);
  const pictures = tokens.slice(0, CARD_PICTURES).flatMap((token) => creatureLook({ view, creature: { tokenId: token.id }, labels })?.picture ?? []);

  const go = (input: StartInput) => {
    if (!start(input)) setPending(input);
  };
  const quick = (test: GroupTest, override?: RollModeOverride) => {
    if (blocked) return;
    const taken = override ? panel.peek(creatures) : panel.take(creatures);
    go({ source: { kind: "selection", tokenIds: [...props.tokenIds] }, test, dc, panel: "dice", rollNow: quickRollNow(taken, secretStartIn(room.getState(), creatures), override) });
  };
  const quickMode = (test: GroupTest): CellMode => {
    // In id order, as the page reads its source (chain.ts sourceIds), so the row's token never follows the selection order.
    const rows = dice ? groupRows(dice, [...props.tokenIds].sort(), test, false, labels) : [];
    const server = rows.some((r) => !r.skip && r.ways[0] === "server");
    const d20 = d20Of(test, false);
    const source = JSON.stringify([props.tokenIds, dc, test, rows.map((row) => [row, dice && d20 ? presetFor(dice, row.target, d20) : null]), secretStartIn(room.getState(), creatures), panel.adv, panel.dis, panel.secret]);
    return {
      source,
      capability: { d20: server, visibility: server ? "selectable" : "request", batch: true, manual: presses },
      valid: () => !blocked && room.getState().connection === "open" && JSON.stringify(room.getState().local.selectedIds) === JSON.stringify(props.tokenIds),
      onRoll: (override) => quick(test, override),
    };
  };
  const sharedSummary = shared.map((s) => attackSummary(s.name, attackState[s.name], (tag) => tracker.state(tag))).join(", ");

  return (
    // The card and its first group part as one creature's do (RollOptions.tsx CreatureOptions), and the groups follow each other with no gap.
    <section aria-label="Group rolls" style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: theme.space(2) }}>
      <CreatureCard pictures={pictures} name={`${n} selected`} line={names.join(", ")}>
        {blocked ? <Note tone="info">{blocked}</Note> : null}
        {pending ? (
          <ReplaceConfirm
            onDiscard={() => {
              if (start(pending, { replace: true })) setPending(null);
            }}
            onKeep={() => setPending(null)}
          />
        ) : null}
        <FieldRow label="DC">
          <NumberField label="DC for the group" value={dc ?? undefined} min={1} max={50} nullable placeholder="None" onCommit={setDc} width={88} />
        </FieldRow>
        <GroupInitiative tokenIds={props.tokenIds} blocked={blocked} />
        {/* Its rows follow the selection until the roll (5.1), so a creature selected or dropped after it opens counts. A quick tap below rolls the creatures it was tapped on. */}
        <Cell text="Set up a group save" name="Set up a group save" disabled={null} center onTap={() => go({ source: { kind: "selection", tokenIds: [...props.tokenIds], live: true }, test: { kind: "save", ability: "dex" }, dc, panel: "dice" })} />
      </CreatureCard>
      <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr)" }}>
        <Group label="Saves and checks" {...fold(severalKey("saves"))} summary={dc !== null ? `DC ${dc}` : "No DC"}>
          <QuickGrid label="Saves" n={n} disabled={blocked} onTap={(a) => quick({ kind: "save", ability: a })} kind="save" mode={(a) => quickMode({ kind: "save", ability: a })} />
          <QuickGrid label="Checks" n={n} disabled={blocked} onTap={(a) => quick({ kind: "check", ability: a })} kind="check" mode={(a) => quickMode({ kind: "check", ability: a })} />
        </Group>
        <Group label="Skills" {...fold(severalKey("skills"))}>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(140px, 1fr))", gridAutoRows: "1fr", gap: theme.space(1) }}>
            {SKILL_KEYS.map((s: SkillKey) => (
              <Cell key={s} text={SKILLS[s].name} name={`${SKILLS[s].name} for ${n}`} disabled={blocked} mode={quickMode({ kind: "check", ability: SKILLS[s].ability, skill: s })} onTap={() => quick({ kind: "check", ability: SKILLS[s].ability, skill: s })} />
            ))}
          </div>
        </Group>
        {dice && shared.length > 0 ? (
          <Group label="Shared attacks" {...fold(severalKey("sharedAttacks"))} summary={sharedSummary}>
            {shared.map((s) => (
              <SharedAttack key={s.name} name={s.name} each={s.each} dice={dice} blocked={blocked} />
            ))}
          </Group>
        ) : null}
      </div>
    </section>
  );
}

/**
 * One option for the whole selection, in the look of a creature's option
 * cells (RollOptions.tsx OptionCell): the control outline on the raised
 * fill, its words at the start. The card's actions take it too, so the
 * card's buttons and the groups' share one look (docs/design/design-v1-dice-pass.md 7.3).
 * Those span the card, so `center` sets their words in the middle, as a
 * row's filling option cells do (RollOptions.tsx OptionCell `fill`), and the
 * card's rows keep one left edge. The words drop what the label above says
 * once, "DEX" under "Saves for 3", and the name keeps them all, "DEX save
 * for 3" (docs/design/design-v1-dice-pass.md 5.3), so the words take one line at
 * every size and a voice user still says the whole name.
 */
type CellMode = { source: string; capability: RollModeCapability; valid(): boolean; onRoll(override: RollModeOverride): void };

function Cell(props: { text: string; name: string; disabled: string | null; busy?: boolean; center?: boolean; mode?: CellMode; onTap(): void }) {
  const off = props.disabled !== null;
  const room = useRoomStore();
  const liveView = useRoomView((s) => s.view);
  const binding = useRollModeMenu({ source: props.mode?.source ?? props.name, name: props.name, capability: props.mode?.capability ?? { d20: false, visibility: "creature" }, dm: true, disabled: off || props.busy, valid: () => room.getState().view === liveView && props.mode?.valid() !== false, onTap: () => { if (!props.busy) props.onTap(); }, onRoll: (override) => props.mode?.onRoll(override) });
  const { tooltipHold: _hold, ...buttonProps } = binding.buttonProps;
  return (
    <><button
      {...buttonProps}
      aria-describedby={binding.describe()}
      type="button"
      aria-label={props.name}
      aria-busy={props.busy ? true : undefined}
      disabled={off}
      title={props.disabled ?? undefined}
      style={{
        display: "flex",
        alignItems: "center",
        justifyContent: props.center ? "center" : "flex-start",
        minHeight: theme.touch,
        minWidth: 0,
        padding: `0 ${theme.space(3)}px`,
        borderRadius: theme.radius.md,
        border: `${theme.line.border}px solid ${theme.color.controlBorder}`,
        background: theme.color.surfaceRaised,
        color: off ? theme.color.textDisabled : theme.color.text,
        fontFamily: theme.font.body,
        fontSize: theme.font.body14,
        fontWeight: theme.weight.strong,
        textAlign: props.center ? "center" : "left",
        overflowWrap: "anywhere",
        cursor: off || props.busy ? "default" : "pointer",
        ...binding.pressStyle,
      }}
    >
      {props.busy ? `${props.text}…` : props.text}
    </button>{binding.menu}</>
  );
}

/** A capitals label inside a group, an h4 under the group's h3 (6.6), in the panel's one label look. */
function GridLabel(props: { id: string; children: ReactNode }) {
  return (
    <h4 id={props.id} data-section-label="" style={{ margin: 0, paddingBottom: theme.space(2), ...sectionLabelLook() }}>
      {props.children}
    </h4>
  );
}

function QuickGrid(props: { label: string; n: number; kind: "save" | "check"; disabled: string | null; onTap(a: AbilityKey): void; mode(a: AbilityKey): CellMode }) {
  const id = useId();
  return (
    <div role="group" aria-labelledby={id} style={{ display: "grid" }}>
      <GridLabel id={id}>{`${props.label} for ${props.n}`}</GridLabel>
      {/* Rows of one height, as a creature's grids (RollOptions.tsx Grid). */}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(3, minmax(0, 1fr))", gridAutoRows: "1fr", gap: theme.space(1) }}>
        {ABILITY_KEYS.map((a) => (
          <Cell key={a} text={ABILITY_SHORT[a]} name={`${ABILITY_SHORT[a]} ${props.kind} for ${props.n}`} disabled={props.disabled} mode={props.mode(a)} onTap={() => props.onTap(a)} />
        ))}
      </div>
    </div>
  );
}

type Attacker = { creature: ActorTarget; named: NamedRoll };

/**
 * A shared attack's roll for each attacker. Each takes the preset of its own
 * attack as that creature rolls it (attackTest), so strong wind's
 * Disadvantage lands on the ones making a ranged weapon attack
 * (docs/design/design-v1-weather.md 2.1).
 */
export function attackPanelRolls(each: readonly Attacker[], dice: DiceView): PanelRoll[] {
  return each.map(({ creature, named }) => {
    const preset = presetFor(dice, creature, attackTest(named));
    return { formula: withExtra(d20Formula(named.attack ?? 0), preset.extra), label: cutLabel(named.name), creature, sources: [...preset.sources] as AdvantageSource[], ...(named.critOn ? { critOn: named.critOn } : {}) };
  });
}

/**
 * What bears on a shared attack, said once under it: each attacker's
 * preset words ("Dis: Strong wind" for three Shortbows in strong wind) and
 * their reminders, each once. Words that bear on only some of the attackers
 * name them ("Dis: Poisoned for Goblin 1 and Goblin 2"), so the note never
 * says of the whole attack what one creature's roll does not take
 * (GS-MIXED-NOTE). Empty when nothing does.
 */
export function sharedAttackNote(each: readonly Attacker[], dice: DiceView, labels: Labels): string {
  const presets = each.map(({ creature, named }) => presetFor(dice, creature, attackTest(named)));
  const lines = presets.map((p) => presetLine(p).split(". ").filter(Boolean));
  const parts = [...new Set(lines.flat())];
  const words = parts.map((part) => {
    const owners = each.flatMap((e, i) => (lines[i]!.includes(part) ? [attackerName(e.creature, dice, labels)] : []));
    return owners.length === each.length ? part : `${part} for ${joinNames(owners)}`;
  });
  return joinSentences([words.join(". "), ...presetNotes(presets)]);
}

/** An attacker's name as the group's other lines say it: its token's, or its character's. */
function attackerName(creature: ActorTarget, dice: DiceView, labels: Labels): string {
  if ("tokenId" in creature) {
    const token = dice.view.tokens[creature.tokenId];
    return token ? displayName(token, labels) : "a creature";
  }
  return dice.view.characters[creature.characterId]?.name ?? "a character";
}

/** An attack every selected block has by name, with each creature's own roll of it. */
export type SharedAttackRow = { name: string; each: Attacker[] };

/**
 * The attacks every selected block has by name (4.4), in the first
 * creature's order. Each keeps its own bonus and critical range.
 */
export function sharedAttacksOf(dice: DiceView, creatures: readonly ActorTarget[]): SharedAttackRow[] {
  const lists = creatures.map((c) => ({ c, named: creatureRolls(dice, c)?.named.filter((r) => r.attack !== undefined) ?? [] }));
  const first = lists[0];
  if (!first) return [];
  return first.named
    .filter((r) => lists.every((l) => l.named.some((x) => x.name === r.name)))
    .map((r) => ({ name: r.name, each: lists.map((l) => ({ creature: l.c, named: l.named.find((x) => x.name === r.name)! })) }));
}

/**
 * A shared attack's state, kept out of its row so a fold that unmounts the
 * row keeps it (docs/design/design-v1-dice-pass.md 5.3 and 6.6): the AC typed, the
 * AC as the last attack sent it, the attackers and AC as sent, so the
 * results and their damage stay theirs when the selection changes after
 * the tap, and the damage roll's tag.
 */
export type SharedAttackState = {
  ac: number | null;
  acSent: number | null;
  sent: { tag: string; each: Attacker[]; ac: number | null } | null;
  damageTag: string | null;
};

export type SharedAttacks = { byName: Readonly<Record<string, SharedAttackState>> };

export const NO_ATTACK: SharedAttackState = { ac: null, acSent: null, sent: null, damageTag: null };

/**
 * Keyed by the attack's name within the view of several, never by the
 * selection, so an attack that stays shared as the selection changes keeps
 * what it sent. Per Room page, as every option the panel keeps. `stop`
 * ends the watch on it (watchShared), once one is running.
 */
export const sharedAttacksSlot = scopeSlot(
  (): { store: StoreApi<SharedAttacks>; stop: (() => void) | null } => ({ store: createStore<SharedAttacks>(() => ({ byName: {} })), stop: null }),
  (slot) => {
    slot.stop?.();
    // React's development double mount keeps using the Room after disposing it, and the next view of several watches again.
    slot.stop = null;
  },
);

function useSharedAttacksStore() {
  return useScoped(sharedAttacksSlot).store;
}

/**
 * Watches the selection for the attacks' state, whether the view of
 * several is drawn then or not (docs/design/design-v1-dice-pass.md 5.3): fewer
 * than two selected clears every attack, so a selection that goes to one
 * and back never shows the old hits, and a selection that no longer shares
 * an attack drops that one, so a phone's Dice sheet closed while the DM
 * selects others never brings back hits a selection in between lost.
 * A selected creature whose block has yet to load drops nothing, since it
 * may share what it holds, and the view's own check settles it once drawn.
 * A DM made a player has no such view, so their attacks go too.
 * `srd` is the SRD as loaded so far. Hands back the end of the watch.
 */
export function watchSelection(attacks: StoreApi<SharedAttacks>, room: Pick<RoomViewStore, "subscribe">, srd: () => DiceView["srd"]): () => void {
  let seen: readonly string[] | null = null;
  return room.subscribe((s) => {
    const ids = s.you?.role === "dm" ? s.local.selectedIds : NONE;
    if (ids === seen) return;
    seen = ids;
    if (Object.keys(attacks.getState().byName).length === 0) return;
    if (ids.length < 2) {
      attacks.setState({ byName: {} });
      return;
    }
    const gone = unshared(s, ids, Object.keys(attacks.getState().byName), srd());
    if (gone.length > 0) attacks.setState((a) => keepShared(a, Object.keys(a.byName).filter((name) => !gone.includes(name))));
  });
}

const NONE: readonly string[] = [];

/** The watch on the selection, and the page's own reload held while an AC typed here is still to be used: the Dice sheet closed to pick on the map keeps it (state/reloadHold.ts). */
export function watchShared(attacks: StoreApi<SharedAttacks>, room: Pick<RoomViewStore, "subscribe">, ui: Pick<RoomUi, "holdReload">, srd: () => DiceView["srd"]): () => void {
  const unwatch = watchSelection(attacks, room, srd);
  const release = followReloadHold(ui, attacks, (s) => Object.values(s.byName).some(unsentAc), { until: "use or clear the AC you typed" });
  return () => {
    unwatch();
    release();
  };
}

/** Of these kept attacks, the ones some selected creature whose block has loaded lacks by name, so they are no longer shared whatever the rest hold. */
function unshared(s: Pick<RoomView, "view" | "you">, ids: readonly string[], names: readonly string[], srd: DiceView["srd"]): string[] {
  if (!s.view || !s.you) return [];
  const dice: DiceView = { you: s.you, view: s.view, srd };
  const loaded = ids.flatMap((tokenId) => creatureRolls(dice, { tokenId }) ?? []);
  return names.filter((name) => loaded.some((rolls) => !rolls.named.some((r) => r.attack !== undefined && r.name === name)));
}

/** One attack's state changed, the others as they were. */
export function patchShared(s: SharedAttacks, name: string, patch: Partial<SharedAttackState>): SharedAttacks {
  return { byName: { ...s.byName, [name]: { ...(s.byName[name] ?? NO_ATTACK), ...patch } } };
}

/** Only the attacks still shared keep their state. The same object when none goes, so a store with nothing to drop tells no one. */
export function keepShared(s: SharedAttacks, names: readonly string[]): SharedAttacks {
  const gone = Object.keys(s.byName).filter((name) => !names.includes(name));
  if (gone.length === 0) return s;
  return { byName: Object.fromEntries(Object.entries(s.byName).filter(([name]) => names.includes(name))) };
}

/** An AC typed since the last attack, which only a tap sends. */
export function unsentAc(state: SharedAttackState | undefined): boolean {
  return state !== undefined && state.ac !== state.acSent;
}

/** The hits among an attack's results as they landed, judged by the AC it was sent with, else the AC typed now. */
function hitsOf(state: SharedAttackState, receipt: ReceiptState | null) {
  const sent = state.sent;
  const results = sent && receipt?.state === "committed" ? attackResults(sent.each, rollsOf(receipt.lines), sent.ac ?? state.ac) : [];
  return { results, hits: results.filter((r) => r.verdict === "hit" || r.verdict === "critical") };
}

/** An attack in the folded group's summary: its name, and the hits that wait for their damage, "Scimitar: 2 hits". */
export function attackSummary(name: string, state: SharedAttackState | undefined, receipt: (tag: string) => ReceiptState | null): string {
  if (!state?.sent || state.damageTag !== null) return name;
  const { hits } = hitsOf(state, receipt(state.sent.tag));
  return hits.length > 0 ? `${name}: ${hits.length} hit${hits.length === 1 ? "" : "s"}` : name;
}

/**
 * One shared attack (4.4) against an optional AC sent as the roll's AC,
 * never as a DC. "Roll damage for 4 hits" rolls each hit's damage, a
 * critical's by the room's rule, in one line, which an HP entry offers as
 * one chip: one target takes the hits, so there is no Apply.
 */
function SharedAttack(props: { name: string; each: Attacker[]; dice: DiceView; blocked: string | null }) {
  const labels = useLabels();
  const panel = useDicePanel();
  // The attack rolls for every attacker, whose Secret start the panel reads as it rolls.
  const presses = useRollPresses(props.each.map((e) => e.creature));
  const room = useRoomStore();
  const store = useSharedAttacksStore();
  const state = useStore(store, (s) => s.byName[props.name] ?? NO_ATTACK);
  const set = (patch: Partial<SharedAttackState>) => store.setState((s) => patchShared(s, props.name, patch));
  const receipt = useReceipt(state.sent?.tag ?? null);
  const damage = useReceipt(state.damageTag);
  const { results, hits } = hitsOf(state, receipt);
  // The damage rolls only for the recorded hits, whichever creatures are selected now (FL17-ASTRA-04).
  const damagePresses = useRollPresses(hits.map(({ each }) => each.creature));
  const n = props.each.length;
  const attack = (override?: RollModeOverride) => {
    const rolls = attackPanelRolls(props.each, props.dice);
    const ac = state.ac;
    set({ damageTag: null });
    const rows = props.each.map((e) => attackRow(creatureKey(props.dice.view, e.creature), e.named.key));
    const tag = panel.roll(rolls, { rows, ...(ac !== null ? { ac } : {}), ...(override ? { override } : {}) });
    // The attack sends the AC, and the field stays to read the hits, so the AC counts from the last attack on (docs/design/design-v1-sheet-swipe.md 4.6).
    set({ sent: tag ? { tag, each: [...props.each], ac } : null, acSent: ac });
  };
  const rollDamage = (override?: RollModeOverride) => {
    const label = `${props.name} damage for ${hits.length} hits`;
    const rolls = hits.flatMap(({ each, verdict }) =>
      damageRolls({ ...each.named, name: label }, { on: new Set(), critical: verdict === "critical", creature: each.creature }).map((r) => ({ ...r, label: cutLabel(`${label}${r.label?.includes(",") ? `,${r.label.split(",").at(-1)}` : ""}`) })),
    );
    set({ damageTag: panel.roll(rolls.map((r) => ({ ...r, modeEligible: false })), override ? { override } : {}) });
  };
  const source = JSON.stringify([props.name, props.each, state, props.each.map(({ creature, named }) => presetFor(props.dice, creature, attackTest(named))), secretStartIn(room.getState(), props.each.map((e) => e.creature)), panel.adv, panel.dis, panel.secret]);
  const valid = () => props.blocked === null && room.getState().connection === "open" && receipt?.state !== "sending" && JSON.stringify(room.getState().local.selectedIds) === JSON.stringify(props.each.flatMap((e) => "tokenId" in e.creature ? [e.creature.tokenId] : []));
  const secret = receipt?.state === "committed" && receipt.lines.some((line) => line.data?.type === "dice" && line.data.to === "dm");
  const secretDamage = damage?.state === "committed" && damage.lines.some((line) => line.data?.type === "dice" && line.data.to === "dm");
  const resultText = (r: typeof results[number]) => `${r.roll.total}${r.verdict === "critical" ? " Critical Hit" : r.verdict === "hit" ? " hit" : r.verdict === "miss" ? " miss" : ""}`;
  const plainResults = results.map(resultText).join(", ");
  const detailedResults = results.map((r) => {
    const mode = informativeRollMode(r.roll, secret && !panel.secret);
    return `${resultText(r)}${mode ? ` (${mode})` : ""}`;
  }).join(", ");
  const modes = results.map((r) => informativeRollMode(r.roll, secret && !panel.secret));
  const commonMode = modes[0];
  const missingModes = modes.every((mode) => mode === commonMode) ? commonMode ? `, ${commonMode}` : "" : `; ${detailedResults}`;
  const total = damage?.state === "committed" ? rollsOf(damage.lines).reduce((a, r) => a + r.total, 0) : null;
  const note = sharedAttackNote(props.each, props.dice, labels);
  return (
    // Named for the attack alone, as its button's name grows with what bears on it. Every shared attack has a Target's AC field, and this says whose.
    <div role="group" aria-label={`${props.name} for ${n}`} style={{ display: "grid", gap: theme.space(1), borderTop: `${theme.line.border}px solid ${theme.color.border}`, paddingTop: theme.space(1) }}>
      <div style={{ display: "flex", gap: theme.space(2), alignItems: "center", flexWrap: "wrap" }}>
        <div style={{ flex: "1 1 auto", display: "grid" }}>
          <Cell text={`${props.name} for ${n}`} name={[`${props.name} for ${n}`, note].filter(Boolean).join(", ")} disabled={props.blocked} busy={receipt?.state === "sending"} onTap={attack} mode={{ source: `${source}|attack`, capability: { d20: true, visibility: "selectable", manual: presses }, valid, onRoll: attack }} />
        </div>
        <NumberField label="Target's AC" value={state.ac ?? undefined} min={1} max={50} nullable placeholder="AC" onCommit={(ac) => set({ ac })} width={72} />
      </div>
      {note ? <Help>{note}</Help> : null}
      {results.length > 0 ? (
        <Note><RollResultLine text={plainResults} expanded={detailedResults} missing={missingModes} /></Note>
      ) : null}
      {hits.length > 0 ? (
        <Cell text={`Roll damage for ${hits.length} hit${hits.length === 1 ? "" : "s"}`} name={`Roll damage for ${hits.length} hit${hits.length === 1 ? "" : "s"}`} disabled={props.blocked} busy={damage?.state === "sending"} onTap={rollDamage} mode={{ source: `${source}|damage`, capability: { d20: false, visibility: "selectable", damage: true, manual: damagePresses }, valid: () => valid() && damage?.state !== "sending", onRoll: rollDamage }} />
      ) : null}
      {total !== null ? <Note><RollResultLine text={`${total} damage. Every HP entry offers it as a chip.`} expanded={`${total} damage${secretDamage && !panel.secret ? ", Secret" : ""}. Every HP entry offers it as a chip.`} missing=" Secret" /></Note> : null}
    </div>
  );
}

/** "Initiative for the 4 in the fight" (4.4), by the tracker's auto initiative mode (section 7). Shown only for monsters in the fight. */
function GroupInitiative(props: { tokenIds: readonly string[]; blocked: string | null }) {
  const auto = useAutoInitiativeFor(props.tokenIds);
  if (auto.count === 0) return null;
  const words = `Initiative for the ${auto.count} in the fight`;
  return <Cell text={words} name={words} busy={auto.busy} disabled={props.blocked} center onTap={auto.press} mode={{ source: auto.source, capability: { d20: true, visibility: "creature" }, valid: auto.valid, onRoll: auto.press }} />;
}
