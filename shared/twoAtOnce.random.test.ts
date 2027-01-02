import assert from "node:assert/strict";
import { test } from "node:test";
import type { LightLevel, RoomState, SceneMap } from "./model.ts";
import { canApply, type PermissionDeps } from "./permissions.ts";
import { PIN_CHANGED, pinExpect } from "./pinReaders.ts";
import { stableStringify } from "./project.ts";
import type { Op, OpOf } from "./protocol.ts";
import { applyOp } from "./reducer.ts";
import { PHASE_WORDS } from "./reducer/phases.ts";
import { chance, DM, entry, env, int, pick, rng, room, scene, token } from "./testutil.ts";

/**
 * Two DM pages of this version and one from before, each of which falls
 * behind the room now and then, as a page without a connection does
 * (docs/design/design-v1-two-at-once.md 14). A change that lands changes the
 * parts it names and no other, so nothing another page did goes in silence,
 * and one that does not land says why in words a page shows. A change from
 * the older page lands whole, as it always did.
 */

const deps = { canUseAsset: () => true } as unknown as PermissionDeps;
const ROWS = ["bree", "g1", "g2"];

function table(): RoomState {
  const state = room({
    scenes: { s1: scene("s1", { map: { assetId: "img-s1", widthPx: 1000, heightPx: 800, cellPx: 50, originPx: { x: 10, y: 0 } }, vision: { on: true, light: "bright" } }) },
    tokens: Object.fromEntries(ROWS.map((id) => [id, token(id)])),
    encounter: { rev: 1, round: 1, activeEntryId: null, startSeq: 1, entries: ROWS.map((id, tieOrder) => entry(id, { tokenId: id, value: null, tieOrder })) },
  });
  state.lights = { l1: { id: "l1", rev: 0, sceneId: "s1", x: 2, y: 2, bright: 20, dim: 20, on: true, walls: true } } as never;
  state.labels = { lb1: { id: "lb1", rev: 0, sceneId: "s1", x: 1, y: 1, text: "Cellar", size: 1 } };
  state.pins = { pin1: { id: "pin1", rev: 0, sceneId: "s1", x: 2, y: 2, label: "Door", color: "#ff0000", visibility: "dm" } };
  return state;
}

type Parts = Record<string, unknown>;
type Phase = { id: string; name: string; light: LightLevel | null; image: string };
const phasesIn = (state: RoomState): Phase[] => {
  const s = state.scenes.s1!;
  return (s.phases ?? [{ id: s.id, name: "Day", assetId: s.map!.assetId }]).map((p) => ({ id: p.id, name: p.name, light: ("light" in p ? p.light : undefined) ?? null, image: p.assetId }));
};

/** A grid as the DM sees it: squares across the map, and the origin's share of its width. */
const gridOf = (map: SceneMap) => ({ squares: Math.round((map.widthPx / map.cellPx) * 1e6) / 1e6, origin: Math.round((map.originPx.x / map.widthPx) * 1e9) / 1e9 });

/** Every part of the room that the pages change, by name. */
function partsOf(state: RoomState): Parts {
  const s = state.scenes.s1!;
  const thing = (name: string, held: object | undefined) => Object.entries(held ?? {}).flatMap(([k, v]) => (k === "rev" ? [] : [[`${name}.${k}`, v]]));
  return Object.fromEntries([
    ...(state.encounter?.entries ?? []).map((e) => [`value.${e.id}`, e.value]),
    ["phases", phasesIn(state)],
    ["listed", s.phases !== undefined],
    ["shows", s.phaseId ?? s.id],
    ...Object.entries(gridOf(s.map!)),
    ...thing("vision", s.vision),
    ...thing("light", state.lights.l1),
    ...thing("label", state.labels.lb1),
    ...thing("pin", state.pins.pin1),
  ]);
}

/** A change as a page sends it, with the room's parts once it lands on `now`. */
type Made = { op: Op; then: (now: Parts) => Parts };

