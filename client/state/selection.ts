import type { Token } from "#shared/model.ts";
import { badgeNumber, labelOf, type Labels } from "../lib/labels.ts";
import type { LocalUi, Opening } from "./panels.ts";
import { compareText } from "#shared/order.ts";
import { capitalized } from "#shared/text.ts";

/**
 * How taps change the selection and the token action bar (design 14.3), as
 * plain functions over `local`, so the live store and the player preview
 * follow one set of rules and the rules run under node --test. Each returns
 * the same object when nothing changes, so nothing re-renders for nothing.
 *
 * Several tokens can be selected, to move them as a group or give them all
 * one HP entry (features sections 5 and 10). A phone has no Shift key and no
 * hover, so "Multi-select" is a mode: while it is on, a tap adds a token
 * or takes it out again, and a tap on empty map hides the group's bar and
 * keeps the group, so the tokens under the bar can be tapped
 * (docs/design/design-v1-bar-dock.md section 3). On a desktop, Shift or Ctrl (Cmd
 * on a Mac) with a click does the same without the mode (addsToSelection).
 * `selectedId` is always the last token of `selectedIds`: the one the
 * single-token views (its panel, the area tool's caster) show.
 */

/**
 * A tap on a token, on the map or on its initiative row ("tapping a row
 * opens the same menu as tapping the token", features section 10): select
 * it and open its action bar. `add` (Shift or Ctrl with a click, Cmd on a
 * Mac, as addsToSelection reads them, or the "Multi-select" mode) adds
 * it to the selection or takes it out. A token added shows the bar, and
 * one taken out leaves a hidden bar hidden, so tapping tokens out of a
 * group never covers the next one. Taking out the last lets go. Null is a
 * tap on empty map, which lets go, except while selecting several, where
 * it hides the bar and keeps the group.
 *
 * Every tap that leaves the bar showing is the viewer's opening (LocalUi
 * `opening`), a gathering one when it adds or takes out a token.
 */
export function tapToken(local: LocalUi, tokenId: string | null, add = false): LocalUi {
  if (tokenId === null) return local.multi ? showActions(local, false) : withIds(local, [], false);
  if (!local.multi && !add) return withIds(local, [tokenId], true, { tokenId, gather: false });
  const leaving = local.selectedIds.includes(tokenId);
  const ids = leaving ? local.selectedIds.filter((id) => id !== tokenId) : [...local.selectedIds, tokenId];
  const shown = ids[ids.length - 1];
  return withIds(local, ids, ids.length > 0 && (leaving ? local.actionBar : true), shown === undefined ? undefined : { tokenId: shown, gather: true });
}

/**
 * A press that brings the viewer to one token, as Find my token does:
 * select it and open its action bar, as a tap does. In Multi-select the
 * group keeps every token it held and takes this one if it lacks it, never
 * taking it out as a tap would, and the bar opens on it even where the
 * group already held it with the bar hidden.
 */
export function bringToken(local: LocalUi, tokenId: string): LocalUi {
  if (!local.multi) return tapToken(local, tokenId);
  return withIds(local, [...local.selectedIds.filter((id) => id !== tokenId), tokenId], true, { tokenId, gather: true });
}

/**
 * A tap again in the isometric view (docs/design/design-v1-isometric-view.md
 * 6.2): `stack` is every standee under the press, front to back. A tap
 * that lands on the selected one, where others lie under the press too,
 * selects the next one behind it, round to the front again, so a creature
 * hidden behind another is reached with no hold. Any other tap takes the
 * front one, as Top-down's tap does. Null for an empty stack.
 */
export function nextUnderTap(stack: readonly string[], selectedId: string | null): string | null {
  if (stack.length === 0) return null;
  const at = selectedId === null ? -1 : stack.indexOf(selectedId);
  return at < 0 ? stack[0]! : stack[(at + 1) % stack.length]!;
}

/** The items a press hits, front to back, from a list in draw order (later draws over earlier). */
export function frontToBack<T>(drawOrder: readonly T[], hit: (item: T) => boolean): T[] {
  const out: T[] = [];
  for (let i = drawOrder.length - 1; i >= 0; i--) if (hit(drawOrder[i]!)) out.push(drawOrder[i]!);
  return out;
}

/**
 * Whether a click on a token, or a mouse drag on empty map, with these
 * keys held adds to the selection: Shift, or Ctrl as on Windows and Linux.
 * On a Mac, an iPad or an iPhone (`apple`) Ctrl with a click is a right
 * click, which selects that token alone, and a click that then also added
 * would take it straight back out, so Cmd adds there instead. Cmd counts
 * everywhere, as it did before Ctrl did.
 */
export function addsToSelection(keys: { shiftKey: boolean; ctrlKey: boolean; metaKey: boolean }, apple: boolean): boolean {
  return keys.shiftKey || keys.metaKey || (!apple && keys.ctrlKey);
}

