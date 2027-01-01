import { useRef, useState, type FormEvent } from "react";
import { Empty } from "../../components/Empty.tsx";
import { Card, ErrorText } from "../../components/Field.tsx";
import { Act, aboutOf, ChooseOne, Line, Remove, RemoveStep, Type } from "../../components/kinds/index.ts";
import { Help } from "../../components/Panel.tsx";
import { useQuestionUnder } from "../../components/questionUnder.ts";
import { RowList } from "../../components/Row.tsx";
import { Tag, TAGS_GAP } from "../../components/Tag.tsx";
import { ApiError } from "../../lib/api.ts";
import { formatRoomId } from "../../lib/roomId.ts";
import { theme } from "../../lib/theme.ts";
import { EndRow } from "../dm/EndRow.tsx";
import { adminApi, type AdminRoom } from "./api.ts";
import { formatBytes } from "#shared/text.ts";
import { ago, confirmsRoom, day, plural, sortRooms, type RoomSort } from "./format.ts";

const SORTS = [
  { value: "active", label: "Last active" },
  { value: "size", label: "Size" },
] as const;

/** Both faces of the pin, so that its button keeps its width. */
const PIN_FACES = [{ words: "Pin" }, { words: "Unpin" }] as const;

/**
 * Every room with its size and state, pin and delete (docs/design/design-v1-dm-tools.md
 * 3.18). Nothing here opens a room or shows what is in one.
 */
export function RoomsCard(props: { rooms: AdminRoom[]; now: number; onChanged(): void; onSignedOut(): void }) {
  const [sort, setSort] = useState<RoomSort>("active");
  const sorted = sortRooms(props.rooms, sort);
  return (
    <Card title={`Rooms (${props.rooms.length.toLocaleString()})`}>
      <Help>A room's size is what it takes on disk: every image it holds and its whole log. An image two rooms share counts in both. Its storage quota, which can stop uploads and make the room read-only, leaves the log out.</Help>
      <Line>
        <ChooseOne label="Sort rooms" value={sort} choices={SORTS} onChange={setSort} />
      </Line>
      {sorted.length === 0 ? (
        <Empty>No rooms yet. Each room made on this server shows here.</Empty>
      ) : (
        <RowList>
          {sorted.map((room) => (
            <RoomRow key={room.id} room={room} now={props.now} onChanged={props.onChanged} onSignedOut={props.onSignedOut} />
          ))}
        </RowList>
      )}
    </Card>
  );
}

/**
 * A room as a list row: its name and ID over its size, then when it was
 * active, then its actions. The actions sit under the text rather than
 * beside it, as Pin and Delete beside the name would cut a phone's room
 * name to a few letters.
 */
function RoomRow(props: { room: AdminRoom; now: number; onChanged(): void; onSignedOut(): void }) {
  const { room } = props;
  const [busy, setBusy] = useState<"pin" | "delete" | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [typed, setTyped] = useState("");
  const [wrongId, setWrongId] = useState(false);
  const idField = useRef<HTMLInputElement>(null);
  const question = useQuestionUnder(confirming ? "delete" : null);
  const [error, setError] = useState<string | null>(null);

  async function act(kind: "pin" | "delete", run: () => Promise<void>) {
    if (busy) return;
    setBusy(kind);
    setError(null);
    try {
      await run();
      props.onChanged();
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) return props.onSignedOut();
      setError(err instanceof ApiError && err.code === "room_not_found" ? "This room is gone already." : err instanceof Error ? err.message : "Something went wrong.");
    } finally {
      setBusy(null);
    }
  }

  function remove(e?: FormEvent) {
    e?.preventDefault();
    if (!confirmsRoom(typed, room.id)) {
      setWrongId(true);
      idField.current?.focus();
      return;
    }
    void act("delete", () => adminApi.deleteRoom(room.id, typed));
  }

  function stay() {
    setConfirming(false);
    setTyped("");
    setWrongId(false);
  }

  const status = room.loaded ? `Loaded, ${plural(room.sockets, "socket")} open` : "Not loaded";
  return (
    <div {...question.around} style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: theme.space(2), padding: `${theme.space(3)}px 0` }}>
      <div style={{ overflowWrap: "anywhere" }}>
        <div style={{ fontWeight: theme.weight.strong }}>{room.name}</div>
        <div style={{ color: theme.color.textMuted, fontSize: theme.font.small }}>{`${formatRoomId(room.id)} · ${formatBytes(room.bytes)}, ${plural(room.images, "image")}`}</div>
      </div>
      <Help>
        {status}. Active {ago(room.lastActiveAt, props.now)}, created {day(room.createdAt)}.
      </Help>
      {/* On a line of their own: beside the 44 px buttons a tag stood half their height, and wrapped alone under them on a phone. */}
      {room.pinned || room.readOnly ? (
        <div style={{ display: "flex", alignItems: "center", columnGap: TAGS_GAP, rowGap: theme.space(1), flexWrap: "wrap" }}>
          {room.pinned ? <Tag>Pinned</Tag> : null}
          {room.readOnly ? <Tag tone="warning">Read-only: at its quota</Tag> : null}
        </div>
      ) : null}
      <EndRow
        end={
          <Remove asks="step" aria-label={`Delete ${room.name}`} aria-expanded={confirming} disabled={busy !== null} onRemove={() => (confirming ? question.again() : setConfirming(true))}>
            Delete
          </Remove>
        }
      >
        {/* Off while the question stands: a pin under way would leave its red button on and deaf. */}
        <Act busy={busy === "pin"} busyWords={room.pinned ? "Unpinning" : "Pinning"} disabled={busy === "delete" || confirming} faces={PIN_FACES} onClick={() => void act("pin", () => adminApi.pin(room.id, !room.pinned))}>
          {room.pinned ? "Unpin" : "Pin"}
        </Act>
      </EndRow>
      {confirming ? (
        <div ref={question.step}>
          <form onSubmit={remove}>
            <RemoveStep
              about={aboutOf(room.id)}
              lost={
                <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: theme.space(3) }}>
                  <span>Its players are sent out at once. Its images go too, unless another room uses them.</span>
                  <Type
                    ref={idField}
                    label={`Type ${formatRoomId(room.id)} to delete this room for good`}
                    value={typed}
                    onChange={(e) => {
                      setTyped(e.target.value);
                      setWrongId(false);
                    }}
                    autoCapitalize="characters"
                    autoCorrect="off"
                    autoComplete="off"
                    spellCheck={false}
                    error={wrongId ? "This is not the room's ID." : null}
                  />
                </div>
              }
              busy={busy === "delete"}
              busyWords="Deleting"
              onLeave={stay}
              onRemove={remove}
            >
              Delete room
            </RemoveStep>
          </form>
        </div>
      ) : null}
      <ErrorText>{error}</ErrorText>
    </div>
  );
}
