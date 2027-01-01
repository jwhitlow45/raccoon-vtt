import { parseSync } from "vite";
import type { StartDoc } from "./docs.ts";

/** One string a source file holds: whole, with its spaces folded and `{}` where a value goes. `spoken` is one that only a screen reader or a tooltip says. */
export type SourceWords = { text: string; spoken: boolean };

type Node = { type: string; [key: string]: unknown };

function isNode(value: unknown): value is Node {
  return typeof value === "object" && value !== null && typeof (value as Node).type === "string";
}

const fold = (text: string) => text.replace(/\s+/g, " ").trim();

/** Components that draw their `title` as a heading. On every other element it is a tooltip. */
const DRAWN_TITLES = new Set(["Card", "Dialog", "Fold", "KeptFold", "OptionFold", "PanelFold", "Part"]);

/** Whether an attribute's words are only said: an accessible name or description, a tooltip, or the name of a button that draws an icon alone. */
function saidOnly(tag: string, attribute: string): boolean {
  if (attribute.startsWith("aria-")) return true;
  if (attribute === "title") return !DRAWN_TITLES.has(tag);
  return attribute === "label" && /Icon$|^IconButton$/.test(tag);
}

/**
 * Every string a file holds, read with Vite's parser, so a comment never
 * counts: string literals, templates, and the text of each JSX element with
 * its parts joined. Words broken by an element inside them, such as a bold
 * name in a sentence, are that element's own.
 */
export function wordsIn(file: string, source: string): SourceWords[] {
  const parsed = parseSync(file, source);
  if (parsed.errors.length > 0) throw new Error(`${file}: ${parsed.errors[0]!.message}`);
  const found: SourceWords[] = [];
  const add = (text: string, spoken: boolean) => {
    if (fold(text) !== "") found.push({ text: fold(text), spoken });
  };
  const visit = (value: unknown, spoken: boolean): void => {
    if (Array.isArray(value)) return value.forEach((item) => visit(item, spoken));
    if (!isNode(value)) return;
    const node = value;
    if (node.type === "Literal" && typeof node["value"] === "string") add(node["value"], spoken);
    if (node.type === "TemplateLiteral") add((node["quasis"] as { value: { cooked: string } }[]).map((part) => part.value.cooked).join("{}"), spoken);
    if (node.type === "JSXElement" || node.type === "JSXFragment") {
      const own = (node["children"] as Node[]).map((child) => {
        if (child.type === "JSXText") return child["value"] as string;
        const inside = child["expression"];
        if (child.type === "JSXExpressionContainer" && isNode(inside) && inside.type !== "JSXEmptyExpression") return inside.type === "Literal" ? String(inside["value"]) : "{}";
        return "";
      });
      add(own.join(""), spoken);
    }
    if (node.type === "JSXOpeningElement") {
      const tag = ((node["name"] as Node)["name"] as string | undefined) ?? "";
      for (const attribute of node["attributes"] as Node[]) {
        const name = (attribute["name"] as Node | undefined)?.["name"];
        visit(attribute["value"] ?? attribute["argument"], spoken || (typeof name === "string" && saidOnly(tag, name)));
      }
      return;
    }
    for (const [key, child] of Object.entries(node)) if (key !== "type") visit(child, spoken);
  };
  visit(parsed.program, false);
  return found;
}

/**
 * A control, heading or message the quick starts name in bold, tied to the
 * one file that draws it, so a button that is renamed or moves fails the
 * test until the page that names it follows.
 */
export type NamedWord = {
  doc: StartDoc;
  says: string;
  /** Under client/. */
  file: string;
  /** Its words in the file, where they are not `says` alone: `{}` is a value's place. */
  as?: string;
  /** How the page describes it, for one that draws an icon alone at some size. The sentence that names it holds these words. */
  icon?: string;
  /** Its shortcut's id, for a key the page gives in brackets after the name. */
  key?: string;
  /** Enter does it from the field beside it, where the focus is after the step before. */
  enter?: true;
};

