import { useRef, useState } from "react";
import { RollResultLine } from "../rolls/card.ts";
import type { RollModeOverride } from "../dice/rollMode.ts";
import { ProficiencyLabel } from "../../components/ProficiencyMark.tsx";
import { theme } from "../../lib/theme.ts";
import { useRoomActions, useRoomStore } from "../../state/view.ts";
import { useRowFacts, useYou } from "./hooks.ts";
import {
  entryActor,
  entryName,
  lineTarget,
  type ConcentrationPrompt,
} from "./logic.ts";
import { knownOrTyped } from "../rolls/card.ts";
import { bonusFor } from "#shared/dice/bonus.ts";
import { creatureProficiency, creatureRolls } from "../dice/creature.ts";
import { presetFor } from "../dice/presets.ts";
import { useDiceView } from "../dice/useDiceView.ts";
import { useActOnce, useRollBlocked } from "../dice/useRollOption.ts";
import { alertCard as card } from "./alertCard.ts";
import { CardBonus, CardButtons, CardChips, rollTrouble, useCardRoll, useCardSend, useTypedRoll } from "./CardRoll.tsx";
import {
  cardRoll,
  CONCENTRATION_TEST,
  concentrationCard,
  concentrationResistOp,
  concentrationRollTo,
  concentrationWords,
  endConcentrationOps,
  passConcentrationOp,
  legendaryLeft,
  type CardChip,
  type ConcentrationAction,
} from "./saveCards.ts";
import { useLabels } from "../../state/labels.ts";

/** The row that keeps a concentration card's roll (CardRoll.tsx useCardRoll). */
export function concentrationRow(prompt: ConcentrationPrompt): string {
  return `concentration|${prompt.logId}`;
}

/**
 * A concentration check (design 9.5, docs/design/design-v1-roll-options.md 6.2):
 * Passed settles it and Failed ends the creature's concentration, with
 * Roll beside them for whoever answers it, by the creature's preset and
 * the card's own Adv and Dis, so Bless, Bane and Exhaustion count and a
 * feature such as War Caster takes Adv. With the DC on the card the roll
 * decides it. A creature the DM runs with Legendary Resistance left waits
 * on a fail, rolled or tapped, until the DM spends a use or accepts it.
 * Without the DC the total shows and Passed or Failed decide.
 */
