import type { EntityKey } from "./keys.ts";
import type { LogEntry, RoomState, Viewer } from "./model.ts";
import { canApply } from "./permissions.ts";
import { projectState } from "./project.ts";
import type { Op } from "./protocol.ts";
import { applyOp, type Applied } from "./reducer.ts";
import { actor, character, DM, effect, env, member, P1, P2, pick, reveal, room, scene, token } from "./testutil.ts";

/**
 * Random tables for who is asked for a Concentration save
 * (docs/design/design-v1-two-at-once.md 4): hits, answers of every kind,
 * Undo and Redo, creatures and characters lent, taken back and given to a
 * third player, creatures, concentrations and names hidden, the game blacked
 * out, the players moved, fog, sight per player with a wall between the
 * creatures, and a player made a DM.
 */
export type Applying = { op: Op; who: Viewer };
/** One op on a table, as a room's fan-out reads it. */
export type Done = Applying & { before: RoomState; after: RoomState; touched: EntityKey[]; global: boolean };

const CREATURES = ["wolf", "bree", "thistle", "shade", "mira"] as const;
/** The concentration each creature starts with. */
export const EFFECT: Record<string, string> = { wolf: "cw", bree: "cb", thistle: "ct", shade: "cs", mira: "cm" };
/** The token that plays each character. */
const TOKEN_OF: Record<string, string> = { "bree-c": "bree", "thistle-c": "thistle", "mira-c": "mira" };
const targetOf = (id: string) => ({ tokenId: id });
const concentrating = (id: string) => effect(id, { key: "concentrating", spell: "Bless" });

/** A wolf and a shade of the DM's, Bree of p1's, Thistle of p2's, whose token hides whose it is, and Mira, a character of the DM's own. */
export function checksRoom(): RoomState {
  const monster = (id: string) => actor({ hp: { cur: 900, max: 900, temp: 0 }, effects: [concentrating(EFFECT[id]!)], legendary: { actionsMax: 0, actionsUsed: 0, resistMax: 10, resistUsed: 0 } });
  const played = (id: string) => ({ ...monster(id), legendary: undefined });
  const state = room({
    members: { dm1: member("dm1", "dm"), p1: member("p1"), p2: member("p2"), p3: member("p3") },
    scenes: { s1: scene("s1", { fogEnabled: true }), s2: scene("s2", { order: 1 }) },
    tokens: {
      wolf: token("wolf", { name: "Wolf", x: 4, y: 4, actor: { inline: monster("wolf") } }),
      shade: token("shade", { name: "Shade", x: 6, y: 6, visibility: "dm", hpVisibility: "hidden", actor: { inline: monster("shade") } }),
      bree: token("bree", { kind: "pc", name: "Bree", x: 5, y: 5, ownerIds: ["p1"], actor: { ref: "bree-c" } }),
      thistle: token("thistle", { kind: "pc", name: "Cloaked figure", nameHidden: true, x: 7, y: 5, ownerIds: ["p2"], actor: { ref: "thistle-c" } }),
      mira: token("mira", { kind: "npc", name: "Mira", x: 6, y: 4, ownerIds: [], actor: { ref: "mira-c" } }),
    },
    characters: {
      "bree-c": character("bree-c", { name: "Bree", ownerIds: ["p1"], actor: played("bree") }),
      "thistle-c": character("thistle-c", { name: "Thistle", ownerIds: ["p2"], actor: played("thistle") }),
      "mira-c": character("mira-c", { name: "Mira", ownerIds: [], actor: played("mira") }),
    },
  });
  reveal(state, "s1", { x: 0, y: 0, w: 12, h: 12 });
  return state;
}

/** A check still in the log: the DM's line or the one everybody shares, no reader's copy. */
export const isCheck = (line: LogEntry): boolean => line.data?.type === "concentration" && !line.data.ended && line.copyOf === undefined;

export class ChecksTable {
  state: RoomState;
  seq = 1;
  readonly ops: string[] = [];
  #undo: { op: Op; seq: number }[] = [];
  #redo: { op: Op; seq: number }[] = [];

  constructor(state: RoomState = checksRoom()) {
    this.state = state;
  }

  /** Applies an op, or null where the room refuses it. */
  do(op: Op, who: Viewer = DM, took?: number): Done | null {
    const before = this.state;
    const seq = this.seq + 1;
    const r = applyOp(before, op, who, env(seq));
    if (!r.ok) return null;
    this.seq = seq;
    this.state = r.state;
    this.ops.push(op.t);
    this.#keep(op, r, took ?? seq);
    return { op, who, before, after: r.state, touched: r.touched, global: r.global };
  }

