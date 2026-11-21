import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import mongoose, { Types } from "mongoose";
import request from "supertest";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { createApp } from "../src/app.js";
import { createAdminRateLimiters } from "../src/middlewares/rate-limit.js";
import { createAdminStudentsService, RELATION_SCAN_LIMIT } from "../src/modules/admin/admin-students.service.js";
import { createNameSearchGuard } from "../src/modules/admin/student-directory-guard.js";
import { runSearchBackfill } from "../src/modules/admin/student-search-backfill.js";
import { normalizeSearchText, SEARCH_TOKENS_VERSION } from "../src/modules/admin/student-search.js";
import { createAuthServices } from "../src/modules/auth/auth.routes.js";
import { PendingRegistration, Session, StudentProfile, TeacherProfile, User } from "../src/modules/auth/models/index.js";
import { USER_DIRECTORY_INDEXES, USER_DIRECTORY_INDEX_DEFINITIONS } from "../src/modules/auth/user-directory-indexes.js";
import { generateGroupCode } from "../src/modules/groups/group-code.js";
import { Group } from "../src/modules/groups/models/group.model.js";
import { InMemoryMailService } from "../src/modules/mail/index.js";
import { Membership } from "../src/modules/memberships/models/membership.model.js";
import type { MembershipStatus } from "../src/modules/memberships/membership.constants.js";
import { describeIndexMismatch, planIndexes } from "../src/maintenance/index-management.js";
import { readOnlyFromConnection } from "../src/maintenance/readonly-db.js";
import { inspectUsersCollection } from "../src/maintenance/users-inspection.js";
import { createSessionFor, createTeacherProfile, createUser, fakeClock, serviceWithClock } from "./helpers/auth-fixtures.js";
import { ORIGIN, cookieHeader, realHasher } from "./helpers/auth-api.js";
import { isolatedChildEnv } from "./helpers/child-env.js";
import { clearCollections, connectTestDatabase, disconnectTestDatabase, isTestDatabaseReachable } from "./helpers/test-db.js";

/**
 * Sprint 4.5 P1 - the Admin Student directory over the real HTTP stack on `alnajah_test` (contracts 04 section L-N, 07, 09).
 * Every write goes to the test database through fixtures made here; the development database and its admin are never used.
 */

const reachable = await isTestDatabaseReachable();

const BASE = "/api/v1/admin/students";
const NAME_INDEX = "searchTokens_1__id_-1";
const SECRET_KEYS = /passwordHash|passwordChangedAt|emailVerification|tokenHash|statusChangedBy|statusReason|schemaVersion|"_id"|"__v"|updatedAt|lastLoginAt|\$argon2|searchTokens|rejectionReason|"history"|"seats"|"code"|sessions?Id/;

function harness(guard?: () => Promise<void>) {
  const clock = fakeClock();
  let limiterMs = 0;
  const sessions = serviceWithClock({ now: clock.now });
  const auth = createAuthServices({ mail: new InMemoryMailService(), now: clock.now, getPasswordHasher: realHasher, sessions });
  const students = createAdminStudentsService(guard ? { nameSearchGuard: guard } : {});
  const app = createApp({ auth, adminStudents: students, adminRateLimiters: createAdminRateLimiters(() => limiterMs) });
  const as = (token: string | null) => ({
    get: (path: string) => {
      const req = request(app).get(path).set("Origin", ORIGIN);
      return token ? req.set("Cookie", cookieHeader(token)) : req;
    },
    post: (path: string, body: unknown = {}) => {
      const req = request(app).post(path).set("Origin", ORIGIN).set("Content-Type", "application/json");
      return (token ? req.set("Cookie", cookieHeader(token)) : req).send(JSON.stringify(body));
    },
  });
  return { app, clock, sessions, students, as, advanceLimiter: (ms: number) => void (limiterMs += ms) };
}
type H = ReturnType<typeof harness>;

async function signedIn(h: H, role: "admin" | "teacher" | "student", status: "approved" | "pending_approval" = "approved") {
  const user = await createUser({ role, status, phone: role === "teacher" ? "+201012345678" : null });
  const { token } = await createSessionFor(h.sessions, user._id);
  return { user, token };
}

const usersRaw = () => mongoose.connection.collection("users");

interface StudentFixture {
  fullName?: string;
  email?: string;
  phone?: string | null;
  status?: "approved" | "suspended";
  /** `false` = a student registered before Sprint 4.5 (no search tokens). */
  tokens?: boolean;
}

let studentCounter = 0;
/** A student exactly as registration writes one (tokens included), unless `tokens: false`. */
async function student(fixture: StudentFixture = {}) {
  studentCounter += 1;
  const fullName = fixture.fullName ?? `طالب رقم ${studentCounter}`;
  const user = await createUser({
    role: "student",
    status: fixture.status ?? "approved",
    fullName,
    email: fixture.email ?? `student${studentCounter}-${Date.now()}@example.com`,
    phone: fixture.phone === undefined ? "+201112223334" : fixture.phone,
  });
  if (fixture.tokens !== false) {
    await usersRaw().updateOne({ _id: user._id }, { $set: { searchTokens: normalizeSearchText(fullName), searchTokensVersion: SEARCH_TOKENS_VERSION } });
  }
  await StudentProfile.create({ userId: user._id, ageCategory: "adult", ageAssurance: "self_declared", ageDeclaredAt: new Date("2031-05-01T00:00:00Z") });
  return user;
}

async function teacher(fullName = "خالد محمود حسن") {
  const user = await createUser({ role: "teacher", status: "approved", fullName });
  await createTeacherProfile(user._id);
  return user;
}

async function group(teacherId: Types.ObjectId, name = "الرياضيات للصف العاشر") {
  // A group name has at least 3 characters (the model's rule): short labels of the tests are padded.
  return Group.create({ teacherId, name: Array.from(name).length < 3 ? `مجموعة ${name}` : name, description: null, code: generateGroupCode() });
}

let membershipClock = Date.parse("2031-05-02T00:00:00Z");
async function membership(g: { _id: Types.ObjectId; teacherId: Types.ObjectId }, s: { _id: Types.ObjectId }, status: MembershipStatus = "approved", removedBy: "teacher" | "student" | null = null) {
  membershipClock += 60_000;
  const at = new Date(membershipClock);
  return Membership.create({
    groupId: g._id,
    studentId: s._id,
    teacherId: g.teacherId,
    status,
    removedBy,
    requestedAt: at,
    statusChangedAt: at,
    statusChangedBy: g.teacherId,
    rejectionReason: status === "rejected" ? "private rejection note" : null,
    requestCount: 1,
    history: [{ status, at, actor: "teacher", reason: "private history note" }],
  });
}

async function countQueries<T>(run: () => Promise<T>): Promise<{ result: T; ops: string[] }> {
  const ops: string[] = [];
  mongoose.set("debug", (collection: string, method: string) => void ops.push(`${collection}.${method}`));
  try {
    return { result: await run(), ops };
  } finally {
    mongoose.set("debug", false);
  }
}

const ids = (res: request.Response) => (res.body.data.students as Array<{ id: string }>).map((s) => s.id);

