/**
 * Markup without the words and signs a control only holds room for, such as
 * the question a Remove may put (components/kinds/Press.tsx `data-kept`).
 * Nobody sees or hears them, and a test that reads a button's words would
 * find them twice.
 */
export function withoutKept(markup: string): string {
  const start = markup.search(/<span[^>]*data-kept=/);
  if (start < 0) return markup;
  let depth = 0;
  for (const tag of markup.slice(start).matchAll(/<(\/?)span[^>]*>/g)) {
    depth += tag[1] ? -1 : 1;
    if (depth === 0) return withoutKept(markup.slice(0, start) + markup.slice(start + tag.index + tag[0].length));
  }
  throw new Error("a kept part with no end");
}
