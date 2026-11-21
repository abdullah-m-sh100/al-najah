import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { decideAccess, requirementFor } from "../src/features/auth/navigation.ts";
import { MEMBERSHIP_COPY } from "../src/features/memberships/copy.ts";
import {
  canRequestAgain,
  checkRejectionReason,
  classifyMembershipFailure,
  formatMembershipDate,
  formatWait,
  GROUP_MAX_APPROVED,
  groupByStatus,
  isGroupFull,
  isMembershipId,
  MEMBERSHIP_PAGE_SIZE,
  MEMBERSHIP_ROUTES,
  membershipActionApiPath,
  needsRefresh,
  offersReadRetry,
  parseStatusTab,
  retryAfterSecondsOf,
  studentMembershipsApiPath,
  studentsHref,
  teacherQueueApiPath,
} from "../src/features/memberships/memberships.ts";
import type { StudentMembership } from "../src/features/memberships/types.ts";

/** Sprint 3 completion, Phases 4–5 — pure decisions behind the teacher students page and the student dashboard. */

const ARABIC = /[؀-ۿ]/;
const ID = "6745a1c2e4b0f3a1d2c3b4a5";
const membership = (status: StudentMembership["status"], extra: Partial<StudentMembership> = {}): StudentMembership => ({
  id: ID,
  status,
  requestedAt: "2026-11-13T09:00:00.000Z",
  statusChangedAt: "2026-11-13T09:00:00.000Z",
  rejectionReason: null,
  removedBy: null,
  reapplyAvailableAt: null,
  group: { id: ID, name: "مجموعة" },
  ...extra,
});

describe("paths (contract §P.3)", () => {
  it("bounded pages of 20; ids encoded; the student's and the teacher's endpoints", () => {
    assert.equal(MEMBERSHIP_PAGE_SIZE, 20);
    assert.equal(studentMembershipsApiPath(2), "/student/memberships?page=2&pageSize=20");
    assert.equal(studentMembershipsApiPath(0), "/student/memberships?page=1&pageSize=20");
    assert.equal(teacherQueueApiPath(ID, "approved", 3), `/teacher/groups/${ID}/memberships?status=approved&page=3&pageSize=20`);
    assert.equal(membershipActionApiPath("teacher", ID, "reject"), `/teacher/memberships/${ID}/reject`);
    assert.equal(membershipActionApiPath("student", "a/b", "leave"), "/student/memberships/a%2Fb/leave");
    assert.equal(studentsHref(ID), `/teacher/groups/students?id=${ID}`);
    assert.equal(isMembershipId(ID), true);
    assert.equal(isMembershipId("x"), false);
  });

  it("?status= defaults to the pending queue for anything unexpected", () => {
    assert.equal(parseStatusTab(new URLSearchParams("")), "pending");
    assert.equal(parseStatusTab(new URLSearchParams("status=approved")), "approved");
    assert.equal(parseStatusTab(new URLSearchParams("status=all")), "pending");
  });

  it("the students page is an approved-teacher page; a student or a pending teacher is sent home", () => {
    assert.deepEqual(requirementFor(MEMBERSHIP_ROUTES.teacherStudents), { kind: "role", role: "teacher", status: "approved" });
    assert.deepEqual(decideAccess({ status: "authenticated", user: { role: "student", status: "approved" } }, "/teacher/groups/students"), { action: "redirect", to: "/student" });
    assert.deepEqual(decideAccess({ status: "authenticated", user: { role: "teacher", status: "pending_approval" } }, "/teacher/groups/students"), {
      action: "redirect",
      to: "/teacher/pending-approval",
    });
  });
});

describe("rejection reason (OD-S3-12)", () => {
  it("optional; Arabic plain text; at most 500 characters; no control characters", () => {
    assert.deepEqual(checkRejectionReason("   "), { ok: true, reason: null });
    assert.deepEqual(checkRejectionReason("  المجموعة مكتملة  "), { ok: true, reason: "المجموعة مكتملة" });
    assert.deepEqual(checkRejectionReason("full"), { ok: false, error: "invalid_format" });
    assert.deepEqual(checkRejectionReason("ب".repeat(501)), { ok: false, error: "too_long" });
    assert.deepEqual(checkRejectionReason("سبب\u0007"), { ok: false, error: "invalid_format" });
    assert.deepEqual(checkRejectionReason("سطر\r\nثانٍ"), { ok: true, reason: "سطر\nثانٍ" });
  });
});

describe("the student's memberships", () => {
  it("groups by status, keeping each group distinct", () => {
    const grouped = groupByStatus([membership("approved"), membership("pending"), membership("pending"), membership("removed", { removedBy: "teacher" })]);
    assert.equal(grouped.approved.length, 1);
    assert.equal(grouped.pending.length, 2);
    assert.equal(grouped.rejected.length, 0);
    assert.equal(grouped.removed.length, 1);
  });

  it("a new request is possible only once reapplyAvailableAt has passed (never after a teacher removal)", () => {
    const now = new Date("2026-11-14T10:00:00.000Z");
    assert.equal(canRequestAgain(membership("rejected", { reapplyAvailableAt: "2026-11-14T09:00:00.000Z" }), now), true);
    assert.equal(canRequestAgain(membership("rejected", { reapplyAvailableAt: "2026-11-14T11:00:00.000Z" }), now), false);
    assert.equal(canRequestAgain(membership("removed", { removedBy: "teacher" }), now), false);
  });
});

