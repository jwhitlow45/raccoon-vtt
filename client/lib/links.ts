import { readPlayerFragment } from "#shared/playerLink.ts";
import { pastedLinks } from "./pastedLinks.ts";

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

/** One parameter of a fragment. What follows the secret's 43 characters is not its own, such as the `_` that closes Markdown's italics. */
const CLAIM = /^(dm|invite)=\s*([\w-]{43})?/;

/** An invite typed without its link. A longer word is no invite. */
const BARE_INVITE = /(?<![\w-])[\w-]{43}(?![\w-])/;

/**
 * The DM link or invite in a fragment, with or without its `#`. The secret
 * is null for one that was cut off in copying, which goes as far back as its
 * name alone. The names are read decoded, since an app on the way may escape
 * any letter of a link.
 */
function readClaim(fragment: string): { kind: "dm" | "invite"; secret: string | null } | null {
  for (const [name, value] of new URLSearchParams(fragment.replace(/^#/, ""))) {
    // Together again, for a link whose `=` was escaped too.
    const [, kind, secret = null] = CLAIM.exec(`${name}=${value}`) ?? [];
    if (kind === "dm" || kind === "invite") return { kind, secret };
  }
  return null;
}

/** Reads `#dm=` or `#invite=` from a location hash. Null for one that was cut off, as for none. */
export function parseFragment(hash: string): FragmentSecret | null {
  const claim = readClaim(hash);
  return claim?.secret ? { kind: claim.kind, secret: claim.secret } : null;
}

/** Whether a location hash is a DM link's or an invite's, whole or cut off. */
export function mentionsClaim(hash: string): boolean {
  return readClaim(hash) !== null;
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
 * is found inside whatever was copied along with it (pastedLinks.ts), and
 * with or without its https://. A bare DM key is not accepted, because the
 * server stores keys per room and needs the room from the link.
 */
export function parseClaimInput(input: string): ClaimInput | null {
  if (!input.includes("#") && !input.includes("/")) {
    const secret = BARE_INVITE.exec(input)?.[0];
    return secret ? { kind: "bareInvite", secret } : null;
  }
  let bare: ClaimInput | null = null;
  for (const { roomId, fragment } of pastedLinks(input)) {
    const found = parseFragment(fragment);
    if (!found) continue;
    if (roomId) return { ...found, roomId };
    if (found.kind === "invite") bare ??= { kind: "bareInvite", secret: found.secret };
  }
  return bare;
}

/**
 * Whether a pasted text has a DM link or an invite in it, whole or cut off.
 * One escaped from end to end can stand right behind a player link, where it
 * passes for the end of the password. A whole one is looked for there too,
 * or its secret would go to the server as a wrong password.
 */
export function pastedClaim(input: string): boolean {
  return pastedLinks(input).some(({ fragment }) => {
    const password = readPlayerFragment(fragment)?.password ?? "";
    return mentionsClaim(fragment) || pastedLinks(password).some((link) => parseFragment(link.fragment));
  });
}
