import type { BrowserContext, Page } from "playwright-core";

const MARK = "e2e.opensAnew";
const marked = new WeakSet<Page>();

/**
 * Has the page's next load open the room as a new tab does. Without it a
 * page that loads a room again comes back to where it was
 * (client/lib/place.ts): the map's place, the panel and the selection. The
 * page writes that as it goes, so only the next one can drop it, before the
 * app reads it.
 */
export async function opensAnew(page: Page): Promise<void> {
  if (!marked.has(page)) {
    marked.add(page);
    await page.addInitScript((mark) => {
      try {
        if (sessionStorage.getItem(mark) === null) return;
        for (const key of Object.keys(sessionStorage)) if (key === mark || key.startsWith("rvtt.place.")) sessionStorage.removeItem(key);
      } catch {
        // A blank page or a frame of its own has no storage.
      }
    }, MARK);
  }
  await page.evaluate((mark) => sessionStorage.setItem(mark, "1"), MARK);
}

/**
 * Has every address a test goes to open its room as a new tab does, as most
 * files open one room again and again in one tab and start each step from
 * there. A reload and a step back still come back to where the page was.
 */
export async function addressOpensAnew(context: BrowserContext): Promise<void> {
  await context.addInitScript(() => {
    const [load] = performance.getEntriesByType("navigation") as unknown as { type: string }[];
    if (load?.type !== "navigate") return;
    try {
      for (const key of Object.keys(sessionStorage)) if (key.startsWith("rvtt.place.")) sessionStorage.removeItem(key);
    } catch {
      // A blank page or a frame of its own has no storage.
    }
  });
}
