import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { API_ERROR_MESSAGES, fieldMessage } from "../src/features/auth/messages.ts";
import { decideAccess, requirementFor, ROUTES } from "../src/features/auth/navigation.ts";
import { STUDENT_COPY } from "../src/features/auth/student-copy.ts";
import {
  ageCategoryAllowsRegistration,
  checkGroupCode,
  normalizeGroupCodeInput,
  STUDENT_AGE_OPTIONS,
  validateOptionalPhone,
  validateStudentCompletion,
  type StudentCompletionValues,
} from "../src/features/auth/validation.ts";

/** Sprint 3 completion, Phase 2 — the pure decisions behind the adult student registration screens. */

const ARABIC = /[؀-ۿ]/;
const valid: StudentCompletionValues = {
  fullName: "  سارة   أحمد علي ",
  phone: "",
  password: "Passw0rd-x1",
  confirmPassword: "Passw0rd-x1",
  groupCode: " k7m3-qx9p ",
  ageConfirmed: true,
};

describe("age categories (OD-S3-03)", () => {
  it("three categories, only adult continues, and only when the server allows it", () => {
    assert.deepEqual([...STUDENT_AGE_OPTIONS], ["adult", "minor_13_17", "under_13"]);
    assert.equal(ageCategoryAllowsRegistration("adult", ["adult"]), true);
    assert.equal(ageCategoryAllowsRegistration("adult", []), false); // gate closed on the server
    assert.equal(ageCategoryAllowsRegistration("minor_13_17", ["adult"]), false);
    assert.equal(ageCategoryAllowsRegistration("under_13", ["adult", "under_13" as never]), false);
    assert.equal(ageCategoryAllowsRegistration(null, ["adult"]), false);
  });

  it("the wording never calls a self-declaration verified age and offers no minor form", () => {
    assert.match(STUDENT_COPY.register.ageHint, /إقرار/);
    assert.match(STUDENT_COPY.register.ageHint, /ليس تحققًا رسميًا/);
    assert.match(STUDENT_COPY.complete.ageConfirmationHint, /لا يُعدّ تحققًا رسميًا/);
    assert.match(STUDENT_COPY.register.minor_13_17, /وليّ الأمر/);
    assert.match(STUDENT_COPY.register.minor_13_17, /غير متاحة/);
    assert.match(STUDENT_COPY.register.under_13, /لا يمكن/);
  });
});

describe("group code input (contract §B)", () => {
  it("trim, drop spaces and hyphens, upper-case; exactly 8 symbols of the alphabet; no look-alike mapping", () => {
    assert.equal(normalizeGroupCodeInput(" k7m3-qx9p "), "K7M3QX9P");
    assert.equal(normalizeGroupCodeInput("K7M3 QX9P"), "K7M3QX9P");
    for (const bad of ["K7M3QX9", "K7M3QX9PP", "K7M3QX0P", "K7M3QXOP", "K7M3QX1P", "K7M3QXIP", "رمز", "K7M3QX9!"]) {
      assert.equal(normalizeGroupCodeInput(bad), null, bad);
    }
    assert.deepEqual(checkGroupCode("   "), { ok: false, error: "required" });
    assert.deepEqual(checkGroupCode("abc"), { ok: false, error: "invalid_format" });
  });
});

describe("student completion form", () => {
  it("valid input → exactly the contract's fields; adult category fixed; no phone key when blank", () => {
    const { errors, payload } = validateStudentCompletion(valid, "sara@example.com", "tok");
    assert.deepEqual(errors, {});
    assert.deepEqual(payload, { token: "tok", ageCategory: "adult", fullName: "سارة أحمد علي", password: "Passw0rd-x1", groupCode: "K7M3QX9P" });
  });

  it("the adult declaration is required", () => {
    const { errors, payload } = validateStudentCompletion({ ...valid, ageConfirmed: false }, "sara@example.com", "tok");
    assert.equal(payload, null);
    assert.equal(errors.ageConfirmation, "required");
    assert.match(fieldMessage("ageConfirmation", "required"), /18/);
  });

  it("optional phone: blank is absent; an E.164 phone is sent; an invalid one is refused", () => {
    assert.deepEqual(validateOptionalPhone("  "), { value: null });
    assert.deepEqual(validateOptionalPhone("00201112223334"), { value: "+201112223334" });
    assert.equal(validateOptionalPhone("0101").error, "invalid_phone");
    const withPhone = validateStudentCompletion({ ...valid, phone: "+20 111 222 3334" }, "sara@example.com", "tok");
    assert.equal(withPhone.payload?.phone, "+201112223334");
  });

  it("collects every error at once: name, password policy with email and phone, mismatch, code", () => {
    const { errors } = validateStudentCompletion(
      { fullName: "س", phone: "+201112223334", password: "201112223334", confirmPassword: "x", groupCode: "bad", ageConfirmed: true },
      "sara@example.com",
      "tok",
    );
    assert.deepEqual(errors, { fullName: "too_short", password: "weak_password", confirmPassword: "password_mismatch", groupCode: "invalid_format" });
    assert.equal(validateStudentCompletion({ ...valid, password: "sara1234", confirmPassword: "sara1234" }, "sara1234@example.com", "t").errors.password, "weak_password");
  });
});

describe("routes and guards", () => {
  it("/register/student is a guest page; its check-email page is public", () => {
    assert.equal(ROUTES.registerStudent, "/register/student");
    assert.deepEqual(requirementFor("/register/student"), { kind: "guest" });
    assert.deepEqual(requirementFor("/register/student/check-email"), { kind: "public" });
    const student = { status: "authenticated" as const, user: { role: "student" as const, status: "approved" as const } };
    assert.deepEqual(decideAccess(student, "/register/student"), { action: "redirect", to: "/student" });
    assert.deepEqual(decideAccess(student, "/student"), { action: "render" });
    assert.deepEqual(decideAccess({ status: "unauthenticated", user: null }, "/student"), { action: "redirect", to: "/login?next=%2Fstudent" });
  });
});

describe("Arabic text for the new error codes (contract §P.5)", () => {
  it("every new code has Arabic text without Latin words", () => {
    for (const code of [
      "STUDENT_REGISTRATION_UNAVAILABLE",
      "INVALID_GROUP_CODE",
      "MEMBERSHIP_STATUS_CONFLICT",
      "MEMBERSHIP_REAPPLICATION_TOO_EARLY",
      "MEMBERSHIP_REJOIN_NOT_ALLOWED",
      "STUDENT_PROFILE_MISSING",
    ] as const) {
      assert.match(API_ERROR_MESSAGES[code], ARABIC, code);
      assert.doesNotMatch(API_ERROR_MESSAGES[code], /[A-Za-z]{2,}/, code);
    }
  });

  it("every student registration string is Arabic", () => {
    const walk = (value: unknown, path: string): void => {
      if (typeof value === "string") {
        assert.match(value, ARABIC, path);
        assert.doesNotMatch(value.replace(/K7M3-QX9P/g, ""), /[A-Za-z]{2,}/, path);
      } else if (typeof value === "function") {
        walk((value as (arg: string) => string)("س"), path);
      } else if (value && typeof value === "object") {
        for (const [key, inner] of Object.entries(value)) walk(inner, `${path}.${key}`);
      }
    };
    walk(STUDENT_COPY, "STUDENT_COPY");
  });
});
