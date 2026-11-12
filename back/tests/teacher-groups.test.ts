import { spawnSync } from "node:child_process";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import mongoose, { Types } from "mongoose";
import request from "supertest";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { createApp } from "../src/app.js";
import { planIndexes } from "../src/maintenance/index-management.js";
import { readOnlyFromConnection } from "../src/maintenance/readonly-db.js";
import { createTeacherGroupRateLimiters } from "../src/middlewares/rate-limit.js";
import { createAuthServices } from "../src/modules/auth/auth.routes.js";
import { PendingRegistration, Session, TeacherProfile, User } from "../src/modules/auth/models/index.js";
import { GROUP_CODE_ALPHABET, GROUP_CODE_LENGTH, GROUP_CODE_MAX_ATTEMPTS } from "../src/modules/groups/group.constants.js";
import { formatGroupCode, generateGroupCode, isGroupCode, normalizeGroupCode } from "../src/modules/groups/group-code.js";
import { GROUP_INDEX_DEFINITIONS } from "../src/modules/groups/group-indexes.js";
import { Group } from "../src/modules/groups/models/group.model.js";
import { createTeacherGroupsService } from "../src/modules/groups/teacher-groups.service.js";
import { InMemoryMailService } from "../src/modules/mail/index.js";
import { logger } from "../src/utils/logger.js";
import { createSessionFor, createTeacherProfile, createUser, fakeClock, serviceWithClock } from "./helpers/auth-fixtures.js";
import { ORIGIN, cookieHeader, realHasher } from "./helpers/auth-api.js";
import { isolatedChildEnv } from "./helpers/child-env.js";
import { clearCollections, connectTestDatabase, disconnectTestDatabase, isTestDatabaseReachable } from "./helpers/test-db.js";

/**
 * S3-UNIFIED-01 — teacher groups (docs/contracts/sprint3-groups-membership-contract.md). Writes on `alnajah_test`
 * only; code generators are injected where determinism matters.
 */

const reachable = await isTestDatabaseReachable();
const BASE = "/api/v1/teacher/groups";
const SECRET = /passwordHash|tokenHash|teacherId|schemaVersion|"_id"|"__v"|\$argon2|emailVerification|sessionId/;
const CODE_RE = new RegExp(`^[${GROUP_CODE_ALPHABET}]{${GROUP_CODE_LENGTH}}$`);

// ------------------------------------------------------------------ the code (no database)
describe("group invitation codes", () => {
  it("(2, 3) 8 symbols from the 32-symbol alphabet without 0, O, 1, I", () => {
    expect(GROUP_CODE_ALPHABET).toHaveLength(32);
    expect(GROUP_CODE_ALPHABET).not.toMatch(/[0O1I]/);
    expect(new Set(GROUP_CODE_ALPHABET).size).toBe(32);
    for (let i = 0; i < 2000; i += 1) expect(generateGroupCode()).toMatch(CODE_RE);
  });

  it("uses crypto randomness uniformly: byte & 31 indexes the alphabet (deterministic bytes)", () => {
    expect(generateGroupCode(() => Buffer.from([0, 1, 2, 3, 28, 29, 30, 31]))).toBe("ABCDZ789".replace("Z", GROUP_CODE_ALPHABET[28] as string));
    expect(generateGroupCode(() => Buffer.from([32, 64, 96, 128, 160, 192, 224, 255]))).toBe(`${"A".repeat(7)}9`);
    expect(() => generateGroupCode(() => Buffer.alloc(3))).toThrow(/random bytes/);
    // Every symbol is reachable and roughly equally likely over many draws (no bias, no stuck symbol).
    const counts = new Map<string, number>();
    for (let i = 0; i < 4000; i += 1) for (const ch of generateGroupCode()) counts.set(ch, (counts.get(ch) ?? 0) + 1);
    expect(counts.size).toBe(32);
    for (const n of counts.values()) expect(n).toBeGreaterThan(700); // expected 1000 each
    const source = readFileSync(fileURLToPath(new URL("../src/modules/groups/group-code.ts", import.meta.url)), "utf8");
    expect(source).toMatch(/from "node:crypto"/);
    const code = source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, ""); // comments explain what is NOT used
    expect(code).not.toMatch(/Math\.random|Date\.now|ObjectId/);
  });

  it("normalisation for future input: trim, drop spaces/hyphens, upper-case; invalid symbols refused (no look-alike mapping)", () => {
    expect(normalizeGroupCode("  k7m3-qx9p ")).toBe("K7M3QX9P");
    expect(normalizeGroupCode("K7M3 QX9P")).toBe("K7M3QX9P");
    for (const bad of ["K7M3QX9", "K7M3QX9PP", "K7M3QX0P", "K7M3QXOP", "K7M3QX1P", "K7M3QXIP", "K7M3QX9!", ""]) expect(normalizeGroupCode(bad), bad).toBeNull();
    expect(isGroupCode("k7m3qx9p")).toBe(false); // stored form is upper-case
    expect(formatGroupCode("K7M3QX9P")).toBe("K7M3-QX9P");
  });
});