const DM: readonly Omit<NamedWord, "doc">[] = [
  { says: "Create a room", file: "pages/Home.tsx" },
  { says: "Room name", file: "pages/Home.tsx" },
  { says: "Your name", file: "pages/Home.tsx" },
  { says: "Player password", file: "pages/Home.tsx" },
  { says: "Create room", file: "pages/Home.tsx" },
  { says: "Copy DM link", file: "features/dm/controls.tsx", as: "Copy {} link" },
  { says: "I saved my DM link", file: "pages/Home.tsx" },
  { says: "Continue to the room", file: "pages/Home.tsx" },
  { says: "Your rooms", file: "pages/Home.tsx" },
  { says: "Panels", file: "pages/RoomToolbar.tsx" },
  { says: "More", file: "pages/SideTabs.tsx" },
  { says: "Scenes", file: "features/panels.ts" },
  { says: "New scene…", file: "panels/ScenesPanel.tsx" },
  { says: "Map image", file: "features/scenes/NewScene.tsx" },
  { says: "Choose a map image", file: "features/scenes/NewScene.tsx" },
  { says: "Upload and create", file: "features/scenes/NewScene.tsx" },
  { says: "From starter packs…", file: "features/scenes/NewScene.tsx" },
  { says: "Apply", file: "features/grid/Options.tsx" },
  { says: "Done", file: "features/grid/Options.tsx" },
  { says: "Move players here", file: "pages/chipWords.ts" },
  { says: "Fog", file: "features/fog/tool.tsx", key: "tool:fog" },
  { says: "Reveal", file: "features/fog/shapes.ts", as: "Reveal ({})" },
  { says: "Reveal to players", file: "features/fog/shapes.ts", as: "Reveal to players ({})" },
  { says: "⋯", file: "features/measure/controls.tsx", as: "More options", icon: "⋯" },
  { says: "Remove all fog", file: "features/fog/Options.tsx" },
  { says: "Monsters", file: "features/panels.ts" },
  { says: "How many", file: "features/tokens/MonstersPanel.tsx" },
  { says: "Hidden from players", file: "features/tokens/MonstersPanel.tsx" },
  { says: "Place 3 on the map", file: "features/tokens/MonstersPanel.tsx", as: "Place {} on the map" },
  { says: "Menu", file: "features/panels.ts" },
  { says: "Copy player link", file: "features/dm/shareLink.ts" },
  { says: "New character…", file: "features/tokens/CharactersPanel.tsx" },
  { says: "Characters", file: "features/panels.ts" },
  { says: "Players", file: "features/tokens/CharacterCard.tsx" },
  { says: "Place a token", file: "features/tokens/CharacterCard.tsx" },
  { says: "DM", file: "pages/chipWords.ts", icon: "the button beside the room's name" },
  { says: "View as the party", file: "pages/chipWords.ts" },
  { says: "Exit", file: "features/dm/PlayerPreview.tsx" },
  { says: "Initiative", file: "features/panels.ts" },
  { says: "Everyone here", file: "panels/TrackerPanel.tsx", as: "Everyone here ({})" },
  { says: "Start", file: "panels/TrackerPanel.tsx" },
  { says: "Next", file: "features/encounter/InitiativeStrip.tsx", key: "turn" },
  { says: "Attack", file: "features/dice/RollOptions.tsx" },
  { says: "Damage", file: "features/dice/RollOptions.tsx" },
  { says: "Apply to", file: "features/dice/ApplyTo.tsx" },
  { says: "Search", file: "features/search/SearchSheet.tsx", icon: "in the top bar or in Panels", key: "search" },
  { says: "Damage", file: "features/tokens/hpInput.ts" },
  { says: "Apply", file: "features/tokens/HpSection.tsx", enter: true },
  { says: "Conditions", file: "canvas/TokenActionBar.tsx", key: "conditions" },
  { says: "Show", file: "canvas/CardParts.tsx", key: "hide" },
  { says: "Expand", file: "canvas/BarFrame.tsx", icon: "the up arrow" },
  { says: "Undo", file: "pages/RoomChrome.tsx", icon: "the arrow curving left in the top bar", key: "undo" },
  { says: "End the fight", file: "panels/TrackerPanel.tsx" },
  { says: "DM", file: "features/panels.ts" },
  { says: "Table display", file: "features/dm/TableDisplay.tsx" },
  { says: "Add a TV", file: "features/dm/TableDisplay.tsx" },
  { says: "Set up this screen", file: "features/display/HomeCard.tsx" },
  { says: "Connect", file: "features/display/DisplayPages.tsx" },
  { says: "Members", file: "panels/MenuPanel.tsx" },
  { says: "DM devices", file: "features/dm/Access.tsx" },
  { says: "Add a DM device", file: "features/dm/Access.tsx" },
];

