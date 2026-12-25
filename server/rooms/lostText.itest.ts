import assert from "node:assert/strict";
import { after, afterEach, before, describe, test } from "node:test";
import WebSocket from "ws";
import type { ClientOp } from "#shared/protocol.ts";
import { actor } from "#shared/testutil.ts";
import { startEngine, type Engine } from "./testing.ts";

/**
 * Two windows that write the same note, each with the page's own store and
 * socket, against the whole server: a save on its way while the other's
 * arrives, one made with no connection, and a page loaded again before its
 * save went out.
 */

const START = "one\ntwo\nthree";
const NAME = "Card notes of Bree";

/** client/features/edits/pageTesting.ts, as far as this test uses it. The server's type check reads no browser code. */
type Device = { items: Map<string, string>; getItem(key: string): string | null };
type Page = {
  characterId: string;
  newId(): string;
  open(device: Device): Promise<Page>;
  hold(): void;
  letGo(): void;
  offline(): Promise<void>;
  online(): Promise<void>;
  dispatch(op: ClientOp): boolean;
  notes(): string | null;
  save(mine: string): void;
  settle(choice: "mine" | "theirs" | "both" | "discard"): void;
  undo(): Promise<void>;
  settled(): Promise<void>;
  unsaved(): { parts: object }[];
  says(): string[];
  close(): void;
};
const { Device, Page, until } = (await import(new URL("../../client/features/edits/pageTesting.ts", import.meta.url).href)) as {
  Device: new () => Device;
  Page: new (of: { url: string; roomId: string; connect(url: string): WebSocket }) => Page;
  until(what: string, holds: () => boolean): Promise<void>;
};

describe("two windows that write one note, against the server", () => {
  let t: Engine;
  before(async () => {
    t = await startEngine();
  });
  after(() => t.close());
  let pages: Page[] = [];
  afterEach(() => {
    for (const p of pages) p.close();
    pages = [];
  });

  async function table() {
    const client = t.client();
    const { roomId } = await client.createRoom("Lost text");
    let characterId = "";
    const open = async (device = new Device()) => {
      const page = new Page({
        url: `${t.url}/ws?room=${roomId}`,
        roomId,
        connect: (url) => new WebSocket(url, { headers: { origin: t.config.publicOrigin, cookie: client.cookieHeader(), "cf-connecting-ip": client.ip } }),
      });
      page.characterId = characterId;
      pages.push(page);
      return await page.open(device);
    };
    const [a, b] = [await open(), await open()];
    characterId = a.characterId = b.characterId = a.newId();
    assert.ok(a.dispatch({ t: "character.create", character: { id: characterId, name: "Bree", ownerIds: [], size: "medium", defaultImage: { icon: "lorc/wolf-head", color: "#336699" }, actor: actor({ notes: START }) } } as never));
    await a.settled();
    await until("both hold the character", () => a.notes() === START && b.notes() === START);
    return { a, b, open };
  }

  test("a save on its way while the other arrives is joined where they touch different paragraphs", async () => {
    const { a, b } = await table();
    a.hold();
    a.save("one\ntwo\nthree, from a");
    b.save("one, from b\ntwo\nthree");
    await b.settled();
    a.letGo();
    await a.settled();
    await until("both see it", () => a.notes() === b.notes());
    assert.equal(b.notes(), "one, from b\ntwo\nthree, from a");
    assert.deepEqual(a.says(), [`${NAME} had changed meanwhile. Both changes are saved.`]);
    assert.deepEqual([a.unsaved().length, b.unsaved().length], [0, 0]);
  });

  test("and replaces nothing where they touch the same one, until its writer chooses", async () => {
    const { a, b } = await table();
    a.hold();
    a.save("one\nfrom a\nthree");
    b.save("one\nfrom b\nthree");
    await b.settled();
    a.letGo();
    await a.settled();
    assert.equal(a.notes(), "one\nfrom b\nthree");
    assert.deepEqual(a.unsaved()[0]?.parts, { "actor.notes": { base: START, mine: "one\nfrom a\nthree" } });
    a.settle("both");
    await a.settled();
    await until("the other window has it", () => b.notes() === "one\nfrom b\nthree\n\none\nfrom a\nthree");
    assert.equal(a.unsaved().length, 0);
  });

  test("two saves of one window in a row both go through, the second before the first is answered", async () => {
    const { a, b } = await table();
    a.save("one");
    a.save("one more");
    await a.settled();
    await until("the other window has it", () => b.notes() === "one more");
    assert.deepEqual(a.says(), []);
  });

  test("a save made with no connection goes out as it comes back, or is asked about where the other wrote the same", async () => {
    const { a, b } = await table();
    await a.offline();
    a.save("one\ntwo\nthree, from a");
    b.save("one, from b\ntwo\nthree");
    await b.settled();
    await a.online();
    await a.settled();
    await until("both see it", () => b.notes() === "one, from b\ntwo\nthree, from a");

    await a.offline();
    a.save("mine\ntwo\nthree, from a");
    b.save("theirs\ntwo\nthree, from a");
    await b.settled();
    await a.online();
    await a.settled();
    assert.equal(b.notes(), "theirs\ntwo\nthree, from a");
    assert.equal(a.unsaved().length, 1);
  });

  test("a page closed before its save went out offers it as the page is loaded again", async () => {
    const { b, open } = await table();
    const device = new Device();
    const first = await open(device);
    await first.offline();
    first.save("one\ntwo\nthree, from a");
    first.close();
    pages = pages.filter((p) => p !== first);
    // Old enough that no other window can still be sending it.
    device.items.set("edits", JSON.stringify(JSON.parse(device.getItem("edits")!).map((e: { at: number }) => ({ ...e, at: e.at - 60_000 }))));
    const again = await open(device);
    assert.deepEqual(again.says(), [`Not saved: ${NAME}. Your version is still here.`]);
    assert.equal(b.notes(), START);
    again.settle("mine");
    await again.settled();
    await until("the other window has it", () => b.notes() === "one\ntwo\nthree, from a");
    assert.equal(device.items.size, 0);
  });

  test("Undo gives back what each save replaced, one save at a time", async () => {
    const { a, b } = await table();
    a.hold();
    a.save("one\ntwo\nthree, from a");
    b.save("one, from b\ntwo\nthree");
    await b.settled();
    a.letGo();
    await a.settled();
    await a.undo();
    await until("the joined save is taken back alone", () => a.notes() === "one, from b\ntwo\nthree" && b.notes() === a.notes());
    await b.undo();
    await until("and then the other's", () => a.notes() === START && b.notes() === START);
  });
});