  #keep(op: Op, r: Applied, seq: number): void {
    const inverse = r.inverse;
    if (op.t === "sys.restore") {
      if (inverse) (op.from === "undo" ? this.#redo : this.#undo).push({ op: { ...op, entries: inverse, from: op.from === "undo" ? "redo" : "undo" } as Op, seq });
      return;
    }
    this.#redo = [];
    if (inverse && /^actor\./.test(op.t)) this.#undo.push({ op: { t: "sys.restore", entries: inverse, from: "undo", ops: [seq] } as Op, seq });
  }

  hit(id: string, more: object = {}): Done | null {
    return this.do({ t: "actor.hp", target: targetOf(id), change: { kind: "damage", amount: 1, ...more } } as Op);
  }

  undo(): Done | null {
    const step = this.#undo.pop();
    return step ? this.do(step.op, DM, step.seq) : null;
  }

  redo(): Done | null {
    const step = this.#redo.pop();
    return step ? this.do(step.op, DM, step.seq) : null;
  }

  /** A wall down the middle of the map, with Bree and Mira on one side and Thistle on the other, and p1 and p2 each seeing for themselves. */
  split(): void {
    for (const op of [
      { t: "build.edge", sceneId: "s1", edges: Array.from({ length: 30 }, (_, y) => ({ key: `12,${y},w`, feature: { kind: "wall" } })) },
      { t: "token.move", tokenId: "thistle", x: 20, y: 5 },
      { t: "scene.update", sceneId: "s1", patch: { fogEnabled: false, vision: { on: true, light: "bright", perPlayer: true } } },
      { t: "vision.holders", sceneId: "s1", on: ["p1", "p2"] },
    ] as Op[])
      if (!this.do(op)) throw new Error(`${op.t} was refused`);
  }

  checks(): LogEntry[] {
    return this.state.log.filter(isCheck);
  }

  /** One random op, or null where it was none the room takes. */
  step(r: () => number): Done | null {
    const id = pick(r, CREATURES);
    const on = targetOf(id);
    const owners = () => pick(r, [[], ["p1"], ["p2"], ["p3"], ["p1", "p2"], ["dm1"]]);
    const check = this.checks().length > 0 ? pick(r, this.checks()) : undefined;
    const about = check?.data?.type === "concentration" ? check.data : undefined;
    const holder = about?.tokenId ?? TOKEN_OF[about?.characterId ?? ""]!;
    switch (pick(r, ["hit", "hit", "hit", "page", "delete", "parts", "lend", "lend", "character", "character", "cross", "show", "name", "effect", "anew", "pass", "pass", "resist", "fail", "undo", "undo", "redo", "blackout", "move", "fog", "sight", "kind", "chat"])) {
      case "hit":
        return this.hit(id);
      // On the character's page, from wherever its token is.
      case "page":
        return this.do({ t: "actor.hp", target: { characterId: pick(r, Object.keys(TOKEN_OF)) }, change: { kind: "damage", amount: 1 } } as Op);
      case "delete":
        return r() < 0.3 ? this.do({ t: "token.delete", tokenId: id }) : null;
      case "parts":
        return this.hit(id, { parts: [{ amount: 1, type: "fire" }] });
      case "lend":
        return this.do({ t: "token.update", tokenId: id, patch: { ownerIds: owners() } } as Op);
      case "character":
        return this.do({ t: "character.update", characterId: pick(r, Object.keys(TOKEN_OF)), patch: { ownerIds: owners() } } as Op);
      case "cross":
        return this.do({ t: "token.move", tokenId: id, x: pick(r, [3, 8, 16, 22]), y: 5 });
      case "show":
        return this.do({ t: "token.update", tokenId: id, patch: { visibility: pick(r, ["dm", "all"]) } } as Op);
      case "name":
        return this.do({ t: "token.update", tokenId: id, patch: { nameHidden: r() < 0.5 } } as Op);
      case "effect":
        return this.do({ t: "actor.effect.update", target: on, effectId: EFFECT[id]!, patch: { hiddenFromPlayers: r() < 0.5 } } as Op);
      case "anew": {
        const held = actorOf(this.state, id)?.effects.some((e) => e.id === EFFECT[id]);
        return this.do((held ? { t: "actor.effect.remove", target: on, effectId: EFFECT[id] } : { t: "actor.effect.add", target: on, effect: { id: EFFECT[id], key: "concentrating", spell: "Bless" } }) as Op);
      }
      case "pass":
        return check ? this.do({ t: "actor.checkPass", check: check.id }) : null;
      case "resist":
        return check ? this.do({ t: "actor.outcome", plan: `plan-${this.seq}`, check: check.id, targets: [{ target: targetOf(holder), resist: true }] } as Op) : null;
      case "fail":
        return check ? this.do({ t: "actor.effect.remove", target: targetOf(holder), effectId: EFFECT[holder]!, check: check.id }) : null;
      case "undo":
        return this.undo();
      case "redo":
        return this.redo();
      case "blackout":
        return this.do({ t: "view.blackout", blackout: r() < 0.4 });
      case "move":
        return this.do({ t: "room.setPlayerScene", sceneId: pick(r, ["s1", "s1", "s2"]) });
      case "fog":
        return this.do({ t: "fog.reset", sceneId: "s1", to: pick(r, ["hidden", "revealed"]) });
      case "sight":
        return this.do({ t: "scene.update", sceneId: "s1", patch: { vision: { on: r() < 0.5, light: pick(r, ["bright", "dark"]), perPlayer: r() < 0.5 } } });
      case "kind":
        return this.do({ t: "sys.memberSetKind", memberId: "p2", kind: pick(r, ["player", "player", "dm"]) } as Op);
      default:
        return this.do({ t: "log.chat", text: "hm" } as Op, pick(r, [P1, P2, DM]));
    }
  }
}