/**
 * Selects one token without opening or closing its action bar, as placing
 * or duplicating one does. Null lets go. `opens` marks the viewer's own
 * opening (LocalUi `opening`), which counts only while the bar shows.
 */
export function selectToken(local: LocalUi, tokenId: string | null, opens = false): LocalUi {
  if (tokenId === null) return withIds(local, [], false);
  return withIds(local, [tokenId], local.actionBar, opens ? { tokenId, gather: false } : undefined);
}

/** Adds every token in a dragged box to the selection, the last one becoming the one shown. */
export function addToSelection(local: LocalUi, tokenIds: readonly string[]): LocalUi {
  const added = tokenIds.filter((id) => !local.selectedIds.includes(id));
  if (added.length === 0) return local;
  return withIds(local, [...local.selectedIds, ...added], true);
}

/** Keeps only the tokens that are still there to select, after a delete or a change of scene. */
export function keepSelected(local: LocalUi, present: (tokenId: string) => boolean): LocalUi {
  const ids = local.selectedIds.filter(present);
  return ids.length === local.selectedIds.length ? local : withIds(local, ids, local.actionBar && ids.length > 0);
}

/**
 * Turns "Multi-select" on or off. The selection stays, so a group picked
 * on a phone can then be moved or hurt: the bar's own "Multi-select"
 * toggle leaves the mode this way.
 */
export function setMultiSelect(local: LocalUi, on: boolean): LocalUi {
  return local.multi === on ? local : { ...local, multi: on };
}

/** Done in the Multi-select bar: ends the mode and lets go of the group, closing its bar. */
export function doneSelecting(local: LocalUi): LocalUi {
  return withIds(setMultiSelect(local, false), [], false);
}

/**
 * What Escape and Android's Back put away from the map, after a sheet, a
 * dialog and a text field have had theirs (lib/escape.ts, lib/backClose.ts):
 * "bar" while the action bar shows, which goes as its close does
 * (barDismiss), and "group" while Multi-select holds a group whose bar
 * is hidden, which ends the mode as Done does, so Back never leaves the
 * room with a group held. Not while the token's panel shows the selection,
 * as after Details or with the side panel on its Token tab: there Escape
 * leaves the panel and the group alone, and Done is the way out.
 *
 * "token" is Escape's alone (docs/design/design-v1-token-panel.md 3.3): with no
 * bar showing, a token selected and Multi-select off, Escape lets go of
 * it, so the keyboard always has a way to deselect before H, L, Delete or
 * the arrow keys act on a token no longer in view. Not while a map pane
 * (a label, pin or light pane) is open, which Escape closes first.
 *
 * The rule reads what shows rather than how the bar was hidden, so it
 * holds after Details, `barDismiss` and the alerts summary hid it alike.
 */
export function dismissal(local: LocalUi, tokenPanelShown: boolean, mapPaneOpen = false): "bar" | "group" | "token" | null {
  if (local.actionBar && local.selectedId !== null) return "bar";
  if (local.multi && local.selectedIds.length > 0 && !tokenPanelShown) return "group";
  if (!local.multi && local.selectedId !== null && !mapPaneOpen) return "token";
  return null;
}

/**
 * What the single token's bar does on its Close (the dock's too), Escape
 * and Back (docs/design/design-v1-token-panel.md 3.3): while the token's panel
 * shows that token, it hides and keeps the selection, so the panel the DM
 * is reading stays filled. Elsewhere it lets go, as it always has. A
 * group's bar is unchanged: it lets go of all of them.
 */
export function barDismiss(local: LocalUi, tokenPanelShown: boolean): "hide" | "letGo" {
  return tokenPanelShown && local.selectedIds.length === 1 ? "hide" : "letGo";
}

/**
 * Opens or closes the selection's action bar, which steps aside once the
 * token's panel is open. An open that shows it is the viewer's opening
 * (LocalUi `opening`): every caller is a gesture, such as Actions, a
 * tracker row or the party bar.
 */
export function showActions(local: LocalUi, open: boolean): LocalUi {
  const actionBar = open && local.selectedIds.length > 0;
  return withIds(local, local.selectedIds, actionBar, actionBar && local.selectedId !== null ? { tokenId: local.selectedId, gather: false } : undefined);
}

/**
 * The selection and the bar after a change. `opening` is a new opening,
 * or undefined to keep the last one. A bar left off holds none. A change
 * that shows what already showed, as a second tap on the token whose bar
 * is open, keeps the object, since it asks for nothing new.
 */
function withIds(local: LocalUi, ids: readonly string[], actionBar: boolean, opening?: Opening): LocalUi {
  const selectedId = ids[ids.length - 1] ?? null;
  const nextOpening = !actionBar ? null : (opening ?? local.opening);
  const same = local.selectedId === selectedId && local.actionBar === actionBar && sameIds(local.selectedIds, ids) && sameOpening(local.opening, nextOpening);
  return same ? local : { ...local, selectedId, selectedIds: ids, actionBar, opening: nextOpening };
}

