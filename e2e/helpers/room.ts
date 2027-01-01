import assert from "node:assert/strict";
import type { BrowserContext, Page } from "playwright-core";
import { openPage } from "../harness.ts";

/**
 * What every browser test does to have a room: make it on Home, join it,
 * send its DM's cookie with a socket, and delete it. The files that test
 * these steps themselves take them one at a time instead.
 */

/** A room as Home made it. `shownId` is the room's code as the DM link shows it, and `dmKey` the link's secret. */
export type MadeRoom = { roomId: string; shownId: string; password: string; link: string; dmKey: string };

/** Makes a room on Home as its DM, called `yourName`, and enters it. `tap` presses by touch. */
export async function createRoom(page: Page, opts: { origin: string; roomName: string; yourName: string; tap?: boolean }): Promise<MadeRoom> {
  await openPage(page, `${opts.origin}/`);
  await page.getByLabel("Room name").fill(opts.roomName);
  await page.getByLabel("Your name").fill(opts.yourName);
  const password = await page.getByLabel("Player password").inputValue();
  const press = async (name: string) => {
    const button = page.getByRole("button", { name });
    await (opts.tap ? button.tap() : button.click());
  };
  await press("Create room");
  await page.getByRole("heading", { name: "Save your DM link" }).waitFor();
  const link = (await page.locator("code").first().textContent()) ?? "";
  const match = /\/r\/([0-9A-Z]{4}-[0-9A-Z]{4})#dm=(\S+)/.exec(link);
  assert.ok(match, `DM link looks wrong: ${link}`);
  await page.getByLabel("I saved my DM link").check();
  await press("Continue to the room");
  return { roomId: match[1]!.replace("-", ""), shownId: match[1]!, password, link, dmKey: match[2]! };
}

/** Joins a room with its password, without the page, and gives the new member's id. The context keeps the member's cookie. */
export async function joinRoom(context: BrowserContext, opts: { origin: string; roomId: string; password: string; name: string; color: string }): Promise<string> {
  const headers = { Origin: opts.origin, "content-type": "application/json" };
  const joined = await context.request.post(`${opts.origin}/api/rooms/${opts.roomId}/join`, { headers, data: { password: opts.password } });
  assert.ok(joined.ok(), `joining answered ${joined.status()}`);
  const { ticket } = (await joined.json()) as { ticket: string };
  const done = await context.request.post(`${opts.origin}/api/rooms/${opts.roomId}/join/complete`, { headers, data: { ticket, name: opts.name, color: opts.color } });
  assert.ok(done.ok(), `completing the join answered ${done.status()}`);
  return ((await done.json()) as { member: { id: string } }).member.id;
}

/** The context's cookies for `origin`, as a request header's value. */
export async function cookieOf(context: BrowserContext, origin: string): Promise<string> {
  return (await context.cookies(origin)).map((c) => `${c.name}=${c.value}`).join("; ");
}

/** Deletes a file's room, for its `after`: a failure is logged and never thrown, so the browser and the server still close. */
export async function deleteRoom(context: BrowserContext, origin: string, room: { roomId: string; roomName: string }): Promise<void> {
  try {
    const res = await context.request.delete(`${origin}/api/rooms/${room.roomId}`, { headers: { Origin: origin }, data: { name: room.roomName } });
    if (!res.ok()) console.error(`Deleting room ${room.roomId} answered ${res.status()}`);
  } catch (err) {
    console.error(`Deleting room ${room.roomId} failed`, err);
  }
}

/** A creature at full HP with `hp`, and nothing else to its name. `over` gives each field a test reads. */
export function creature(hp: number, over: Record<string, unknown> = {}) {
  return {
    hp: { cur: hp, max: hp, temp: 0 },
    life: "alive" as const,
    ac: 10,
    speeds: { walk: 30 },
    initBonus: 0,
    passivePerception: 10,
    senses: "",
    effects: [],
    deathSaves: { ok: 0, fail: 0 },
    notes: "",
    dmNotes: "",
    ...over,
  };
}