const PLAYER: readonly Omit<NamedWord, "doc">[] = [
  { says: "Your name", file: "pages/Join.tsx" },
  { says: "Join", file: "pages/Join.tsx" },
  { says: "Join a room", file: "pages/Home.tsx" },
  { says: "Join", file: "pages/Home.tsx" },
  { says: "Who are you?", file: "pages/Join.tsx" },
  { says: "Panels", file: "pages/RoomToolbar.tsx" },
  { says: "More", file: "pages/SideTabs.tsx" },
  { says: "Make your character", file: "features/nextStep/nextStep.ts" },
  { says: "Create", file: "features/tokens/CharactersPanel.tsx" },
  { says: "First steps", file: "features/tokens/SetupGroup.tsx" },
  { says: "Place my token", file: "features/tokens/CharacterCard.tsx" },
  { says: "Find my token", file: "pages/chipWords.ts", icon: "the crosshair in the top bar" },
  { says: "Fit the map", file: "pages/RoomChrome.tsx", icon: "the four corners in the top bar", key: "fit" },
  { says: "Initiative", file: "features/panels.ts" },
  { says: "Roll", file: "features/encounter/Row.tsx", as: "Roll {}" },
  { says: "⋯", file: "features/encounter/Row.tsx", as: "{} options", icon: "⋯" },
  { says: "Add", file: "panels/TrackerPanel.tsx", as: "Add {}" },
  { says: "Your creatures", file: "panels/TrackerPanel.tsx" },
  { says: "Attack", file: "features/dice/RollOptions.tsx" },
  { says: "Damage", file: "features/dice/RollOptions.tsx" },
  { says: "Dice", file: "features/panels.ts" },
  { says: "Use a slot…", file: "features/slots/SlotRows.tsx" },
  { says: "End turn", file: "features/encounter/parts.tsx", key: "turn" },
  { says: "Damage", file: "features/tokens/hpInput.ts" },
  { says: "Heal", file: "features/tokens/hpInput.ts" },
  { says: "Apply", file: "features/tokens/HpSection.tsx", enter: true },
  { says: "Saves and checks", file: "features/dice/RollOptions.tsx" },
  { says: "Skills", file: "features/dice/RollOptions.tsx" },
  { says: "Actions", file: "features/dice/RollOptions.tsx" },
  { says: "Spells", file: "features/dice/RollOptions.tsx" },
  { says: "d20", file: "features/dice/Roller.tsx", as: "d{}" },
  { says: "Roll", file: "features/dice/Roller.tsx" },
  { says: "Adv", file: "features/dice/modeNames.ts" },
  { says: "Dis", file: "features/dice/modeNames.ts" },
  { says: "Chat", file: "features/panels.ts", icon: "the speech bubble in the top bar" },
  { says: "X-card…", file: "pages/chipWords.ts" },
  { says: "Menu", file: "features/panels.ts" },
  { says: "This device", file: "panels/MenuPanel.tsx" },
  { says: "Interface size", file: "features/device/ThisDevice.tsx" },
  { says: "Theme", file: "features/device/ThisDevice.tsx" },
];

export const NAMED: readonly NamedWord[] = [...DM.map((word) => ({ doc: "dm" as const, ...word })), ...PLAYER.map((word) => ({ doc: "player" as const, ...word }))];

/** What a page quotes from the screen, which need not be all the screen says there. */
export const QUOTED: readonly NamedWord[] = [
  { doc: "player", says: "Your turn", file: "features/encounter/InitiativeStrip.tsx" },
  { doc: "player", says: "To: Everyone", file: "panels/LogPanel.tsx", as: "To: {}" },
];

/** Whether a file draws a word, only says it, or holds it nowhere. */
export function drawn(word: Pick<NamedWord, "says" | "as">, words: readonly SourceWords[]): "drawn" | "spoken" | "missing" {
  const matches = words.filter((w) => w.text === (word.as ?? word.says));
  if (matches.length === 0) return "missing";
  return matches.some((w) => !w.spoken) ? "drawn" : "spoken";
}
