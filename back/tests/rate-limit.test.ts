import express, { type Request } from "express";
import request from "supertest";
import { describe, expect, it } from "vitest";

import { createApp } from "../src/app.js";
import {
  createAuthRateLimiters,
  createRateLimiter,
  emailAndIpKey,
  ipKey,
} from "../src/middlewares/rate-limit.js";

const FRONTEND = "http://localhost:3000";
const MINUTE = 60_000;

/** Manual clock shared with the limiter. */
function clock(start = 1_000_000) {
  let current = start;
  return { now: () => current, advance: (ms: number) => void (current += ms) };
}

/** Mini app: the limiter under test in front of a handler that answers with `status`. */
function miniApp(limiter: ReturnType<typeof createRateLimiter>, status = 200, trustProxy = false) {
  const app = express();
  if (trustProxy) app.set("trust proxy", true);
  app.use(express.json());
  app.use("/thing", limiter.middleware);
  app.all("/thing", (_req, res) => {
    res.status(status).json({ status });
  });
  return app;
}

describe("createRateLimiter — fixed window", () => {
  it("allows `max` requests, then answers 429 with the standard envelope and Retry-After", async () => {
    const c = clock();
    const app = miniApp(createRateLimiter({ name: "t", windowMs: 10 * MINUTE, max: 3, key: ipKey, now: c.now }));

    for (let i = 0; i < 3; i++) expect((await request(app).get("/thing")).status).toBe(200);
    const blocked = await request(app).get("/thing");

    expect(blocked.status).toBe(429);
    expect(blocked.body).toEqual({
      success: false,
      error: {
        code: "RATE_LIMITED",
        message: "Too many requests. Please try again later.",
        details: { retryAfterSeconds: 600 },
      },
    });
    expect(blocked.headers["retry-after"]).toBe("600");
  });

  it("Retry-After counts down with the clock and is never below 1", async () => {
    const c = clock();
    const app = miniApp(createRateLimiter({ name: "t", windowMs: 10 * MINUTE, max: 1, key: ipKey, now: c.now }));

    await request(app).get("/thing");
    c.advance(4 * MINUTE);
    expect((await request(app).get("/thing")).body.error.details.retryAfterSeconds).toBe(360);
    c.advance(6 * MINUTE - 1);
    expect((await request(app).get("/thing")).body.error.details.retryAfterSeconds).toBe(1);
  });

  it("opens a new window after windowMs", async () => {
    const c = clock();
    const app = miniApp(createRateLimiter({ name: "t", windowMs: MINUTE, max: 1, key: ipKey, now: c.now }));

    expect((await request(app).get("/thing")).status).toBe(200);
    expect((await request(app).get("/thing")).status).toBe(429);
    c.advance(MINUTE);
    expect((await request(app).get("/thing")).status).toBe(200);
  });

  it("keeps separate buckets per key (a different IP is not limited)", async () => {
    const limiter = createRateLimiter({ name: "t", windowMs: MINUTE, max: 1, key: ipKey });
    const app = miniApp(limiter, 200, true);

    expect((await request(app).get("/thing").set("X-Forwarded-For", "10.0.0.1")).status).toBe(200);
    expect((await request(app).get("/thing").set("X-Forwarded-For", "10.0.0.1")).status).toBe(429);
    expect((await request(app).get("/thing").set("X-Forwarded-For", "10.0.0.2")).status).toBe(200);
  });

  it("only limits the configured methods", async () => {
    const app = miniApp(createRateLimiter({ name: "t", windowMs: MINUTE, max: 1, key: ipKey, methods: ["POST"] }));

    for (let i = 0; i < 5; i++) expect((await request(app).get("/thing")).status).toBe(200);
    expect((await request(app).post("/thing").send({})).status).toBe(200);
    expect((await request(app).post("/thing").send({})).status).toBe(429);
  });

  it("a null key skips the limiter", async () => {
    const app = miniApp(createRateLimiter({ name: "t", windowMs: MINUTE, max: 1, key: () => null }));
    for (let i = 0; i < 5; i++) expect((await request(app).get("/thing")).status).toBe(200);
  });

  it("exactMountOnly ignores sub-paths of the mount point", async () => {
    const limiter = createRateLimiter({ name: "t", windowMs: MINUTE, max: 1, key: ipKey, exactMountOnly: true });
    const app = express();
    app.use("/thing", limiter.middleware);
    app.use((_req, res) => void res.json({ ok: true }));

    for (let i = 0; i < 4; i++) expect((await request(app).get("/thing/child")).status).toBe(200);
    expect((await request(app).get("/thing")).status).toBe(200);
    expect((await request(app).get("/thing")).status).toBe(429);
  });

  it("bounds memory: a flood of distinct keys never grows the table past maxKeys", async () => {
    const c = clock();
    const limiter = createRateLimiter({
      name: "t",
      windowMs: MINUTE,
      max: 5,
      key: (req) => String(req.headers["x-key"]),
      maxKeys: 20,
      now: c.now,
    });
    const app = miniApp(limiter);

    for (let i = 0; i < 100; i++) await request(app).get("/thing").set("X-Key", `k${i}`);

    expect(limiter.size()).toBeLessThanOrEqual(20);
  });

  it("sweeps expired keys before evicting live ones", async () => {
    const c = clock();
    const limiter = createRateLimiter({
      name: "t", windowMs: MINUTE, max: 5, key: (req) => String(req.headers["x-key"]), maxKeys: 3, now: c.now,
    });
    const app = miniApp(limiter);

    for (const k of ["a", "b", "c"]) await request(app).get("/thing").set("X-Key", k);
    c.advance(MINUTE); // a, b, c expire
    await request(app).get("/thing").set("X-Key", "d");

    expect(limiter.size()).toBe(1);
  });
});

