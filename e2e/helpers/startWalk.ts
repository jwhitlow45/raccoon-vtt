import assert from "node:assert/strict";
import type { Locator, Page } from "playwright-core";
import type { StartDoc } from "../../client/features/guide/docs.ts";
import { NAMED, type NamedWord } from "../../client/features/guide/startWords.testutil.ts";
import { waitFor } from "../harness.ts";

/**
 * A reader of the DM quick start or the player guide, who finds each control
 * as the page names it and no other way (docs/dm-quick-start.md,
 * docs/player-guide.md). Each step starts from what the last one left on the
 * screen, so a page that skips a step, or names a button the screen does not
 * show at this size, fails here. The names and how each icon is described
 * are startWords.testutil.ts's.
 */

const CONTROLS = 'button, a[href], label, [role="menuitem"], [role="menuitemcheckbox"], [role="menuitemradio"], [role="option"], [role="tab"], input[type="file"]';

type El = {
  innerText: string;
  getAttribute(name: string): string | null;
  setAttribute(name: string, value: string): void;
  contains(other: unknown): boolean;
  scrollIntoView(options: { block: string }): void;
  getBoundingClientRect(): { x: number; y: number; width: number; height: number };
};
type Win = { innerWidth: number; innerHeight: number; document: { elementFromPoint(x: number, y: number): El | null }; getComputedStyle(el: El): { visibility: string } };

/** Marks the control a name found, so the press lands on that very one while the page around it changes. */
const MARK = "data-start-walk";

export class Reader {
  readonly page: Page;
  readonly doc: StartDoc;
  private readonly touch: boolean;
  private marks = 0;

  constructor(page: Page, doc: StartDoc, touch: boolean) {
    this.page = page;
    this.doc = doc;
    this.touch = touch;
  }

  async tap(target: Locator): Promise<void> {
    await (this.touch ? target.tap() : target.click());
  }

  private rows(says: string): readonly NamedWord[] {
    const rows = NAMED.filter((w) => w.doc === this.doc && w.says === says);
    assert.ok(rows.length > 0, `the page names no "${says}"`);
    return rows;
  }

  /** Looks once for a control the page calls `says` where a person can reach it, and marks it: one that draws the words, else one that only says them. */
  private async look(says: string, within: Page | Locator): Promise<{ how: "drawn" | "said"; control: Locator } | null> {
    const names = this.rows(says).map((w) => `^${(w.as ?? w.says).replace(/[\\^$.*+?()[\]|]/g, "\\$&").replaceAll("{}", ".+")}`);
    const mark = String(++this.marks);
    const how = await within.locator(CONTROLS).evaluateAll((nodes, { names, attribute, mark }): "drawn" | "said" | null => {
      const win = globalThis as unknown as Win;
      const matches = (end: string, text: string) => names.some((n) => new RegExp(n + end).test(text.replace(/\s+/g, " ").trim()));
      const inReach = (el: El) => {
        const at = () => {
          const box = el.getBoundingClientRect();
          const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
          const top = box.width > 1 && box.height > 1 && x >= 0 && y >= 0 && x < win.innerWidth && y < win.innerHeight ? win.document.elementFromPoint(x, y) : null;
          return top !== null && (el.contains(top) || top.contains(el));
        };
        if (win.getComputedStyle(el).visibility !== "visible") return false;
        if (at()) return true;
        el.scrollIntoView({ block: "center" });
        return at();
      };
      const els = nodes as unknown as El[];
      const drawn = els.find((el) => el.innerText.split("\n").some((line) => matches("$", line)) && inReach(el));
      // An icon's name may say more than its words would: "Fit the map to the screen".
      const found = drawn ?? els.find((el) => matches("\\b", el.getAttribute("aria-label") ?? "") && inReach(el));
      found?.setAttribute(attribute, mark);
      return drawn ? "drawn" : found ? "said" : null;
    }, { names, attribute: MARK, mark });
    return how && { how, control: this.page.locator(`[${MARK}="${mark}"]`) };
  }

  /** The control the page calls `says`, in `within` or anywhere a person can reach. */
  async find(says: string, within: Page | Locator = this.page): Promise<Locator> {
    const found = await waitFor(`"${says}" on the screen`, () => this.look(says, within));
    assert.ok(found.how === "drawn" || this.rows(says).some((w) => w.icon !== undefined), `"${says}" is an icon here, and the page does not say what it looks like`);
    return found.control;
  }

  async press(says: string, within?: Page | Locator): Promise<void> {
    await this.tap(await this.find(says, within));
  }

  /** Whether a control draws the page's name for it now, for an "if" of the page's. */
  async shows(says: string, within: Page | Locator = this.page): Promise<boolean> {
    return (await this.look(says, within))?.how === "drawn";
  }

  /** Types into the field under a name the page gives. */
  async type(says: string, text: string, within: Page | Locator = this.page): Promise<void> {
    await within.getByText(says, { exact: true }).filter({ visible: true }).first().waitFor();
    await within.getByLabel(says, { exact: true }).and(this.page.locator("input, textarea")).first().fill(text);
  }

  /** "If the toolbar has a Panels button, press it to see them. Otherwise they are the tabs beside the map, with the rest under More." */
  async open(panel: string): Promise<void> {
    const list = this.page.getByRole("region", { name: "Panels", exact: true });
    const button = this.page.getByRole("navigation", { name: "Tools" }).getByRole("button", { name: /^Panels/ });
    const tabs = this.page.getByRole("tablist", { name: "Panels" });
    if (await button.isVisible()) {
      await this.press("Panels");
      // Over an open panel the button closes that one first.
      if (!(await list.isVisible()) && !(await tabs.isVisible())) await this.press("Panels");
      if (await list.isVisible()) return this.press(panel, list);
    }
    const tab = tabs.getByRole("tab").filter({ hasText: new RegExp(`^${panel}$`) });
    if (await tab.isVisible()) return this.tap(tab);
    // More takes the open panel's name once one of its own is open.
    await this.tap(tabs.getByRole("tab").last());
    await this.press(panel, this.page.getByRole("menu"));
  }

  /** "Close it if it covers the map", with the X at its top. */
  async closeIfOver(panel: string): Promise<void> {
    const close = this.page.locator("dialog").getByRole("button", { name: `Close ${panel}`, exact: true });
    if (await close.isVisible()) await this.tap(close);
  }

  /** The card of whoever's turn it is, over the map: "If it shows as one line, press it to open it." */
  async openCard(): Promise<Locator> {
    const card = this.page.locator('[data-alert="turn"]');
    await card.waitFor();
    if ((await card.getAttribute("data-turn-folded")) !== null) await this.tap(card.getByRole("button").first());
    await waitFor("the card opened", async () => ((await card.getAttribute("data-turn-folded")) === null ? true : null));
    return card;
  }
}
