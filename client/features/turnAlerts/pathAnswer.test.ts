import assert from "node:assert/strict";
import { test } from "node:test";
import { answerWorkerPaths, isPathQuestion } from "./pathAnswer.ts";

/*
 * Every page's answer to the worker's question of which path it shows
 * (public/sw.js pathOf, LP65-CLICK-1), against a fake container.
 */

function container() {
  const listeners: ((event: { data: unknown; ports: { postMessage(data: unknown): void }[] }) => void)[] = [];
  const state = { started: 0 };
  const workers = {
    addEventListener: (type: string, fn: (typeof listeners)[number]) => {
      if (type === "message") listeners.push(fn);
    },
    startMessages: () => void state.started++,
  };
  const ask = (data: unknown) => {
    const answers: unknown[] = [];
    for (const fn of listeners) fn({ data, ports: [{ postMessage: (a) => void answers.push(a) }] });
    return answers;
  };
  return { workers, state, ask };
}

test("the worker's question is answered on its port with the path the window shows now, and its queue starts", () => {
  const c = container();
  let path = "/";
  answerWorkerPaths(c.workers as unknown as Parameters<typeof answerWorkerPaths>[0], () => path);
  assert.equal(c.state.started, 1);
  path = "/r/K7QH-1MX0";
  assert.deepEqual(c.ask({ t: "whichPath" }), [{ path: "/r/K7QH-1MX0" }]);
});

test("any other post goes unanswered, and a page without the container listens to nothing", () => {
  const c = container();
  answerWorkerPaths(c.workers as unknown as Parameters<typeof answerWorkerPaths>[0], () => "/");
  for (const data of [{ t: "turnAlertShown", room: "K7QH1MX0" }, "whichPath", null, { t: "whichpath" }]) assert.deepEqual(c.ask(data), [], JSON.stringify(data));
  assert.equal(isPathQuestion({ t: "whichPath" }), true);
  assert.doesNotThrow(() => answerWorkerPaths(null));
});
