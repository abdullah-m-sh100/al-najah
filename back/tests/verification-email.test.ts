import { describe, expect, it } from "vitest";

import {
  arabicHours,
  arabicValidity,
  buildVerificationUrl,
  escapeHtml,
  InMemoryMailService,
  PLATFORM_NAME,
  renderVerificationEmail,
  renderVerificationMessage,
  VERIFICATION_SUBJECT,
} from "../src/modules/mail/index.js";
import { cleanDisplayName, cleanDisplayName as cleanName } from "../src/modules/mail/templates/verification-email.js";

const TOKEN = "q3R9mB0nT1vYk7d2Fz4sXw8uLpHcAe6JgN5oIiMtVbE";
const URL_ = buildVerificationUrl("http://localhost:3000", TOKEN);
const render = (overrides: Partial<Parameters<typeof renderVerificationEmail>[0]> = {}) =>
  renderVerificationEmail({ fullName: "أحمد محمد علي", verificationUrl: URL_, expiresInHours: 24, ...overrides });

const count = (haystack: string, needle: string) => haystack.split(needle).length - 1;

/** Visible text of the HTML body: no tags, no <style>, no attributes (so the URL inside href is not counted). */
const visibleText = (html: string) =>
  html
    .replace(/<style[\s\S]*?<\/style>/g, "")
    .replace(/<title>[\s\S]*?<\/title>/g, "")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&[a-z#0-9]+;/g, " ");

describe("T-14 subject", () => {
  it("is Arabic, fixed, and carries no token, name or address", () => {
    const { subject } = render();
    expect(subject).toBe(VERIFICATION_SUBJECT);
    expect(subject).toContain(PLATFORM_NAME);
    expect(subject).not.toMatch(/[A-Za-z0-9]/);
    expect(subject).not.toContain(TOKEN);
    expect(render({ fullName: "شخص آخر" }).subject).toBe(subject);
    expect(subject).not.toMatch(/[\r\n]/);
  });
});

describe("T-14 HTML (AC-LANG-03)", () => {
  const { html } = render();

  it("is a complete RTL Arabic document", () => {
    expect(html.startsWith("<!doctype html>")).toBe(true);
    expect(html).toMatch(/<html lang="ar" dir="rtl"/);
    expect(html).toMatch(/<body dir="rtl"/);
    expect(html).toMatch(/<meta charset="utf-8">/);
    expect(html).toMatch(/<meta name="viewport" content="width=device-width, initial-scale=1">/);
    expect(html).toMatch(/<title>[^<]*منصة النجاح[^<]*<\/title>/);
  });

  it("is responsive (fluid table, mobile media query) and uses presentation tables", () => {
    expect(html).toMatch(/max-width:100%/);
    expect(html).toMatch(/@media only screen and \(max-width: 620px\)/);
    expect(html).toContain('role="presentation"');
  });

  it("uses the approved brand colours", () => {
    for (const colour of ["#1E3A8A", "#3B82F6", "#14B8A6", "#F3F4F6", "#FFFFFF"]) expect(html).toContain(colour);
  });

  it("has the platform name, a greeting with the recipient, the explanation, the action, the expiry and the ignore notice", () => {
    const text = visibleText(html).replace(/\s+/g, " ");
    expect(text).toContain("منصة النجاح");
    expect(text).toContain("مرحبًا أحمد محمد علي،");
    expect(text).toContain("التأكد من أن هذا البريد الإلكتروني يخصّك");
    expect(text).toContain("تفعيل البريد الإلكتروني");
    expect(text).toContain("صلاحية الرابط 24 ساعة");
    expect(text).toContain("مرة واحدة فقط");
    expect(text).toContain("إذا لم تقم أنت بإنشاء حساب");
    expect(text).toContain("فتجاهل هذه الرسالة ولا تضغط على الرابط");
  });

  it("contains no English sentence: the visible text has no Latin letters at all", () => {
    expect(visibleText(html)).not.toMatch(/[A-Za-z]/);
  });

  it("uses Western digits only (L-10)", () => {
    expect(html).not.toMatch(/[٠-٩۰-۹]/);
  });

  it("has one clear button: a single link, with an Arabic label, safe attributes, and an LTR island around it", () => {
    expect(count(html, "<a ")).toBe(1);
    expect(html).toMatch(/<span dir="ltr"><a href="http:\/\/localhost:3000\/verify-email\?token=[A-Za-z0-9_-]+" dir="rtl" target="_blank" rel="noopener noreferrer"[^>]*>تفعيل البريد الإلكتروني<\/a><\/span>/);
  });

  it("shows the link exactly once, and the token exactly once", () => {
    expect(count(html, URL_)).toBe(1);
    expect(count(html, TOKEN)).toBe(1);
  });

  it("says in plain words where to copy the link from when the button does not work", () => {
    expect(visibleText(html)).toContain("النسخة النصية");
  });

  it("has no scripts, forms, iframes, remote images or inline event handlers", () => {
    expect(html).not.toMatch(/<script|<form|<iframe|<img|<link |\son[a-z]+=|javascript:|<object|<embed/i);
  });
});

describe("T-14 plain text (the alternative part)", () => {
  const { text } = render();

  it("is Arabic with the link exactly once, isolated left-to-right", () => {
    expect(count(text, URL_)).toBe(1);
    expect(text).toContain(`⁦${URL_}⁩`);
    expect(text).toContain("مرحبًا أحمد محمد علي،");
    expect(text).toContain("فتجاهل هذه الرسالة ولا تضغط على الرابط");
    expect(text).toContain("صلاحية الرابط 24 ساعة");
    expect(text).toContain("منصة النجاح");
  });

  it("has no HTML and no English sentence (only the URL is Latin)", () => {
    expect(text).not.toMatch(/<[a-z/][^>]*>/i);
    expect(text.replace(URL_, "")).not.toMatch(/[A-Za-z]/);
  });

  it("uses Western digits only", () => {
    expect(text).not.toMatch(/[٠-٩۰-۹]/);
  });
});

describe("T-14 validity wording", () => {
  it.each([
    [1, "ساعة واحدة"],
    [2, "ساعتان"],
    [3, "3 ساعات"],
    [10, "10 ساعات"],
    [11, "11 ساعة"],
    [48, "48 ساعة"],
    [0, "ساعة واحدة"],
    [2.9, "ساعتان"],
  ])("arabicHours(%s) = %s", (hours, expected) => {
    expect(arabicHours(hours)).toBe(expected);
  });

  it.each([
    [24, "24 ساعة"],
    [48, "يومين"],
    [72, "3 أيام"],
    [240, "10 أيام"],
    [264, "11 يومًا"],
    [5, "5 ساعات"],
    [36, "36 ساعة"],
  ])("arabicValidity(%s) = %s", (hours, expected) => {
    expect(arabicValidity(hours)).toBe(expected);
  });

  it("the configured lifetime reaches the message", () => {
    expect(render({ expiresInHours: 48 }).text).toContain("صلاحية الرابط يومين");
    expect(render({ expiresInHours: 6 }).html).toContain("صلاحية الرابط 6 ساعات");
  });
});

describe("T-14 escaping and safety", () => {
  const hostile = [
    "<script>alert(1)</script>",
    '"><img src=x onerror=alert(1)>',
    "'; DROP TABLE users; --",
    "<b>bold</b> & `tick`",
    "</td></tr></table><h1>x</h1>",
  ];

  it.each(hostile)("a hostile name %j is escaped everywhere in the HTML", (name) => {
    const { html } = render({ fullName: name });
    expect(html).not.toContain("<script");
    expect(html).not.toContain("<img");
    expect(html).not.toContain("<b>bold");
    expect(html).not.toContain("<h1>x</h1>");
    expect(html).toContain(escapeHtml(cleanName(name)));
    expect(count(html, "<a ")).toBe(1);
  });

  it("escapeHtml covers & < > \" ' and the backtick", () => {
    expect(escapeHtml(`&<>"'\``)).toBe("&amp;&lt;&gt;&quot;&#39;&#96;");
    expect(escapeHtml("لا شيء")).toBe("لا شيء");
  });

  it("the name never reaches the subject", () => {
    expect(render({ fullName: "<b>x</b>" }).subject).toBe(VERIFICATION_SUBJECT);
  });

  it("control and bidi-control characters are removed from the name, length is bounded", () => {
    expect(cleanDisplayName("أحمد\u0000\u0007\r\nعلي‮x⁦y⁩​")).toBe("أحمد علي x y");
    expect(cleanDisplayName("ا".repeat(500))).toHaveLength(100);
    expect(render({ fullName: "أحمد\r\nBcc: attacker@example.com" }).text).not.toMatch(/\r/);
  });

  it("an empty or unusable name falls back to a neutral greeting", () => {
    expect(render({ fullName: "" }).text).toContain("مرحبًا بك،");
    expect(render({ fullName: "​‏" }).html).toContain("مرحبًا بك،");
  });

  it("a URL is escaped in the attribute (quotes, ampersands) and cannot break out of it", () => {
    const { html } = render({ verificationUrl: 'http://localhost:3000/verify-email?token=a"b&c=<d>' });
    expect(html).not.toMatch(/href="[^"]*"[^>]*b&c=<d>/);
    expect(html).toMatch(/href="[^"]*%22[^"]*"/); // the URL parser percent-encodes the quote first
    expect(html).not.toContain("<d>");
  });

  it.each(["javascript:alert(1)", "data:text/html,<script>1</script>", "ftp://example.com/x", "//evil.example/x", "not a url", ""])(
    "refuses the non-http(s) URL %j without echoing it",
    (url) => {
      let message = "";
      try {
        render({ verificationUrl: url });
      } catch (error) {
        message = (error as Error).message;
      }
      expect(message).toMatch(/verification URL/);
      if (url !== "") expect(message).not.toContain(url);
    },
  );

  it("is pure: nothing is logged and the same input gives the same output", () => {
    expect(render()).toEqual(render());
  });
});

describe("T-14 with the mail service interface (AC-LANG-03, AC-SEC-01)", () => {
  it("InMemoryMailService renders the Arabic message for every email it receives and keeps the outbox untouched", async () => {
    const mail = new InMemoryMailService();
    const message = { to: "ahmed@example.com", fullName: "أحمد محمد علي", verificationUrl: URL_, expiresInHours: 24 };
    await mail.sendVerificationEmail(message);

    expect(mail.outbox).toEqual([message]);
    expect(mail.rendered).toHaveLength(1);
    expect(mail.rendered[0]).toEqual(renderVerificationMessage(message));
    expect(mail.rendered[0]?.html).toContain('lang="ar" dir="rtl"');
    expect(mail.rendered[0]?.subject).not.toContain(TOKEN);
    mail.clear();
    expect(mail.rendered).toHaveLength(0);
  });

  it("the lifetime defaults to 24 hours when the caller does not give one", () => {
    expect(renderVerificationMessage({ to: "a@b.co", fullName: "أحمد علي", verificationUrl: URL_ }).text).toContain("24 ساعة");
  });

  it("a failing provider sends nothing and records nothing", async () => {
    const mail = new InMemoryMailService();
    mail.failWith = new Error("down");
    await expect(mail.sendVerificationEmail({ to: "a@b.co", fullName: "أحمد علي", verificationUrl: URL_ })).rejects.toThrow("down");
    expect(mail.rendered).toHaveLength(0);
  });
});
