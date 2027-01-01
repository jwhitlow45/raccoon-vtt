import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { CONDITION_KEYS } from "../model.ts";
import { CONDITIONS, EXHAUSTION_MAX_LEVEL } from "./conditions.ts";

describe("conditions", () => {
  test("all 15 conditions have a name, a summary and the SRD text", () => {
    assert.equal(CONDITION_KEYS.length, 15);
    assert.deepEqual(Object.keys(CONDITIONS).sort(), [...CONDITION_KEYS].sort());
    for (const key of CONDITION_KEYS) {
      const c = CONDITIONS[key];
      assert.equal(c.key, key);
      assert.equal(c.name.toLowerCase(), key);
      assert.ok(c.summary.length > 10 && c.summary.length <= 200, `${key} summary length`);
      assert.match(c.rules.text, new RegExp(`^While you have the ${c.name} condition, you experience the following effects?\\.`));
      assert.equal(c.rules.source, "Rules Glossary, condition");
    }
  });

  test("summaries follow the house style", () => {
    for (const c of Object.values(CONDITIONS)) {
      assert.doesNotMatch(c.summary, /[;\u2014]/, `${c.key} summary`);
    }
  });

  test("rules text matches SRD 5.2.1", () => {
    assert.match(CONDITIONS.blinded.rules.text, /\*\*Can’t See\.\*\* You can’t see and automatically fail any ability check that requires sight\./);
    assert.match(CONDITIONS.prone.rules.text, /half your Speed \(round down\) to right yourself/);
    assert.match(CONDITIONS.incapacitated.rules.text, /\*\*Surprised\.\*\* If you’re Incapacitated when you roll Initiative, you have Disadvantage on the roll\./);
    assert.match(CONDITIONS.grappled.rules.text, /\*\*Attacks Affected\.\*\* You have Disadvantage on attack rolls against any target other than the grappler\./);
    assert.match(CONDITIONS.exhaustion.rules.text, /the roll is reduced by 2 times your Exhaustion level/);
    assert.match(CONDITIONS.exhaustion.rules.text, /reduced by a number of feet equal to 5 times your Exhaustion level/);
    assert.match(CONDITIONS.exhaustion.rules.text, /You die if your Exhaustion level is 6\./);
    assert.equal(EXHAUSTION_MAX_LEVEL, 6);
  });
});
