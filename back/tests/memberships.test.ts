import mongoose, { Types } from "mongoose";
import request from "supertest";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { PendingRegistration, Session, StudentProfile, TeacherProfile, User } from "../src/modules/auth/models/index.js";
import { createMongoStudentRegistrationStore } from "../src/modules/auth/student-registration.repository.js";
import { formatGroupCode } from "../src/modules/groups/group-code.js";
import { Group } from "../src/modules/groups/models/group.model.js";
import type { MembershipDecisionEvent } from "../src/modules/memberships/memberships.service.js";
import { Membership } from "../src/modules/memberships/models/membership.model.js";
import { createSessionFor, createTeacherProfile, createUser, DAY, HOUR } from "./helpers/auth-fixtures.js";
import { captureLogs, ORIGIN } from "./helpers/auth-api.js";
import {
  adultStudent,
  groupOf,
  LOGIN,
  rawMemberships,
  STUDENT_COMPLETE,
  STUDENT_PASSWORD,
  studentBody,
  studentHarness,
  requestStudentLink,
  teacherWithGroup,
  type StudentHarness,
} from "./helpers/student-fixtures.js";
import { clearCollections, connectTestDatabase, disconnectTestDatabase, isTestDatabaseReachable } from "./helpers/test-db.js";

/**
 * Sprint 3 completion, Phase 3 — group memberships (contract §P.3–§P.5, plan §5–§8). Writes on `alnajah_test` only.
 */

const reachable = await isTestDatabaseReachable();
const JOIN = "/api/v1/student/memberships";
const MINE = "/api/v1/student/memberships";
const leave = (id: string) => `/api/v1/student/memberships/${id}/leave`;
const queue = (groupId: string, query = "") => `/api/v1/teacher/groups/${groupId}/memberships${query}`;
const act = (id: string, action: "approve" | "reject" | "remove") => `/api/v1/teacher/memberships/${id}/${action}`;
const SECRET = /passwordHash|tokenHash|teacherId|studentId|schemaVersion|"_id"|"__v"|\$argon2|statusChangedBy|history|phone|\+20111|ageAssurance/;

