import assert from "node:assert/strict";
import { describe, mock, test } from "node:test";
import { ApiError, type ApiErrorCodeOrNetwork } from "../lib/api.ts";
import { askRefusal, completeRefusal, joinRefusal, joinSend, checkShown, holdRetry, LINK_CUT_OFF, LINK_REFUSED, minutes, waitStep, ROOM_FULL, ROOM_STILL_FULL } from "./joinChallenge.ts";

describe("a refused password step", () => {
  test("turnstile_required shows the check and sends again once it is solved, with no error", () => {
    const refusal = joinRefusal(new ApiError(403, "Refused.", "turnstile_required", null));
    assert.deepEqual(refusal, { error: null, challenged: true, resend: true, wrongPassword: false });
  });

  test("a rejected or unanswered check keeps it shown, but waits for the player to press Next", () => {
    const failed = joinRefusal(new ApiError(403, "Refused.", "turnstile_failed", null));
    assert.deepEqual(failed, { error: "The human check did not pass. Try again.", challenged: true, resend: false, wrongPassword: false });
    const down = joinRefusal(new ApiError(503, "Busy.", "turnstile_unavailable", null));
    assert.equal(down.challenged, true);
    assert.equal(down.resend, false);
    assert.match(down.error ?? "", /not answering/);
  });

  test("a wrong password reads as one, and does not by itself bring up the check", () => {
    assert.deepEqual(joinRefusal(new ApiError(403, "Refused.", "bad_password", null)), {
      error: "That password is not right.",
      challenged: false,
      resend: false,
      wrongPassword: true,
    });
  });

  test("a player link's refused password says the link no longer works", () => {
    assert.deepEqual(joinRefusal(new ApiError(403, "Refused.", "bad_password", null), "owlbear-druid-wand"), {
      error: LINK_REFUSED,
      challenged: false,
      resend: false,
      wrongPassword: true,
    });
    assert.match(LINK_REFUSED, /no longer works.*Ask your DM for a new one/);
  });

  test("a player link whose password lost its end says it looks cut off, as a cut DM link does, and one typed never does", () => {
    const refused = new ApiError(403, "Refused.", "bad_password", null);
    for (const cut of ["owlbear-druid-wan", "owlbear-druid-", "owlbear-druid", "owlbear-dru", "owlbear-", "owlbear", "o", ""]) {
      assert.deepEqual(joinRefusal(refused, cut), { error: LINK_CUT_OFF, challenged: false, resend: false, wrongPassword: true }, cut);
      assert.equal(joinRefusal(refused).error, "That password is not right.");
    }
    for (const whole of ["owlbear-druid-wand", "Our Tuesday Game", "treasure", "owlbear-druid-wand-x", "our-tuesday-ga"]) assert.equal(joinRefusal(refused, whole).error, LINK_REFUSED, whole);
  });

  test("a player link that meets the check or a busy server is told the same as typing", () => {
    assert.deepEqual(joinRefusal(new ApiError(403, "Refused.", "turnstile_required", null), "owlbear-dru"), {
      error: null,
      challenged: true,
      resend: true,
      wrongPassword: false,
    });
    assert.equal(joinRefusal(new ApiError(429, "Busy.", "busy", 2_000), "owlbear-dru").error, "The server is busy. Try again in a moment.");
    assert.equal(joinRefusal(new ApiError(429, "Limited.", "rate_limited", 90_000), "owlbear-dru").wrongPassword, false);
  });

  test("the per-IP backoff says how long to wait, and a full hash queue is not blamed on the password", () => {
    assert.equal(
      joinRefusal(new ApiError(429, "Limited.", "rate_limited", 90_000)).error,
      "Too many tries. Wait 2 minutes and try again.",
    );
    assert.equal(joinRefusal(new ApiError(429, "Busy.", "busy", 2_000)).error, "The server is busy. Try again in a moment.");
  });

  test("a 429 does not blame the password, since the join limit and the route limit send it too", () => {
    const text = joinRefusal(new ApiError(429, "Limited.", "rate_limited", null)).error ?? "";
    assert.ok(!/wrong|password/i.test(text), text);
    assert.equal(text, "Too many tries. Wait a few minutes and try again.");
  });

  test("a network failure passes its own message through", () => {
    const offline = joinRefusal(new ApiError(0, "Could not reach the server.", "network", null));
    assert.deepEqual(offline, { error: "Could not reach the server.", challenged: false, resend: false, wrongPassword: false });
  });
});