let fresh = 0;
function change(r: () => number, shown: RoomState, older: boolean): Made {
  const s = shown.scenes.s1!;
  const phases = phasesIn(shown);
  const listed = (now: Parts) => now.phases as Phase[];
  const level = () => pick(r, ["bright", "dim", "dark"] as const);
  const n = ++fresh;
  /** The parts once a phase shows with this light. */
  const lit = (now: Parts, light: LightLevel | null): Parts => (light === null ? now : { ...now, "vision.light": light });
  const put = (name: string, held: object, fields: object, op: (whole: object, only: string[]) => Op): Made => {
    const { rev: _rev, ...whole } = { ...held, ...fields } as { rev?: unknown };
    return { op: op(JSON.parse(JSON.stringify(whole)) as object, Object.keys(fields)), then: (now) => ({ ...Object.fromEntries(Object.entries(now).filter(([k]) => !older || !k.startsWith(`${name}.`))), ...Object.fromEntries(Object.entries(older ? whole : fields).map(([k, v]) => [`${name}.${k}`, v])) }) };
  };
  switch (pick(r, ["values", "values", "phase", "phase", "image", "grid", "light", "light", "label", "pin", "pin", "vision", "show"])) {
    case "values": {
      const rows = ROWS.filter(() => chance(r, 0.6));
      const values = (rows.length > 0 ? rows : ["bree"]).map((entryId) => ({ entryId, value: chance(r, 0.15) ? null : int(r, 1, 25), ...(older ? {} : { was: shown.encounter!.entries.find((e) => e.id === entryId)!.value }) }));
      return { op: { t: "encounter.setValues", values }, then: (now) => ({ ...now, ...Object.fromEntries(values.filter((v) => older || v.was === now[`value.${v.entryId}`]).map((v) => [`value.${v.entryId}`, v.value])) }) };
    }
    case "phase": {
      const p = pick(r, phases);
      const edit = pick(r, ["name", "light", "add", "swap", "remove"]);
      const sized = (list: Phase[]) => list.map((q) => ({ id: q.id, name: q.name, assetId: q.image, widthPx: 1000, heightPx: 800, ...(q.light ? { light: q.light } : {}) }));
      const light = level();
      const made: Phase = { id: `p${n}`, name: `n${n}`, light: null, image: `img-${n}` };
      const at = phases.indexOf(p);
      const next = phases[at + 1];
      const edited = (list: Phase[]): Phase[] => {
        if (edit === "add") return [...list, made];
        if (edit === "swap" && next) return list.map((q) => (q.id === p.id ? list.find((x) => x.id === next.id)! : q.id === next.id ? list.find((x) => x.id === p.id)! : q));
        if (edit === "remove" && phases.length > 1) return list.filter((q) => q.id !== p.id);
        return list.map((q) => (q.id !== p.id ? q : edit === "light" ? { ...q, light } : { ...q, name: `n${n}` }));
      };
      const after = (list: Phase[], now: Parts): Parts => {
        const was = listed(now).find((q) => q.id === now.shows);
        const showing = list.find((q) => q.id === now.shows) ?? list[0]!;
        const same = showing.id === now.shows && showing.light === (was?.light ?? null);
        // An older page's first list names what shows, and lights nothing.
        return { ...(same || (older && !now.listed) ? now : lit(now, showing.light)), phases: list, shows: showing.id, listed: true };
      };
      if (older) return { op: { t: "scene.update", sceneId: "s1", patch: { phases: sized(edited(phases)) } }, then: (now) => after(edited(phases), now) };
      const phase =
        edit === "add" ? { add: sized([made])[0]! } : edit === "swap" && next ? { swap: [p.id, next.id] as [string, string] } : edit === "remove" && phases.length > 1 ? { id: p.id, remove: true as const, to: p.id === (s.phaseId ?? s.id) ? phases.find((q) => q.id !== p.id)!.id : null } : { id: p.id, set: edit === "light" ? { light } : { name: `n${n}` } };
      return {
        op: { t: "scene.update", sceneId: "s1", patch: { phase } },
        then: (now) => {
          const list = listed(now);
          // Done already by the same change from the other page.
          if ("swap" in phase && list.findIndex((q) => q.id === phase.swap![1]) === list.findIndex((q) => q.id === phase.swap![0]) - 1) return now;
          return after(edited(list), now);
        },
      };
    }
    case "image": {
      const p = older ? phases.find((q) => q.id === (s.phaseId ?? s.id))! : pick(r, phases);
      // An image on a map with no list brings the grid its page shows.
      const map = { ...s.map!, assetId: `img-${n}`, widthPx: 1000, heightPx: 800 };
      return { op: { t: "scene.setMap", sceneId: "s1", map, ...(older ? {} : { phaseId: p.id }) }, then: (now) => ({ ...now, ...(older && !now.listed ? gridOf(map) : {}), listed: now.listed || !older, phases: listed(now).map((q) => (q.id === (older ? now.shows : p.id) ? { ...q, image: `img-${n}` } : q)) }) };
    }
    case "grid": {
      const squares = pick(r, [10, 20, 25]);
      const op: OpOf<"scene.setGrid"> = { t: "scene.setGrid", sceneId: "s1", cellPx: s.map!.widthPx / squares, originPx: { x: s.map!.widthPx / 100, y: 0 }, ...(older ? {} : { of: { widthPx: s.map!.widthPx, heightPx: s.map!.heightPx } }) };
      return { op, then: (now) => ({ ...now, squares, origin: 0.01 }) };
    }
    case "light":
      return put("light", shown.lights.l1!, pick(r, [{ on: chance(r, 0.5) }, { x: int(r, 0, 20), y: int(r, 0, 20) }, { label: `n${n}` }, { bright: pick(r, [10, 20, 30]) }]), (whole, only) => ({ t: "build.lights", sceneId: "s1", put: [withoutScene(whole)], ...(older ? {} : { only }) }) as Op);
    case "label":
      return put("label", shown.labels.lb1!, pick(r, [{ text: `n${n}` }, { x: int(r, 0, 20), y: int(r, 0, 20) }, { size: pick(r, [1, 2]) }]), (whole, only) => {
        const { id: _id, ...label } = withoutScene(whole) as { id?: unknown };
        return { t: "build.label", sceneId: "s1", labelId: "lb1", label, ...(older ? {} : { only }) } as Op;
      });
    case "pin":
      return put("pin", shown.pins.pin1!, pick(r, [{ label: `n${n}` }, { visibility: pick(r, ["all", "dm"]) }, { color: pick(r, ["#00ff00", "#0000ff"]) }, { x: int(r, 0, 20) }]), (pin, only) => {
        const op = { t: "pin.put", pin, ...(older ? {} : { only }) } as OpOf<"pin.put">;
        return !older && (only.includes("label") || only.includes("visibility")) ? { ...op, expect: pinExpect(shown, op)! } : op;
      });
    case "vision": {
      const vision = older ? { on: s.vision!.on, light: level() } : pick(r, [{ on: chance(r, 0.5) }, { light: level(), byClock: false }, { perPlayer: chance(r, 0.5) }]);
      return {
        op: { t: "scene.update", sceneId: "s1", patch: { vision } },
        then: (now) => {
          const { "vision.perPlayer": was, "vision.byClock": _clock, ...rest } = now;
          const per = "perPlayer" in vision ? vision.perPlayer : was;
          return { ...rest, ...Object.fromEntries(Object.entries(vision).flatMap(([k, v]) => (k === "perPlayer" || k === "byClock" ? [] : [[`vision.${k}`, v]]))), ...(per ? { "vision.perPlayer": true } : {}) };
        },
      };
    }
    default: {
      const p = pick(r, phases);
      return { op: { t: "scene.setPhase", sceneId: "s1", phaseId: p.id }, then: (now) => (now.shows === p.id ? now : { ...lit(now, listed(now).find((q) => q.id === p.id)?.light ?? null), shows: p.id }) };
    }
  }
}
const withoutScene = (whole: object) => {
  const { sceneId: _scene, ...rest } = whole as { sceneId?: unknown };
  return rest;
};