// ------------------------------------------------------------------ the API (alnajah_test)
function harness(generateCode?: () => string, maxAttempts?: number) {
  const clock = fakeClock();
  let limiterMs = 0;
  const sessions = serviceWithClock({ now: clock.now });
  const mail = new InMemoryMailService();
  const auth = createAuthServices({ mail, now: clock.now, getPasswordHasher: realHasher, sessions });
  const app = createApp({
    auth,
    teacherGroups: createTeacherGroupsService({ ...(generateCode ? { generateCode } : {}), ...(maxAttempts ? { maxAttempts } : {}) }),
    teacherRateLimiters: createTeacherGroupRateLimiters(() => limiterMs),
  });
  const withCookie = (req: request.Test, token: string | null) => (token ? req.set("Cookie", cookieHeader(token)) : req);
  return {
    app,
    mail,
    sessions,
    advance: (ms: number) => void (limiterMs += ms),
    get: (path: string, token: string | null) => withCookie(request(app).get(path).set("Origin", ORIGIN), token),
    post: (path: string, token: string | null, body: unknown = {}) =>
      withCookie(request(app).post(path).set("Origin", ORIGIN).set("Content-Type", "application/json"), token).send(JSON.stringify(body)),
  };
}
type H = ReturnType<typeof harness>;

async function signedIn(h: H, role: "admin" | "teacher" | "student", status: "approved" | "pending_approval" = "approved", withProfile = role === "teacher") {
  const user = await createUser({ role, status, phone: role === "teacher" ? "+201012345678" : null });
  if (withProfile) await createTeacherProfile(user._id);
  const { token } = await createSessionFor(h.sessions, user._id);
  return { user, token };
}
const rawGroups = () => mongoose.connection.collection("groups").find({}).sort({ _id: 1 }).toArray();

