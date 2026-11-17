import mongoose, { Types } from "mongoose";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { createApp } from "../src/app.js";
import { createAdminRateLimiters } from "../src/middlewares/rate-limit.js";
import { distinctTeacherCounts } from "../src/modules/admin/admin-students.mapper.js";
import { buildMembershipCountsPipeline, createAdminStudentsService } from "../src/modules/admin/admin-students.service.js";
import { createAuthServices } from "../src/modules/auth/auth.routes.js";
import { PendingRegistration, Session, StudentProfile, TeacherProfile, User } from "../src/modules/auth/models/index.js";
import { generateGroupCode } from "../src/modules/groups/group-code.js";
import { Group } from "../src/modules/groups/models/group.model.js";
import { InMemoryMailService } from "../src/modules/mail/index.js";
import type { MembershipStatus } from "../src/modules/memberships/membership.constants.js";
import { Membership } from "../src/modules/memberships/models/membership.model.js";
import { createSessionFor, createTeacherProfile, createUser, fakeClock, serviceWithClock } from "./helpers/auth-fixtures.js";
import { ORIGIN, cookieHeader, realHasher } from "./helpers/auth-api.js";
import { clearCollections, connectTestDatabase, disconnectTestDatabase, isTestDatabaseReachable } from "./helpers/test-db.js";

/**
 * Sprint 4.5 P1 enhancement - `currentTeachersCount` next to the unchanged `teachersCount` (docs/sprint4.5/P1-ADMIN-STUDENT-
 * DIRECTORY-READINESS.md, section 7).
 *
 *   teachersCount        = distinct teachers over memberships of ANY status (unchanged)
 *   currentTeachersCount = distinct teachers with AT LEAST ONE `approved` membership
 *
 * Everything that writes runs on `alnajah_test` only.
 */

const reachable = await isTestDatabaseReachable();
const BASE = "/api/v1/admin/students";

// ------------------------------------------------------------------ the owner's table, as data
type Step = [teacher: "A" | "B" | "C", status: MembershipStatus];
interface Scenario {
  name: string;
  memberships: Step[];
  teachersCount: number;
  currentTeachersCount: number;
}
const SCENARIOS: Scenario[] = [
  { name: "no memberships", memberships: [], teachersCount: 0, currentTeachersCount: 0 },
  { name: "one approved teacher", memberships: [["A", "approved"]], teachersCount: 1, currentTeachersCount: 1 },
  { name: "two approved groups, same teacher", memberships: [["A", "approved"], ["A", "approved"]], teachersCount: 1, currentTeachersCount: 1 },
  { name: "two approved groups, different teachers", memberships: [["A", "approved"], ["B", "approved"]], teachersCount: 2, currentTeachersCount: 2 },
  { name: "one approved and one pending group, same teacher", memberships: [["A", "approved"], ["A", "pending"]], teachersCount: 1, currentTeachersCount: 1 },
  { name: "one rejected teacher only", memberships: [["A", "rejected"]], teachersCount: 1, currentTeachersCount: 0 },
  { name: "one removed teacher only", memberships: [["A", "removed"]], teachersCount: 1, currentTeachersCount: 0 },
  { name: "one pending teacher only", memberships: [["A", "pending"]], teachersCount: 1, currentTeachersCount: 0 },
  { name: "two approved teachers and one rejected teacher", memberships: [["A", "approved"], ["B", "approved"], ["C", "rejected"]], teachersCount: 3, currentTeachersCount: 2 },
  { name: "approved and removed memberships, same teacher", memberships: [["A", "approved"], ["A", "removed"]], teachersCount: 1, currentTeachersCount: 1 },
  { name: "approved and rejected memberships, same teacher", memberships: [["A", "approved"], ["A", "rejected"]], teachersCount: 1, currentTeachersCount: 1 },
  {
    name: "several teachers with mixed statuses",
    memberships: [["A", "approved"], ["A", "approved"], ["A", "removed"], ["B", "pending"], ["B", "rejected"], ["C", "approved"], ["C", "pending"]],
    teachersCount: 3,
    currentTeachersCount: 2,
  },
];

