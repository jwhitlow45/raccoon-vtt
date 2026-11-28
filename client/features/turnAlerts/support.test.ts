import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { appleMobile, supportOf, type SupportFacts } from "./support.ts";

/* Whether a browser can show turn alerts (docs/design/design-v1-turn-alerts.md 1 and 4.9), each state and each fact that leads to it. */

const CHROME: SupportFacts = { secure: true, serviceWorker: true, pushManager: true, notification: true, permission: "default", appleMobile: false, standalone: false };
const IPHONE_SAFARI: SupportFacts = { ...CHROME, pushManager: false, notification: false, permission: null, appleMobile: true };

describe("turn alert support", () => {
  test("a browser with a worker, push and notifications is ready, asked or granted", () => {
    assert.equal(supportOf(CHROME), "ready");
    assert.equal(supportOf({ ...CHROME, permission: "granted" }), "ready");
  });

  test("notifications refused for the site read as blocked", () => {
    assert.equal(supportOf({ ...CHROME, permission: "denied" }), "blocked");
  });

  test("an iPhone or iPad in Safari, not installed, gets the Home Screen steps", () => {
    assert.equal(supportOf(IPHONE_SAFARI), "homeScreen");
    // Safari on iOS 16.4 and later still has a worker in a tab, only no push.
    assert.equal(supportOf({ ...IPHONE_SAFARI, serviceWorker: true, notification: true, permission: "default" }), "homeScreen");
  });

  test("the Home Screen app is ready, and one too old for push has none", () => {
    assert.equal(supportOf({ ...CHROME, appleMobile: true, standalone: true }), "ready");
    assert.equal(supportOf({ ...IPHONE_SAFARI, standalone: true }), "none");
  });

  test("no secure context, no worker, no push or no notifications is none, an iPhone over plain HTTP too", () => {
    assert.equal(supportOf({ ...CHROME, secure: false }), "none");
    assert.equal(supportOf({ ...IPHONE_SAFARI, secure: false }), "none");
    assert.equal(supportOf({ ...CHROME, serviceWorker: false }), "none");
    assert.equal(supportOf({ ...CHROME, pushManager: false }), "none");
    assert.equal(supportOf({ ...CHROME, notification: false, permission: null }), "none");
    assert.equal(supportOf({ ...CHROME, pushManager: false, permission: "denied" }), "none", "a refusal means nothing where there is no push");
  });

  test("an iPhone, an iPod, an iPad and an iPad asking for desktop pages are Apple's phones and tablets, and a Mac is not", () => {
    const ua = (s: string) => `Mozilla/5.0 (${s}) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1`;
    assert.equal(appleMobile({ userAgent: ua("iPhone; CPU iPhone OS 17_4 like Mac OS X"), platform: "iPhone", maxTouchPoints: 5 }), true);
    assert.equal(appleMobile({ userAgent: ua("iPod touch; CPU iPhone OS 15_0 like Mac OS X"), platform: "iPod", maxTouchPoints: 5 }), true);
    assert.equal(appleMobile({ userAgent: ua("iPad; CPU OS 17_4 like Mac OS X"), platform: "iPad", maxTouchPoints: 5 }), true);
    assert.equal(appleMobile({ userAgent: ua("Macintosh; Intel Mac OS X 10_15_7"), platform: "MacIntel", maxTouchPoints: 5 }), true);
    assert.equal(appleMobile({ userAgent: ua("Macintosh; Intel Mac OS X 10_15_7"), platform: "MacIntel", maxTouchPoints: 0 }), false);
    assert.equal(appleMobile({ userAgent: "Mozilla/5.0 (Linux; Android 14; Pixel 8) Chrome/131.0 Mobile Safari/537.36", platform: "Linux armv8l", maxTouchPoints: 5 }), false);
  });
});
