import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";

import {
  ANNOUNCEMENT_LIMITS,
  ANNOUNCEMENT_ROUTES,
  checkAnnouncement,
  isAnnouncementId,
  studentAnnouncementsApiPath,
  studentGroupAnnouncementsHref,
  teacherAnnouncementApiPath,
  teacherAnnouncementEditHref,
  teacherAnnouncementNewHref,
  teacherAnnouncementsApiPath,
  teacherAnnouncementsHref,
} from "../src/features/announcements/announcements.ts";
import { ANNOUNCEMENT_COPY } from "../src/features/announcements/copy.ts";
import { API_ERROR_MESSAGES } from "../src/features/auth/messages.ts";
import { decideAccess, requirementFor, type AccessState } from "../src/features/auth/navigation.ts";
import { API_ERROR_CODES } from "../src/features/auth/types.ts";
import { isTeacherNavActive, teacherPageTitle } from "../src/features/groups/teacher-shell.ts";
import { studentPageTitle } from "../src/features/memberships/student-shell.ts";

/** Sprint 7 — pure decisions and structural guarantees of the group announcement screens. */

const SRC = join(import.meta.dirname, "..", "src");
const BACK = join(import.meta.dirname, "..", "..", "back", "src", "modules", "announcements");
const read = (path: string) => readFileSync(join(SRC, path), "utf8");
const ID = "6745a1c2e4b0f3a1d2c3b4a5";
const ARABIC = /[؀-ۿ]/;
const CODES = ["ANNOUNCEMENT_WORKSPACE_UNSUPPORTED", "ANNOUNCEMENT_REVISION_CONFLICT", "ANNOUNCEMENT_ALREADY_PUBLISHED"] as const;

describe("routes, links and API paths", () => {
  it("every route is a static page with the id in the query", () => {
    assert.equal(teacherAnnouncementsHref(ID), `/teacher/groups/announcements?id=${ID}`);
    assert.equal(teacherAnnouncementNewHref(ID), `/teacher/groups/announcements/new?id=${ID}`);
    assert.equal(teacherAnnouncementEditHref(ID), `/teacher/groups/announcements/edit?id=${ID}`);
    assert.equal(studentGroupAnnouncementsHref(ID), `/student/groups/announcements?id=${ID}`);
    for (const route of Object.values(ANNOUNCEMENT_ROUTES)) {
      assert.ok(existsSync(join(SRC, "app", ...route.split("/").filter(Boolean), "page.tsx")), route);
    }
  });

  it("API paths are bounded and encoded; a bad page number falls back to 1", () => {
    assert.equal(teacherAnnouncementsApiPath(ID, 2), `/teacher/groups/${ID}/announcements?page=2`);
    assert.equal(studentAnnouncementsApiPath(ID), `/student/groups/${ID}/announcements?page=1`);
    assert.equal(teacherAnnouncementApiPath("a/b"), "/teacher/announcements/a%2Fb");
    for (const bad of [0, -1, 1.5, 1001, Number.NaN]) assert.match(teacherAnnouncementsApiPath(ID, bad), /page=1$/);
    assert.ok(isAnnouncementId(ID));
    assert.ok(!isAnnouncementId("123"));
  });

  it("the role guards and titles", () => {
    const as = (role: "admin" | "teacher" | "student"): AccessState => ({ status: "authenticated", user: { role, status: "approved" } }) as unknown as AccessState;
    for (const [route, role] of [
      [ANNOUNCEMENT_ROUTES.teacherAnnouncements, "teacher"],
      [ANNOUNCEMENT_ROUTES.teacherAnnouncementNew, "teacher"],
      [ANNOUNCEMENT_ROUTES.teacherAnnouncementEdit, "teacher"],
      [ANNOUNCEMENT_ROUTES.studentGroupAnnouncements, "student"],
    ] as const) {
      assert.deepEqual(requirementFor(route), { kind: "role", role, status: "approved" }, route);
      assert.equal(decideAccess(as("admin"), route).action, "redirect", route);
    }
    assert.equal(teacherPageTitle(ANNOUNCEMENT_ROUTES.teacherAnnouncements), "إعلانات المجموعة");
    assert.equal(teacherPageTitle(ANNOUNCEMENT_ROUTES.teacherAnnouncementNew), "إعلان جديد");
    assert.equal(teacherPageTitle(ANNOUNCEMENT_ROUTES.teacherAnnouncementEdit), "تعديل الإعلان");
    assert.equal(studentPageTitle(ANNOUNCEMENT_ROUTES.studentGroupAnnouncements), "إعلانات المجموعة");
    assert.ok(isTeacherNavActive({ href: "/teacher/groups" }, ANNOUNCEMENT_ROUTES.teacherAnnouncements));
  });

  it("the group pages link to the announcements", () => {
    assert.match(read("features/groups/components/group-details-view.tsx"), /\/teacher\/groups\/announcements\?id=/);
    assert.match(read("features/memberships/components/student-dashboard.tsx"), /\/student\/groups\/announcements\?id=/);
  });
});

