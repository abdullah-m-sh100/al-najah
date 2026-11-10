import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  errorFor,
  issuesToFieldErrors,
  normalizeDigits,
  normalizePhone,
  normalizeSubjects,
  validateBio,
  validateEmail,
  validateFullName,
  validateLogin,
  validateNewPassword,
  validatePhone,
  validateCompletion,
  validateEmailRequest,
  validateYearsOfExperience,
  type CompletionFormValues,
} from "../src/features/auth/validation.ts";

const EMAIL = "ahmed@example.com";
const TOKEN = "q3R9mB0nT1vYk7d2Fz4sXw8uLpHcAe6JgN5oIiMtVbE";

const valid: CompletionFormValues = {
  fullName: "أحمد محمود علي",
  phone: "+201012345678",
  password: "Correct-Horse-9",
  confirmPassword: "Correct-Horse-9",
  subjects: ["الرياضيات", "الفيزياء"],
  gradeLevels: ["grade_10", "grade_11"],
  yearsOfExperience: "8",
  bio: "معلم رياضيات للمرحلة الثانوية مهتم بالتحضير للاختبارات.",
};

const errorsOf = (patch: Partial<CompletionFormValues>) => validateCompletion({ ...valid, ...patch }, EMAIL, TOKEN).errors;

describe("validateEmailRequest (step 1 of the email-first flow, contract v0.4 §4.1)", () => {
  it("the payload is the email and NOTHING else", () => {
    const { errors, payload } = validateEmailRequest({ email: "  Ahmed@Example.COM " });
    assert.deepEqual(errors, {});
    assert.deepEqual(payload, { email: "ahmed@example.com" });
    assert.deepEqual(Object.keys(payload ?? {}), ["email"]);
  });

  it("reports the contract codes and returns no payload", () => {
    assert.deepEqual(validateEmailRequest({ email: "" }), { errors: { email: "required" }, payload: null });
    assert.deepEqual(validateEmailRequest({ email: "not-an-email" }), { errors: { email: "invalid_email" }, payload: null });
    assert.equal(validateEmailRequest({ email: `${"a".repeat(250)}@x.com` }).errors.email, "too_long");
  });
});

