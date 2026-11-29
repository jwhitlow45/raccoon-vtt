import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, test } from "node:test";
import pg from "pg";
import type { FastifyInstance } from "fastify";
import { buildApp } from "./app.ts";
import { accessErrors, HttpError } from "./auth/http.ts";
import { errorHandler as assetErrors } from "./http/assets.ts";
import { loadConfig } from "./config.ts";

describe("unexpected errors", () => {
  test("are answered with a bare code, never the error's own details", async () => {
    const assetDir = await mkdtemp(join(tmpdir(), "rvtt-app-"));
    // Nothing listens on port 1, so every query fails the way a database outage does.
    const config = loadConfig({ NODE_ENV: "test", DATABASE_URL: "postgres://nobody@127.0.0.1:1/none", ASSET_DIR: assetDir });
    const pool = new pg.Pool({ connectionString: config.DATABASE_URL, connectionTimeoutMillis: 2_000 });
    const app = await buildApp({ config, pool });
    try {
      const res = await app.inject({ method: "GET", url: "/api/rooms/ABCD-EFGH" });
      assert.equal(res.statusCode, 500);
      assert.deepEqual(res.json(), { error: "internal" });
      assert.doesNotMatch(res.body, /ECONNREFUSED|127\.0\.0\.1/);
      // A client error keeps Fastify's own status, with a bare code.
      const bad = await app.inject({ method: "POST", url: "/api/rooms", headers: { "content-type": "application/json", "sec-fetch-site": "same-origin" }, payload: "{" });
      assert.equal(bad.statusCode, 400);
      assert.deepEqual(bad.json(), { error: "bad_request" });
    } finally {
      await app.close();
      await pool.end();
      await rm(assetDir, { recursive: true, force: true });
    }
  });
});

const SAME_ORIGIN = { "content-type": "application/json", "sec-fetch-site": "same-origin" };

