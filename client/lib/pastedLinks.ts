import { parseRoomSegment } from "./roomId.ts";

/**
 * The links in a pasted text, which is seldom only the link: a message, a
 * bracket, a Markdown mark or a second link comes along. Every field that
 * takes a link reads it from here, and then reads the fragment as it would
 * from the address bar, so pasting a link and opening it cannot differ.
 */
export type PastedLink = {
  /** Null for a fragment with no room in front of it, or one whose room ID cannot be read. */
  roomId: string | null;
  /** Without its `#`, and `""` for a link that has none. */
  fragment: string;
};

/**
 * A room's path with its fragment, a fragment alone, or a room's path alone.
 * The fragment ends at a space, a `#`, a closing bracket or a quote, none of
 * which the app writes into a link unescaped (shared/playerLink.ts), and at
 * the next link where nothing stands between the two.
 */
const LINK = /(?:\/r\/([A-Za-z0-9%-]+)\/?(?:\?[^\s#/]*)?)?#((?:(?!https?:\/\/|\/r\/)[^\s#<>"`)\]}])*)|\/r\/([A-Za-z0-9%-]+)/g;

/** Marks that belong to the text when a link ends in them: punctuation but for the four a link can end in, Markdown's marks and invisible characters. */
const CLOSING = /(?![%&_-])\p{P}|[~|]|\p{Cf}/u;

/**
 * A fragment without the marks that close the text around it. An underscore
 * can end a password, so it goes only where one opened the word the link is
 * in, as in Markdown's _italics_.
 */
function withoutClosing(fragment: string, opened: number): string {
  let end = fragment.length;
  for (; end > 0; end--) {
    const last = fragment[end - 1]!;
    if (last === "_" && opened > 0) opened--;
    else if (!CLOSING.test(last)) break;
  }
  return fragment.slice(0, end);
}

export function pastedLinks(text: string): PastedLink[] {
  return text.split(/\s+/).flatMap((word) => {
    const opened = /^[^\p{L}\p{N}/]*/u.exec(word)![0].split("_").length - 1;
    return Array.from(word.matchAll(LINK), ([, room, fragment = "", alone]) => {
      const segment = room ?? alone;
      return { roomId: segment === undefined ? null : parseRoomSegment(segment), fragment: withoutClosing(fragment, opened) };
    });
  });
}