describe.skipIf(!reachable)("group memberships on alnajah_test", () => {
  let h: StudentHarness;
  let events: MembershipDecisionEvent[];
  let A: Awaited<ReturnType<typeof teacherWithGroup>>;
  let tokenA: string;
  let student: Awaited<ReturnType<typeof adultStudent>>;
  let tokenS: string;

  beforeAll(async () => {
    await connectTestDatabase();
    await Promise.all([User.init(), TeacherProfile.init(), Session.init(), PendingRegistration.init(), Group.init(), StudentProfile.init(), Membership.init()]);
  });
  beforeEach(async () => {
    await clearCollections();
    await Promise.all([Group.createIndexes(), StudentProfile.createIndexes(), Membership.createIndexes()]);
    events = [];
    h = studentHarness({ memberships: { notify: async (event) => void events.push(event) } });
    A = await teacherWithGroup("الرياضيات للصف العاشر");
    tokenA = (await createSessionFor(h.sessions, A.teacher._id)).token;
    student = await adultStudent("سارة أحمد علي", "sara@example.com");
    tokenS = (await createSessionFor(h.sessions, student._id)).token;
  });
  afterEach(() => vi.restoreAllMocks());
  afterAll(async () => {
    await clearCollections();
    await disconnectTestDatabase();
  });

  const join = (code: string, token = tokenS) => h.post(JOIN, { groupCode: code }, token);
  const pendingId = async (code = A.group.code, token = tokenS) => (await join(code, token)).body.data.membership.id as string;

  // ---------------------------------------------------------------- access
  it("access: anonymous 401; admin 403 on both sides; a teacher cannot use /student and a student cannot use /teacher", async () => {
    const admin = await createUser({ role: "admin" });
    const adminToken = (await createSessionFor(h.sessions, admin._id)).token;
    const id = new Types.ObjectId().toString();
    const routes: Array<[string, string, unknown?]> = [
      ["get", MINE],
      ["post", JOIN, { groupCode: A.group.code }],
      ["post", leave(id), {}],
      ["get", queue(A.group._id.toString())],
      ["post", act(id, "approve"), {}],
      ["post", act(id, "reject"), {}],
      ["post", act(id, "remove"), {}],
    ];
    for (const [method, path, body] of routes) {
      const anon = method === "get" ? await h.get(path) : await h.post(path, body);
      expect(anon.status, path).toBe(401);
      const asAdmin = method === "get" ? await h.get(path, adminToken) : await h.post(path, body, adminToken);
      expect(asAdmin.status, path).toBe(403);
      expect(asAdmin.body.error.code).toBe("FORBIDDEN");
      const wrong = path.startsWith("/api/v1/student") ? tokenA : tokenS;
      const cross = method === "get" ? await h.get(path, wrong) : await h.post(path, body, wrong);
      expect(cross.status, path).toBe(403);
    }
    expect(await Membership.countDocuments()).toBe(0);
  });

  it("a pending teacher and a suspended student are refused; guards: Origin, JSON only, no-store", async () => {
    const pendingTeacher = await createUser({ role: "teacher", status: "pending_approval" });
    await createTeacherProfile(pendingTeacher._id);
    const pt = (await createSessionFor(h.sessions, pendingTeacher._id)).token;
    expect((await h.get(queue(A.group._id.toString()), pt)).body.error.code).toBe("ACCOUNT_NOT_APPROVED");
    const suspended = await adultStudent("طالب موقوف هنا", "s2@example.com");
    const st = (await createSessionFor(h.sessions, suspended._id)).token;
    await User.updateOne({ _id: suspended._id }, { $set: { status: "suspended" } });
    expect((await join(A.group.code, st)).body.error.code).toBe("ACCOUNT_SUSPENDED");

    const foreign = await request(h.app).post(JOIN).set("Origin", "https://evil.example").set("Content-Type", "application/json").set("Cookie", `alnajah_sid=${tokenS}`).send("{}");
    expect(foreign.status).toBe(403);
    expect(foreign.body.error.code).toBe("ORIGIN_NOT_ALLOWED");
    const form = await request(h.app).post(JOIN).set("Origin", ORIGIN).set("Content-Type", "text/plain").send("groupCode=x");
    expect(form.status).toBe(415);
    expect((await h.get(MINE, tokenS)).headers["cache-control"]).toBe("no-store");
    expect(await Membership.countDocuments()).toBe(0);
  });

  // ---------------------------------------------------------------- join
  it("join: 201 pending with the group's name only; repeat → 200 the same membership; one document", async () => {
    const first = await join(` ${formatGroupCode(A.group.code).toLowerCase()} `);
    expect(first.status).toBe(201);
    expect(first.body.data.outcome).toBe("created");
    const m = first.body.data.membership;
    expect(m).toMatchObject({ status: "pending", group: { id: A.group._id.toString(), name: A.group.name }, rejectionReason: null, removedBy: null });
    expect(JSON.stringify(first.body)).not.toMatch(SECRET);
    expect(JSON.stringify(first.body)).not.toContain(A.group.code);
    const again = await join(A.group.code);
    expect(again.status).toBe(200);
    expect(again.body.data).toMatchObject({ outcome: "existing", membership: { id: m.id, status: "pending" } });
    expect(await Membership.countDocuments()).toBe(1);
    const [stored] = await rawMemberships();
    expect(String(stored?.teacherId)).toBe(A.teacher._id.toString());
    expect(String(stored?.studentId)).toBe(student._id.toString());
  });

  it("concurrent joins of the same pair never create a duplicate (unique index)", async () => {
    const results = await Promise.all(Array.from({ length: 10 }, () => join(A.group.code)));
    expect(results.filter((r) => r.status === 201)).toHaveLength(1);
    expect(results.filter((r) => r.status === 200)).toHaveLength(9);
    expect(new Set(results.map((r) => r.body.data.membership.id)).size).toBe(1);
    expect(await Membership.countDocuments()).toBe(1);
  });

  it("the unique (groupId, studentId) index rejects a second document at the database level", async () => {
    await pendingId();
    const [doc] = await rawMemberships();
    const copy = { ...doc, _id: new Types.ObjectId() };
    await expect(mongoose.connection.collection("memberships").insertOne(copy)).rejects.toMatchObject({ code: 11000 });
  });

  it("join body is strict: studentId, teacherId, status, groupId → unrecognized_key; nothing written", async () => {
    for (const key of ["studentId", "teacherId", "status", "groupId", "role"]) {
      const res = await h.post(JOIN, { groupCode: A.group.code, [key]: "approved" }, tokenS);
      expect(res.status, key).toBe(400);
      expect(res.body.error.details).toEqual([expect.objectContaining({ path: key, code: "unrecognized_key" })]);
    }
    expect(await Membership.countDocuments()).toBe(0);
  });

  it("invalid codes are generic; 10 failures per account per hour, then 429 (even for a valid code); the IP budget is shared with registration", async () => {
    const suspended = await teacherWithGroup("مجموعة معلم موقوف", "suspended");
    const bodies = new Set<string>();
    for (const code of ["abc", "ZZZZZZZZ", suspended.group.code]) {
      const res = await join(code);
      expect(res.status).toBe(400);
      bodies.add(JSON.stringify(res.body));
    }
    expect(bodies.size).toBe(1);
    for (let i = 0; i < 7; i++) await join("ZZZZZZZZ");
    const blocked = await join(A.group.code);
    expect(blocked.status).toBe(429);
    expect(await Membership.countDocuments()).toBe(0);
    // Same IP: a registration completion with a code is blocked by the shared IP budget too.
    const link = await requestStudentLink(h, "new@example.com");
    expect((await h.post(STUDENT_COMPLETE, studentBody(link, A.group.code))).status).toBe(429);
    h.advanceLimiters(HOUR);
    expect((await join(A.group.code)).status).toBe(201);
  });

  it("a student without the adult profile cannot join (409 STUDENT_PROFILE_MISSING); index guard → 503; nothing written", async () => {
    const bare = await createUser({ role: "student", status: "approved", phone: null });
    const bt = (await createSessionFor(h.sessions, bare._id)).token;
    const res = await join(A.group.code, bt);
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe("STUDENT_PROFILE_MISSING");
    const closed = studentHarness({
      memberships: {
        ensureIndexes: async () => {
          const { AppError } = await import("../src/utils/app-error.js");
          throw new AppError(503, "SERVICE_UNAVAILABLE", "Student features are not available yet");
        },
      },
    });
    const ct = (await createSessionFor(closed.sessions, student._id)).token;
    const unavailable = await closed.post(JOIN, { groupCode: A.group.code }, ct);
    expect(unavailable.status).toBe(503);
    expect(unavailable.body.error.code).toBe("SERVICE_UNAVAILABLE");
    expect(await Membership.countDocuments()).toBe(0);
  });

  it("registration repair path: an account whose membership was not created logs in and joins with the same code", async () => {
    const f = studentHarness({ studentStore: { ...createMongoStudentRegistrationStore(), insertPendingMembership: async () => Promise.reject(new Error("t")) } });
    const link = await requestStudentLink(f, "repair@example.com");
    expect((await f.post(STUDENT_COMPLETE, studentBody(link, A.group.code))).body.data.membershipStatus).toBe("not_created");
    const login = await h.post(LOGIN, { email: "repair@example.com", password: STUDENT_PASSWORD });
    const cookie = String((login.headers["set-cookie"] as unknown as string[])[0]).split(";")[0]?.split("=")[1] as string;
    expect((await h.get(MINE, cookie)).body.data.memberships).toEqual([]);
    const res = await join(A.group.code, cookie);
    expect(res.status).toBe(201);
    expect(res.body.data.membership.status).toBe("pending");
  });

  // ---------------------------------------------------------------- teacher queue
  it("teacher queue: own group only, name + masked email only, status filter, stable pagination; foreign group 404 identical to missing", async () => {
    for (let i = 0; i < 23; i++) {
      const s = await adultStudent(`طالب رقم ${"أبجدهوزحطيكلمنسعفصقرشتثخذضظغ"[i]} هنا`, `st${i}@example.com`);
      const t = (await createSessionFor(h.sessions, s._id)).token;
      h.clock.advance(1000);
      expect((await join(A.group.code, t)).status).toBe(201);
      if (i % 9 === 8) h.advanceLimiters(HOUR);
    }
    const p1 = await h.get(queue(A.group._id.toString()), tokenA);
    expect(p1.status).toBe(200);
    expect(p1.body.data.pagination).toEqual({ page: 1, pageSize: 20, total: 23, totalPages: 2 });
    const item = p1.body.data.memberships[0];
    expect(Object.keys(item).sort()).toEqual(["id", "rejectionReason", "removedBy", "requestedAt", "status", "statusChangedAt", "student"]);
    expect(Object.keys(item.student).sort()).toEqual(["accountStatus", "fullName", "maskedEmail"]); // P2-C adds accountStatus only
    expect(item.student.accountStatus).toBe("active");
    expect(item.student.maskedEmail).toBe("s***@example.com");
    expect(JSON.stringify(p1.body)).not.toMatch(SECRET);
    expect(JSON.stringify(p1.body)).not.toMatch(/st\d+@example\.com/);
    const p2 = await h.get(queue(A.group._id.toString(), "?page=2"), tokenA);
    expect(p2.body.data.memberships).toHaveLength(3);
    const ids = [...p1.body.data.memberships, ...p2.body.data.memberships].map((m: { id: string }) => m.id);
    expect(new Set(ids).size).toBe(23);
    expect((await h.get(queue(A.group._id.toString(), "?status=approved"), tokenA)).body.data.pagination.total).toBe(0);

    const B = await teacherWithGroup("مجموعة المعلم الثاني");
    const tokenB = (await createSessionFor(h.sessions, B.teacher._id)).token;
    const foreign = await h.get(queue(A.group._id.toString()), tokenB);
    const missing = await h.get(queue(new Types.ObjectId().toString()), tokenB);
    expect(foreign.status).toBe(404);
    expect(JSON.stringify(foreign.body)).toBe(JSON.stringify(missing.body));
    for (const bad of ["?status=all", "?page=0", "?pageSize=51", "?status=pending&status=approved", "?x=1"]) {
      expect((await h.get(queue(A.group._id.toString(), bad), tokenA)).status, bad).toBe(400);
    }
    expect((await h.get(queue("nope"), tokenA)).status).toBe(400);
  });

  // ---------------------------------------------------------------- decisions
  it("approve: 200; the student sees approved; repeated approval → 409 (current status); one notification from persisted data", async () => {
    const id = await pendingId();
    const res = await h.post(act(id, "approve"), {}, tokenA);
    expect(res.status).toBe(200);
    expect(res.body.data.membership).toMatchObject({ id, status: "approved", student: { fullName: "سارة أحمد علي", maskedEmail: "s***@example.com" } });
    const again = await h.post(act(id, "approve"), {}, tokenA);
    expect(again.status).toBe(409);
    expect(again.body.error).toMatchObject({ code: "MEMBERSHIP_STATUS_CONFLICT", details: { status: "approved" } });
    const mine = await h.get(MINE, tokenS);
    expect(mine.body.data.memberships).toEqual([expect.objectContaining({ id, status: "approved", reapplyAvailableAt: null })]);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ decision: "approved", reason: null });
    expect(String(events[0]?.studentId)).toBe(student._id.toString());
    const [doc] = await rawMemberships();
    expect(String(doc?.statusChangedBy)).toBe(A.teacher._id.toString());
    expect(doc?.history.map((e: { status: string }) => e.status)).toEqual(["pending", "approved"]);
  });

  it("concurrency: approve vs reject vs approve → exactly one transition and one notification; the losers get 409", async () => {
    const id = await pendingId();
    const results = await Promise.all([
      h.post(act(id, "approve"), {}, tokenA),
      h.post(act(id, "reject"), { reason: "المجموعة مكتملة" }, tokenA),
      h.post(act(id, "approve"), {}, tokenA),
      h.post(act(id, "reject"), {}, tokenA),
    ]);
    expect(results.filter((r) => r.status === 200)).toHaveLength(1);
    expect(results.filter((r) => r.status === 409)).toHaveLength(3);
    expect(events).toHaveLength(1);
    const [doc] = await rawMemberships();
    expect(doc?.history).toHaveLength(2);
  });

  it("another teacher can neither see nor decide a membership of A's group (404, unchanged, no notification)", async () => {
    const id = await pendingId();
    const B = await teacherWithGroup("مجموعة المعلم الثاني");
    const tokenB = (await createSessionFor(h.sessions, B.teacher._id)).token;
    for (const action of ["approve", "reject", "remove"] as const) {
      const res = await h.post(act(id, action), {}, tokenB);
      expect(res.status).toBe(404);
      expect(res.body.error.code).toBe("NOT_FOUND");
    }
    expect((await h.post(act(new Types.ObjectId().toString(), "approve"), {}, tokenA)).status).toBe(404);
    expect((await Membership.findById(id).lean())?.status).toBe("pending");
    expect(events).toHaveLength(0);
  });

  it("reject: optional Arabic reason (≤ 500, plain text) shown to the student; invalid reasons 400 without any change", async () => {
    const id = await pendingId();
    for (const reason of ["Not arabic", "ب".repeat(501), "سبب\u0007", "", 5]) {
      const res = await h.post(act(id, "reject"), { reason }, tokenA);
      expect(res.status, String(reason)).toBe(400);
    }
    expect((await h.post(act(id, "reject"), { reason: "x", status: "approved" }, tokenA)).status).toBe(400);
    expect(events).toHaveLength(0);
    const res = await h.post(act(id, "reject"), { reason: "  المجموعة مكتملة حاليًا  " }, tokenA);
    expect(res.status).toBe(200);
    expect(res.body.data.membership).toMatchObject({ status: "rejected", rejectionReason: "المجموعة مكتملة حاليًا" });
    const mine = (await h.get(MINE, tokenS)).body.data.memberships[0];
    expect(mine).toMatchObject({ status: "rejected", rejectionReason: "المجموعة مكتملة حاليًا" });
    expect(Date.parse(mine.reapplyAvailableAt) - Date.parse(mine.statusChangedAt)).toBe(DAY);
    expect(events).toEqual([expect.objectContaining({ decision: "rejected", reason: "المجموعة مكتملة حاليًا" })]);
    const other = await adultStudent("طالب آخر هنا", "o@example.com");
    const ot = (await createSessionFor(h.sessions, other._id)).token;
    const id2 = await pendingId(A.group.code, ot);
    expect((await h.post(act(id2, "reject"), {}, tokenA)).body.data.membership.rejectionReason).toBeNull();
  });

  it("re-application after rejection: before 24 h → 409 TOO_EARLY; after → the SAME document back to pending (teacher approval needed again)", async () => {
    const id = await pendingId();
    await h.post(act(id, "reject"), { reason: "حاول لاحقًا" }, tokenA);
    h.clock.advance(23 * HOUR);
    const early = await join(A.group.code);
    expect(early.status).toBe(409);
    expect(early.body.error.code).toBe("MEMBERSHIP_REAPPLICATION_TOO_EARLY");
    expect(early.body.error.details.retryAfterSeconds).toBe(3600);
    h.clock.advance(HOUR);
    const again = await join(A.group.code);
    expect(again.status).toBe(200);
    expect(again.body.data).toMatchObject({ outcome: "reapplied", membership: { id, status: "pending", rejectionReason: null } });
    const [doc] = await rawMemberships();
    expect(await Membership.countDocuments()).toBe(1);
    expect(doc).toMatchObject({ requestCount: 2, status: "pending" });
    expect(doc?.history.map((e: { status: string; reason?: string }) => [e.status, e.reason ?? null])).toEqual([
      ["pending", null],
      ["rejected", "حاول لاحقًا"],
      ["pending", null],
    ]);
    // Concurrent re-requests after a second rejection: one update, no duplicate.
    await h.post(act(id, "reject"), {}, tokenA);
    h.clock.advance(DAY);
    const races = await Promise.all(Array.from({ length: 5 }, () => join(A.group.code)));
    expect(races.every((r) => r.status === 200)).toBe(true);
    expect((await Membership.findById(id).lean())?.requestCount).toBe(3);
  });

  it("teacher removal revokes access and never allows automatic rejoining; removing a pending one is 409", async () => {
    const id = await pendingId();
    expect((await h.post(act(id, "remove"), {}, tokenA)).status).toBe(409);
    await h.post(act(id, "approve"), {}, tokenA);
    const removed = await h.post(act(id, "remove"), {}, tokenA);
    expect(removed.status).toBe(200);
    expect(removed.body.data.membership).toMatchObject({ status: "removed", removedBy: "teacher" });
    const mine = (await h.get(MINE, tokenS)).body.data.memberships[0];
    expect(mine).toMatchObject({ status: "removed", removedBy: "teacher", reapplyAvailableAt: null });
    h.clock.advance(30 * DAY);
    const rejoin = await join(A.group.code, (await createSessionFor(h.sessions, student._id)).token); // the old session expired meanwhile
    expect(rejoin.status).toBe(409);
    expect(rejoin.body.error.code).toBe("MEMBERSHIP_REJOIN_NOT_ALLOWED");
    expect(events.map((e) => e.decision)).toEqual(["approved"]); // no email for removal
  });

  it("student leave: only an approved membership; immediate; group-specific; a new request after 24 h is pending again (safe default)", async () => {
    const G2 = await groupOf(A.teacher._id, "الفيزياء للصف العاشر");
    const id1 = await pendingId();
    const id2 = await pendingId(G2.code);
    expect((await h.post(leave(id1), {}, tokenS)).status).toBe(409); // pending cannot be "left"
    await h.post(act(id1, "approve"), {}, tokenA);
    await h.post(act(id2, "approve"), {}, tokenA);
    const left = await h.post(leave(id1), {}, tokenS);
    expect(left.status).toBe(200);
    expect(left.body.data.membership).toMatchObject({ id: id1, status: "removed", removedBy: "student" });
    expect((await h.post(leave(id1), {}, tokenS)).body.error).toMatchObject({ code: "MEMBERSHIP_STATUS_CONFLICT", details: { status: "removed" } });
    const statuses = Object.fromEntries((await h.get(MINE, tokenS)).body.data.memberships.map((m: { id: string; status: string }) => [m.id, m.status]));
    expect(statuses).toEqual({ [id1]: "removed", [id2]: "approved" });
    // Another student's membership cannot be left by this one.
    const other = await adultStudent("طالب آخر هنا", "o@example.com");
    const ot = (await createSessionFor(h.sessions, other._id)).token;
    const foreign = await h.post(leave(id2), {}, ot);
    expect(foreign.status).toBe(404);
    expect((await h.get(MINE, ot)).body.data.memberships).toEqual([]);
    // Rejoin after leaving: not before 24 h, then pending — never approved automatically.
    expect((await join(A.group.code)).body.error.code).toBe("MEMBERSHIP_REAPPLICATION_TOO_EARLY");
    h.clock.advance(DAY);
    const back = await join(A.group.code);
    expect(back.body.data.membership).toMatchObject({ id: id1, status: "pending", removedBy: null });
  });

  it("concurrency: student leave vs teacher removal → exactly one wins", async () => {
    const id = await pendingId();
    await h.post(act(id, "approve"), {}, tokenA);
    const [a, b] = await Promise.all([h.post(leave(id), {}, tokenS), h.post(act(id, "remove"), {}, tokenA)]);
    expect([a.status, b.status].sort()).toEqual([200, 409]);
    const doc = await Membership.findById(id).lean();
    expect(doc?.status).toBe("removed");
    expect(doc?.removedBy).toBe(a.status === 200 ? "student" : "teacher");
  });

  it("concurrency: approval vs removal of a pending membership → approval wins, removal sees 409 or acts after it consistently", async () => {
    const id = await pendingId();
    const [approve, remove] = await Promise.all([h.post(act(id, "approve"), {}, tokenA), h.post(act(id, "remove"), {}, tokenA)]);
    expect(approve.status).toBe(200);
    const doc = await Membership.findById(id).lean();
    expect(doc?.status).toBe(remove.status === 200 ? "removed" : "approved");
  });

  it("student isolation and multiple groups: another student's list is empty; approval of group A grants nothing in group B", async () => {
    const B = await teacherWithGroup("مجموعة المعلم الثاني");
    const tokenB = (await createSessionFor(h.sessions, B.teacher._id)).token;
    const idA = await pendingId();
    const idB = await pendingId(B.group.code);
    await h.post(act(idA, "approve"), {}, tokenA);
    const mine = (await h.get(MINE, tokenS)).body.data.memberships;
    expect(Object.fromEntries(mine.map((m: { group: { name: string }; status: string }) => [m.group.name, m.status]))).toEqual({
      [A.group.name]: "approved",
      [B.group.name]: "pending",
    });
    expect((await h.get(queue(B.group._id.toString(), "?status=approved"), tokenB)).body.data.pagination.total).toBe(0);
    expect((await h.get(`${MINE}?status=approved`, tokenS)).body.data.memberships.map((m: { id: string }) => m.id)).toEqual([idA]);
    expect(idB).not.toBe(idA);
  });

  // ---------------------------------------------------------------- failures and notifications
  it("a failed database update answers 500, changes nothing and notifies nobody", async () => {
    const id = await pendingId();
    vi.spyOn(Membership, "findOneAndUpdate").mockRejectedValueOnce(new Error("connection lost"));
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const res = await h.post(act(id, "approve"), {}, tokenA);
    expect(res.status).toBe(500);
    expect(res.body.error).toEqual({ code: "INTERNAL_SERVER_ERROR", message: "An unexpected error occurred" });
    expect((await Membership.findById(id).lean())?.status).toBe("pending");
    expect(events).toHaveLength(0);
  });

  it("a failing notifier never undoes the decision: 200, logged by ids only", async () => {
    const logs = captureLogs();
    const f = studentHarness({ memberships: { notify: async () => Promise.reject(new Error("smtp down")) } });
    const ft = (await createSessionFor(f.sessions, A.teacher._id)).token;
    const fs = (await createSessionFor(f.sessions, student._id)).token;
    const id = (await f.post(JOIN, { groupCode: A.group.code }, fs)).body.data.membership.id as string;
    const res = await f.post(act(id, "approve"), {}, ft);
    expect(res.status).toBe(200);
    expect((await Membership.findById(id).lean())?.status).toBe("approved");
    const line = logs.lines().find((l) => l.startsWith("memberships.notification_failed"));
    expect(line).toMatch(/^memberships\.notification_failed membershipId=[0-9a-f]{24} decision=approved error=Error$/);
    expect(logs.all()).not.toContain("sara@example.com");
  });

  it("rate limits: 30 student writes per hour; 60 teacher decisions per minute", async () => {
    for (let i = 0; i < 30; i++) await join(A.group.code);
    expect((await join(A.group.code)).status).toBe(429);
    const id = (await Membership.findOne().lean())?._id.toString() as string;
    for (let i = 0; i < 60; i++) await h.post(act(id, i === 0 ? "approve" : "remove"), {}, tokenA);
    const limited = await h.post(act(id, "remove"), {}, tokenA);
    expect(limited.status).toBe(429);
    // Group creation keeps its own budget.
    expect((await h.post("/api/v1/teacher/groups", { name: "مجموعة جديدة" }, tokenA)).status).toBe(201);
  });
});

