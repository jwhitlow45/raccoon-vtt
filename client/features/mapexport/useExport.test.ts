import "../../components/testing/register.ts";
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { useState } from "react";
import type { Made } from "./made.tsx";

const { hookPage } = await import("../../components/testing/hooks.ts");
const { useExportRun } = await import("./useExport.ts");

const { createObjectURL, revokeObjectURL } = URL;
afterEach(() => void Object.assign(URL, { createObjectURL, revokeObjectURL }));

/** An export's form with its version picked, whose file the test finishes by hand. */
function exporting() {
  const urls = { made: 0, freed: 0 };
  Object.assign(URL, { createObjectURL: () => `blob:${(urls.made += 1)}`, revokeObjectURL: () => void (urls.freed += 1) });
  const page = hookPage();
  let finish = () => {};
  let pick = (_view: string) => {};
  const form = page.mount(() => {
    const [view, setView] = useState("dm");
    pick = setView;
    return useExportRun([view], "It failed.", () => new Promise<Omit<Made, "url" | "share">>((done) => (finish = () => done({ file: new File(["map"], `${view}.png`), width: 70, height: 70, pxPerCell: 70, notes: [] }))));
  });
  const answered = async () => {
    for (let i = 0; i < 5; i++) await Promise.resolve();
    page.settle();
  };
  return {
    urls,
    form,
    answered,
    start: async () => {
      void form.now.start();
      await answered();
      assert.equal(form.now.status.kind, "busy");
    },
    finish: () => finish(),
    pick: (view: string) => {
      pick(view);
      page.settle();
    },
  };
}

test("a file that is done at the moment another version is picked, or the form closes, is dropped", async () => {
  for (const overtake of ["version", "close"] as const) {
    const { urls, form, answered, start, finish, pick } = exporting();
    await start();
    finish();
    if (overtake === "version") pick("player");
    else form.unmount();
    await answered();
    assert.deepEqual(urls, { made: 0, freed: 0 }, overtake);
    if (overtake === "version") assert.equal(form.now.status.kind, "idle");
  }
});

test("a file that nothing overtook is offered", async () => {
  const { urls, form, answered, start, finish } = exporting();
  await start();
  finish();
  await answered();
  assert.equal(form.now.status.kind, "made");
  assert.deepEqual(urls, { made: 1, freed: 0 });
});