// An opening for the token already shown is judged by what it shows alone, so how it was tapped no longer matters (barDock.ts keepsOpening).
function sameOpening(a: Opening | null, b: Opening | null): boolean {
  return a === b || (a !== null && b !== null && a.tokenId === b.tokenId);
}

function sameIds(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((id, i) => id === b[i]);
}

// ------------------------------------------------------------ all of a kind (docs/design/design-v1-qol.md 3, Q7)

/** A token as the kind rule reads it. */
export type KindToken = Pick<Token, "id" | "sceneId" | "kind" | "name" | "number" | "actor">;

/**
 * What makes tokens one kind for "All 4 Goblin Warriors": a monster or an
 * NPC placed from a stat block, the room's own (`monsterId`) or the SRD's
 * (`srdId`), under the same name, since the button says the name and must
 * select only what it says. A token renamed, or one with no block, has no
 * kind. A player character never has one.
 */
export function kindOf(token: KindToken): string | null {
  if ((token.kind !== "monster" && token.kind !== "npc") || !("inline" in token.actor)) return null;
  const actor = token.actor.inline;
  const block = actor.monsterId !== undefined ? `room:${actor.monsterId}` : actor.srdId !== undefined ? `srd:${actor.srdId}` : null;
  return block === null ? null : `${block}\n${token.name}`;
}

/** Whether a token of a kind still fights: the dead lie on the map, but a group's HP entry and Conditions are for the living. */
function living(token: KindToken): boolean {
  return !("inline" in token.actor) || token.actor.inline.life !== "dead";
}

/**
 * Every living token of this one's kind on its scene, by number as the
 * DM's labels count them (Goblin Warrior 1, 2, then the previews (3), (4)),
 * then by id: what "All N" selects. The DM's map holds the hidden ones too,
 * and the button is the DM's alone. It holds the token itself unless that
 * one is dead, and is empty for one with no kind, so a lone creature, or
 * the last one alive, shows no button.
 */
export function sameKind(tokens: Iterable<KindToken>, token: KindToken, labels: Labels): string[] {
  const kind = kindOf(token);
  if (kind === null) return [];
  const kin = [...tokens].filter((t) => t.sceneId === token.sceneId && kindOf(t) === kind && living(t));
  const count = (t: KindToken) => badgeNumber(labelOf(labels, t)) ?? Number.MAX_SAFE_INTEGER;
  kin.sort((a, b) => count(a) - count(b) || compareText(a.id, b.id));
  return kin.map((t) => t.id);
}

/** Nouns whose plural is no added letter. Keys in lowercase. */
const IRREGULAR: Readonly<Record<string, string>> = {
  man: "men",
  woman: "women",
  elf: "elves",
  dwarf: "dwarves",
  thief: "thieves",
  mouse: "mice",
  louse: "lice",
  goose: "geese",
  ox: "oxen",
  child: "children",
  foot: "feet",
  tooth: "teeth",
  cyclops: "cyclopes",
  fungus: "fungi",
  pegasus: "pegasi",
  deer: "deer",
  sheep: "sheep",
  fish: "fish",
  erinyes: "erinyes",
  undead: "undead",
};

/** One word made plural, its case kept: "Warrior" "Warriors", "Mummy" "Mummies", "Lich" "Liches", "Werewolf" "Werewolves", "Merfolk" "Merfolk". */
function pluralWord(word: string): string {
  const lower = word.toLowerCase();
  const irregular = IRREGULAR[lower];
  const caseOf = (plural: string) => (word[0] !== undefined && word[0] !== word[0].toLowerCase() ? capitalized(plural) : plural);
  if (irregular !== undefined) return caseOf(irregular);
  if (lower.endsWith("folk")) return word;
  if (lower.endsWith("wolf")) return `${word.slice(0, -1)}ves`;
  if (/(s|x|z|ch|sh)$/.test(lower)) return `${word}es`;
  if (/[^aeiou]y$/.test(lower)) return `${word.slice(0, -1)}ies`;
  return `${word}s`;
}

/**
 * A creature's name made plural for "All 4 Goblin Warriors": its last word
 * before any "of" or bracket, so "Swarm of Bats" gives "Swarms of Bats"
 * and "Bat (Giant)" gives "Bats (Giant)".
 */
export function pluralName(name: string): string {
  const trimmed = name.trim();
  const cut = /\s(?:of\s|\()/i.exec(trimmed);
  const head = cut ? trimmed.slice(0, cut.index) : trimmed;
  const tail = cut ? trimmed.slice(cut.index) : "";
  const at = head.search(/\S+$/);
  return at < 0 ? trimmed : `${head.slice(0, at)}${pluralWord(head.slice(at))}${tail}`;
}

/** The button's words: "All 4 Goblin Warriors". */
export function allOfKindText(count: number, name: string): string {
  return `All ${count} ${pluralName(name)}`;
}
