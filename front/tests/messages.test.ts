import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  API_ERROR_MESSAGES,
  FIELD_ISSUE_MESSAGES,
  FIELD_MESSAGE_OVERRIDES,
  fieldErrorsFrom,
  fieldMessage,
  getErrorMessage,
} from "../src/features/auth/messages.ts";

const ARABIC = /[؀-ۿ]/;
const LATIN_WORD = /[A-Za-z]{2,}/;

describe("AC-LANG-01 — the Arabic catalogues", () => {
  it("every API error code has Arabic text and no Latin word", () => {
    for (const [code, text] of Object.entries(API_ERROR_MESSAGES)) {
      assert.match(text, ARABIC, code);
      assert.doesNotMatch(text, LATIN_WORD, code);
    }
  });

  it("every field-issue code has Arabic text", () => {
    for (const [code, text] of Object.entries(FIELD_ISSUE_MESSAGES)) {
      assert.match(text, ARABIC, code);
      assert.doesNotMatch(text, LATIN_WORD, code);
    }
  });

  it("every field-specific override is Arabic", () => {
    for (const [field, byCode] of Object.entries(FIELD_MESSAGE_OVERRIDES)) {
      for (const [code, text] of Object.entries(byCode)) assert.match(text ?? "", ARABIC, `${field}.${code}`);
    }
  });

  it("the codes of the contract are all present", () => {
    // 19 Sprint 1 server codes + 2 of the Sprint 2 teacher-approval contract §5 + 1 of the Sprint 3 groups
    // contract §I (SERVICE_UNAVAILABLE) + 6 of the Sprint 3 student/membership contract §P.5 + GROUP_CAPACITY_REACHED (§P.8)
    // + 11 of the Sprint 4 content contract §9 + NETWORK_ERROR + STUDENT_STATUS_CONFLICT (Sprint 4.5 P2, 04 §U)
    // + the 3 Sprint 7 announcement codes
    assert.equal(Object.keys(API_ERROR_MESSAGES).length, 70);
    assert.equal(Object.keys(FIELD_ISSUE_MESSAGES).length, 13);
  });
});

describe("fieldMessage", () => {
  it("uses the field-specific wording, with item indexes generalised", () => {
    assert.equal(fieldMessage("fullName", "invalid_format"), "اكتب اسمك الكامل من كلمتين على الأقل، بالحروف فقط.");
    assert.equal(fieldMessage("subjects.3", "too_short"), "اسم المادة قصير (حرفان على الأقل).");
    assert.equal(fieldMessage("subjects", "too_few_items"), "أضف مادة واحدة على الأقل.");
  });

  it("falls back to the generic text of the code", () => {
    assert.equal(fieldMessage("email", "invalid_email"), FIELD_ISSUE_MESSAGES.invalid_email);
    assert.equal(fieldMessage("unknownField", "required"), FIELD_ISSUE_MESSAGES.required);
  });

  it("knows the browser-only code", () => {
    assert.equal(fieldMessage("confirmPassword", "password_mismatch"), "كلمتا المرور غير متطابقتين.");
  });
});

describe("the server's English message is never the UI text", () => {
  it("getErrorMessage depends on the code only", () => {
    assert.equal(getErrorMessage({ code: "INVALID_CREDENTIALS" }), "البريد الإلكتروني أو كلمة المرور غير صحيحة.");
    assert.equal(getErrorMessage({ code: "NETWORK_ERROR" }), "تعذّر الاتصال بالخادم. تحقق من الإنترنت وحاول مرة أخرى.");
  });

  it("fieldErrorsFrom maps VALIDATION_ERROR details to Arabic by path and ignores anything else", () => {
    const result = fieldErrorsFrom({
      code: "VALIDATION_ERROR",
      details: [
        { path: "email", code: "invalid_email", message: "Invalid email address" },
        { path: "subjects.2", code: "too_long", message: "Value is too long" },
      ],
    });
    assert.equal(result.email, FIELD_ISSUE_MESSAGES.invalid_email);
    assert.equal(result["subjects.2"], "اسم المادة طويل (50 حرفًا كحد أقصى).");
    assert.deepEqual(fieldErrorsFrom({ code: "NOT_FOUND" }), {});
    assert.deepEqual(fieldErrorsFrom({ code: "VALIDATION_ERROR" }), {});
  });
});
