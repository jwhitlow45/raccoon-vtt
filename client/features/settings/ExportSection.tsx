import { useEffect, useState } from "react";
import { ErrorText } from "../../components/Field.tsx";
import { Act, Line, Part, TickBox } from "../../components/kinds/index.ts";
import { Help } from "../../components/Panel.tsx";
import { api, exportUrl, MAX_IMPORT_BYTES } from "../../lib/api.ts";
import { startDownload } from "../../lib/download.ts";
import { formatRoomId } from "../../lib/roomId.ts";
import { theme } from "../../lib/theme.ts";
import { useRoomView } from "../../state/view.ts";
import { formatBytes } from "#shared/text.ts";
import { ADMIN_IMPORT_COMMAND, exportErrorText } from "./backup.ts";

/**
 * The admin import command has spaces, so it wraps at them and breaks inside
 * a word only when one word is wider than the line. Links with no spaces
 * (dm/controls.tsx, Home.tsx, AboutPanel.tsx) keep `break-all`, which would
 * split this command mid-word.
 */
export const ADMIN_COMMAND_STYLE = { fontFamily: theme.font.mono, whiteSpace: "pre-wrap", overflowWrap: "break-word" } as const;

type Status = { kind: "idle" } | { kind: "checking" } | { kind: "started" } | { kind: "refused"; text: string };

/**
 * The DM's room backup (design 16.4).
 *
 * The download itself is the browser's own (lib/download.ts), so it streams
 * the zip to disk. A room with its maps can run to hundreds of MB, and fetching it
 * here would hold the whole body in this page's memory as a Blob before it
 * could be saved, which a phone cannot spare. But a link that the server
 * refuses (the hourly limit, another backup running, a device that is no
 * longer the DM) fails only in the browser's download list, where nobody
 * looks. So a tap first sends a HEAD, which runs the server's checks
 * without making the zip or counting toward the limit, and shows any
 * refusal here. Only then does the download start. A refusal in the moment
 * between the two still ends up in the download list, which the help text
 * after a start covers.
 *
 * A room with sounds, on a server that offers them, gets Include sounds,
 * on at first, which says what they add (docs/design/design-v1-music.md
 * 6.7). Off, the download asks for the zip without them. Until the room's
 * storage is known, or when it cannot be read, there is no choice to make
 * and the backup takes everything, as the server does by default.
 */
export function ExportSection() {
  const roomId = useRoomView((s) => s.roomId);
  const [status, setStatus] = useState<Status>({ kind: "idle" });
  const soundBytes = useRoomSoundBytes(roomId);
  const [withSounds, setWithSounds] = useState(true);
  const url = soundBytes === null ? exportUrl(roomId) : exportUrl(roomId, { sounds: withSounds });

  const download = () => {
    setStatus({ kind: "checking" });
    api.checkExport(roomId).then(
      () => {
        startDownload(url, `raccoon-room-${formatRoomId(roomId)}.zip`);
        setStatus({ kind: "started" });
      },
      (err: unknown) => setStatus({ kind: "refused", text: exportErrorText(err) }),
    );
  };

  return (
    <Part title="Backup" search="menu.room-settings.backup">
      <Help>
        Download the whole room as one .zip file: every scene, token, character and image. Anyone can import it from the
        Home page as a new room, on this server or another.
      </Help>
      {soundBytes !== null ? (
        <TickBox label="Include sounds" search="menu.room-settings.backup.sounds" help={`Sounds add ${formatBytes(soundBytes)}.`} checked={withSounds} disabled={status.kind === "checking"} onChange={setWithSounds} />
      ) : null}
      <Line>
        <Act icon="download" search="menu.room-settings.backup.download" busy={status.kind === "checking"} busyWords="Checking" onClick={download}>
          Download a backup
        </Act>
      </Line>
      {status.kind === "refused" ? <ErrorText>{status.text}</ErrorText> : null}
      {status.kind === "started" ? (
        <Help>
          The download has started. Play can go on while it runs. At most 4 backups an hour: if it fails, wait a few
          minutes and try again.
        </Help>
      ) : null}
      <Help>
        The site imports backups up to {formatBytes(MAX_IMPORT_BYTES)}. The server owner can restore a bigger one with{" "}
        <code style={ADMIN_COMMAND_STYLE}>{ADMIN_IMPORT_COMMAND}</code>
      </Help>
    </Part>
  );
}

/**
 * What the room's sounds take, once the server says it offers sounds and
 * the room holds some, else null. Read once for the section.
 */
function useRoomSoundBytes(roomId: string): number | null {
  const [bytes, setBytes] = useState<number | null>(null);
  useEffect(() => {
    let live = true;
    Promise.all([api.getConfig(), api.roomStorage(roomId)]).then(
      ([config, storage]) => {
        if (live) setBytes(config.roomSound && storage.sounds > 0 ? storage.sounds : null);
      },
      // A read that fails leaves no choice, and the backup takes everything.
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [roomId]);
  return bytes;
}
