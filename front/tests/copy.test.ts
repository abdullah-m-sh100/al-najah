import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { COPY, GRADE_LEVEL_LABELS } from "../src/features/auth/copy.ts";

/** Every user-visible string of the authentication screens, including the ones built by functions. */
function strings(value: unknown, path = "COPY"): Array<[string, string]> {
  if (typeof value === "string") return [[path, value]];
  if (typeof value === "function") return strings((value as (n: number) => unknown)(7), `${path}()`);
  if (typeof value === "object" && value !== null) {
    return Object.entries(value).flatMap(([key, inner]) => strings(inner, `${path}.${key}`));
  }
  return [];
}

const ARABIC = /[؀-ۿ]/;
const LATIN_WORD = /[A-Za-z]{2,}/;

describe("AC-LANG-01/02: every authentication string is Arabic (contract §12)", () => {
  const all = [...strings(COPY), ...strings(GRADE_LEVEL_LABELS, "GRADE_LEVEL_LABELS")];

  it("covers a meaningful number of strings", () => {
    assert.ok(all.length > 100, `only ${all.length} strings`);
  });

  it("each string contains Arabic letters", () => {
    // A string that is only a number and punctuation (the biography counter "7 / 500") has no words to translate.
    const offenders = all.filter(([, text]) => /\p{L}/u.test(text) && !ARABIC.test(text)).map(([path]) => path);
    assert.deepEqual(offenders, []);
  });

  it("no string contains an English word", () => {
    const offenders = all.filter(([, text]) => LATIN_WORD.test(text)).map(([path, text]) => `${path}: ${text}`);
    assert.deepEqual(offenders, []);
  });

  it("uses Western digits only (L-10)", () => {
    const offenders = all.filter(([, text]) => /[٠-٩۰-۹]/.test(text)).map(([path]) => path);
    assert.deepEqual(offenders, []);
  });
});

describe("the email-first flow's copy (contract v0.4 §7.5)", () => {
  it("the first step asks for the email only: no password or profile wording", () => {
    const keys = Object.keys(COPY.register).sort();
    assert.deepEqual(keys, ["email", "emailHint", "emailPlaceholder", "haveAccount", "loginLink", "submit", "submitting", "subtitle", "title"]);
  });

  it("never states unconditionally that an email was sent or that an account was created at step 1", () => {
    for (const text of [COPY.checkEmail.sentPrefix, COPY.checkEmail.sentNoEmail, COPY.resend.sent]) {
      assert.match(text, /إن كان/);
    }
    assert.doesNotMatch(COPY.checkEmail.sentNoEmail, /تم إنشاء حسابك/);
  });

  it("the final form and its outcomes exist: expired, invalid, exists, done", () => {
    for (const key of ["doneTitle", "doneBody", "existsTitle", "existsBody"] as const) assert.ok(COPY.complete[key].length > 0);
    for (const key of ["expiredTitle", "invalidTitle", "invalidBody", "startAgain"] as const) assert.ok(COPY.verify[key].length > 0);
    assert.match(COPY.complete.doneBody, /قيد مراجعة الإدارة/);
  });
});
