import type { Locator } from "playwright-core";

/** The words of an element's text that the page draws on two lines or more, for a name that may break only between its words. Words that a no-break space joins count as one. Its text is one text node. */
export function brokenWords(of: Locator): Promise<string[]> {
  return of.evaluate((el) => {
    type Node = object;
    type Range = { setStart(n: Node, at: number): void; setEnd(n: Node, at: number): void; getClientRects(): Iterable<{ top: number; width: number }> };
    const g = globalThis as unknown as { document: { createRange(): Range; createTreeWalker(root: Node, what: number): { nextNode(): { data: string } | null } } };
    const text = g.document.createTreeWalker(el as Node, 4).nextNode();
    return [...(text?.data ?? "").matchAll(/[\S\u00a0]+/g)].flatMap((word) => {
      const range = g.document.createRange();
      range.setStart(text!, word.index);
      range.setEnd(text!, word.index + word[0].length);
      const lines = new Set([...range.getClientRects()].filter((r) => r.width > 1).map((r) => Math.round(r.top)));
      return lines.size > 1 ? [word[0]] : [];
    });
  });
}
