/**
 * Which build of the client a page or a server has: the file name of the
 * page's entry script, such as "index-Bt3UaMHt.js". Its hash moves with
 * every chunk, style, worker and data file of the build, since the entry
 * names each of them or names one that does, styles alone and one chunk
 * alone included. It stays when only the server's code changes. A change of
 * index.html alone, such as its meta tags or icons, does not move it
 * either: no open page reloads for that, which nobody there would notice,
 * and each has it from its next load on. It tells nothing new about a
 * server, since every page's HTML names it.
 */
export const PAGE_SCRIPT = /^[\w-]{1,100}\.js$/;

/** The build an entry script's path names. Null for any other path, such as the sources a development server serves. */
export function pageScript(path: string): string | null {
  const folder = "/assets/";
  const name = path.startsWith(folder) ? path.slice(folder.length) : "";
  return PAGE_SCRIPT.test(name) ? name : null;
}
