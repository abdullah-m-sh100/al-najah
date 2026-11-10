import express from "express";
import request from "supertest";
import { describe, expect, it } from "vitest";

import {
  configureTrustProxy,
  describeTrustProxy,
  trustProxyWarning,
} from "../src/config/trust-proxy.js";
import { createRateLimiter, ipKey } from "../src/middlewares/rate-limit.js";
import type { TrustProxySetting } from "../src/config/env.js";

/** A mini app configured by the real `configureTrustProxy`, echoing the client IP Express derives. */
function appWith(setting: TrustProxySetting | undefined) {
  const app = express();
  configureTrustProxy(app, setting);
  app.get("/ip", (req, res) => void res.json({ ip: req.ip }));
  return app;
}

const FORGED = "203.0.113.9";

describe("AC-RL-05 — unset: X-Forwarded-For is ignored", () => {
  it("req.ip stays the socket address whatever the header says", async () => {
    const app = appWith(undefined);

    const plain = await request(app).get("/ip");
    const forged = await request(app).get("/ip").set("X-Forwarded-For", FORGED);
    const chain = await request(app).get("/ip").set("X-Forwarded-For", `${FORGED}, 198.51.100.7`);

    expect(forged.body.ip).toBe(plain.body.ip);
    expect(chain.body.ip).toBe(plain.body.ip);
    expect(forged.body.ip).not.toBe(FORGED);
  });

  it("a forged X-Forwarded-For cannot change the rate-limit key", async () => {
    const limiter = createRateLimiter({ name: "t", windowMs: 60_000, max: 1, key: ipKey });
    const app = appWith(undefined);
    app.use(limiter.middleware);
    app.get("/limited", (_req, res) => void res.json({ ok: true }));

    expect((await request(app).get("/limited").set("X-Forwarded-For", "10.0.0.1")).status).toBe(200);
    // A different forged address would have been a new bucket if the header were trusted.
    expect((await request(app).get("/limited").set("X-Forwarded-For", "10.0.0.2")).status).toBe(429);
    expect((await request(app).get("/limited")).status).toBe(429);
  });

  it("is the same as an explicit false: nothing is trusted", () => {
    const app = appWith(undefined);
    expect(app.get("trust proxy")).toBe(false);
    expect(app.get("trust proxy fn")("127.0.0.1", 0)).toBe(false);
  });
});

describe('AC-RL-05 — "loopback": only a proxy on this machine is believed', () => {
  it("the client address is taken from X-Forwarded-For when the immediate peer is loopback", async () => {
    const app = appWith("loopback");

    const res = await request(app).get("/ip").set("X-Forwarded-For", FORGED);

    expect(res.body.ip).toBe(FORGED); // supertest connects from loopback
  });

  it("with a chain, the right-most untrusted address wins (a forged leftmost entry is ignored)", async () => {
    const app = appWith("loopback");

    const res = await request(app).get("/ip").set("X-Forwarded-For", `1.1.1.1, ${FORGED}`);

    expect(res.body.ip).toBe(FORGED);
  });

  it("different forwarded clients get different rate-limit buckets", async () => {
    const limiter = createRateLimiter({ name: "t", windowMs: 60_000, max: 1, key: ipKey });
    const app = appWith("loopback");
    app.use(limiter.middleware);
    app.get("/limited", (_req, res) => void res.json({ ok: true }));

    expect((await request(app).get("/limited").set("X-Forwarded-For", "10.0.0.1")).status).toBe(200);
    expect((await request(app).get("/limited").set("X-Forwarded-For", "10.0.0.2")).status).toBe(200);
    expect((await request(app).get("/limited").set("X-Forwarded-For", "10.0.0.1")).status).toBe(429);
  });

  it("trusts loopback peers only (Express's compiled trust function)", () => {
    const trust = appWith("loopback").get("trust proxy fn") as (addr: string, hop: number) => boolean;

    for (const loopback of ["127.0.0.1", "127.8.9.10", "::1", "::ffff:127.0.0.1"]) {
      expect(trust(loopback, 0), loopback).toBe(true);
    }
    for (const other of ["10.0.0.5", "192.168.1.20", "203.0.113.9", "8.8.8.8", "2001:db8::1"]) {
      expect(trust(other, 0), other).toBe(false);
    }
  });
});

describe("AC-RL-05 — a number of trusted hops", () => {
  it("accepts a whole number of hops and trusts exactly that many", () => {
    const trust = appWith(2).get("trust proxy fn") as (addr: string, hop: number) => boolean;

    expect(trust("10.0.0.5", 0)).toBe(true);
    expect(trust("10.0.0.6", 1)).toBe(true);
    expect(trust("10.0.0.7", 2)).toBe(false);
  });

  it("with one hop the forwarded address is believed", async () => {
    const res = await request(appWith(1)).get("/ip").set("X-Forwarded-For", FORGED);
    expect(res.body.ip).toBe(FORGED);
  });
});

describe("start-up messages", () => {
  it.each([
    [undefined, "disabled (req.ip is the socket address)"],
    ["loopback", "loopback (a proxy on this machine)"],
    [1, "1 proxy hop"],
    [3, "3 proxy hops"],
  ] as const)("describeTrustProxy(%j)", (setting, expected) => {
    expect(describeTrustProxy(setting)).toBe(expected);
  });

  it("warns only in production, and only when no setting was given", () => {
    expect(trustProxyWarning(undefined, "production")).toMatch(/TRUST_PROXY is not set/);
    expect(trustProxyWarning(undefined, "development")).toBeNull();
    expect(trustProxyWarning(undefined, "test")).toBeNull();
    expect(trustProxyWarning("loopback", "production")).toBeNull();
    expect(trustProxyWarning(2, "production")).toBeNull();
  });

  it("the warning contains no secret and no configuration value", () => {
    const text = `${trustProxyWarning(undefined, "production")} ${describeTrustProxy("loopback")}`;
    expect(text).not.toMatch(/mongodb|password|secret|token/i);
  });
});
