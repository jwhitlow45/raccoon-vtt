import type { ReactNode } from "react";
import { LIMITS } from "#shared/limits.ts";
import type { Character } from "#shared/model.ts";
import type { ActorTarget } from "#shared/protocol.ts";
import { CLASS_NAMES, levelUps } from "#shared/rules/classResources.ts";
import { Act, Add, Line } from "../../components/kinds/index.ts";
import { Help } from "../../components/Panel.tsx";
import { inRoomOf } from "../../lib/handBack.ts";
import { GAPS } from "../../lib/kindLooks.ts";
import { theme } from "../../lib/theme.ts";
import { useRoomScope } from "../../state/scope.ts";
import { partMark } from "../modules/gate.ts";
import { HiddenHere, useModule } from "../modules/Gate.tsx";
import type { ModuleId } from "../modules/registry.ts";
import { updateTitle } from "../resources/logic.ts";
import type { SheetMode } from "../resources/ResourceSheet.tsx";
import { openSetupSheet } from "../tokens/characterPage.ts";
import { FOLD_LINE } from "../tokens/PanelFold.tsx";
import { setupAction } from "../tokens/setupSteps.ts";
import { Section } from "../tokens/ui.tsx";
import { classesLine, levelMismatch, NO_CLASSES, NOTHING_NO_CLASSES } from "../slots/logic.ts";
import { CreatureUses, useUsesPresence } from "./CombatUses.tsx";

/** What Uses says with nothing in it, where class resources are added (the D&D Beyond stack's words). */
export const NOTHING_TO_LIST = "Count Rage, Channel Divinity, Lay on Hands and the like here, picked by class and level, typed, or brought in with Re-sync from D&D Beyond.";
/** The same words while D&D Beyond hides on this device, which takes Re-sync (D-261127-714). */
export const NOTHING_TO_LIST_NO_DDB = "Count Rage, Channel Divinity, Lay on Hands and the like here, picked by class and level, or typed.";

/** Add a class resource's box and the Classes line's, each marked with its character's id. */
const BOX = { add: "data-uses-add", classes: "data-uses-classes" } as const;

/**
 * Where focus goes as a sheet Uses opened closes with its opener gone. What
 * it saved can take the opener with it: Remove takes the resource's Edit, an
 * answered level-up takes its line's Update, and the first class swaps Add
 * your classes for Edit classes. Focus then goes to Add a class resource, or
 * for the Classes sheet to the Classes line's control, else the section's
 * first control, never the page (D-261024-43). A panel drawn anew while the
 * sheet was open, as when a tablet turns across 900 px, holds this
 * character's Uses in another section of the same Room, found by its boxes'
 * id. From a question above the line of Uses and rest (UsesAsks), it goes to
 * the next question, else to Uses, or to that line while it is shut.
 */
export function usesHome(from: Pick<HTMLElement, "closest"> | null, characterId: string, first: keyof typeof BOX, doc: Pick<Document, "querySelectorAll"> = document): () => HTMLElement | null {
  const section = from?.closest("section") ?? null;
  const inRoom = inRoomOf(from);
  return () => {
    // Read off each box, not put into the selector: an id may hold any character.
    const boxes = [...doc.querySelectorAll(`[${BOX.add}], [${BOX.classes}]`)];
    const here = section?.isConnected ? section : boxes.find((el) => [BOX.add, BOX.classes].some((box) => el.getAttribute(box) === characterId) && inRoom(el))?.closest("section");
    const control = here?.querySelector<HTMLElement>(`[${BOX[first]}] button`) ?? here?.querySelector<HTMLElement>("button");
    if (control) return control;
    const fold = [...doc.querySelectorAll("[data-uses-of]")].find((el) => el.getAttribute("data-uses-of") === characterId && inRoom(el));
    return fold?.querySelector<HTMLElement>(FOLD_LINE) ?? null;
  };
}

/**
 * The Uses section on the token panel and a character's page
 * (docs/design/design-v1-token-sections.md 3.1): the one list the token bar's
 * drawer and the tracker row's group show, for the DM and the creature's
 * owners while it has something in it. With `character`, the character whose class resources this
 * viewer edits (the DM and its players, never a player lent only its
 * token), it also stands with nothing in it, so Add is reached: each
 * resource gains Edit on its button line, and Add, or the limit's line,
 * comes last. What a new level asks stands above the fold's line (UsesAsks).
 *
 * Class resources hidden on this device take their rows, the level-up ask,
 * Add and its sheet, and the section's foot names the hidden parts the
 * character holds with their Show (docs/design/design-v1-features.md 6, the
 * uses home). On the character's own page a viewer who may add class
 * resources holds them already (D-261127-423). The Classes line, the level
 * line and the Classes sheet count for both slot parts, so they hide only
 * while Spell slots and Hit Point Dice both hide (docs/design/design-v1-slots.md 4).
 */
