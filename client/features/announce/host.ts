import { compareLogIds } from "#shared/keys.ts";
import { describeEvent } from "#shared/logText.ts";
import type { LogEntry, Token } from "#shared/model.ts";
import { sceneGrid } from "#shared/rules/grid.ts";
import { halvedAt, speedAreas } from "#shared/rules/walkWorld.ts";
import { displayName, sceneGate } from "../../lib/scene.ts";
import { labelsOf } from "../../state/labels.ts";
import type { RoomView } from "../../state/types.ts";
import { halvedSpeeds, leftText, speedsLeft, turnTrail } from "../measure/movement.ts";
import { speedsOf } from "../movement/preview.ts";
import { ownsToken } from "../tokens/access.ts";
import { acknowledged, lifeCardId, lifeMark, type LifeAcks } from "./lifeAcks.ts";
import { comeAndGone, deathSaveMutes, lineItems, linesSince, livesIn, moveItems, ownCreatures, ownLives, placesOf, type Place, type ShownCard, type View } from "./readers.ts";
import type { Announcer, Gate, Item } from "./service.ts";
import { announceNames, noticeWords } from "./words.ts";

/** What the host reads that is not the room store's own state. */
export type HostInputs = {
  announcer: Announcer;
  /** Whether the DM's "view as a player" is open, which silences the DM's own voices (D-029). */
  previewing(): boolean;
  sayMoves(): boolean;
  /** The Death save cards drawn open and reachable now (A7). */
  shownCards(): readonly ShownCard[];
  ownNames(): ReadonlyMap<string, string>;
  acks: Pick<LifeAcks, "load"> & { keys(): readonly string[] };
  notify(text: string): void;
};

export type HostState = Pick<RoomView, "view" | "you" | "sceneId" | "projectedSceneId" | "confirmed" | "seq" | "snapshots" | "roomId"> & {
  ended?: unknown;
  lastEv?: { n: number; ownCorrectionSeqs: readonly number[] };
};

/**
 * The announcer's reader of the room store (A2, A6, A11): it takes each
 * commit, reads what changed between confirmed states, and hands the
 * service what to say. A snapshot, a change of scene or floor shown and any
 * change of gate only take a new baseline, so nothing old is said.
 */
