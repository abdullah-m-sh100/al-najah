import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { API_ERROR_MESSAGES } from "../src/features/auth/messages.ts";
import { decideAccess, requirementFor } from "../src/features/auth/navigation.ts";
import {
  checkAttachmentTitle,
  checkLessonForm,
  checkPdfFile,
  classifyContentFailure,
  conflictRevision,
  CONTENT_LIMITS,
  CONTENT_ROUTES,
  descriptionLength,
  fileApiPath,
  formatBytes,
  hasPdfSignature,
  isContentId,
  offersReadRetry,
  previewText,
  progressPercent,
  studentGroupContentHref,
  studentLessonHref,
  studentLessonsApiPath,
  teacherLessonEditHref,
  teacherLessonNewHref,
  teacherLessonsApiPath,
  teacherLessonsHref,
  uploadApiPath,
  videoProviderOf,
} from "../src/features/content/content.ts";
import { CONTENT_COPY } from "../src/features/content/copy.ts";
import { isTeacherNavActive, teacherPageTitle, TEACHER_NAV_ITEMS } from "../src/features/groups/teacher-shell.ts";

/** Sprint 4 — pure decisions behind the teacher and student content screens (no React, no network). */

const ID = "6745a1c2e4b0f3a1d2c3b4a5";
const ARABIC = /[؀-ۿ]/;

describe("routes and API paths", () => {
  it("static routes with the id in the query; bounded, encoded API paths; authorised file endpoints", () => {
    assert.equal(teacherLessonsHref(ID), `/teacher/groups/lessons?id=${ID}`);
    assert.equal(teacherLessonNewHref(ID), `/teacher/groups/lessons/new?groupId=${ID}`);
    assert.equal(teacherLessonEditHref(ID), `/teacher/groups/lessons/edit?id=${ID}`);
    assert.equal(studentGroupContentHref(ID), `/student/groups/content?id=${ID}`);
    assert.equal(studentLessonHref(ID), `/student/lessons/view?id=${ID}`);
    assert.equal(teacherLessonsApiPath(ID, 2), `/teacher/groups/${ID}/lessons?page=2&pageSize=20`);
    assert.equal(studentLessonsApiPath(ID, 0), `/student/groups/${ID}/lessons?page=1&pageSize=20`);
    assert.equal(fileApiPath("student", ID, false), `/student/attachments/${ID}/file`);
    assert.equal(fileApiPath("teacher", ID, true), `/teacher/attachments/${ID}/file?download=1`);
    assert.equal(uploadApiPath(ID, "ملخص الدرس", "a b.pdf"), `/content-uploads/lessons/${ID}/pdf?title=${encodeURIComponent("ملخص الدرس")}&filename=a%20b.pdf`);
    assert.equal(isContentId(ID), true);
    assert.equal(isContentId("../x"), false);
  });

  it("route guards: teacher pages need an approved teacher, student pages an approved student; titles; «مجموعاتي» stays active", () => {
    for (const path of [CONTENT_ROUTES.teacherLessons, CONTENT_ROUTES.teacherLessonNew, CONTENT_ROUTES.teacherLessonEdit]) {
      assert.deepEqual(requirementFor(path), { kind: "role", role: "teacher", status: "approved" });
      assert.deepEqual(decideAccess({ status: "authenticated", user: { role: "student", status: "approved" } }, path), { action: "redirect", to: "/student" });
    }
    for (const path of [CONTENT_ROUTES.studentGroupContent, CONTENT_ROUTES.studentLesson]) {
      assert.deepEqual(requirementFor(path), { kind: "role", role: "student", status: "approved" });
      assert.deepEqual(decideAccess({ status: "unauthenticated", user: null }, path), { action: "redirect", to: `/login?next=${encodeURIComponent(path)}` });
      assert.deepEqual(decideAccess({ status: "authenticated", user: { role: "admin", status: "approved" } }, path), { action: "redirect", to: "/admin" });
    }
    assert.equal(teacherPageTitle("/teacher/groups/lessons"), "دروس المجموعة");
    assert.equal(teacherPageTitle("/teacher/groups/lessons/new"), "إضافة درس");
    assert.equal(teacherPageTitle("/teacher/groups/lessons/edit"), "إدارة الدرس");
    const groups = TEACHER_NAV_ITEMS.find((item) => item.id === "groups");
    assert.ok(groups);
    assert.equal(isTeacherNavActive(groups, "/teacher/groups/lessons/edit"), true);
    assert.equal(TEACHER_NAV_ITEMS.length, 2); // no global content menu entry
  });
});

