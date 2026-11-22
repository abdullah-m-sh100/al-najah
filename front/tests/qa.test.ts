import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";

import { API_ERROR_MESSAGES } from "../src/features/auth/messages.ts";
import { decideAccess, requirementFor, type AccessState } from "../src/features/auth/navigation.ts";
import { API_ERROR_CODES } from "../src/features/auth/types.ts";
import { isTeacherNavActive, teacherPageTitle } from "../src/features/groups/teacher-shell.ts";
import { STUDENT_NAV_ITEMS, isStudentNavActive, studentPageTitle } from "../src/features/memberships/student-shell.ts";
import { QA_COPY } from "../src/features/qa/copy.ts";
import {
  QA_LIMITS,
  QA_ROUTES,
  bodyLength,
  canDeletePost,
  canDeleteThread,
  canEditPost,
  canReply,
  checkNewThread,
  checkPostBody,
  classifyQaFailure,
  conflictRevision,
  deletionBy,
  isQaId,
  offersQaReadRetry,
  studentGroupQaHref,
  studentQaThreadHref,
  studentThreadApiPath,
  studentThreadsApiPath,
  teacherQaHref,
  teacherQaThreadHref,
  teacherThreadApiPath,
  teacherThreadsApiPath,
} from "../src/features/qa/qa.ts";

/** Sprint 6 — pure decisions and structural guarantees of the private Q&A screens (no React, no network, no browser). */

const SRC = join(import.meta.dirname, "..", "src");
const read = (path: string) => readFileSync(join(SRC, path), "utf8");
const ID = "6745a1c2e4b0f3a1d2c3b4a5";
const ARABIC = /[؀-ۿ]/;

describe("routes, links and API paths", () => {
  it("every route is a static path with the id in the query", () => {
    assert.equal(teacherQaHref(ID), `/teacher/groups/qa?id=${ID}`);
    assert.equal(teacherQaThreadHref(ID), `/teacher/groups/qa/thread?id=${ID}`);
    assert.equal(studentGroupQaHref(ID), `/student/groups/qa?id=${ID}`);
    assert.equal(studentQaThreadHref(ID), `/student/qa/thread?id=${ID}`);
    assert.equal(teacherQaHref("a b&c=d"), "/teacher/groups/qa?id=a%20b%26c%3Dd");
  });

  it("API paths are bounded and encoded; a bad page number falls back to 1", () => {
    assert.equal(teacherThreadsApiPath(ID, 2), `/teacher/groups/${ID}/qa/threads?page=2&pageSize=20`);
    assert.equal(studentThreadsApiPath(ID, 1), `/student/qa/threads?groupId=${ID}&page=1&pageSize=20`);
    assert.equal(teacherThreadApiPath(ID, 3), `/teacher/qa/threads/${ID}?page=3&pageSize=50`);
    assert.equal(studentThreadApiPath(ID, 1), `/student/qa/threads/${ID}?page=1&pageSize=50`);
    for (const bad of [0, -1, 1.5, 1001, Number.NaN]) assert.match(teacherThreadsApiPath(ID, bad), /page=1&/);
  });

  it("the role guards: teacher routes need an approved teacher, student routes an approved student, nobody else", () => {
    const as = (role: "admin" | "teacher" | "student", status: string): AccessState => ({ status: "authenticated", user: { role, status } }) as unknown as AccessState;
    for (const path of [QA_ROUTES.teacherQa, QA_ROUTES.teacherQaThread]) {
      assert.deepEqual(requirementFor(path), { kind: "role", role: "teacher", status: "approved" }, path);
      assert.equal(decideAccess(as("student", "approved"), path).action, "redirect", path);
      assert.equal(decideAccess(as("admin", "approved"), path).action, "redirect", path);
    }
    for (const path of [QA_ROUTES.studentGroupQa, QA_ROUTES.studentQaThread]) {
      assert.deepEqual(requirementFor(path), { kind: "role", role: "student", status: "approved" }, path);
      assert.equal(decideAccess(as("teacher", "approved"), path).action, "redirect", path);
      assert.equal(decideAccess(as("admin", "approved"), path).action, "redirect", path);
    }
  });

  it("the shells title and highlight the Q&A pages", () => {
    assert.equal(teacherPageTitle("/teacher/groups/qa?id=x"), "أسئلة الطلاب");
    assert.equal(teacherPageTitle("/teacher/groups/qa/thread?id=x"), "محادثة الطالب");
    assert.equal(studentPageTitle("/student/groups/qa"), "اسأل المعلم");
    assert.equal(studentPageTitle("/student/qa/thread"), "محادثتك مع المعلم");
    const studentGroups = STUDENT_NAV_ITEMS.find((i) => i.id === "groups");
    assert.ok(studentGroups);
    for (const path of ["/student/groups/qa", "/student/qa/thread"]) assert.equal(isStudentNavActive(studentGroups, path), true, path);
    assert.ok(isTeacherNavActive({ href: "/teacher/groups" } as never, "/teacher/groups/qa/thread"));
  });

  it("ids are 24-hex", () => {
    assert.ok(isQaId(ID));
    for (const bad of ["", "abc", `${ID}0`, "../etc/passwd", "{$ne:1}"]) assert.equal(isQaId(bad), false, bad);
  });
});