function actorOf(state: RoomState, id: string) {
  const held = state.tokens[id]?.actor;
  return held && "ref" in held ? state.characters[held.ref]?.actor : held?.inline;
}

/** Whether a check is still to answer, worked out from the room alone: its damage stands, nobody passed it, and its creature still has what it asks about. */
export function waits(state: RoomState, check: LogEntry): boolean {
  const marks = check.parts?.check;
  const data = check.data;
  if (data?.type !== "concentration" || marks?.undone || (marks?.passed && !marks.passed.undone)) return false;
  const held = data.tokenId !== undefined && state.tokens[data.tokenId] ? actorOf(state, data.tokenId) : data.characterId !== undefined ? state.characters[data.characterId]?.actor : undefined;
  return held?.effects.some((e) => e.key === "concentrating" && marks?.on?.includes(e.id)) === true;
}

const playersOf = (state: RoomState): Viewer[] => Object.values(state.members).flatMap((m) => (m.kind === "player" ? [{ memberId: m.id, role: "player" as const }] : []));

/** A page opened now, and the copy of a check's line on it. */
function pageOf(state: RoomState, who: Viewer, check: LogEntry) {
  const view = projectState(state, who, { sceneId: who.role === "dm" ? "s1" : state.meta.playerSceneId });
  return { view, line: view.log.find((l) => l.id === check.id || state.log.find((e) => e.id === l.id)?.copyOf === check.id) };
}

/** Whom a check asks, by the copies each page holds: "dm", or the players whose line says that it is theirs. */
export function asked(state: RoomState, check: LogEntry): string[] {
  const out = playersOf(state).filter((who) => dataOf(pageOf(state, who, check).line)?.yours).map((who) => who.memberId);
  const dm = dataOf(pageOf(state, DM, check).line);
  return dm && !dm.gone && dm.asks !== "pc" ? ["dm", ...out] : out;
}

/**
 * The players who can answer a check from the page they have now, worked out
 * from that page and the room's answers alone: their log has it standing,
 * the creature is on their screen or its page is among theirs, and the room
 * takes their Passed, and their Failed on the creature as the page aims it.
 */
export function canAnswer(state: RoomState, check: LogEntry): string[] {
  return playersOf(state)
    .filter((who) => {
      const { view, line } = pageOf(state, who, check);
      const data = dataOf(line);
      if (!line || !data || data.gone) return false;
      const { tokenId, characterId } = data;
      const shown = tokenId !== undefined && view.tokens[tokenId] !== undefined;
      if (!shown && (characterId === undefined || view.characters[characterId] === undefined)) return false;
      const takes = (op: object) => canApply(op as Op, who, state, { canUseAsset: () => true }).ok;
      const target = shown ? { tokenId } : { characterId };
      return takes({ t: "actor.checkPass", check: line.id }) && (check.parts?.check?.on ?? []).some((effectId) => takes({ t: "actor.effect.remove", target, effectId, check: line.id }));
    })
    .map((who) => who.memberId);
}

const dataOf = (line: LogEntry | undefined) => (line?.data?.type === "concentration" ? line.data : undefined);

/** Every copy of a check's line in the room: the DM's or the shared one, and its readers' own. */
export const copiesOf = (state: RoomState, check: LogEntry): LogEntry[] => state.log.filter((l) => l.id === check.id || l.copyOf === check.id);