describe("the error handler's answers", () => {
  let app: FastifyInstance;
  let pool: pg.Pool;
  let assetDir: string;

  before(async () => {
    assetDir = await mkdtemp(join(tmpdir(), "rvtt-app-"));
    const config = loadConfig({ NODE_ENV: "test", DATABASE_URL: "postgres://nobody@127.0.0.1:1/none", ASSET_DIR: assetDir });
    pool = new pg.Pool({ connectionString: config.DATABASE_URL, connectionTimeoutMillis: 2_000 });
    app = await buildApp({ config, pool });
    const throws = (name: string, thrown: () => unknown) =>
      app.get(`/throws/${name}`, async () => {
        throw thrown();
      });
    throws("null", () => null);
    throws("undefined", () => undefined);
    throws("string", () => "a thrown string with a secret");
    throws("object", () => ({ statusCode: 404, message: "the secret in a thrown object" }));
    throws("error-404", () => Object.assign(new Error("the secret in a 404 error"), { statusCode: 404 }));
    throws("error-400-code", () => Object.assign(new Error("the secret behind a library code"), { statusCode: 400, code: "ECONNREFUSED" }));
    throws("error-fst-spoof", () => Object.assign(new Error("a library's own code"), { statusCode: 503, code: "FST_ERR_SOMETHING" }));
    throws("syntax-400", () => Object.assign(new SyntaxError("Unexpected token in the secret"), { statusCode: 400 }));
    throws("syntax-no-status", () => new SyntaxError("Unexpected token in the secret"));
    throws("syntax-coded", () => Object.assign(new SyntaxError("Unexpected token in the secret"), { statusCode: 400, code: "ERR_X" }));
    throws("http-error", () => new HttpError(409, "room_full"));
    throws("fst-404", () => Object.assign(new Error("a route the secret way"), { statusCode: 404, code: "FST_ERR_NOT_FOUND" }));
    // The scopes' own handlers hand what they do not answer to the app's, so a thrown value that is no Error must not slip out as a 200 payload.
    for (const [name, handler] of [["access", accessErrors], ["asset", assetErrors]] as const) {
      void app.register(async (scope) => {
        scope.setErrorHandler(handler as typeof accessErrors);
        scope.get(`/scoped/${name}/null`, async () => {
          throw null;
        });
        scope.get(`/scoped/${name}/object`, async () => {
          throw { statusCode: 404, message: "the secret in a thrown object" };
        });
        scope.get(`/scoped/${name}/limit`, async () => {
          throw new HttpError(429, "rate_limited", { retryAfter: 7 });
        });
        scope.get(`/scoped/${name}/error`, async () => {
          throw new Error("the secret in an error");
        });
      });
    }
    app.get("/throws/fst-413", async () => {
      throw Object.assign(new Error("a body of the secret size"), { statusCode: 413, code: "FST_ERR_CTP_BODY_TOO_LARGE" });
    });
  });

  after(async () => {
    await app.close();
    await pool.end();
    await rm(assetDir, { recursive: true, force: true });
  });

  const get = (url: string) => app.inject({ method: "GET", url, headers: { "sec-fetch-site": "same-origin" } });

  test("a URL that does not decode gets the security headers and a bare code, with no echo of the path", async () => {
    for (const url of ["/%zz", "/api/%zz/x", "/%E0%A4%A", "/%zzsecret-path"]) {
      const res = await get(url);
      assert.equal(res.statusCode, 400, url);
      assert.deepEqual(res.json(), { error: "bad_request" }, url);
      assert.match(String(res.headers["content-security-policy"]), /default-src 'self'/, url);
      assert.equal(res.headers["x-content-type-options"], "nosniff", url);
      assert.equal(res.headers["referrer-policy"], "no-referrer", url);
      assert.doesNotMatch(res.body, /zz|secret|%|url component/i, url);
    }
  });

  test("a thrown null, a string and anything else not an Error is a 500 with a bare code", async () => {
    for (const name of ["null", "undefined", "string"]) {
      const res = await get(`/throws/${name}`);
      assert.equal(res.statusCode, 500, name);
      assert.deepEqual(res.json(), { error: "internal" }, name);
      assert.doesNotMatch(res.body, /secret|Cannot read/, name);
    }
  });

  test("an error with a statusCode below 500 is a 500 unless Fastify raised it, and its message is never sent", async () => {
    for (const name of ["object", "error-404", "error-400-code", "error-fst-spoof", "syntax-no-status", "syntax-coded"]) {
      const res = await get(`/throws/${name}`);
      assert.equal(res.statusCode, 500, name);
      assert.deepEqual(res.json(), { error: "internal" }, name);
      assert.doesNotMatch(res.body, /secret|library/, name);
      assert.match(String(res.headers["content-security-policy"]), /default-src 'self'/, name);
    }
  });

  test("Fastify's own client errors keep their status and answer a bare code", async () => {
    const syntax = await get("/throws/syntax-400");
    assert.equal(syntax.statusCode, 400);
    assert.deepEqual(syntax.json(), { error: "bad_request" });
    const big = await get("/throws/fst-413");
    assert.equal(big.statusCode, 413);
    assert.deepEqual(big.json(), { error: "too_large" });
    assert.doesNotMatch(big.body, /secret/);
  });

  test("a client error Fastify raised for a missing route is a 404 with its own bare code", async () => {
    const res = await get("/throws/fst-404");
    assert.equal(res.statusCode, 404);
    assert.deepEqual(res.json(), { error: "not_found" });
    assert.doesNotMatch(res.body, /secret/);
  });

  test("a path parameter past Fastify's length limit is a 414 with a bare code and the security headers", async () => {
    const res = await get(`/api/rooms/${"a".repeat(300)}`);
    assert.equal(res.statusCode, 414);
    assert.deepEqual(res.json(), { error: "bad_request" });
    assert.match(String(res.headers["content-security-policy"]), /default-src 'self'/);
    assert.doesNotMatch(res.body, /aaaa/);
  });

  test("a scope's handler passes on what it does not answer: null and objects are a 500, a typed refusal keeps its answer", async () => {
    for (const name of ["access", "asset"]) {
      for (const kind of ["null", "object", "error"]) {
        const res = await get(`/scoped/${name}/${kind}`);
        assert.equal(res.statusCode, 500, `${name} ${kind}`);
        assert.deepEqual(res.json(), { error: "internal" }, `${name} ${kind}`);
        assert.doesNotMatch(res.body, /secret/, `${name} ${kind}`);
      }
      const limited = await get(`/scoped/${name}/limit`);
      assert.equal(limited.statusCode, 429, name);
      assert.deepEqual(limited.json(), { error: "rate_limited" }, name);
      assert.equal(limited.headers["retry-after"], "7", name);
    }
  });

  test("a bad JSON body is a 400 with a bare code, not the parser's words", async () => {
    for (const payload of ["{", "not json at all secret", "", '{"a":'] as const) {
      const res = await app.inject({ method: "POST", url: "/api/rooms", headers: SAME_ORIGIN, payload });
      assert.equal(res.statusCode, 400, JSON.stringify(payload));
      assert.deepEqual(res.json(), { error: "bad_request" }, JSON.stringify(payload));
    }
  });

  test("a wrong content type is 415 and a body over the limit is 413, each with a bare code", async () => {
    const wrongType = await app.inject({ method: "POST", url: "/api/rooms", headers: { "content-type": "text/plain", "sec-fetch-site": "same-origin" }, payload: "hello" });
    assert.equal(wrongType.statusCode, 415);
    assert.deepEqual(wrongType.json(), { error: "unsupported_type" });
    const over = await app.inject({ method: "POST", url: "/api/rooms", headers: SAME_ORIGIN, payload: JSON.stringify({ name: "x".repeat(70_000) }) });
    assert.equal(over.statusCode, 413);
    assert.deepEqual(over.json(), { error: "too_large" });
  });

  test("a typed refusal that reaches the root is answered as its own, not as a failure", async () => {
    const res = await get("/throws/http-error");
    assert.equal(res.statusCode, 409);
    assert.deepEqual(res.json(), { error: "room_full" });
  });
});
