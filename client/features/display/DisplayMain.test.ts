import "../../components/testing/register.ts";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, test } from "node:test";

const { DisplayMain } = await import("./DisplayMain.tsx");

describe("the table display's main landmark", () => {
  test("is one main with no style, so it draws no box", () => {
    assert.equal(renderToStaticMarkup(createElement(DisplayMain, null, createElement("p", null, "map"))), "<main><p>map</p></main>");
  });

  test("holds the display's map, and is the only main its page draws", () => {
    const source = readFileSync(new URL("./DisplayRoom.tsx", import.meta.url), "utf8");
    assert.equal(source.match(/<DisplayMain>/g)?.length, 1, "one landmark");
    assert.equal(source.includes("<main"), false, "no other main in the file");
    const inside = source.slice(source.indexOf("<DisplayMain>"), source.indexOf("</DisplayMain>"));
    assert.ok(inside.includes("<MapStage") && inside.includes("<TopPills>") && inside.includes("<DisplayMenu"), "the map, the pills over it and the menu");
  });
});