describe.skipIf(!reachable)("Sprint 4.5 P1 - Admin Student directory on alnajah_test", () => {
  let h: H;
  let admin: Awaited<ReturnType<typeof signedIn>>;
  const asAdmin = () => h.as(admin.token);

  beforeAll(async () => {
    await connectTestDatabase();
    await Promise.all([User.init(), TeacherProfile.init(), Session.init(), PendingRegistration.init(), StudentProfile.init(), Group.init(), Membership.init()]);
  });
  beforeEach(async () => {
    await clearCollections();
    h = harness();
    admin = await signedIn(h, "admin");
  });
  afterEach(() => vi.restoreAllMocks());
  afterAll(async () => {
    await clearCollections();
    await disconnectTestDatabase();
  });

  it("runs on alnajah_test only, with its own fixtures", () => {
    expect(mongoose.connection.name).toBe("alnajah_test");
  });

  // ---------------------------------------------------------------- authorization
  describe("authorization", () => {
    const paths = (id: string) => [BASE, `${BASE}/${id}`, `${BASE}/${id}/memberships`];

    it("without a session every route is 401 UNAUTHENTICATED and reads nothing", async () => {
      const s = await student();
      for (const path of paths(s._id.toString())) {
        const res = await h.as(null).get(path);
        expect(res.status, path).toBe(401);
        expect(res.body.error.code).toBe("UNAUTHENTICATED");
      }
    });

    it("a teacher, a student and a not-approved admin are refused with 403 and see no student data", async () => {
      const s = await student({ fullName: "طالب خاص جدا", email: "private.person@example.com" });
      const t = await signedIn(h, "teacher");
      const st = await signedIn(h, "student");
      const pendingAdmin = await signedIn(h, "admin", "pending_approval");
      for (const who of [t, st, pendingAdmin]) {
        for (const path of paths(s._id.toString())) {
          const res = await h.as(who.token).get(path);
          expect(res.status, path).toBe(403);
          expect(res.body.success).toBe(false);
          expect(JSON.stringify(res.body)).not.toMatch(/private\.person|طالب خاص/);
        }
      }
    });

    it("the same refusal comes for an unknown id: no enumeration through the unauthorised answer", async () => {
      const t = await signedIn(h, "teacher");
      const unknown = new Types.ObjectId().toString();
      const known = (await student())._id.toString();
      const a = await h.as(t.token).get(`${BASE}/${unknown}`);
      const b = await h.as(t.token).get(`${BASE}/${known}`);
      expect(a.status).toBe(403);
      expect(b.status).toBe(403);
      expect(a.body).toEqual(b.body);
    });

    // P2-B (Sprint 4.5) adds exactly two student mutations, `suspend` and `reactivate` (tested in admin-student-status.test.ts); every
    // other write verb on the student paths, and any deletion, is still unknown.
    it("offers no other mutation: every other write verb on the student paths is unknown, and the data is unchanged", async () => {
      const s = await student();
      const before = JSON.stringify(await usersRaw().find({}).sort({ _id: 1 }).toArray());
      for (const path of [BASE, `${BASE}/${s._id}`, `${BASE}/${s._id}/delete`, `${BASE}/${s._id}/remove`, `${BASE}/${s._id}/status`, `${BASE}/${s._id}/memberships`]) {
        const res = await asAdmin().post(path, {});
        expect(res.status, path).toBe(404);
        expect(res.body.error.code).toBe("NOT_FOUND");
      }
      for (const method of ["put", "patch", "delete"] as const) {
        const res = await request(h.app)[method](`${BASE}/${s._id}`).set("Origin", ORIGIN).set("Cookie", cookieHeader(admin.token)).set("Content-Type", "application/json").send("{}");
        expect(res.status, method).toBe(404);
      }
      expect(JSON.stringify(await usersRaw().find({}).sort({ _id: 1 }).toArray())).toBe(before);
    });
  });

  // ---------------------------------------------------------------- the list
  describe("GET /admin/students", () => {
    it("returns the response envelope and an empty list for no students", async () => {
      const res = await asAdmin().get(BASE);
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ success: true, data: { students: [], pagination: { page: 1, pageSize: 20, total: 0, totalPages: 0 } } });
      expect(res.headers["cache-control"]).toMatch(/no-store/);
    });

    it("lists REAL students only, each exactly once, newest first - never teachers, admins, legacy documents or pending registrations", async () => {
      const [s1, s2, s3] = [await student(), await student(), await student()];
      await teacher();
      await usersRaw().insertOne({ fullName: "legacy student", email: "legacy@example.com", role: "student", status: "approved", createdAt: new Date() }); // no schemaVersion
      await PendingRegistration.collection.insertOne({ email: "not-a-user@example.com", role: "student", createdAt: new Date(), expiresAt: new Date(Date.now() + 1e6) });
      const res = await asAdmin().get(BASE);
      expect(res.status).toBe(200);
      expect(ids(res)).toEqual([s3._id.toString(), s2._id.toString(), s1._id.toString()]);
      expect(res.body.data.pagination.total).toBe(3);
      expect(JSON.stringify(res.body)).not.toMatch(/legacy@example|not-a-user/);
    });

    it("a student in several groups of several teachers is ONE row with accurate counts; a student with none has zeros", async () => {
      const [t1, t2] = [await teacher("معلم أول"), await teacher("معلم ثان")];
      const [a1, a2, b1] = [await group(t1._id, "ا1"), await group(t1._id, "ا2"), await group(t2._id, "ب1")];
      const busy = await student({ fullName: "طالب مشغول" });
      const alone = await student({ fullName: "طالب وحيد" });
      await membership(a1, busy, "approved");
      await membership(a2, busy, "pending");
      await membership(b1, busy, "removed", "teacher");
      const res = await asAdmin().get(BASE);
      const rows = res.body.data.students as Array<{ id: string; membershipsByStatus: Record<string, number>; teachersCount: number; currentTeachersCount: number }>;
      expect(rows).toHaveLength(2);
      expect(rows.find((r) => r.id === busy._id.toString())).toMatchObject({ membershipsByStatus: { pending: 1, approved: 1, rejected: 0, removed: 1 }, teachersCount: 2, currentTeachersCount: 1 });
      expect(rows.find((r) => r.id === alone._id.toString())).toMatchObject({ membershipsByStatus: { pending: 0, approved: 0, rejected: 0, removed: 0 }, teachersCount: 0, currentTeachersCount: 0 });
    });

    it("counts a teacher ONCE however many groups of theirs the student is in", async () => {
      const t = await teacher();
      const s = await student();
      for (const name of ["ا", "ب", "ج", "د"]) await membership(await group(t._id, name), s, "approved");
      const row = (await asAdmin().get(BASE)).body.data.students[0];
      expect(row.teachersCount).toBe(1);
      expect(row.currentTeachersCount).toBe(1);
      expect(row.membershipsByStatus.approved).toBe(4);
    });

    it("rows carry exactly the contract fields, with the FULL email and phone for the admin", async () => {
      const s = await student({ fullName: "سارة أحمد", email: "sara.full@example.com", phone: "+201112223334" });
      const row = (await asAdmin().get(BASE)).body.data.students[0];
      expect(Object.keys(row).sort()).toEqual(["createdAt", "currentTeachersCount", "email", "fullName", "id", "membershipsByStatus", "phone", "status", "statusChangedAt", "teachersCount"]);
      expect(row).toMatchObject({ id: s._id.toString(), fullName: "سارة أحمد", email: "sara.full@example.com", phone: "+201112223334", status: "approved", statusChangedAt: null });
      expect(typeof row.createdAt).toBe("string");
    });

    it("never returns a secret, a token, a session value or a group code", async () => {
      const t = await teacher();
      const g = await group(t._id);
      const s = await student();
      await membership(g, s, "rejected");
      for (const path of [BASE, `${BASE}/${s._id}`, `${BASE}/${s._id}/memberships`]) {
        const text = JSON.stringify((await asAdmin().get(path)).body);
        expect(text, path).not.toMatch(SECRET_KEYS);
        expect(text, path).not.toContain(g.code);
        expect(text, path).not.toMatch(/private rejection note|private history note|\+201012345678/);
        expect(text, path).not.toContain(t.email); // a teacher's email is not shown either
      }
    });

    it("filters by account status, with exact totals per filter", async () => {
      for (let i = 0; i < 3; i += 1) await student();
      const suspended = [await student({ status: "suspended" }), await student({ status: "suspended" })];
      const all = await asAdmin().get(BASE);
      const approved = await asAdmin().get(`${BASE}?status=approved`);
      const susp = await asAdmin().get(`${BASE}?status=suspended`);
      expect([all.body.data.pagination.total, approved.body.data.pagination.total, susp.body.data.pagination.total]).toEqual([5, 3, 2]);
      expect(ids(susp).sort()).toEqual(suspended.map((u) => u._id.toString()).sort());
      expect(susp.body.data.students.every((r: { status: string }) => r.status === "suspended")).toBe(true);
      expect((await asAdmin().get(`${BASE}?status=pending_approval`)).status).toBe(400);
    });

    it("paginates on the server: stable order, no duplicate, no gap, an exact total and an empty page beyond the end", async () => {
      const all: string[] = [];
      for (let i = 0; i < 25; i += 1) all.unshift((await student())._id.toString());
      const seen: string[] = [];
      for (const page of [1, 2, 3]) {
        const res = await asAdmin().get(`${BASE}?page=${page}&pageSize=10`);
        expect(res.body.data.pagination).toEqual({ page, pageSize: 10, total: 25, totalPages: 3 });
        seen.push(...ids(res));
      }
      expect(seen).toEqual(all); // newest first, nothing repeated or skipped
      const beyond = await asAdmin().get(`${BASE}?page=4&pageSize=10`);
      expect(beyond.status).toBe(200);
      expect(beyond.body.data).toEqual({ students: [], pagination: { page: 4, pageSize: 10, total: 25, totalPages: 3 } });
    });

    it("the order is stable even when many students have the same creation time", async () => {
      const sameTime = new Date("2031-01-01T00:00:00Z");
      const made: string[] = [];
      for (let i = 0; i < 12; i += 1) {
        const s = await student();
        await usersRaw().updateOne({ _id: s._id }, { $set: { createdAt: sameTime } });
        made.unshift(s._id.toString());
      }
      const a = ids(await asAdmin().get(`${BASE}?page=1&pageSize=5`));
      const b = ids(await asAdmin().get(`${BASE}?page=2&pageSize=5`));
      const c = ids(await asAdmin().get(`${BASE}?page=3&pageSize=5`));
      expect([...a, ...b, ...c]).toEqual(made);
    });

    it("refuses an unbounded or malformed request (400 VALIDATION_ERROR), never widening the query", async () => {
      for (const query of ["pageSize=51", "pageSize=0", "page=0", "page=1001", "page=abc", "role=teacher", "sort=name", "workspaceId=x", "q=x", "q=!!", "status=a&status=b", "q=a&q=b"]) {
        const res = await asAdmin().get(`${BASE}?${query}`);
        expect(res.status, query).toBe(400);
        expect(res.body.error.code).toBe("VALIDATION_ERROR");
      }
    });

    it("counts toward the admin read budget (120 per minute)", async () => {
      for (let i = 0; i < 120; i += 1) expect((await asAdmin().get(BASE)).status).toBe(200);
      const limited = await asAdmin().get(BASE);
      expect(limited.status).toBe(429);
      expect(limited.body.error.code).toBe("RATE_LIMITED");
      h.advanceLimiter(61_000);
      expect((await asAdmin().get(BASE)).status).toBe(200);
    }, 120_000);
  });

  // ---------------------------------------------------------------- search
  describe("search", () => {
    beforeEach(async () => {
      await student({ fullName: "سارة أحمد علي", email: "sara.ahmed@example.com" });
      await student({ fullName: "أحمد محمود", email: "ahmed.m@example.com" });
      await student({ fullName: "احمد سعيد", email: "ahmed.s@example.com" });
      await student({ fullName: "علي الحسن", email: "ali.h@example.com" });
      await student({ fullName: "Sara O'Brien", email: "sara.ob@example.com" });
      await student({ fullName: "مصطفى كمال", email: "mostafa@example.com" });
      await student({ fullName: "فاطمة الزهراء", email: "fatma@example.com", status: "suspended" });
      // Another role with the same words: never returned.
      const t = await teacher("أحمد التاجر");
      await usersRaw().updateOne({ _id: t._id }, { $set: { searchTokens: normalizeSearchText("أحمد التاجر"), searchTokensVersion: 1 } });
    });

    const names = async (query: string) => (await asAdmin().get(`${BASE}?q=${encodeURIComponent(query)}`)).body.data?.students?.map((s: { fullName: string }) => s.fullName) ?? null;

    it("finds by Arabic name regardless of hamza, taa marbuta, alef maqsura and harakat; only students; exact total", async () => {
      const total = async (q: string) => (await asAdmin().get(`${BASE}?q=${encodeURIComponent(q)}`)).body.data.pagination.total;
      expect(await total("احمد")).toBe(3);
      expect(await total("أحمد")).toBe(3);
      expect(await total("أحـمَد")).toBe(3);
      expect(await total("أح")).toBe(3); // a prefix
      expect(await names("مصطفي")).toEqual(["مصطفى كمال"]);
      expect(await names("فاطمه")).toEqual(["فاطمة الزهراء"]);
      expect(await names("الحس")).toEqual(["علي الحسن"]);
    });

    it("every typed word must match (AND), in any order", async () => {
      expect(await names("سارة احمد")).toEqual(["سارة أحمد علي"]);
      expect(await names("علي سارة")).toEqual(["سارة أحمد علي"]);
      expect(await names("سارة محمود")).toEqual([]);
    });

    it("matches word PREFIXES only, not the middle of a word", async () => {
      expect(await names("حسن")).toEqual([]);
      expect(await names("الح")).toEqual(["علي الحسن"]);
    });

    it("is case-insensitive for Latin names and splits on punctuation", async () => {
      expect(await names("SARA")).toEqual(["Sara O'Brien"]);
      expect(await names("brien")).toEqual(["Sara O'Brien"]);
      expect(await names("o")).toBeNull(); // one character: refused (400)
    });

    it("combines with the status filter", async () => {
      expect((await asAdmin().get(`${BASE}?q=${encodeURIComponent("فاطمة")}&status=suspended`)).body.data.pagination.total).toBe(1);
      expect((await asAdmin().get(`${BASE}?q=${encodeURIComponent("فاطمة")}&status=approved`)).body.data.pagination.total).toBe(0);
    });

    it("searches by email prefix, case-insensitively, and only for the prefix", async () => {
      const emails = async (q: string) => (await asAdmin().get(`${BASE}?q=${encodeURIComponent(q)}`)).body.data.students.map((s: { email: string }) => s.email);
      expect(await emails("sara.ahmed@")).toEqual(["sara.ahmed@example.com"]);
      expect(await emails("SARA.AHMED@EXAMPLE")).toEqual(["sara.ahmed@example.com"]);
      expect((await emails("ahmed.")).length).toBe(0); // no "@": a name search, not an email prefix
      expect((await emails("ahmed.m@")).length).toBe(1);
      expect(await emails("@example.com")).toEqual([]); // a prefix, not a "contains"
      expect(await emails("nobody@")).toEqual([]);
    });

    it("treats regular-expression metacharacters as plain text (nothing is interpreted, nothing is unbounded)", async () => {
      for (const q of [".*", "(a+)+$", "a|b", "\\d+", "[a-z]@", ".*@.*", "$ne", "{$gt:''}"]) {
        const res = await asAdmin().get(`${BASE}?q=${encodeURIComponent(q)}`);
        expect([200, 400], q).toContain(res.status);
        if (res.status === 200) expect(res.body.data.pagination.total, q).toBe(0);
      }
    });

    it("the total of a search is exact and its pages do not overlap", async () => {
      for (let i = 0; i < 12; i += 1) await student({ fullName: `كريم رقم ${i}` });
      const p1 = await asAdmin().get(`${BASE}?q=${encodeURIComponent("كريم")}&pageSize=5&page=1`);
      const p2 = await asAdmin().get(`${BASE}?q=${encodeURIComponent("كريم")}&pageSize=5&page=2`);
      const p3 = await asAdmin().get(`${BASE}?q=${encodeURIComponent("كريم")}&pageSize=5&page=3`);
      expect(p1.body.data.pagination).toEqual({ page: 1, pageSize: 5, total: 12, totalPages: 3 });
      const all = [...ids(p1), ...ids(p2), ...ids(p3)];
      expect(new Set(all).size).toBe(12);
    });
  });

  // ---------------------------------------------------------------- readiness gate
  describe("name-search readiness (503 until the index and the backfill exist)", () => {
    it("without the name index the NAME search is 503 SERVICE_UNAVAILABLE while the list, the email search and the details keep working", async () => {
      const s = await student({ fullName: "سارة أحمد" });
      await usersRaw().dropIndex(NAME_INDEX);
      try {
        const fresh = harness();
        const adm = await signedIn(fresh, "admin");
        const name = await fresh.as(adm.token).get(`${BASE}?q=${encodeURIComponent("سارة")}`);
        expect(name.status).toBe(503);
        expect(name.body).toMatchObject({ success: false, error: { code: "SERVICE_UNAVAILABLE" } });
        expect(JSON.stringify(name.body)).not.toMatch(/searchTokens|index/i); // no internal name in the answer
        expect((await fresh.as(adm.token).get(BASE)).status).toBe(200);
        expect((await fresh.as(adm.token).get(`${BASE}?q=${encodeURIComponent("student")}`)).status).toBe(503);
        expect((await fresh.as(adm.token).get(`${BASE}?q=${encodeURIComponent("zzz@")}`)).status).toBe(200);
        expect((await fresh.as(adm.token).get(`${BASE}/${s._id}`)).status).toBe(200);
      } finally {
        await User.createIndexes();
      }
      const again = harness();
      const adm2 = await signedIn(again, "admin");
      expect((await again.as(adm2.token).get(`${BASE}?q=${encodeURIComponent("سارة")}`)).status).toBe(200);
    });

    it("while a student is not backfilled the name search is 503 - never a silently incomplete answer - and works after the backfill", async () => {
      await student({ fullName: "سارة أحمد" });
      const legacy = await student({ fullName: "سارة القديمة", tokens: false });
      const q = `${BASE}?q=${encodeURIComponent("سارة")}`;
      const before = await asAdmin().get(q);
      expect(before.status).toBe(503);
      expect(before.body.error.code).toBe("SERVICE_UNAVAILABLE");
      expect((await asAdmin().get(BASE)).body.data.pagination.total).toBe(2); // the plain list is complete

      const report = await runSearchBackfill({ execute: true });
      expect(report).toMatchObject({ studentsWithoutSearchTokens: 1, updated: 1, remaining: 0 });
      const after = await asAdmin().get(q);
      expect(after.status).toBe(200);
      expect(after.body.data.pagination.total).toBe(2);
      expect(ids(after)).toContain(legacy._id.toString());
    });

    it("the guard caches only a POSITIVE answer", async () => {
      let hasStale = true;
      let probes = 0;
      const guard = createNameSearchGuard({ indexExists: async () => true, hasStudentWithoutTokens: async () => (probes += 1, hasStale) });
      await expect(guard()).rejects.toMatchObject({ statusCode: 503, code: "SERVICE_UNAVAILABLE" });
      await expect(guard()).rejects.toMatchObject({ statusCode: 503 });
      expect(probes).toBe(2);
      hasStale = false;
      await expect(guard()).resolves.toBeUndefined();
      hasStale = true;
      await expect(guard()).resolves.toBeUndefined(); // confirmed once, not asked again
      expect(probes).toBe(3);
    });

    it("a failing probe is a 503 too (never a 500, never an unguarded search)", async () => {
      const guard = createNameSearchGuard({ indexExists: async () => true, hasStudentWithoutTokens: async () => { throw new Error("boom"); } });
      await expect(guard()).rejects.toMatchObject({ statusCode: 503 });
    });
  });

  // ---------------------------------------------------------------- details
  describe("GET /admin/students/:id", () => {
    it("shows the identity, the age profile, and every teacher, group and membership status of the student", async () => {
      const [t1, t2] = [await teacher("معلم أول"), await teacher("معلم ثان")];
      const [a1, a2, b1] = [await group(t1._id, "ا1"), await group(t1._id, "ا2"), await group(t2._id, "ب1")];
      const s = await student({ fullName: "سارة أحمد", email: "sara.d@example.com", phone: "+201112223334" });
      await membership(a1, s, "approved");
      await membership(a2, s, "rejected");
      await membership(b1, s, "pending");
      const res = await asAdmin().get(`${BASE}/${s._id}`);
      expect(res.status).toBe(200);
      const d = res.body.data.student;
      expect(d).toMatchObject({
        id: s._id.toString(),
        fullName: "سارة أحمد",
        email: "sara.d@example.com",
        phone: "+201112223334",
        status: "approved",
        membershipsByStatus: { pending: 1, approved: 1, rejected: 1, removed: 0 },
        teachersCount: 2,
        currentTeachersCount: 1,
        profile: { ageCategory: "adult", ageAssurance: "self_declared" },
        relations: { subjects: [], unclassifiedGroupsCount: 3, relationsTruncated: false },
      });
      const teachers = d.relations.teachers as Array<{ id: string; fullName: string; status: string; groupsCount: number }>;
      expect(teachers.map((t) => [t.id, t.fullName, t.status, t.groupsCount]).sort()).toEqual(
        [[t1._id.toString(), "معلم أول", "approved", 2], [t2._id.toString(), "معلم ثان", "approved", 1]].sort(),
      );
    });

    it("a legacy group without workspaceId is unclassified: no subject is inferred and nothing is written", async () => {
      const t = await teacher();
      const g = await group(t._id, "مجموعة قديمة");
      const s = await student();
      await membership(g, s, "approved");
      const groupBefore = JSON.stringify(await mongoose.connection.collection("groups").findOne({ _id: g._id }));
      const d = (await asAdmin().get(`${BASE}/${s._id}`)).body.data.student;
      expect(d.relations).toMatchObject({ subjects: [], unclassifiedGroupsCount: 1 });
      const list = (await asAdmin().get(`${BASE}/${s._id}/memberships`)).body.data.memberships[0];
      expect(list.group.workspaceId).toBeNull();
      expect(list.subject).toBeNull();
      expect(JSON.stringify(await mongoose.connection.collection("groups").findOne({ _id: g._id }))).toBe(groupBefore);
      expect(await mongoose.connection.collection("groups").countDocuments({ workspaceId: { $exists: true } })).toBe(0);
    });

    it("a student with no membership has zero relations", async () => {
      const s = await student();
      const d = (await asAdmin().get(`${BASE}/${s._id}`)).body.data.student;
      expect(d).toMatchObject({ membershipsByStatus: { pending: 0, approved: 0, rejected: 0, removed: 0 }, teachersCount: 0, currentTeachersCount: 0, relations: { teachers: [], subjects: [], unclassifiedGroupsCount: 0, relationsTruncated: false } });
    });

    it("a suspended student is shown with the status and the date of the change", async () => {
      const s = await student({ status: "suspended" });
      await usersRaw().updateOne({ _id: s._id }, { $set: { statusChangedAt: new Date("2031-05-05T00:00:00Z"), statusReason: "internal admin reason", statusChangedBy: new Types.ObjectId() } });
      const res = await asAdmin().get(`${BASE}/${s._id}`);
      expect(res.body.data.student).toMatchObject({ status: "suspended", statusChangedAt: "2031-05-05T00:00:00.000Z" });
      expect(JSON.stringify(res.body)).not.toMatch(/internal admin reason|statusChangedBy/);
    });

    it("a student without a profile row shows profile: null instead of failing", async () => {
      const s = await student();
      await StudentProfile.deleteMany({ userId: s._id });
      const res = await asAdmin().get(`${BASE}/${s._id}`);
      expect(res.status).toBe(200);
      expect(res.body.data.student.profile).toBeNull();
    });

    it("answers one identical 404 NOT_FOUND for an unknown id, a teacher, an admin and a legacy document", async () => {
      const t = await teacher();
      const legacy = await usersRaw().insertOne({ fullName: "legacy", email: "legacy2@example.com", role: "student", status: "approved", createdAt: new Date() });
      const answers = [];
      for (const id of [new Types.ObjectId(), t._id, admin.user._id, legacy.insertedId]) {
        for (const suffix of ["", "/memberships"]) {
          const res = await asAdmin().get(`${BASE}/${id}${suffix}`);
          expect(res.status, `${id}${suffix}`).toBe(404);
          answers.push(res.body);
        }
      }
      expect(new Set(answers.map((a) => JSON.stringify(a))).size).toBe(1);
      expect(answers[0]).toMatchObject({ success: false, error: { code: "NOT_FOUND" } });
    });

    it("a malformed id is 400 and never reaches the database", async () => {
      for (const id of ["abc", "g".repeat(24), "a".repeat(23), "%2e%2e"]) expect((await asAdmin().get(`${BASE}/${id}`)).status, id).toBe(400);
    });

    it("orphans: a deleted teacher or group is shown with a null name and does not break the page", async () => {
      const [gone, kept] = [await teacher("معلم محذوف"), await teacher("معلم باق")];
      const [g1, g2] = [await group(gone._id, "ا"), await group(kept._id, "ب")];
      const s = await student();
      await membership(g1, s, "approved");
      await membership(g2, s, "approved");
      await usersRaw().deleteOne({ _id: gone._id });
      await mongoose.connection.collection("groups").deleteOne({ _id: g2._id });
      const d = (await asAdmin().get(`${BASE}/${s._id}`)).body.data.student;
      expect(d.membershipsByStatus.approved).toBe(2);
      expect(d.teachersCount).toBe(2);
      expect(d.currentTeachersCount).toBe(2); // both memberships are approved: the orphan teacher id still counts, as in teachersCount
      const byId = new Map((d.relations.teachers as Array<{ id: string; fullName: string | null; status: string | null }>).map((t) => [t.id, t]));
      expect(byId.get(gone._id.toString())).toMatchObject({ fullName: null, status: null, groupsCount: 1 });
      expect(byId.get(kept._id.toString())).toMatchObject({ fullName: "معلم باق", groupsCount: 1 });
      const list = (await asAdmin().get(`${BASE}/${s._id}/memberships`)).body.data.memberships as Array<{ group: { id: string; name: string | null }; teacher: { fullName: string | null } }>;
      expect(list.find((m) => m.group.id === g2._id.toString())?.group.name).toBeNull();
      expect(list.find((m) => m.group.id === g1._id.toString())?.teacher.fullName).toBeNull();
    });

    it("relations are read from at most 500 memberships (relationsTruncated) while the counts stay exact", async () => {
      const t = await teacher();
      const s = await student();
      const total = RELATION_SCAN_LIMIT + 20;
      const groups = Array.from({ length: total }, (_, i) => ({ _id: new Types.ObjectId(), teacherId: t._id, name: `g${i}`, description: null, code: generateGroupCode() + i, seats: [], schemaVersion: 1, createdAt: new Date(), updatedAt: new Date() }));
      await mongoose.connection.collection("groups").insertMany(groups as never);
      const base = Date.parse("2031-06-01T00:00:00Z");
      await mongoose.connection.collection("memberships").insertMany(
        groups.map((g, i) => ({ groupId: g._id, studentId: s._id, teacherId: t._id, status: i % 2 === 0 ? "approved" : "removed", removedBy: null, requestedAt: new Date(base + i * 1000), statusChangedAt: new Date(base + i * 1000), statusChangedBy: t._id, rejectionReason: null, requestCount: 1, history: [], schemaVersion: 1, createdAt: new Date(), updatedAt: new Date() })) as never,
      );
      const { result, ops } = await countQueries(() => h.students.get(s._id.toString()));
      expect(result.student.relations.relationsTruncated).toBe(true);
      expect(result.student.membershipsByStatus).toEqual({ pending: 0, approved: total / 2, rejected: 0, removed: total / 2 });
      expect(result.student.teachersCount).toBe(1);
      expect(result.student.currentTeachersCount).toBe(1);
      expect(result.student.relations.teachers).toEqual([{ id: t._id.toString(), fullName: "خالد محمود حسن", status: "approved", groupsCount: RELATION_SCAN_LIMIT }]);
      expect(ops.length).toBeLessThanOrEqual(6);
    });
  });

  // ---------------------------------------------------------------- memberships list
  describe("GET /admin/students/:id/memberships", () => {
    it("lists the memberships newest first with the group, the teacher and a null subject; no private field", async () => {
      const [t1, t2] = [await teacher("معلم أول"), await teacher("معلم ثان")];
      const s = await student();
      const m1 = await membership(await group(t1._id, "الأولى"), s, "approved");
      const m2 = await membership(await group(t2._id, "الثانية"), s, "removed", "student");
      const m3 = await membership(await group(t1._id, "الثالثة"), s, "pending");
      const res = await asAdmin().get(`${BASE}/${s._id}/memberships`);
      expect(res.status).toBe(200);
      const rows = res.body.data.memberships as Array<{ membership: { id: string; status: string; removedBy: string | null }; group: { name: string }; teacher: { fullName: string }; subject: unknown }>;
      expect(rows.map((r) => r.membership.id)).toEqual([m3._id.toString(), m2._id.toString(), m1._id.toString()]);
      expect(rows.map((r) => r.group.name)).toEqual(["الثالثة", "الثانية", "الأولى"]);
      expect(rows[1]?.membership).toMatchObject({ status: "removed", removedBy: "student" });
      expect(rows.every((r) => r.subject === null)).toBe(true);
      expect(Object.keys(rows[0] as object).sort()).toEqual(["group", "membership", "subject", "teacher"]);
      expect(Object.keys((rows[0] as { teacher: object }).teacher).sort()).toEqual(["fullName", "id", "status"]);
      expect(res.body.data.pagination).toEqual({ page: 1, pageSize: 20, total: 3, totalPages: 1 });
    });

    it("filters by membership status and paginates with exact totals", async () => {
      const t = await teacher();
      const s = await student();
      for (let i = 0; i < 7; i += 1) await membership(await group(t._id, `g${i}`), s, i < 4 ? "approved" : "pending");
      const approved = await asAdmin().get(`${BASE}/${s._id}/memberships?status=approved&pageSize=3&page=2`);
      expect(approved.body.data.pagination).toEqual({ page: 2, pageSize: 3, total: 4, totalPages: 2 });
      expect(approved.body.data.memberships).toHaveLength(1);
      expect((await asAdmin().get(`${BASE}/${s._id}/memberships?status=pending`)).body.data.pagination.total).toBe(3);
      expect((await asAdmin().get(`${BASE}/${s._id}/memberships?status=suspended`)).status).toBe(400);
      expect((await asAdmin().get(`${BASE}/${s._id}/memberships?pageSize=51`)).status).toBe(400);
    });

    it("shows only this student's memberships", async () => {
      const t = await teacher();
      const g = await group(t._id);
      const [a, b] = [await student(), await student()];
      await membership(g, a, "approved");
      await membership(g, b, "approved");
      const res = await asAdmin().get(`${BASE}/${a._id}/memberships`);
      expect(res.body.data.memberships).toHaveLength(1);
    });
  });

  // ---------------------------------------------------------------- queries
  describe("query cost (no N+1)", () => {
    async function populate(studentsCount: number) {
      const teachers = [await teacher("معلم أول"), await teacher("معلم ثان"), await teacher("معلم ثالث")];
      const groups = [];
      for (const t of teachers) for (const n of ["ا", "ب"]) groups.push(await group(t._id, n));
      for (let i = 0; i < studentsCount; i += 1) {
        const s = await student();
        for (const g of groups.slice(0, 1 + (i % groups.length))) await membership(g, s, "approved");
      }
    }

    it("a list costs the same number of queries for 2 rows and for 20 rows (count + find + one aggregation)", async () => {
      await populate(2);
      const small = await countQueries(() => h.students.list({ page: 1, pageSize: 20 }));
      await populate(18);
      const large = await countQueries(() => h.students.list({ page: 1, pageSize: 20 }));
      expect(small.result.students).toHaveLength(2);
      expect(large.result.students).toHaveLength(20);
      expect(small.ops).toEqual(large.ops);
      expect(large.ops.sort()).toEqual(["memberships.aggregate", "users.countDocuments", "users.find"]);
    });

    it("the details cost at most 5 queries and the membership list at most 5, whatever the number of memberships", async () => {
      await populate(1);
      const t = await teacher("معلم رابع");
      const s = await student();
      for (let i = 0; i < 30; i += 1) await membership(await group(t._id, `x${i}`), s, "approved");
      const details = await countQueries(() => h.students.get(s._id.toString()));
      const list = await countQueries(() => h.students.memberships(s._id.toString(), { page: 1, pageSize: 20 }));
      expect(details.result.student.membershipsByStatus.approved).toBe(30);
      expect(details.ops.length).toBeLessThanOrEqual(5);
      expect(list.result.memberships).toHaveLength(20);
      expect(list.ops.length).toBeLessThanOrEqual(5);
    });
  });

  // ---------------------------------------------------------------- read only
  describe("read only", () => {
    it("every directory request leaves every collection exactly as it was", async () => {
      const t = await teacher();
      const g = await group(t._id);
      const s = await student({ fullName: "سارة أحمد" });
      await membership(g, s, "approved");
      const snapshot = async () =>
        JSON.stringify(
          await Promise.all(["users", "memberships", "groups", "studentProfiles", "teacherProfiles"].map((name) => mongoose.connection.collection(name).find({}).sort({ _id: 1 }).toArray())),
        );
      const before = await snapshot();
      for (const path of [BASE, `${BASE}?q=${encodeURIComponent("سارة")}`, `${BASE}?q=sara@`, `${BASE}?status=suspended`, `${BASE}/${s._id}`, `${BASE}/${s._id}/memberships`, `${BASE}/${new Types.ObjectId()}`]) {
        await asAdmin().get(path);
      }
      expect(await snapshot()).toBe(before);
    });
  });
});

