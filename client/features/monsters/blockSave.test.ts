import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { StatBlock } from "#shared/model.ts";
import { emptyStatBlock } from "#shared/statBlock.ts";
import { BLOCK_SAVES_TOO_FAST } from "#shared/limits.ts";
import type { OpAnswer, UnknownCause } from "../../state/types.ts";
import { answerSave, markSent, openSave, planSave, saveGone, saveHeld, settleSave, type BlockSave, type BlockLive, type SaveResult } from "./blockSave.ts";
import { isDirty } from "./draft.ts";

const block = (over: Partial<StatBlock> = {}): StatBlock => ({ ...emptyStatBlock(), name: "Moth Spirit", ac: 12, ...over });
const live = (stored: StatBlock | undefined, snapshots = 1): BlockLive => ({ stored, snapshots });

/** Plans and sends a create, as the editor's Save does when the op goes out. */
function send(save: BlockSave, draft: StatBlock, view: BlockLive): BlockSave {
  const { save: planned, intent } = planSave(save, view);
  assert.equal(intent.kind, "create");
  return markSent(planned, draft);
}

describe("a new companion stat block's first save (docs/design/design-v1-companion-stat-blocks.md 6.2)", () => {
  test("a create, taken, closes the editor with the base on what it stored", () => {
    const draft = block();
    const sent = send(openSave(null), draft, live(undefined));
    assert.ok(saveHeld(sent));
    assert.deepEqual(planSave(sent, live(undefined)).intent, { kind: "busy" }, "a second Save sends nothing while one waits");
    const answered = answerSave(sent, { answer: "taken" }, draft, live(draft), "Bree's stat blocks");
    assert.deepEqual(answered.result, { kind: "saved" });
    assert.deepEqual(answered.save.base, draft);
  });

  test("a block that was there already is an edit made from the block as it opened, whatever a co-owner changed since", () => {
    const opened = block();
    assert.deepEqual(planSave(openSave(opened), live(block({ languages: "Sylvan" }))).intent, { kind: "update", base: opened });
  });

  test("a lost create the reconnect's snapshot shows was stored: saved", () => {
    const draft = block();
    const sent = send(openSave(null), draft, live(undefined));
    assert.deepEqual(answerSave(sent, { answer: "unknown", cause: "snapshot" }, draft, live(draft, 2), "Bree's stat blocks").result, { kind: "saved" });
  });

  test("a lost create the snapshot does not show was not stored: the draft stays and Save sends the create again", () => {
    const draft = block();
    const sent = send(openSave(null), draft, live(undefined));
    const lost = answerSave(sent, { answer: "unknown", cause: "snapshot" }, draft, live(undefined, 2), "Bree's stat blocks");
    assert.deepEqual(lost.result, { kind: "problem", text: "The connection dropped before this stat block was saved. Save it again." });
    assert.equal(planSave(lost.save, live(undefined, 2)).intent.kind, "create");
  });

  test("a create dropped as too old waits for the next snapshot, sending nothing, and then reads it", () => {
    const draft = block();
    const sent = send(openSave(null), draft, live(undefined, 3));
    const lost = answerSave(sent, { answer: "unknown", cause: "expired" }, draft, live(undefined, 3), "Bree's stat blocks");
    assert.deepEqual(lost.result, { kind: "checking" });
    assert.deepEqual(planSave(lost.save, live(undefined, 3)).intent, { kind: "busy" }, "no second create while the first may still land");
    assert.equal(settleSave(lost.save, draft, live(undefined, 3)).result, null, "the same snapshot says nothing new");
    assert.deepEqual(settleSave(lost.save, draft, live(draft, 4)).result, { kind: "saved" });
    assert.equal(settleSave(lost.save, draft, live(undefined, 4)).result?.kind, "problem");
  });

  test("a create that landed after a lost answer saves a later change as an edit of what it created", () => {
    const first = block({ ac: 12 });
    const sent = send(openSave(null), first, live(undefined));
    const lost = answerSave(sent, { answer: "unknown", cause: "snapshot" }, first, live(undefined, 2), "Bree's stat blocks");
    const again = planSave(lost.save, live(block({ ac: 12, languages: "Sylvan" }), 3));
    assert.deepEqual(again.intent, { kind: "update", base: first });
    assert.deepEqual(again.save.base, first);
  });

  test("an answer for an older draft advances the base and keeps the editor open", () => {
    const sentDraft = block({ ac: 13 });
    const sent = send(openSave(null), sentDraft, live(undefined));
    const answered = answerSave(sent, { answer: "taken" }, block({ ac: 15 }), live(sentDraft), "Bree's stat blocks");
    assert.deepEqual(answered.result, { kind: "kept" });
    assert.deepEqual(planSave(answered.save, live(sentDraft)).intent, { kind: "update", base: sentDraft }, "the rest goes as an edit of what was stored");
  });

  test("a refusal keeps the draft with the server's words, and the saves budget keeps Save off for a refill", () => {
    const draft = block();
    const sent = send(openSave(null), draft, live(undefined));
    const capped = answerSave(sent, { answer: "refused", refusal: { message: "Bree keeps at most 100 stat blocks" } }, draft, live(undefined), "Bree's stat blocks");
    assert.deepEqual(capped.result, { kind: "problem", text: "Bree keeps at most 100 stat blocks." });
    const fast = answerSave(sent, { answer: "refused", refusal: { message: BLOCK_SAVES_TOO_FAST } }, draft, live(undefined), "Bree's stat blocks");
    assert.equal(fast.result.kind === "problem" && typeof fast.result.retryInMs, "number");
    assert.ok(!saveHeld(capped.save));
  });

  test("gone: a block deleted or no longer the viewer's, or a new block's character no longer theirs, and never while an answer is awaited", () => {
    assert.equal(saveGone(openSave(block()), live(undefined), true), true, "opened, then gone from the view");
    assert.equal(saveGone(openSave(block()), live(block()), true), false);
    assert.equal(saveGone(openSave(null), live(undefined), false), true, "a new block whose character left");
    assert.equal(saveGone(openSave(null), live(undefined), true), false);
    assert.equal(saveGone(send(openSave(null), block(), live(undefined)), live(undefined), false), false);
  });

  test("dirty reads the draft against the block as the editor opened, so a co-owner's edit then Cancel closes", () => {
    const opened = block({ ac: 12 });
    // The co-owner's AC 14 arrives in the view. The editor's draft is still what it opened with.
    assert.equal(isDirty(opened, opened, ""), false);
    assert.equal(isDirty(opened, block({ ac: 14 }), ""), true);
    assert.equal(isDirty(opened, opened, "Owl"), true, "text in the paste box counts");
  });
});

