import type { Op, OpOf, OpType } from "./protocol.ts";

/**
 * Where each op type carries ids (docs/design/design-v1-player-limits.md
 * 3.4), for the actor's id gate. `minted` lists the fields that hold an
 * id a device made for a new thing: a create's key, a row's id, a
 * condition's id (single, group, inline and `as`), an ask's id. Those
 * alone meet the gate: a version 8 id read under the sender's key (a
 * version 7 one only from a page that holds no key, before the room's
 * cutover), dated within ID_TIME of the server's clock, never held
 * before, and recorded once the op applies. The rest carry none (`none`),
 * bring back or copy ids the state held (`copied`: restores, and a
 * duplicate's children, whose ids are derived from the copy's own), carry
 * keys of the thing itself (`natural`: coordinates, SRD ids, the key an
 * upsert replaces in place), or are the server's own (`server`), whose
 * ids it mints itself and trusts. `recorded` lists ids a device made for
 * new things that the gate does not read, since they may be applied long
 * after they were made, but that are recorded like any taken id, so a
 * later create that brings one again meets its row.
 *
 * The other fields that can hold a new thing's id, a key of a collection
 * keyed by the new thing's own id or an id inside an existing thing, are
 * NEW_ID_PATHS. The gate's last step reads them once the op applies
 * (server/rooms/createIds.ts, newIdPaths.ts).
 *
 * A type left out fails the typecheck, so a new op is classed when it is
 * added.
 */
export type IdRule<T extends OpType> = "none" | "copied" | "natural" | "server" | { minted: (op: OpOf<T>) => readonly string[] } | { recorded: (op: OpOf<T>) => readonly string[] };

function inlineEffectIds(actor: { effects: readonly { id: string }[] } | { ref: string } | { inline: { effects: readonly { id: string }[] } }): string[] {
  if ("effects" in actor) return actor.effects.map((e) => e.id);
  if ("inline" in actor) return actor.inline.effects.map((e) => e.id);
  return [];
}