describe.skipIf(!reachable)("teacher groups API on alnajah_test", () => {
  let h: H;
  let teacher: Awaited<ReturnType<typeof signedIn>>;

  beforeAll(async () => {
    await connectTestDatabase();
    await Promise.all([User.init(), TeacherProfile.init(), Session.init(), PendingRegistration.init(), Group.init()]);
  });
  beforeEach(async () => {
    await clearCollections();
    await Group.createIndexes();
    h = harness();
    teacher = await signedIn(h, "teacher");
  });
  afterEach(() => vi.restoreAllMocks());
  afterAll(async () => {
    await clearCollections();
    await disconnectTestDatabase();
  });

  // ---------------------------------------------------------------- create
  it("(1, 2, 3, 5) an approved teacher creates a group: 201, server-generated valid code, owned by the caller", async () => {
    const res = await h.post(BASE, teacher.token, { name: "  الرياضيات   للصف العاشر ", description: " مجموعة تقوية\r\nأسبوعية " });
    expect(res.status).toBe(201);
    expect(res.body.message).toBe("Group created");
    const group = res.body.data.group;
    expect(Object.keys(group).sort()).toEqual(["code", "createdAt", "description", "id", "name", "updatedAt"]);
    expect(group).toMatchObject({ name: "الرياضيات للصف العاشر", description: "مجموعة تقوية\nأسبوعية" });
    expect(group.code).toMatch(CODE_RE);
    const [stored] = await rawGroups();
    expect(String(stored?.teacherId)).toBe(teacher.user._id.toString());
    expect(stored).toMatchObject({ code: group.code, schemaVersion: 1, name: "الرياضيات للصف العاشر" });
    expect(res.headers["cache-control"]).toBe("no-store");
  });

  it("(6, 7, 29) teacherId, code and every other unknown field are refused (unrecognized_key); nothing is written", async () => {
    const other = new Types.ObjectId().toString();
    for (const extra of [{ teacherId: other }, { code: "ABCDEFGH" }, { students: [] }, { status: "active" }, { _id: other }, { role: "teacher" }, { ownerId: other }]) {
      const res = await h.post(BASE, teacher.token, { name: "مجموعة", ...extra });
      expect(res.status, JSON.stringify(extra)).toBe(400);
      expect(res.body.error.details.some((d: { code: string }) => d.code === "unrecognized_key")).toBe(true);
    }
    expect((await h.post(BASE, teacher.token, [])).status).toBe(400);
    expect(await rawGroups()).toEqual([]);
  });

  it("(8, 9, 10) validation: name required, 3–80, not blank, no control characters; description ≤ 500, blank → null", async () => {
    const cases: Array<[unknown, string, string]> = [
      [{}, "name", "required"],
      [{ name: "   " }, "name", "too_short"],
      [{ name: "أب" }, "name", "too_short"],
      [{ name: "س".repeat(81) }, "name", "too_long"],
      [{ name: `مجموعة${String.fromCharCode(0)}` }, "name", "invalid_format"],
      [{ name: `مجموعة${String.fromCharCode(7)}أ` }, "name", "invalid_format"],
      [{ name: 42 }, "name", "invalid_type"],
      [{ name: "مجموعة", description: "س".repeat(501) }, "description", "too_long"],
      [{ name: "مجموعة", description: `وصف${String.fromCharCode(7)}` }, "description", "invalid_format"],
      [{ name: "مجموعة", description: 5 }, "description", "invalid_type"],
    ];
    for (const [body, path, code] of cases) {
      const res = await h.post(BASE, teacher.token, body);
      expect(res.status, JSON.stringify(body).slice(0, 60)).toBe(400);
      expect(res.body.error.details[0]).toMatchObject({ path, code });
    }
    expect((await h.post(BASE, teacher.token, { name: "س".repeat(80), description: "س".repeat(500) })).status).toBe(201);
    expect((await h.post(BASE, teacher.token, { name: "مجموعة <b>غامقة</b>", description: "   " })).body.data.group).toMatchObject({ name: "مجموعة <b>غامقة</b>", description: null });
    // Whitespace (a tab included) is collapsed to one space before the control-character check.
    expect((await h.post(BASE, teacher.token, { name: `مجموعة${String.fromCharCode(9)}أ` })).body.data.group.name).toBe("مجموعة أ");
    const big = await h.post(BASE, teacher.token, { name: "مجموعة", description: "س".repeat(20_000) });
    expect([big.status, big.body.error.code]).toEqual([413, "PAYLOAD_TOO_LARGE"]);
  });

  // ---------------------------------------------------------------- list & details
  it("(11, 12) a teacher lists ONLY its own groups, newest first, paginated, with exact totals", async () => {
    const other = await signedIn(h, "teacher");
    for (let i = 0; i < 5; i += 1) await h.post(BASE, teacher.token, { name: `مجموعتي ${i}` });
    for (let i = 0; i < 3; i += 1) await h.post(BASE, other.token, { name: `مجموعة الآخر ${i}` });
    const page1 = await h.get(`${BASE}?page=1&pageSize=2`, teacher.token);
    expect(page1.body.data.pagination).toEqual({ page: 1, pageSize: 2, total: 5, totalPages: 3 });
    const all = await h.get(`${BASE}?pageSize=50`, teacher.token);
    expect(all.body.data.groups.map((g: { name: string }) => g.name)).toEqual(["مجموعتي 4", "مجموعتي 3", "مجموعتي 2", "مجموعتي 1", "مجموعتي 0"]);
    expect(JSON.stringify(all.body)).not.toContain("الآخر");
    const theirs = await h.get(BASE, other.token);
    expect(theirs.body.data.pagination.total).toBe(3);
    expect(JSON.stringify(theirs.body)).not.toContain("مجموعتي");
    for (const q of ["?page=0", "?page=abc", "?pageSize=51", "?page=1001", "?teacherId=x", "?limit=1000"]) {
      expect((await h.get(`${BASE}${q}`, teacher.token)).status, q).toBe(400);
    }
    expect((await h.get(BASE, teacher.token)).body.data.pagination.pageSize).toBe(20);
  });

  it("(13, 14, 15) details of an own group; missing, foreign and malformed ids → 404 / 400 without disclosure", async () => {
    const mine = (await h.post(BASE, teacher.token, { name: "مجموعتي" })).body.data.group;
    const other = await signedIn(h, "teacher");
    const theirs = (await h.post(BASE, other.token, { name: "مجموعة سرية" })).body.data.group;
    const got = await h.get(`${BASE}/${mine.id}`, teacher.token);
    expect([got.status, got.body.data.group]).toEqual([200, mine]);
    expect((await h.get(`${BASE}/${mine.id.toUpperCase()}`, teacher.token)).status).toBe(200);
    const missing = await h.get(`${BASE}/${new Types.ObjectId().toString()}`, teacher.token);
    const foreign = await h.get(`${BASE}/${theirs.id}`, teacher.token);
    expect([missing.status, missing.body.error.code]).toEqual([404, "NOT_FOUND"]);
    expect([foreign.status, foreign.body]).toEqual([404, missing.body]); // identical: existence is not revealed
    expect(JSON.stringify(foreign.body)).not.toMatch(/سرية|[A-Z0-9]{8}/);
    expect((await h.get(`${BASE}/not-an-id`, teacher.token)).status).toBe(400);
  });

  // ---------------------------------------------------------------- access
  it("(16–20) unauthenticated 401; admin, student, pending teacher 403; rejected/suspended teacher refused; nothing written", async () => {
    const admin = await signedIn(h, "admin");
    const student = await signedIn(h, "student");
    const pending = await signedIn(h, "teacher", "pending_approval");
    const rejected = await signedIn(h, "teacher");
    await mongoose.connection.collection("users").updateOne({ _id: rejected.user._id }, { $set: { status: "rejected" } });
    const suspended = await signedIn(h, "teacher");
    await mongoose.connection.collection("users").updateOne({ _id: suspended.user._id }, { $set: { status: "suspended" } });
    for (const [method, path] of [["post", BASE], ["get", BASE], ["get", `${BASE}/${new Types.ObjectId().toString()}`]] as const) {
      expect((await (method === "post" ? h.post(path, null, { name: "مجموعة" }) : h.get(path, null))).status, `anon ${path}`).toBe(401);
      for (const [who, expected, code] of [[admin, 403, "FORBIDDEN"], [student, 403, "FORBIDDEN"], [pending, 403, "ACCOUNT_NOT_APPROVED"], [rejected, 403, "ACCOUNT_REJECTED"], [suspended, 403, "ACCOUNT_SUSPENDED"]] as const) {
        // A rejected/suspended user's session is revoked by the refusal itself (Sprint 1 §2.6.1): use a fresh one each time.
        const token = code === "ACCOUNT_REJECTED" || code === "ACCOUNT_SUSPENDED" ? (await createSessionFor(h.sessions, who.user._id)).token : who.token;
        const res = method === "post" ? await h.post(path, token, { name: "مجموعة" }) : await h.get(path, token);
        expect([res.status, res.body.error.code], `${who.user.role}/${code} ${method} ${path}`).toEqual([expected, code]);
      }
    }
    expect(await rawGroups()).toEqual([]);
  });

  it("guards: foreign Origin 403, no JSON 415, GET never creates, per-teacher limits (20 creates/hour, 120 reads/minute)", async () => {
    const foreign = await request(h.app).post(BASE).set("Origin", "https://evil.example").set("Content-Type", "application/json").set("Cookie", cookieHeader(teacher.token)).send('{"name":"مجموعة"}');
    expect([foreign.status, foreign.body.error.code]).toEqual([403, "ORIGIN_NOT_ALLOWED"]);
    const form = await request(h.app).post(BASE).set("Origin", ORIGIN).set("Cookie", cookieHeader(teacher.token)).type("form").send("name=x");
    expect(form.status).toBe(415);
    for (let i = 0; i < 20; i += 1) expect((await h.post(BASE, teacher.token, { name: `مجموعة ${i}` })).status).toBe(201);
    const limited = await h.post(BASE, teacher.token, { name: "مجموعة زائدة" });
    expect([limited.status, limited.body.error.code, limited.headers["retry-after"]]).toEqual([429, "RATE_LIMITED", "3600"]);
    expect((await rawGroups()).length).toBe(20);
    const other = await signedIn(h, "teacher");
    expect((await h.post(BASE, other.token, { name: "مجموعة" })).status).toBe(201); // per teacher, not global
    for (let i = 0; i < 120; i += 1) await h.get(`${BASE}?page=1`, teacher.token);
    expect((await h.get(BASE, teacher.token)).status).toBe(429);
    h.advance(60_000);
    expect((await h.get(BASE, teacher.token)).status).toBe(200);
  });

  it("an approved teacher whose profile is missing (damaged account) cannot create a group: 409, nothing written", async () => {
    vi.spyOn(logger, "error").mockImplementation(() => undefined);
    const broken = await signedIn(h, "teacher", "approved", false);
    const res = await h.post(BASE, broken.token, { name: "مجموعة" });
    expect([res.status, res.body.error.code]).toEqual([409, "TEACHER_PROFILE_MISSING"]);
    expect(await rawGroups()).toEqual([]);
  });

  // ---------------------------------------------------------------- uniqueness and concurrency
  it("(4) the database enforces code uniqueness: a direct duplicate insert fails with a duplicate key on code_1", async () => {
    await Group.create({ teacherId: teacher.user._id, name: "أولى", code: "ABCDEFGH" });
    await expect(Group.create({ teacherId: teacher.user._id, name: "ثانية", code: "ABCDEFGH" })).rejects.toMatchObject({ code: 11000, keyPattern: { code: 1 } });
    const plan = await planIndexes(readOnlyFromConnection(mongoose.connection), GROUP_INDEX_DEFINITIONS);
    expect(plan.collections[0]?.items.map((i) => [i.name, i.state])).toEqual([
      ["code_1", "exists"],
      ["teacherId_1_createdAt_-1__id_-1", "exists"],
    ]);
  });

  it("a groups-only index plan is NOT blocked by findings about user data (users exist), while the auth plan still inspects users", async () => {
    // Real accounts exist (the teacher fixture carries schemaVersion 1): the Sprint 1 users inspection reports it.
    await mongoose.connection.collection("groups").drop().catch(() => undefined);
    const groupsPlan = await planIndexes(readOnlyFromConnection(mongoose.connection), GROUP_INDEX_DEFINITIONS);
    expect(groupsPlan.blockers).toEqual([]);
    expect(groupsPlan.canExecute).toBe(true);
    expect(groupsPlan.counts).toEqual({ exists: 0, missing: 2, conflict: 0 });
    const authPlan = await planIndexes(readOnlyFromConnection(mongoose.connection));
    expect(authPlan.blockers.some((b) => b.startsWith("users inspection"))).toBe(true); // unchanged Sprint 1 behaviour
    await Group.createIndexes();
  });

  it("(21) 25 concurrent creations by one teacher → 25 groups, 25 distinct valid codes", async () => {
    const results = await Promise.all(Array.from({ length: 19 }, (_, i) => h.post(BASE, teacher.token, { name: `مجموعة ${i}` })));
    const second = await signedIn(h, "teacher");
    const more = await Promise.all(Array.from({ length: 6 }, (_, i) => h.post(BASE, second.token, { name: `مجموعة ب ${i}` })));
    const all = [...results, ...more];
    expect(all.every((r) => r.status === 201)).toBe(true);
    const codes = (await rawGroups()).map((g) => g.code as string);
    expect(codes).toHaveLength(25);
    expect(new Set(codes).size).toBe(25);
    for (const code of codes) expect(code).toMatch(CODE_RE);
  });

  it("(22, 23) a forced collision is retried with a FRESH code and succeeds; the request creates exactly one group", async () => {
    const warn = vi.spyOn(logger, "warn").mockImplementation(() => undefined);
    await Group.create({ teacherId: teacher.user._id, name: "قائمة", code: "ABCDEFGH" });
    const queue = ["ABCDEFGH", "ABCDEFGH", "KLMNPQRS"];
    const generator = vi.fn(() => queue.shift() as string);
    h = harness(generator);
    teacher = await signedIn(h, "teacher");
    const res = await h.post(BASE, teacher.token, { name: "جديدة" });
    expect([res.status, res.body.data.group.code]).toEqual([201, "KLMNPQRS"]);
    expect(generator).toHaveBeenCalledTimes(3);
    expect((await rawGroups()).length).toBe(2);
    expect(warn.mock.calls.map((c) => String(c[0])).filter((l) => l.startsWith("groups.code_collision"))).toHaveLength(2);
  });

  it("(22) two concurrent requests drawing the SAME code: one wins, the other retries with a fresh one; two distinct groups", async () => {
    vi.spyOn(logger, "warn").mockImplementation(() => undefined);
    const queue = ["ABCDEFGH", "ABCDEFGH", "KLMNPQRS", "TUVWXYZ2"];
    h = harness(() => queue.shift() as string);
    teacher = await signedIn(h, "teacher");
    const [a, b] = await Promise.all([h.post(BASE, teacher.token, { name: "أ مجموعة" }), h.post(BASE, teacher.token, { name: "ب مجموعة" })]);
    expect([a.status, b.status]).toEqual([201, 201]);
    expect([a.body.data.group.code, b.body.data.group.code].sort()).toEqual(["ABCDEFGH", "KLMNPQRS"]);
  });

  it("(24) retry exhaustion: always colliding → 500 with no internal detail, exactly MAX attempts, nothing new written", async () => {
    const errors = vi.spyOn(logger, "error").mockImplementation(() => undefined);
    vi.spyOn(logger, "warn").mockImplementation(() => undefined);
    await Group.create({ teacherId: teacher.user._id, name: "قائمة", code: "ABCDEFGH" });
    const generator = vi.fn(() => "ABCDEFGH");
    h = harness(generator);
    teacher = await signedIn(h, "teacher");
    const res = await h.post(BASE, teacher.token, { name: "مستحيلة" });
    expect([res.status, res.body.error.code, res.body.error.message]).toEqual([500, "INTERNAL_SERVER_ERROR", "An unexpected error occurred"]);
    expect(JSON.stringify(res.body)).not.toMatch(/E11000|duplicate|ABCDEFGH|code_1|Mongo/);
    expect(generator).toHaveBeenCalledTimes(GROUP_CODE_MAX_ATTEMPTS);
    expect((await rawGroups()).length).toBe(1);
    expect(errors.mock.calls.map((c) => String(c[0])).join()).toContain(`groups.code_exhausted teacherId=${teacher.user._id.toString()} attempts=${GROUP_CODE_MAX_ATTEMPTS}`);
  });

  it("(25) a database failure is NOT treated as a collision: one attempt, 500, no retry, nothing written; other duplicate keys too", async () => {
    vi.spyOn(logger, "error").mockImplementation(() => undefined);
    const generator = vi.fn(() => generateGroupCode());
    h = harness(generator);
    teacher = await signedIn(h, "teacher");
    const network = Object.assign(new Error("connection reset"), { name: "MongoNetworkError" });
    const spy = vi.spyOn(Group, "create").mockRejectedValueOnce(network as never);
    const res = await h.post(BASE, teacher.token, { name: "مجموعة" });
    expect([res.status, res.body.error.code]).toEqual([500, "INTERNAL_SERVER_ERROR"]);
    expect(JSON.stringify(res.body)).not.toMatch(/connection reset|Mongo/);
    expect(generator).toHaveBeenCalledTimes(1);
    spy.mockRejectedValueOnce(Object.assign(new Error("dup"), { code: 11000, keyPattern: { name: 1 } }) as never);
    expect((await h.post(BASE, teacher.token, { name: "مجموعة" })).status).toBe(500);
    expect(generator).toHaveBeenCalledTimes(2);
    vi.spyOn(Group, "countDocuments").mockRejectedValueOnce(network as never);
    expect((await h.get(BASE, teacher.token)).status).toBe(500);
    expect(await rawGroups()).toEqual([]);
  });

  it("without the unique code index (a database not yet migrated) creation is REFUSED: 503, nothing written, no collection created", async () => {
    const errors = vi.spyOn(logger, "error").mockImplementation(() => undefined);
    await mongoose.connection.collection("groups").drop().catch(() => undefined);
    h = harness(); // a fresh service: no cached confirmation
    teacher = await signedIn(h, "teacher");
    const res = await h.post(BASE, teacher.token, { name: "مجموعة" });
    expect([res.status, res.body.error.code]).toEqual([503, "SERVICE_UNAVAILABLE"]);
    expect(JSON.stringify(res.body)).not.toMatch(/code_1|index|ensure/);
    expect((await mongoose.connection.db?.listCollections({ name: "groups" }).toArray())?.length).toBe(0);
    expect(errors.mock.calls.map((c) => String(c[0])).join()).toContain("groups.index_missing index=code_1");
    expect((await h.get(BASE, teacher.token)).body.data.pagination.total).toBe(0); // reading still works
    await Group.createIndexes(); // restore the test database (Group.init() is cached by Mongoose and would not rebuild)
    expect((await h.post(BASE, teacher.token, { name: "مجموعة" })).status).toBe(201);
  });

  // ---------------------------------------------------------------- regressions and privacy
  it("(26, 27, 28) Sprint 1/2 unchanged: /auth/me works, the teacher is still refused on /admin, groups send no email", async () => {
    await h.post(BASE, teacher.token, { name: "مجموعة" });
    const me = await h.get("/api/v1/auth/me", teacher.token);
    expect([me.status, me.body.data.user.role, me.body.data.user.status]).toEqual([200, "teacher", "approved"]);
    expect(JSON.stringify(me.body)).not.toMatch(/group/i); // AuthUser contract unchanged
    expect((await h.get("/api/v1/admin/teachers", teacher.token)).status).toBe(403);
    const admin = await signedIn(h, "admin");
    expect((await h.get("/api/v1/admin/teachers", admin.token)).status).toBe(200);
    expect(h.mail.outbox).toEqual([]);
    expect(h.mail.decisions).toEqual([]);
  });

  it("(30) no response or log line leaks secrets or the owner id; logs carry ids and counts only", async () => {
    const info = vi.spyOn(logger, "info").mockImplementation(() => undefined);
    const created = await h.post(BASE, teacher.token, { name: "مجموعة خاصة", description: "وصف خاص" });
    const list = await h.get(BASE, teacher.token);
    const one = await h.get(`${BASE}/${created.body.data.group.id}`, teacher.token);
    for (const body of [created.body, list.body, one.body]) expect(JSON.stringify(body)).not.toMatch(SECRET);
    const lines = info.mock.calls.map((c) => String(c[0])).join("\n");
    expect(lines).toMatch(/groups\.created groupId=[0-9a-f]{24} teacherId=[0-9a-f]{24} attempts=1/);
    expect(lines).not.toMatch(/مجموعة خاصة|وصف خاص|[A-Z2-9]{8}\b/);
  });

  it("the groups module never writes users, never deletes and never updates a group (no code recycling, no regeneration)", () => {
    const dir = fileURLToPath(new URL("../src/modules/groups/", import.meta.url));
    const files = (d: string): string[] => readdirSync(d).flatMap((n) => (statSync(join(d, n)).isDirectory() ? files(join(d, n)) : [join(d, n)]));
    for (const file of files(dir)) {
      const text = readFileSync(file, "utf8");
      expect(text, file).not.toMatch(/deleteOne|deleteMany|findOneAndDelete|findByIdAndDelete|updateOne|updateMany|findOneAndUpdate|replaceOne|User\.(create|update)/);
      expect(text, file).not.toMatch(/alnajah_dev/);
    }
    expect(mongoose.connection.name).toBe("alnajah_test");
  });
});

