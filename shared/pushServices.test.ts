import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { isPushHost, MAX_PUSH_ENDPOINT, normalPushEndpoint, pushEndpointProblem } from "./pushServices.ts";

describe("push endpoints (D-261128-227)", () => {
  test("each listed push service is taken, Edge's by any subdomain", () => {
    for (const endpoint of [
      "https://fcm.googleapis.com/fcm/send/abc:def",
      "https://updates.push.services.mozilla.com/wpush/v2/gAAAA",
      "https://web.push.apple.com/QGd0",
      "https://wns2-par02p.notify.windows.com/w/?token=BQYAAAB",
      "https://db5p.notify.windows.com/w/?token=x",
    ]) {
      assert.equal(pushEndpointProblem(endpoint), null, endpoint);
    }
  });

  test("a host that only looks like one is unknown", () => {
    for (const endpoint of [
      "https://evil.notify.windows.com.example.com/w/",
      "https://notify.windows.com/w/",
      "https://fcm.googleapis.com.example.com/fcm/send/x",
      "https://fcm.googleapis.com./fcm/send/x",
      "https://googleapis.com/fcm/send/x",
      "https://example.com/fcm.googleapis.com",
      "https://xfcm.googleapis.com/x",
    ]) {
      assert.equal(pushEndpointProblem(endpoint), "push_service_unknown", endpoint);
    }
    assert.equal(isPushHost(".notify.windows.com"), false);
  });

  test("IP literals and private hosts are never push services", () => {
    for (const endpoint of ["https://127.0.0.1/x", "https://[::1]/x", "https://10.0.0.1/x", "https://localhost/x", "https://169.254.169.254/latest", "https://[::ffff:7f00:1]/x"]) {
      assert.equal(pushEndpointProblem(endpoint), "push_service_unknown", endpoint);
    }
  });

  test("userinfo, a port, http, a fragment and text that is no URL are bad", () => {
    for (const endpoint of [
      "https://user:pw@fcm.googleapis.com/fcm/send/x",
      "https://user@fcm.googleapis.com/fcm/send/x",
      "https://fcm.googleapis.com:8443/fcm/send/x",
      "https://fcm.googleapis.com:80/fcm/send/x",
      "http://fcm.googleapis.com/fcm/send/x",
      "wss://fcm.googleapis.com/fcm/send/x",
      "https://fcm.googleapis.com/fcm/send/x#frag",
      "fcm.googleapis.com/fcm/send/x",
      "",
    ]) {
      assert.equal(pushEndpointProblem(endpoint), "push_endpoint_bad", endpoint);
    }
  });

  test("an endpoint past 1,024 characters is bad, as given or once normalized", () => {
    const base = "https://fcm.googleapis.com/fcm/send/";
    const fits = base + "a".repeat(MAX_PUSH_ENDPOINT - base.length);
    assert.equal(pushEndpointProblem(fits), null);
    assert.equal(pushEndpointProblem(fits + "a"), "push_endpoint_bad");
    // The text as given counts too, though the default port normalizes away.
    const given = "https://fcm.googleapis.com:443/fcm/send/" + "a".repeat(MAX_PUSH_ENDPOINT - base.length - 1);
    assert.ok(given.length > MAX_PUSH_ENDPOINT && new URL(given).href.length <= MAX_PUSH_ENDPOINT);
    assert.equal(pushEndpointProblem(given), "push_endpoint_bad");
    // A space inside the path becomes %20, so text under the limit can normalize past it.
    const grows = base + "a ".repeat(300) + "a";
    assert.ok(grows.length <= MAX_PUSH_ENDPOINT);
    assert.equal(pushEndpointProblem(grows), "push_endpoint_bad");
  });

  test("the stored endpoint is the normalized URL: host case, the default port, escapes", () => {
    assert.equal(normalPushEndpoint("https://FCM.GoogleAPIs.com:443/fcm/send/a b"), "https://fcm.googleapis.com/fcm/send/a%20b");
    assert.equal(normalPushEndpoint("https://web.push.apple.com"), "https://web.push.apple.com/");
    assert.equal(normalPushEndpoint("https://fcm.googleapis.com/fcm/send/../../x"), "https://fcm.googleapis.com/x");
    assert.equal(normalPushEndpoint("http://fcm.googleapis.com/x"), null);
    assert.equal(normalPushEndpoint("https://example.com/x"), null);
  });
});
