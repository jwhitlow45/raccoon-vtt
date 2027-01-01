import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
  addDie,
  advantageFields,
  applyMode,
  d20Formula,
  diceCount,
  doubleDice,
  FORMULA_ERRORS,
  formatFormula,
  formulaRange,
  parseExtra,
  parseFormula,
  parseRollText,
  resolveAdvantage,
  unclearModes,
  type AdvantageSource,
  type Formula,
} from "./formula.ts";

function formula(text: string): Formula {
  const parsed = parseFormula(text);
  assert.ok(parsed.ok, `${text} parses`);
  return parsed.formula;
}

function canonical(text: string): string {
  return formatFormula(formula(text));
}

function refusal(text: string): string | undefined {
  const parsed = parseRollText(text);
  return parsed.ok ? undefined : parsed.error;
}

describe("the dice grammar (docs/design/design-v1-dice.md 3.1)", () => {
  test("section 11's formulas: 10d4+1d8, 4d6dl1 and d%", () => {
    const mixed = formula("10d4+1d8");
    assert.equal(diceCount(mixed), 11);
    assert.deepEqual(formulaRange(mixed), { min: 11, max: 48 });
    assert.equal(canonical("4d6dl1"), "4d6kh3");
    assert.equal(canonical("d%"), "1d100");
  });

  test("canonical text is lowercase, has no spaces and writes every count and n", () => {
    assert.equal(canonical("D20 + 5"), "1d20+5");
    assert.equal(canonical("2D6KH"), "2d6kh1");
    assert.equal(canonical("4d6DH1"), "4d6kl3");
    assert.equal(canonical("  -1d4\t+ 3 - 2"), "-1d4+3-2");
    assert.equal(canonical("+2d6"), "2d6");
    assert.equal(canonical("1d20+0"), "1d20+0");
  });

  test("U+2212, the SRD's minus, reads as a minus", () => {
    assert.equal(canonical("1d20−1"), "1d20-1");
    assert.equal(canonical("−1d4"), "-1d4");
  });

  test("ranges sum each term's kept dice, with signs", () => {
    assert.deepEqual(formulaRange(formula("2d6+3")), { min: 5, max: 15 });
    assert.deepEqual(formulaRange(formula("4d6kh3")), { min: 3, max: 18 });
    assert.deepEqual(formulaRange(formula("1d20-1d4")), { min: -3, max: 19 });
    assert.deepEqual(formulaRange(formula("100d1000+20")), { min: 120, max: 100_020 });
  });

  test("every bound refuses in its own words (Appendix A)", () => {
    const rows: [string, string][] = [
      ["0d6", FORMULA_ERRORS.dice],
      ["101d6", FORMULA_ERRORS.dice],
      ["60d6+41d4", FORMULA_ERRORS.dice],
      ["5", FORMULA_ERRORS.dice],
      ["1d1", FORMULA_ERRORS.sides],
      ["1d1001", FORMULA_ERRORS.sides],
      ["1d20+1001", FORMULA_ERRORS.number],
      ["4d6kh0", FORMULA_ERRORS.keep],
      ["4d6kh5", FORMULA_ERRORS.keep],
      ["4d6dl4", FORMULA_ERRORS.keep],
      ["4d6dl0", FORMULA_ERRORS.keep],
      ["1d4+".repeat(20) + "1d4", FORMULA_ERRORS.terms],
      ["1d20+", FORMULA_ERRORS.sign],
      ["1d20 + fire", FORMULA_ERRORS.sign],
      ["1d1000+".repeat(19) + "1d1000", FORMULA_ERRORS.long],
      ["fire 2d6", FORMULA_ERRORS.other],
      ["4d6k3", FORMULA_ERRORS.other],
      ["2d6+3fire", FORMULA_ERRORS.other],
      ["", FORMULA_ERRORS.other],
      ["1d20 Stea\u0007lth", FORMULA_ERRORS.other],
      [`1d20 ${"x".repeat(61)}`, FORMULA_ERRORS.label],
    ];
    for (const [text, error] of rows) assert.equal(refusal(text), error, JSON.stringify(text));
    assert.equal(parseRollText(`1d20 ${"x".repeat(60)}`).ok, true, "a label of exactly 60 characters");
    assert.equal(parseRollText("100d6").ok, true, "exactly 100 dice");
    assert.equal(parseRollText("1d4+".repeat(19) + "1d4").ok, true, "exactly 20 terms");
    assert.equal(parseRollText("4d6kh4").ok, true, "keep all");
    assert.equal(parseRollText("4d6dl3").ok, true, "drop all but one");
  });

  test("a formula's words are refused where only dice and numbers go", () => {
    assert.deepEqual(parseFormula("2d6+3 fire"), { ok: false, error: FORMULA_ERRORS.other });
    assert.equal(parseFormula("2d6+3").ok, true);
  });

  test("the words are the label, with adv and dis taken out as typed sources wherever they stand", () => {
    assert.deepEqual(parseRollText("1d20+5 Stealth adv"), { ok: true, formula: formula("1d20+5"), sources: [{ kind: "adv", from: "typed" }], label: "Stealth" });
    assert.deepEqual(parseRollText("2d6+3  fire\tdamage"), { ok: true, formula: formula("2d6+3"), sources: [], label: "fire damage" });
    const both = parseRollText("1d20 Advantage Dex DIS save");
    assert.ok(both.ok);
    assert.deepEqual(both.sources, [
      { kind: "adv", from: "typed" },
      { kind: "dis", from: "typed" },
    ]);
    assert.equal(both.label, "Dex save");
    const bare = parseRollText("d20");
    assert.ok(bare.ok);
    assert.equal(bare.label, undefined);
  });

  test("a mode is read with any marks and lead around it, and none of them stay in the label", () => {
    const marks: [string, string][] = [["", ""], ["(", ")"], ["( ", " )"], ["[", "]"], ["{", "}"], ["*", "*"], ["**", "**"], ["_", "_"], ["<", ">"], ["", ","], ["", ", "], ["", "."], ["", "!"], ["", "!!"], ["", "?"], ["", ";"], ["", ":"], ["(", ")."], ["(", "),"], ["(", ",)"], ["(+", ")"], ["(+ ", ")"], ["(-", ")"], ["((", "))"]];
    const joined = ["", ", ", "; ", ": ", "- ", "-", "\u2013 ", "+ ", "/ ", "& ", "and "];
    const modes = { adv: ["adv", "ADV", "advantage", "Advantage"], dis: ["dis", "Dis", "disadvantage", "DISADVANTAGE", "disadv", "dis-adv", "dis-advantage"] };
    for (const kind of ["adv", "dis"] as const) for (const mode of modes[kind]) for (const lead of ["", "with ", "With ", "at ", "w/ ", "w/", "w "]) for (const [open, close] of marks) {
      const said = `${open}${lead}${mode}${close}`;
      const mark = /[,;:](?=\s*$)/.exec(close)?.[0];
      const read = (words: string, label?: string) => assert.deepEqual(parseRollText(`1d20+5 ${words}`), { ok: true, formula: formula("1d20+5"), sources: [{ kind, from: "typed" }], ...(label ? { label } : {}) }, `1d20+5 ${words}`);
      read(said);
      read(`${said} Stealth`, "Stealth");
      for (const join of joined) read(`Stealth ${join}${said}`, "Stealth");
      read(`Stealth, ${said} hurried`, `Stealth${mark ?? ","} hurried`);
      read(`Stealth ${said} vs charm`, `Stealth${mark ?? ""} vs charm`);
      read(`Stealth (hurried, ${said})`, "Stealth (hurried)");
      read(`Stealth (${said} hurried)`, "Stealth (hurried)");
    }
    for (const [text, label] of [["adv - Stealth", "Stealth"], ["adv-Stealth", "Stealth"], ["Stealth-adv", "Stealth"], ["Stealth-adv hurried", "Stealth hurried"], ["Stealth(adv)hurried", "Stealth hurried"], ["adv/Stealth", "Stealth"], ["adv and guidance", "guidance"], ["adv -2 cover", "-2 cover"], ["adv -d4 bane", "-d4 bane"], ["Stealth with adv on hearing", "Stealth on hearing"], ["adv Dr. Who (left)", "Dr. Who (left)"], ["Goblin W adv", "Goblin W"], ["Goblin W (adv)", "Goblin W"], ["Goblin w adv", "Goblin"], ["Goblin W w/ adv", "Goblin W"]] as const) {
      const typed = parseRollText(`1d20+5 ${text}`);
      assert.ok(typed.ok);
      assert.deepEqual([typed.sources.length, typed.label], [1, label], text);
    }
    for (const both of ["adv/dis", "(adv and dis)", "(adv/dis)", "(adv & dis)", "[adv] [dis]", "adv, dis", "adv-dis", "with adv or dis"]) {
      const typed = parseRollText(`1d20+5 Stealth ${both}`);
      assert.ok(typed.ok);
      assert.deepEqual([typed.sources.map((source) => source.kind), typed.label], [["adv", "dis"], "Stealth"], both);
    }
  });

  test("a mode in a longer word, in quotes or refused in words is a part of the name", () => {
    for (const label of ["adventure", "advent (adv1)", "distance", "disarm", "dis-ease", "dis-advent", "adv's", "\"adv\"", "'adv'", "'adv Stealth", "\"adv Stealth", "\u2018adv goblin\u2019", "\u201cadv\u201d", "\u2018Stealth adv\u2019", "no advantage", "No Adv", "Stealth, no adv", "without advantage", "w/o adv", "with no adv", "not at disadvantage", "no adv or dis", "no adv/dis", "neither, no advantage nor disadvantage", "non-advantage", "constructor", "Stealth (hurried)", "and", "a, b, c.", "( )"]) {
      assert.deepEqual(parseRollText(`1d20+5 ${label}`), { ok: true, formula: formula("1d20+5"), sources: [], label }, label);
    }
  });

  test("a mode refused before it or canceled behind it gives none, whatever marks stand between, and the words stay as typed", () => {
    const plain = (label: string) => assert.deepEqual(parseRollText(`1d20+5 ${label}`), { ok: true, formula: formula("1d20+5"), sources: [], label }, label);
    const modes = ["adv", "Advantage", "dis", "disadvantage", "disadv", "with adv", "at disadvantage", "adv or dis", "adv/dis"];
    const small = ["", "any ", "longer ", "more ", "a ", "an ", "the ", "my ", "had ", "has ", "have ", "at ", "with the ", "longer has ", "longer at a ", "longer have the "];
    for (const no of ["no", "No", "not", "never", "without", "w/o", "isn't", "don't", "doesn\u2019t", "doesnt", "didn't", "hasn't", "hadn't", "haven't", "can't"]) for (const between of small) for (const mode of modes) for (const [open, close] of [["", ""], ["(", ")"], ["[", "]"], ["{", "}"], ["*", "*"], ["_(", ")_"]]) {
      plain(`${no} ${between}${open}${mode}${close}`);
      plain(`Stealth, ${no} ${between}${open}${mode}${close} hurried`);
      plain(`Stealth (${no} ${between}${open}${mode}${close})`);
      plain(`Stealth ${open}${no} ${between}${mode}${close}, hurried`);
    }
    for (const mode of ["adv", "Advantage", "dis", "disadvantage", "disadv", "with adv", "at disadvantage"]) for (const gone of ["canceled", "cancelled", "Canceled", "cancels", "cancel", "removed", "lost", "gone", "negated", "ignored", "used up", "doesn't apply", "doesn\u2019t apply", "doesnt apply", "does not apply", "don't apply", "not applied", "is canceled", "was lost", "are gone", "were removed", "has been canceled", "is now gone", "already used up"]) {
      for (const text of [`${mode} ${gone}`, `(${mode} ${gone})`, `(${mode}) ${gone}`, `${mode} (${gone})`, `*${mode}* ${gone}`, `[${mode}: ${gone}]`, `${mode}: ${gone}`, `${mode}, ${gone}`, `${mode} - ${gone}`, `${mode} \u2013 ${gone}`, `${mode}. ${gone}`]) {
        for (const end of ["", ".", "!", ", hurried", " (fog)", " by fog", " from fog", " due to fog", " because of fog", " since dawn", " for now", " now", " this turn", " each turn", " - fog", " \u2013 fog", " + 1d4 bless"]) plain(`Stealth ${text}${end}`);
      }
    }
    for (const label of ["no-adv", "non-advantage", "non adv", "Stealth, no (with adv)", "adv canceled out", "no adv, no dis", "adv lost, dis lost", "no adv and (dis)", "no adv & dis", "no adv, dis canceled"]) plain(label);
  });

  test("a mode in parentheses with a negating word in its part of them gives none, wherever the word stands", () => {
    const negating = ["no", "No", "not", "none", "nor", "neither", "never", "without", "w/o", "no longer", "cannot", "doesn't", "doesn\u2019t", "doesnt", "don't", "dont", "didn't", "didnt", "isn't", "isnt", "aren't", "arent", "wasnt", "werent", "hasn't", "hasnt", "havent", "hadnt", "won't", "wont", "can't", "cant", "wouldnt", "couldnt", "shouldnt", "aint", "cancel", "cancels", "canceled", "cancelled", "canceling", "lost", "lose", "loses", "losing", "gone", "remove", "removes", "removed", "removing", "negate", "negates", "negated", "negating", "ignore", "ignores", "ignored", "ignoring", "drop", "drops", "dropped", "expired", "ended", "over", "used up"];
    const brackets = [["(", ")"], ["[", "]"], ["{", "}"], ["( ", " )"], ["(*", "*)"], ["([", "])"], ["(", ""]] as const;
    for (const no of negating) for (const mode of ["adv", "Advantage", "dis", "disadvantage", "disadv", "with adv", "at disadvantage", "adv or dis"]) for (const [open, close] of brackets) {
      for (const inside of [`${no} ${mode}`, `${mode} ${no}`, `${no} the goblin's ${mode}`, `${mode} is really ${no}`, `${mode} ${no} here`, `${no} apply ${mode}`, `help, ${mode} ${no} here`, `${mode} ${no} here, help`, `help; ${no} my ${mode}`, `(${mode}) ${no} here`, `${mode} (${no} here)`, `${no} such (${mode})`, `${mode} (help) ${no} here`]) {
        const label = `Stealth ${open}${inside}${close}`.trim();
        assert.deepEqual(parseRollText(`1d20+5 ${label}`), { ok: true, formula: formula("1d20+5"), sources: [], label }, label);
      }
    }
    for (const inside of ["advantage doesn't apply here", "adv does not count", "ignore adv", "adv expired", "adv no longer applies", "adv canceled by dis", "dis cancels adv", "adv from help doesn't apply", "adv from help expired", "adv against him doesn't apply", "adv on Stealth no longer counts", "adv vs undead expired", "adv is over", "adv over now", "adv but no longer", "adv but not here", "adv but it expired last turn", "adv but I can't use it", "adv but canceled by dis", "adv but dis cancels it", "adv that no longer applies", "adv which is gone", "adv though it doesn't apply", "adv from help expired last turn", "adv on Stealth gone already", "adv with inspiration not used", "adv from help but I lost it", "adv on Stealth but the DM says no", "adv in fog canceled out", "adv from help expired two turns ago", "adv for this one not allowed", "adv and it wasn't used", "adv with inspiration not any more", "adv on Stealth no more", "adv from help but they aren't near me", "adv but in this fog it isn't there", "ignore his adv and dis", "adv from help is gone.", "adv from help (expired)", "adv from help has expired!", "adv from help no longer", "adv in fog doesn't count", "adv and dis canceled", "adv but it doesn't count", "dis due to fog is gone", "dis thanks to fog used up", "adv by the light no longer counts", "adv has no use", "adv assassin lost here", "left) or right) (ignore the adv", ...["canceled", "cancelled", "cancels", "lost", "gone", "removed", "negated", "ignored", "dropped", "expired", "ended", "over", "used up"].map((gone) => `adv from help ${gone}`)]) {
      assert.deepEqual(parseRollText(`1d20+5 (${inside})`), { ok: true, formula: formula("1d20+5"), sources: [], label: `(${inside})` }, inside);
    }
  });

  test("a mode in parentheses is gone by an ending behind anything but its reason", () => {
    const joins = ["", "but", ", but", "and", "that", "which", "though", "although", "from help", "from help but", "from help, but", "from help and", "on Stealth", "on Stealth but", "against him", "in fog", "with inspiration", "given by Pat", "for this one"];
    const endings = ["it expired", "expired last round", "expired two turns ago", "is gone now", "canceled out", "canceled by dis", "it no longer applies", "doesn't apply here", "I lost it", "lost this turn", "we dropped it", "DM says no", "can't use it", "ended early", "not this time", "never used", "wasn't used", "not allowed", "ignore it", "used up already", "is over now", "not anymore", "no more"];
    for (const join of joins) for (const ending of endings) {
      const inside = ["adv", join, ending].filter(Boolean).join(" ").replace(" ,", ",");
      assert.deepEqual(parseRollText(`1d20+5 (${inside})`), { ok: true, formula: formula("1d20+5"), sources: [], label: `(${inside})` }, inside);
    }
  });

  const modes = (words: string) => {
    const read = parseRollText(`1d20+5 Stealth ${words}`);
    return read.ok ? read.sources.map((source) => source.kind).join(" ") : read.error;
  };

  test("a mode in parentheses counts beside what somebody cannot do, in two shapes only", () => {
    const deeds = ["Sneak Attack", "see", "hear", "hit", "attack", "crit", "move", "hide", "dash", "fly", "speak"];
    for (const not of ["can't", "can\u2019t", "cant", "cannot", "can not"]) for (const who of ["", "I ", "he ", "she ", "they ", "we "]) for (const deed of deeds) {
      for (const [mode, kind] of [["adv", "adv"], ["with adv from Help", "adv"], ["at dis", "dis"], ["adv or dis", "adv dis"]] as const) assert.equal(modes(`(${who}${not} ${deed} but ${mode})`), kind, `${who}${not} ${deed} but ${mode}`);
      for (const mode of ["adv", "adv from Help", "with adv from help"]) for (const but of [" but", ", but"]) assert.equal(modes(`(${mode}${but} ${who}${not} ${deed})`), "adv", `${mode}${but} ${who}${not} ${deed}`);
    }
    for (const whom of ["me", "him", "her", "them", "it", "the goblin"]) assert.equal(modes(`(can't see ${whom} but adv)`), "adv", whom);
    for (const words of ["[can't see but adv]", "(no cover, can't see but adv)", "(no cover; can't see but adv)", "(adv but can't see", "(can't see but adv but can't hide)", "( can't see but adv)", "(adv but can't see )"]) assert.equal(modes(words), "adv", words);
    // Two modes in one part of them are both gone, as one alone would tilt the roll. A comma parts them.
    for (const both of ["can't see but adv from help and dis from fog", "can't see but dis from fog and adv from help", "can't see but adv from help but dis from fog", "can't see but adv from help / dis from fog", "can't see but adv from help or with dis from fog", "dis from poison and adv but can't see", "adv from help and dis but can't see"]) assert.equal(modes(`(${both})`), "", both);
    assert.equal(modes("(can't see but adv from help, dis from fog)"), "adv dis");
    assert.equal(modes("(dis from fog, adv but can't see)"), "dis adv");
    assert.equal(modes("(dis from fog; can't see but adv; dis)"), "dis adv dis");
    assert.equal(modes("(can't see the disk but adv)"), "adv", "a disk is no Disadvantage");
    // Two modes, and only one stands beside it.
    assert.equal(modes("(can't see but dis) adv"), "dis adv");
  });

  test("a mode in parentheses counts where nothing but what cannot be seen or done stands behind it", () => {
    for (const why of ["no light", "no lights", "no sight", "no line of sight", "no vision", "no darkvision", "can't see", "cannot see", "cant see", "can\u2019t see him", "can't see the goblin", "can't hear", "he can't move"]) for (const [mode, kind] of [["dis", "dis"], ["adv", "adv"], ["with disadvantage", "dis"]] as const) {
      for (const [open, close] of [["(", ")"], ["[", "]"], ["( ", " )"], ["(cover, ", ")"], ["(", ", cover)"]] as const) assert.equal(modes(`${open}${mode} ${why}${close}`), kind, `${open}${mode} ${why}${close}`);
      assert.equal(modes(`(${mode} ${why}, no adv)`), kind, why);
    }
    // More words, or others, may take it back.
    for (const words of ["dis no", "dis no cover", "dis no light here now", "adv no help", "adv no longer", "dis can't", "dis can't see but it expired", "adv can't use it", "no dis no light", "not dis can't see", "dis no light canceled", "adv no light but dis"]) assert.equal(modes(`(${words})`), "", words);
  });

  test("a mode in parentheses counts where it goes with one sense or skill and not with another", () => {
    for (const words of ["with adv on hearing, but not sight", "adv on hearing but not sight", "adv on Perception but not on Stealth", "adv on STR and DEX checks, but not WIS saves", "adv on smell, but not sight or hearing"]) for (const [open, close] of [["(", ")"], ["[", "]"], ["(", ", cover)"]] as const) assert.equal(modes(`${open}${words}${close}`), "adv", words);
    for (const words of ["adv on hearing, but not now", "adv on hearing but not this time", "adv on hearing but not anymore", "no adv on hearing, but not sight"]) assert.equal(modes(`(${words})`), "", words);
  });

  test("a mode in parentheses stays gone where the words fit neither shape", () => {
    for (const words of [
      // The word denies the mode, or nobody can tell.
      "not flanking adv", "never flanking adv", "don't add flanking adv", "not from Help adv", "not hidden adv", "not in bright light adv", "no light with adv", "not yet adv", "doesn't grant adv", "no cover or adv", "no cover and adv", "no enemy that has adv",
      "not so adv", "not because adv", "not only because dis", "no but adv", "not sure but adv", "not entirely sure but adv", "can't remember if flanking counts so adv", "I don't think so adv", "can't tell because dis", "can't tell but adv", "can't say but adv", "can't use it but adv",
      "I don't think Help gives adv", "neither gives adv", "no ally gives adv", "no cover gives adv", "not hidden gives adv",
      // It may speak of something else, and no list tells those words from the ones above.
      "no cover so adv", "no cover but adv", "not hidden but adv", "the light is gone so adv", "ignoring cover but adv", "can't see so adv", "can't see though adv", "can't see because adv", "dis canceled because adv", "dis gone because adv", "no adv because dis", "no dis but adv", "dis expired so adv",
      "not sure he can't see but adv", "if he can't see but adv", "only when I can't see but adv", "none of us can't see but adv", "can't see anything but adv", "can't see him now but adv", "can't see but not adv", "can't see but (adv lost)", "can't see but maybe adv",
      "adv but he isn't prone", "dis but he isn't poisoned", "adv from stealth but he isn't hidden", "adv against a sleeping foe but he isn't asleep", "adv because he fell but he isn't prone", "adv vs prone but he isn't prone", "adv from stealth but can't hide", "adv because he can see but can't see", "adv from flying but can't fly",
      "adv but the goblin can't see", "adv but Pat can't see", "adv from Help but he can't reach", "adv but can't see it", "adv from Help but can't see it", "adv but can't", "adv but can't see, gone", "adv but can't see but expired", "adv but it expired but can't see", "adv (but can't see)",
      // The mode ends behind it, whoever ends it.
      "adv but it expired", "adv but not now", "adv from Help but not this attack", "adv from Help but I no longer have it", "dis from range but Sharpshooter ignores it", "dis but help cancels it", "dis but devil's sight negates it",
      "dis in melee but Crossbow Expert ignores that", "dis but negated by devil's sight", "adv but that's gone", "adv but Help is gone", "adv from Bless but Bless ended", "adv but inspiration is used up", "adv but Pat doesn't allow it", "adv but my DM says no",
      "adv from Help but can't use it", "adv from Help but I can't use that reaction", "adv but can't benefit", "adv but can't claim it", "adv but the light is gone", "can't see but adv from help but it expired", "can't see but adv from help canceled", "can't see but adv canceled",
    ]) assert.equal(modes(`(${words})`), "", words);
  });

  test("any mark and any word that joins them keeps two modes together, and neither tilts the roll alone", () => {
    const marks = ["-", "\u2212", "\u2013", "\u2014", "|", "||", "=", "\\", "/", "//", "&", "&&", "+", "~", "*", "#", "<", ">", "->", "\u2192", "\u00b7", "\u2022", "@", "\u00d7"].flatMap((mark) => [` ${mark} `, `${mark} `, mark]);
    const words = ["and", "or", "nor", "n", "'n'", "plus", "minus", "vs", "vs.", "versus", "against", "and/or", "| nor |"].map((word) => ` ${word} `);
    for (const [one, other] of [["adv", "dis"], ["dis", "adv"], ["advantage", "disadvantage"], ["with adv", "with dis"]] as const) for (const join of [...marks, ...words, ".", "!", "?", "..."]) {
      if (one === "dis" && join === "-") continue; // "dis-adv" is Disadvantage.
      for (const [after, label] of [["", undefined], [" Stealth", "Stealth"], [" canceled", "canceled"], [" lost", "lost"]] as const) {
        const read = parseRollText(`1d20+5 ${one}${join}${other}${after}`);
        assert.ok(read.ok, `${one}${join}${other}${after}`);
        assert.deepEqual([read.sources.map((source) => source.kind).sort(), read.label], [["adv", "dis"], label], `${one}${join}${other}${after}`);
      }
    }
  });

  test("two modes part at a comma, a colon, the end of a sentence, other words and a bracket that holds more than a mode", () => {
    const joins = ["", "and ", "or ", "/ ", "& ", "+ ", "- ", "| ", "vs ", "n "];
    for (const end of ["canceled", "lost", "gone", "removed", "ignored", "used up", "doesn't apply", "negated by devil's sight"]) for (const [open, close] of [["(", ")"], ["[", "]"], ["{", "}"], ["(*", "*)"], ["(_", "_)"]] as const) for (const [one, other] of [["adv", "dis"], ["dis", "adv"]] as const) {
      for (const join of joins) {
        for (const text of [`${one} ${join}${open}${other} ${end}${close}`, `${open}${one}${close} ${join}${open}${other} ${end}${close}`]) assert.equal(modes(text), one, text);
        // Each bracket holds one alone, so they go together.
        assert.equal(modes(`${open}${one}${close} ${join}${open}${other}${close} ${end}`), `${one} ${other}`, `${join}${end}`);
      }
      for (const text of [`${one}, ${other} ${end}`, `${one}; ${other} ${end}`, `${one}: ${other} ${end}`, `${one}. ${other} ${end}`, `${one}! ${other} ${end}`, `${one}? ${other} ${end}`, `${one}\u2026 ${other} ${end}`, `${one} but ${other} ${end}`, `${one} then ${other} ${end}`]) assert.equal(modes(text), one, text);
    }
    for (const no of ["no", "without", "never"]) for (const [open, close] of [["(", ")"], ["[", "]"], ["(*", "*)"], ["(_", "_)"]] as const) {
      for (const join of joins) assert.equal(modes(`${open}${no} dis${close} ${join}adv`), "adv", `${no} ${join}`);
      // One outside brackets and one in them are two thoughts, but for a word or a mark that joins them.
      for (const text of [`${no} dis ${open}adv${close}`, `${no} *dis* ${open}adv${close}`, `${no} _dis_ ${open}adv${close}`]) assert.equal(modes(text), "adv", text);
      for (const join of joins.slice(1)) assert.equal(modes(`${no} dis ${join}${open}adv${close}`), "", `${no} ${join}`);
    }
    for (const [text, kinds] of [
      ["no adv (dis from fog)", "dis"], ["no dis. adv", "adv"], ["no adv. dis from fog", "dis"], ["no adv: dis from fog", "dis"], ["adv (dis from fog)", "adv dis"],
      ["adv (dis) canceled", "adv"], ["(adv) dis canceled", "adv"], ["*adv* (dis) canceled", "adv"], ["(adv) *dis* canceled", "adv"], ["adv and (dis) canceled", "adv dis"], ["(adv) and dis canceled", "adv dis"], ["(adv) dis Lost Mine", "adv dis"],
      ["adv n goblins", "adv"], ["adv nearby dis canceled", "adv"], ["adv 5 dis canceled", "adv"], ["adv vs Lost dis", "adv dis"], ["no adv | dis", ""], ["adv vs.dis canceled", "adv dis"],
    ] as const) assert.equal(modes(text), kinds, text);
    for (const [text, label] of [["adv (dis from fog)", "(from fog)"], ["adv vs Lost dis", "vs Lost"], ["adv 5 dis Stealth", "5 Stealth"], ["(adv) (dis) canceled", "canceled"], ["no adv | dis", "no adv | dis"]] as const) {
      const read = parseRollText(`1d20+5 ${text}`);
      assert.equal(read.ok && read.label, label, text);
    }
  });

  test("a joined pair reads the same wherever its brackets stand, with any mode pressed under Next roll", () => {
    const pressed = ["adv", "dis", undefined] as const;
    const read = (text: string) => {
      const typed = parseRollText(`1d20 ${text}`);
      assert.ok(typed.ok, text);
      return pressed.map((kind) => resolveAdvantage([...typed.sources, ...(kind ? [{ kind, from: "pressed" }] : [])]));
    };
    const joins = [" and ", " or ", " nor ", " n ", " plus ", " minus ", " vs ", " vs. ", " against ", "/", " / ", " | ", " & ", " + ", " - ", " -> ", "&", " and/or ", " ", "  "];
    for (const head of ["", "no ", "without any ", "Lost "]) for (const [one, other] of [["adv", "dis"], ["dis", "adv"], ["with adv", "dis"], ["dis", "dis"]] as const) for (const join of joins) for (const tail of ["", " Stealth", " canceled", " cancel", " are lost", " doesn't apply", " canceled by fog", " (canceled)", ", hurried"]) {
      const bare = read(`${head}${one}${join}${other}${tail}`);
      for (const [open, close] of [["(", ")"], ["[", "]"], ["(*", "*)"]] as const) {
        // With only a space between them, one in brackets and one outside are two thoughts.
        const shapes = [`${open}${one}${close}${join}${open}${other}${close}`, `${open}${one}${join}${other}${close}`, ...(join.trim() === "" ? [] : [`${open}${one}${close}${join}${other}`, `${one}${join}${open}${other}${close}`])];
        for (const shape of shapes) assert.deepEqual(read(`${head}${shape}${tail}`), bare, `${head}${shape}${tail}`);
        // The same within parentheses that hold the words behind it too.
        for (const shape of shapes) assert.deepEqual(read(`(${head}${shape}${tail})`), read(`(${head}${one}${join}${other}${tail})`), `(${head}${shape}${tail})`);
      }
    }
  });

  test("a long run of what joins two modes is read at once", () => {
    const words = ["and", "or", "nor", "n", "plus", "minus", "vs", "vs.", "versus", "against", "with", "w/", "but", "can't see", "*", "_", "|", ".", " ", "", ",", "(adv)", "(", ")", "adv", "no"];
    // One word that can be read in two ways doubles the time at each repeat, to many seconds here.
    for (const one of words) for (const two of words) for (const gap of ["", " "]) for (const lead of ["adv ", "(adv) ", "(adv but "]) for (const end of ["x", " (x)", " dis canceled"]) {
      const text = `1d20 ${lead}${`${one}${gap}${two}${gap}`.repeat(28)}${end}`;
      const started = performance.now();
      parseRollText(text);
      assert.ok(performance.now() - started < 1000, text);
    }
  });

  test("two modes in parentheses each keep their reason and count both", () => {
    const reasons = ["", "because I can't see", "from no cover", "while not hidden", "in fog", "against lost souls"];
    for (const join of ["but", "and", ", but", ",", ";"]) for (const one of reasons) for (const two of reasons) for (const [a, b] of [["adv", "dis"], ["with disadvantage", "with advantage"]] as const) {
      const inside = [a, one, join, b, two].filter(Boolean).join(" ").replace(/ ([,;])/g, "$1");
      const read = parseRollText(`1d20+5 Stealth (${inside})`);
      assert.deepEqual(read.ok && read.sources.map((source) => source.kind).sort(), ["adv", "dis"], inside);
    }
    for (const inside of ["adv but not dis", "adv and no dis", "adv from help, not dis"]) {
      const read = parseRollText(`1d20+5 Stealth (${inside})`);
      assert.deepEqual(read.ok && read.sources, [{ kind: "adv", from: "typed" }], inside);
    }
  });

  test("a mode in parentheses keeps to its own part of them and not to its reason", () => {
    const reasons = ["because", "since", "if", "unless", "when", "whenever", "while", "whilst", "whereas", "until", "till", "where", "as", "after", "before", "once", "although", "though", "so", "given", "from", "for", "by", "due to", "thanks to", "on", "against", "vs", "versus", "to", "of", "in", "inside", "outside", "at", "with", "near", "beside", "behind", "between", "around", "under", "below", "above", "through", "via", "using", "during", "except"];
    for (const [inside, label] of [
      ["adv", ""],
      ["with advantage", ""],
      ["adv from help", "(from help)"],
      ["adv, no dis", "(no dis)"],
      ["no dis, adv", "(no dis)"],
      ["no dis; adv", "(no dis)"],
      ["adv because not seen", "(because not seen)"],
      ["adv, target not hidden", "(target not hidden)"],
      ["adv, inspiration used up", "(inspiration used up)"],
      ["adv from help because dis doesn't apply", "(from help because dis doesn't apply)"],
      ["adv from help since the fog is gone", "(from help since the fog is gone)"],
      ["adv from help, inspiration used up", "(from help, inspiration used up)"],
      ["adv; map lost here", "(map lost here)"],
      ["adv in casino", "(in casino)"],
      ["adv under cover", "(under cover)"],
      ["adv vs giant", "(vs giant)"],
      ["adv while silent", "(while silent)"],
      ["adv on the hunt", "(on the hunt)"],
      ["adv vs overlord", "(vs overlord)"],
      ["adv in Nome", "(in Nome)"],
      ["with advantage while they can't see me", "(while they can't see me)"],
      ["with adv unless he isn't there", "(unless he isn't there)"],
      ["with adv on the goblin that isn't prone", "(on the goblin that isn't prone)"],
      ["with adv against those who aren't awake", "(against those who aren't awake)"],
      ["I have adv over them", "(I have over them)"],
      ["has adv but no cover", "(has but no cover)"],
      ["with adv and no cover", "(no cover)"],
      ["with adv until the light is gone", "(until the light is gone)"],
      ["adv because dis was canceled", "(because dis was canceled)"],
      ["adv on expired potions", "(on expired potions)"],
      ["I have adv over it", "(I have over it)"],
      ["adv vs notable foe", "(vs notable foe)"],
      ...reasons.map((reason) => [`adv ${reason} no cover`, `(${reason} no cover)`] as const),
      ...reasons.map((reason) => [`adv ${reason} lost map`, `(${reason} lost map)`] as const),
    ] as const) {
      assert.deepEqual(parseRollText(`1d20+5 Stealth (${inside})`), { ok: true, formula: formula("1d20+5"), sources: [{ kind: "adv", from: "typed" }], label: `Stealth ${label}`.trim() }, inside);
    }
    for (const [text, label] of [["(not hidden) adv", "(not hidden)"], ["(adv) not hidden", "not hidden"], ["Stealth) not hidden (adv)", "Stealth) not hidden"], ["(lost) map (adv), no cover", "(lost) map, no cover"]] as const) {
      assert.deepEqual(parseRollText(`1d20+5 ${text}`), { ok: true, formula: formula("1d20+5"), sources: [{ kind: "adv", from: "typed" }], label }, text);
    }
  });

  test("a negation with its verb behind a mode stands on its own, whatever follows", () => {
    for (const mode of ["adv", "Advantage", "dis", "at disadvantage", "(adv)", "*dis*"]) for (const not of ["doesn't", "doesn\u2019t", "doesnt", "does not", "didn't", "did not", "don't", "do not", "isn't", "is not", "not", "no longer", "is no longer", "cannot", "can't", "can not", "won't", "will not", "would not"]) {
      for (const verb of ["apply", "applies", "applied", "applicable", "count", "counts", "counted", "work", "works", "working", "help", "helps", "helped"]) for (const end of ["", " here", " the goblin", ", hurried", " Lost Mine"]) {
        const label = `Stealth ${mode} ${not} ${verb}${end}`;
        assert.deepEqual(parseRollText(`1d20+5 ${label}`), { ok: true, formula: formula("1d20+5"), sources: [], label }, label);
      }
    }
    for (const [text, label] of [["adv not hidden", "not hidden"], ["adv, not applesauce", "not applesauce"], ["adv no help", "no help"], ["adv isn't lost", "isn't lost"], ["adv Helpful Hands", "Helpful Hands"], ["adv not workshop", "not workshop"]] as const) {
      assert.deepEqual(parseRollText(`1d20+5 ${text}`), { ok: true, formula: formula("1d20+5"), sources: [{ kind: "adv", from: "typed" }], label }, text);
    }
  });

  test("a mode beside a refused one, two that cancel, and a name with such words keep theirs", () => {
    for (const [text, kinds, label] of [
      ["adv, no dis", "adv", "no dis"],
      ["no dis, adv", "adv", "no dis"],
      ["no adv, dis", "dis", "no adv"],
      ["adv, dis canceled", "adv", "dis canceled"],
      ["adv canceled, dis", "dis", "adv canceled"],
      ["adv but dis canceled", "adv", "but dis canceled"],
      ["adv gone now dis", "dis", "adv gone now"],
      ["adv cancels dis", "adv dis", "cancels"],
      ["dis canceled by adv", "dis adv", "canceled by"],
      ["adv canceled by my dis", "adv dis", "canceled by my"],
      ["adv canceled by the dis", "adv dis", "canceled by the"],
      ["adv canceled (dis)", "adv dis", "canceled"],
      ["adv and dis cancel", "adv dis", "cancel"],
      ["(adv) and (dis) cancel", "adv dis", "cancel"],
      ["adv/dis cancelled", "adv dis", "cancelled"],
      // Side by side they go together as well: neither may stay alone and tilt the roll.
      ["adv dis Cancelled", "adv dis", "Cancelled"],
      ["dis adv lost", "dis adv", "lost"],
      ["with adv with dis canceled", "adv dis", "canceled"],
      ["adv - dis canceled", "adv dis", "canceled"],
      ["adv - dis Stealth", "adv dis", "Stealth"],
      ["adv dis doesn't apply", "adv dis", "doesn't apply"],
      ["no adv dis", "", "no adv dis"],
      ["without dis - adv", "", "without dis - adv"],
      ["adv and Restrained's dis cancel", "adv dis", "Restrained's cancel"],
      ["any dis and the adv cancels", "dis adv", "any and the cancels"],
      ["adv and my dis canceled", "adv", "my dis canceled"],
      ["adv, more adv cancel", "adv", "more adv cancel"],
      ["adv + dis canceled", "adv dis", "canceled"],
      ["(adv) and (dis) canceled", "adv dis", "canceled"],
      ["adv cancels the dis", "adv dis", "cancels the"],
      ["no - adv", "adv", "no"],
      ["adv + dis cancel each other", "adv dis", "cancel each other"],
      ["Lost Mine check adv", "adv", "Lost Mine check"],
      ["Lost Mine check (adv)", "adv", "Lost Mine check"],
      ["No Man's Land survival adv", "adv", "No Man's Land survival"],
      ["Never Winter lore (adv)", "adv", "Never Winter lore"],
      ["Cancel spell check, adv", "adv", "Cancel spell check"],
      ["Lost (adv)", "adv", "Lost"],
      ["casino adv", "adv", "casino"],
      ["Piano, adv", "adv", "Piano"],
      ["no, adv", "adv", "no"],
      ["no cover, adv", "adv", "no cover"],
      ["no longer hidden adv", "adv", "no longer hidden"],
      ["adv Lost Mine check", "adv", "Lost Mine check"],
      ["adv, Lost Mine check", "adv", "Lost Mine check"],
      ["adv Lost-Mine check", "adv", "Lost-Mine check"],
      ["adv Cancel spell check", "adv", "Cancel spell check"],
      ["(adv) Gone Girl trivia", "adv", "Gone Girl trivia"],
      ["adv Lost and Found", "adv", "Lost and Found"],
      ["adv ignoring cover", "adv", "ignoring cover"],
      ["adv cancellation check", "adv", "cancellation check"],
      ["adv is good", "adv", "is good"],
      ["adv Stealth, lost", "adv", "Stealth, lost"],
    ] as const) {
      const typed = parseRollText(`1d20+5 ${text}`);
      assert.ok(typed.ok);
      assert.deepEqual([typed.sources.map((source) => source.kind).join(" "), typed.label], [kinds, label], text);
    }
  });

  test("a mode is gone that the words say to ignore, or that ended, whatever it came from", () => {
    for (const [words, kinds, label] of [
      ["ignore dis, adv", "adv", "ignore dis"],
      ["adv, ignoring the dis", "adv", "ignoring the dis"],
      ["adv ignores dis", "adv", "ignores dis"],
      ["ignore adv", "", "ignore adv"],
      ["adv ignoring cover", "adv", "ignoring cover"],
      ["adv expired", "", "adv expired"],
      ["adv ended last turn", "", "adv ended last turn"],
      ["adv dropped, dis", "dis", "adv dropped"],
      ["dis is over", "", "dis is over"],
      ["adv from help expired", "", "adv from help expired"],
      ["adv lost", "", "adv lost"],
      ["adv from the cleric's bless doesn't apply", "", "adv from the cleric's bless doesn't apply"],
      ["adv from help canceled by dis", "adv dis", "from help canceled by"],
      ["adv from help dis lost", "adv", "from help dis lost"],
      // What the mode comes from is lost, and the mode may stand.
      ["adv from help lost", "adv", "from help lost"],
      ["dis from light gone", "dis", "from light gone"],
      ["adv from shield dropped", "adv", "from shield dropped"],
      ["adv from cover was removed", "adv", "from cover was removed"],
      // What the words deny is the end.
      ["adv from Faerie Fire hasn't ended", "adv", "from Faerie Fire hasn't ended"],
      ["adv from Help not lost", "adv", "from Help not lost"],
      ["adv from Faerie Fire never ended", "adv", "from Faerie Fire never ended"],
      ["adv from Help no more lost", "adv", "from Help no more lost"],
      ["dis from poison isn't gone", "dis", "from poison isn't gone"],
      ["dis due to the fog wasnt removed", "dis", "due to the fog wasnt removed"],
      ["adv from help no longer counts", "", "adv from help no longer counts"],
      // Names with such words.
      ["adv expired potions", "adv", "expired potions"],
      ["adv over the wall", "adv", "over the wall"],
      ["adv from Lost Mine check", "adv", "from Lost Mine check"],
      ["adv from help since the fog is gone", "adv", "from help since the fog is gone"],
    ] as const) {
      const typed = parseRollText(`1d20+5 ${words}`);
      assert.deepEqual(typed.ok && [typed.sources.map((source) => source.kind).join(" "), typed.label], [kinds, label], words);
    }
  });

  test("of two modes side by side, one with a word that leads to it stands on its own beside a refused one", () => {
    for (const [words, kinds] of [["without dis with adv", "adv"], ["no adv at dis", "dis"], ["no dis w/ adv", "adv"], ["(without dis with adv)", "adv"], ["(no dis) with adv", "adv"], ["without dis with adv canceled", ""], ["with adv with dis canceled", "adv dis"], ["no dis or with adv", ""]] as const) assert.equal(modes(words), kinds, words);
    // With nothing to tell, the reader that can ask does.
    for (const [words, unclear] of [["no dis adv", "no dis adv"], ["Stealth, no adv dis", "no adv dis"], ["(without any adv disadvantage)", "without any adv disadvantage"], ["no dis, adv", undefined], ["no dis or adv", undefined], ["no dis with adv", undefined], ["adv dis", undefined], ["no adv dis canceled", undefined], ["no adv adv", undefined], ["no dis-adv", undefined]] as const) assert.equal(unclearModes(words), unclear, words);
  });

  test("an extra needs no die, and a bare first term adds", () => {
    const plus = parseExtra("1d4");
    assert.ok(plus.ok);
    assert.equal(formatFormula(plus.formula), "1d4");
    const minus = parseExtra("-4");
    assert.ok(minus.ok);
    assert.deepEqual(minus.formula, [{ kind: "number", sign: -1, value: 4 }]);
    assert.equal(parseExtra("+1d4-1").ok, true);
    assert.deepEqual(parseExtra("1d4 bless"), { ok: false, error: FORMULA_ERRORS.other });
    assert.deepEqual(parseExtra(""), { ok: false, error: FORMULA_ERRORS.other });
    assert.deepEqual(parseExtra("+1".repeat(21)), { ok: false, error: FORMULA_ERRORS.long });
  });
});

