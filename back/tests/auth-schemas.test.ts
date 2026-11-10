import { describe, expect, it } from "vitest";
import { ZodError } from "zod";

import {
  completeRegistrationSchema,
  passwordEqualsIdentity,
  registerTeacherSchema,
  resendVerificationSchema,
  verifyEmailSchema,
} from "../src/modules/auth/auth.schemas.js";
import { mapZodIssues, parseBody } from "../src/utils/validation.js";

const TOKEN = "q3R9mB0nT1vYk7d2Fz4sXw8uLpHcAe6JgN5oIiMtVbE";
const valid = () => ({
  token: TOKEN,
  fullName: "أحمد محمود علي",
  phone: "+201012345678",
  password: "Passw0rd-x1",
  subjects: ["الرياضيات", "الفيزياء"],
  gradeLevels: ["grade_10", "grade_11"],
  yearsOfExperience: 8,
  bio: "معلم رياضيات بخبرة طويلة في تدريس المرحلة الثانوية.",
});

function issuesOf(schema: Parameters<typeof parseBody>[0], body: unknown) {
  try {
    parseBody(schema, body);
    return [];
  } catch (error) {
    if (error instanceof ZodError) return mapZodIssues(error.issues).map(({ path, code }) => ({ path, code }));
    throw error;
  }
}
const complete = (overrides: Record<string, unknown>) => issuesOf(completeRegistrationSchema, { ...valid(), ...overrides });
const without = (field: string) => {
  const body: Record<string, unknown> = valid();
  delete body[field];
  return issuesOf(completeRegistrationSchema, body);
};

describe("registerTeacherSchema (§4.1, v0.4): the email is the ONLY field", () => {
  it("accepts and normalises an email", () => {
    expect(parseBody(registerTeacherSchema, { email: "  Ahmed@Example.COM " })).toEqual({ email: "ahmed@example.com" });
  });

  it.each([
    [{}, [{ path: "email", code: "required" }]],
    [{ email: "not-an-email" }, [{ path: "email", code: "invalid_email" }]],
    [{ email: "a b@example.com" }, [{ path: "email", code: "invalid_email" }]],
    [{ email: 5 }, [{ path: "email", code: "invalid_type" }]],
    [{ email: `${"a".repeat(250)}@x.com` }, [{ path: "email", code: "too_long" }]],
  ])("%j → %j", (body, expected) => {
    expect(issuesOf(registerTeacherSchema, body)).toEqual(expected);
  });

  it.each(["password", "fullName", "phone", "role", "status", "subjects", "bio", "token", "emailVerified", "_id"])(
    "any other field (%s) is rejected as unrecognized_key, so nothing an unverified requester sends can be stored (AC-REG-06)",
    (key) => {
      expect(issuesOf(registerTeacherSchema, { email: "a@b.co", [key]: "SECRET-VALUE" })).toEqual([{ path: key, code: "unrecognized_key" }]);
    },
  );

  it("the issue never contains the submitted value", () => {
    try {
      parseBody(registerTeacherSchema, { email: "a@b.co", password: "SECRET-PASSWORD-123" });
      expect.unreachable();
    } catch (error) {
      expect(JSON.stringify(mapZodIssues((error as ZodError).issues))).not.toContain("SECRET-PASSWORD-123");
    }
  });
});