describe("pressing Next", () => {
  const off = { pending: false, required: false, token: null, failed: false };

  test("a room that has not asked for the check gets the password alone, even when a token is at hand", () => {
    assert.deepEqual(joinSend(false, off), { kind: "send" });
    assert.deepEqual(joinSend(false, { pending: false, required: true, token: "t", failed: false }), { kind: "send" });
  });

  test("a room that asked gets the token, or waits for one", () => {
    assert.deepEqual(joinSend(true, { pending: false, required: true, token: "t", failed: false }), { kind: "send", turnstileToken: "t" });
    assert.deepEqual(joinSend(true, { pending: false, required: true, token: null, failed: false }), { kind: "wait" });
    assert.deepEqual(joinSend(true, { pending: true, required: false, token: null, failed: false }), { kind: "wait" });
  });

  test("a room that asked, on a page with no site key, says the check cannot load", () => {
    assert.deepEqual(joinSend(true, off), { kind: "unavailable" });
  });
});

describe("waiting for the check", () => {
  test("acts once a token arrives, and keeps waiting while the check runs", () => {
    assert.equal(waitStep(true, { pending: false, required: true, token: null, failed: false }), "wait");
    assert.equal(waitStep(true, { pending: true, required: false, token: null, failed: false }), "wait");
    assert.equal(waitStep(true, { pending: false, required: true, token: "t", failed: false }), "act");
  });

  test("ends the wait when the site key turns out to be unreadable, before or after the challenge came back", () => {
    // The settings read failed while the page was already waiting: pending flips to false with no key.
    assert.equal(waitStep(true, { pending: false, required: false, token: null, failed: false }), "act");
    assert.deepEqual(joinSend(true, { pending: false, required: false, token: null, failed: false }), { kind: "unavailable" });
  });

  test("a check that could not load ends the wait without another try, and a press of the button loads it again", () => {
    const failed = { pending: false, required: true, token: null, failed: true };
    assert.equal(waitStep(true, failed), "stop");
    assert.deepEqual(joinSend(true, failed), { kind: "retry" });
    assert.deepEqual(joinSend(false, failed), { kind: "send" }, "a room that has not asked needs no check");
  });
});

describe("minutes", () => {
  test("rounds up, with words for one and unknown", () => {
    assert.equal(minutes(null), "a few minutes");
    assert.equal(minutes(1_000), "a minute");
    assert.equal(minutes(61_000), "2 minutes");
  });
});

describe("a password step in a room that switched to Only by asking", () => {
  test("asks_only is no wrong password: it reads the mode again and says nothing", () => {
    const refusal = joinRefusal(new ApiError(403, "Refused.", "asks_only", null), "owlbear-dru");
    assert.deepEqual(refusal, { error: null, challenged: false, resend: false, wrongPassword: false, modeChanged: true });
  });
});