export const ID_RULES: { readonly [T in OpType]: IdRule<T> } = {
  "room.update": "none",
  // The run its sound starts, as a play's below.
  "room.setPlayerScene": "natural",
  "view.follow": "none",
  "view.blackout": "none",
  "member.update": "none",
  "scene.create": { minted: (op) => [op.scene.id] },
  "scene.update": "none",
  "vision.holders": "none",
  "scene.delete": "none",
  "scene.reorder": "none",
  "floor.order": "none",
  "floor.open": "none",
  "floorLink.put": { minted: (op) => [op.link.id, op.link.pairId] },
  "floorLink.update": "none",
  "floorLink.delete": "none",
  "scene.setMap": "none",
  "scene.setGrid": "none",
  "scene.setPhase": "none",
  // The copy's own id is the device's. Every thing it copies takes an id derived from that one (reducer/duplicate.ts derivedId).
  "scene.duplicate": { minted: (op) => [op.newSceneId] },
  "token.create": { minted: (op) => [op.token.id, ...inlineEffectIds(op.token.actor)] },
  "token.update": "none",
  "token.delete": "none",
  "token.move": "none",
  "token.moveMany": "none",
  "token.countLeg": "none",
  "token.climb": "none",
  "token.attach": "none",
  "token.detach": "none",
  "actor.hp": "none",
  // The DM's group save: its plan may be applied hours after it was made (saveOutcomeContract.ts), and its conditions keep the ids made with it.
  "actor.outcome": { recorded: (op) => op.targets.flatMap((item) => (item.effects ?? []).map((e) => e.id)) },
  "actor.damageMany": "none",
  "actor.deathSave": "none",
  "actor.life": "none",
  "actor.rest": "none",
  "actor.effect.add": { minted: (op) => [op.effect.id] },
  "actor.effect.update": { minted: (op) => (op.as !== undefined ? [op.as] : []) },
  "actor.effect.remove": "none",
  "actor.checkPass": "none",
  "actor.saveDue": "none",
  "actor.use": "none",
  "actor.prompt": "none",
  "character.create": { minted: (op) => [op.character.id, ...inlineEffectIds(op.character.actor)] },
  "character.update": "none",
  "character.delete": "none",
  "monster.create": { minted: (op) => [op.monster.id] },
  "monster.update": "none",
  "monster.delete": "none",
  "monster.setSrdImage": "natural",
  "companionBlock.create": { minted: (op) => [op.block.id] },
  "companionBlock.update": "none",
  "companionBlock.delete": "none",
  "savedEncounter.create": { minted: (op) => [op.encounter.id] },
  "savedEncounter.update": "none",
  "savedEncounter.delete": "none",
  "template.create": { minted: (op) => [op.template.id] },
  "template.update": "none",
  "template.delete": "none",
  "drawing.create": { minted: (op) => [op.drawing.id] },
  "drawing.delete": "none",
  "drawing.clear": "none",
  // Fog changes, the build and its labels, stamps and lights are the DM's, keyed by place or replaced in place by their key.
  "fog.draft": "natural",
  "fog.publish": "none",
  "fog.discard": "none",
  "fog.live": "natural",
  "fog.reset": "none",
  "build.paint": "natural",
  "build.erase": "natural",
  "build.rect": "natural",
  "build.poly": "natural",
  "build.edge": "natural",
  "build.label": "natural",
  "build.clear": "none",
  "build.walls": "natural",
  "build.stamps": "natural",
  "build.lights": "natural",
  "build.height": "natural",
  "build.stairs": "natural",
  "build.rough": "natural",
  "build.ask": "natural",
  "door.set": "none",
  "trap.create": { minted: (op) => [op.trap.id] },
  "trap.update": "none",
  "trap.delete": "none",
  "trap.spring": "none",
  "trap.act": "none",
  "trap.settle": "none",
  "fall.settle": "none",
  "encounter.start": { minted: (op) => op.entries.map((e) => e.id) },
  "encounter.end": "none",
  "encounter.add": { minted: (op) => op.entries.map((e) => e.id) },
  "encounter.remove": "none",
  "encounter.setValue": "none",
  "encounter.setValues": "none",
  "encounter.reorder": "none",
  "encounter.next": "none",
  "encounter.prev": "none",
  "encounter.update": "none",
  "clock.start": { minted: (op) => [op.id] },
  "clock.stop": "none",
  "clock.update": "none",
  "clock.set": "none",
  "clock.advance": "none",
  "sound.create": { minted: (op) => [op.id] },
  "sound.update": "none",
  "sound.delete": "none",
  "playlist.create": { minted: (op) => [op.id] },
  "playlist.update": "none",
  "playlist.delete": "none",
  "playlist.add": "none",
  // A run's and a playing sound's ids name what plays now, and the next start replaces them.
  "music.play": "natural",
  "music.pause": "none",
  "music.resume": "none",
  "music.skip": "none",
  "music.stop": "none",
  "music.set": "none",
  "music.queue": "none",
  "music.jump": "none",
  "loop.start": "natural",
  "loop.set": "none",
  "loop.stop": "none",
  "effect.fire": "natural",
  "sound.mix": "none",
  "sound.scene": "natural",
  "sound.stopAll": "none",
  "log.chat": "none",
  "log.whisper": "none",
  "log.revise": "none",
  "handout.show": { minted: (op) => [op.handout.id] },
  "handout.close": "none",
  "handoutDoc.create": { minted: (op) => [op.doc.id] },
  "handoutDoc.delete": "none",
  "token.updateMany": "none",
  "token.deleteMany": "none",
  "actor.effects": { minted: (op) => (op.add ?? []).map((a) => a.effect.id) },
  // A page's blocks are keyed within the page, which its own create's id names.
  "journal.create": { minted: (op) => [op.page.id] },
  "journal.update": "natural",
  "journal.reveal": "none",
  "journal.delete": "none",
  // A pin of the same id is replaced in place.
  "pin.put": "natural",
  "pin.remove": "none",
  "roll.ask": { minted: (op) => [op.request.id] },
  // A dice tag keys its receipt, and an answer sent again with it applies once (receipts.ts), so a tag is no create.
  "roll.answer": "none",
  "roll.reopen": "none",
  "roll.change": "natural",
  "roll.close": "none",
  "cast.ask": { minted: (op) => [op.cast.id] },
  "cast.close": "none",
  "dice.roll": "none",
  "roll.dice": "none",
  "actor.deathRoll": "none",
  "actor.rechargeRoll": "none",
  "actor.hitDieRoll": "none",
  undo: "copied",
  redo: "copied",
  "sys.memberJoin": "server",
  "sys.memberSetKind": "server",
  "sys.memberRemove": "server",
  "sys.restore": "copied",
  "sys.explore": "server",
  "sys.remember": "server",
  "sys.meet": "server",
  "sys.rideEnd": "server",
  "sys.share": "server",
  "sys.shed": "server",
  "sys.sound": "server",
  "sys.dice": "server",
};

