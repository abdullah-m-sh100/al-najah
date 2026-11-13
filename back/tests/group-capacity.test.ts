import mongoose, { Types } from "mongoose";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { PendingRegistration, Session, StudentProfile, TeacherProfile, User } from "../src/modules/auth/models/index.js";
import { Group } from "../src/modules/groups/models/group.model.js";
import { createGroupSeats } from "../src/modules/memberships/group-seats.js";
import { GROUP_MAX_APPROVED, SEAT_RESERVATION_GRACE_MS } from "../src/modules/memberships/membership.constants.js";
import type { MembershipDecisionEvent } from "../src/modules/memberships/memberships.service.js";
import { Membership } from "../src/modules/memberships/models/membership.model.js";
import { createSessionFor, DAY } from "./helpers/auth-fixtures.js";
import { captureLogs } from "./helpers/auth-api.js";
import { adultStudent, studentHarness, teacherWithGroup, type StudentHarness } from "./helpers/student-fixtures.js";
import { clearCollections, connectTestDatabase, disconnectTestDatabase, isTestDatabaseReachable } from "./helpers/test-db.js";

/**
 * S3-GROUP-CAPACITY-200 — at most 200 APPROVED memberships per group (contract §P.8, G-D-10). Writes on alnajah_test only.
 */

const reachable = await isTestDatabaseReachable();
const act = (id: string, action: "approve" | "reject" | "remove") => `/api/v1/teacher/memberships/${id}/${action}`;
const queue = (groupId: string, query = "") => `/api/v1/teacher/groups/${groupId}/memberships${query}`;

describe("capacity constants", () => {
  it("is 200 approved students per group; stale seats need a grace period of minutes", () => {
    expect(GROUP_MAX_APPROVED).toBe(200);
    expect(SEAT_RESERVATION_GRACE_MS).toBeGreaterThanOrEqual(60_000);
  });
});