describe("distinctTeacherCounts (pure)", () => {
  const rows = (steps: Step[]) => steps.map(([teacher, status]) => ({ teacherId: `teacher-${teacher}`, status }));

  it.each(SCENARIOS)("$name → teachersCount $teachersCount, currentTeachersCount $currentTeachersCount", (scenario) => {
    expect(distinctTeacherCounts(rows(scenario.memberships))).toEqual({ teachersCount: scenario.teachersCount, currentTeachersCount: scenario.currentTeachersCount });
  });

  it("a teacher is counted once in each count however many memberships they have, and current is never above total", () => {
    const statuses: MembershipStatus[] = ["pending", "approved", "rejected", "removed"];
    let seed = 7;
    const next = () => (seed = (seed * 1103515245 + 12345) % 2 ** 31);
    for (let round = 0; round < 300; round += 1) {
      const sample = Array.from({ length: next() % 12 }, () => ({ teacherId: `t${next() % 5}`, status: statuses[next() % 4] as MembershipStatus }));
      const result = distinctTeacherCounts(sample);
      expect(result.teachersCount).toBe(new Set(sample.map((r) => r.teacherId)).size);
      expect(result.currentTeachersCount).toBe(new Set(sample.filter((r) => r.status === "approved").map((r) => r.teacherId)).size);
      expect(result.currentTeachersCount).toBeLessThanOrEqual(result.teachersCount);
    }
  });

  it("only the status `approved` is current: nothing else is treated as approved", () => {
    for (const status of ["pending", "rejected", "removed"] as const) expect(distinctTeacherCounts([{ teacherId: "t", status }]).currentTeachersCount).toBe(0);
    expect(distinctTeacherCounts([{ teacherId: "t", status: "approved" }]).currentTeachersCount).toBe(1);
  });
});