// -------------------------------------------------------------------- backfill, indexes, registration, inspector
describe.skipIf(!reachable)("Sprint 4.5 P1 - search backfill, indexes, registration and the users inspector on alnajah_test", () => {
  beforeAll(async () => {
    await connectTestDatabase();
    await Promise.all([User.init(), StudentProfile.init()]);
  });
  beforeEach(async () => {
    await clearCollections();
  });
  afterAll(async () => {
    await clearCollections();
    await disconnectTestDatabase();
  });

  const raw = (id: Types.ObjectId) => usersRaw().findOne({ _id: id });
  const everything = async () => JSON.stringify(await usersRaw().find({}).sort({ _id: 1 }).toArray());

  describe("students:search-backfill", () => {
    it("is a DRY RUN by default: it reports counts and writes nothing", async () => {
      await student({ fullName: "سارة أحمد", tokens: false });
      await student({ fullName: "علي حسن", tokens: false });
      await student({ fullName: "مصطفى", tokens: true });
      const before = await everything();
      const report = await runSearchBackfill();
      expect(report).toEqual({ mode: "dry-run", studentsTotal: 3, studentsWithoutSearchTokens: 2, examined: 2, unsearchableNames: 0, updated: 0, skippedConcurrently: 0, remaining: 2, truncated: false });
      expect(await everything()).toBe(before);
    });

    it("execute indexes only the stale STUDENTS, never a teacher, an admin or a legacy document, and is idempotent", async () => {
      const a = await student({ fullName: "سارة أحمد", tokens: false });
      const t = await teacher("معلم بلا فهرسة");
      const adm = await createUser({ role: "admin" });
      const legacy = (await usersRaw().insertOne({ fullName: "legacy student", email: "legacy3@example.com", role: "student", status: "approved", createdAt: new Date() })).insertedId;
      const beforeOthers = JSON.stringify([await raw(t._id), await raw(adm._id), await raw(legacy)]);
      const updatedAtBefore = (await raw(a._id))?.updatedAt;

      const first = await runSearchBackfill({ execute: true });
      expect(first).toMatchObject({ mode: "execute", studentsWithoutSearchTokens: 1, updated: 1, remaining: 0, truncated: false });
      expect(await raw(a._id)).toMatchObject({ searchTokens: ["ساره", "احمد"], searchTokensVersion: 1 });
      expect((await raw(a._id))?.updatedAt).toEqual(updatedAtBefore); // only the two derived fields changed
      expect(JSON.stringify([await raw(t._id), await raw(adm._id), await raw(legacy)])).toBe(beforeOthers);

      const afterFirst = await everything();
      const second = await runSearchBackfill({ execute: true });
      expect(second).toMatchObject({ studentsWithoutSearchTokens: 0, examined: 0, updated: 0, remaining: 0 });
      expect(await everything()).toBe(afterFirst);
    });

    it("re-indexes a student whose tokens carry an OLDER version, and leaves current ones alone", async () => {
      const old = await student({ fullName: "سارة أحمد" });
      await usersRaw().updateOne({ _id: old._id }, { $set: { searchTokens: ["stale"], searchTokensVersion: 0 } });
      const current = await student({ fullName: "علي حسن" });
      const before = JSON.stringify(await raw(current._id));
      await runSearchBackfill({ execute: true });
      expect(await raw(old._id)).toMatchObject({ searchTokens: ["ساره", "احمد"], searchTokensVersion: SEARCH_TOKENS_VERSION });
      expect(JSON.stringify(await raw(current._id))).toBe(before);
    });

    it("is bounded: maxActions stops the run and a second run continues until nothing remains", async () => {
      for (let i = 0; i < 5; i += 1) await student({ fullName: `طالب ${i}`, tokens: false });
      const first = await runSearchBackfill({ execute: true, maxActions: 2, batchSize: 1 });
      expect(first).toMatchObject({ examined: 2, updated: 2, remaining: 3, truncated: true });
      const rest = await runSearchBackfill({ execute: true, maxActions: 10 });
      expect(rest).toMatchObject({ examined: 3, updated: 3, remaining: 0, truncated: false });
    });

    it("never overwrites a name that changed meanwhile (the update is guarded by the name it computed from)", async () => {
      const s = await student({ fullName: "الاسم القديم", tokens: false });
      // Simulate the change between the read and the write by intercepting the bulk write.
      const original = mongoose.connection.collection("users").bulkWrite.bind(mongoose.connection.collection("users"));
      const spy = vi.spyOn(Object.getPrototypeOf(mongoose.connection.collection("users")), "bulkWrite").mockImplementation(async function (this: unknown, ...args: unknown[]) {
        await usersRaw().updateOne({ _id: s._id }, { $set: { fullName: "الاسم الجديد" } });
        return (original as (...a: unknown[]) => Promise<unknown>)(...args) as never;
      });
      try {
        const report = await runSearchBackfill({ execute: true });
        expect(report).toMatchObject({ updated: 0, skippedConcurrently: 1, remaining: 1 });
      } finally {
        spy.mockRestore();
      }
      expect(await raw(s._id)).toMatchObject({ fullName: "الاسم الجديد" });
      expect((await raw(s._id))?.searchTokens).toBeUndefined();
    });

    it("counts a name with no searchable word and still marks it indexed (with an empty list)", async () => {
      const s = await student({ fullName: "---", tokens: false });
      const report = await runSearchBackfill({ execute: true });
      expect(report).toMatchObject({ unsearchableNames: 1, updated: 1, remaining: 0 });
      expect(await raw(s._id)).toMatchObject({ searchTokens: [], searchTokensVersion: 1 });
    });

    it("the report holds counts only - no name, no email, no id", async () => {
      const s = await student({ fullName: "اسم سري جدا", email: "secret.person@example.com", tokens: false });
      const text = JSON.stringify(await runSearchBackfill({ execute: true }));
      expect(text).not.toMatch(/سري|secret\.person/);
      expect(text).not.toContain(s._id.toString());
      for (const value of Object.values(JSON.parse(text))) expect(["string", "number", "boolean"]).toContain(typeof value);
    });

    it("refuses a nonsense bound", async () => {
      await expect(runSearchBackfill({ maxActions: 0 })).rejects.toThrow(RangeError);
      await expect(runSearchBackfill({ maxActions: 100_001 })).rejects.toThrow(RangeError);
      await expect(runSearchBackfill({ batchSize: 0 })).rejects.toThrow(RangeError);
    });
  });

  describe("the maintenance command", () => {
    const BACK = fileURLToPath(new URL("..", import.meta.url));
    const tsx = join(BACK, "node_modules", "tsx", "dist", "cli.mjs");
    const run = (args: string[], env: Record<string, string> = {}) =>
      spawnSync(process.execPath, [tsx, join(BACK, "src", "maintenance", "students-search-backfill.ts"), ...args], {
        cwd: BACK,
        encoding: "utf8",
        timeout: 90_000,
        env: isolatedChildEnv({ MONGODB_URI: "mongodb://127.0.0.1:27017/alnajah_test", DOTENV_CONFIG_PATH: join(BACK, "no-such.env"), NODE_ENV: "development", ...env }),
      });

    it("is registered as an npm script and documented as a dry run first", () => {
      const pkg = JSON.parse(readFileSync(join(BACK, "package.json"), "utf8")) as { scripts: Record<string, string> };
      expect(pkg.scripts["students:search-backfill"]).toBe("tsx src/maintenance/students-search-backfill.ts");
    });

    it("REFUSES to execute on a database that is not *_test without --confirm-database, before it connects", { timeout: 120_000 }, () => {
      const dev = run(["--execute"], { MONGODB_URI: "mongodb://127.0.0.1:27017/alnajah_dev" });
      expect(dev.status).toBe(2);
      expect(dev.stderr).toMatch(/Refusing to change "alnajah_dev"/);
      const wrong = run(["--execute", "--confirm-database", "other"], { MONGODB_URI: "mongodb://127.0.0.1:27017/alnajah_dev" });
      expect(wrong.status).toBe(2);
      expect(run(["--execute"], { NODE_ENV: "production" }).status).toBe(2);
      expect(run(["--max", "0"]).status).toBe(2);
      expect(run(["--max", "abc"]).status).toBe(2);
    });

    it("runs a DRY RUN on alnajah_test by default and changes nothing", { timeout: 120_000 }, async () => {
      await student({ fullName: "سارة أحمد", tokens: false });
      const before = await everything();
      const res = run(["--json"]);
      expect(res.status, res.stderr).toBe(0);
      expect(JSON.parse(res.stdout)).toMatchObject({ database: "alnajah_test", mode: "dry-run", studentsWithoutSearchTokens: 1, updated: 0 });
      expect(res.stdout).not.toMatch(/سارة|@example/);
      expect(await everything()).toBe(before);
    });

    it("executes on alnajah_test only with --execute", { timeout: 120_000 }, async () => {
      const s = await student({ fullName: "سارة أحمد", tokens: false });
      const res = run(["--execute", "--json"]);
      expect(res.status, res.stderr).toBe(0);
      expect(JSON.parse(res.stdout)).toMatchObject({ mode: "execute", updated: 1, remaining: 0 });
      expect(await raw(s._id)).toMatchObject({ searchTokensVersion: 1 });
    });
  });

  describe("indexes (scope directory)", () => {
    it("`db:ensure-indexes --scope directory` previews the three users indexes, read only", { timeout: 120_000 }, () => {
      const BACK = fileURLToPath(new URL("..", import.meta.url));
      const res = spawnSync(process.execPath, [join(BACK, "node_modules", "tsx", "dist", "cli.mjs"), join(BACK, "src", "maintenance", "ensure-indexes.ts"), "--scope", "directory", "--json"], {
        cwd: BACK,
        encoding: "utf8",
        timeout: 90_000,
        env: isolatedChildEnv({ MONGODB_URI: "mongodb://127.0.0.1:27017/alnajah_test", DOTENV_CONFIG_PATH: join(BACK, "no-such.env"), NODE_ENV: "development" }),
      });
      expect(res.status, res.stderr).not.toBe(2);
      const plan = JSON.parse(res.stdout);
      expect(plan.mode).toBe("preview");
      expect(plan.plan.database).toBe("alnajah_test");
      expect(plan.plan.collections.map((c: { collection: string }) => c.collection)).toEqual(["users"]);
      expect(plan.plan.collections[0].items.map((i: { name: string }) => i.name)).toEqual(USER_DIRECTORY_INDEXES.map((i) => i.name));
    });

    it("the built indexes match the specification exactly (keys, partial filter, no uniqueness)", async () => {
      const existing = (await usersRaw().indexes()) as Array<Parameters<typeof describeIndexMismatch>[0]>;
      for (const spec of USER_DIRECTORY_INDEXES) {
        const found = existing.find((index) => index.name === spec.name);
        expect(found, spec.name).toBeDefined();
        expect(describeIndexMismatch(found as never, spec), spec.name).toBeNull();
      }
    });

    it("the directory plan is NOT blocked by findings about user data that its non-unique indexes do not constrain", async () => {
      // Legacy-looking data: a document without the Sprint 1 marker, a document without an email.
      await usersRaw().insertMany([
        { fullName: "legacy one", email: "legacy.one@example.com", role: "student", status: "approved" },
        { fullName: "legacy two", email: "legacy.two@example.com", role: "teacher", status: "approved" },
      ]);
      const db = readOnlyFromConnection(mongoose.connection);
      const directory = await planIndexes(db, USER_DIRECTORY_INDEX_DEFINITIONS);
      expect(directory.blockers).toEqual([]);
      expect(directory.canExecute).toBe(true);
    });

    it("the auth plan (a UNIQUE index on users) is still blocked by the same data (the inspector is not weakened)", async () => {
      await usersRaw().insertMany([
        { fullName: "legacy one", email: "legacy.one@example.com", role: "student", status: "approved" },
        { fullName: "legacy two", email: "legacy.two@example.com", role: "teacher", status: "approved" },
      ]);
      const { AUTH_INDEXES } = await import("../src/modules/auth/auth-indexes.js");
      const plan = await planIndexes(readOnlyFromConnection(mongoose.connection), AUTH_INDEXES);
      expect(plan.blockers.some((b) => /users inspection/.test(b))).toBe(true);
    });

    it("the queries use the directory indexes and never scan the collection (explain)", async () => {
      // Teachers and admins around the students, and enough documents for the planner to prefer the indexes.
      const docs = Array.from({ length: 400 }, (_, i) => {
        const isTeacher = i % 5 === 0;
        return {
          fullName: `student ${i}`,
          email: `bulk${i}@example.com`,
          role: isTeacher ? "teacher" : "student",
          status: i % 7 === 0 ? "suspended" : "approved",
          schemaVersion: 1,
          createdAt: new Date(),
          ...(isTeacher ? {} : { searchTokens: ["student", `n${i}`], searchTokensVersion: 1 }),
        };
      });
      await usersRaw().insertMany(docs as never);
      const explain = async (filter: Record<string, unknown>) => JSON.stringify(((await usersRaw().find(filter).sort({ _id: -1 }).limit(20).explain("executionStats")) as { queryPlanner: { winningPlan: unknown } }).queryPlanner.winningPlan);
      const base = { role: "student", schemaVersion: 1 };
      for (const filter of [base, { ...base, status: "suspended" }, { ...base, searchTokens: { $elemMatch: { $gte: "n12", $lt: "n12" + String.fromCharCode(0xffff) } } }, { ...base, email: { $gte: "bulk1", $lt: "bulk1" + String.fromCharCode(0xffff) } }]) {
        const plan = await explain(filter);
        expect(plan, JSON.stringify(filter)).toContain("IXSCAN");
        expect(plan, JSON.stringify(filter)).not.toContain("COLLSCAN");
      }
    });
  });

  describe("registration and the users inspector", () => {
    it("a student created by the registration repository gets its search tokens at once (no backfill needed)", async () => {
      const { createMongoStudentRegistrationStore } = await import("../src/modules/auth/student-registration.repository.js");
      const store = createMongoStudentRegistrationStore(async () => undefined);
      const id = new Types.ObjectId();
      await store.insertUser({ _id: id, fullName: "سارة أحمد الحسن", email: "new.student@example.com", phone: null, passwordHash: "x".repeat(20), createdAt: new Date("2031-05-01T00:00:00Z") });
      expect(await raw(id)).toMatchObject({ role: "student", searchTokens: ["ساره", "احمد", "الحسن"], searchTokensVersion: 1 });
      const report = await runSearchBackfill();
      expect(report.studentsWithoutSearchTokens).toBe(0);
    });

    it("teachers and admins never get search tokens", async () => {
      const t = await teacher();
      const a = await createUser({ role: "admin" });
      expect(await raw(t._id)).not.toHaveProperty("searchTokens");
      expect(await raw(a._id)).not.toHaveProperty("searchTokensVersion");
    });

    it("the model never serialises the tokens, and a plain query does not load them", async () => {
      const s = await student({ fullName: "سارة أحمد" });
      const plain = await User.findById(s._id).lean();
      expect(plain).not.toHaveProperty("searchTokens");
      const doc = await User.findById(s._id).select("+searchTokens");
      expect(JSON.stringify(doc?.toJSON())).not.toMatch(/searchTokens/);
      expect(JSON.stringify(doc?.toObject())).not.toMatch(/searchTokens/);
    });

    it("rejects tokens beyond the contract (more than 8 words, a word over 50 characters)", async () => {
      const s = await student();
      const doc = await User.findById(s._id);
      doc!.searchTokens = Array.from({ length: 9 }, (_, i) => `w${i}`);
      await expect(doc!.save()).rejects.toThrow();
      const doc2 = await User.findById(s._id);
      doc2!.searchTokens = ["x".repeat(51)];
      await expect(doc2!.save()).rejects.toThrow();
    });

    it("inspect-users knows the two new fields: no FIELD_UNKNOWN for them and no type mismatch", async () => {
      await student({ fullName: "سارة أحمد" });
      const report = await inspectUsersCollection(readOnlyFromConnection(mongoose.connection));
      const unknown = report.findings.find((f) => f.code === "FIELD_UNKNOWN");
      expect(unknown?.message ?? "").not.toMatch(/searchTokens/);
      expect(report.findings.find((f) => f.code === "FIELD_TYPE_MISMATCH")?.message ?? "").not.toMatch(/searchTokens/);
      const field = report.sample.fields.find((f) => f.name === "searchTokens");
      expect(field).toMatchObject({ expected: true, typesMatch: true });
      expect(report.sample.fields.find((f) => f.name === "searchTokensVersion")).toMatchObject({ expected: true, typesMatch: true });
    });
  });

  describe("scale", () => {
    it("3,000 students: exact totals, a stable page, an exact name search, and a bounded plan", async () => {
      const t = await teacher();
      const groups = Array.from({ length: 20 }, (_, i) => ({ _id: new Types.ObjectId(), teacherId: t._id, name: `g${i}`, description: null, code: generateGroupCode() + i, seats: [], schemaVersion: 1, createdAt: new Date(), updatedAt: new Date() }));
      await mongoose.connection.collection("groups").insertMany(groups as never);
      const N = 3000;
      const rare = "زيدان";
      const users = Array.from({ length: N }, (_, i) => {
        const fullName = i % 500 === 0 ? `${rare} رقم ${i}` : `طالب ${i}`;
        return { _id: new Types.ObjectId(), fullName, email: `scale${i}@example.com`, phone: null, role: "student", status: i % 10 === 0 ? "suspended" : "approved", passwordHash: "x", schemaVersion: 1, searchTokens: normalizeSearchText(fullName), searchTokensVersion: 1, createdAt: new Date(), updatedAt: new Date(), emailVerification: {} };
      });
      await usersRaw().insertMany(users as never);
      await mongoose.connection.collection("memberships").insertMany(
        users.flatMap((u, i) => groups.slice(0, 1 + (i % 3)).map((g) => ({ groupId: g._id, studentId: u._id, teacherId: t._id, status: "approved", removedBy: null, requestedAt: new Date(), statusChangedAt: new Date(), statusChangedBy: t._id, rejectionReason: null, requestCount: 1, history: [], schemaVersion: 1, createdAt: new Date(), updatedAt: new Date() }))) as never,
      );
      const students = createAdminStudentsService();
      const page = await countQueries(() => students.list({ page: 150, pageSize: 20 }));
      expect(page.result.pagination).toEqual({ page: 150, pageSize: 20, total: N, totalPages: 150 });
      expect(page.result.students).toHaveLength(20);
      expect(page.ops).toHaveLength(3);
      expect((await students.list({ page: 1, pageSize: 50, status: "suspended" })).pagination.total).toBe(N / 10);
      const found = await students.list({ q: rare, page: 1, pageSize: 50 });
      expect(found.pagination.total).toBe(6); // 0, 500, ..., 2500
      expect(found.students.every((s) => s.fullName.startsWith(rare))).toBe(true);
      const emailHit = await students.list({ q: "scale2999@", page: 1, pageSize: 20 });
      expect(emailHit.pagination.total).toBe(1);

      // The name search examines the matching index range, not the collection.
      const filter = { role: "student", schemaVersion: 1, $and: [{ searchTokens: { $elemMatch: { $gte: normalizeSearchText(rare)[0], $lt: normalizeSearchText(rare)[0] + String.fromCharCode(0xffff) } } }] };
      const stats = (await usersRaw().find(filter).sort({ _id: -1 }).limit(50).explain("executionStats")) as { executionStats: { totalDocsExamined: number } };
      expect(stats.executionStats.totalDocsExamined).toBeLessThan(100);
    }, 120_000);
  });
});
