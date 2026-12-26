import { page, PageEvent, place, settled } from "../../components/testing/dom.ts";
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { BONUS_WORDS, parseBonus, TYPE_BONUS } from "../rolls/card.ts";

const { createElement } = await import("react");
const { createRoot } = await import("react-dom/client");
const { renderToStaticMarkup } = await import("react-dom/server");
const { BonusForm } = await import("./BonusPopover.tsx");

type FormProps = Parameters<typeof BonusForm>[0];

function form(text: string, more: { blocked?: string; override?: FormProps["ask"]["override"]; finish?: () => boolean; drop?: () => void; still?: () => boolean; onRoll?: FormProps["onRoll"] } = {}): FormProps {
  return { ask: { text, typed: parseBonus(text), setText() {}, override: more.override, finish: more.finish ?? (() => true), drop: more.drop ?? (() => {}) }, name: "Dexterity save", blocked: more.blocked ?? null, still: more.still ?? (() => true), onRoll: more.onRoll ?? (() => {}) };
}
const draw = (props: FormProps) => renderToStaticMarkup(createElement(BonusForm, props));
const button = (html: string) => /<button[^>]*>.*?<\/button>/.exec(html)?.[0] ?? "";

describe("the bonus of one roll", () => {
  test("its field is named for the roll and takes a minus on a phone's keyboard", () => {
    const field = /<input[^>]*>/.exec(draw(form("")))?.[0] ?? "";
    assert.match(field, /aria-label="Bonus for Dexterity save"/);
    assert.match(field, /data-number=""/);
    assert.doesNotMatch(field, /inputMode|inputmode/, "a number pad has no minus");
    assert.match(field, /maxLength="3"/);
    assert.match(field, /enterKeyHint="done"/);
  });

  test("Roll says what it rolls once the bonus reads, and until then why it waits", () => {
    const empty = draw(form(""));
    assert.match(button(empty), /aria-disabled="true"/);
    assert.match(button(empty), />Roll</);
    assert.ok(empty.includes(TYPE_BONUS));
    for (const [typed, words] of [["+3", "Roll d20+3"], ["3", "Roll d20+3"], ["-1", "Roll d20-1"], ["−1", "Roll d20-1"], ["0", "Roll d20+0"]] as const) {
      const html = draw(form(typed));
      assert.ok(button(html).includes(words), `${typed} reads ${words}`);
      assert.doesNotMatch(button(html), /aria-disabled/);
    }
    const wrong = draw(form("+99"));
    assert.match(button(wrong), /aria-disabled="true"/);
    assert.match(wrong, new RegExp(`role="alert"[^>]*>${BONUS_WORDS.replace(/[.+()]/g, "\\$&")}`));
  });

  test("with rolls blocked it says why and rolls nothing", () => {
    const html = draw(form("+3", { blocked: "Rolling needs a connection." }));
    assert.match(button(html), /aria-disabled="true"/);
    assert.ok(html.includes("Rolling needs a connection."));
  });

  test("one opening sends one roll, with the choice it was opened with", async () => {
    const at = place();
    const root = createRoot(at.root as never);
    const rolls: unknown[] = [];
    let open = true;
    const finish = () => {
      const was = open;
      open = false;
      return was;
    };
    root.render(createElement(BonusForm, form("+3", { override: "adv", finish, onRoll: (bonus, override) => rolls.push([bonus, override]) })));
    await settled();
    try {
      const box = page.body.querySelectorAll("form")[0]!;
      const submit = () => box.dispatchEvent(new PageEvent("submit", { bubbles: true, cancelable: true }) as never);
      submit();
      submit();
      assert.deepEqual(rolls, [[3, "adv"]]);
    } finally {
      root.unmount();
      await settled();
      at.remove();
    }
  });
});