describe.skipIf(!reachable)("currentTeachersCount on alnajah_test", () => {
  const clock = fakeClock();
  const sessions = serviceWithClock({ now: clock.now });
  const auth = createAuthServices({ mail: new InMemoryMailService(), now: clock.now, getPasswordHasher: realHasher, sessions });
  const students = createAdminStudentsService();
  const app = createApp({ auth, adminStudents: students, adminRateLimiters: createAdminRateLimiters(() => 0) });
  let adminToken: string;
  const get = (path: string, token: string | null = adminToken) => {
    const req = request(app).get(path).set("Origin", ORIGIN);
    return token ? req.set("Cookie", cookieHeader(token)) : req;
  };

  const usersRaw = () => mongoose.connection.collection("users");
  let counter = 0;
  async function teacher(name: string) {
    const user = await createUser({ role: "teacher", status: "approved", fullName: name });
    await createTeacherProfile(user._id);
    return user;
  }
  async function student() {
    counter += 1;
    const user = await createUser({ role: "student", status: "approved", fullName: `طالب رقم ${counter}`, email: `cur${counter}-${Date.now()}@example.com`, phone: null });
    await StudentProfile.create({ userId: user._id, ageCategory: "adult", ageAssurance: "self_declared", ageDeclaredAt: new Date() });
    return user;
  }
  let at = Date.parse("2031-06-01T00:00:00Z");
  async function group(teacherId: Types.ObjectId) {
    return Group.create({ teacherId, name: `مجموعة ${++counter}`, description: null, code: generateGroupCode() });
  }
  async function enroll(g: { _id: Types.ObjectId; teacherId: Types.ObjectId }, s: { _id: Types.ObjectId }, status: MembershipStatus) {
    at += 60_000;
    return Membership.create({ groupId: g._id, studentId: s._id, teacherId: g.teacherId, status, removedBy: status === "removed" ? "teacher" : null, requestedAt: new Date(at), statusChangedAt: new Date(at), statusChangedBy: g.teacherId, rejectionReason: null, requestCount: 1, history: [] });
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

  beforeAll(async () => {
    await connectTestDatabase();
    await Promise.all([User.init(), TeacherProfile.init(), Session.init(), PendingRegistration.init(), StudentProfile.init(), Group.init(), Membership.init()]);
  });
  beforeEach(async () => {
    await clearCollections();
    const admin = await createUser({ role: "admin", status: "approved" });
    adminToken = (await createSessionFor(sessions, admin._id)).token;
  });
  afterAll(async () => {
    await clearCollections();
    await disconnectTestDatabase();
  });

  /** Teachers A, B, C with one group each plus a second group for A: every scenario of the table can be built from them. */
  async function world() {
    const [A, B, C] = [await teacher("معلم ألف"), await teacher("معلم باء"), await teacher("معلم جيم")];
    const groups = { A: [await group(A._id), await group(A._id), await group(A._id)], B: [await group(B._id), await group(B._id)], C: [await group(C._id), await group(C._id)] };
    return { teachers: { A, B, C }, groups };
  }
  async function build(w: Awaited<ReturnType<typeof world>>, scenario: Scenario) {
    const s = await student();
    const used = { A: 0, B: 0, C: 0 };
    for (const [t, status] of scenario.memberships) {
      const g = w.groups[t][used[t]];
      used[t] += 1;
      await enroll(g as never, s, status);
    }
    return s;
  }

  it("the contract table: every scenario has the owner's teachersCount and currentTeachersCount in the LIST, the DETAILS and the API", async () => {
    const w = await world();
    const made = new Map<string, Awaited<ReturnType<typeof student>>>();
    for (const scenario of SCENARIOS) made.set(scenario.name, await build(w, scenario));

    const list = await get(`${BASE}?pageSize=50`);
    expect(list.status).toBe(200);
    const rows = new Map((list.body.data.students as Array<{ id: string; teachersCount: number; currentTeachersCount: number }>).map((r) => [r.id, r]));
    expect(rows.size).toBe(SCENARIOS.length);
    for (const scenario of SCENARIOS) {
      const id = (made.get(scenario.name) as { _id: Types.ObjectId })._id.toString();
      const row = rows.get(id);
      expect(row, scenario.name).toMatchObject({ teachersCount: scenario.teachersCount, currentTeachersCount: scenario.currentTeachersCount });
      const details = await get(`${BASE}/${id}`);
      expect(details.body.data.student, `${scenario.name} (details)`).toMatchObject({ teachersCount: scenario.teachersCount, currentTeachersCount: scenario.currentTeachersCount });
      // The details' teacher list is unchanged: every linked teacher, whatever the status, exactly once.
      expect(details.body.data.student.relations.teachers, `${scenario.name} (relations)`).toHaveLength(scenario.teachersCount);
      expect(details.body.data.student.currentTeachersCount).toBeLessThanOrEqual(details.body.data.student.teachersCount);
    }
  });

  it("teachersCount keeps its meaning: it equals the distinct teachers over every status, independently recomputed from the raw memberships", async () => {
    const w = await world();
    for (const scenario of SCENARIOS) await build(w, scenario);
    const raw = await mongoose.connection.collection("memberships").find({}).toArray();
    const byStudent = new Map<string, Set<string>>();
    for (const m of raw) byStudent.set(String(m.studentId), (byStudent.get(String(m.studentId)) ?? new Set()).add(String(m.teacherId)));
    const rows = (await get(`${BASE}?pageSize=50`)).body.data.students as Array<{ id: string; teachersCount: number }>;
    for (const row of rows) expect(row.teachersCount, row.id).toBe(byStudent.get(row.id)?.size ?? 0);
  });

  it("values are right on every page of a paginated directory (3 pages of 5) and agree with the details of each row", async () => {
    const w = await world();
    for (let i = 0; i < 14; i += 1) await build(w, SCENARIOS[i % SCENARIOS.length] as Scenario);
    const seen: Array<{ id: string; teachersCount: number; currentTeachersCount: number }> = [];
    for (const page of [1, 2, 3]) {
      const res = await get(`${BASE}?page=${page}&pageSize=5`);
      expect(res.body.data.pagination.total).toBe(14);
      seen.push(...res.body.data.students);
    }
    expect(new Set(seen.map((r) => r.id)).size).toBe(14);
    for (const row of seen) {
      expect(row.currentTeachersCount).toBeLessThanOrEqual(row.teachersCount);
      const details = (await get(`${BASE}/${row.id}`)).body.data.student;
      expect([details.teachersCount, details.currentTeachersCount]).toEqual([row.teachersCount, row.currentTeachersCount]);
    }
  });

  it("the list aggregation and the details' in-memory count agree with an independent recomputation on random data", async () => {
    const w = await world();
    const statuses: MembershipStatus[] = ["pending", "approved", "rejected", "removed"];
    const allGroups = [...w.groups.A, ...w.groups.B, ...w.groups.C];
    let seed = 11;
    const next = () => (seed = (seed * 1103515245 + 12345) % 2 ** 31);
    for (let i = 0; i < 25; i += 1) {
      const s = await student();
      for (const g of allGroups) if (next() % 3 === 0) await enroll(g as never, s, statuses[next() % 4] as MembershipStatus);
    }
    const raw = await mongoose.connection.collection("memberships").find({}).toArray();
    const rows = (await get(`${BASE}?pageSize=50`)).body.data.students as Array<{ id: string; teachersCount: number; currentTeachersCount: number }>;
    expect(rows).toHaveLength(25);
    for (const row of rows) {
      const expected = distinctTeacherCounts(raw.filter((m) => String(m.studentId) === row.id) as never);
      expect({ t: row.teachersCount, c: row.currentTeachersCount }).toEqual({ t: expected.teachersCount, c: expected.currentTeachersCount });
      const details = (await get(`${BASE}/${row.id}`)).body.data.student;
      expect({ t: details.teachersCount, c: details.currentTeachersCount }).toEqual({ t: expected.teachersCount, c: expected.currentTeachersCount });
    }
  });

  it("reading never changes a membership (no status is inferred or written)", async () => {
    const w = await world();
    for (const scenario of SCENARIOS) await build(w, scenario);
    const snapshot = async () => JSON.stringify(await mongoose.connection.collection("memberships").find({}).sort({ _id: 1 }).toArray());
    const before = await snapshot();
    await get(`${BASE}?pageSize=50`);
    const first = (await get(`${BASE}?pageSize=1`)).body.data.students[0];
    await get(`${BASE}/${first.id}`);
    await get(`${BASE}/${first.id}/memberships`);
    expect(await snapshot()).toBe(before);
  });

  it("orphans: a deleted teacher keeps being counted by id in both counts (unchanged behaviour), and the page does not break", async () => {
    const w = await world();
    const s = await student();
    await enroll(w.groups.A[0] as never, s, "approved");
    await enroll(w.groups.B[0] as never, s, "approved");
    await enroll(w.groups.C[0] as never, s, "rejected");
    await usersRaw().deleteOne({ _id: w.teachers.B._id });
    await mongoose.connection.collection("groups").deleteOne({ _id: (w.groups.C[0] as { _id: Types.ObjectId })._id });
    const row = (await get(`${BASE}`)).body.data.students[0];
    expect(row).toMatchObject({ teachersCount: 3, currentTeachersCount: 2 });
    const details = (await get(`${BASE}/${s._id}`)).body.data.student;
    expect(details).toMatchObject({ teachersCount: 3, currentTeachersCount: 2 });
    expect(details.relations.teachers.filter((t: { fullName: string | null }) => t.fullName === null)).toHaveLength(1);
  });

  it("beyond the 500-membership scan limit the details stay exact through the same aggregation (at most 6 queries)", async () => {
    const [A, B] = [await teacher("معلم ألف"), await teacher("معلم باء")];
    const s = await student();
    const total = 520;
    const groups = Array.from({ length: total }, (_, i) => ({ _id: new Types.ObjectId(), teacherId: i % 2 === 0 ? A._id : B._id, name: `g${i}`, description: null, code: generateGroupCode() + i, seats: [], schemaVersion: 1, createdAt: new Date(), updatedAt: new Date() }));
    await mongoose.connection.collection("groups").insertMany(groups as never);
    // Teacher A: all approved. Teacher B: removed only - so B is linked but not current.
    await mongoose.connection.collection("memberships").insertMany(
      groups.map((g, i) => ({ groupId: g._id, studentId: s._id, teacherId: g.teacherId, status: i % 2 === 0 ? "approved" : "removed", removedBy: i % 2 === 0 ? null : "teacher", requestedAt: new Date(Date.parse("2031-07-01T00:00:00Z") + i * 1000), statusChangedAt: new Date(), statusChangedBy: g.teacherId, rejectionReason: null, requestCount: 1, history: [], schemaVersion: 1, createdAt: new Date(), updatedAt: new Date() })) as never,
    );
    const { result, ops } = await countQueries(() => students.get(s._id.toString()));
    expect(result.student.relations.relationsTruncated).toBe(true);
    expect([result.student.teachersCount, result.student.currentTeachersCount]).toEqual([2, 1]);
    expect(ops.length).toBeLessThanOrEqual(6);
  });

  it("a teacher account that is suspended, or a student that is suspended, does not change either count (current = approved membership only)", async () => {
    const w = await world();
    const s = await student();
    await enroll(w.groups.A[0] as never, s, "approved");
    await usersRaw().updateOne({ _id: w.teachers.A._id }, { $set: { status: "suspended" } });
    await usersRaw().updateOne({ _id: s._id }, { $set: { status: "suspended" } });
    expect((await get(`${BASE}`)).body.data.students[0]).toMatchObject({ status: "suspended", teachersCount: 1, currentTeachersCount: 1 });
  });

  // ---------------------------------------------------------------- performance
  describe("query cost", () => {
    it("a list costs the same 3 queries for 2 and for 20 rows - the new count adds no query and no per-row work", async () => {
      const w = await world();
      for (let i = 0; i < 2; i += 1) await build(w, SCENARIOS[8] as Scenario);
      const small = await countQueries(() => students.list({ page: 1, pageSize: 20 }));
      for (let i = 0; i < 18; i += 1) await build(w, SCENARIOS[11] as Scenario);
      const large = await countQueries(() => students.list({ page: 1, pageSize: 20 }));
      expect(small.result.students).toHaveLength(2);
      expect(large.result.students).toHaveLength(20);
      expect(small.ops).toEqual(large.ops);
      expect([...large.ops].sort()).toEqual(["memberships.aggregate", "users.countDocuments", "users.find"]);
    });

    it("the details cost at most 5 queries within the scan limit", async () => {
      const w = await world();
      const s = await build(w, SCENARIOS[11] as Scenario);
      const { result, ops } = await countQueries(() => students.get(s._id.toString()));
      expect(result.student.currentTeachersCount).toBe(2);
      expect(ops.length).toBeLessThanOrEqual(5);
    });

    it("the aggregation starts from the existing studentId index (IXSCAN, no collection scan) and is bounded by the page's students", async () => {
      const w = await world();
      for (let i = 0; i < 40; i += 1) await build(w, SCENARIOS[i % SCENARIOS.length] as Scenario);
      const target = (await mongoose.connection.collection("users").find({ role: "student" }).limit(10).toArray()).map((u) => u._id);
      const pipeline = buildMembershipCountsPipeline(target);
      expect(JSON.stringify(pipeline[0])).toContain("studentId");
      const plan = JSON.stringify(await mongoose.connection.collection("memberships").aggregate(pipeline as never).explain("queryPlanner"));
      expect(plan).toContain("IXSCAN");
      expect(plan).toContain("studentId_1_requestedAt_-1__id_-1");
      expect(plan).not.toContain("COLLSCAN");
    });

    it("the pipeline only reads memberships (no write stage) and no new index or field was needed", async () => {
      const w = await world();
      await build(w, SCENARIOS[8] as Scenario);
      const text = JSON.stringify(buildMembershipCountsPipeline([new Types.ObjectId()]));
      expect(text).not.toMatch(/\$out|\$merge|\$function|\$where/);
      const indexes = (await mongoose.connection.collection("memberships").indexes()).map((i) => i.name).sort();
      expect(indexes).toEqual(["_id_", "groupId_1_status_1_requestedAt_-1__id_-1", "groupId_1_studentId_1", "studentId_1_requestedAt_-1__id_-1"]);
      expect(await mongoose.connection.collection("users").countDocuments({ currentTeachersCount: { $exists: true } })).toBe(0); // computed, never stored
    });
  });

  // ---------------------------------------------------------------- security
  describe("security", () => {
    it("the responses carry the two counts and no sensitive field", async () => {
      const w = await world();
      const s = await build(w, SCENARIOS[8] as Scenario);
      for (const path of [BASE, `${BASE}/${s._id}`, `${BASE}/${s._id}/memberships`]) {
        const text = JSON.stringify((await get(path)).body);
        expect(text, path).not.toMatch(/passwordHash|passwordChangedAt|emailVerification|tokenHash|statusChangedBy|statusReason|schemaVersion|"_id"|"__v"|updatedAt|\$argon2|searchTokens|rejectionReason|"history"|"seats"|"code"/);
      }
      const row = (await get(BASE)).body.data.students[0];
      expect(Object.keys(row).sort()).toEqual(["createdAt", "currentTeachersCount", "email", "fullName", "id", "membershipsByStatus", "phone", "status", "statusChangedAt", "teachersCount"]);
    });

    it("a teacher, a student and a visitor cannot reach any student endpoint (the counts included)", async () => {
      const w = await world();
      const s = await build(w, SCENARIOS[8] as Scenario);
      const t = await createUser({ role: "teacher", status: "approved" });
      const st = await createUser({ role: "student", status: "approved" });
      const tokens = [(await createSessionFor(sessions, t._id)).token, (await createSessionFor(sessions, st._id)).token];
      for (const path of [BASE, `${BASE}/${s._id}`, `${BASE}/${s._id}/memberships`]) {
        for (const token of tokens) {
          const res = await get(path, token);
          expect(res.status, path).toBe(403);
          expect(JSON.stringify(res.body)).not.toMatch(/TeachersCount/);
        }
        expect((await get(path, null)).status).toBe(401);
      }
    });
  });
});