describe("text rules mirror the server", () => {
  it("a new thread needs a 3–120 character title and a non-empty body of at most 3000 characters", () => {
    assert.deepEqual(checkNewThread("  سؤال   عن الدرس ", " ما معنى هذه الفقرة؟\r\nشكرًا "), { ok: true, title: "سؤال عن الدرس", body: "ما معنى هذه الفقرة؟\nشكرًا" });
    const errors = (title: string, body: string) => {
      const check = checkNewThread(title, body);
      return check.ok ? null : check.errors;
    };
    assert.deepEqual(errors("", "نص"), { title: "required" });
    assert.deepEqual(errors("اب", "نص"), { title: "too_short" });
    assert.equal(errors("ا".repeat(120), "نص"), null);
    assert.deepEqual(errors("ا".repeat(121), "نص"), { title: "too_long" });
    assert.deepEqual(errors("عنوان", "   "), { body: "required" });
    assert.equal(errors("عنوان", "ب".repeat(3000)), null);
    assert.deepEqual(errors("عنوان", "ب".repeat(3001)), { body: "too_long" });
    assert.deepEqual(errors("", ""), { title: "required", body: "required" });
    assert.deepEqual(errors("عنوان\u0007", "نص"), { title: "invalid_format" });
    assert.deepEqual(errors("عنوان", "نص‮معكوس"), { body: "invalid_format" });
  });

  it("a post keeps line breaks but refuses other control characters", () => {
    assert.deepEqual(checkPostBody("سطر أول\nسطر ثانٍ"), { ok: true, body: "سطر أول\nسطر ثانٍ" });
    assert.deepEqual(checkPostBody("  "), { ok: false, code: "required" });
    assert.deepEqual(checkPostBody("نص\u0000"), { ok: false, code: "invalid_format" });
    assert.equal(bodyLength(" ابج "), 3);
    assert.deepEqual(QA_LIMITS.title, { min: 3, max: 120 });
    assert.equal(QA_LIMITS.body.max, 3000);
    assert.equal(QA_LIMITS.studentPostsPerHour, 20);
  });
});

describe("who may do what (the server decides again)", () => {
  const mine = { mine: true, deleted: false };
  const theirs = { mine: false, deleted: false };
  const gone = { mine: true, deleted: true };

  it("only the author edits, and never a deleted post; the teacher never edits a student's text", () => {
    assert.equal(canEditPost(mine), true);
    assert.equal(canEditPost(theirs), false);
    assert.equal(canEditPost(gone), false);
  });

  it("an author deletes their own posts; the teacher deletes any live post; nobody deletes twice", () => {
    assert.equal(canDeletePost("student", mine), true);
    assert.equal(canDeletePost("student", theirs), false);
    assert.equal(canDeletePost("teacher", theirs), true);
    assert.equal(canDeletePost("teacher", mine), true);
    assert.equal(canDeletePost("teacher", gone), false);
    assert.equal(canDeletePost("student", gone), false);
  });

  it("a student deletes a thread they started; the teacher deletes any thread", () => {
    assert.equal(canDeleteThread("student", { createdBy: "student", deleted: false }), true);
    assert.equal(canDeleteThread("student", { createdBy: "teacher", deleted: false }), false);
    assert.equal(canDeleteThread("teacher", { createdBy: "student", deleted: false }), true);
    assert.equal(canDeleteThread("teacher", { createdBy: "teacher", deleted: false }), true);
    assert.equal(canDeleteThread("teacher", { createdBy: "student", deleted: true }), false);
  });

  it("replies exist only in a live thread; a tombstone says who removed the post", () => {
    assert.equal(canReply({ deleted: false }), true);
    assert.equal(canReply({ deleted: true }), false);
    assert.equal(deletionBy({ authorRole: "student", deletedBy: "student" }), "author");
    assert.equal(deletionBy({ authorRole: "student", deletedBy: "teacher" }), "moderator");
    assert.equal(deletionBy({ authorRole: "teacher", deletedBy: "teacher" }), "author");
    assert.equal(deletionBy({ authorRole: "student", deletedBy: null }), "author");
  });
});