describe("lesson form (mirrors the server)", () => {
  it("normalises and accepts valid input; blank description → null", () => {
    assert.deepEqual(checkLessonForm("  مقدمة   في الجبر ", " شرح\r\nمبسّط "), { ok: true, body: { title: "مقدمة في الجبر", description: "شرح\nمبسّط" } });
    assert.deepEqual(checkLessonForm("درس أول", "   "), { ok: true, body: { title: "درس أول", description: null } });
    assert.equal(descriptionLength(" أ\r\nب "), 3);
  });
  it("reports every error with the contract codes", () => {
    const cases: Array<[string, string, Record<string, string>]> = [
      ["", "", { title: "required" }],
      ["ab", "", { title: "too_short" }],
      ["س".repeat(121), "", { title: "too_long" }],
      ["عنوان\u0007", "", { title: "invalid_format" }],
      ["عنوان‮", "", { title: "invalid_format" }],
      ["درس صحيح", "س".repeat(3001), { description: "too_long" }],
      ["درس صحيح", "وصف\u0000", { description: "invalid_format" }],
    ];
    for (const [title, description, errors] of cases) {
      const result = checkLessonForm(title, description);
      assert.equal(result.ok, false, title);
      if (!result.ok) assert.deepEqual(result.errors, errors);
    }
    assert.equal(checkAttachmentTitle(" شرح "), null);
    assert.equal(checkAttachmentTitle(""), "required");
  });
});

describe("video links (preview mirrors the server allow-list)", () => {
  it("YouTube and Vimeo forms are recognised; everything else is refused", () => {
    for (const url of ["https://www.youtube.com/watch?v=dQw4w9WgXcQ", "https://youtu.be/dQw4w9WgXcQ", "https://www.youtube.com/shorts/dQw4w9WgXcQ", "https://m.youtube.com/watch?v=dQw4w9WgXcQ"]) assert.equal(videoProviderOf(url), "youtube", url);
    for (const url of ["https://vimeo.com/76979871", "https://vimeo.com/76979871/abcdef1234", "https://player.vimeo.com/video/76979871?h=abcdef1234"]) assert.equal(videoProviderOf(url), "vimeo", url);
    for (const url of ["https://dailymotion.com/video/x7tgad0", "https://youtube.com.evil.example/watch?v=dQw4w9WgXcQ", "javascript:alert(1)", '<iframe src="https://youtube.com/embed/dQw4w9WgXcQ">', "https://youtube.com:8443/watch?v=dQw4w9WgXcQ", "https://a:b@youtube.com/watch?v=dQw4w9WgXcQ", "https://youtu.be/short", "https://vimeo.com/76979871/NOT", ""]) {
      assert.equal(videoProviderOf(url), null, url);
    }
  });
});

