import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { ApiError, toApiError } from "../lib/api.ts";
import { theme } from "../lib/theme.ts";
import { ROOM_FULL, ROOM_STILL_FULL } from "./joinChallenge.ts";
import { claimRefusal, dmChoices, tryAgain } from "./claimRefusal.ts";

describe("the words for a limit on claims", () => {
  test("a 429 names no address, since the room's hourly count of joins and claims refuses it too", () => {
    for (const kind of ["dm", "invite"] as const) {
      const phase = claimRefusal(kind, new ApiError(429, "x", "rate_limited", null)).phase;
      assert.ok(phase.kind === "error");
      assert.equal(phase.message, "Too many tries. Wait a few minutes and open the link again.");
    }
  });

  test("a 429 with a Retry-After names that wait, read from the server's answer as the page reads it (R3-1)", async () => {
    const words = async (retryAfter: string) => {
      const answer = new Response(JSON.stringify({ error: "rate_limited" }), { status: 429, headers: { "content-type": "application/json", "retry-after": retryAfter } });
      const phase = claimRefusal("invite", await toApiError(answer)).phase;
      return phase.kind === "error" ? phase.message : phase.kind;
    };
    // The 15 minute hold after wrong DM keys, and the route limit's next minute.
    assert.equal(await words("900"), "Too many tries. Wait 15 minutes and open the link again.");
    assert.equal(await words("30"), "Too many tries. Wait a minute and open the link again.");
  });
});

describe("a full room", () => {
  test("keeps the secret in the address and allows another try, with the full-room words", () => {
    for (const kind of ["dm", "invite"] as const) {
      const refusal = claimRefusal(kind, new ApiError(409, "x", "room_full", null));
      assert.equal(refusal.dropSecret, false);
      assert.deepEqual(refusal.phase, { kind: "error", message: ROOM_FULL, retry: true });
    }
  });

  test("pressed again, says it was checked again", () => {
    const refusal = claimRefusal("invite", new ApiError(409, "x", "room_full", null), false, true);
    assert.deepEqual(refusal.phase, { kind: "error", message: ROOM_STILL_FULL, retry: true });
  });
});

describe("a refused DM link or invite", () => {
  const removed = new ApiError(409, "That member was removed.", "member_removed", null);

  test("a removed member asks again with the DM link, which still works", () => {
    const refusal = claimRefusal("dm", removed);
    assert.equal(refusal.dropSecret, false);
    assert.equal(refusal.phase.kind, "reask");
  });

  test("a device new to the room is asked who it is, with the DM members to pick from", () => {
    const dmMembers = [{ id: "m1", name: "Dana", color: "#f38400" }];
    const ask = new ApiError(409, "Choose.", "choose_member", null, { error: "choose_member", roomId: "K7QH2MXA", dmMembers });
    for (const kind of ["dm", "invite"] as const) {
      assert.deepEqual(claimRefusal(kind, ask), { phase: { kind: "choose", dmMembers, notice: null }, dropSecret: false });
    }
  });

  test("a refused pick asks again with the same link, even an invite, because nothing was spent", () => {
    for (const code of ["member_removed", "not_a_dm"] as const) {
      const err = new ApiError(code === "not_a_dm" ? 403 : 409, "No.", code, null);
      for (const kind of ["dm", "invite"] as const) {
        const refusal = claimRefusal(kind, err, true);
        assert.equal(refusal.phase.kind, "reask", `${kind} ${code}`);
        assert.equal(refusal.dropSecret, false);
      }
    }
  });

  test("the DM members shown are only well formed ones", () => {
    assert.deepEqual(dmChoices(undefined), []);
    assert.deepEqual(dmChoices("x"), []);
    assert.deepEqual(
      dmChoices([{ id: "a", name: "Ann", color: "#00ff00" }, { id: "b", name: "Bo", color: "red" }, { id: 3, name: "C" }, null, { id: "d" }]),
      [
        { id: "a", name: "Ann", color: "#00ff00" },
        { id: "b", name: "Bo", color: theme.color.textMuted },
      ],
    );
  });

  test("a removed member is told a spent invite needs replacing, with no offer to reuse it", () => {
    const refusal = claimRefusal("invite", removed);
    assert.equal(refusal.dropSecret, true);
    assert.equal(refusal.phase.kind, "error");
    if (refusal.phase.kind === "error") {
      assert.equal(refusal.phase.retry, false);
      assert.match(refusal.phase.message, /new one/);
    }
  });

  test("a network failure keeps the secret for Try again, a refusal drops it", () => {
    const offline = claimRefusal("invite", new ApiError(0, "No connection.", "network", null));
    assert.deepEqual(offline, { phase: { kind: "error", message: "No connection.", retry: true }, dropSecret: false });
    const dead = claimRefusal("dm", new ApiError(403, "Refused.", "bad_key", null));
    assert.equal(dead.dropSecret, true);
    assert.equal(dead.phase.kind === "error" && dead.phase.retry, false);
  });
});

describe("Try again (LP72-CLAIM-1)", () => {
  const run = () => {
    const calls: string[] = [];
    return { calls, start: () => calls.push("start"), claim: (c: { name?: string; memberId?: string }) => calls.push(`claim ${c.name ?? c.memberId}`) };
  };
  test("sends a typed name or a picked member again as it was", () => {
    const a = run();
    tryAgain({ name: "Cora" }, a);
    tryAgain({ memberId: "m1" }, a);
    assert.deepEqual(a.calls, ["claim Cora", "claim m1"]);
  });
  test("with no choice yet, starts the check over", () => {
    const a = run();
    tryAgain(null, a);
    tryAgain({}, a);
    assert.deepEqual(a.calls, ["start", "start"]);
  });
});