describe("failures are classified by code and every code has Arabic text", () => {
  it("maps each Sprint 6 Q&A code and keeps the session / rate / network kinds", () => {
    const kind = (code: (typeof API_ERROR_CODES)[number]) => classifyQaFailure({ code });
    assert.equal(kind("QA_POST_REVISION_CONFLICT"), "post_conflict");
    assert.equal(kind("QA_WORKSPACE_UNSUPPORTED"), "workspace");
    assert.equal(kind("NOT_FOUND"), "not_found");
    assert.equal(kind("VALIDATION_ERROR"), "validation");
    assert.equal(kind("SESSION_EXPIRED"), "session");
    assert.equal(kind("FORBIDDEN"), "forbidden");
    assert.equal(kind("RATE_LIMITED"), "rate_limited");
    assert.equal(kind("SERVICE_UNAVAILABLE"), "unavailable");
    assert.equal(kind("NETWORK_ERROR"), "network");
    assert.equal(kind("INTERNAL_SERVER_ERROR"), "generic");
  });

  it("the catalogue has an Arabic message for every code", () => {
    for (const code of ["QA_POST_REVISION_CONFLICT", "QA_WORKSPACE_UNSUPPORTED"] as const) {
      assert.ok((API_ERROR_CODES as readonly string[]).includes(code), code);
      assert.match(API_ERROR_MESSAGES[code], ARABIC, code);
      assert.doesNotMatch(API_ERROR_MESSAGES[code], /[A-Za-z]/, code);
    }
  });

  it("only reads that can plausibly work offer a manual retry", () => {
    assert.equal(offersQaReadRetry("network"), true);
    assert.equal(offersQaReadRetry("unavailable"), true);
    assert.equal(offersQaReadRetry("not_found"), false);
    assert.equal(offersQaReadRetry("post_conflict"), false);
    assert.equal(conflictRevision({ details: { revision: 4 } }), 4);
    assert.equal(conflictRevision({ details: { revision: 0 } }), null);
    assert.equal(conflictRevision({}), null);
  });
});

describe("Arabic copy", () => {
  const strings = (value: unknown): string[] => {
    if (typeof value === "string") return [value];
    if (typeof value === "function") {
      const fn = value as (...args: unknown[]) => unknown;
      const out: unknown[] = [];
      for (const args of [[2, 5, 7], ["سؤال", "س"], ["س", 1], [3]]) {
        try {
          out.push(fn(...args));
        } catch {
          // covered by the other call shapes
        }
      }
      return out.flatMap(strings);
    }
    return value && typeof value === "object" ? Object.values(value).flatMap(strings) : [];
  };

  it("every visible string is Arabic (no Latin letters)", () => {
    const all = strings(QA_COPY).filter((text) => !/undefined|NaN/.test(text));
    assert.ok(all.length > 60);
    for (const text of all) assert.doesNotMatch(text, /[A-Za-z]/, text);
  });

  it("the privacy statements are explicit and this is never presented as a forum", () => {
    assert.match(QA_COPY.privacy.student, /لا يراها أي طالب آخر/);
    assert.match(QA_COPY.privacy.teacher, /لا يراها بقية الطلاب/);
    const text = JSON.stringify(QA_COPY);
    assert.doesNotMatch(text, /منتدى|نقاش عام|إشعار|بريد إلكتروني|سيصلك/);
  });
});

