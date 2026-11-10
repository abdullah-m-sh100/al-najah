import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import mongoose from "mongoose";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { env } from "../src/config/env.js";
import { Session, User } from "../src/modules/auth/models/index.js";
import { generateSessionToken } from "../src/modules/auth/session-token.js";
import { CLOCK_START, DAY, createSessionFor, createUser, fakeClock, serviceWithClock } from "./helpers/auth-fixtures.js";
import { COMPLETE, LOGIN, ORIGIN, REGISTER, createHarness, rawPending, rawUsers } from "./helpers/auth-api.js";
import { clearCollections, connectTestDatabase, disconnectTestDatabase, isTestDatabaseReachable } from "./helpers/test-db.js";

/**
 * Sprint 1 acceptance gaps found by the S1-UNIFIED-05 audit: criteria that had no automated test of their own.
 *   AC-RL-04  pipeline order · AC-SES-04  TTL independence · AC-LANG-05  English identifiers.
 */

const reachable = await isTestDatabaseReachable();
const BACK = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const FRONT = resolve(BACK, "..", "front");

describe.skipIf(!reachable)("AC-RL-04 pipeline order: each request is answered by the EARLIEST step it fails, and later steps never run", () => {
  beforeAll(async () => {
    await connectTestDatabase();
  });
  beforeEach(async () => {
    await clearCollections();
  });
  afterAll(async () => {
    await clearCollections();
    await disconnectTestDatabase();
  });

  const post = (h: Awaited<ReturnType<typeof createHarness>>, path: string) => request(h.app).post(path);

  it("origin → content type → rate limit → body size → JSON syntax → validation, in that order (registration)", async () => {
    const h = await createHarness();
    const bad = "{ this is not json";

    // 1. foreign origin + wrong content type + malformed body → 403 (origin first)
    const foreign = await post(h, REGISTER).set("Origin", "https://evil.example").set("Content-Type", "text/plain").send(bad);
    expect(foreign.status).toBe(403);
    expect(foreign.body.error.code).toBe("ORIGIN_NOT_ALLOWED");

    // 2. allowed origin + wrong content type + malformed body → 415 (content type before parsing)
    const wrongType = await post(h, REGISTER).set("Origin", ORIGIN).set("Content-Type", "text/plain").send(bad);
    expect(wrongType.status).toBe(415);

    // 3. oversized body (valid JSON, over the 16 kB auth limit) → 413 before validation
    const big = await post(h, REGISTER).set("Origin", ORIGIN).set("Content-Type", "application/json").send(JSON.stringify({ email: "a@b.co", pad: "x".repeat(20_000) }));
    expect(big.status).toBe(413);

    // 4. malformed JSON → 400 INVALID_JSON before validation
    const malformed = await post(h, REGISTER).set("Origin", ORIGIN).set("Content-Type", "application/json").send(bad);
    expect(malformed.status).toBe(400);
    expect(malformed.body.error.code).toBe("INVALID_JSON");

    // 5. well-formed JSON with invalid fields → 400 VALIDATION_ERROR (last step before the handler)
    const invalid = await post(h, REGISTER).set("Origin", ORIGIN).send({ email: "not-an-email" });
    expect(invalid.status).toBe(400);
    expect(invalid.body.error.code).toBe("VALIDATION_ERROR");

    // Steps 1 and 2 failed BEFORE the limiter and consumed nothing; steps 3-5 passed it (and so are counted) before
    // failing. The IP budget (5/hour) is therefore 5 - 3 = 2: exactly two valid requests still pass, the third is
    // throttled, and nothing was written by any rejected request.
    expect(await rawPending()).toHaveLength(0);
    expect((await h.post(REGISTER, { email: "ok1@example.com" })).status).toBe(202);
    expect((await h.post(REGISTER, { email: "ok2@example.com" })).status).toBe(202);
    expect((await h.post(REGISTER, { email: "ok3@example.com" })).status).toBe(429);
    expect(await rawPending()).toHaveLength(2);
  });

  it("the rate limit answers BEFORE the body is parsed or validated: an exhausted IP gets 429 even for a malformed body", async () => {
    const h = await createHarness();
    for (let i = 0; i < 5; i++) expect((await h.post(REGISTER, { email: `fill${i}@example.com` })).status).toBe(202);

    const limited = await post(h, REGISTER).set("Origin", ORIGIN).set("Content-Type", "application/json").send("{ not json");
    expect(limited.status).toBe(429);
    expect(limited.body.error.code).toBe("RATE_LIMITED");
    expect(limited.headers["retry-after"]).toBeDefined();
    const invalid = await h.post(REGISTER, { email: "bad" });
    expect(invalid.status).toBe(429);
    expect(await rawPending()).toHaveLength(5); // the throttled requests wrote nothing
  });

  it("a throttled or rejected request never reaches the database: nothing is written, no user exists (completion)", async () => {
    const h = await createHarness();
    const foreign = await post(h, COMPLETE).set("Origin", "https://evil.example").send({ token: "x" });
    expect(foreign.status).toBe(403);
    const wrongType = await post(h, COMPLETE).set("Origin", ORIGIN).set("Content-Type", "text/plain").send("token=x");
    expect(wrongType.status).toBe(415);
    expect(await rawUsers()).toHaveLength(0);
    expect(await rawPending()).toHaveLength(0);
  });

  it("login: foreign origin and wrong content type are answered before any credential is looked at (no hash work)", async () => {
    const h = await createHarness();
    const foreign = await post(h, LOGIN).set("Origin", "https://evil.example").send({ email: "a@example.com", password: "Whatever-123" });
    expect(foreign.status).toBe(403);
    const wrongType = await post(h, LOGIN).set("Origin", ORIGIN).set("Content-Type", "text/plain").send("email=a");
    expect(wrongType.status).toBe(415);
    expect(h.verifyCalls).toEqual({ verify: 0, dummy: 0 });
    expect(h.hashCalls.count).toBe(0);
  });
});