describe("completeRegistrationSchema: a valid body and normalisation (AC-CMP-03)", () => {
  it("accepts the sample body unchanged", () => {
    expect(parseBody(completeRegistrationSchema, valid())).toEqual(valid());
  });

  it("collapses whitespace in names and subjects, de-duplicates subjects case-insensitively and grade levels", () => {
    const out = parseBody(completeRegistrationSchema, {
      ...valid(),
      fullName: "  أحمد \t  محمود  علي ",
      subjects: ["Math", "  math ", "MATH", "الرياضيات  العامة", "الرياضيات العامة"],
      gradeLevels: ["grade_1", "grade_1", "university", "grade_1"],
    });
    expect(out.fullName).toBe("أحمد محمود علي");
    expect(out.subjects).toEqual(["Math", "الرياضيات العامة"]);
    expect(out.gradeLevels).toEqual(["grade_1", "university"]);
  });

  it("trims the bio and the phone, normalises CRLF, keeps a line feed, does not trim the password", () => {
    const out = parseBody(completeRegistrationSchema, { ...valid(), bio: `  ${"أ".repeat(10)}\r\n${"ب".repeat(10)}  `, phone: " +201012345678 ", password: " Passw0rd-x1 " });
    expect(out.bio).toBe(`${"أ".repeat(10)}\n${"ب".repeat(10)}`);
    expect(out.phone).toBe("+201012345678");
    expect(out.password).toBe(" Passw0rd-x1 ");
  });

  it("accepts Arabic letters, digits and the allowed punctuation in names and subjects", () => {
    expect(complete({ fullName: "عبد الرحمن بن عوف" })).toEqual([]);
    expect(complete({ fullName: "Mary-Jane O'Neil Jr." })).toEqual([]);
    expect(complete({ subjects: ["C++", "R&D 101", "Pre-Calculus", "اللغة العربية"] })).toEqual([]);
  });
});