describe("PDF files", () => {
  it("size, type and extension; the signature of the first bytes", () => {
    assert.equal(checkPdfFile({ name: "ملخص.pdf", size: 1000, type: "application/pdf" }), "ok");
    assert.equal(checkPdfFile({ name: "a.PDF", size: 10, type: "" }), "ok");
    assert.equal(checkPdfFile({ name: "a.pdf", size: 0, type: "application/pdf" }), "empty");
    assert.equal(checkPdfFile({ name: "a.pdf", size: CONTENT_LIMITS.pdfMaxBytes + 1, type: "application/pdf" }), "too_large");
    assert.equal(checkPdfFile({ name: "a.pdf", size: CONTENT_LIMITS.pdfMaxBytes, type: "application/pdf" }), "ok");
    assert.equal(checkPdfFile({ name: "a.docx", size: 10, type: "application/pdf" }), "not_pdf");
    assert.equal(checkPdfFile({ name: "a.pdf", size: 10, type: "image/png" }), "not_pdf");
    assert.equal(hasPdfSignature([0x25, 0x50, 0x44, 0x46, 0x2d]), true);
    assert.equal(hasPdfSignature([0x47, 0x49, 0x46, 0x38, 0x39]), false);
    assert.equal(hasPdfSignature([0x25]), false);
  });
  it("sizes and real progress in Arabic", () => {
    assert.equal(formatBytes(20 * 1024 * 1024), "20 ميغابايت");
    assert.equal(formatBytes(1536 * 1024), "1.5 ميغابايت");
    assert.equal(formatBytes(850 * 1024), "850 كيلوبايت");
    assert.equal(formatBytes(300), "300 بايت");
    assert.equal(progressPercent(5, 10), 50);
    assert.equal(progressPercent(11, 10), 100);
    assert.equal(progressPercent(1, 0), 0);
  });
});

describe("errors", () => {
  it("classifies every content code; reads may be retried by hand; conflicts expose the current revision", () => {
    const cases = {
      LESSON_LIMIT_REACHED: "lesson_limit",
      ATTACHMENT_LIMIT_REACHED: "attachment_limit",
      LESSON_REVISION_CONFLICT: "revision_conflict",
      LESSON_STATUS_CONFLICT: "status_conflict",
      LESSON_ORDER_CONFLICT: "order_conflict",
      VIDEO_LINK_INVALID: "video_invalid",
      ATTACHMENT_TOO_LARGE: "too_large",
      ATTACHMENT_INVALID_TYPE: "invalid_type",
      ATTACHMENT_INVALID_FILE: "invalid_file",
      ATTACHMENT_DUPLICATE: "duplicate",
      UPLOAD_INCOMPLETE: "incomplete",
      NOT_FOUND: "not_found",
      SERVICE_UNAVAILABLE: "unavailable",
      NETWORK_ERROR: "network",
    } as const;
    for (const [code, kind] of Object.entries(cases)) {
      assert.equal(classifyContentFailure({ code: code as keyof typeof cases }), kind, code);
      assert.match(API_ERROR_MESSAGES[code as keyof typeof cases], ARABIC, code);
    }
    assert.equal(offersReadRetry("network"), true);
    assert.equal(offersReadRetry("revision_conflict"), false);
    assert.equal(conflictRevision({ details: { revision: 7 } }), 7);
    assert.equal(conflictRevision({ details: { revision: "7" } }), null);
    assert.equal(previewText("سطر\nثانٍ  طويل", 6), "سطر ثا…");
    assert.equal(previewText(null), null);
  });
});

describe("Arabic copy and honest claims", () => {
  it("every content string is Arabic; Latin only for PDF and URL examples", () => {
    const walk = (value: unknown, path: string): void => {
      if (typeof value === "string") {
        // Empty texts (unused codes) and the LTR URL example of the video field are not prose.
        if (value === "" || path === "CONTENT_COPY.attachments.videoUrlPlaceholder") return;
        assert.match(value, ARABIC, path);
        assert.doesNotMatch(value.replace(/PDF|https:\/\/www\.youtube\.com\/watch\?v=…/g, ""), /[A-Za-z]{2,}/, path);
      } else if (typeof value === "function") {
        walk((value as (...args: unknown[]) => string)("س", 2, 3), path);
      } else if (value && typeof value === "object") {
        for (const [k, v] of Object.entries(value)) walk(v, `${path}.${k}`);
      }
    };
    walk(CONTENT_COPY, "CONTENT_COPY");
  });

  it("never claims external videos are private, and states that the provider governs their privacy", () => {
    assert.match(CONTENT_COPY.attachments.videoPrivacy, /يوتيوب أو فيميو/);
    assert.match(CONTENT_COPY.attachments.videoPrivacy, /خارج المنصة/);
    assert.doesNotMatch(JSON.stringify(CONTENT_COPY), /فيديو (خاص|محمي)|لا يمكن مشاركة/);
    assert.match(CONTENT_COPY.attachments.videoHint, /لا يُرفع الفيديو/);
  });
});