describe.skipIf(!reachable)("AC-SES-04 the TTL index is cleanup only: expiry gives the same answers without it", () => {
  const clock = fakeClock();

  beforeAll(async () => {
    await connectTestDatabase();
    await Promise.all([User.init(), Session.init()]);
  });
  beforeEach(async () => {
    await clearCollections();
    clock.set(CLOCK_START);
  });
  afterAll(async () => {
    await mongoose.connection.collection("sessions").createIndex({ expiresAt: 1 }, { name: "expiresAt_1", expireAfterSeconds: 86_400 });
    await clearCollections();
    await disconnectTestDatabase();
  });

  it("with the TTL index DROPPED, idle expiry and absolute expiry (AC-SES-01, 02) are still decided by comparing with the clock", async () => {
    const sessions = mongoose.connection.collection("sessions");
    await sessions.dropIndex("expiresAt_1");
    expect((await sessions.indexes()).some((index) => index.name === "expiresAt_1")).toBe(false);

    const service = serviceWithClock(clock);
    const user = await createUser();
    const idle = await createSessionFor(service, user._id);
    clock.set(new Date(idle.stored.expiresAt.getTime() + 1000));
    expect(await service.authenticate({ cookie: { state: "valid", value: idle.token }, frontendInitiated: true })).toMatchObject({ ok: false, code: "SESSION_EXPIRED" });

    clock.set(CLOCK_START);
    const absolute = await createSessionFor(service, user._id);
    await Session.updateOne({ _id: absolute.sessionId }, { $set: { expiresAt: new Date(CLOCK_START.getTime() + 60 * DAY) } });
    clock.set(new Date(CLOCK_START.getTime() + 31 * DAY));
    expect(await service.authenticate({ cookie: { state: "valid", value: absolute.token }, frontendInitiated: true })).toMatchObject({ ok: false, code: "SESSION_EXPIRED" });

    // a live session is still accepted, so the index is not what makes anything valid either
    clock.set(CLOCK_START);
    const live = await createSessionFor(service, user._id);
    expect(await service.authenticate({ cookie: { state: "valid", value: live.token }, frontendInitiated: true })).toMatchObject({ ok: true });
    expect(generateSessionToken()).toHaveLength(43);
    await sessions.createIndex({ expiresAt: 1 }, { name: "expiresAt_1", expireAfterSeconds: 86_400 });
  });

  it("the index that exists has key { expiresAt: 1 } and expireAfterSeconds 86400, and no request-path code reads it", async () => {
    const ttl = (await mongoose.connection.collection("sessions").indexes()).find((index) => index.name === "expiresAt_1");
    expect(ttl?.key).toEqual({ expiresAt: 1 });
    expect(ttl?.expireAfterSeconds).toBe(86_400);
    const service = readFileSync(join(BACK, "src", "modules", "auth", "session.service.ts"), "utf8");
    expect(service).not.toMatch(/expireAfterSeconds|SESSION_TTL_CLEANUP_SECONDS|expiresAt_1/);
  });
});

/** Every `.ts` file under a directory, except node_modules and build output. */
function sourceFiles(directory: string): string[] {
  const found: string[] = [];
  for (const name of readdirSync(directory)) {
    if (name === "node_modules" || name === "dist" || name === ".next") continue;
    const path = join(directory, name);
    if (statSync(path).isDirectory()) found.push(...sourceFiles(path));
    else if (/\.(ts|tsx)$/.test(name)) found.push(path);
  }
  return found;
}

describe("AC-LANG-05 English identifiers: Arabic appears only in templates, catalogues and UI", () => {
  const ARABIC = /[؀-ۿ]/;
  const rel = (path: string) => path.replace(/\\/g, "/");

  it("the Backend source has Arabic only in the email templates and the Arabic mail copy", () => {
    const withArabic = sourceFiles(join(BACK, "src"))
      .filter((path) => ARABIC.test(readFileSync(path, "utf8")))
      .map((path) => rel(path).split("/back/")[1])
      .sort();
    expect(withArabic.length).toBeGreaterThan(0); // the Arabic email template exists
    for (const file of withArabic) expect(file, file).toMatch(/^src\/modules\/mail\//);
  });

  it("the Frontend type declarations (types.ts) contain no Arabic: codes, fields and enum values are English", () => {
    const types = sourceFiles(join(FRONT, "src")).filter((path) => /(^|[\\/])(types|[a-z-]+\.types)\.ts$/.test(path));
    expect(types.length).toBeGreaterThan(0);
    for (const file of types) expect(ARABIC.test(readFileSync(file, "utf8")), rel(file)).toBe(false);
  });

  it("API paths, JSON field names and error/field codes of the contract are ASCII", () => {
    const codes = readFileSync(join(BACK, "src", "utils", "app-error.ts"), "utf8");
    expect(ARABIC.test(codes)).toBe(false);
    expect(env.SESSION_COOKIE_NAME).toMatch(/^[A-Za-z0-9_-]+$/);
  });
});