export function createHostReader(input: HostInputs): (s: HostState) => void {
  let cursor: string | null = null;
  let places = new Map<string, Place>();
  let prev: View | null = null;
  let snapshots = -1;
  let where = "";
  let gateWas: Gate | null = null;
  let evWas = 0;
  let latest: HostState | null = null;
  /** Per owned character, the life last read and whether its notice was said in this episode (D-225). */
  const episodes = new Map<string, { life: string; said: boolean; n: number }>();
  let episodeN = 0;

  const gateOf = (s: HostState): Gate => {
    if (s.ended || input.previewing()) return "none";
    const role = s.you?.role === "dm" ? "dm" : "player";
    const kind = sceneGate({ view: s.view, sceneId: s.sceneId, role }).kind;
    if (kind === "blackout") return "none";
    if (kind !== "ready") return "noMoves";
    return input.sayMoves() ? "all" : "noMoves";
  };

  /*
   * Takes everything up to now as read: to the newest line held or the
   * room's own sequence, whichever is later, and never back. A creature out
   * of a player's sight takes its lines out of their Log, so the newest line
   * held may be an old one, and the creature's return would bring its old
   * hits as new.
   */
  const readTo = (s: HostState, newest: string | null) => {
    for (const id of [`${s.seq ?? 0}:Infinity`, newest]) if (id !== null && (cursor === null || compareLogIds(id, cursor) > 0)) cursor = id;
  };

  const baseline = (s: HostState, view: View) => {
    places = placesOf(view, s.sceneId);
    input.announcer.baseline(new Map([...places].map(([id, p]) => [id, p.where])));
    prev = view;
  };

  const notices = (s: HostState, view: View, gate: Gate, fresh: readonly LogEntry[]): Item[] => {
    const me = s.you?.role === "player" ? s.you.memberId : null;
    const lives = ownLives(view, me);
    const seen = new Set(lives.map((l) => l.characterId));
    for (const id of episodes.keys()) if (!seen.has(id)) episodes.delete(id);
    if (me === null) return [];
    input.acks.load(s.roomId, me);
    const out: Item[] = [];
    const went = livesIn(fresh, view);
    for (const life of lives) {
      let ep = episodes.get(life.characterId);
      for (const next of [...(went.get(`c:${life.characterId}`) ?? []), life.life]) if (ep?.life !== next) ep = { life: next, said: false, n: ++episodeN };
      if (!ep) continue;
      episodes.set(life.characterId, ep);
      if (ep.said || gate === "none") continue;
      if (acknowledged(input.acks.keys(), lifeCardId(life.characterId, life.life), lifeMark(life.lineId))) {
        ep.said = true;
        continue;
      }
      ep.said = true;
      const words = noticeWords(life.name, life.life, life.row);
      out.push({ key: `notice:${life.characterId}:${ep.n}`, text: `${words.lead} ${words.rest}`, channel: "alert", kind: "notice" });
    }
    return out;
  };

  /*
   * A line as this device's Log reads it now. The projection takes a line
   * out of a player's copy, or its HP numbers, as its creature goes into fog
   * or is hidden and as a blackout falls, so reading it again where it is
   * said is what keeps the wait before it from naming what is gone.
   */
  const lineNow = (id: string): string | null => {
    const view = (latest?.confirmed ?? null) as View | null;
    const data = view?.log.find((line) => line.id === id)?.data;
    return view && data ? describeEvent(data, announceNames(view, latest!.you, input.ownNames()), latest!.you?.role === "dm") : null;
  };

  /** A token's name as this device shows it now, for a move said after its wait: the DM may have hidden it since. */
  const nameNow = (tokenId: string): string | null => {
    const view = (latest?.confirmed ?? null) as View | null;
    const token = view?.tokens[tokenId];
    return view && token ? displayName(token, labelsOf({ view, you: latest!.you })) : null;
  };

  const left = (s: HostState, view: View) => (token: Token): string | null => {
    const role = s.you?.role === "dm" ? "dm" : "player";
    const encounter = view.encounter;
    const active = encounter?.entries.find((e) => e.id === encounter.activeEntryId);
    if (!encounter || active?.tokenId !== token.id) return null;
    if (role === "player" && !ownsToken(view, s.you?.memberId, token)) return null;
    const scene = view.scenes[token.sceneId];
    const speeds = speedsOf(view, token);
    if (!scene || !speeds) return null;
    const rules = { feetPerCell: view.meta.settings.feetPerCell ?? 5, diagonal: view.meta.settings.diagonal ?? "five" };
    const trail = turnTrail({ encounter, sceneId: token.sceneId, grid: sceneGrid(scene), token, rules, role });
    if (!trail) return null;
    const halved = Object.values(view.templates ?? {}).some((t) => t?.slows?.kind === "halfSpeed") && halvedAt(speedAreas(view, token, { role }), token) !== null;
    const first = speedsLeft(halved ? halvedSpeeds(speeds) : speeds, token.elevation, trail.usedFt)[0];
    return first ? leftText(first) : null;
  };

  return (s) => {
    latest = s;
    const view = (s.confirmed ?? null) as View | null;
    const gate = gateOf(s);
    if (gate !== gateWas) input.announcer.gate(gate);
    const here = `${s.projectedSceneId ?? ""}|${s.sceneId ?? ""}`;
    if (!view) {
      gateWas = gate;
      return;
    }
    const read = linesSince(cursor, view.log);
    readTo(s, read.cursor);
    const fresh = (s.snapshots ?? 0) !== snapshots || here !== where || gate !== gateWas || prev === null;
    snapshots = s.snapshots ?? 0;
    where = here;
    gateWas = gate;
    if (fresh) {
      baseline(s, view);
      input.announcer.say(notices(s, view, gate, read.fresh));
      return;
    }
    if (view === prev) {
      input.announcer.say(notices(s, view, gate, []));
      return;
    }
    const was = prev!;
    prev = view;
    input.announcer.recheck();
    const ev = s.lastEv;
    const ownSeqs = new Set(ev && ev.n !== evWas ? ev.ownCorrectionSeqs : []);
    evWas = ev?.n ?? evWas;
    const me = s.you?.role === "player" ? s.you.memberId : null;
    const names = announceNames(view, s.you, input.ownNames());
    const lines = lineItems(read.fresh, {
      names,
      dm: s.you?.role === "dm",
      state: view,
      own: ownCreatures(view, me),
      ownSeqs,
      muted: deathSaveMutes(was, view, read.fresh, input.shownCards()),
      now: lineNow,
    });
    const nextPlaces = placesOf(view, s.sceneId);
    const moves = moveItems(places, nextPlaces, view, { labels: labelsOf({ view, you: s.you }), left: left(s, view), nameNow, seq: s.seq ?? 0 });
    input.announcer.stand(comeAndGone(places, nextPlaces));
    places = nextPlaces;
    if (gate !== "none") for (const back of lines.backOnFeet) input.notify(back.text);
    input.announcer.say([...notices(s, view, gate, read.fresh), ...lines.items, ...moves]);
  };
}