describe("validateCompletion (step 3, contract v0.4 §4.3a)", () => {
  it("accepts a valid form and builds the exact API payload (no confirmPassword)", () => {
    const { errors, payload } = validateCompletion(valid, EMAIL, TOKEN);
    assert.deepEqual(errors, {});
    assert.deepEqual(payload, {
      token: TOKEN,
      fullName: "أحمد محمود علي",
      phone: "+201012345678",
      password: "Correct-Horse-9",
      subjects: ["الرياضيات", "الفيزياء"],
      gradeLevels: ["grade_10", "grade_11"],
      yearsOfExperience: 8,
      bio: "معلم رياضيات للمرحلة الثانوية مهتم بالتحضير للاختبارات.",
    });
    assert.equal("confirmPassword" in (payload ?? {}), false);
    assert.equal("email" in (payload ?? {}), false); // the email comes from the token, never from the form
  });

  it("normalises before sending: spaces collapsed, Arabic digits and 00 prefix handled", () => {
    const { payload } = validateCompletion({
      ...valid,
      fullName: "  أحمد   محمود  علي ",
      phone: "٠٠٢٠١٠١٢٣٤٥٦٧٨",
      yearsOfExperience: " ٨ ",
      subjects: ["الرياضيات", "  الرياضيات ", "رياضيات   متقدمة", ""],
    }, EMAIL, TOKEN);
    assert.equal(payload?.fullName, "أحمد محمود علي");
    assert.equal(payload?.phone, "+201012345678");
    assert.equal(payload?.yearsOfExperience, 8);
    assert.deepEqual(payload?.subjects, ["الرياضيات", "رياضيات متقدمة"]);
  });

  it("returns no payload when anything is wrong", () => {
    assert.equal(validateCompletion({ ...valid, bio: "" }, EMAIL, TOKEN).payload, null);
  });

  it("AC-REG-07 codes: fullName", () => {
    assert.equal(errorsOf({ fullName: "" }).fullName, "required");
    assert.equal(errorsOf({ fullName: "أح" }).fullName, "too_short"); // 2 characters
    assert.equal(errorsOf({ fullName: "أحمد" }).fullName, "invalid_format"); // long enough, but one word
    assert.equal(errorsOf({ fullName: "أحمد" + "د".repeat(200) + " علي" }).fullName, "too_long");
    assert.equal(errorsOf({ fullName: "أحمدعلي" }).fullName, "invalid_format"); // one word
    assert.equal(errorsOf({ fullName: "أحمد 123" }).fullName, "invalid_format"); // digits
    assert.equal(errorsOf({ fullName: "أحمد <b>" }).fullName, "invalid_format");
    assert.equal(errorsOf({ fullName: "عبد الله بن عمر" }).fullName, undefined);
    assert.equal(errorsOf({ fullName: "Anne-Marie O'Neil Jr." }).fullName, undefined);
  });

  it("AC-CMP-04 codes: phone (the email is validated by the request step)", () => {
    assert.equal(validateEmailRequest({ email: "a@b" }).errors.email, "invalid_email");
    assert.equal(errorsOf({ phone: "0101234567" }).phone, "invalid_phone");
    assert.equal(errorsOf({ phone: "+0123456789" }).phone, "invalid_phone");
    assert.equal(errorsOf({ phone: "+12345" }).phone, "invalid_phone");
    assert.equal(errorsOf({ phone: "+1234567890123456" }).phone, "invalid_phone");
    assert.equal(errorsOf({ phone: "" }).phone, "required");
  });

  it("AC-REG-07 codes: password and confirmation", () => {
    assert.equal(errorsOf({ password: "short1", confirmPassword: "short1" }).password, "too_short");
    assert.equal(errorsOf({ password: "allletters", confirmPassword: "allletters" }).password, "weak_password");
    assert.equal(errorsOf({ password: "12345678", confirmPassword: "12345678" }).password, "weak_password");
    assert.equal(errorsOf({ password: "a1".repeat(65), confirmPassword: "a1".repeat(65) }).password, "too_long");
    assert.equal(errorsOf({ password: "", confirmPassword: "" }).password, "required");
    assert.equal(errorsOf({ confirmPassword: "different-1" }).confirmPassword, "password_mismatch");
    assert.equal(errorsOf({}).confirmPassword, undefined);
  });

  it("an Arabic password with a digit satisfies the policy (Arabic letters count)", () => {
    assert.equal(validateNewPassword("كلمةسر123", "a@b.co", "+201012345678"), undefined);
  });

  it("a password equal to the email local part or the phone digits is weak", () => {
    assert.equal(validateNewPassword("ahmed2024", "ahmed2024@example.com", "+201012345678"), "weak_password");
    assert.equal(validateNewPassword("AHMED2024", "ahmed2024@example.com", "+201012345678"), "weak_password");
    assert.equal(validateNewPassword("201012345678", "a@b.co", "+201012345678"), "weak_password");
  });

  it("AC-REG-07 codes: subjects, grade levels, years, bio", () => {
    assert.equal(errorsOf({ subjects: [] }).subjects, "too_few_items");
    assert.equal(errorsOf({ subjects: ["", "  "] }).subjects, "too_few_items");
    assert.equal(errorsOf({ subjects: Array.from({ length: 11 }, (_, i) => `مادة ${i + 10}`) }).subjects, "too_many_items");
    assert.equal(errorsOf({ subjects: ["ر"] })["subjects.0"], "too_short");
    assert.equal(errorsOf({ subjects: ["م".repeat(51)] })["subjects.0"], "too_long");
    assert.equal(errorsOf({ subjects: ["مادة <script>"] })["subjects.0"], "invalid_format");
    assert.equal(errorsOf({ subjects: ["لغة & أدب", "فيزياء-2", "C++ ‏برمجة"] })["subjects.0"], undefined);
    assert.equal(errorsOf({ gradeLevels: [] }).gradeLevels, "too_few_items");
    assert.equal(errorsOf({ yearsOfExperience: "-1" }).yearsOfExperience, "invalid_type");
    assert.equal(errorsOf({ yearsOfExperience: "61" }).yearsOfExperience, "out_of_range");
    assert.equal(errorsOf({ yearsOfExperience: "2.5" }).yearsOfExperience, "invalid_type");
    assert.equal(errorsOf({ yearsOfExperience: "خمس" }).yearsOfExperience, "invalid_type");
    assert.equal(errorsOf({ yearsOfExperience: "" }).yearsOfExperience, "required");
    assert.equal(errorsOf({ yearsOfExperience: "0" }).yearsOfExperience, undefined);
    assert.equal(errorsOf({ yearsOfExperience: "60" }).yearsOfExperience, undefined);
    assert.equal(errorsOf({ bio: "قصيرة" }).bio, "too_short");
    assert.equal(errorsOf({ bio: "ن".repeat(501) }).bio, "too_long");
    assert.equal(errorsOf({ bio: valid.bio + "\u0000" }).bio, "invalid_format");
    assert.equal(errorsOf({ bio: "سطر أول طويل بما يكفي\nسطر ثانٍ" }).bio, undefined);
  });

  it("reports every error at once, not just the first", () => {
    const { errors } = validateCompletion({ ...valid, fullName: "", phone: "1", bio: "" }, EMAIL, TOKEN);
    assert.deepEqual(Object.keys(errors).sort(), ["bio", "fullName", "phone"]);
  });

  it("the password must not equal the local part of the email the token belongs to", () => {
    assert.equal(validateCompletion({ ...valid, password: "ahmed1234", confirmPassword: "ahmed1234" }, "ahmed1234@example.com", TOKEN).errors.password, "weak_password");
    assert.equal(validateCompletion({ ...valid, password: "ahmed1234", confirmPassword: "ahmed1234" }, EMAIL, TOKEN).errors.password, undefined);
  });
});