describe("advantage on the dice (3.4)", () => {
  test("a mode turns the formula's one positive 1d20 into two, keeping the higher or the lower", () => {
    const adv = applyMode(formula("1d20+5"), "adv");
    assert.ok(adv.ok);
    assert.equal(formatFormula(adv.formula), "2d20kh1+5");
    assert.equal(formatFormula(adv.formula, "adv"), "1d20+5 with Advantage");
    const dis = applyMode(formula("1d20+5+1d4"), "dis");
    assert.ok(dis.ok);
    assert.equal(formatFormula(dis.formula), "2d20kl1+5+1d4");
    assert.equal(formatFormula(dis.formula, "dis"), "1d20+5+1d4 with Disadvantage");
  });

  test("a roll without exactly one such d20 is refused", () => {
    for (const text of ["2d6+3", "2d20", "1d20kh1", "-1d20", "1d20+1d20"]) {
      assert.deepEqual(applyMode(formula(text), "adv"), { ok: false, error: FORMULA_ERRORS.mode }, text);
    }
  });

  test("advantage's second d20 counts against the 100 dice", () => {
    assert.deepEqual(applyMode(formula("1d20+99d4"), "adv"), { ok: false, error: FORMULA_ERRORS.dice });
    assert.equal(applyMode(formula("1d20+98d4"), "adv").ok, true);
  });

  test("advantage's longer d20 counts against the 100 characters, so the text as rolled still reads", () => {
    const long = `1d20${"+1000".repeat(18)}+300`;
    assert.equal(canonical(long).length, 98);
    assert.deepEqual(applyMode(formula(long), "adv"), { ok: false, error: FORMULA_ERRORS.long });
    assert.deepEqual(applyMode(formula(long), "dis"), { ok: false, error: FORMULA_ERRORS.long });
    const fits = `1d20${"+1000".repeat(18)}+3`;
    assert.equal(canonical(fits).length, 96);
    const applied = applyMode(formula(fits), "adv");
    assert.ok(applied.ok);
    assert.equal(formatFormula(applied.formula).length, 99);
  });

  test("d20Formula writes a bonus, and a mode as rolled", () => {
    assert.equal(d20Formula(5), "1d20+5");
    assert.equal(d20Formula(-1), "1d20-1");
    assert.equal(d20Formula(0), "1d20");
    assert.equal(d20Formula(3, "adv"), "2d20kh1+3");
    assert.equal(d20Formula(0, "dis"), "2d20kl1");
  });
});