// ==================================================================================================================== P2-C
/**
 * Sprint 4.5 P2-C - `accountStatus` in every teacher view of a membership (04 section R, 07 section 8, R-44, A-7, T-P2-17). The teacher
 * learns active / inactive only; the student lookup is one batch for a page and is limited to student records (owner decision).
 */
describe.skipIf(!reachable)("P2-C teacher membership accountStatus on alnajah_test", () => {
  let h: StudentHarness;
  let A: Awaited<ReturnType<typeof teacherWithGroup>>;
  let tokenA: string;
  const users = () => mongoose.connection.collection("users");
  // The masked email keeps only its domain (Sprint 3), so the clear local part is what must never appear.
  const PRIVATE = /suspended|statusReason|statusChangedBy|"role"|schemaVersion|passwordHash|acct[0-9]+-|ageAssurance|"phone"/;

  beforeAll(async () => {
    await connectTestDatabase();
    await Promise.all([User.init(), TeacherProfile.init(), Session.init(), PendingRegistration.init(), Group.init(), StudentProfile.init(), Membership.init()]);
  });
  beforeEach(async () => {
    await clearCollections();
    await Promise.all([Group.createIndexes(), StudentProfile.createIndexes(), Membership.createIndexes()]);
    h = studentHarness();
    A = await teacherWithGroup("الرياضيات للصف العاشر");
    tokenA = (await createSessionFor(h.sessions, A.teacher._id)).token;
  });
  afterEach(() => vi.restoreAllMocks());
  afterAll(async () => {
    await clearCollections();
    await disconnectTestDatabase();
  });

  let n = 0;
  /** An approved adult student with a pending request in A's group; returns the student and the membership id. */
  async function requester(name = "طالب للاختبار") {
    n += 1;
    const s = await adultStudent(`${name} ${"أبجدهوزحطيكلمنسعفصقرشت"[n % 22]}`, `acct${n}-${Date.now()}@example.com`);
    const t = (await createSessionFor(h.sessions, s._id)).token;
    h.advanceLimiters(HOUR);
    const res = await h.post(JOIN, { groupCode: A.group.code }, t);
    expect(res.status).toBe(201);
    return { student: s, membershipId: res.body.data.membership.id as string };
  }
  const list = (query = "") => h.get(queue(A.group._id.toString(), query), tokenA);
  const statusOf = (body: { data: { memberships: Array<{ id: string; student: { accountStatus: string } }> } }, id: string) =>
    body.data.memberships.find((m) => m.id === id)?.student.accountStatus;

  it("approved is active; suspended, rejected and any other status are inactive; the real status is never shown", async () => {
    const active = await requester();
    const suspended = await requester();
    const rejected = await requester();
    const pending = await requester();
    await users().updateOne({ _id: suspended.student._id }, { $set: { status: "suspended" } });
    await users().updateOne({ _id: rejected.student._id }, { $set: { status: "rejected" } });
    await users().updateOne({ _id: pending.student._id }, { $set: { status: "pending_verification" } });
    const res = await list();
    expect(res.status).toBe(200);
    expect(statusOf(res.body, active.membershipId)).toBe("active");
    expect(statusOf(res.body, suspended.membershipId)).toBe("inactive");
    expect(statusOf(res.body, rejected.membershipId)).toBe("inactive");
    expect(statusOf(res.body, pending.membershipId)).toBe("inactive");
    for (const m of res.body.data.memberships) {
      expect(Object.keys(m.student).sort()).toEqual(["accountStatus", "fullName", "maskedEmail"]);
      expect(["active", "inactive"]).toContain(m.student.accountStatus);
    }
    expect(JSON.stringify(res.body)).not.toMatch(PRIVATE);
  });

  it("a missing student, a record of another role and a legacy record are inactive with no detail, and are reported internally by ids only", async () => {
    const missing = await requester();
    const otherRole = await requester();
    const legacy = await requester();
    const fine = await requester();
    await users().deleteOne({ _id: missing.student._id });
    await users().updateOne({ _id: otherRole.student._id }, { $set: { role: "teacher" } }); // still "approved": must NOT count as active
    await users().updateOne({ _id: legacy.student._id }, { $set: { schemaVersion: 0 } });
    const logs = captureLogs();
    const res = await list();
    for (const odd of [missing, otherRole, legacy]) {
      const row = res.body.data.memberships.find((m: { id: string }) => m.id === odd.membershipId);
      expect(row.student).toEqual({ fullName: "", maskedEmail: row.student.maskedEmail, accountStatus: "inactive" });
      expect(logs.lines().join("\n")).toContain(`memberships.integrity.missing_student membershipId=${odd.membershipId} groupId=${A.group._id.toString()}`);
    }
    expect(statusOf(res.body, fine.membershipId)).toBe("active");
    expect(logs.lines().filter((l) => l.startsWith("memberships.integrity.missing_student"))).toHaveLength(3);
    expect(logs.all()).not.toMatch(/@example\.com|طالب للاختبار/);
    // Nothing tells the teacher that a record is missing.
    expect(JSON.stringify(res.body)).not.toMatch(/missing|integrity|deleted|orphan/i);
  });

  it("the field is in all four teacher answers: list, approve, reject and remove", async () => {
    const a = await requester();
    const r = await requester();
    await users().updateOne({ _id: r.student._id }, { $set: { status: "suspended" } });
    const approved = await h.post(act(a.membershipId, "approve"), {}, tokenA);
    expect(approved.status).toBe(200);
    expect(approved.body.data.membership.student.accountStatus).toBe("active");
    const rejectedRes = await h.post(act(r.membershipId, "reject"), { reason: "لا توجد مقاعد مناسبة الآن" }, tokenA);
    expect(rejectedRes.status).toBe(200);
    expect(rejectedRes.body.data.membership.student.accountStatus).toBe("inactive");
    const removed = await h.post(act(a.membershipId, "remove"), {}, tokenA);
    expect(removed.status).toBe(200);
    expect(removed.body.data.membership.student.accountStatus).toBe("active");
    for (const body of [approved.body, rejectedRes.body, removed.body]) {
      expect(Object.keys(body.data.membership.student).sort()).toEqual(["accountStatus", "fullName", "maskedEmail"]);
      expect(JSON.stringify(body)).not.toMatch(PRIVATE);
    }
    const listed = await list("?status=removed");
    expect(listed.body.data.memberships[0].student.accountStatus).toBe("active");
  });

  it("D-P2-4: decisions about a suspended student work as before: approving reserves a seat, removing frees it; the answer only says inactive", async () => {
    const s = await requester();
    await users().updateOne({ _id: s.student._id }, { $set: { status: "suspended" } });
    const seats = async () => ((await Group.findById(A.group._id).lean())?.seats ?? []).length;
    expect(await seats()).toBe(0);
    const approved = await h.post(act(s.membershipId, "approve"), {}, tokenA);
    expect([approved.status, approved.body.data.membership.status, approved.body.data.membership.student.accountStatus]).toEqual([200, "approved", "inactive"]);
    expect(await seats()).toBe(1);
    expect((await list("?status=approved")).body.data.capacity).toEqual({ approved: 1, max: 200 });
    const removed = await h.post(act(s.membershipId, "remove"), {}, tokenA);
    expect([removed.status, removed.body.data.membership.status]).toEqual([200, "removed"]);
    expect(await seats()).toBe(0);
    expect((await h.post(act(s.membershipId, "remove"), {}, tokenA)).status).toBe(409);
  });

  it("a decision on a membership whose student record is missing still answers inactive and is reported by ids", async () => {
    const s = await requester();
    await users().deleteOne({ _id: s.student._id });
    const logs = captureLogs();
    const res = await h.post(act(s.membershipId, "reject"), {}, tokenA);
    expect(res.status).toBe(200);
    expect(res.body.data.membership.student).toMatchObject({ fullName: "", accountStatus: "inactive" });
    expect(logs.lines().join("\n")).toContain(`memberships.integrity.missing_student membershipId=${s.membershipId}`);
  });

  it("T-P2-17: one batch lookup of students per page: the number of queries is the same for 2 and for 14 memberships", async () => {
    const count = async () => {
      const ops: string[] = [];
      mongoose.set("debug", (collection: string, method: string) => void ops.push(`${collection}.${method}`));
      try {
        expect((await list()).status).toBe(200);
      } finally {
        mongoose.set("debug", false);
      }
      return ops;
    };
    for (let i = 0; i < 2; i += 1) await requester();
    const small = await count();
    for (let i = 0; i < 12; i += 1) await requester();
    const large = await count();
    expect(large.length).toBe(small.length);
    expect(large.filter((op) => op === "users.find")).toHaveLength(1);
    expect(large.filter((op) => op === "users.findOne")).toEqual(small.filter((op) => op === "users.findOne")); // the session check only
  });
});
