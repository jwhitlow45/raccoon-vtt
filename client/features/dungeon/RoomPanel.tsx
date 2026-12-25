import { useEffect, useId, useRef, type ReactNode } from "react";
import { trapPreset } from "#shared/srd/traps.ts";
import { Held } from "../../components/Held.tsx";
import { Act, ChooseLong, Leave, Line, TurnOn } from "../../components/kinds/index.ts";
import { Help } from "../../components/Panel.tsx";
import { VISUALLY_HIDDEN } from "../../lib/a11y.ts";
import { theme } from "../../lib/theme.ts";
import { Choice } from "./Choices.tsx";
import { SECRET_OFF, type DoorFacts, type DoorPin, type RoomEdit, type RoomFacts } from "./edits.ts";
import { CHOICE_NAMES, DRESSINGS, type Dressing } from "./settings.ts";
import { roomClaim } from "./stock.ts";
import { doorName, ENTRANCE_FLAT, fightLine, HEIGHT_HELP, NO_TRAP_FITS, OTHER_MONSTERS, reportsByRow, ROOM_GONE, roomTitle, WING_FLAT } from "./words.ts";

/*
 * The room panel (docs/design: dungeon generator phase 3, 4.1, D-261110-097
 * and 171), shared by the Generate a dungeon dialog and the wing pane: one
 * room's height, doors, trap, dressing and light, set as pins its owner
 * keeps. It takes the choices' place, so it holds no state of its own
 * beyond focus: the owner keeps the edits, plans again with them and hands
 * back the room's facts, reports included.
 */

/** The heights a room may be pinned to, in feet, sunk first. */
export const ROOM_HEIGHTS: readonly { value: number; label: string }[] = [
  { value: -10, label: "Sunk 10 ft" },
  { value: -5, label: "Sunk 5 ft" },
  { value: 0, label: "Flat" },
  { value: 5, label: "Raised 5 ft" },
  { value: 10, label: "Raised 10 ft" },
];

const NO_TRAP = "none";

export type RoomPanelProps = {
  /** The room as the plan on screen made it, or null when the room the DM picked is gone from it. */
  facts: RoomFacts | null;
  /** This room's pins, or none. */
  edit: RoomEdit | undefined;
  /** The room's pins after a change, or null to drop them all (Reset room). */
  onEdit(next: RoomEdit | null): void;
  /** ‹ and ›: the room before or after this one in number order. */
  onStep(by: -1 | 1): void;
  /** Done: back to the choices, focus to what opened the panel. */
  onDone(): void;
  /** Caves have no doors. */
  cave: boolean;
  /** A wing on a scene whose stairs make no walls stays flat (3.2). */
  flat?: boolean;
  /** Held while the owner sends. */
  held?: boolean;
  /** Reports the owner adds beside the plan's own, such as an edit undone for the wall budget. */
  more?: readonly string[];
  /** A wing's rooms, named W1 and on as its ghost numbers them (dungeon phase 3, 3.3). */
  wing?: boolean;
  /** Monsters is above None, so the room's Monsters row shows (docs/design/design-v1-dungeon-stock.md 1). */
  stocking?: boolean;
  /** Under the Monsters row: the creature limit's line. */
  limit?: ReactNode;
};

