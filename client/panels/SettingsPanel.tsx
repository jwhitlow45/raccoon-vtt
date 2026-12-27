import { useId, useState, type FormEvent, type InputHTMLAttributes } from "react";
import type { RoomSettings, ScenePreset, WhichPlayers } from "#shared/model.ts";
import { Empty } from "../components/Empty.tsx";
import { NUMBER_FIELD_WIDTH } from "../components/Field.tsx";
import { Act, ChooseCards, Fold, Part, Parts, TickBox, Together, TurnOn, TypeAlone } from "../components/kinds/index.ts";
import { ListLine } from "../components/ListLine.tsx";
import { Loading } from "../components/Loading.tsx";
import { Help } from "../components/Panel.tsx";
import { SettingRow } from "../components/SettingRow.tsx";
import { ShapeRow } from "../features/grid/ShapeRow.tsx";
import { roomHasHexes } from "../features/grid/words.ts";
import type { PanelProps } from "../features/panels.ts";
import { timerChoices } from "../features/encounter/timer.ts";
import { ExportSection } from "../features/settings/ExportSection.tsx";
import {
  CHOSEN_PLAYERS,
  choiceOf,
  chosenWords,
  drawersOf,
  foldsAway,
  moveAnyFor,
  moveAnyMode,
  newScenesChoice,
  newScenesOptions,
  newScenesShape,
  parseFeetPerCell,
  parseRoomName,
  groupAnchor,
  settingAnchor,
  settingGroups,
  settingsOp,
  toggleOn,
  withMover,
  type FoldedSetting,
  type MoveAnyMode,
  type SettingField,
} from "../features/settings/form.ts";
import { roomSettingsFoldsSlot, useFolds } from "../lib/folds.ts";
import { useUnsavedInput } from "../lib/sheetSwipe.ts";
import { theme } from "../lib/theme.ts";
import { useRoomActions, useRoomView } from "../state/view.ts";

/**
 * Room settings (design section 6, RoomSettings), DM only. A switch or a
 * choice applies at once as one `room.update` op, so the room changes for
 * everyone the moment the DM taps. Typed values apply on Save.
 *
 * A label stands over each group, and each group is one list, a line per
 * setting. A choice between cards folds to its name and its value, as This
 * device's parts do, since a room picks it once and the cards of nine of them
 * are most of the page.
 */
export default function SettingsPanel(_props: PanelProps) {
  const role = useRoomView((s) => s.you?.role);
  const settings = useRoomView((s) => s.view?.meta.settings);
  const name = useRoomView((s) => s.view?.meta.name);
  const actions = useRoomActions();
  const fold = useFolds(roomSettingsFoldsSlot);
  // One boolean, so the form redraws only when the room first or last holds a hex scene.
  const hexes = useRoomView((s) => (s.view ? roomHasHexes(Object.values(s.view.scenes), s.view.meta.settings) : false));
  if (role !== "dm") return <Empty>Only the DM can change the room's settings.</Empty>;
  if (!settings || name === undefined) return <Loading text="Loading…" />;

  const apply = (next: Partial<RoomSettings>) => {
    const op = settingsOp(settings, next);
    if (op) actions.dispatch(op);
  };

  return (
    <Parts>
      <RoomName current={name} onSave={(value) => actions.dispatch({ t: "room.update", name: value })} />
      {settingGroups(hexes).map((group) => (
        <Part key={group.heading} title={group.heading} search={groupAnchor(group.heading)}>
          <div>
            {group.fields.map((field) =>
              foldsAway(field) ? (
                // The anchor is around the line and its cards, so the search shows both and focuses the picked card.
                <div key={field.key} data-search={settingAnchor(field.key)}>
                  <Fold title={field.label} level={4} value={chosenWords(field, settings)} {...fold(field.key)}>
                    <SettingCards field={field} settings={settings} onChange={apply} />
                  </Fold>
                </div>
              ) : (
                <ListLine key={field.key}>
                  <SettingControl field={field} settings={settings} onChange={apply} />
                </ListLine>
              ),
            )}
          </div>
        </Part>
      ))}
      <ExportSection />
    </Parts>
  );
}

type ControlProps<F> = { field: F; settings: RoomSettings; onChange(next: Partial<RoomSettings>): void };