/** xorshift32, so a failing sequence can be run again from its seed. */
function seeded(seed: number): () => number {
  let x = seed || 1;
  return () => {
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    return (x >>> 0) / 0x1_0000_0000;
  };
}

/**
 * Many random runs of one new block's editor against a model of the server
 * and the store's queue: edits, saves, the create delivered and answered, its
 * answer lost to a dropped connection, dropped as too old, snapshots, a
 * co-owner's edits, the block deleted, the character's ownership lost and
 * back, and Discard. What holds in every run:
 *
 * 1. It closes as saved only when the draft it holds is what its create stored.
 * 2. A create is never sent while one is unanswered or unsure, nor once the
 *    server holds the block: the server never sees an id already in use.
 * 3. An edit is made from what this editor's create stored, never from what
 *    a co-owner made of it, whose change edits/kept.ts then keeps.
 * 4. Nothing is sent after it closes, and it never waits forever: once the
 *    connection settles it is either closed, gone, or free to save.
 */
describe("a new stat block's first save, through random sequences (process rule: state machines)", () => {
  type Queued = { draft: StatBlock; delivered: boolean; result?: "taken" | "refused" };

  function run(seed: number): void {
    const random = seeded(seed);
    const pick = <T,>(list: readonly T[]): T => list[Math.floor(random() * list.length)]!;
    const trace: string[] = [];
    const fail = (message: string): never => assert.fail(`seed ${seed}: ${message}\n${trace.join("\n")}`);

    const server = { stored: null as StatBlock | null, created: null as StatBlock | null, owned: true, inUse: 0 };
    let connected = true;
    let snapshots = 1;
    let viewStored: StatBlock | undefined;
    // The editor reads whether the character is the viewer's from its view, which lags the server while the connection is down.
    let viewOwned = true;
    let queue: Queued[] = [];
    let save = openSave(null);
    let draft = block({ name: "Wisp" });
    let open = true;

    const view = (): BlockLive => ({ stored: viewStored, snapshots });
    const refresh = () => {
      viewStored = server.owned ? (server.stored ?? undefined) : undefined;
      viewOwned = server.owned;
    };
    const handle = (next: { save: BlockSave; result: SaveResult | null }) => {
      save = next.save;
      if (next.result?.kind !== "saved") return;
      if (server.created !== draft) fail("closed as saved with a draft that no create stored");
      open = false;
    };
    const onAnswer = (answer: OpAnswer, cause?: UnknownCause) => {
      if (open) handle(answerSave(save, { answer, ...(answer === "refused" ? { refusal: { message: "refused" } } : {}), ...(cause ? { cause } : {}) }, draft, view(), "Bree's stat blocks"));
    };
    const apply = (q: Queued) => {
      if (server.stored) server.inUse += 1;
      if (server.stored || !server.owned) q.result = "refused";
      else {
        server.stored = q.draft;
        server.created = q.draft;
        q.result = "taken";
      }
      q.delivered = true;
    };
    const reconnect = () => {
      connected = true;
      // The snapshot covers every op the server took: their answers are lost and told after it, as store.ts applySnapshot does.
      const settled = queue.filter((q) => q.delivered);
      queue = queue.filter((q) => !q.delivered);
      snapshot();
      settled.forEach(() => onAnswer("unknown", "snapshot"));
    };
    const snapshot = () => {
      snapshots += 1;
      refresh();
      if (open) handle(settleSave(save, draft, view()));
    };

    for (let step = 0; step < 60; step++) {
      const event = pick(["edit", "save", "save", "deliver", "deliver", "ack", "ack", "drop", "reconnect", "expire", "coOwner", "delete", "ownership", "discard", "resync"] as const);
      trace.push(`${step} ${event}`);
      switch (event) {
        case "edit":
          // The fields are held while the create waits (MonsterEditor's Held).
          if (open && !saveHeld(save)) draft = { ...draft, ac: pick([12, 13, 14]) };
          break;
        case "save": {
          if (!open || saveGone(save, view(), viewOwned)) break;
          const planned = planSave(save, view());
          save = planned.save;
          if (planned.intent.kind === "create") {
            if (server.stored || queue.length > 0) fail("a create sent while the block exists or another is unanswered");
            queue.push({ draft, delivered: false });
            save = markSent(save, draft);
          } else if (planned.intent.kind === "update" && planned.intent.base !== server.created) fail("an edit made from something other than what was created");
          break;
        }
        case "deliver":
          if (connected && queue[0] && !queue[0].delivered) {
            apply(queue[0]);
            refresh();
          }
          break;
        case "ack":
          if (connected && queue[0]?.delivered) onAnswer(queue.shift()!.result!);
          break;
        case "drop":
          connected = false;
          break;
        case "expire":
          // Ops too old to send are dropped while the store prepares its hello, before the snapshot: some may have been delivered on the old socket.
          if (!connected && queue.length > 0) {
            const q = queue.shift()!;
            if (!q.delivered && random() < 0.5) apply(q);
            onAnswer("unknown", "expired");
          }
          break;
        case "reconnect":
          if (!connected) reconnect();
          break;
        case "resync":
          if (connected) snapshot();
          break;
        case "coOwner":
          if (server.stored) {
            server.stored = { ...server.stored, ...(random() < 0.5 ? { languages: pick(["Sylvan", "Common", ""]) } : { ac: pick([12, 13, 14]) }) };
            if (connected) refresh();
          }
          break;
        case "delete":
          // Deleted, its id is never used again, so the run has nothing more to say.
          if (random() < 0.1 && server.stored) return;
          break;
        case "ownership":
          server.owned = !server.owned;
          if (connected) refresh();
          break;
        case "discard":
          if (random() < 0.1) open = false;
          break;
      }
      const b = (x: StatBlock | null | undefined) => (x ? `${x.name}/${x.ac}` : "-");
      trace[trace.length - 1] += ` open=${open} pending=${b(save.pending)} unsure=${save.unsure ? "y" : "n"} base=${b(save.base)} draft=${b(draft)} server=${b(server.stored)} view=${b(viewStored)} owned=${server.owned}/${viewOwned} up=${connected} queue=${queue.map((q) => (q.delivered ? "!" : ".")).join("")}`;
    }

    if (!connected) reconnect();
    for (const q of queue.splice(0)) {
      if (!q.delivered) apply(q);
      refresh();
      onAnswer(q.result!);
    }
    snapshot();
    if (open && saveHeld(save)) fail("still waiting once everything settled");
    if (server.inUse > 0) fail("the server saw a create for an id in use");
  }

  test("5000 random runs", () => {
    for (let seed = 1; seed <= 5000; seed++) run(seed);
  });
});