describe('countOn: "failure" (per-account login throttle, AC-LOG-05)', () => {
  const build = (status: number, c = clock()) => {
    const limiter = createRateLimiter({
      name: "login-per-email",
      windowMs: 15 * MINUTE,
      max: 5,
      key: emailAndIpKey,
      methods: ["POST"],
      countOn: "failure",
      now: c.now,
    });
    return { limiter, app: miniApp(limiter, status, true), c };
  };
  const attempt = (app: express.Express, ip: string, email: string) =>
    request(app).post("/thing").set("X-Forwarded-For", ip).send({ email });

  it("blocks the 6th failed attempt for one (email, IP)", async () => {
    const { app } = build(401);

    for (let i = 0; i < 5; i++) expect((await attempt(app, "10.0.0.1", "a@b.co")).status).toBe(401);
    const sixth = await attempt(app, "10.0.0.1", "a@b.co");

    expect(sixth.status).toBe(429);
    expect(sixth.body.error.code).toBe("RATE_LIMITED");
  });

  it("does not lock the account: another IP, or another email on the same IP, still gets through", async () => {
    const { app } = build(401);
    for (let i = 0; i < 6; i++) await attempt(app, "10.0.0.1", "a@b.co");

    expect((await attempt(app, "10.0.0.2", "a@b.co")).status).toBe(401);
    expect((await attempt(app, "10.0.0.1", "other@b.co")).status).toBe(401);
  });

  it("treats the email case-insensitively", async () => {
    const { app } = build(401);
    for (let i = 0; i < 5; i++) await attempt(app, "10.0.0.1", i % 2 ? "A@B.co" : "a@b.co ");
    expect((await attempt(app, "10.0.0.1", "a@b.co")).status).toBe(429);
  });

  it("successful requests give their slot back, so they never exhaust the budget", async () => {
    const { app } = build(200);
    for (let i = 0; i < 20; i++) expect((await attempt(app, "10.0.0.1", "a@b.co")).status).toBe(200);
  });

  it("failures after successes still add up to the limit", async () => {
    const c = clock();
    const limiter = createRateLimiter({
      name: "x", windowMs: 15 * MINUTE, max: 5, key: ipKey, countOn: "failure", now: c.now,
    });
    const app = express();
    app.use("/thing", limiter.middleware);
    app.all("/thing", (req, res) => void res.status(req.header("x-result") === "fail" ? 401 : 200).end());

    for (let i = 0; i < 3; i++) await request(app).get("/thing").set("x-result", "fail");
    for (let i = 0; i < 10; i++) await request(app).get("/thing").set("x-result", "ok");
    for (let i = 0; i < 2; i++) await request(app).get("/thing").set("x-result", "fail");

    expect((await request(app).get("/thing").set("x-result", "ok")).status).toBe(429);
  });

  it("a parallel burst is counted on arrival, before any answer exists", async () => {
    const { app } = build(401);
    const burst = await Promise.all(
      Array.from({ length: 12 }, () => attempt(app, "10.0.0.1", "a@b.co")),
    );

    const statuses = burst.map((r) => r.status);
    expect(statuses.filter((s) => s === 401).length).toBe(5);
    expect(statuses.filter((s) => s === 429).length).toBe(7);
  });

  it("the budget returns after the window", async () => {
    const { app, c } = build(401);
    for (let i = 0; i < 6; i++) await attempt(app, "10.0.0.1", "a@b.co");
    c.advance(15 * MINUTE);
    expect((await attempt(app, "10.0.0.1", "a@b.co")).status).toBe(401);
  });
});

describe("key functions", () => {
  const fake = (ip: string | undefined, body: unknown) => ({ ip, body }) as unknown as Request;

  it("emailAndIpKey normalises the email and tolerates missing or non-string bodies", () => {
    expect(emailAndIpKey(fake("1.1.1.1", { email: "  A@B.co " }))).toBe("1.1.1.1|a@b.co");
    expect(emailAndIpKey(fake("1.1.1.1", { email: 5 }))).toBe("1.1.1.1|");
    expect(emailAndIpKey(fake("1.1.1.1", undefined))).toBe("1.1.1.1|");
    expect(emailAndIpKey(fake(undefined, {}))).toBe("unknown|");
  });

  it("emailAndIpKey bounds the email length so a huge value cannot bloat a key", () => {
    expect(emailAndIpKey(fake("1.1.1.1", { email: "a".repeat(5000) })).length).toBe("1.1.1.1|".length + 254);
  });
});