/** The ids a device made for new things in `op` (ID_RULES), in the op's order, each once. */
export function mintedIds(op: Op): string[] {
  const rule = ID_RULES[op.t] as IdRule<OpType>;
  if (typeof rule === "string" || !("minted" in rule)) return [];
  return [...new Set(rule.minted(op as never))];
}

/** The ids of new things in `op` that are recorded without meeting the gate (ID_RULES `recorded`), in the op's order, each once. */
export function recordedIds(op: Op): string[] {
  const rule = ID_RULES[op.t] as IdRule<OpType>;
  if (typeof rule === "string" || !("recorded" in rule)) return [];
  return [...new Set(rule.recorded(op as never))];
}

/**
 * A new thing's id in a field the id gate's clock does not read
 * (NEW_ID_PATHS): `key` is the state's entity key it would be new under
 * (shared/keys.ts), and `id` the id itself.
 */
export type NewIdAt = { key: string; id: string };

/**
 * The fields beyond ID_RULES `minted` and `recorded` that can hold the id
 * of a new thing (server/rooms/newIdPaths.ts, client/state/store.ts):
 *
 * - `keys`: the key an op writes into a collection keyed by the thing's
 *   own id, which is new when the state lacks that key. An upsert names
 *   an old thing and a new one the same way, so only the state says which.
 * - `nested`: an id inside an existing entity's value, new when that value
 *   lacks it (`nestedIdsIn`): a character's rolls and class resources, a
 *   scene's map phases, a roll request's asks to change an answer, and
 *   what plays now.
 *
 * Ops that bring things back (undo, redo, sys.restore) and the server's own
 * list none: a thing put back keeps the id it had. Collections keyed by
 * another thing's id (fog drafts, holders, played and opened marks,
 * memory, explored and fog tiles) are no new thing's.
 *
 * A type left out fails the typecheck, as with ID_RULES.
 */
export type NewIdRule<T extends OpType> = "none" | { keys?: (op: OpOf<T>) => readonly NewIdAt[]; nested?: (op: OpOf<T>) => readonly NewIdAt[] };

function characterNested(characterId: string, stats: { rolls?: readonly { id: string }[] | undefined } | null | undefined, resources: readonly { id: string }[] | undefined): NewIdAt[] {
  const key = `character:${characterId}`;
  return [...(stats?.rolls ?? []).map((r) => ({ key, id: r.id })), ...(resources ?? []).map((r) => ({ key, id: r.id }))];
}

const PLAYING = "playing";

