import "../components/testing/register.ts";
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import fc from "fast-check";
import { playerLink } from "#shared/playerLink.ts";
import { runSettings } from "#shared/propertyTestutil.ts";
import { parseClaimInput } from "../lib/links.ts";

const { joinTarget } = await import("./Home.tsx");

/*
 * What people paste into Join a room (joinTarget) and into the DM sign-in
 * card (parseClaimInput), where a link seldom comes alone.
 */

const KEY = `${"Abc-_".repeat(8)}xyz`;
const ROOM = "K7QH2MXA";
const SITE = "https://v.example";
const AT = `${SITE}/r/K7QH-2MXA`;
const CUT_OFF = { error: "This link looks cut off. Copy the whole DM link or invite." };
const NOT_A_LINK = { error: "Paste the player link, or type a room ID like K7QH-2MXA." };

/** What stands around one link in a message. */
const AROUND: Record<string, (link: string) => string> = {
  "nothing": (l) => l,
  "words before": (l) => `Join us: ${l}`,
  "words after": (l) => `${l} see you at 7`,
  "a line break on each side": (l) => `Here it is\n${l}\nSee you!`,
  "a number sign before": (l) => `#1 of 2: ${l}`,
  "a full stop": (l) => `${l}.`,
  "an exclamation mark": (l) => `${l}!`,
  "a comma": (l) => `${l}, see you`,
  "round brackets": (l) => `(${l})`,
  "round brackets, then a word": (l) => `(${l})and dice`,
  "square brackets": (l) => `[${l}]`,
  "angle brackets": (l) => `<${l}>`,
  "quotes": (l) => `"${l}"`,
  "single quotes": (l) => `'${l}'.`,
  "curly quotes": (l) => `“${l}”`,
  "low quotes": (l) => `„${l}“`,
  "a Markdown link": (l) => `[tonight's room](${l}), bring dice`,
  "Markdown bold": (l) => `**${l}**`,
  "Markdown italics": (l) => `_${l}_`,
  "Markdown bold with underscores": (l) => `see __${l}__.`,
  "Markdown bold italics": (l) => `**_${l}_**`,
  "Markdown code": (l) => `\`${l}\``,
  "Markdown strikethrough": (l) => `~~${l}~~`,
  "an invisible character": (l) => `${l}\u200b`,
};

/** One DM link or invite, as an app on the way may have rewritten it. */
const REWRITTEN: Record<string, (kind: "dm" | "invite") => string> = {
  "as made": (kind) => `${AT}#${kind}=${KEY}`,
  "without its https://": (kind) => `v.example/r/K7QH-2MXA#${kind}=${KEY}`,
  "with a query": (kind) => `${AT}/?from=chat#${kind}=${KEY}`,
  "with its name's first letter escaped": (kind) => `${AT}#%${kind.charCodeAt(0).toString(16)}${kind.slice(1)}=${KEY}`,
  "with its equals sign escaped": (kind) => `${AT}#${kind}%3D${KEY}`,
  "with its key's marks escaped": (kind) => `${AT}#${kind}=${KEY.replaceAll("-", "%2D").replaceAll("_", "%5f")}`,
  "with base64 padding": (kind) => `${AT}#${kind}=${KEY}=`,
};