describe("errors", () => {
  it("classifies every membership code; reads may be retried by hand; conflicts reload", () => {
    const cases = {
      INVALID_GROUP_CODE: "invalid_code",
      MEMBERSHIP_STATUS_CONFLICT: "conflict",
      MEMBERSHIP_REAPPLICATION_TOO_EARLY: "too_early",
      MEMBERSHIP_REJOIN_NOT_ALLOWED: "rejoin_not_allowed",
      STUDENT_PROFILE_MISSING: "profile_missing",
      NOT_FOUND: "not_found",
      RATE_LIMITED: "rate_limited",
      SERVICE_UNAVAILABLE: "unavailable",
      SESSION_EXPIRED: "session",
      FORBIDDEN: "forbidden",
      NETWORK_ERROR: "network",
      INTERNAL_SERVER_ERROR: "generic",
    } as const;
    for (const [code, kind] of Object.entries(cases)) assert.equal(classifyMembershipFailure({ code: code as keyof typeof cases }), kind, code);
    assert.equal(needsRefresh("conflict"), true);
    assert.equal(needsRefresh("not_found"), true);
    assert.equal(needsRefresh("network"), false);
    assert.equal(offersReadRetry("network"), true);
    assert.equal(offersReadRetry("conflict"), false);
  });

  it("waits in Arabic with Western digits", () => {
    assert.equal(retryAfterSecondsOf({ details: { retryAfterSeconds: 3600 } }), 3600);
    assert.equal(retryAfterSecondsOf({ details: { retryAfterSeconds: -1 } }), null);
    assert.equal(formatWait(3600), "ساعة");
    assert.equal(formatWait(2 * 3600 + 120), "ساعتين ودقيقتين");
    assert.equal(formatWait(23 * 3600 + 5 * 60), "23 ساعة و5 دقائق");
    assert.equal(formatWait(3 * 3600), "3 ساعات");
    assert.equal(formatWait(10), "دقيقة");
    assert.match(formatMembershipDate("2026-11-13T09:00:00.000Z"), /2026/);
  });
});

describe("group capacity (contract §P.8)", () => {
  it("200 approved students per group; full at 200; the capacity error reloads the list", () => {
    assert.equal(GROUP_MAX_APPROVED, 200);
    assert.equal(isGroupFull({ approved: 199, max: 200 }), false);
    assert.equal(isGroupFull({ approved: 200, max: 200 }), true);
    assert.equal(classifyMembershipFailure({ code: "GROUP_CAPACITY_REACHED" }), "capacity");
    assert.equal(needsRefresh("capacity"), true);
    assert.equal(MEMBERSHIP_COPY.teacher.capacity(37, 200), "الطلاب المقبولون: 37 من 200");
  });
});

describe("Arabic only", () => {
  it("every membership string is Arabic with no Latin words (except the sample code)", () => {
    const walk = (value: unknown, path: string): void => {
      if (typeof value === "string") {
        assert.match(value, ARABIC, path);
        assert.doesNotMatch(value.replace(/K7M3-QX9P/g, ""), /[A-Za-z]{2,}/, path);
      } else if (typeof value === "function") {
        walk((value as (...args: unknown[]) => string)("س", 2), path);
      } else if (value && typeof value === "object") {
        for (const [key, inner] of Object.entries(value)) walk(inner, `${path}.${key}`);
      }
    };
    walk(MEMBERSHIP_COPY, "MEMBERSHIP_COPY");
  });

  it("no copy claims an email was delivered", () => {
    assert.doesNotMatch(JSON.stringify(MEMBERSHIP_COPY.teacher), /أُرسل.*بريد|وصل.*بريد|تم إرسال/);
  });
});

// ==================================================================================================================== P2
import { readFileSync as readSource } from "node:fs";
import { join as joinPath } from "node:path";

describe("P2 - the teacher sees only whether a student's account is active (04 §R, R-44, P2 §14.2)", () => {
  const view = readSource(joinPath(import.meta.dirname, "..", "src", "features", "memberships", "components", "group-students-view.tsx"), "utf8");
  const types = readSource(joinPath(import.meta.dirname, "..", "src", "features", "memberships", "types.ts"), "utf8");

  it("the DTO type carries accountStatus active | inactive and nothing about the real status", () => {
    assert.match(types, /export type StudentAccountStatus = "active" \| "inactive";/);
    assert.match(types, /student: \{ fullName: string; maskedEmail: string; accountStatus: StudentAccountStatus \}/);
    assert.doesNotMatch(types, /statusReason|suspended|statusChangedBy/);
  });

  it("«غير نشط» with an icon and an accessible name, only for an inactive account; an active student has no tag", () => {
    assert.equal(MEMBERSHIP_COPY.teacher.inactiveAccount, "غير نشط");
    assert.equal(MEMBERSHIP_COPY.teacher.inactiveAccountLabel, "حساب الطالب غير نشط");
    assert.match(view, /if \(status !== "inactive"\) return null;/);
    assert.match(view, /aria-label=\{T\.inactiveAccountLabel\}/);
    assert.match(view, /<CircleOff aria-hidden="true"/);
    assert.match(view, /<InactiveAccountTag status=\{membership\.student\.accountStatus\} \/>/);
  });

  it("no reason, date, real status or admin hint reaches the teacher view, and the decision buttons are unchanged", () => {
    const tag = view.slice(view.indexOf("function InactiveAccountTag"), view.indexOf("function MembershipCard"));
    assert.doesNotMatch(tag, /suspend|reason|statusChangedAt|admin|onClick|disabled/i);
    assert.doesNotMatch(view, /accountStatus\s*===\s*"inactive"\s*&&\s*disabled|suspendStudent|reactivateStudent/);
    assert.match(view, /approveMembership\(action\.membership\.id\)/);
    assert.match(view, /removeMembership\(action\.membership\.id\)/);
  });
});