export function ConcentrationCard(props: { prompt: ConcentrationPrompt; onResult(text: string, suffix?: string): void }) {
  const labels = useLabels();
  const { prompt } = props;
  const root = useRef<HTMLElement>(null);
  const dm = useYou().role === "dm";
  const actions = useRoomActions();
  const room = useRoomStore();
  const facts = useRowFacts();
  const blocked = useRollBlocked();
  const target = lineTarget(facts.view, prompt.about);
  const name = entryName(facts.view, target, labels);
  const actor = entryActor(facts.view, target);
  const effects = actor?.effects ?? [];
  // On another scene, whose creatures the DM's copy lacks (logic.ts openChecks).
  const away = dm && actor === undefined;
  const spell = effects.find((e) => e.key === "concentrating")?.spell;
  const { dice, failed } = useDiceView([target]);
  const rolls = dice ? creatureRolls(dice, target) : null;
  const [bonusText, setBonusText] = useState("");
  const typed = knownOrTyped(rolls?.numbers ? bonusFor(rolls.numbers, CONCENTRATION_TEST) : null, bonusText, rolls !== null);
  const { bonus } = typed;
  const typedRoll = useTypedRoll(typed.typing, typed.waits, blocked);
  const preset = dice && rolls ? presetFor(dice, target, CONCENTRATION_TEST, { rolls }) : null;
  // Only the DM spends Legendary Resistance (actor.outcome is the DM's).
  const left = dm ? legendaryLeft(actor) : 0;
  const [chip, setChip] = useState<CardChip>(null);
  const [failTapped, setFailTapped] = useState(false);
  const own = useCardRoll(concentrationRow(prompt));
  const send = useCardSend<ConcentrationAction>();

  const end = () => {
    // Its effects as they stand now: a second tap, or another device, may have ended it already.
    const now = room.getState().view;
    const current = now ? (entryActor(now, target)?.effects ?? []) : effects;
    send.send("fail", endConcentrationOps(target, current, prompt.logId));
  };
  const pass = () => send.send("pass", [passConcentrationOp(prompt.logId)]);
  useActOnce(own.tag, own.rolls, (landed) => {
    const total = landed[0]?.total;
    if (total === undefined || prompt.dc === undefined) return;
    const decided = total >= prompt.dc ? "pass" : left === 0 && !away ? "fail" : null;
    if (decided === null) return;
    // The card goes as the roll decides it, so its result stays a moment as a notice.
    props.onResult(concentrationWords(name, total, decided), own.mode ? ` ${own.mode}.` : undefined);
    if (decided === "pass") pass();
    else end();
  });

  const model = concentrationCard({ dc: prompt.dc, bonus, typed: typed.typing, loading: !failed && rolls === null, preset, legendaryLeft: left, failTapped, rolled: own.rolls[0]?.total ?? null, away });
  const trouble = rollTrouble(own.receipt, own.unsent);
  const valid = () => {
    const state = room.getState();
    return state.connection === "open" && !!state.view && !!entryActor(state.view, target)?.effects.some((e) => e.key === "concentrating");
  };
  const tap = (action: ConcentrationAction, override?: RollModeOverride) => {
    switch (action) {
      case "roll":
        if (typedRoll.closed) typedRoll.open();
        else if (bonus !== null && preset) {
          if (override && (blocked || own.waiting || send.busy || !valid())) return;
          const state = room.getState().view;
          if (state) own.roll([cardRoll(target, bonus, preset, CONCENTRATION_TEST, chip)], { ...concentrationRollTo(state, dm, { target, dc: prompt.dc }), override });
        }
        return;
      case "pass":
        pass();
        return;
      case "fail":
        if (left > 0) setFailTapped(true);
        else end();
        return;
      case "resist":
        send.send("resist", [concentrationResistOp(target, actions.newId(), prompt.logId)]);
        return;
      case "accept":
        end();
        return;
    }
  };
  return (
    // Focusable from script, not by Tab, so the dock's summary can show it (pages/fold.ts focusAlert).
    <section
      role="group"
      ref={root}
      aria-label={`Concentration save for ${name}`}
      tabIndex={-1}
      data-focus-home=""
      data-alert="concentration"
      data-alert-id={prompt.logId}
      style={{ ...card, display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: theme.space(2) }}
    >
      <div>
        <div style={{ fontWeight: theme.weight.bold }}>
          <ProficiencyLabel level={dice ? creatureProficiency(dice, target, CONCENTRATION_TEST) : "none"}>Concentration save</ProficiencyLabel>
        </div>
        <div style={{ fontSize: theme.font.body14, color: theme.color.textMuted }}>
          {name}
          {spell ? ` (${spell})` : ""} took damage.
          {prompt.dc !== undefined ? ` Constitution save, DC ${prompt.dc}.` : " Constitution save."}
        </div>
      </div>
      {model.status || trouble ? (
        <div role="status" style={{ display: "grid", gap: theme.space(1), fontSize: theme.font.body14 }}>
          {model.status ? <RollResultLine text={model.status} suffix={own.mode ? ` ${own.mode}.` : ""} /> : null}
          {trouble ? <span style={{ color: own.receipt?.state === "refused" ? theme.color.dangerText : theme.color.textMuted }}>{trouble}</span> : null}
        </div>
      ) : null}
      {model.rollNote ? <div style={{ fontSize: theme.font.small, color: theme.color.textMuted }}>{model.rollNote}</div> : null}
      {model.buttons.some((b) => b.action === "roll") && !typedRoll.closed ? (
        <CardChips chip={chip} onChange={setChip} name={name} bonus={typed.typing ? <CardBonus name={name} value={bonusText} error={typed.error} onChange={setBonusText} /> : null} />
      ) : null}
      <CardButtons buttons={model.buttons} busy={send.busy} rollBusy={own.waiting || model.rollLoading} blocked={typedRoll.blocked} rollOpens={typedRoll.closed} onTap={tap} rollMenu={{
        source: JSON.stringify([prompt, target, bonus, bonusText, chip, preset, model, typedRoll.closed, dice ? concentrationRollTo(dice.view, dm, { target, dc: prompt.dc }) : null]),
        name: `Concentration save for ${name}`, capability: { d20: !typedRoll.closed, visibility: "creature" }, dm,
        disabled: !!typedRoll.blocked || own.waiting || model.rollLoading,
        valid: () => send.busy === null && valid(), fallbackFocus: () => root.current,
        onTap: () => tap("roll"), onRoll: (override) => tap("roll", override),
      }} />
    </section>
  );
}