describe("AC-CMP-04: every invalid field yields the contract's path and code", () => {
  it.each([
    ["token", "required"],
    ["fullName", "required"],
    ["phone", "required"],
    ["password", "required"],
    ["subjects", "required"],
    ["gradeLevels", "required"],
    ["yearsOfExperience", "required"],
    ["bio", "required"],
  ])("%s missing → %s", (field, code) => {
    expect(without(field)).toEqual([{ path: field, code }]);
  });

  it.each([
    ["one word", "أحمد", "invalid_format"],
    ["two characters", "أب", "too_short"],
    ["101 characters", `${"أ".repeat(50)} ${"ب".repeat(50)}`, "too_long"],
    ["digits", "أحمد 123", "invalid_format"],
    ["symbols", "أحمد <b> علي", "invalid_format"],
    ["a leading dot", ".أحمد علي", "invalid_format"],
    ["only spaces", "      ", "too_short"],
  ])("fullName %s → %s", (_label, fullName, code) => {
    expect(complete({ fullName })).toEqual([{ path: "fullName", code }]);
  });

  it("fullName: 100 characters is allowed", () => {
    expect(complete({ fullName: `${"أ".repeat(49)} ${"ب".repeat(50)}` })).toEqual([]);
  });

  it.each(["0101234567", "+0101234567", "+2010123", "+2010123456789012", "+20 101 234 5678", "٠١٠١٢٣٤٥٦٧", "tel:+201012345678", ""])("phone %j → invalid_phone", (phone) => {
    expect(complete({ phone })).toEqual([{ path: "phone", code: "invalid_phone" }]);
  });

  it.each([
    ["short1", "too_short"],
    ["allletters", "weak_password"],
    ["12345678", "weak_password"],
    ["a".repeat(129), "too_long"],
    ["ا1".repeat(65), "too_long"],
  ])("password %j → %s", (password, code) => {
    expect(complete({ password })).toEqual([{ path: "password", code }]);
  });

  it("password: 8 and 128 characters are the limits; Arabic letters and Arabic-Indic digits count", () => {
    expect(complete({ password: "abcdefg1" })).toEqual([]);
    expect(complete({ password: `${"a".repeat(127)}1` })).toEqual([]);
    expect(complete({ password: "كلمة٥سر" })).toEqual([{ path: "password", code: "too_short" }]);
    expect(complete({ password: "كلمة٥سرية" })).toEqual([]);
  });

  it("an oversized password fails on length and never reaches the policy checks (hasher is never called)", () => {
    expect(complete({ password: "a1".repeat(5000) })).toEqual([{ path: "password", code: "too_long" }]);
  });

  it("passwordEqualsIdentity: the local part (any case) and the phone digits are refused", () => {
    expect(passwordEqualsIdentity("abcdefg1", "abcdefg1@example.com", "+201012345678")).toBe(true);
    expect(passwordEqualsIdentity("Passw0rd1", "passw0rd1@example.com", "+201012345678")).toBe(true);
    expect(passwordEqualsIdentity("201012345678", "x@example.com", "+201012345678")).toBe(true);
    expect(passwordEqualsIdentity("Another-Pw-9", "ahmed@example.com", "+201012345678")).toBe(false);
  });

  it("subjects: [] → too_few_items; 11 distinct → too_many_items; duplicates are counted once", () => {
    expect(complete({ subjects: [] })).toEqual([{ path: "subjects", code: "too_few_items" }]);
    expect(complete({ subjects: Array.from({ length: 11 }, (_v, i) => `مادة ${i + 1}`) })).toEqual([{ path: "subjects", code: "too_many_items" }]);
    expect(complete({ subjects: [...Array.from({ length: 10 }, (_v, i) => `مادة ${i + 1}`), "مادة 1", "مادة 2"] })).toEqual([]);
  });

  it("subjects: item errors carry the item's index", () => {
    expect(complete({ subjects: ["الرياضيات", "ا", "x".repeat(51), "bad<char>"] })).toEqual([
      { path: "subjects.1", code: "too_short" },
      { path: "subjects.2", code: "too_long" },
      { path: "subjects.3", code: "invalid_format" },
    ]);
    expect(complete({ subjects: ["الرياضيات", 5] })).toEqual([{ path: "subjects.1", code: "invalid_type" }]);
    expect(complete({ subjects: "الرياضيات" })).toEqual([{ path: "subjects", code: "invalid_type" }]);
  });

  it("gradeLevels: grade_13 → invalid_enum at its index; [] → too_few_items", () => {
    expect(complete({ gradeLevels: ["grade_10", "grade_13"] })).toEqual([{ path: "gradeLevels.1", code: "invalid_enum" }]);
    expect(complete({ gradeLevels: [] })).toEqual([{ path: "gradeLevels", code: "too_few_items" }]);
    expect(complete({ gradeLevels: "grade_1" })).toEqual([{ path: "gradeLevels", code: "invalid_type" }]);
  });

  it.each([
    [-1, "out_of_range"],
    [61, "out_of_range"],
    ["5", "invalid_type"],
    [2.5, "invalid_type"],
    [null, "invalid_type"],
    [true, "invalid_type"],
  ])("yearsOfExperience %j → %s", (yearsOfExperience, code) => {
    expect(complete({ yearsOfExperience })).toEqual([{ path: "yearsOfExperience", code }]);
  });

  it("yearsOfExperience: 0 and 60 are allowed", () => {
    expect(complete({ yearsOfExperience: 0 })).toEqual([]);
    expect(complete({ yearsOfExperience: 60 })).toEqual([]);
  });

  it.each([
    ["19 characters", "ا".repeat(19), "too_short"],
    ["501 characters", "ا".repeat(501), "too_long"],
    ["a NUL character", `${"ا".repeat(30)}\u0000`, "invalid_format"],
    ["a tab", `${"ا".repeat(30)}\tx`, "invalid_format"],
    ["an escape character", `${"ا".repeat(30)}\u001Bx`, "invalid_format"],
  ])("bio %s → %s", (_label, bio, code) => {
    expect(complete({ bio })).toEqual([{ path: "bio", code }]);
  });

  it("bio: 20 and 500 characters, a line feed and HTML-looking text are accepted (plain text, never interpreted)", () => {
    expect(complete({ bio: "ا".repeat(20) })).toEqual([]);
    expect(complete({ bio: "ا".repeat(500) })).toEqual([]);
    expect(complete({ bio: `${"ا".repeat(30)}\nسطر ثانٍ` })).toEqual([]);
    expect(parseBody(completeRegistrationSchema, { ...valid(), bio: "<b>معلم</b> خبرة طويلة في تدريس الرياضيات" }).bio).toContain("<b>");
  });
});

