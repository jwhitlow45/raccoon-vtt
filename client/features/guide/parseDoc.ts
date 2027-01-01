import { parseMarkdown, type Block } from "../../components/markdown.ts";
import { DOCS } from "./docs.ts";

/** Each doc's page by its file, for the links between docs. */
const PAGES: ReadonlyMap<string, string> = new Map(DOCS.map((d) => [d.file, d.path]));

/**
 * A doc's blocks without its own `# ` title, which its page shows as its
 * heading. Apart from docs.ts, so a page that only links to the docs loads
 * no parser.
 */
export function parseDoc(text: string): Block[] {
  return parseMarkdown(text.replace(/^# .*(?:\r?\n|$)/, ""), { guide: true, docs: PAGES });
}