export function RoomPanel(props: RoomPanelProps) {
  const { facts, edit } = props;
  const headingRef = useRef<HTMLHeadingElement>(null);
  const headingId = useId();
  const room = facts?.room ?? null;
  // Focus moves to the heading as the panel opens and as ‹ or › brings another room (7).
  useEffect(() => {
    headingRef.current?.focus({ preventScroll: true });
  }, [room]);

  const title = facts ? roomTitle(facts.n, props.wing === true) : ROOM_GONE.title;
  const reports = [...(facts?.reports ?? []), ...(props.more ?? [])];
  const rows = reportsByRow(reports);
  const set = (patch: RoomEdit) => props.onEdit({ ...(edit ?? {}), ...patch });
  const edited = edit !== undefined && Object.keys(edit).length > 0;

  return (
    <section role="region" aria-labelledby={headingId} data-room-panel="" style={{ display: "grid", gap: theme.space(4), minWidth: 0, alignContent: "start" }}>
      <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: theme.space(2) }}>
        <h3 ref={headingRef} id={headingId} tabIndex={-1} style={{ margin: 0, flex: "1 1 auto", fontSize: theme.font.input, fontWeight: theme.weight.strong, outline: "none" }}>
          {title}
        </h3>
        <Line>
          <Act alone="boxed" icon="arrowLeft" onClick={() => props.onStep(-1)}>
            Previous room
          </Act>
          <Act alone="boxed" icon="arrowRight" onClick={() => props.onStep(1)}>
            Next room
          </Act>
          <Leave onClick={props.onDone}>Done</Leave>
        </Line>
      </div>
      {/* Reports are spoken once, as they come with the next plan (7). */}
      <div role="status" aria-live="polite" style={VISUALLY_HIDDEN}>
        {reports.join(" ")}
      </div>
      {facts ? (
        <Held held={props.held === true} style={{ display: "grid", gap: theme.space(4), minWidth: 0 }}>
          <HeightRow facts={facts} edit={edit} flat={props.flat === true} onChange={(ground) => set({ ground })} reports={rows.height} />
          <DoorRows facts={facts} edit={edit} cave={props.cave} wing={props.wing === true} onChange={(key, pin) => set({ doors: { ...(edit?.doors ?? {}), [key]: pin } })} reports={rows.doors} />
          <TrapRow facts={facts} edit={edit} onChange={(trap) => set({ trap })} reports={rows.trap} />
          <Choice<Dressing>
            name="Dressing"
            value={edit?.dressing ?? facts.dressing}
            onChange={(dressing) => set({ dressing })}
            options={DRESSINGS.map((v) => ({ value: v, label: CHOICE_NAMES.dressing[v] }))}
          >
            <Line>
              {/* Each tap draws the room's props again from its own next stream, so no other room changes (4.3). */}
              <Act disabled={(edit?.dressing ?? facts.dressing) === "none"} onClick={() => set({ propsDraw: ((edit?.propsDraw ?? 0) + 1) % 16, dressing: edit?.dressing ?? facts.dressing })}>
                Other props
              </Act>
            </Line>
            <Reports lines={rows.dressing} />
          </Choice>
          <div style={{ display: "grid", gap: theme.space(1), minWidth: 0 }}>
            <TurnOn on={edit?.lit ?? facts.lit} onChange={(lit) => set({ lit })}>
              Lit
            </TurnOn>
            <Reports lines={rows.lit} />
          </div>
          {props.stocking ? <MonstersRow facts={facts} edit={edit} onChange={set} reports={rows.monsters} limit={props.limit} /> : null}
          <Reports lines={rows.other} />
          <Line>
            <Act quiet icon="undo" disabled={!edited} onClick={() => props.onEdit(null)}>
              Reset room
            </Act>
          </Line>
        </Held>
      ) : (
        <div style={{ display: "grid", gap: theme.space(2) }}>
          <Help>{ROOM_GONE.line}</Help>
          <Line>
            <Act quiet icon="undo" disabled={!edited || props.held === true} onClick={() => props.onEdit(null)}>
              Reset room
            </Act>
          </Line>
        </div>
      )}
    </section>
  );
}

export default RoomPanel;

/**
 * The room's fight (design 1): on or off, its creatures as its help, and
 * Other monsters, which draws the room's next fight from its own stream,
 * so no other room changes (D-261127-064). A room is On as its claim is:
 * by its edit, else by the Monsters share, so the entrance starts Off.
 */
function MonstersRow(props: { facts: RoomFacts; edit: RoomEdit | undefined; onChange(patch: RoomEdit): void; reports: readonly string[]; limit: ReactNode }) {
  const { facts, edit } = props;
  const on = roomClaim(facts, edit ? { [facts.room]: edit } : null, 1) > 0;
  const fight = facts.monsters;
  const list = on && fight && fight.lines.length > 0 ? fightLine(fight.lines, fight.xp) : undefined;
  return (
    <div style={{ display: "grid", gap: theme.space(1), minWidth: 0 }}>
      <TurnOn on={on} help={list} onChange={(monsters) => props.onChange({ monsters })}>
        Monsters
      </TurnOn>
      <Line>
        <Act disabled={!on} onClick={() => props.onChange(otherMonsters(edit))}>
          {OTHER_MONSTERS}
        </Act>
      </Line>
      <Reports lines={props.reports} />
      {props.limit}
    </div>
  );
}