export const NEW_ID_PATHS: { readonly [T in OpType]: NewIdRule<T> } = {
  "room.update": "none",
  "room.setPlayerScene": { nested: (op) => (op.sound ? [{ key: PLAYING, id: op.sound.run }] : []) },
  "view.follow": "none",
  "view.blackout": "none",
  "member.update": "none",
  "scene.create": "none",
  // A map phase is new in a scene that lacks it, as is the id an older phase stored without one takes when the list is next written.
  "scene.update": { nested: (op) => (op.patch.phase && "add" in op.patch.phase ? [op.patch.phase.add] : (op.patch.phases ?? [])).map((p) => ({ key: `scene:${op.sceneId}`, id: p.id })) },
  "vision.holders": "none",
  "scene.delete": "none",
  "scene.reorder": "none",
  "floor.order": "none",
  "floor.open": "none",
  "floorLink.put": "none",
  "floorLink.update": "none",
  "floorLink.delete": "none",
  "scene.setMap": "none",
  "scene.setGrid": "none",
  "scene.setPhase": "none",
  "scene.duplicate": "none",
  "token.create": "none",
  "token.update": "none",
  "token.delete": "none",
  "token.move": "none",
  "token.moveMany": "none",
  "token.countLeg": "none",
  "token.climb": "none",
  "token.attach": "none",
  "token.detach": "none",
  "actor.hp": "none",
  "actor.outcome": "none",
  "actor.damageMany": "none",
  "actor.deathSave": "none",
  "actor.life": "none",
  "actor.rest": "none",
  "actor.effect.add": "none",
  "actor.effect.update": "none",
  "actor.effect.remove": "none",
  "actor.checkPass": "none",
  "actor.saveDue": "none",
  "actor.use": "none",
  "actor.prompt": "none",
  // The character's own id is minted. Its rolls and class resources are new in a character that lacks them.
  "character.create": { nested: (op) => characterNested(op.character.id, op.character.stats, undefined) },
  "character.update": { nested: (op) => characterNested(op.characterId, op.patch.stats, op.patch.resources) },
  "character.delete": "none",
  "monster.create": "none",
  "monster.update": "none",
  "monster.delete": "none",
  "monster.setSrdImage": "none",
  "companionBlock.create": "none",
  "companionBlock.update": "none",
  "companionBlock.delete": "none",
  "savedEncounter.create": "none",
  "savedEncounter.update": "none",
  "savedEncounter.delete": "none",
  "template.create": "none",
  "template.update": "none",
  "template.delete": "none",
  "drawing.create": "none",
  "drawing.delete": "none",
  "drawing.clear": "none",
  "fog.draft": "none",
  "fog.publish": "none",
  "fog.discard": "none",
  "fog.live": "none",
  "fog.reset": "none",
  "build.paint": "none",
  "build.erase": "none",
  "build.rect": "none",
  "build.poly": "none",
  "build.edge": "none",
  // A label, stamp or light of the same id is replaced in place, so a put is new only where the room lacks it.
  "build.label": { keys: (op) => (op.label === null || op.only ? [] : [{ key: `label:${op.labelId}`, id: op.labelId }]) },
  "build.clear": "none",
  "build.walls": "none",
  "build.stamps": { keys: (op) => (op.only ? [] : (op.put ?? [])).map((s) => ({ key: `stamp:${s.id}`, id: s.id })) },
  "build.lights": { keys: (op) => (op.only ? [] : (op.put ?? [])).map((l) => ({ key: `light:${l.id}`, id: l.id })) },
  "build.height": "none",
  "build.stairs": "none",
  "build.rough": "none",
  // An ask applies nothing: its ops' own ids meet the check as those ops apply.
  "build.ask": "none",
  "door.set": "none",
  "trap.create": "none",
  "trap.update": "none",
  "trap.delete": "none",
  "trap.spring": "none",
  "trap.act": "none",
  "trap.settle": "none",
  "fall.settle": "none",
  "encounter.start": "none",
  "encounter.end": "none",
  "encounter.add": "none",
  "encounter.remove": "none",
  "encounter.setValue": "none",
  "encounter.setValues": "none",
  "encounter.reorder": "none",
  "encounter.next": "none",
  "encounter.prev": "none",
  "encounter.update": "none",
  "clock.start": "none",
  "clock.stop": "none",
  "clock.update": "none",
  "clock.set": "none",
  "clock.advance": "none",
  "sound.create": "none",
  "sound.update": "none",
  "sound.delete": "none",
  "playlist.create": "none",
  "playlist.update": "none",
  "playlist.delete": "none",
  "playlist.add": "none",
  // A run, a loop and a fired effect are new in what plays now when it lacks them.
  "music.play": { nested: (op) => [{ key: PLAYING, id: op.run }] },
  "music.pause": "none",
  "music.resume": { nested: (op) => [{ key: PLAYING, id: op.run }] },
  "music.skip": { nested: (op) => [{ key: PLAYING, id: op.run }] },
  "music.stop": "none",
  "music.set": "none",
  "music.queue": "none",
  "music.jump": { nested: (op) => [{ key: PLAYING, id: op.run }] },
  "loop.start": { nested: (op) => [{ key: PLAYING, id: op.id }] },
  "loop.set": "none",
  "loop.stop": "none",
  "effect.fire": { nested: (op) => [{ key: PLAYING, id: op.id }] },
  "sound.mix": "none",
  "sound.scene": { nested: (op) => [{ key: PLAYING, id: op.run }] },
  "sound.stopAll": "none",
  "log.chat": "none",
  "log.whisper": "none",
  "log.revise": "none",
  "handout.show": "none",
  "handout.close": "none",
  "handoutDoc.create": "none",
  "handoutDoc.delete": "none",
  "token.updateMany": "none",
  "token.deleteMany": "none",
  "actor.effects": "none",
  "journal.create": "none",
  "journal.update": { keys: (op) => [{ key: `journal:${op.pageId}`, id: op.pageId }] },
  "journal.reveal": "none",
  "journal.delete": "none",
  "pin.put": { keys: (op) => (op.only ? [] : [{ key: `pin:${op.pin.id}`, id: op.pin.id }]) },
  "pin.remove": "none",
  "roll.ask": "none",
  "roll.answer": "none",
  "roll.reopen": "none",
  // An ask to change an answer is stored on its target, new in a request that holds no ask or change of its id. A clear names one stored.
  "roll.change": { nested: (op) => (op.ask !== undefined ? [{ key: `roll:${op.rollId}`, id: op.ask.id }] : []) },
  "roll.close": "none",
  "cast.ask": "none",
  "cast.close": "none",
  "dice.roll": "none",
  "roll.dice": "none",
  "actor.deathRoll": "none",
  "actor.rechargeRoll": "none",
  "actor.hitDieRoll": "none",
  undo: "none",
  redo: "none",
  "sys.memberJoin": "none",
  "sys.memberSetKind": "none",
  "sys.memberRemove": "none",
  "sys.restore": "none",
  "sys.explore": "none",
  "sys.remember": "none",
  "sys.meet": "none",
  "sys.rideEnd": "none",
  "sys.share": "none",
  "sys.shed": "none",
  "sys.sound": "none",
  "sys.dice": "none",
};