describe("a refused ask", () => {
  const refuse = (status: number, code: ApiErrorCodeOrNetwork, retryAfterMs: number | null = null) =>
    askRefusal(new ApiError(status, "Refused.", code, retryAfterMs));

  test("each refusal says what the design says", () => {
    assert.equal(refuse(429, "asks_full").error, "Several people are waiting for the DM already. Try again in a few minutes.");
    assert.equal(refuse(429, "asked_recently", 12 * 60_000).error, "The DM said no a few minutes ago. Ask again in 12 minutes.");
    assert.equal(refuse(429, "rate_limited", 40 * 60_000).error, "Too many requests from here. Try again in 40 minutes.");
    assert.equal(refuse(503, "busy").error, "The server is busy. Try again in a moment.");
    assert.equal(refuse(429, "rate_limited", null).error, "Too many requests from here. Try again in a few minutes.");
    assert.equal(askRefusal(new Error("x")).error, "Something went wrong. Try again.");
  });

  test("turnstile_required shows the check and sends the same ask again once it is solved", () => {
    assert.deepEqual(refuse(403, "turnstile_required"), { error: null, challenged: true, resend: true, modeChanged: false, alreadyHere: null });
    const failed = refuse(403, "turnstile_failed");
    assert.equal(failed.challenged, true);
    assert.equal(failed.resend, false);
    assert.equal(failed.error, "The human check did not pass. Try again.");
    assert.match(refuse(503, "turnstile_unavailable").error ?? "", /not answering/);
  });

  test("a changed mode reads the room again with no error, and being in already or being decided asks the server", () => {
    assert.equal(refuse(403, "asks_off").modeChanged, true);
    assert.equal(refuse(403, "asks_only").modeChanged, true);
    assert.equal(refuse(403, "asks_off").error, null);
    assert.equal(refuse(409, "already_in").alreadyHere, "in");
    assert.equal(refuse(409, "request_deciding").alreadyHere, "deciding");
  });
});

describe("a refused join/complete", () => {
  test("a full room says so and stays on the step, so Next does not loop", () => {
    assert.deepEqual(completeRefusal(new ApiError(409, "Full.", "room_full", null)), { expired: false, error: ROOM_FULL });
    assert.match(ROOM_FULL, /full/);
  });

  test("a refused ticket sends the player back, and a 400, a 429 or a network failure stays", () => {
    assert.equal(completeRefusal(new ApiError(403, "Gone.", "bad_ticket", null)).expired, true);
    assert.equal(completeRefusal(new ApiError(403, "Gone.", "stale_ticket", null)).expired, true);
    assert.equal(completeRefusal(new ApiError(400, "Name.", "invalid_body", null)).expired, false);
    assert.equal(completeRefusal(new ApiError(429, "Slow.", "rate_limited", 1000)).expired, false);
    assert.equal(completeRefusal(new ApiError(0, "Offline.", "network", null)).expired, false);
    assert.equal(completeRefusal(new Error("x")).error, "x");
  });
});

describe("a retry at a full room", () => {
  const full = new ApiError(409, "x", "room_full", null);

  test("completeRefusal words the first answer and a repeat differently", () => {
    assert.deepEqual(completeRefusal(full, false), { expired: false, error: ROOM_FULL });
    assert.deepEqual(completeRefusal(full, true), { expired: false, error: ROOM_STILL_FULL });
  });

  test("checkShown waits out the 500 ms from the retry's start, and not at all once past it", async () => {
    mock.timers.enable({ apis: ["setTimeout", "Date"], now: 10_000 });
    try {
      let done = false;
      void checkShown(Date.now()).then(() => (done = true));
      mock.timers.tick(499);
      await Promise.resolve();
      assert.equal(done, false, "pending at 499 ms");
      mock.timers.tick(1);
      await Promise.resolve();
      assert.equal(done, true, "resolved at 500 ms");
      let late = false;
      void checkShown(Date.now() - 800).then(() => (late = true));
      mock.timers.tick(0);
      await Promise.resolve();
      assert.equal(late, true, "a slow retry is not held longer");
    } finally {
      mock.timers.reset();
    }
  });

  test("holdRetry holds a still-full retry for 500 ms and lets one that got in go at once", async () => {
    mock.timers.enable({ apis: ["setTimeout", "Date"], now: 10_000 });
    try {
      let held = false;
      void holdRetry(Date.now(), true).then(() => (held = true));
      mock.timers.tick(499);
      await Promise.resolve();
      assert.equal(held, false, "a still-full retry is held at 499 ms");
      mock.timers.tick(1);
      await Promise.resolve();
      assert.equal(held, true);
      let free = false;
      void holdRetry(Date.now(), false).then(() => (free = true));
      await Promise.resolve();
      assert.equal(free, true, "a retry that gets in is not held");
    } finally {
      mock.timers.reset();
    }
  });
});