describe("a link pasted with what was copied along with it", () => {
  for (const [what, around] of Object.entries(AROUND)) {
    test(`${what}: a player link and a plain room link join, and a DM link and an invite sign in, on Home and in DM sign-in`, () => {
      const player = around(`${AT}#pw=barge-ski-lantern`);
      assert.deepEqual(joinTarget(player), { join: { roomId: ROOM, fragment: { password: "barge-ski-lantern", hash: "" } } }, player);
      assert.equal(parseClaimInput(player), null, player);
      assert.deepEqual(joinTarget(around(AT)), { join: { roomId: ROOM, fragment: null } }, around(AT));
      for (const [how, link] of Object.entries(REWRITTEN)) {
        for (const kind of ["dm", "invite"] as const) {
          const claim = { kind, roomId: ROOM, secret: KEY };
          assert.deepEqual(joinTarget(around(link(kind))), { claim }, `${kind} ${how}`);
          assert.deepEqual(parseClaimInput(around(link(kind))), claim, `${kind} ${how}`);
        }
      }
    });
  }

  test("a DM link or an invite with a dash, an underscore or a letter right after it keeps its own 43 characters", () => {
    for (const kind of ["dm", "invite"] as const) {
      for (const after of ["_", "-", "--keep safe", "%29", "abc", `${AT}#pw=barge-ski-lantern`]) {
        const text = `${AT}#${kind}=${KEY}${after}`;
        assert.deepEqual(joinTarget(text), { claim: { kind, roomId: ROOM, secret: KEY } }, text);
      }
    }
  });

  test("two links: a DM link or an invite wins over a player link, in either order, with a space, a line break or nothing between", () => {
    const player = `${AT}#pw=barge-ski-lantern`;
    for (const between of [" ", "\n", ""]) {
      for (const [how, link] of Object.entries(REWRITTEN)) {
        for (const kind of ["dm", "invite"] as const) {
          for (const text of [`${player}${between}${link(kind)}`, `${link(kind)}${between}${player}`]) {
            assert.deepEqual(joinTarget(text), { claim: { kind, roomId: ROOM, secret: KEY } }, `${kind} ${how}, ${JSON.stringify(between)} between`);
          }
        }
      }
    }
  });

  test("two player links: each password ends within its own link, and the first link with a password counts", () => {
    const second = `${SITE}/r/ABCD-2345#pw=owl-bear-wand`;
    for (const between of [" ", "\n", "", ", "]) {
      const text = `${AT}#pw=barge-ski-lantern${between}${second}`;
      assert.deepEqual(joinTarget(text), { join: { roomId: ROOM, fragment: { password: "barge-ski-lantern", hash: "" } } }, text);
    }
    assert.deepEqual(joinTarget(`${SITE}/r/dnd and ${AT} or ${second}`), { join: { roomId: "ABCD2345", fragment: { password: "owl-bear-wand", hash: "" } } });
  });

  test("a DM link or an invite cut off anywhere from its name on, escaped or not, says so and joins nothing", () => {
    for (const text of [
      `${AT}#dm`,
      `${AT}#invite`,
      `${AT}#dm.`,
      `_${AT}#dm_`,
      `${AT}#dm = ${KEY}`,
      `${AT}#dm=`,
      `${AT}#dm=${KEY.slice(0, 13)}`,
      `${AT}#invite=${KEY.slice(0, 42)}`,
      `${AT}#%64m=${KEY.slice(0, 42)}`,
      `${AT}#dm=${KEY.slice(0, 20)} ${KEY.slice(20)}`,
      `DM link: ${AT}#dm=short, players: ${AT}#pw=barge-ski-lantern`,
      `${AT}#pw=barge-ski-lantern ${AT}#%69nvite=short`,
      `${AT}/extra#dm=${KEY}`,
      `${SITE}/r/%zz#dm=${KEY}`,
    ]) {
      assert.deepEqual(joinTarget(text), CUT_OFF, text);
      assert.equal(parseClaimInput(text), null, text);
    }
  });

  test("a player link whose password was cut off or left out says so on the join page", () => {
    for (const text of [`${AT}#pw=`, `${AT}#pw=.`, `(${AT}#pw=barge%2)`]) {
      assert.deepEqual(joinTarget(text), { join: { roomId: ROOM, fragment: { password: null, hash: "" } } }, text);
    }
  });

  test("a DM link escaped from end to end behind a player link is not taken for the password's end", () => {
    for (const link of [`${AT}#dm=${KEY}`, `${SITE}/r/%zz#%69nvite=${KEY}`]) {
      assert.deepEqual(joinTarget(`${AT}#pw=barge-ski-lantern${encodeURIComponent(link)}`), CUT_OFF, link);
    }
  });

  test("a password that only looks like a DM link's end still joins", () => {
    for (const password of ["x#dm=y&dm=z", KEY, `dm=${KEY}`]) {
      assert.deepEqual(joinTarget(SITE + playerLink(ROOM, password)), { join: { roomId: ROOM, fragment: { password, hash: "" } } });
    }
  });

  test("an invite without its link signs in only in DM sign-in, and a longer word is no invite", () => {
    for (const text of [KEY, `invite=${KEY}`, `Your invite: ${KEY}, works once`, `${KEY}=`]) {
      assert.deepEqual(parseClaimInput(text), { kind: "bareInvite", secret: KEY }, text);
      assert.deepEqual(joinTarget(text), NOT_A_LINK, text);
    }
    for (const text of ["", "hello", `${KEY}x`, KEY.slice(1)]) assert.equal(parseClaimInput(text), null, text);
  });
});