/** A setting whose value shows where it stands. */
function SettingControl(props: ControlProps<Exclude<SettingField, FoldedSetting>>) {
  const { field, settings, onChange } = props;
  // Each setting's anchor comes from the form's data (form.ts settingAnchor), so the search finds a setting added there.
  const search = settingAnchor(field.key);
  switch (field.kind) {
    case "toggle":
      return (
        <TurnOn search={search} help={field.help} on={toggleOn(settings, field.key)} onChange={(v) => onChange({ [field.key]: v })}>
          {field.label}
        </TurnOn>
      );
    case "number":
      return <FeetPerCell label={field.label} search={search} help={field.help} value={settings.feetPerCell} onSave={(v) => onChange({ feetPerCell: v })} />;
    case "gridShape":
      // The scene's own Grid shape choice, so one choice has one look (docs/design/design-v1-design-pass.md 4.2). A room refuses no shape.
      return <ShapeRow name={field.label} search={search} help={field.help} value={newScenesShape(settings)} onChange={(v) => onChange({ newScenes: v } as Partial<RoomSettings>)} />;
  }
}

/** The cards of a setting that folds, named by its line. */
function SettingCards(props: ControlProps<FoldedSetting>) {
  const { field, settings, onChange } = props;
  switch (field.kind) {
    case "seconds":
      // Rooms from before the timer have no value, which is off.
      return (
        <ChooseCards<string>
          legend={field.label}
          titled
          help={field.help}
          value={String(settings[field.key] ?? 0)}
          options={timerChoices(settings[field.key] ?? 0).map((o) => ({ value: String(o.value), label: o.label }))}
          onChange={(v) => onChange({ [field.key]: Number(v) })}
        />
      );
    case "movers":
      return <ChosenPlayers field={field} group={CHOSEN_PLAYERS.playersMoveAny} value={settings.playersMoveAny} onChange={(playersMoveAny) => onChange({ playersMoveAny })} />;
    case "drawers":
      return <ChosenPlayers field={field} group={CHOSEN_PLAYERS.playersDraw} value={drawersOf(settings)} onChange={(playersDraw) => onChange({ playersDraw })} />;
    case "newScenes":
      return (
        <ChooseCards<ScenePreset | "before">
          legend={field.label}
          titled
          help={field.help}
          value={newScenesChoice(settings)}
          options={newScenesOptions(field, settings)}
          onChange={(v) => {
            if (v !== "before") onChange({ newScenePlayers: v });
          }}
        />
      );
    case "choice":
      // Each key's options are typed to its own values, so the cast only widens for the shared component.
      return (
        <ChooseCards<string>
          legend={field.label}
          titled
          help={field.help}
          value={choiceOf(settings, field.key)}
          options={field.options}
          onChange={(v) => onChange({ [field.key]: v } as Partial<RoomSettings>)}
        />
      );
  }
}

/**
 * Who may move tokens they do not own (features section 5), or who may draw
 * (docs/design/design-v1-dm-tools.md 3.9): no one, every player, or the players
 * ticked below. Each tap applies at once, like the switches. Only players
 * are listed, since a DM does both anyway.
 */
function ChosenPlayers(props: { field: Extract<SettingField, { kind: "movers" | "drawers" }>; group: string; value: WhichPlayers; onChange(value: WhichPlayers): void }) {
  const { field, value } = props;
  const members = useRoomView((s) => s.view?.members);
  const players = Object.values(members ?? {})
    .filter((m) => m.kind === "player")
    .sort((a, b) => a.name.localeCompare(b.name));
  const chosen = Array.isArray(value) ? value : null;
  return (
    <Together>
      <ChooseCards<MoveAnyMode>
        legend={field.label}
        titled
        help={field.help}
        value={moveAnyMode(value)}
        options={field.options}
        onChange={(mode) => props.onChange(moveAnyFor(mode, value))}
      />
      {chosen ? (
        players.length > 0 ? (
          <div role="group" aria-label={props.group} data-search={`${settingAnchor(field.key)}.chosen`} style={{ display: "grid", paddingLeft: theme.space(4) }}>
            {players.map((m) => (
              <TickBox key={m.id} label={m.name} checked={chosen.includes(m.id)} onChange={(on) => props.onChange(withMover(value, m.id, on))} />
            ))}
          </div>
        ) : (
          <Help>No players have joined yet. They show here once they do.</Help>
        )
      ) : null}
    </Together>
  );
}

