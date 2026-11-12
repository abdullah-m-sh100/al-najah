import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import mongoose, { Types } from "mongoose";
import request from "supertest";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { createApp } from "../src/app.js";
import { createAdminRateLimiters } from "../src/middlewares/rate-limit.js";
import { createTeacherApprovalService } from "../src/modules/admin/teacher-approval.service.js";
import { createAuthServices } from "../src/modules/auth/auth.routes.js";
import { PendingRegistration, Session, TeacherProfile, User } from "../src/modules/auth/models/index.js";
import {
  buildLoginUrl,
  cleanReason,
  createMailService,
  DevelopmentMailService,
  InMemoryMailService,
  latestVerificationLink,
  listOutbox,
  LocalOutboxMailService,
  MailNotConfiguredError,
  renderTeacherDecisionEmail,
  TEACHER_APPROVED_SUBJECT,
  TEACHER_REJECTED_SUBJECT,
  UnconfiguredMailService,
  type TeacherDecisionEmail,
} from "../src/modules/mail/index.js";
import { logger } from "../src/utils/logger.js";
import { createSessionFor, createTeacherProfile, createUser, fakeClock, serviceWithClock } from "./helpers/auth-fixtures.js";
import { ORIGIN, REGISTER, cookieHeader, createHarness, realHasher } from "./helpers/auth-api.js";
import { clearCollections, connectTestDatabase, disconnectTestDatabase, isTestDatabaseReachable } from "./helpers/test-db.js";

/**
 * S2-UNIFIED-07 — teacher decision notifications (contract TA-D-08 / TA-D-13). Templates, delivery timing, failure
 * semantics, duplicates, the local outbox and privacy. Database writes on `alnajah_test` only; outbox files in
 * temporary folders only.
 */

const reachable = await isTestDatabaseReachable();
const BASE = "/api/v1/admin/teachers";
const LOGIN_URL = "http://localhost:3000/login";
const ARABIC = /[؀-ۿ]/;
const SECRETS = /token|verify-email|password=|\$argon2|passwordHash|tokenHash|sessionId|alnajah_sid|statusChangedBy|schemaVersion/i;

const approvedInput = { decision: "approved" as const, fullName: "أحمد محمود علي", reason: null, loginUrl: LOGIN_URL };
const rejectedInput = { decision: "rejected" as const, fullName: "أحمد محمود علي", reason: "البيانات المقدمة غير مكتملة.\nيرجى التواصل مع الإدارة.", loginUrl: LOGIN_URL };