describe("the form applies the server's rules", () => {
  it("has the same limits", () => {
    const constants = readFileSync(join(BACK, "announcement.constants.ts"), "utf8");
    for (const [name, value] of [["titleMin", ANNOUNCEMENT_LIMITS.title.min], ["titleMax", ANNOUNCEMENT_LIMITS.title.max], ["bodyMin", ANNOUNCEMENT_LIMITS.body.min], ["bodyMax", ANNOUNCEMENT_LIMITS.body.max]] as const) {
      assert.match(constants, new RegExp(`${name}: ${value},`), name);
    }
  });

  it("normalises and bounds the title and the body, counting characters", () => {
    assert.deepEqual(checkAnnouncement("  موعد   الاختبار ", " سطر\r\nثان "), { ok: true, title: "موعد الاختبار", body: "سطر\nثان" });
    assert.deepEqual(checkAnnouncement("", " "), { ok: false, errors: { title: "required", body: "required" } });
    assert.deepEqual(checkAnnouncement("أب", "نص"), { ok: false, errors: { title: "too_short" } });
    assert.deepEqual(checkAnnouncement("ع".repeat(121), "ن".repeat(5001)), { ok: false, errors: { title: "too_long", body: "too_long" } });
    assert.ok(checkAnnouncement("ع".repeat(120), "😀".repeat(5000)).ok);
    assert.deepEqual(checkAnnouncement("عنوان\u0007سليم", "نص‮معكوس"), { ok: false, errors: { title: "invalid_format", body: "invalid_format" } });
  });

  it("remembers a created draft, so retrying a failed publish never creates a second one", () => {
    const form = read("features/announcements/components/announcement-form-view.tsx");
    assert.ok(form.indexOf("setStored(next)") < form.indexOf("await publishAnnouncement(next.id"));
    assert.match(form, /if \(inFlight\.current\) return;/);
    assert.match(form, /ANNOUNCEMENT_REVISION_CONFLICT/);
  });
});

describe("copy and errors", () => {
  it("every announcement error code has an Arabic message", () => {
    for (const code of CODES) {
      assert.ok((API_ERROR_CODES as readonly string[]).includes(code), code);
      assert.match(API_ERROR_MESSAGES[code], ARABIC);
    }
    const errors = readFileSync(join(BACK, "announcement.errors.ts"), "utf8");
    assert.deepEqual([...errors.matchAll(/"(ANNOUNCEMENT_\w+)"/g)].map((m) => m[1]).sort(), [...CODES].sort());
  });

  it("the copy is Arabic", () => {
    const walk = (value: unknown): void => {
      if (typeof value === "string") assert.match(value, ARABIC);
      else if (typeof value === "function") assert.match((value as (a: number, b: number) => string)(1, 2), ARABIC);
      else Object.values(value as object).forEach(walk);
    };
    walk(ANNOUNCEMENT_COPY);
  });

  it("the delete control is named, and writes are confirmed", () => {
    const list = read("features/announcements/components/teacher-announcements-view.tsx");
    assert.match(list, /aria-label=\{`\$\{C\.deleteAction\}: \$\{item\.title\}`\}/);
    assert.match(list, /window\.confirm\(question\)/);
  });
});
