import { useEffect, useState } from "react";
import { Act, TurnOnInBar } from "../../../components/kinds/index.ts";
import { ListHead } from "../../../components/ListHead.tsx";
import { Help, Section } from "../../../components/Panel.tsx";
import { theme } from "../../../lib/theme.ts";
import { useRoomActions, useRoomView } from "../../../state/view.ts";
import { LOOP_START_VOLUME, type Playing, type Sound } from "#shared/sound.ts";
import { AddSounds } from "../upload/AddSounds.tsx";
import { EDIT_FACES, SoundRows } from "./controls.tsx";
import { send } from "./ops.ts";
import { loopOf, loopsFull, nameOf, soundsByUse, soundsOf } from "./state.ts";
import { FIFTH_LOOP, lengthText, NO_LOOPS } from "./words.ts";

/**
 * Background's toggles (4.1 item 3), pure: each loop sound on while it
 * plays, a tap starting it at 70% or stopping it. With four playing, a
 * fifth tap says why nothing started. In Edit they are a list whose rows
 * open each sound's page.
 */
export function LoopToggles(props: { loops: readonly Sound[]; playing: Playing | null; refused: boolean; onToggle(sound: Sound): void; onEdit(sound: Sound): void; editing: boolean }) {
  if (props.loops.length === 0) return <Help>{NO_LOOPS}</Help>;
  if (props.editing) return <SoundRows label="Background sounds" sounds={props.loops} onOpen={props.onEdit} />;
  return (
    <div style={{ display: "grid", gap: theme.space(2), minWidth: 0 }}>
      <div role="list" aria-label="Background sounds" style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(112px, 1fr))", gap: theme.space(2) }}>
        {props.loops.map((s) => {
          const name = nameOf(s);
          const on = loopOf(props.playing, s.id) !== null;
          return (
            <div role="listitem" key={s.id} style={{ display: "grid", minWidth: 0 }}>
              <TurnOnInBar icons={SPEAKER} on={on} aria-label={name} data-opener={`sound-${s.id}`} onChange={() => props.onToggle(s)}>
                {`${name}, ${lengthText(s.ms)}`}
              </TurnOnInBar>
            </div>
          );
        })}
      </div>
      {props.refused ? <Help>{FIFTH_LOOP}</Help> : null}
    </div>
  );
}

/** A speaker, crossed out while the sound is off. */
const SPEAKER = { on: "volume", off: "muted" } as const;

export function LoopsSection(props: { editing: boolean; onEditing(editing: boolean): void; onOpenSound(id: string): void; onStorageChanged(): void }) {
  const actions = useRoomActions();
  const sounds = useRoomView((s) => soundsOf(s.view));
  const playing = useRoomView((s) => s.view?.playing ?? null);
  const [refused, setRefused] = useState(false);
  const { editing } = props;
  const loops = soundsByUse(sounds, "loop");
  const { onEditing } = props;
  // With nothing left to edit, Edit ends, so the next background sound added shows as a toggle.
  useEffect(() => {
    if (editing && loops.length === 0) onEditing(false);
  }, [editing, loops.length, onEditing]);
  const toggle = (sound: Sound) => {
    const id = loopOf(playing, sound.id);
    if (id !== null) {
      setRefused(false);
      send(actions, { t: "loop.stop", id });
      return;
    }
    if (loopsFull(playing)) {
      setRefused(true);
      return;
    }
    setRefused(false);
    send(actions, { t: "loop.start", id: actions.newId(), soundId: sound.id, volume: LOOP_START_VOLUME });
  };
  // The toggles turn into rows under a finger that taps twice, and back.
  return (
    <div data-shows={String(editing)}>
      <Section>
        <ListHead
          search="sound.background"
          action={
            loops.length > 0 ? (
              <Act faces={EDIT_FACES} onClick={() => props.onEditing(!editing)}>
                {editing ? "Done" : "Edit"}
              </Act>
            ) : undefined
          }
        >
          Background
        </ListHead>
        <LoopToggles loops={loops} playing={playing} refused={refused && loopsFull(playing)} editing={editing} onToggle={toggle} onEdit={(s) => props.onOpenSound(s.id)} />
        <AddSounds use="loop" onStorageChanged={props.onStorageChanged} />
      </Section>
    </div>
  );
}
