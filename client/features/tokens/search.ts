import type { ProjectedActor } from "#shared/project.ts";
import { CONDITIONS } from "#shared/srd/conditions.ts";
import { STATUSES } from "#shared/srd/statuses.ts";
import { hasSlots } from "#shared/rules/spellSlots.ts";
import { pcShape } from "#shared/rules/pcStats.ts";
import { moduleShown } from "../modules/gate.ts";
import type { FieldDef, FieldHolder } from "../search/catalog/types.ts";
import { editsPcStats } from "./access.ts";
import { drawn, panelGroupDrawn, panelHolds, type StatRows } from "./panelDraws.ts";

/*
 * A creature's fields in the room search (docs/design/design-v1-qol.md 5,
 * What it finds and What keeps it current), for both roles, so they ship in
 * the room's chunk through catalog/everyone.ts: the token panel's for the
 * selection, and a character's page's for each character the viewer may
 * search. Each place names the fold on the way and the `search=` id on its
 * control in TokenPanel.tsx and CharacterCard.tsx, which StatsFields,
 * HpSection, EffectsSection and RestSection draw. A value reads only the
 * actor this device holds, a player's projection, so a row never says more
 * than the panel would.
 */

const EFFECT_NAMES: ReadonlyMap<string, string> = new Map([...Object.values(CONDITIONS).map((c) => [c.key, c.name] as const), ...Object.values(STATUSES).map((s) => [s.key, s.label] as const)]);

/** The conditions on a creature, by name, as its Conditions lists them. */
function conditionsOf(actor: ProjectedActor): string | undefined {
  const names = (actor.effects ?? []).flatMap((e) => {
    const name = EFFECT_NAMES.get(e.key);
    return name ? [name] : [];
  });
  return names.length > 0 ? names.join(", ") : undefined;
}

/** The viewer plays the character, so its page holds the Classes line. The DM's search never offers Classes (no everyCharacter). */
function playsCharacter(h: FieldHolder): boolean {
  return h.character !== undefined && h.memberId !== null && h.character.ownerIds.includes(h.memberId);
}

/**
 * The Classes line stands while either slot part shows on this device
 * (docs/design/design-v1-slots.md 4). Spell slots' and Hit Point Dice's own
 * results leave by their claims (features/modules/registry.ts), but a claim
 * is one part's, so it cannot hold a line both parts share.
 */
function classesLineShown(h: FieldHolder): boolean {
  return moduleShown("spellSlots", h.role) || moduleShown("hitDice", h.role);
}

// Each field is offered where its surface draws its control (panelDraws.ts drawn).
const hpShown = drawn((d) => panelHolds(d.parts, "hp"), (d) => d.parts.includes("hp"));
const usesShown = drawn((d) => panelGroupDrawn(d.parts, "uses"), (d) => d.parts.includes("uses"));
// A player lent only a character's token holds none of its card, so its panel has no Armor Class, Passive Perception, Senses or Walk Speed to land on.
const statRow = (row: keyof StatRows) => drawn((d) => panelHolds(d.parts, "stats") && d.stats !== null && d.stats[row], (d) => d.parts.includes("stats") && d.stats[row]);

const blockShown = drawn((d) => panelHolds(d.parts, "statBlock"), (d) => d.parts.includes("statBlock"));

/** Whether the creature's stat block has Take a shape, by the block's own rule (pcstats/PcStatBlock.tsx): a character this viewer changes, in no other shape than a Wild Shape. */
function takesShape(h: FieldHolder): boolean {
  return h.character !== undefined && editsPcStats({ role: h.role, memberId: h.memberId ?? "" }, h.character) && pcShape(h.character) !== "other";
}