export function UsesSection(props: { target: ActorTarget; name: string; character?: Character; search?: { classes: string; slots: string } }) {
  const { character } = props;
  const presence = useUsesPresence(props.target);
  const resourcesShown = useModule("classResources");
  const ddbShown = useModule("ddb");
  const slotsShown = useModule("spellSlots");
  const diceShown = useModule("hitDice");
  const classesShown = slotsShown || diceShown;
  const { open, openClasses } = useUsesSheets(character);
  if (!character && presence === "no") return null;
  const resources = character?.resources ?? [];
  const full = resources.length >= LIMITS.resourcesPerCharacter;
  const classes = character?.classes;
  // With no class either, one line at Add your classes says what all of it is for.
  const nothing = resourcesShown && presence === "no";
  const asksClasses = classesShown && !classes?.length;
  const page = "characterId" in props.target;
  return (
    <Section title="Uses">
      <CreatureUses target={props.target} name={props.name} edit={character ? (r, from) => open({ kind: "edit", id: r.id }, from) : undefined} slotsSearch={props.search?.slots} />
      {/* Gated in place, not wrapped in <Module>: the section's spacing reads the boxes under its label, and a display: contents wrapper has none. */}
      {character && nothing && !asksClasses ? <Help>{ddbShown ? NOTHING_TO_LIST : NOTHING_TO_LIST_NO_DDB}</Help> : null}
      {/* Both edit controls at the foot (docs/design/design-v1-slots.md 3.1): the classes just above Add a class resource. */}
      {character && classesShown ? (
        classes && classes.length > 0 ? (
          <div data-uses-classes={character.id} data-search={props.search?.classes} style={{ display: "flex", alignItems: "center", columnGap: theme.space(2), minHeight: theme.touch }}>
            <p style={{ flex: "1 1 auto", minWidth: 0, margin: 0, fontSize: theme.font.body14, lineHeight: theme.leading.body }}>{classesLine(classes)}</p>
            <Act alone="bare" icon="edit" onClick={(e) => openClasses(e.currentTarget)}>
              Edit classes
            </Act>
          </div>
        ) : (
          <div data-uses-classes={character.id} data-search={props.search?.classes} style={{ display: "grid", gap: theme.space(1), justifyItems: "start" }}>
            <Help>{nothing ? NOTHING_NO_CLASSES : NO_CLASSES}</Help>
            <Line>
              <Add data-rvtt-action={setupAction("classes", character.id)} onClick={(e) => openClasses(e.currentTarget)}>
                Add your classes
              </Add>
            </Line>
          </div>
        )
      ) : null}
      {character && resourcesShown ? (
        <>
          {full ? (
            <Help>{`A character holds at most ${LIMITS.resourcesPerCharacter} class resources. Remove one to add another.`}</Help>
          ) : (
            <div data-uses-add={character.id} {...partMark("classResources")}>
              <Line>
                <Add data-rvtt-action={setupAction("resources", character.id)} onClick={(e) => open({ kind: "add" }, e.currentTarget)}>
                  Add a class resource
                </Add>
              </Line>
            </div>
          )}
        </>
      ) : null}
      {character ? <HiddenHere home="uses" holder={page ? { ...character, mayAdd: true } : character} /> : null}
    </Section>
  );
}

/** The sheets Uses opens for a character, which belong to the Room (tokens/SetupSheetsHost.tsx): the section can fold, remount or go without taking what is typed in one. */
function useUsesSheets(character: Character | undefined): { open(mode: SheetMode, from: HTMLElement | null): void; openClasses(from: HTMLElement | null): void } {
  const scope = useRoomScope();
  return {
    open: (mode, from) => {
      if (character) openSetupSheet(scope, character.id, { kind: "resource", mode }, { opener: from, fallback: usesHome(from, character.id, "add") });
    },
    openClasses: (from) => {
      if (character) openSetupSheet(scope, character.id, { kind: "classes" }, { opener: from, fallback: usesHome(from, character.id, "classes") });
    },
  };
}

/**
 * What a new level asks: each class whose presets were read at a lower one,
 * and classes that add up to another level. Null with nothing to ask. It
 * stands above the line of Uses and rest, open or shut, since the counts in
 * it are the old level's until it is answered.
 */
export function UsesAsks(props: { character: Character }) {
  const { character } = props;
  const resourcesShown = useModule("classResources");
  const slotsShown = useModule("spellSlots");
  const diceShown = useModule("hitDice");
  const { open, openClasses } = useUsesSheets(character);
  const { classes } = character;
  const mismatch = slotsShown || diceShown ? levelMismatch(character) : null;
  const ups = resourcesShown ? levelUps(character.resources ?? [], character.level, classes) : [];
  if (!mismatch && ups.length === 0) return null;
  return (
    <section data-uses-asks="" aria-label="After the new level" style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: GAPS.group, paddingBlock: GAPS.group, borderTop: `${theme.line.border}px solid ${theme.color.border}` }}>
      {mismatch ? (
        <LineWith text={mismatch}>
          <Act onClick={(e) => openClasses(e.currentTarget)}>Edit classes</Act>
        </LineWith>
      ) : null}
      {ups.map((up) => (
        <LineWith key={up.classId} part="classResources" text={classes && classes.length > 0 ? `Your ${CLASS_NAMES[up.classId]} level is now ${up.guess}. ${updateTitle(up.classId)}?` : `Your level went up. ${updateTitle(up.classId)}?`}>
          <Act onClick={(e) => open({ kind: "update", up }, e.currentTarget)}>Update</Act>
        </LineWith>
      ))}
    </section>
  );
}

/** A line of words with its button beside it, wrapping under them where they do not fit. `part` marks a line a hidden part takes (docs/design/design-v1-features.md 8). */
function LineWith(props: { text: string; part?: ModuleId; children: ReactNode }) {
  return (
    <div {...(props.part ? partMark(props.part) : {})} style={{ display: "flex", flexWrap: "wrap", alignItems: "center", columnGap: theme.space(2), rowGap: theme.space(1) }}>
      <p style={{ flex: "1 1 160px", minWidth: 0, margin: 0, fontSize: theme.font.body14, lineHeight: theme.leading.body }}>{props.text}</p>
      {props.children}
    </div>
  );
}