/** Other monsters' pins: the room On, drawing from its next fight stream of 16, so no other room changes (D-261127-064). */
export function otherMonsters(edit: RoomEdit | undefined): RoomEdit {
  return { monstersDraw: ((edit?.monstersDraw ?? 0) + 1) % 16, monsters: true };
}

function HeightRow(props: { facts: RoomFacts; edit: RoomEdit | undefined; flat: boolean; onChange(ground: number): void; reports: readonly string[] }) {
  // The entrance is room 1 (keyRooms.ts numberRooms), and the generator never raises it.
  const entrance = props.facts.n === 1;
  const off = entrance || props.flat;
  const value = off ? 0 : (props.edit?.ground ?? props.facts.ground);
  return (
    <Choice<string>
      name="Height"
      value={String(value)}
      onChange={(v) => props.onChange(Number(v))}
      options={ROOM_HEIGHTS.map((h) => ({ value: String(h.value), label: h.label, disabled: off }))}
      help={props.flat ? WING_FLAT : entrance ? ENTRANCE_FLAT : HEIGHT_HELP}
    >
      <Reports lines={props.reports} />
    </Choice>
  );
}

function DoorRows(props: { facts: RoomFacts; edit: RoomEdit | undefined; cave: boolean; wing: boolean; onChange(key: string, pin: DoorPin): void; reports: readonly string[] }) {
  if (props.cave) return <Labelled name="Doors">{SECRET_OFF.cave}</Labelled>;
  return (
    <div style={{ display: "grid", gap: theme.space(3), minWidth: 0 }}>
      {props.facts.doors.map((d) => (
        <DoorRow key={d.key} door={d} wing={props.wing} pin={props.edit?.doors?.[d.key]} onChange={(pin) => props.onChange(d.key, pin)} />
      ))}
      <Reports lines={props.reports} />
    </div>
  );
}

function DoorRow(props: { door: DoorFacts; wing: boolean; pin: DoorPin | undefined; onChange(pin: DoorPin): void }) {
  const { door } = props;
  const state = props.pin ?? (door.state === "open" ? "closed" : door.state);
  return (
    <Choice<DoorPin>
      name={doorName(door.side, door.to, props.wing)}
      value={state}
      onChange={props.onChange}
      options={[
        { value: "closed", label: "Closed" },
        { value: "locked", label: "Locked" },
        { value: "secret", label: "Secret", disabled: door.secretOk !== null },
      ]}
      help={door.secretOk ?? undefined}
    />
  );
}

function TrapRow(props: { facts: RoomFacts; edit: RoomEdit | undefined; onChange(trap: string | null): void; reports: readonly string[] }) {
  const { facts, edit } = props;
  const held = edit?.trap !== undefined ? edit.trap : facts.trap;
  // A trap the room holds is offered even where the spot list lacks it, so the row always shows what is there.
  const presets = held !== null && !facts.traps.includes(held) ? [...facts.traps, held] : facts.traps;
  if (presets.length === 0) {
    return (
      <div style={{ display: "grid", gap: theme.space(1), minWidth: 0 }}>
        <Labelled name="Trap">{NO_TRAP_FITS}</Labelled>
        <Reports lines={props.reports} />
      </div>
    );
  }
  return (
    <div style={{ display: "grid", gap: theme.space(1), minWidth: 0 }}>
      <ChooseLong label="Trap" value={held ?? NO_TRAP} onChange={(e) => props.onChange(e.target.value === NO_TRAP ? null : e.target.value)}>
        <option value={NO_TRAP}>None</option>
        {presets.map((id) => (
          <option key={id} value={id}>
            {trapPreset(id, "1-4")?.name ?? id}
          </option>
        ))}
      </ChooseLong>
      <Reports lines={props.reports} />
    </div>
  );
}

function Labelled(props: { name: string; children: ReactNode }) {
  return (
    <div style={{ display: "grid", gap: theme.space(1), minWidth: 0 }}>
      <span style={{ fontSize: theme.font.body14, fontWeight: theme.weight.strong }}>{props.name}</span>
      <Help>{props.children}</Help>
    </div>
  );
}

/** A row's reports, in the warning tone, each on its line. */
function Reports(props: { lines: readonly string[] }) {
  if (props.lines.length === 0) return null;
  return (
    <div data-room-reports="" style={{ display: "grid", gap: theme.space(1) }}>
      {props.lines.map((line) => (
        <Help key={line} style={{ color: theme.color.warning }}>
          {line}
        </Help>
      ))}
    </div>
  );
}