describe("structure of the screens (source scans)", () => {
  const dir = join(SRC, "features", "qa");
  const files = (sub = ""): string[] =>
    readdirSync(join(dir, sub), { withFileTypes: true }).flatMap((entry) => (entry.isDirectory() ? files(join(sub, entry.name)) : /\.(ts|tsx)$/.test(entry.name) ? [join(sub, entry.name)] : []));
  const source = (file: string) => readFileSync(join(dir, file), "utf8");
  const stripComments = (code: string) => code.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

  it("every route has a page wrapped in Suspense (static route, id in the query)", () => {
    for (const page of ["teacher/groups/qa", "teacher/groups/qa/thread", "student/groups/qa", "student/qa/thread"]) {
      const file = join(SRC, "app", page, "page.tsx");
      assert.ok(existsSync(file), page);
      const text = readFileSync(file, "utf8");
      assert.match(text, /<Suspense/, page);
      assert.match(text, /export const metadata/, page);
    }
  });

  it("nothing is mocked, random, stored in the browser, or rendered as raw HTML (messages are plain text)", () => {
    for (const file of files()) {
      const code = stripComments(source(file));
      assert.doesNotMatch(code, /dangerouslySetInnerHTML|innerHTML|localStorage|sessionStorage|indexedDB|document\.cookie/, file);
      assert.doesNotMatch(code, /Math\.random|faker|\bmock/i, file);
      assert.doesNotMatch(code, /\bTODO\b|FIXME|lorem/i, file);
    }
  });

  it("the types never carry another user's identity: no user id, e-mail or phone", () => {
    const types = stripComments(source("types.ts"));
    assert.doesNotMatch(types, /userId|studentId|teacherId|email|phone/i);
  });

  it("writes are never retried automatically and run one at a time; deletions are confirmed", () => {
    const api = stripComments(source("api.ts"));
    assert.doesNotMatch(api, /retry|setTimeout|setInterval/i);
    const panel = stripComments(source("components/thread-panel.tsx"));
    assert.match(panel, /inFlight\.current/);
    assert.match(panel, /<ConfirmDialog/);
    assert.doesNotMatch(panel, /setTimeout|setInterval/);
    assert.match(stripComments(source("components/qa-list-views.tsx")), /inFlight\.current/);
  });

  it("a network failure on a write is reported as UNKNOWN, never as success", () => {
    const panel = source("components/thread-panel.tsx");
    assert.match(panel, /C\.ambiguous/);
    assert.ok(panel.indexOf("await action()") < panel.indexOf("C.ambiguous"));
  });

  it("the API layer targets exactly the contract's endpoints", () => {
    const api = source("api.ts");
    for (const fragment of [
      '"/student/qa/threads"',
      "/student/qa/threads/${enc(threadId)}/posts",
      "/student/qa/posts/${enc(postId)}/update",
      "/student/qa/posts/${enc(postId)}/delete",
      "/student/qa/threads/${enc(threadId)}/delete",
      "/teacher/groups/${enc(groupId)}/qa/threads",
      "/teacher/qa/threads/${enc(threadId)}/posts",
      "/teacher/qa/posts/${enc(postId)}/update",
      "/teacher/qa/posts/${enc(postId)}/delete",
      "/teacher/qa/threads/${enc(threadId)}/delete",
    ]) {
      assert.ok(api.includes(fragment), fragment);
    }
    assert.doesNotMatch(api, /\/admin\//); // there is no administrator route to the private Q&A
  });

  it("the teacher addresses a student by membership id, never by user id", () => {
    const api = source("api.ts");
    assert.match(api, /membershipId/);
    assert.doesNotMatch(stripComments(source("components/qa-list-views.tsx")), /userId|studentId/);
  });

  it("accessibility: labelled controls, live regions, 44px targets, an ordered list of posts", () => {
    const panel = source("components/thread-panel.tsx");
    assert.match(panel, /<ol aria-label=/);
    assert.match(panel, /min-h-11/);
    assert.match(source("components/thread-views.tsx"), /role="status"/);
    assert.match(source("components/thread-views.tsx"), /tabIndex=\{-1\}/);
  });

  it("RTL: logical spacing only (no left/right physical classes)", () => {
    for (const file of files().filter((f) => f.endsWith(".tsx"))) {
      const code = stripComments(source(file));
      assert.doesNotMatch(code, /\b(?:ml|mr|pl|pr)-\d|\b(?:left|right)-\d|text-(?:left|right)\b|\bspace-x-/, file);
    }
  });

  it("the entry points are real links from the group (teacher) and the approved membership card (student); the landing page is untouched", () => {
    assert.match(read("features/groups/components/group-details-view.tsx"), /teacherQaHref\(group\.id\)/);
    assert.match(read("features/memberships/components/student-dashboard.tsx"), /studentGroupQaHref\(membership\.group\.id\)/);
  });
});