describe("db:ensure-indexes --scope (PREVIEW only, alnajah_test)", () => {
  const BACK = fileURLToPath(new URL("..", import.meta.url));
  const run = (args: string[]) =>
    spawnSync(process.execPath, [join(BACK, "node_modules", "tsx", "dist", "cli.mjs"), join(BACK, "src", "maintenance", "ensure-indexes.ts"), ...args], {
      cwd: BACK,
      encoding: "utf8",
      timeout: 60_000,
      env: isolatedChildEnv({ MONGODB_URI: "mongodb://127.0.0.1:27017/alnajah_test", DOTENV_CONFIG_PATH: join(BACK, "no-such.env"), NODE_ENV: "development" }),
    });

  it.skipIf(!reachable)("--scope groups previews exactly the two group indexes; the default scope is still the Sprint 1 auth set", { timeout: 120_000 }, () => {
    const groups = run(["--scope", "groups", "--json"]);
    expect(groups.status, groups.stderr).not.toBe(2);
    const plan = JSON.parse(groups.stdout).plan;
    expect(plan.collections.map((c: { collection: string }) => c.collection)).toEqual(["groups"]);
    expect(plan.collections[0].items.map((i: { name: string }) => i.name)).toEqual(["code_1", "teacherId_1_createdAt_-1__id_-1"]);
    const auth = JSON.parse(run(["--json"]).stdout).plan;
    expect(auth.collections.map((c: { collection: string }) => c.collection)).toEqual(["users", "teacherProfiles", "sessions", "pendingRegistrations"]);
  });

  it("an unknown --scope is refused before connecting", { timeout: 60_000 }, () => {
    const res = run(["--scope", "everything"]);
    expect(res.status).toBe(2);
    expect(res.stderr).toMatch(/Unknown --scope everything/);
  });
});