describe.skipIf(!reachable)("group capacity on alnajah_test", () => {
  let h: StudentHarness;
  let events: MembershipDecisionEvent[];
  let A: Awaited<ReturnType<typeof teacherWithGroup>>;
  let tokenA: string;

  beforeAll(async () => {
    await connectTestDatabase();
    await Promise.all([User.init(), TeacherProfile.init(), Session.init(), PendingRegistration.init(), Group.init(), StudentProfile.init(), Membership.init()]);
  });
  beforeEach(async () => {
    await clearCollections();
    await Promise.all([Group.createIndexes(), StudentProfile.createIndexes(), Membership.createIndexes()]);
    events = [];
    h = studentHarness({ memberships: { notify: async (event) => void events.push(event) } });
    A = await teacherWithGroup("مجموعة كبيرة");
    tokenA = (await createSessionFor(h.sessions, A.teacher._id)).token;
  });
  afterEach(() => vi.restoreAllMocks());
  afterAll(async () => {
    await clearCollections();
    await disconnectTestDatabase();
  });

  /** `n` memberships of fresh students in `status`; approved ones get their seat, exactly as the API would leave them. */
  async function fill(n: number, status: "approved" | "pending" | "rejected" | "removed", groupId = A.group._id, teacherId = A.teacher._id) {
    const at = h.clock.now();
    const users = Array.from({ length: n }, (_, i) => ({
      _id: new Types.ObjectId(),
      fullName: `طالب رقم ${i} هنا`,
      email: `${status}-${i}-${new Types.ObjectId().toString()}@example.com`,
      phone: null,
      passwordHash: "x",
      passwordChangedAt: at,
      role: "student",
      status: "approved",
      schemaVersion: 1,
      createdAt: at,
      updatedAt: at,
    }));
    await mongoose.connection.collection("users").insertMany(users);
    const memberships = users.map((u) => ({
      _id: new Types.ObjectId(),
      groupId,
      studentId: u._id,
      teacherId,
      status,
      removedBy: status === "removed" ? "student" : null,
      requestedAt: at,
      statusChangedAt: at,
      statusChangedBy: u._id,
      rejectionReason: null,
      requestCount: 1,
      history: [],
      schemaVersion: 1,
      createdAt: at,
      updatedAt: at,
    }));
    await mongoose.connection.collection("memberships").insertMany(memberships);
    if (status === "approved") {
      await Group.updateOne({ _id: groupId }, { $push: { seats: { $each: memberships.map((m) => ({ membershipId: m._id, reservedAt: at })) } } });
    }
    return memberships.map((m) => m._id.toString());
  }
  const approvedCount = (groupId = A.group._id) => Membership.countDocuments({ groupId, status: "approved" });
  const seatCount = async (groupId = A.group._id) => ((await Group.findById(groupId).lean())?.seats ?? []).length;

  it("the 201st approval is refused with 409 GROUP_CAPACITY_REACHED; the membership stays pending; no notification", async () => {
    await fill(200, "approved");
    const [extra] = await fill(1, "pending");
    const res = await h.post(act(extra as string, "approve"), {}, tokenA);
    expect(res.status).toBe(409);
    expect(res.body.error).toEqual({ code: "GROUP_CAPACITY_REACHED", message: "The group already has the maximum number of approved students", details: { max: 200 } });
    expect((await Membership.findById(extra).lean())?.status).toBe("pending");
    expect(await approvedCount()).toBe(200);
    expect(await seatCount()).toBe(200);
    expect(events).toHaveLength(0);
  });

  it("pending, rejected and removed memberships do not count", async () => {
    await fill(199, "approved");
    await fill(30, "pending");
    await fill(30, "rejected");
    await fill(30, "removed");
    const [one, two] = await fill(2, "pending");
    expect((await h.post(act(one as string, "approve"), {}, tokenA)).status).toBe(200);
    expect((await h.post(act(two as string, "approve"), {}, tokenA)).body.error.code).toBe("GROUP_CAPACITY_REACHED");
    expect(await approvedCount()).toBe(200);
  });

  it("concurrency: 195 approved + 20 simultaneous approvals → exactly 5 succeed, never more than 200", async () => {
    await fill(195, "approved");
    const pending = await fill(20, "pending");
    const results = await Promise.all(pending.map((id) => h.post(act(id, "approve"), {}, tokenA)));
    expect(results.filter((r) => r.status === 200)).toHaveLength(5);
    expect(results.filter((r) => r.status === 409 && r.body.error.code === "GROUP_CAPACITY_REACHED")).toHaveLength(15);
    expect(await approvedCount()).toBe(200);
    expect(await seatCount()).toBe(200);
    expect(events).toHaveLength(5);
  });

  it("concurrency: approving the SAME membership many times uses one seat", async () => {
    const [id] = await fill(1, "pending");
    const results = await Promise.all(Array.from({ length: 8 }, () => h.post(act(id as string, "approve"), {}, tokenA)));
    expect(results.filter((r) => r.status === 200)).toHaveLength(1);
    expect(await seatCount()).toBe(1);
    expect(await approvedCount()).toBe(1);
  });

  it("capacity is per group: a full group does not affect another group of the same teacher", async () => {
    await fill(200, "approved");
    const other = await Group.create({ teacherId: A.teacher._id, name: "مجموعة أخرى", description: null, code: "ABCDEFGH" });
    const [id] = await fill(1, "pending", other._id);
    expect((await h.post(act(id as string, "approve"), {}, tokenA)).status).toBe(200);
  });

  it("a student leaving releases the seat at once; the next approval fits", async () => {
    await fill(199, "approved");
    const student = await adultStudent("سارة أحمد علي", "sara@example.com");
    const st = (await createSessionFor(h.sessions, student._id)).token;
    const mine = (await h.post("/api/v1/student/memberships", { groupCode: A.group.code }, st)).body.data.membership.id as string;
    expect((await h.post(act(mine, "approve"), {}, tokenA)).status).toBe(200);
    const [waiting] = await fill(1, "pending");
    expect((await h.post(act(waiting as string, "approve"), {}, tokenA)).body.error.code).toBe("GROUP_CAPACITY_REACHED");
    expect((await h.post(`/api/v1/student/memberships/${mine}/leave`, {}, st)).status).toBe(200);
    expect(await seatCount()).toBe(199);
    expect((await h.post(act(waiting as string, "approve"), {}, tokenA)).status).toBe(200);
    expect(await approvedCount()).toBe(200);
  });

  it("a teacher removal releases the seat at once", async () => {
    const ids = await fill(200, "approved");
    const [waiting] = await fill(1, "pending");
    expect((await h.post(act(ids[0] as string, "remove"), {}, tokenA)).status).toBe(200);
    expect(await seatCount()).toBe(199);
    expect((await h.post(act(waiting as string, "approve"), {}, tokenA)).status).toBe(200);
  });

  it("failure recovery: the approval update fails after the seat was reserved → 500, the seat is compensated, nothing approved", async () => {
    await fill(199, "approved");
    const [id] = await fill(1, "pending");
    vi.spyOn(Membership, "findOneAndUpdate").mockRejectedValueOnce(new Error("connection lost"));
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    expect((await h.post(act(id as string, "approve"), {}, tokenA)).status).toBe(500);
    expect(await seatCount()).toBe(199);
    expect((await Membership.findById(id).lean())?.status).toBe("pending");
    expect((await h.post(act(id as string, "approve"), {}, tokenA)).status).toBe(200); // the retry fits
  });

  it("failure recovery: compensation itself fails → a stale seat (stricter, never higher); reclaimed after the grace period", async () => {
    const logs = captureLogs();
    await fill(199, "approved");
    const [first, second] = await fill(2, "pending");
    vi.spyOn(Membership, "findOneAndUpdate").mockRejectedValueOnce(new Error("connection lost"));
    const original = Group.updateOne.bind(Group);
    vi.spyOn(Group, "updateOne").mockImplementation(((filter: never, update: Record<string, unknown>, ...rest: never[]) =>
      "$pull" in update ? Promise.reject(new Error("pull failed")) : original(filter, update as never, ...rest)) as never);
    expect((await h.post(act(first as string, "approve"), {}, tokenA)).status).toBe(500);
    vi.mocked(Group.updateOne).mockRestore();
    expect(await seatCount()).toBe(200); // the stale seat
    expect(logs.lines().some((l) => /^memberships\.seat_release_failed groupId=[0-9a-f]{24} membershipId=[0-9a-f]{24} reason=compensation error=Error$/.test(l))).toBe(true);
    // Within the grace period the group counts as full: stricter, never exceeding 200.
    expect((await h.post(act(second as string, "approve"), {}, tokenA)).body.error.code).toBe("GROUP_CAPACITY_REACHED");
    expect(await approvedCount()).toBe(199);
    // After the grace period the stale seat is reclaimed on the next attempt.
    h.clock.advance(SEAT_RESERVATION_GRACE_MS + 1000);
    const late = (await createSessionFor(h.sessions, A.teacher._id)).token;
    expect((await h.post(act(second as string, "approve"), {}, late)).status).toBe(200);
    expect(await approvedCount()).toBe(200);
    expect(await seatCount()).toBe(200);
  });

  it("failure recovery: releasing after a departure fails → stale seat, reclaimed after the grace period; approved seats are never reclaimed", async () => {
    const ids = await fill(200, "approved");
    const [waiting] = await fill(1, "pending");
    const spy = vi.spyOn(Group, "updateOne").mockRejectedValueOnce(new Error("pull failed"));
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    expect((await h.post(act(ids[0] as string, "remove"), {}, tokenA)).status).toBe(200); // the removal stands
    spy.mockRestore();
    expect(await seatCount()).toBe(200);
    h.clock.advance(SEAT_RESERVATION_GRACE_MS + 1000);
    const reclaimed = await createGroupSeats().reclaimStale(A.group._id, h.clock.now());
    expect(reclaimed).toBe(1); // only the removed one; the 199 approved seats are old too but kept
    expect(await seatCount()).toBe(199);
    const t = (await createSessionFor(h.sessions, A.teacher._id)).token;
    expect((await h.post(act(waiting as string, "approve"), {}, t)).status).toBe(200);
  });

  it("a seat refreshed by a new approval is never reclaimed as stale", async () => {
    const [id] = await fill(1, "pending");
    const seats = createGroupSeats();
    const old = new Date(h.clock.now().getTime() - 2 * SEAT_RESERVATION_GRACE_MS);
    await seats.reserve(A.group._id, A.teacher._id, new Types.ObjectId(id), old); // a stale reservation
    await seats.reserve(A.group._id, A.teacher._id, new Types.ObjectId(id), h.clock.now()); // refreshed
    expect(await seats.reclaimStale(A.group._id, h.clock.now())).toBe(0);
    expect(await seatCount()).toBe(1);
  });

  it("race: a refresh landing between the reclaim's read and its pull keeps the seat (the pull is conditional on reservedAt)", async () => {
    const [id] = await fill(1, "pending");
    const seats = createGroupSeats();
    const mid = new Types.ObjectId(id);
    await seats.reserve(A.group._id, A.teacher._id, mid, new Date(h.clock.now().getTime() - 2 * SEAT_RESERVATION_GRACE_MS));
    const original = Membership.find.bind(Membership);
    vi.spyOn(Membership, "find").mockImplementationOnce(((...args: Parameters<typeof Membership.find>) => {
      // The reclaim has read the old seat; a new approval of the same membership refreshes it right now.
      return { select: () => ({ lean: async () => {
        await seats.reserve(A.group._id, A.teacher._id, mid, h.clock.now());
        return original(...args).select("_id").lean();
      } }) };
    }) as never);
    expect(await seats.reclaimStale(A.group._id, h.clock.now())).toBe(0);
    expect(await seatCount()).toBe(1);
  });

  it("the teacher queue reports the real approved count out of 200; seats never leave the server", async () => {
    await fill(37, "approved");
    await fill(5, "pending");
    const res = await h.get(queue(A.group._id.toString()), tokenA);
    expect(res.body.data.capacity).toEqual({ approved: 37, max: 200 });
    expect(JSON.stringify(res.body)).not.toMatch(/seats|reservedAt/);
    const group = await h.get(`/api/v1/teacher/groups/${A.group._id.toString()}`, tokenA);
    expect(Object.keys(group.body.data.group).sort()).toEqual(["code", "createdAt", "description", "id", "name", "updatedAt"]);
    const list = await h.get("/api/v1/teacher/groups", tokenA);
    expect(JSON.stringify(list.body)).not.toMatch(/seats|reservedAt/);
  });

  it("a rejected student whose re-request is approved later takes a seat again (and a full group refuses it)", async () => {
    const student = await adultStudent("عمر خالد يوسف", "omar@example.com");
    const st = (await createSessionFor(h.sessions, student._id)).token;
    const id = (await h.post("/api/v1/student/memberships", { groupCode: A.group.code }, st)).body.data.membership.id as string;
    await h.post(act(id, "reject"), {}, tokenA);
    await fill(200, "approved");
    h.clock.advance(DAY);
    const st2 = (await createSessionFor(h.sessions, student._id)).token;
    const t2 = (await createSessionFor(h.sessions, A.teacher._id)).token;
    expect((await h.post("/api/v1/student/memberships", { groupCode: A.group.code }, st2)).body.data.outcome).toBe("reapplied");
    expect((await h.post(act(id, "approve"), {}, t2)).body.error.code).toBe("GROUP_CAPACITY_REACHED");
  });

  it("existing groups without a seats field work (no migration needed)", async () => {
    await Group.collection.updateOne({ _id: A.group._id }, { $unset: { seats: "" } });
    const [id] = await fill(1, "pending");
    expect((await h.post(act(id as string, "approve"), {}, tokenA)).status).toBe(200);
    expect(await seatCount()).toBe(1);
  });
});
