import { parseRoomSegment } from "./roomId.ts";

/**
 * DM links and device invites (design section 10.2).
 *
 * A DM link is `/r/<roomId>#dm=<key>` and an invite link is
 * `/r/<roomId>#invite=<token>`. The secret travels in the fragment because a
 * fragment never reaches the server in a request line, a Referer or a log.
 * Both secrets are 32 random bytes as base64url, 43 characters.
 */
export type FragmentSecret = { kind: "dm" | "invite"; secret: string };

export type ClaimInput =
  | { kind: "dm" | "invite"; roomId: string; secret: string }
  /** An invite token typed without its link. The server finds the room from the token. */
  | { kind: "bareInvite"; secret: string };

/** Lenient on length above the 43 characters, so a longer key of the future still parses. A shorter one was cut off in copying. Only the server decides validity. */
const SECRET = /^[A-Za-z0-9_-]{43,128}$/;

/**
 * A DM link or an invite wherever it stands in a pasted text: the room's
 * path when it has one, then the fragment. The key ends at the first
 * character no key has, so the bracket, quote or full stop after a link in
 * a message is not part of it.
 */
const CLAIM_LINK = /(?:\/r\/([^\s/?#]+)\/?(?:\?[^\s#]*)?)?#(?:[^\s#]*&)?(dm|invite)=([\w%-]+)/g;

function cleanSecret(raw: string): string | null {
  const secret = raw.trim().replace(/=+$/, "");
  return SECRET.test(secret) ? secret : null;
}

/** Reads `#dm=` or `#invite=` from a location hash. */
export function parseFragment(hash: string): FragmentSecret | null {
  const params = new URLSearchParams(hash.replace(/^#/, ""));
  for (const kind of ["dm", "invite"] as const) {
    const raw = params.get(kind);
    if (raw === null) continue;
    const secret = cleanSecret(raw);
    return secret ? { kind, secret } : null;
  }
  return null;
}

/** A DM link or an invite opened here, which its room's claim page holds. */
export type ClaimTarget = { roomId: string; fragment: FragmentSecret };

/**
 * The claim to hold at an address: `roomId` is the room it shows, null for
 * any page that is not a room. A new link takes the place of the one held.
 * The one held stays while its room shows, since the claim page takes the
 * secret out of the address and is still open. It goes with any other page,
 * so after Back the room opens as it would without the link, and the secret
 * is not sent again. Forward still works: that address has its own fragment.
 */
export function heldClaim(held: ClaimTarget | null, roomId: string | null, fragment: FragmentSecret | null): ClaimTarget | null {
  if (roomId === null) return null;
  const same = held?.roomId === roomId;
  if (fragment && !(same && held.fragment.secret === fragment.secret)) return { roomId, fragment };
  return same ? held : null;
}

/**
 * What a DM pastes: a full link (from any origin, since only its path and
 * fragment matter), a path with a fragment, or a bare invite token. A link
 * is found inside whatever was copied along with it, such as the message it
 * came in or the player link under it, and with or without its https://. A
 * bare DM key is not accepted, because the server stores keys per room and
 * needs the room from the link.
 */
export function parseClaimInput(input: string): ClaimInput | null {
  const text = input.trim();
  if (!text.includes("#") && !text.includes("/")) {
    const secret = cleanSecret(text.replace(/^invite=/, ""));
    return secret ? { kind: "bareInvite", secret } : null;
  }
  let bare: ClaimInput | null = null;
  for (const [, room, kind, raw] of text.matchAll(CLAIM_LINK)) {
    const fragment = parseFragment(`#${kind}=${raw}`);
    if (!fragment) continue;
    const roomId = room === undefined ? null : parseRoomSegment(room);
    if (roomId) return { kind: fragment.kind, roomId, secret: fragment.secret };
    if (fragment.kind === "invite") bare ??= { kind: "bareInvite", secret: fragment.secret };
  }
  return bare;
}

/** Whether a location hash or a pasted text has a DM link's or an invite's fragment, whole or not. One the readers above get nothing from was cut off in copying. */
export function mentionsClaim(text: string): boolean {
  return /#(?:[^\s#]*&)?(?:dm|invite)=/.test(text);
}