describe("normalisers", () => {
  it("normalizeDigits converts Arabic-Indic and Persian digits only", () => {
    assert.equal(normalizeDigits("٠١٢٣٤٥٦٧٨٩"), "0123456789");
    assert.equal(normalizeDigits("۰۱۲۳۴۵۶۷۸۹"), "0123456789");
    assert.equal(normalizeDigits("abc ١٢"), "abc 12");
  });

  it("normalizePhone strips separators and turns a leading 00 into +, without inventing a country code", () => {
    assert.equal(normalizePhone("+20 (101) 234-5678"), "+201012345678");
    assert.equal(normalizePhone("0020 101 234 5678"), "+201012345678");
    assert.equal(normalizePhone("01012345678"), "01012345678"); // stays invalid: the user must type a country code
    assert.equal(validatePhone("01012345678").error, "invalid_phone");
    assert.equal(normalizePhone("‎+201012345678‏"), "+201012345678");
  });

  it("normalizeSubjects dedupes case-insensitively and keeps first-seen order", () => {
    assert.deepEqual(normalizeSubjects(["Math", "math ", "Physics", "MATH", " "]), ["Math", "Physics"]);
  });
});

describe("single-field validators", () => {
  it("validateEmail returns the normalised value", () => {
    assert.deepEqual(validateEmail(" A@B.CO "), { value: "a@b.co" });
  });

  it("validateFullName / validateBio / validateYearsOfExperience return the value they validated", () => {
    assert.equal(validateFullName("  سعد   الغامدي ").value, "سعد الغامدي");
    assert.equal(validateBio("  نبذة مناسبة الطول للتجربة  ").value, "نبذة مناسبة الطول للتجربة");
    assert.equal(validateYearsOfExperience("٧").value, 7);
  });
});

describe("validateLogin", () => {
  it("accepts any non-empty password up to 128 characters (the policy is not applied at login)", () => {
    const { errors, payload } = validateLogin({ email: " Ahmed@Example.com ", password: "weak" });
    assert.deepEqual(errors, {});
    assert.deepEqual(payload, { email: "ahmed@example.com", password: "weak" });
  });

  it("does not trim the password and rejects empty / too long", () => {
    assert.equal(validateLogin({ email: "a@b.co", password: "  x  " }).payload?.password, "  x  ");
    assert.equal(validateLogin({ email: "a@b.co", password: "" }).errors.password, "required");
    assert.equal(validateLogin({ email: "a@b.co", password: "x".repeat(129) }).errors.password, "too_long");
    assert.equal(validateLogin({ email: "", password: "x" }).errors.email, "required");
    assert.equal(validateLogin({ email: "bad", password: "x" }).errors.email, "invalid_email");
  });
});

describe("server issues", () => {
  it("issuesToFieldErrors keeps the first issue per path", () => {
    assert.deepEqual(
      issuesToFieldErrors([
        { path: "email", code: "invalid_email", message: "x" },
        { path: "email", code: "too_long", message: "y" },
        { path: "subjects.2", code: "too_short", message: "z" },
      ]),
      { email: "invalid_email", "subjects.2": "too_short" },
    );
  });

  it("errorFor falls back to an item error of the field", () => {
    assert.equal(errorFor({ "subjects.1": "too_short" }, "subjects"), "too_short");
    assert.equal(errorFor({ subjects: "too_few_items", "subjects.1": "too_short" }, "subjects"), "too_few_items");
    assert.equal(errorFor({ email: "required" }, "subjects"), undefined);
    assert.equal(errorFor({ "subjectsX.1": "too_short" }, "subjects"), undefined);
  });
});