const WORDS = new Set<string>([...Object.values(PHASE_WORDS), PIN_CHANGED]);

test("every change stays, gives way to a newer one of the same part, or says why not", () => {
  const count = { landed: 0, behind: 0, told: 0, older: 0 };
  for (let seed = 1; seed <= Number(process.env.MODEL_SEEDS ?? 300); seed++) {
    const r = rng(seed);
    let state = table();
    const pages = [state, state, state];
    const trail: string[] = [];
    for (let i = 0; i < 24; i++) {
      const at = pick(r, [0, 0, 1, 1, 2]);
      if (chance(r, 0.35)) pages[at] = state;
      const older = at === 2;
      const { op, then } = change(r, pages[at]!, older);
      trail.push(`${at}:${JSON.stringify(op)}`);
      const say = () => `seed ${seed}:\n${trail.slice(-6).join("\n")}`;
      const allowed = canApply(op, DM, state, deps);
      const done = allowed.ok ? applyOp(state, op, DM, env(i + 1)) : allowed;
      if (!done.ok) {
        // A phase to show that is gone is the one race a page says nothing of, as before.
        assert.ok(WORDS.has(done.message) || (op.t === "scene.setPhase" && done.code === "gone") || older, `${done.message} ${say()}`);
        count.told++;
        pages[at] = state;
        continue;
      }
      assert.equal(stableStringify(partsOf(done.state)), stableStringify(then(partsOf(state))), say());
      if (pages[at] !== state) count.behind++;
      if (older) count.older++;
      count.landed++;
      state = done.state;
      if (chance(r, 0.6)) pages[at] = state;
    }
  }
  assert.ok(count.behind > 1_000 && count.told > 100 && count.older > 500, JSON.stringify(count));
  if (process.env.MODEL_SEEDS) console.log(JSON.stringify(count));
});