export const CREATURE_FIELDS: readonly FieldDef[] = [
  {
    key: "hp",
    title: "Hit Points",
    icon: "combat",
    token: { anchor: "token.hp" },
    page: { anchor: "character.hp" },
    everyCharacter: true,
    shown: hpShown,
    value: (a) => (a.hp ? `${a.hp.cur} of ${a.hp.max}` : undefined),
  },
  {
    key: "conditions",
    title: "Conditions",
    names: ["effects", "status"],
    icon: "combat",
    token: { anchor: "token.conditions" },
    page: { anchor: "character.conditions" },
    everyCharacter: true,
    shown: hpShown,
    value: conditionsOf,
  },
  {
    key: "ac",
    title: "Armor Class",
    icon: "stats",
    token: { section: "stats", anchor: "token.ac" },
    page: { section: "page.stats", anchor: "character.ac" },
    everyCharacter: true,
    shown: statRow("ac"),
    value: (a) => (a.ac === undefined ? undefined : String(a.ac)),
  },
  {
    key: "pp",
    title: "Passive Perception",
    icon: "stats",
    token: { section: "stats", anchor: "token.pp" },
    page: { section: "page.stats", anchor: "character.pp" },
    everyCharacter: true,
    shown: statRow("pp"),
    value: (a) => (a.passivePerception === undefined ? undefined : String(a.passivePerception)),
  },
  {
    key: "senses",
    title: "Senses",
    icon: "stats",
    token: { section: "stats", anchor: "token.senses" },
    page: { section: "page.stats", anchor: "character.senses" },
    everyCharacter: true,
    shown: statRow("senses"),
    value: (a) => a.senses || undefined,
  },
  {
    key: "walk",
    title: "Walk Speed",
    icon: "speed",
    token: { section: "stats", anchor: "token.walk" },
    page: { section: "page.stats", anchor: "character.walk" },
    shown: statRow("walk"),
    value: (a) => (a.speeds ? `${a.speeds.walk} ft.` : undefined),
  },
  // A character's rests, each its own choice on the page, so "long rest" lands on Long Rest itself. The token panel's rest is the same one step further.
  { key: "long-rest", title: "Long Rest", icon: "time", page: { section: "page.uses", anchor: "character.rest.long" }, everyCharacter: true, shown: usesShown },
  { key: "short-rest", title: "Short Rest", icon: "time", page: { section: "page.uses", anchor: "character.rest.short" }, everyCharacter: true, shown: usesShown },
  // A character's classes and what they count (docs/design/design-v1-slots.md 4), on its page. Its players find all three. The DM finds the slots and
  // dice on every character's page, as the rests, since play spends them, and never Classes, which stays with the players (SLOTS-O-03).
  { key: "classes", title: "Classes", icon: "combat", page: { section: "page.uses", anchor: "character.classes" }, shown: (h) => usesShown(h) && playsCharacter(h) && classesLineShown(h) },
  { key: "spell-slots", title: "Spell slots", names: ["slots", "pact magic"], icon: "combat", page: { section: "page.uses", anchor: "character.slots" }, everyCharacter: true, shown: (h) => usesShown(h) && hasSlots(h.character?.classes) },
  { key: "hit-dice", title: "Hit Point Dice", names: ["hit dice"], icon: "combat", page: { section: "page.uses", anchor: "character.hit-dice" }, everyCharacter: true, shown: (h) => usesShown(h) && (h.character?.classes?.length ?? 0) > 0 },
  // The groups each creature's panel and page hold, landing on the group's header.
  { key: "uses", kind: "section", title: "Uses and rest", names: ["class resources"], icon: "uses", token: { section: "uses", anchor: "token.uses" }, page: { section: "page.uses", anchor: "character.uses" }, shown: usesShown },
  { key: "stats", kind: "section", title: "Stats", icon: "stats", token: { section: "stats", anchor: "token.stats" }, page: { section: "page.stats", anchor: "character.stats" }, shown: drawn((d) => panelHolds(d.parts, "stats"), (d) => d.parts.includes("stats")) },
  { key: "notes", kind: "section", title: "Notes", icon: "notes", token: { section: "notes", anchor: "token.notes" }, page: { section: "page.notes", anchor: "character.notes" }, shown: drawn((d) => panelGroupDrawn(d.parts, "notes"), (d) => d.parts.includes("notes")) },
  // Position holds Elevation, Facing and Shares sight, which stay folded in the sweep and so take their group's anchor. A viewer who finds a creature's fields may change all three.
  { key: "position", kind: "section", title: "Position", names: ["elevation", "facing", "shares sight", "rotation"], icon: "position", token: { section: "position", anchor: "token.position" }, shown: drawn((d) => panelGroupDrawn(d.parts, "position"), () => false) },
  { key: "image", kind: "section", title: "Image", names: ["picture", "portrait"], icon: "image", token: { section: "image", anchor: "token.image" }, page: { section: "page.image", anchor: "character.image" }, shown: drawn((d) => panelGroupDrawn(d.parts, "image"), (d) => d.parts.includes("image")) },
  // The one fold a page shares with the panel, so both name it `statBlock`.
  { key: "stat-block", kind: "section", title: "Stat block", names: ["statblock"], icon: "statBlock", token: { section: "statBlock", anchor: "token.stat-block" }, page: { section: "statBlock", anchor: "character.stat-block" }, shown: blockShown },
  // Take a shape's button in the stat block.
  { key: "shape", title: "Take a shape", names: ["wild shape", "polymorph", "shapechange"], icon: "statBlock", token: { section: "statBlock", anchor: "token.shape" }, page: { section: "statBlock", anchor: "character.shape" }, everyCharacter: true, shown: (h) => takesShape(h) && blockShown(h) },
  { key: "companions", kind: "section", title: "Companions", icon: "companion", page: { section: "page.companions", anchor: "character.companions" }, shown: drawn(() => false, (d) => d.parts.includes("companions")) },
];