describe("pasted links over random play", () => {
  const { seed, runs } = runSettings(process.env);
  const settings = { seed, numRuns: runs ?? 1000 };

  test("every password comes back whole from its link, whatever message the link is in", () => {
    const password = fc.oneof(
      fc.string({ minLength: 1, maxLength: 24, unit: "grapheme" }),
      fc.string({ minLength: 1, maxLength: 24, unit: fc.constantFrom(..."aZ9 _-.,;:!?'\"`*~()[]{}<>|/#%&=+@…”’é") }),
    );
    fc.assert(
      fc.property(password, fc.constantFrom(...Object.values(AROUND)), (secret, around) => {
        const link = playerLink(ROOM, secret);
        assert.match(link, /^\/r\/K7QH-2MXA#pw=[A-Za-z0-9%_-]+$/, "a mark that closes a link is always escaped");
        assert.deepEqual(joinTarget(around(SITE + link)), { join: { roomId: ROOM, fragment: { password: secret, hash: "" } } });
      }),
      settings,
    );
  });

  test("no DM key or invite in a text ever reaches a player join's password, and no text with such a link joins, wherever it was cut", () => {
    /** Any of its letters escaped, as some app on the way may do. */
    const escaped = (text: string, which: readonly boolean[]) => Array.from(text, (c, i) => (which[i] ? `%${c.charCodeAt(0).toString(16)}` : c)).join("");
    const which = fc.array(fc.boolean(), { maxLength: 60 });
    const claimLink = fc
      .record({
        site: fc.constantFrom(SITE, "v.example", ""),
        room: fc.constantFrom("/r/K7QH-2MXA", "/r/k7qh2mxa/", "/r/K7QH-2MXA/extra", "/r/K7QH%2MXA", "/"),
        kind: fc.constantFrom("dm", "invite"),
        kept: fc.integer({ min: -1, max: 43 }),
        name: which,
        value: which,
        whole: fc.boolean(),
      })
      .map(({ site, room, kind, kept, name, value, whole }) => {
        // Cut at its name, a link can only be told from another word when the word ends there.
        const link = `${site}${room}#${escaped(kind, name)}${kept < 0 ? " " : `=${escaped(KEY.slice(0, kept), value)}`}`;
        // A link escaped from end to end is only text, unless it lands in another link.
        return whole ? { text: encodeURIComponent(link), link: false } : { text: link, link: true };
      });
    const other = fc
      .oneof(
        fc.constantFrom(`${AT}#pw=barge-ski-lantern`, `v.example/r/ABCD-2345#pw=owl-bear`, AT, `${AT}#pw=`),
        fc.string({ maxLength: 12, unit: fc.constantFrom(..."ab 1#/.%&=:?_*)(\n") }).map((words) => ` ${words} `),
      )
      .map((text) => ({ text, link: false }));
    fc.assert(
      fc.property(fc.array(fc.oneof(claimLink, other), { minLength: 1, maxLength: 5 }), fc.constantFrom("", " ", "\n", ", "), (parts, between) => {
        const target = joinTarget(parts.map((p) => p.text).join(between));
        if (!("join" in target)) return;
        assert.ok(!target.join.fragment?.password?.includes(KEY), "the key is in the password");
        assert.ok(!parts.some((p) => p.link), "a text with a DM link or an invite joined");
      }),
      { ...settings, numRuns: runs ?? 3000 },
    );
  });
});