describe("the cancel rule (3.3)", () => {
  const SOURCES: AdvantageSource[] = [
    { kind: "adv", from: "pressed" },
    { kind: "adv", from: "typed" },
    { kind: "dis", from: "restrained" },
    { kind: "dis", from: "typed" },
  ];

  /** Every ordered pick of up to three sources from SOURCES, repeats of a source included. */
  function mixes(): AdvantageSource[][] {
    const out: AdvantageSource[][] = [[]];
    for (const a of SOURCES) {
      out.push([a]);
      for (const b of SOURCES) {
        out.push([a, b]);
        for (const c of SOURCES) out.push([a, b, c]);
      }
    }
    return out;
  }

  test("any advantage with any disadvantage rolls normally, in every order, however many of each", () => {
    for (const mix of mixes()) {
      const adv = mix.some((s) => s.kind === "adv");
      const dis = mix.some((s) => s.kind === "dis");
      const expected = adv && !dis ? "adv" : dis && !adv ? "dis" : undefined;
      assert.equal(resolveAdvantage(mix), expected, JSON.stringify(mix));
      assert.equal(resolveAdvantage([...mix].reverse()), expected, "order never matters");
      assert.deepEqual(advantageFields(mix), expected ? { mode: expected } : adv && dis ? { cancelled: true } : {});
    }
  });

  test("typed words combine with the other sources: Hasted and Restrained, then Advantage pressed", () => {
    const typed = parseRollText("1d20+5 adv dis");
    assert.ok(typed.ok);
    assert.equal(resolveAdvantage(typed.sources), undefined);
    assert.equal(resolveAdvantage([{ kind: "adv", from: "hasted" }, { kind: "dis", from: "restrained" }, { kind: "adv", from: "pressed" }]), undefined);
  });
});

describe("helpers for docs 3 and 4", () => {
  test("doubleDice doubles every dice term's count, and a keep's n", () => {
    assert.equal(formatFormula(doubleDice(formula("2d6+1d8+3"))), "4d6+2d8+3");
    assert.equal(formatFormula(doubleDice(formula("4d6kh3"))), "8d6kh6");
  });

  test("a quick die adds to its kind or joins the formula, and keeps the words", () => {
    assert.equal(addDie("", 20), "1d20");
    assert.equal(addDie("d6", 6), "2d6");
    assert.equal(addDie("2d6", 8), "2d6+1d8");
    assert.equal(addDie("2d6+3 fire", 6), "3d6+3 fire");
    assert.equal(addDie("1d20+5 Stealth adv", 4), "1d20+5+1d4 Stealth adv");
    assert.equal(addDie("4d6kh3", 6), "4d6kh3+1d6", "a keep is its own roll");
    assert.equal(addDie("fire", 6), "1d6 fire");
    assert.equal(addDie("2d6+", 8), "2d6+1d8");
    assert.equal(addDie("4d6k3", 6), "4d6k3+1d6", "a typo is left for the reading to name");
  });
});
