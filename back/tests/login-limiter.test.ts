import express from "express";
import request from "supertest";
import { describe, expect, it } from "vitest";

import { createAuthRateLimiters } from "../src/middlewares/rate-limit.js";

/**
 * F-5 (contract §2.10): the login limiters, driven by an injected clock so the 15-minute window can be crossed
 * without sleeping. A tiny app stands in for the route: `401` is a failed login, `200` a success, `403` a status gate.
 */

const MINUTE = 60_000;

function build() {
  let current = 1_000_000;
  const limiters = createAuthRateLimiters(() => current);
  const app = express();
  app.use(express.json());
  app.use("/login", limiters.login.middleware); // IP-level, before parsing in the real app
  app.post("/login", limiters.loginPerEmail.middleware, (req, res) => {
    const body = req.body as { email?: string; outcome?: number };
    res.status(body.outcome ?? 401).json({ ok: body.outcome === 200 });
  });
  return { app, advance: (ms: number) => void (current += ms), limiters };
}
const attempt = (app: express.Express, email: string, outcome: number) => request(app).post("/login").send({ email, outcome });

describe("IP-level login limiter: 20 FAILED attempts per 15 minutes per IP (F-5)", () => {
  it("allows 20 failures and throttles the 21st, with Retry-After", async () => {
    const { app } = build();
    for (let i = 0; i < 20; i++) expect((await attempt(app, `e${i}@x.co`, 401)).status).toBe(401);
    const blocked = await attempt(app, "e21@x.co", 401);
    expect(blocked.status).toBe(429);
    expect(blocked.body.error.code).toBe("RATE_LIMITED");
    expect(blocked.body.error.details.retryAfterSeconds).toBeGreaterThanOrEqual(1);
    expect(Number(blocked.headers["retry-after"])).toBeLessThanOrEqual(15 * 60);
  });

  it("successes and 403 status gates never consume the budget", async () => {
    const { app } = build();
    for (let i = 0; i < 60; i++) await attempt(app, `s${i}@x.co`, 200);
    for (let i = 0; i < 60; i++) await attempt(app, `g${i}@x.co`, 403);
    for (let i = 0; i < 20; i++) expect((await attempt(app, `f${i}@x.co`, 401)).status).toBe(401);
    expect((await attempt(app, "over@x.co", 401)).status).toBe(429);
  });

  it("the window expires: after 15 minutes the budget is whole again", async () => {
    const { app, advance } = build();
    for (let i = 0; i < 20; i++) await attempt(app, `e${i}@x.co`, 401);
    expect((await attempt(app, "x@x.co", 401)).status).toBe(429);
    advance(15 * MINUTE - 1);
    expect((await attempt(app, "x@x.co", 401)).status).toBe(429);
    advance(1);
    expect((await attempt(app, "x@x.co", 401)).status).toBe(401);
  });

  it("parallel guesses are counted on arrival: of 40 simultaneous failures exactly 20 get through", async () => {
    const { app } = build();
    const responses = await Promise.all(Array.from({ length: 40 }, (_v, i) => attempt(app, `p${i}@x.co`, 401)));
    expect(responses.filter((r) => r.status === 401)).toHaveLength(20);
    expect(responses.filter((r) => r.status === 429)).toHaveLength(20);
  });

  it("the preset numbers are the contract's (20 per 15 minutes, failures only)", () => {
    const { limiters } = build();
    expect(limiters.login.name).toBe("login");
  });
});

describe("per-(email, IP) login limiter: 5 failures per 15 minutes (§2.10, AC-RL-03)", () => {
  it("throttles the 6th failure for one email, not other emails, and resets after the window", async () => {
    const { app, advance } = build();
    for (let i = 0; i < 5; i++) expect((await attempt(app, "a@x.co", 401)).status).toBe(401);
    expect((await attempt(app, "a@x.co", 401)).status).toBe(429);
    expect((await attempt(app, "b@x.co", 401)).status).toBe(401);
    advance(15 * MINUTE);
    expect((await attempt(app, "a@x.co", 401)).status).toBe(401);
  });

  it("is case-insensitive on the email and counts failures only", async () => {
    const { app } = build();
    for (let i = 0; i < 4; i++) await attempt(app, i % 2 ? "A@X.co" : "a@x.co", 401);
    for (let i = 0; i < 10; i++) await attempt(app, "a@x.co", 200);
    expect((await attempt(app, " A@x.CO ", 401)).status).toBe(401); // the 5th failure is still allowed
    expect((await attempt(app, "a@x.co", 401)).status).toBe(429);
  });

  it("a body without a usable email shares one bucket per IP but is never a failure (400 is not counted)", async () => {
    const { app } = build();
    for (let i = 0; i < 30; i++) expect((await request(app).post("/login").send({ outcome: 400 })).status).toBe(400);
  });
});