describe("AC-CMP-04 / AC-RB1-02: unknown fields are rejected, never ignored — the email is not a field", () => {
  it.each([
    ["email", "victim@example.com"],
    ["role", "admin"],
    ["status", "approved"],
    ["emailVerified", true],
    ["_id", "665f1c2e8b3a4d0012a1b2c3"],
    ["passwordHash", "x"],
    ["schemaVersion", 2],
    ["userId", "x"],
  ])("adding %s → unrecognized_key at that key", (key, value) => {
    expect(complete({ [key]: value })).toEqual([{ path: key, code: "unrecognized_key" }]);
  });

  it("reports every unknown key, and the issue never contains the submitted value", () => {
    try {
      parseBody(completeRegistrationSchema, { ...valid(), role: "SECRET-ROLE-VALUE", status: "SECRET-STATUS-VALUE" });
      expect.unreachable();
    } catch (error) {
      const issues = mapZodIssues((error as ZodError).issues);
      expect(issues.map((i) => i.path).sort()).toEqual(["role", "status"]);
      expect(JSON.stringify(issues)).not.toMatch(/SECRET/);
    }
  });

  it.each([null, [], "text", 5, undefined])("a body that is not an object (%j) is rejected", (body) => {
    expect(issuesOf(completeRegistrationSchema, body).length).toBeGreaterThan(0);
    expect(issuesOf(registerTeacherSchema, body).length).toBeGreaterThan(0);
  });

  it("__proto__ / constructor keys do not pollute and are rejected as unknown keys", () => {
    const body = JSON.parse('{"__proto__": {"role": "admin"}, "constructor": 1}');
    expect(issuesOf(completeRegistrationSchema, { ...valid(), ...body }).some((i) => i.code === "unrecognized_key")).toBe(true);
    expect(({} as Record<string, unknown>).role).toBeUndefined();
  });
});

describe("issue texts are the fixed developer messages, never the submitted values", () => {
  it("a custom-coded issue carries the catalogue text for its code", () => {
    try {
      parseBody(completeRegistrationSchema, { ...valid(), fullName: "أحمد", phone: "0101" });
      expect.unreachable();
    } catch (error) {
      expect(mapZodIssues((error as ZodError).issues).map((issue) => issue.message)).toEqual(["Value has an invalid format", "Invalid phone number"]);
    }
  });

  it("no issue text contains any submitted value", () => {
    try {
      parseBody(completeRegistrationSchema, { ...valid(), fullName: "BAD-NAME-123", phone: "BAD-PHONE", password: "BAD", bio: "BAD-BIO" });
      expect.unreachable();
    } catch (error) {
      expect(JSON.stringify(mapZodIssues((error as ZodError).issues))).not.toMatch(/BAD/);
    }
  });
});

describe("verifyEmailSchema (§4.2, AC-VER-04)", () => {
  it("accepts any non-empty string token (whether it is a real token is decided later)", () => {
    expect(parseBody(verifyEmailSchema, { token: TOKEN })).toEqual({ token: TOKEN });
    expect(parseBody(verifyEmailSchema, { token: "not a token at all" }).token).toBe("not a token at all");
  });

  it.each([
    [{}, [{ path: "token", code: "required" }]],
    [{ token: "" }, [{ path: "token", code: "too_short" }]],
    [{ token: 5 }, [{ path: "token", code: "invalid_type" }]],
    [{ token: null }, [{ path: "token", code: "invalid_type" }]],
    [{ token: ["a"] }, [{ path: "token", code: "invalid_type" }]],
    [{ token: "a", extra: 1 }, [{ path: "extra", code: "unrecognized_key" }]],
  ])("%j → VALIDATION_ERROR issues", (body, expected) => {
    expect(issuesOf(verifyEmailSchema, body)).toEqual(expected);
  });
});

describe("resendVerificationSchema (§4.3)", () => {
  it("normalises the email", () => {
    expect(parseBody(resendVerificationSchema, { email: " Ahmed@Example.COM " })).toEqual({ email: "ahmed@example.com" });
  });

  it.each([
    [{}, [{ path: "email", code: "required" }]],
    [{ email: "nope" }, [{ path: "email", code: "invalid_email" }]],
    [{ email: 5 }, [{ path: "email", code: "invalid_type" }]],
    [{ email: `${"a".repeat(250)}@x.com` }, [{ path: "email", code: "too_long" }]],
    [{ email: "a@b.co", role: "admin" }, [{ path: "role", code: "unrecognized_key" }]],
  ])("%j → issues", (body, expected) => {
    expect(issuesOf(resendVerificationSchema, body)).toEqual(expected);
  });
});
