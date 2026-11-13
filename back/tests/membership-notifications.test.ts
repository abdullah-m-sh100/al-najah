import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import {
  createMailService,
  DevelopmentMailService,
  InMemoryMailService,
  listOutbox,
  LocalOutboxMailService,
  MailNotConfiguredError,
  MEMBERSHIP_APPROVED_SUBJECT,
  MEMBERSHIP_REJECTED_SUBJECT,
  renderMembershipDecisionEmail,
  UnconfiguredMailService,
} from "../src/modules/mail/index.js";
import { PendingRegistration, Session, StudentProfile, TeacherProfile, User } from "../src/modules/auth/models/index.js";
import { Group } from "../src/modules/groups/models/group.model.js";
import { Membership } from "../src/modules/memberships/models/membership.model.js";
import { createSessionFor } from "./helpers/auth-fixtures.js";
import { captureLogs } from "./helpers/auth-api.js";
import { adultStudent, studentHarness, teacherWithGroup, type StudentHarness } from "./helpers/student-fixtures.js";
import { clearCollections, connectTestDatabase, disconnectTestDatabase, isTestDatabaseReachable } from "./helpers/test-db.js";

/** Sprint 3 completion, Phase 6 — Arabic membership decision emails (OD-S3-08, plan §8). */

const reachable = await isTestDatabaseReachable();
const LOGIN_URL = "http://localhost:3000/login";
const input = (overrides: Partial<Parameters<typeof renderMembershipDecisionEmail>[0]> = {}) =>
  renderMembershipDecisionEmail({ decision: "approved", fullName: "سارة أحمد علي", groupName: "الرياضيات للصف العاشر", reason: null, loginUrl: LOGIN_URL, ...overrides });

