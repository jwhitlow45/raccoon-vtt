import { useMemo, type MouseEvent } from "react";
import type { Character } from "#shared/model.ts";
import { Icon } from "../../components/Icon.tsx";
import { Act, Acts, Main } from "../../components/kinds/index.ts";
import { Help } from "../../components/Panel.tsx";
import { VISUALLY_HIDDEN } from "../../lib/a11y.ts";
import { inRoomOf } from "../../lib/handBack.ts";
import { holdKey } from "../../lib/heldKey.ts";
import { theme } from "../../lib/theme.ts";
import { useRoomScope, type RoomScope } from "../../state/scope.ts";
import { partMark } from "../modules/gate.ts";
import { useModule } from "../modules/Gate.tsx";
import { openPcStats } from "../pcstats/open.ts";
import { openSetupSheet } from "./characterPage.ts";
import { CREATURE_HEADING } from "./CreatureHeader.tsx";
import { setupAction, setupSteps, setupSummary, type SetupStep, type SetupStepId } from "./setupSteps.ts";
import { FOLD_LINE, PanelFold } from "./PanelFold.tsx";

/** What finds a step's button again: a character's page, marked with the character's id, its First steps, and each step in it. */
export const SETUP_MARK = { page: "data-character-page", group: "data-setup-group", step: "data-setup-step" } as const;

/** A character's steps, with the parts this device hides left out. */
export function useSetupSteps(character: Character): SetupStep[] {
  const classResources = useModule("classResources");
  const spellSlots = useModule("spellSlots");
  const hitDice = useModule("hitDice");
  const ddb = useModule("ddb");
  return useMemo(() => setupSteps(character, { classResources, spellSlots, hitDice, ddb }), [character, classResources, spellSlots, hitDice, ddb]);
}

/**
 * Where focus goes as the editor a step opened closes with the step's button
 * gone. A page drawn anew in the same Room, as when a tablet turns across
 * 900 px, holds the same button in another element. A Save that finished the step leaves the
 * next open one: the steps after it first, then those before it. With none,
 * focus goes to the group's fold, and once the group has left, to the
 * character's name.
 */
export function setupHome(from: Pick<HTMLElement, "closest"> | null, characterId: string, step: SetupStepId, doc: Pick<Document, "querySelectorAll"> = document): () => HTMLElement | null {
  const page = from?.closest<HTMLElement>(`[${SETUP_MARK.page}]`) ?? null;
  const inRoom = inRoomOf(from);
  return () => {
    // Read off each page, not put into the selector: an id may hold any character.
    const here = page?.isConnected ? page : [...doc.querySelectorAll<HTMLElement>(`[${SETUP_MARK.page}]`)].find((el) => el.getAttribute(SETUP_MARK.page) === characterId && inRoom(el));
    if (!here) return null;
    const rows = [...here.querySelectorAll<HTMLElement>(`[${SETUP_MARK.step}]`)];
    const at = Math.max(0, rows.findIndex((row) => row.getAttribute(SETUP_MARK.step) === step));
    for (const row of [...rows.slice(at), ...rows.slice(0, at)]) {
      const button = row.querySelector<HTMLElement>("button");
      if (button) return button;
    }
    return here.querySelector(`[${SETUP_MARK.group}]`)?.querySelector<HTMLElement>(FOLD_LINE) ?? here.querySelector<HTMLElement>(CREATURE_HEADING);
  };
}

/** Opens the editor that fills a step in, the same one its own part of the page opens. */
export function openStep(scope: RoomScope, characterId: string, step: SetupStepId, from: HTMLElement | null): void {
  const fallback = setupHome(from, characterId, step);
  switch (step) {
    case "classes":
      return openSetupSheet(scope, characterId, { kind: "classes" }, { opener: from, fallback });
    case "statBlock":
      return openPcStats(scope, characterId, { fallback });
    case "attacks":
      return openPcStats(scope, characterId, { start: "weapon", fallback });
    case "resources":
      return openSetupSheet(scope, characterId, { kind: "resource", mode: { kind: "add" } }, { opener: from, fallback });
  }
}