/** Every field of `op` that can hold a new thing's id, by part, each id once per part. */
export type NewIds = { minted: string[]; recorded: string[]; keys: NewIdAt[]; nested: NewIdAt[] };

const NO_NEW_IDS: NewIds = { minted: [], recorded: [], keys: [], nested: [] };

function eachAtOnce(list: readonly NewIdAt[]): NewIdAt[] {
  const seen = new Set<string>();
  return list.filter((at) => {
    const k = `${at.key} ${at.id}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

/** The fields of `op` that can hold a new thing's id (ID_RULES and NEW_ID_PATHS). */
export function newIdsOf(op: Op): NewIds {
  const paths = NEW_ID_PATHS[op.t] as NewIdRule<OpType>;
  const minted = mintedIds(op);
  const recorded = recordedIds(op);
  if (paths === "none" && minted.length === 0 && recorded.length === 0) return NO_NEW_IDS;
  const keys = paths === "none" || !paths.keys ? [] : eachAtOnce(paths.keys(op as never));
  const nested = paths === "none" || !paths.nested ? [] : eachAtOnce(paths.nested(op as never));
  return { minted, recorded, keys, nested };
}

/**
 * The ids an entity's value holds where NEW_ID_PATHS `nested` points: a
 * character's rolls and class resources, a scene's map phases, the asks
 * and allowed changes on a roll request's targets, and the run, loops and
 * effects of what plays now. Empty for any other entity, or none.
 */
export function nestedIdsIn(key: string, value: unknown): ReadonlySet<string> {
  const ids = new Set<string>();
  if (value === null || typeof value !== "object") return ids;
  const v = value as Record<string, unknown>;
  const each = (list: unknown) => {
    if (Array.isArray(list)) for (const item of list) if (item && typeof item === "object" && typeof (item as { id?: unknown }).id === "string") ids.add((item as { id: string }).id);
  };
  if (key.startsWith("character:")) {
    each((v.stats as { rolls?: unknown } | undefined)?.rolls);
    each(v.resources);
  } else if (key.startsWith("scene:")) {
    each(v.phases);
  } else if (key.startsWith("roll:")) {
    if (Array.isArray(v.targets)) for (const t of v.targets as ({ change?: unknown; changed?: unknown } | null)[]) each([t?.change, t?.changed]);
  } else if (key === PLAYING) {
    const run = (v.music as { run?: unknown } | null | undefined)?.run;
    if (typeof run === "string") ids.add(run);
    if (v.loops && typeof v.loops === "object") for (const id of Object.keys(v.loops)) ids.add(id);
    each(v.effects);
    each(v.dmEffects);
  }
  return ids;
}