describe("contract presets on the real app (AC-REG-09, AC-VER-08 IP part, AC-CORS-03)", () => {
  const post = (app: express.Express, path: string, origin = FRONTEND) =>
    request(app).post(path).set("Origin", origin).set("Content-Type", "application/json").send("{}");

  it.each([
    ["register", "/api/v1/auth/teacher/register", 5],
    ["verify-email", "/api/v1/auth/verify-email", 20],
    ["resend-verification", "/api/v1/auth/resend-verification", 5],
    ["complete-registration", "/api/v1/auth/teacher/complete-registration", 20],
    ["logout", "/api/v1/auth/logout", 120],
  ])("%s: request number max+1 → 429 RATE_LIMITED with details.retryAfterSeconds", async (_name, path, max) => {
    const app = createApp();

    // guards passed: the route answers 400 (built, empty body) or the JSON 404 (login/logout: T-9, not built yet)
    // Every route is built now: validation answers 400, logout answers 200 (the budget is consumed on arrival either way).
    const answer = path.endsWith("/logout") ? 200 : 400;
    for (let i = 0; i < max; i++) expect((await post(app, path)).status).toBe(answer);
    const blocked = await post(app, path);

    expect(blocked.status).toBe(429);
    expect(blocked.body.error.code).toBe("RATE_LIMITED");
    expect(blocked.body.error.details.retryAfterSeconds).toBeGreaterThanOrEqual(1);
    expect(blocked.headers["retry-after"]).toBe(String(blocked.body.error.details.retryAfterSeconds));
    expect(blocked.headers["cache-control"]).toBe("no-store");
  });

  it("GET /auth/me is limited to 120 per minute", async () => {
    const app = createApp();
    for (let i = 0; i < 120; i++) await request(app).get("/api/v1/auth/me").set("Origin", FRONTEND);
    expect((await request(app).get("/api/v1/auth/me").set("Origin", FRONTEND)).status).toBe(429);
  });

  it("AC-CORS-03: the 429 is readable by the browser (Retry-After exposed to the Frontend origin)", async () => {
    const app = createApp();
    for (let i = 0; i < 5; i++) await post(app, "/api/v1/auth/teacher/register");

    const blocked = await post(app, "/api/v1/auth/teacher/register");

    expect(blocked.status).toBe(429);
    expect(blocked.headers["access-control-allow-origin"]).toBe(FRONTEND);
    expect(String(blocked.headers["access-control-expose-headers"])).toContain("Retry-After");
  });

  it("limiters are independent per endpoint", async () => {
    const app = createApp();
    for (let i = 0; i < 6; i++) await post(app, "/api/v1/auth/teacher/register");
    expect((await post(app, "/api/v1/auth/login")).status).toBe(400); // its own (failure-only) limiter is untouched
  });

  it("each createApp() has its own state", async () => {
    const first = createApp();
    for (let i = 0; i < 6; i++) await post(first, "/api/v1/auth/teacher/register");
    expect((await post(createApp(), "/api/v1/auth/teacher/register")).status).toBe(400); // passed the limiter: validation answers
  });

  it("requests rejected by the origin or content-type guards do not consume the budget", async () => {
    const app = createApp();
    for (let i = 0; i < 20; i++) await post(app, "/api/v1/auth/teacher/register", "http://evil.example"); // 403
    for (let i = 0; i < 20; i++) await request(app).post("/api/v1/auth/teacher/register").set("Origin", FRONTEND); // 415

    expect((await post(app, "/api/v1/auth/teacher/register")).status).toBe(400); // budget intact: validation answers
  });

  it("only the endpoint's own method is limited, and sub-paths are not", async () => {
    const app = createApp();
    for (let i = 0; i < 10; i++) await request(app).get("/api/v1/auth/teacher/register").set("Origin", FRONTEND); // GET → 404
    for (let i = 0; i < 10; i++) await post(app, "/api/v1/auth/teacher/register/extra");
    expect((await post(app, "/api/v1/auth/teacher/register")).status).toBe(400);
  });

  it("the differently-cased path is the same endpoint and shares the budget", async () => {
    const app = createApp();
    for (let i = 0; i < 3; i++) await post(app, "/API/V1/AUTH/TEACHER/REGISTER");
    for (let i = 0; i < 2; i++) await post(app, "/api/v1/auth/teacher/register");
    expect((await post(app, "/api/v1/auth/teacher/register")).status).toBe(429);
  });

  it("the per-(email, IP) login limiter is built here and mounted inside the login route chain (T-9)", () => {
    const limiters = createAuthRateLimiters();
    expect(limiters.loginPerEmail.name).toBe("login-per-email");
    expect(limiters.loginPerEmail.size()).toBe(0);
  });
});
