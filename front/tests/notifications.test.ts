import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";

import { decideAccess, requirementFor, type AccessState } from "../src/features/auth/navigation.ts";
import { teacherPageTitle } from "../src/features/groups/teacher-shell.ts";
import { studentPageTitle } from "../src/features/memberships/student-shell.ts";
import { NOTIFICATION_COPY } from "../src/features/notifications/copy.ts";
import {
  NOTIFICATION_PAGE_SIZE,
  NOTIFICATION_RECENT_SIZE,
  NOTIFICATION_ROUTES,
  badgeText,
  markAllReadApiPath,
  markReadApiPath,
  notificationHref,
  notificationsApiPath,
  unreadCountApiPath,
} from "../src/features/notifications/navigation.ts";

/** Sprint 7 — pure decisions and structural guarantees of the notification screens (no React, no network, no browser). */

const SRC = join(import.meta.dirname, "..", "src");
const BACK = join(import.meta.dirname, "..", "..", "back", "src", "modules", "notifications");
const read = (path: string) => readFileSync(join(SRC, path), "utf8");
const ID = "6745a1c2e4b0f3a1d2c3b4a5";
const GROUP = "6745a1c2e4b0f3a1d2c3b4a6";
const ARABIC = /[؀-ۿ]/;

const quoted = (source: string, name: string): string[] => {
  const block = new RegExp(`export const ${name} = \\[([\\s\\S]*?)\\] as const`).exec(source)?.[1] ?? "";
  return [...block.matchAll(/"([a-z_]+)"/g)].map((m) => m[1] as string);
};
const union = (source: string, name: string): string[] => {
  const block = new RegExp(`export type ${name} =([\\s\\S]*?);`).exec(source)?.[1] ?? "";
  return [...block.matchAll(/"([a-z_]+)"/g)].map((m) => m[1] as string);
};

describe("the contract with the backend", () => {
  const constants = readFileSync(join(BACK, "notification.constants.ts"), "utf8");
  const types = read("features/notifications/types.ts");

  it("knows exactly the nine event types and the target types the server sends", () => {
    assert.equal(quoted(constants, "NOTIFICATION_TYPES").length, 9);
    assert.deepEqual(union(types, "NotificationEventType").sort(), quoted(constants, "NOTIFICATION_TYPES").sort());
    assert.deepEqual(union(types, "NotificationTargetType").sort(), quoted(constants, "NOTIFICATION_TARGET_TYPES").sort());
  });

  it("reads the fields the server's mapper writes", () => {
    const mapper = readFileSync(join(BACK, "notification.mapper.ts"), "utf8");
    const fields = (source: string, name: string) =>
      [...(new RegExp(`interface ${name} \\{([\\s\\S]*?)\\n\\}`).exec(source)?.[1] ?? "").matchAll(/^\s+(\w+):/gm)].map((m) => m[1]).sort();
    assert.deepEqual(fields(types, "AppNotification"), fields(mapper, "NotificationDto"));
    assert.match(types, /limit: number;/);
    assert.match(types, /count: number;/);
  });

  it("calls the role's own inbox, with the server's query names and bounds", () => {
    assert.equal(notificationsApiPath("student", 2), `/student/notifications?page=2&limit=${NOTIFICATION_PAGE_SIZE}`);
    assert.equal(notificationsApiPath("teacher", 1, true), "/teacher/notifications?page=1&limit=20&unreadOnly=true");
    assert.equal(notificationsApiPath("student", 1, false, NOTIFICATION_RECENT_SIZE), "/student/notifications?page=1&limit=5");
    assert.equal(unreadCountApiPath("teacher"), "/teacher/notifications/unread-count");
    assert.equal(markReadApiPath("student", ID), `/student/notifications/${ID}/read`);
    assert.equal(markReadApiPath("student", "a/b"), "/student/notifications/a%2Fb/read");
    assert.equal(markAllReadApiPath("teacher"), "/teacher/notifications/read-all");
    for (const bad of [0, -1, 1.5, 1001, Number.NaN]) assert.match(notificationsApiPath("student", bad), /page=1&/);
    assert.match(constants, /pageSizeDefault: 20/);
    assert.match(constants, /pageSizeMax: 50/);
  });
});