/**
 * A typed setting with its own Save, as a setting row: the room's name,
 * which needs the panel's width, under its name, and the feet per square,
 * a number, at the right of its name. A refusal reads under the whole row,
 * where it has room.
 */
function SavedSetting(props: {
  name: string;
  help: string;
  wide?: boolean;
  dirty: boolean;
  error: string | null;
  onSubmit(e: FormEvent): void;
  input: InputHTMLAttributes<HTMLInputElement> & { search: string };
}) {
  const errorId = useId();
  return (
    <form onSubmit={props.onSubmit} style={{ display: "grid", gap: theme.space(1) }}>
      <SettingRow name={props.name} help={props.help} wide={props.wide}>
        {(ids) => (
          <div style={{ display: "flex", gap: theme.space(2), flex: props.wide ? 1 : "none", minWidth: 0 }}>
            {/* A wide field has no width of its own, only its share of the row: a text field's own width, about 20 characters, set the row's least width and pushed Room settings sideways on a 320 px phone at 130%. */}
            <div style={props.wide ? { flex: 1, minWidth: 0 } : { width: NUMBER_FIELD_WIDTH }}>
              <TypeAlone {...props.input} aria-labelledby={ids.nameId} aria-describedby={[ids.helpId, props.error ? errorId : undefined].filter(Boolean).join(" ") || undefined} error={props.error !== null} />
            </div>
            <Act submit disabled={!props.dirty} aria-label={`Save the ${props.name.charAt(0).toLowerCase()}${props.name.slice(1)}`}>
              Save
            </Act>
          </div>
        )}
      </SettingRow>
      {props.error ? (
        <p id={errorId} role="alert" style={{ margin: 0, fontSize: theme.font.small, lineHeight: theme.leading.body, color: theme.color.dangerText }}>
          {props.error}
        </p>
      ) : null}
    </form>
  );
}

/** Typed numbers apply on Save or Enter, not on every keystroke, so "15" never passes through "1". */
function FeetPerCell(props: { label: string; search: string; help: string; value: number; onSave(value: number): void }) {
  const [text, setText] = useState(String(props.value));
  const [error, setError] = useState<string | null>(null);
  const [synced, setSynced] = useState(props.value);
  // Another DM device changed it: show the new value unless this one is mid-edit.
  if (synced !== props.value) {
    setSynced(props.value);
    if (text === String(synced)) setText(String(props.value));
  }
  const dirty = text.trim() !== String(props.value);
  // Typed values apply on Save, so a sheet's swipe springs back until then (docs/design/design-v1-sheet-swipe.md 4.5).
  useUnsavedInput(dirty);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const parsed = parseFeetPerCell(text);
    if (!parsed.ok) return setError(parsed.error);
    setError(null);
    setText(String(parsed.value));
    props.onSave(parsed.value);
  };
  return (
    <SavedSetting
      name={props.label}
      help={props.help}
      dirty={dirty}
      error={error}
      onSubmit={submit}
      input={{
        search: props.search,
        value: text,
        inputMode: "numeric",
        pattern: "[0-9]*",
        onChange: (e) => {
          setText(e.target.value);
          setError(null);
        },
      }}
    />
  );
}

function RoomName(props: { current: string; onSave(name: string): void }) {
  const [text, setText] = useState(props.current);
  const [error, setError] = useState<string | null>(null);
  const [synced, setSynced] = useState(props.current);
  if (synced !== props.current) {
    setSynced(props.current);
    if (text === synced) setText(props.current);
  }
  const dirty = text.trim() !== props.current;
  useUnsavedInput(dirty);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const parsed = parseRoomName(text);
    if (!parsed.ok) return setError(parsed.error);
    setError(null);
    setText(parsed.value);
    if (parsed.value !== props.current) props.onSave(parsed.value);
  };
  return (
    <SavedSetting
      name="Room name"
      help="Shown in the top bar for everyone in the room."
      wide
      dirty={dirty}
      error={error}
      onSubmit={submit}
      input={{
        search: "menu.room-settings.name",
        value: text,
        maxLength: 80,
        onChange: (e) => {
          setText(e.target.value);
          setError(null);
        },
      }}
    />
  );
}