// ---------------------------------------------------------------- templates (no database)
describe("teacher decision templates", () => {
  it("(1, 3, 4, 5) approval: fixed Arabic subject, RTL Arabic HTML with the identity colours, plain text, a login link only", () => {
    const email = renderTeacherDecisionEmail(approvedInput);
    expect(email.subject).toBe("تم اعتماد حسابك في منصة النجاح");
    expect(email.subject).toBe(TEACHER_APPROVED_SUBJECT);
    expect(email.html).toMatch(/<html lang="ar" dir="rtl"/);
    expect(email.html).toMatch(/<body dir="rtl"/);
    for (const colour of ["#1E3A8A", "#3B82F6", "#14B8A6", "#F3F4F6", "#FFFFFF"]) expect(email.html).toContain(colour);
    for (const sentence of ["يسعدنا إبلاغك بأنه تمت الموافقة على طلب تسجيلك كمعلم في منصة النجاح.", "أصبح بإمكانك الآن تسجيل الدخول والاستفادة من الميزات المتاحة لحسابات المعلمين.", "نتمنى لك تجربة تعليمية موفقة."]) {
      expect(email.html).toContain(sentence);
      expect(email.text).toContain(sentence);
    }
    expect(email.html).toContain(`href="${LOGIN_URL}"`);
    expect(email.text).toContain(LOGIN_URL);
    expect(email.html.match(/href=/g)).toHaveLength(1);
    expect(email.text).toContain("مرحبًا أحمد محمود علي،");
    expect(email.text).not.toMatch(/<[a-z]/i);
    expect(email.html).not.toContain("سبب الرفض");
  });

  it("(2, 3, 7) rejection: fixed Arabic subject, the reason shown under 'سبب الرفض:' line by line, no link, no action offered", () => {
    const email = renderTeacherDecisionEmail(rejectedInput);
    expect(email.subject).toBe("تحديث بشأن طلب تسجيلك في منصة النجاح");
    expect(email.subject).toBe(TEACHER_REJECTED_SUBJECT);
    expect(email.html).toContain("نود إبلاغك بأنه لم تتم الموافقة على طلب تسجيلك كمعلم في منصة النجاح.");
    expect(email.html).toContain("شكرًا لاهتمامك بالانضمام إلينا.");
    expect(email.html).toContain("سبب الرفض:");
    expect(email.html).toContain("البيانات المقدمة غير مكتملة.<br>يرجى التواصل مع الإدارة.");
    expect(email.text).toContain("سبب الرفض:");
    expect(email.text).toContain("البيانات المقدمة غير مكتملة.");
    expect(email.html).not.toMatch(/href=/);
    expect(email.text).not.toMatch(/https?:\/\//);
    expect(email.html + email.text).not.toMatch(/أعد التقديم|إعادة التقديم|اعتراض|تظلّم|قدّم طلبًا جديدًا/);
  });

  it("(8) no reason → the reason block is omitted, nothing is invented", () => {
    for (const reason of [null, "", "   \n  "]) {
      const email = renderTeacherDecisionEmail({ ...rejectedInput, reason });
      expect(email.html).not.toContain("سبب الرفض");
      expect(email.text).not.toContain("سبب الرفض");
    }
    // An approval never shows a reason, even if one were passed.
    expect(renderTeacherDecisionEmail({ ...approvedInput, reason: "سبب" } as never).html).not.toContain("سبب الرفض");
  });

  it("(6) untrusted name and reason are escaped, never rendered as HTML; control and bidi characters removed", () => {
    const hostile = `<script>alert(1)</script><img src=x onerror=alert(1)> "quoted" & 'single' \`tick\``;
    const email = renderTeacherDecisionEmail({ ...rejectedInput, fullName: `أحمد ${hostile}`, reason: `سبب ${hostile}${String.fromCharCode(0x202e)}${String.fromCharCode(0)}` });
    expect(email.html).not.toMatch(/<script|<img|onerror=alert\(1\)>/);
    expect(email.html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(email.html).toContain("&quot;quoted&quot; &amp; &#39;single&#39; &#96;tick&#96;");
    expect(email.html + email.text).not.toContain(String.fromCharCode(0x202e));
    expect(email.html + email.text).not.toContain(String.fromCharCode(0));
    expect(email.subject).not.toMatch(/أحمد|script/); // no personal data in the subject
    expect(cleanReason(`  a\r\n\r\n\r\n\r\nb ${String.fromCharCode(0x200f)}c  `)).toBe("a\n\nb c");
    expect(cleanReason("س".repeat(600))).toHaveLength(500);
  });

  it("(10, 11) no token, verification link, password or internal field appears in either email", () => {
    for (const email of [renderTeacherDecisionEmail(approvedInput), renderTeacherDecisionEmail(rejectedInput)]) {
      expect(email.subject + email.html + email.text).not.toMatch(SECRETS);
      expect(email.html + email.text).toMatch(ARABIC);
    }
    expect(() => renderTeacherDecisionEmail({ ...approvedInput, loginUrl: "javascript:alert(1)" })).toThrow(/http or https/);
    expect(buildLoginUrl("http://localhost:3000")).toBe(LOGIN_URL);
  });

  it("(29) production never uses the local outbox and reports the notification as NOT sent", async () => {
    const production = createMailService("production", { localOutbox: true });
    expect(production).toBeInstanceOf(UnconfiguredMailService);
    await expect(production.sendTeacherDecisionEmail({ to: "a@example.com", ...approvedInput })).rejects.toBeInstanceOf(MailNotConfiguredError);
    expect(createMailService("test", { localOutbox: true })).toBeInstanceOf(InMemoryMailService);
    expect(createMailService("development")).toBeInstanceOf(DevelopmentMailService);
    expect(createMailService("development", { localOutbox: true })).toBeInstanceOf(LocalOutboxMailService);
  });
});

// ---------------------------------------------------------------- local outbox (temporary folders)
describe("local outbox with decision notifications", () => {
  const dirs: string[] = [];
  const tempDir = () => {
    const dir = mkdtempSync(join(tmpdir(), "alnajah-outbox-decisions-"));
    dirs.push(dir);
    return dir;
  };
  afterEach(() => {
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
    vi.restoreAllMocks();
  });
  const decision = (to: string, d: "approved" | "rejected", reason: string | null = null): TeacherDecisionEmail => ({ to, fullName: "أحمد علي", decision: d, reason, loginUrl: LOGIN_URL });

  it("(26, 27) saves decisions next to verification emails, same naming and ordering, newest first, kind recorded", async () => {
    const dir = tempDir();
    let ms = 1_794_000_000_000;
    const service = new LocalOutboxMailService(dir, () => ms); // one frozen millisecond: ordering by sequence
    await service.sendVerificationEmail({ to: "v1@example.com", verificationUrl: "http://localhost:3000/verify-email?token=t1", expiresInHours: 24 });
    await service.sendTeacherDecisionEmail(decision("a@example.com", "approved"));
    await service.sendTeacherDecisionEmail(decision("r@example.com", "rejected", "سبب الرفض المكتوب"));
    ms += 0;
    const entries = listOutbox(dir);
    expect(entries.map((e) => [e.kind, e.to, e.decision ?? null])).toEqual([
      ["teacher_decision", "r@example.com", "rejected"],
      ["teacher_decision", "a@example.com", "approved"],
      ["verification", "v1@example.com", null],
    ]);
    expect(entries[0]).toMatchObject({ subject: TEACHER_REJECTED_SUBJECT, verificationUrl: null });
    expect(entries[2]?.verificationUrl).toBe("http://localhost:3000/verify-email?token=t1");
    for (const name of readdirSync(dir)) expect(name).toMatch(/^[0-9]{13}-[0-9]{6}-[0-9a-f]{12}\.json$/);
    const stored = JSON.parse(readFileSync(join(dir, entries[0]?.file as string), "utf8"));
    expect(stored).toMatchObject({ kind: "teacher_decision", decision: "rejected", to: "r@example.com" });
    expect(stored.verificationUrl).toBeUndefined();
    expect(stored.html).toContain("سبب الرفض المكتوب");
  });

  it("(28) files written before S2-UNIFIED-07 (no kind) are still listed as verification emails; malformed decisions are ignored", async () => {
    const dir = tempDir();
    writeFileSync(join(dir, "1794000000000-abcdef012345.json"), JSON.stringify({ to: "old@example.com", subject: "s", createdAt: "x", verificationUrl: "http://localhost:3000/verify-email?token=old" }));
    writeFileSync(join(dir, "1794000000001-000000-abcdef012345.json"), JSON.stringify({ kind: "teacher_decision", to: "x@example.com", decision: "maybe" }));
    await new LocalOutboxMailService(dir, () => 1_794_000_000_002).sendTeacherDecisionEmail(decision("a@example.com", "approved"));
    expect(listOutbox(dir).map((e) => [e.kind, e.to])).toEqual([
      ["teacher_decision", "a@example.com"],
      ["verification", "old@example.com"],
    ]);
  });

  it("--latest / --to print verification links only: a newer decision notice is skipped", async () => {
    const dir = tempDir();
    const service = new LocalOutboxMailService(dir);
    await service.sendVerificationEmail({ to: "a@example.com", verificationUrl: "http://localhost:3000/verify-email?token=ta" });
    await service.sendTeacherDecisionEmail(decision("a@example.com", "approved"));
    await service.sendTeacherDecisionEmail(decision("b@example.com", "rejected", "سبب"));
    const entries = listOutbox(dir);
    expect(latestVerificationLink(entries)).toBe("http://localhost:3000/verify-email?token=ta");
    expect(latestVerificationLink(entries, " A@Example.com ")).toBe("http://localhost:3000/verify-email?token=ta");
    expect(latestVerificationLink(entries, "b@example.com")).toBeNull();
  });

  it("the 30-message cap covers both kinds together", async () => {
    const dir = tempDir();
    const service = new LocalOutboxMailService(dir);
    for (let i = 0; i < 20; i += 1) await service.sendVerificationEmail({ to: `v${i}@example.com`, verificationUrl: `http://localhost:3000/verify-email?token=t${i}` });
    for (let i = 0; i < 15; i += 1) await service.sendTeacherDecisionEmail(decision(`d${i}@example.com`, i % 2 ? "approved" : "rejected"));
    const entries = listOutbox(dir);
    expect(entries).toHaveLength(30);
    expect(entries[0]?.to).toBe("d14@example.com");
    expect(entries.at(-1)?.to).toBe("v5@example.com");
  });

  it("(30) the outbox log line names the decision and a masked recipient — never the reason, the name or the full address", async () => {
    const info = vi.spyOn(logger, "info").mockImplementation(() => undefined);
    await new LocalOutboxMailService(tempDir()).sendTeacherDecisionEmail(decision("private.teacher@example.com", "rejected", "سبب سري للغاية"));
    const lines = info.mock.calls.map((c) => String(c[0])).join("\n");
    expect(lines).toContain("teacher rejected notification for p***@example.com");
    expect(lines).not.toMatch(/private\.teacher|سبب سري|أحمد/);
  });
});

// ---------------------------------------------------------------- integration (alnajah_test)
function harness(options: { failMail?: Error } = {}) {
  const clock = fakeClock();
  const sessions = serviceWithClock({ now: clock.now });
  const authMail = new InMemoryMailService();
  const mail = new InMemoryMailService();
  if (options.failMail) mail.failDecisionsWith = options.failMail;
  const auth = createAuthServices({ mail: authMail, now: clock.now, getPasswordHasher: realHasher, sessions });
  const app = createApp({
    auth,
    adminTeachers: createTeacherApprovalService({ sessions, now: clock.now, mail, loginUrl: LOGIN_URL }),
    adminRateLimiters: createAdminRateLimiters(() => 0),
  });
  const post = (path: string, token: string | null, body: unknown = {}) => {
    const req = request(app).post(path).set("Origin", ORIGIN).set("Content-Type", "application/json");
    return (token ? req.set("Cookie", cookieHeader(token)) : req).send(JSON.stringify(body));
  };
  return { app, sessions, mail, authMail, post };
}
type H = ReturnType<typeof harness>;

async function signedIn(h: H, role: "admin" | "teacher" | "student", status: "approved" | "pending_approval" = "approved") {
  const user = await createUser({ role, status, phone: role === "teacher" ? "+201012345678" : null });
  const { token } = await createSessionFor(h.sessions, user._id);
  return { user, token };
}
async function pendingTeacher(email = `teacher-${new Types.ObjectId().toString()}@example.com`) {
  const user = await createUser({ role: "teacher", status: "pending_approval", email, fullName: "سارة أحمد حسن" });
  await createTeacherProfile(user._id);
  return user;
}
const stored = (id: Types.ObjectId) => mongoose.connection.collection("users").findOne({ _id: id });

describe.skipIf(!reachable)("teacher decision notifications through the admin API (alnajah_test)", () => {
  let h: H;
  let admin: Awaited<ReturnType<typeof signedIn>>;

  beforeAll(async () => {
    await connectTestDatabase();
    await Promise.all([User.init(), TeacherProfile.init(), Session.init(), PendingRegistration.init()]);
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

  it("(12, 9) approval: exactly one approval email AFTER the committed update, to the persisted teacher's address", async () => {
    const t = await pendingTeacher("sara@example.com");
    let statusAtSend: string | undefined;
    const send = h.mail.sendTeacherDecisionEmail.bind(h.mail);
    vi.spyOn(h.mail, "sendTeacherDecisionEmail").mockImplementation(async (message) => {
      statusAtSend = (await stored(t._id))?.status; // what the database holds when the email is handed over
      return send(message);
    });
    const res = await h.post(`${BASE}/${t._id.toString()}/approve`, admin.token);
    expect(res.status).toBe(200);
    expect(statusAtSend).toBe("approved");
    expect(h.mail.decisions).toEqual([{ to: "sara@example.com", fullName: "سارة أحمد حسن", decision: "approved", reason: null, loginUrl: LOGIN_URL }]);
    expect(h.mail.renderedDecisions[0]?.subject).toBe(TEACHER_APPROVED_SUBJECT);
    // The response contract is unchanged: it claims nothing about a notification or a delivery.
    expect(JSON.stringify(res.body)).not.toMatch(/notification|outbox|delivered|sent/i);
    expect(Object.keys(res.body.data)).toEqual(["teacher"]);
  });

  it("(13, 7) rejection: exactly one rejection email after the commit, with the STORED (normalised) reason", async () => {
    const t = await pendingTeacher("sara2@example.com");
    const res = await h.post(`${BASE}/${t._id.toString()}/reject`, admin.token, { reason: "  المؤهلات غير كافية\r\nحاليًا  " });
    expect(res.status).toBe(200);
    expect((await stored(t._id))?.statusReason).toBe("المؤهلات غير كافية\nحاليًا");
    expect(h.mail.decisions).toHaveLength(1);
    expect(h.mail.decisions[0]).toMatchObject({ to: "sara2@example.com", decision: "rejected", reason: "المؤهلات غير كافية\nحاليًا" });
    expect(h.mail.renderedDecisions[0]?.html).toContain("المؤهلات غير كافية<br>حاليًا");
  });

  it("(8) rejection without a reason → an email without a reason block", async () => {
    const t = await pendingTeacher();
    await h.post(`${BASE}/${t._id.toString()}/reject`, admin.token, {});
    expect(h.mail.decisions[0]).toMatchObject({ decision: "rejected", reason: null });
    expect(h.mail.renderedDecisions[0]?.html).not.toContain("سبب الرفض");
  });

  it("(9) the recipient cannot be chosen by the client: extra fields are refused and nothing is sent", async () => {
    const t = await pendingTeacher();
    for (const body of [{ to: "attacker@example.com" }, { email: "attacker@example.com" }, { recipient: "x@example.com" }]) {
      const res = await h.post(`${BASE}/${t._id.toString()}/approve`, admin.token, body);
      expect(res.status).toBe(400);
    }
    const reject = await h.post(`${BASE}/${t._id.toString()}/reject`, admin.token, { reason: "سبب", to: "attacker@example.com" });
    expect(reject.status).toBe(400);
    expect(h.mail.decisions).toEqual([]);
    expect((await stored(t._id))?.status).toBe("pending_approval");
  });

  it("(14) a repeated or conflicting decision (409) sends NOTHING more", async () => {
    const t = await pendingTeacher();
    await h.post(`${BASE}/${t._id.toString()}/approve`, admin.token);
    for (const action of ["approve", "reject", "approve"]) {
      expect((await h.post(`${BASE}/${t._id.toString()}/${action}`, admin.token)).status).toBe(409);
    }
    expect(h.mail.decisions.map((d) => d.decision)).toEqual(["approved"]);
  });

  it("(15) a rate-limited request (429) sends nothing", async () => {
    const teachers = await Promise.all(Array.from({ length: 11 }, () => pendingTeacher()));
    const statuses: number[] = [];
    for (const t of teachers) statuses.push((await h.post(`${BASE}/${t._id.toString()}/approve`, admin.token)).status);
    expect(statuses).toEqual([...Array(10).fill(200), 429]);
    expect(h.mail.decisions).toHaveLength(10);
    expect((await stored((teachers[10] as { _id: Types.ObjectId })._id))?.status).toBe("pending_approval");
  });

  it("(16, 17) anonymous (401), student/teacher (403) and invalid input (400) send nothing", async () => {
    const t = await pendingTeacher();
    const student = await signedIn(h, "student");
    const teacher = await signedIn(h, "teacher");
    expect((await h.post(`${BASE}/${t._id.toString()}/approve`, null)).status).toBe(401);
    expect((await h.post(`${BASE}/${t._id.toString()}/approve`, student.token)).status).toBe(403);
    expect((await h.post(`${BASE}/${t._id.toString()}/reject`, teacher.token)).status).toBe(403);
    expect((await h.post(`${BASE}/${t._id.toString()}/reject`, admin.token, { reason: "English only" })).status).toBe(400);
    expect((await h.post(`${BASE}/not-an-id/approve`, admin.token)).status).toBe(400);
    expect((await h.post(`${BASE}/${new Types.ObjectId().toString()}/approve`, admin.token)).status).toBe(404);
    expect(h.mail.decisions).toEqual([]);
  });

  it("(18) a failed database update sends nothing (500, no email, nothing stored)", async () => {
    const t = await pendingTeacher();
    vi.spyOn(logger, "error").mockImplementation(() => undefined);
    vi.spyOn(User, "findOneAndUpdate").mockImplementationOnce((() => ({ lean: async () => { throw new Error("simulated write failure"); } })) as never);
    const res = await h.post(`${BASE}/${t._id.toString()}/approve`, admin.token);
    expect(res.status).toBe(500);
    expect(h.mail.decisions).toEqual([]);
    expect((await stored(t._id))?.status).toBe("pending_approval");
  });

  it.each([
    ["(19) approve × 10", Array<"approve">(10).fill("approve")],
    ["(20) reject × 10", Array<"reject">(10).fill("reject")],
    ["(21) approve vs reject × 8", ["approve", "reject", "approve", "reject", "reject", "approve", "reject", "approve"] as Array<"approve" | "reject">],
  ])("%s in parallel: one committed decision → exactly ONE email, of the persisted kind", async (_name, actions) => {
    const t = await pendingTeacher();
    const admins = await Promise.all(actions.map(() => signedIn(h, "admin")));
    const results = await Promise.all(actions.map((a, i) => h.post(`${BASE}/${t._id.toString()}/${a}`, (admins[i] as { token: string }).token, a === "reject" ? { reason: "سبب الرفض" } : {})));
    expect(results.filter((r) => r.status === 200)).toHaveLength(1);
    const persisted = (await stored(t._id))?.status;
    expect(h.mail.decisions).toHaveLength(1);
    expect(h.mail.decisions[0]?.decision).toBe(persisted);
  });

  it("(22, 23, 30) the mail service FAILS after the commit: 200 as usual, the decision stays, a safe log line, no retry, no email recorded", async () => {
    h = harness({ failMail: new MailNotConfiguredError() });
    admin = await signedIn(h, "admin");
    const errors = vi.spyOn(logger, "error").mockImplementation(() => undefined);
    const infos = vi.spyOn(logger, "info").mockImplementation(() => undefined);
    const t = await pendingTeacher("hidden.teacher@example.com");
    const res = await h.post(`${BASE}/${t._id.toString()}/reject`, admin.token, { reason: "سبب سري لا يُسجَّل" });
    expect(res.status).toBe(200);
    expect(res.body.data.teacher.status).toBe("rejected");
    expect((await stored(t._id))?.status).toBe("rejected");
    expect(h.mail.decisions).toEqual([]);
    const errorLines = errors.mock.calls.map((c) => String(c[0]));
    expect(errorLines).toEqual([`admin.teachers.notification_failed teacherId=${t._id.toString()} decision=rejected error=MailNotConfiguredError`]);
    const all = [...errorLines, ...infos.mock.calls.map((c) => String(c[0]))].join("\n");
    expect(all).not.toMatch(/hidden\.teacher|سبب سري|سارة|token|password/i);
    // Not retried: a second attempt is a 409 and still no email.
    expect((await h.post(`${BASE}/${t._id.toString()}/reject`, admin.token)).status).toBe(409);
    expect(h.mail.decisions).toEqual([]);
  });

  it("(22) a mail service that throws synchronously-rejected promises never surfaces as an unhandled rejection", async () => {
    const unhandled: unknown[] = [];
    const listener = (reason: unknown) => unhandled.push(reason);
    process.on("unhandledRejection", listener);
    try {
      h = harness({ failMail: new Error("provider down") });
      admin = await signedIn(h, "admin");
      vi.spyOn(logger, "error").mockImplementation(() => undefined);
      const t = await pendingTeacher();
      expect((await h.post(`${BASE}/${t._id.toString()}/approve`, admin.token)).status).toBe(200);
      await new Promise((resolve) => setImmediate(resolve));
      expect(unhandled).toEqual([]);
    } finally {
      process.off("unhandledRejection", listener);
    }
  });

  it("(24, 25) Sprint 1 flows are intact: registration still sends the verification email; decisions do not touch it", async () => {
    const reg = await createHarness();
    expect((await reg.post(REGISTER, { email: "newcomer@example.com" })).status).toBe(202);
    expect(reg.mail.outbox).toHaveLength(1);
    expect(reg.mail.decisions).toEqual([]);
    const t = await pendingTeacher();
    await h.post(`${BASE}/${t._id.toString()}/approve`, admin.token);
    expect(h.authMail.outbox).toEqual([]); // the verification mail service is untouched by decisions
  });

  it("(21) no notification is sent retroactively: existing decided teachers receive nothing", async () => {
    await createUser({ role: "teacher", status: "approved" });
    await createUser({ role: "teacher", status: "rejected", statusReason: "سبب قديم" });
    await request(h.app).get(`${BASE}?status=all`).set("Origin", ORIGIN).set("Cookie", cookieHeader(admin.token));
    expect(h.mail.decisions).toEqual([]);
  });
});