describe("where a notification leads", () => {
  const of = (targetType: Parameters<typeof notificationHref>[0]["targetType"]) => ({ targetType, targetId: ID, groupId: GROUP });

  it("opens the item itself, or the group for announcements and memberships", () => {
    assert.equal(notificationHref(of("announcement"), "student"), `/student/groups/announcements?id=${GROUP}`);
    assert.equal(notificationHref(of("membership"), "student"), `/student/groups/content?id=${GROUP}`);
    assert.equal(notificationHref(of("lesson"), "student"), `/student/lessons/view?id=${ID}`);
    assert.equal(notificationHref(of("quiz"), "student"), `/student/quizzes/view?id=${ID}`);
    assert.equal(notificationHref(of("assignment"), "student"), `/student/assignments/view?id=${ID}`);
    assert.equal(notificationHref(of("qa"), "student"), `/student/qa/thread?id=${ID}`);
    assert.equal(notificationHref(of("qa"), "teacher"), `/teacher/groups/qa/thread?id=${ID}`);
  });

  it("every destination is a page that exists, and stays inside the viewer's own area", () => {
    for (const role of ["student", "teacher"] as const) {
      for (const type of ["announcement", "lesson", "quiz", "assignment", "qa", "membership"] as const) {
        const path = notificationHref(of(type), role).split("?")[0] as string;
        assert.ok(path === `/${role}` || path.startsWith(`/${role}/`), path);
        assert.ok(existsSync(join(SRC, "app", ...path.split("/").filter(Boolean), "page.tsx")), path);
      }
    }
  });
});

describe("the screens", () => {
  it("the full pages exist, are guarded by role, and are titled by their shell", () => {
    const as = (role: "admin" | "teacher" | "student"): AccessState => ({ status: "authenticated", user: { role, status: "approved" } }) as unknown as AccessState;
    for (const role of ["teacher", "student"] as const) {
      const path = NOTIFICATION_ROUTES[role];
      assert.ok(existsSync(join(SRC, "app", role, "notifications", "page.tsx")), path);
      assert.deepEqual(requirementFor(path), { kind: "role", role, status: "approved" });
      assert.equal(decideAccess(as("admin"), path).action, "redirect");
    }
    assert.equal(teacherPageTitle(NOTIFICATION_ROUTES.teacher), "الإشعارات");
    assert.equal(studentPageTitle(NOTIFICATION_ROUTES.student), "الإشعارات");
  });

  it("the badge is shown only for unread items and is bounded", () => {
    assert.equal(badgeText(0), null);
    assert.equal(badgeText(-1), null);
    assert.equal(badgeText(7), "7");
    assert.equal(badgeText(120), "99+");
  });

  it("the bell sits in the shared header, renders nothing for an administrator, and is keyboard operable", () => {
    assert.match(read("components/dashboard/dashboard-header.tsx"), /<NotificationsPopover \/>/);
    const popover = read("features/notifications/components/notifications-popover.tsx");
    assert.match(popover, /user\?\.role === "teacher" \|\| user\?\.role === "student"/);
    assert.match(popover, /if \(!role\) return null;/);
    assert.match(popover, /event\.key !== "Escape"/);
    assert.match(popover, /buttonRef\.current\?\.focus\(\)/);
    assert.match(popover, /aria-expanded=\{isOpen\}/);
    assert.doesNotMatch(popover, /setInterval|WebSocket|EventSource/); // no real-time channel (S7-05)
  });

  it("uses only the project's design tokens: no dark mode, no browser storage, no raw HTML", () => {
    for (const dir of ["features/notifications", "features/announcements"]) {
      for (const entry of readdirSync(join(SRC, dir), { recursive: true })) {
        const name = String(entry);
        if (!/\.tsx?$/.test(name)) continue;
        const source = read(join(dir, name));
        assert.doesNotMatch(source, /dark:|bg-card|destructive|text-primary-foreground/, name);
        assert.doesNotMatch(source, /localStorage|sessionStorage|dangerouslySetInnerHTML/, name);
      }
    }
  });

  it("shows only what the server sent: no private Q&A title or message can be pulled into a preview", () => {
    for (const name of ["notifications-popover.tsx", "notifications-view.tsx"]) {
      const source = read(`features/notifications/components/${name}`);
      assert.doesNotMatch(source, /features\/qa|\/qa\/threads|threadTitle|getThread/, name);
      const shown = new Set([...source.matchAll(/\bitem\.(\w+)/g)].map((m) => m[1] as string));
      for (const field of shown) assert.ok(["id", "title", "body", "read", "createdAt"].includes(field), `${name}: item.${field}`);
    }
    assert.doesNotMatch(read("features/notifications/types.ts"), /threadTitle/);
    const dispatcher = readFileSync(join(BACK, "notification-dispatcher.ts"), "utf8");
    assert.doesNotMatch(dispatcher, /threadTitle/);
  });

  it("the copy is Arabic", () => {
    for (const value of Object.values(NOTIFICATION_COPY)) {
      assert.match(typeof value === "function" ? value(2, 3) : value, ARABIC);
    }
  });
});