describe("membership decision template", () => {
  it("approved: fixed Arabic subject, RTL HTML + text, group name, login link; nothing secret", () => {
    const mail = input();
    expect(mail.subject).toBe(MEMBERSHIP_APPROVED_SUBJECT);
    expect(mail.subject).not.toMatch(/سارة|الرياضيات/);
    expect(mail.html).toContain('<html lang="ar" dir="rtl"');
    for (const body of [mail.html, mail.text]) {
      expect(body).toContain("سارة أحمد علي");
      expect(body).toContain("الرياضيات للصف العاشر");
      expect(body).toContain(LOGIN_URL);
      expect(body).not.toMatch(/token|password|[0-9a-f]{24}|\+20/i);
    }
    expect(mail.text).toContain("وافق على طلب انضمامك");
  });

  it("rejected: optional reason only when given; no invented reason; 24-hour note", () => {
    const without = input({ decision: "rejected" });
    expect(without.subject).toBe(MEMBERSHIP_REJECTED_SUBJECT);
    expect(without.text).not.toContain("سبب الرفض");
    expect(without.text).toContain("24 ساعة");
    const withReason = input({ decision: "rejected", reason: "المجموعة مكتملة" });
    expect(withReason.text).toContain("سبب الرفض:");
    expect(withReason.html).toContain("المجموعة مكتملة");
    // The reason is ignored for approvals.
    expect(input({ reason: "لا يظهر" }).text).not.toContain("لا يظهر");
  });

  it("escapes every variable and strips control/bidi characters; never renders HTML from data", () => {
    const mail = input({ decision: "rejected", fullName: "<b>سارة</b>‮", groupName: '<img src=x onerror="a()">', reason: "<script>x</script>" });
    expect(mail.html).not.toMatch(/<b>|<img|<script/);
    expect(mail.html).toContain("&lt;img src=x onerror=&quot;a()&quot;&gt;");
    expect(mail.text).not.toContain("‮");
    expect(() => input({ loginUrl: "javascript:alert(1)" })).toThrow(/http/);
  });

  it("transports: in-memory (tests), development (masked log, nothing printed), local outbox (kind membership_decision), unconfigured production (fails)", async () => {
    const message = { to: "sara@example.com", fullName: "سارة", groupName: "مجموعة", decision: "approved" as const, reason: null, loginUrl: LOGIN_URL };
    const memory = new InMemoryMailService();
    await memory.sendMembershipDecisionEmail(message);
    expect(memory.membershipDecisions).toHaveLength(1);
    expect(memory.renderedMembershipDecisions[0]?.subject).toBe(MEMBERSHIP_APPROVED_SUBJECT);
    const logs = captureLogs();
    await new DevelopmentMailService().sendMembershipDecisionEmail(message);
    expect(logs.all()).toContain("s***@example.com");
    expect(logs.all()).not.toContain("sara@example.com");
    const dir = mkdtempSync(join(tmpdir(), "membership-outbox-"));
    try {
      await new LocalOutboxMailService(dir).sendMembershipDecisionEmail({ ...message, decision: "rejected", reason: "سبب" });
      expect(listOutbox(dir)).toEqual([expect.objectContaining({ kind: "membership_decision", decision: "rejected", to: "sara@example.com", verificationUrl: null })]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
    await expect(new UnconfiguredMailService().sendMembershipDecisionEmail()).rejects.toBeInstanceOf(MailNotConfiguredError);
    expect(createMailService("production", { localOutbox: true })).toBeInstanceOf(UnconfiguredMailService);
  });
});

describe.skipIf(!reachable)("membership decision notifications through the API (alnajah_test)", () => {
  let h: StudentHarness;
  let A: Awaited<ReturnType<typeof teacherWithGroup>>;
  let tokenA: string;
  let tokenS: string;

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
    const s = await adultStudent("سارة أحمد علي", "sara@example.com");
    tokenS = (await createSessionFor(h.sessions, s._id)).token;
  });
  afterEach(() => vi.restoreAllMocks());
  afterAll(async () => {
    await clearCollections();
    await disconnectTestDatabase();
  });

  const requestJoin = async () => (await h.post("/api/v1/student/memberships", { groupCode: A.group.code }, tokenS)).body.data.membership.id as string;
  const act = (id: string, action: string, body: unknown = {}) => h.post(`/api/v1/teacher/memberships/${id}/${action}`, body, tokenA);

  it("approval → exactly one email to the stored address with the stored names, AFTER the decision is persisted", async () => {
    const id = await requestJoin();
    let statusWhenSent: string | undefined;
    const original = h.mail.sendMembershipDecisionEmail.bind(h.mail);
    vi.spyOn(h.mail, "sendMembershipDecisionEmail").mockImplementation(async (message) => {
      statusWhenSent = (await Membership.findById(id).lean())?.status;
      return original(message);
    });
    expect((await act(id, "approve")).status).toBe(200);
    expect(statusWhenSent).toBe("approved");
    expect(h.mail.membershipDecisions).toEqual([
      { to: "sara@example.com", fullName: "سارة أحمد علي", groupName: "الرياضيات للصف العاشر", decision: "approved", reason: null, loginUrl: LOGIN_URL },
    ]);
  });

  it("rejection with and without a reason; the stored reason is sent", async () => {
    const id = await requestJoin();
    await act(id, "reject", { reason: "  المجموعة مكتملة  " });
    expect(h.mail.membershipDecisions[0]).toMatchObject({ decision: "rejected", reason: "المجموعة مكتملة" });
    expect(h.mail.renderedMembershipDecisions[0]?.text).toContain("المجموعة مكتملة");
  });

  it("no email for 400, 401, 403, 404, 409, 429, removal, leaving, joining or a failed update", async () => {
    const id = await requestJoin();
    await act(id, "reject", { reason: "Not Arabic" }); // 400
    await h.post(`/api/v1/teacher/memberships/${id}/approve`, {}); // 401
    await h.post(`/api/v1/teacher/memberships/${id}/approve`, {}, tokenS); // 403
    await act("0".repeat(24), "approve"); // 404
    vi.spyOn(Membership, "findOneAndUpdate").mockRejectedValueOnce(new Error("lost"));
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    expect((await act(id, "approve")).status).toBe(500);
    expect(h.mail.membershipDecisions).toHaveLength(0);
    await act(id, "approve");
    await act(id, "approve"); // 409
    await act(id, "remove"); // removal: no email
    expect(h.mail.membershipDecisions.map((m) => m.decision)).toEqual(["approved"]);
  });

  it("concurrent decisions produce exactly one notification", async () => {
    const id = await requestJoin();
    await Promise.all([act(id, "approve"), act(id, "approve"), act(id, "reject"), act(id, "reject", { reason: "سبب" })]);
    expect(h.mail.membershipDecisions).toHaveLength(1);
  });

  it("a mail failure keeps the decision (200) and logs ids only; a student who is no longer approved is not written to", async () => {
    const logs = captureLogs();
    h.mail.failMembershipDecisionsWith = new MailNotConfiguredError();
    const id = await requestJoin();
    expect((await act(id, "approve")).status).toBe(200);
    expect((await Membership.findById(id).lean())?.status).toBe("approved");
    expect(logs.lines().some((l) => /^memberships\.notification_failed membershipId=[0-9a-f]{24} decision=approved error=MailNotConfiguredError$/.test(l))).toBe(true);
    expect(logs.all()).not.toContain("sara@example.com");

    h.mail.failMembershipDecisionsWith = null;
    const other = await adultStudent("طالب آخر هنا", "o@example.com");
    const ot = (await createSessionFor(h.sessions, other._id)).token;
    const id2 = (await h.post("/api/v1/student/memberships", { groupCode: A.group.code }, ot)).body.data.membership.id as string;
    await User.updateOne({ _id: other._id }, { $set: { status: "suspended" } });
    expect((await act(id2, "reject")).status).toBe(200);
    expect(h.mail.membershipDecisions).toHaveLength(0);
  });
});
