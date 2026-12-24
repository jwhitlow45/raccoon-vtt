import { useId, useState } from "react";
import { playerLink } from "#shared/playerLink.ts";
import { Act, Line, Part, Together } from "../../components/kinds/index.ts";
import { QrCode } from "../../components/QrCode.tsx";
import { useShareOrigin } from "../../lib/shareOrigin.ts";
import { formatRoomId } from "../../lib/roomId.ts";
import { theme } from "../../lib/theme.ts";
import { SecretLink } from "./controls.tsx";
import { absoluteLink } from "./invite.ts";

/**
 * The player link for the DM to hand out (design section 10.2), with copy,
 * share and a QR code for a table of phones. The link carries the password,
 * so there is no separate password to send. It stays one tap away for
 * someone who would rather type it.
 */
export function PlayerLinkShare(props: { roomId: string; password: string }) {
  const origin = useShareOrigin();
  const url = absoluteLink(playerLink(props.roomId, props.password), origin);
  return (
    <Part>
      <SecretLink value={url} label="Player link" noun="player" />
      <div style={{ display: "grid", justifyItems: "center", gap: theme.space(2) }}>
        <QrCode value={url} label="QR code of the player link" />
        <span style={{ fontSize: theme.font.small, color: theme.color.textMuted, textAlign: "center" }}>Players scan this with their phone camera to join.</span>
      </div>
      <ShowPassword roomId={props.roomId} password={props.password} />
    </Part>
  );
}

/** The room ID and password in plain text, folded until asked for. */
function ShowPassword(props: { roomId: string; password: string }) {
  const id = useId();
  const [open, setOpen] = useState(false);
  return (
    <Together>
      <Line>
        <Act
          quiet
          icon="locked"
          aria-expanded={open}
          aria-controls={id}
          faces={[
            { icon: "locked", words: "Show password" },
            { icon: "locked", words: "Hide password" },
          ]}
          onClick={() => setOpen(!open)}
        >
          {open ? "Hide password" : "Show password"}
        </Act>
      </Line>
      {open ? (
        <p id={id} style={{ margin: 0, fontSize: theme.font.body14, lineHeight: theme.leading.body }}>
          Room ID <strong style={{ fontFamily: theme.font.mono }}>{formatRoomId(props.roomId)}</strong>, password{" "}
          <strong style={{ fontFamily: theme.font.mono, overflowWrap: "anywhere" }}>{props.password}</strong>
        </p>
      ) : null}
    </Together>
  );
}
