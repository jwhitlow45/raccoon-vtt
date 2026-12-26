import { hookPage } from "./testing/hooks.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { useState } from "react";
import { PRESS_AGAIN_MS } from "../lib/pressAgain.ts";
import { useNewsOnceRead } from "./useAnswers.ts";

test("a press answers a dialog's news only once it stood on the screen for half a second, and under the keyboard it only brings it up", () => {
  let blurred = 0;
  Object.assign(globalThis, { document: { activeElement: { blur: () => void blurred++ } } });
  const page = hookPage();
  const news = page.mount(() => {
    const [about, change] = useState("shared");
    return { ...useNewsOnceRead(about), change };
  });
  const { onNews } = news.now;
  const later = (ms: number) => news.now.answers(performance.now() + ms);
  assert.deepEqual([later(0), later(PRESS_AGAIN_MS)], [false, true]);

  onNews(false);
  assert.deepEqual([later(10_000), news.now.brings(), blurred], [false, true, 1], "nobody has read what the keyboard covers");
  onNews(true);
  assert.deepEqual([news.now.brings(), blurred, later(PRESS_AGAIN_MS / 2), later(PRESS_AGAIN_MS)], [false, 1, false, true]);

  const read = performance.now() + PRESS_AGAIN_MS;
  while (performance.now() < read - PRESS_AGAIN_MS + 5);
  news.now.change("shared, with another title");
  page.settle();
  assert.equal(news.now.answers(read), false, "the same words of another change are news again");
  assert.equal(news.now.onNews, onNews, "the dialog tells it only of a change");
});