/**
 * First steps, on a character's page under its header and HP: what a new character
 * still needs, in an order where each step helps the next (setupSteps.ts).
 * Each part has an Add of its own further down the page, in Uses and rest and
 * the Stat block group, where nobody new to the app found an order. The group
 * leaves once its steps are done. Only the first open step's button is
 * solid, so one thing at a time asks to be pressed.
 */
export function SetupGroup(props: { character: Character; steps: readonly SetupStep[]; fold: { open: boolean; onToggle(): void } }) {
  const { character, steps } = props;
  const next = steps.find((s) => s.done === null);
  return (
    <div {...{ [SETUP_MARK.group]: "" }}>
      <PanelFold title="First steps" icon="token" fold={props.fold} value={setupSummary(steps)}>
        <Help>Each step opens where you fill it in. Skip any your table does not use.</Help>
        {/* The role, since Safari drops a list with no markers from what VoiceOver reads. */}
        <ol role="list" style={{ listStyle: "none", margin: 0, padding: 0, display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: theme.space(3) }}>
          {steps.map((step, i) => (
            <Step key={step.id} characterId={character.id} step={step} number={i + 1} next={step === next} />
          ))}
        </ol>
      </PanelFold>
    </div>
  );
}

/** The number's circle, and the line the title stands on beside it. */
const MARK_PX = theme.icon.lg;

function Step(props: { characterId: string; step: SetupStep; number: number; next: boolean }) {
  const { step } = props;
  const scope = useRoomScope();
  const done = step.done !== null;
  const opens = {
    "data-rvtt-action": setupAction(step.id, props.characterId),
    onClick: (e: MouseEvent<HTMLButtonElement>) => openStep(scope, props.characterId, step.id, e.currentTarget),
  };
  // The check keeps the circle its number stood in, so the marks stay one column.
  const mark = { display: "grid", placeItems: "center", boxSizing: "border-box", width: MARK_PX, height: MARK_PX, borderRadius: theme.radius.round, fontSize: theme.font.small, fontWeight: theme.weight.bold, lineHeight: 1 } as const;
  return (
    <li
      {...{ [SETUP_MARK.step]: step.id }}
      {...(step.id === "resources" ? partMark("classResources") : null)}
      onKeyDown={(e) => {
        if (e.key !== "Enter") return;
        // Focus lands on a step's button as a sheet closes, so an Enter held on its Save would open the next one, and an Enter held here would press on in the editor it opens.
        if (e.repeat) e.preventDefault();
        else holdKey(e.nativeEvent);
      }}
      style={{ display: "grid", gridTemplateColumns: "auto minmax(0, 1fr)", columnGap: theme.space(2), alignItems: "start" }}
    >
      <span aria-hidden style={{ ...mark, ...(done ? { color: theme.color.success } : null), border: `${theme.line.border}px solid ${done ? theme.color.success : theme.color.controlBorder}` }}>
        {done ? <Icon name="check" size="sm" /> : props.number}
      </span>
      <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: theme.space(1), justifyItems: "start" }}>
        <div style={{ display: "flex", alignItems: "center", minHeight: MARK_PX, fontSize: theme.font.body14, fontWeight: theme.weight.bold, lineHeight: theme.leading.tight }}>
          <span>
            {step.title}
            {done ? <span style={VISUALLY_HIDDEN}>, done</span> : null}
          </span>
        </div>
        {/* What it holds may be one unbroken word, as a weapon's or a resource's name may be. */}
        <Help style={{ overflowWrap: "anywhere" }}>{step.done ?? step.help}</Help>
        {step.button !== null ? (
          <Acts>{props.next ? <Main {...opens}>{step.button}</Main> : <Act {...opens}>{step.button}</Act>}</Acts>
        ) : null}
      </div>
    </li>
  );
}
