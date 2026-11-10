import { Types } from "mongoose";
import { describe, expect, it } from "vitest";

import { toAuthUser } from "../src/modules/auth/auth-user.mapper.js";
import { isFrontendInitiated } from "../src/modules/auth/frontend-initiated.js";
import { User } from "../src/modules/auth/models/user.model.js";

const ALLOWED = "http://localhost:3000";

describe("AC-DEV-02: isFrontendInitiated truth table (§2.11.3 S-2)", () => {
  const run = (headers: { origin?: string | string[]; secFetchSite?: string | string[]; referer?: string | string[] }) =>
    isFrontendInitiated({ origin: headers.origin, secFetchSite: headers.secFetchSite, referer: headers.referer, allowedOrigin: ALLOWED });

  it.each<[string, Parameters<typeof run>[0], boolean]>([
    ["Origin equals the allowed origin", { origin: ALLOWED }, true],
    ["Origin equals the allowed origin, other headers ignored", { origin: ALLOWED, secFetchSite: "cross-site", referer: "http://evil.example/" }, true],
    ["a foreign Origin", { origin: "http://evil.example" }, false],
    ["a foreign Origin even with same-origin and an allowed Referer", { origin: "http://evil.example", secFetchSite: "same-origin", referer: `${ALLOWED}/` }, false],
    ["Origin: null", { origin: "null" }, false],
    ["an empty Origin", { origin: "" }, false],
    ["Origin differing by port", { origin: "http://localhost:3001" }, false],
    ["Origin differing by scheme", { origin: "https://localhost:3000" }, false],
    ["Origin differing by case", { origin: "HTTP://LOCALHOST:3000" }, false],
    ["Origin with a trailing slash", { origin: `${ALLOWED}/` }, false],
    ["several Origin values", { origin: [ALLOWED, ALLOWED] }, false],
    ["no Origin, same-origin, allowed Referer", { secFetchSite: "same-origin", referer: `${ALLOWED}/teacher?x=1` }, true],
    ["no Origin, same-origin, foreign Referer", { secFetchSite: "same-origin", referer: "http://evil.example/" }, false],
    ["no Origin, same-origin, no Referer", { secFetchSite: "same-origin" }, false],
    ["no Origin, same-origin, an unparsable Referer", { secFetchSite: "same-origin", referer: "not a url" }, false],
    ["no Origin, same-site", { secFetchSite: "same-site", referer: `${ALLOWED}/` }, false],
    ["no Origin, cross-site", { secFetchSite: "cross-site", referer: `${ALLOWED}/` }, false],
    ["no Origin, none (top-level navigation)", { secFetchSite: "none", referer: `${ALLOWED}/` }, false],
    ["no Origin, no Sec-Fetch-Site", { referer: `${ALLOWED}/` }, false],
    ["no headers at all", {}, false],
    ["several Sec-Fetch-Site values", { secFetchSite: ["same-origin", "same-origin"], referer: `${ALLOWED}/` }, false],
    ["several Referer values", { secFetchSite: "same-origin", referer: [`${ALLOWED}/`, `${ALLOWED}/`] }, false],
  ])("%s → %s", (_label, headers, expected) => {
    expect(run(headers)).toBe(expected);
  });
});

describe("toAuthUser: the allow-list mapper (§6.4)", () => {
  const createdAt = new Date("2026-11-09T18:10:01.269Z");
  const base = {
    _id: new Types.ObjectId("665f1c2e8b3a4d0012a1b2c3"),
    fullName: "أحمد محمود علي",
    email: "ahmed@example.com",
    phone: "+201012345678",
    role: "teacher" as const,
    status: "approved" as const,
    emailVerifiedAt: new Date("2026-11-09T18:20:00.000Z"),
    createdAt,
    lastLoginAt: new Date("2026-11-09T19:00:00.000Z"),
  };
  const profile = { subjects: ["الرياضيات"], gradeLevels: ["grade_10" as const], yearsOfExperience: 8, bio: "x".repeat(30) };

  it("produces exactly the AuthUser of the contract (§7.1) for a teacher with a profile", () => {
    expect(toAuthUser(base, profile)).toEqual({
      id: "665f1c2e8b3a4d0012a1b2c3",
      fullName: "أحمد محمود علي",
      email: "ahmed@example.com",
      phone: "+201012345678",
      role: "teacher",
      status: "approved",
      emailVerified: true,
      createdAt: "2026-11-09T18:10:01.269Z",
      lastLoginAt: "2026-11-09T19:00:00.000Z",
      teacherProfile: { subjects: ["الرياضيات"], gradeLevels: ["grade_10"], yearsOfExperience: 8, bio: "x".repeat(30) },
    });
  });

  it("emailVerified is false until emailVerifiedAt is set; lastLoginAt and phone default to null", () => {
    const dto = toAuthUser({ ...base, status: "pending_verification", emailVerifiedAt: null, lastLoginAt: null, phone: undefined });
    expect(dto).toMatchObject({ emailVerified: false, lastLoginAt: null, phone: null });
  });

  it("teacherProfile appears only for teachers, and only when a profile is given", () => {
    expect(toAuthUser(base)).not.toHaveProperty("teacherProfile");
    expect(toAuthUser({ ...base, role: "student" }, profile)).not.toHaveProperty("teacherProfile");
    expect(toAuthUser({ ...base, role: "admin" }, profile)).not.toHaveProperty("teacherProfile");
  });

  it("copies nothing else, even from a full database document carrying every secret", () => {
    const hostile = {
      ...base,
      passwordHash: "$argon2id$secret",
      passwordChangedAt: createdAt,
      emailVerification: { tokenHash: "f".repeat(64), expiresAt: createdAt },
      statusChangedBy: new Types.ObjectId(),
      statusReason: "private admin note",
      schemaVersion: 1,
      updatedAt: createdAt,
      __v: 0,
    };
    const dto = toAuthUser(hostile, { ...profile, _id: new Types.ObjectId(), userId: new Types.ObjectId(), schemaVersion: 1 } as never);
    expect(Object.keys(dto).sort()).toEqual(["createdAt", "email", "emailVerified", "fullName", "id", "lastLoginAt", "phone", "role", "status", "teacherProfile"]);
    expect(Object.keys(dto.teacherProfile as object).sort()).toEqual(["bio", "gradeLevels", "subjects", "yearsOfExperience"]);
    expect(JSON.stringify(dto)).not.toMatch(/argon2|private admin note|tokenHash|schemaVersion|_id|userId/);
  });

  it("the Mongoose document type exposes the secrets only through select:false paths (so the mapper cannot receive them by accident)", () => {
    expect(User.schema.path("passwordHash").options.select).toBe(false);
  });

  it("does not alias the profile's arrays", () => {
    const source = { ...profile, subjects: ["a1"] };
    const dto = toAuthUser(base, source);
    dto.teacherProfile?.subjects.push("changed");
    expect(source.subjects).toEqual(["a1"]);
  });
});
