/* Reads a component's tags from its source, for the tests that walk every file. */

/** From a tag's `<` to its `>`: braces and quotes inside it can hold one of their own. */
export function openingTag(text: string, at: number): string {
  let depth = 0;
  let quote = "";
  for (let i = at; i < text.length; i++) {
    const c = text[i]!;
    if (quote) {
      if (c === quote) quote = "";
    } else if (c === '"' || (depth > 0 && (c === "'" || c === "`"))) quote = c;
    else if (c === "{") depth++;
    else if (c === "}") depth--;
    else if (c === ">" && depth === 0) return text.slice(at, i + 1);
  }
  return text.slice(at);
}

/** The attributes a tag itself has, without what stands inside their braces. */
export function attributes(tag: string): string {
  let depth = 0;
  return [...tag].reduce((out, c) => {
    if (c === "}") depth--;
    const kept = depth === 0 ? out + c : out;
    if (c === "{") depth++;
    return kept;
  }, "");
}
