import { useEffect } from "react";
import { Act } from "../../../components/kinds/index.ts";
import { ListHead } from "../../../components/ListHead.tsx";
import { Help, Section } from "../../../components/Panel.tsx";
import { theme } from "../../../lib/theme.ts";
import { useRoomActions, useRoomView } from "../../../state/view.ts";
import type { BuiltinSound, Sound } from "#shared/sound.ts";
import { AddSounds } from "../upload/AddSounds.tsx";
import { EDIT_FACES, SoundRows, Subhead, useHearers, useTicking, useWakeAt } from "./controls.tsx";
import { send } from "./ops.ts";
import { effectsSounding, nameOf, serverNow, soundsByUse, soundsOf } from "./state.ts";
import { BUILT_IN, BUILTINS, EFFECT_SOUNDS, fireName, type Hearers, NO_EFFECTS } from "./words.ts";

/** The board's grid (4.1 item 4, 4.7): two columns on a 390 px phone, one at 320 px and 130%. */
const BOARD = { display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(112px, 1fr))", gap: theme.space(2) } as const;

function EffectButton(props: { name: string; pressed: boolean; hearers: Hearers; onFire(): void; opener?: string }) {
  return (
    <div role="listitem" style={{ display: "grid", minWidth: 0 }}>
      <Act icon={props.pressed ? "volume" : undefined} faces={[{ words: props.name }, { icon: "volume", words: props.name }]} aria-label={fireName(props.name, props.hearers)} data-opener={props.opener} data-sounding={props.pressed ? "" : undefined} aria-description={props.pressed ? EFFECT_SOUNDS : undefined} onClick={props.onFire}>
        {props.name}
      </Act>
    </div>
  );
}

/**
 * The board, pure: Built in, then the room's effects, each a tap that plays
 * it for everyone, with a speaker before its name for its length. In Edit the room's effects are a
 * list whose rows open each effect's page. `builtInOnly` while the server
 * offers no sound files.
 */
export function Board(props: {
  effects: readonly Sound[];
  sounding: ReadonlySet<string>;
  editing: boolean;
  builtInOnly: boolean;
  hearers?: Hearers;
  onFireBuiltin(b: BuiltinSound): void;
  onFire(sound: Sound): void;
  onEdit(sound: Sound): void;
}) {
  return (
    <div style={{ display: "grid", gap: theme.space(3), minWidth: 0 }}>
      <div style={{ display: "grid", gap: theme.space(2), minWidth: 0 }}>
        <Subhead>{BUILT_IN}</Subhead>
        <div role="list" aria-label={BUILT_IN} style={BOARD}>
          {BUILTINS.map((b) => (
            <EffectButton key={b.id} name={b.name} hearers={props.hearers ?? "everyone"} pressed={props.sounding.has(`builtin:${b.id}`)} onFire={() => props.onFireBuiltin(b.id)} />
          ))}
        </div>
      </div>
      {props.builtInOnly ? null : (
        <div style={{ display: "grid", gap: theme.space(2), minWidth: 0 }}>
          <Subhead>The room's effects</Subhead>
          {props.effects.length === 0 ? (
            <Help>{NO_EFFECTS}</Help>
          ) : props.editing ? (
            <SoundRows label="The room's effects" sounds={props.effects} onOpen={props.onEdit} />
          ) : (
            <div role="list" aria-label="The room's effects" style={BOARD}>
              {props.effects.map((s) => (
                <EffectButton key={s.id} name={nameOf(s)} hearers={props.hearers ?? "everyone"} opener={`sound-${s.id}`} pressed={props.sounding.has(`sound:${s.id}`)} onFire={() => props.onFire(s)} />
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export function EffectsBoard(props: { serverOn: boolean; editing: boolean; onEditing(editing: boolean): void; onOpenSound(id: string): void; onStorageChanged(): void }) {
  const actions = useRoomActions();
  const sounds = useRoomView((s) => soundsOf(s.view));
  const playing = useRoomView((s) => s.view?.playing ?? null);
  const serverOffset = useRoomView((s) => s.serverOffset);
  const { editing } = props;
  const hearers = useHearers();
  const effects = soundsByUse(sounds, "effect");
  const t = useTicking(() => serverNow({ serverOffset }), false);
  const { keys, nextEnd } = effectsSounding(playing, sounds, t);
  // Renders once when the next pressed effect ends (or a fired one starts), not every second.
  useWakeAt(nextEnd, t);
  const canEdit = props.serverOn && effects.length > 0;
  const { onEditing } = props;
  // With nothing left to edit, Edit ends, so the next effect added shows on the board, not as a row.
  useEffect(() => {
    if (editing && !canEdit) onEditing(false);
  }, [editing, canEdit, onEditing]);
  // The room's effects turn into rows under a finger that taps twice, and back.
  return (
    <div data-shows={String(editing)}>
      <Section>
        <ListHead
          search="sound.effects"
          action={
            canEdit ? (
              // One button whose words change, so focus stays on it through Edit and Done (10).
              <Act faces={EDIT_FACES} onClick={() => props.onEditing(!editing)}>
                {editing ? "Done" : "Edit"}
              </Act>
            ) : undefined
          }
        >
          Effects
        </ListHead>
        <Board
          effects={effects}
          sounding={keys}
          editing={editing && canEdit}
          builtInOnly={!props.serverOn}
          hearers={hearers}
          onFireBuiltin={(builtin) => send(actions, { t: "effect.fire", id: actions.newId(), builtin })}
          onFire={(s) => send(actions, { t: "effect.fire", id: actions.newId(), soundId: s.id })}
          onEdit={(s) => props.onOpenSound(s.id)}
        />
        {props.serverOn ? (
          <AddSounds use="effect" onStorageChanged={props.onStorageChanged} />
        ) : null}
      </Section>
    </div>
  );
}
