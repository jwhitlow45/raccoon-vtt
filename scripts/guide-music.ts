/**
 * The DM guide's pictures of music and sound (docs/dm-guide.md, "Music and
 * sound", docs/design/design-v1-sound-layout.md):
 *
 * - sound-panel.webp: the Sound panel's Now playing while a playlist and
 *   two background sounds play.
 * - sound-library.webp: its Library view.
 * - volume.webp: the speaker in the top bar pressed, its levels under it.
 * - music-maker.webp: the playlist maker's pop-up on a computer.
 * - music-up-next.webp: Up next on a phone with a track's More menu open.
 * - screen-phone.webp: the phone's Panels list.
 *
 * The room is a tavern with Thorn and Bree in it and a clock running. Its
 * library holds 22 tracks of silence in three playlists, two background
 * sounds and two effects. Tavern night plays from its third track, a
 * minute and a half in, with the rain and the crowd under it. Run as
 * scripts/guideRoom.ts says.
 */
import { framesFor, silentFrames } from "../shared/audio/mp3Testutil.ts";
import { uuidv7 } from "../shared/ids.ts";
import { guideRoom, openPanel, PHONE, picture, reload, scrollToTop, tavern } from "./guideRoom.ts";

const PLAYLISTS: Record<string, string[]> = {
  "Tavern night": [
    "The Prancing Pony",
    "Fireside tales",
    "Last orders",
    "The bard's lament",
    "Candlelit cellar",
    "Rainy evening",
    "Dice and ale",
    "A quiet corner",
    "Songs of the north",
    "The innkeeper's daughter",
    "Lanterns in the window",
    "Closing time",
  ],
  Battle: ["Goblin ambush", "Steel and fire", "The dragon wakes", "Last stand", "Victory"],
  Travel: ["Road to Phandalin", "Morning on the road", "Mountain pass", "Harbor at dusk", "Forest of whispers"],
};
/** Lengths from two to four minutes, so the library's minutes read like a real one's. */
const LENGTHS = [128_000, 151_000, 174_000, 196_000, 214_000, 238_000];

process.env.ROOM_SOUND = "1";
await guideRoom("music", {}, async (room) => {
  const { dm, dmContext, dmOn, ops, origin, roomId } = room;
  await tavern(room);
  // A clock, so the top bar's chip shows the date, as a DM's room does in play.
  await ops.send({ t: "clock.start", id: uuidv7(), at: 2 * 86_400 + 20 * 3_600, shown: true, calendar: { kind: "days" } });

  const upload = async (ms: number): Promise<{ id: string; ms: number }> => {
    const res = await dmContext.request.put(`${origin}/api/rooms/${roomId}/assets?kind=sound`, { headers: { Origin: origin, "content-type": "audio/mpeg" }, data: Buffer.from(silentFrames(framesFor(ms), { kbps: 64 })) });
    if (!res.ok()) throw new Error(`the upload answered ${res.status()}`);
    return { id: ((await res.json()) as { id: string }).id, ms };
  };
  const files: { id: string; ms: number }[] = [];
  for (const ms of LENGTHS) files.push(await upload(ms));
  const sound = async (name: string, use: "music" | "loop" | "effect", file: { id: string; ms: number }): Promise<string> => {
    const id = uuidv7();
    await ops.send({ t: "sound.create", id, assetId: file.id, name, use, ms: file.ms });
    return id;
  };
  const playlists: Record<string, { id: string; sounds: string[] }> = {};
  let n = 0;
  for (const [name, tracks] of Object.entries(PLAYLISTS)) {
    const sounds: string[] = [];
    for (const track of tracks) sounds.push(await sound(track, "music", files[n++ % files.length]!));
    const id = uuidv7();
    await ops.send({ t: "playlist.create", id, name, sounds, repeat: "all", fade: 5 });
    playlists[name] = { id, sounds };
  }
  const rain = await sound("Rain on the windows", "loop", await upload(8_000));
  const crowd = await sound("Tavern crowd", "loop", await upload(8_000));
  const effect = await upload(1_000);
  await sound("Door slam", "effect", effect);
  await sound("Thunder", "effect", effect);

  // Tavern night from its third track, a minute and a half in, with the rain and the crowd under it.
  const night = playlists["Tavern night"]!;
  const run = uuidv7();
  await ops.send({ t: "music.play", run, playlistId: night.id, order: night.sounds, index: 2, repeat: "all", fade: 5 });
  await ops.send({ t: "music.jump", run: uuidv7(), from: run, soundId: night.sounds[2]!, ms: 90_000, on: night.sounds[2]! });
  for (const soundId of [rain, crowd]) await ops.send({ t: "loop.start", id: uuidv7(), soundId, volume: 70 });

  await reload(dm);
  const panel = await openPanel(dm, "Sound");
  await panel.locator("[data-music-track]").waitFor();
  await picture(dm, "sound-panel");

  await dm.locator("header [data-volume-button]").click();
  await dm.getByRole("switch", { name: "Ping sound" }).waitFor();
  await dm.mouse.move(5, 790);
  await picture(dm, "volume");
  await dm.keyboard.press("Escape");

  // Library, the panel's second view: the search, the sort, three playlists with Tavern night playing, and the tracks.
  await panel.getByRole("tablist", { name: "Sound", exact: true }).getByRole("tab", { name: "Library", exact: true }).click();
  const library = panel.locator("[data-music-library]");
  await library.waitFor();
  await picture(dm, "sound-library");

  // The maker on Tavern night: its settings, its tracks in order, and the room's other music to add.
  await library.getByRole("list", { name: "Playlists" }).getByRole("button", { name: /^Tavern night/ }).click();
  const maker = dm.locator("dialog[open]").filter({ has: dm.locator("[data-music-maker]") });
  await maker.getByRole("heading", { name: "Tavern night", exact: true }).waitFor();
  await picture(dm, "music-maker");
  await maker.getByRole("button", { name: "Cancel", exact: true }).click();
  await maker.waitFor({ state: "detached" });

  // On a phone: the Panels list, then Up next in the Sound sheet, opened and scrolled to its heading, with its third track's More open, where Play next can act.
  const phone = await dmOn(PHONE);
  await phone.getByRole("navigation", { name: "Tools" }).getByRole("button", { name: /^Panels/ }).click();
  const list = phone.getByRole("region", { name: "Panels" });
  await list.getByRole("button", { name: /^Time/ }).waitFor();
  await picture(phone, "screen-phone");
  await list.getByRole("button", { name: /^Sound/ }).click();
  const sheet = phone.locator('dialog[data-rvtt-sheet][aria-label="Sound"]');
  await sheet.getByRole("button", { name: /^Up next/ }).click();
  const upNext = sheet.getByRole("list", { name: "Up next" });
  await upNext.waitFor();
  await scrollToTop(sheet.getByRole("button", { name: /^Up next/ }), 0);
  await upNext.locator("[data-music-more]").nth(2).click();
  await phone.getByRole("menu").last().waitFor();
  await picture(phone, "music-up-next");
});
