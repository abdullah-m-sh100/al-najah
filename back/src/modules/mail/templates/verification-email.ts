/**
 * The Arabic email-verification message (contract task T-14, §12 L-5, AC-LANG-03).
 *
 * Provider-independent: this module only turns data into `{ subject, html, text }`. Nothing here sends,
 * logs or stores anything, so the verification link (which carries the secret token) never leaves it
 * except inside the returned bodies.
 *
 * v0.4 (email-first registration): the link only proves ownership of the address; the account is created later,
 * from the data the recipient types on the Frontend, so this message asks for nothing but a click.
 *
 * Contract points enforced here and in `tests/verification-email.test.ts`:
 *  - Arabic subject, HTML with `lang="ar" dir="rtl"`, plain-text alternative, no English sentence;
 *  - the link appears exactly once in each body, inside an LTR island;
 *  - the token is never in the subject, and the subject contains no personal data at all;
 *  - the message says it can be ignored if the recipient did not sign up;
 *  - Western digits (L-10) and the approved brand colours.
 */

export const PLATFORM_NAME = "منصة النجاح";

/** Approved brand colours (design tokens). Shared by every platform email. */
export const COLORS = {
  primary: "#1E3A8A",
  blue: "#3B82F6",
  teal: "#14B8A6",
  background: "#F3F4F6",
  white: "#FFFFFF",
  text: "#111827",
  muted: "#4B5563",
  border: "#E5E7EB",
} as const;

export const FONT_STACK = "Cairo, Tahoma, 'Segoe UI', Arial, sans-serif";

export interface VerificationEmailInput {
  /** The recipient's name. Escaped; control characters are removed; never placed in the subject. */
  fullName: string;
  /** `{FRONTEND_URL}/verify-email?token=<token>`. Must be http(s). Secret. */
  verificationUrl: string;
  /** Lifetime of the link (`EMAIL_VERIFICATION_TTL_HOURS`). */
  expiresInHours: number;
  /** Which registration the link completes (Sprint 3 §P). Default `teacher`: the Sprint 1 text, unchanged. */
  audience?: "teacher" | "student";
}

export interface RenderedEmail {
  subject: string;
  html: string;
  text: string;
}

/** Fixed subject: no name, no token, nothing that varies. */
export const VERIFICATION_SUBJECT = `تأكيد بريدك الإلكتروني لإكمال التسجيل في ${PLATFORM_NAME}`;

/** Left-to-right isolate marks: keep a URL intact inside right-to-left text. */
export const LTR_OPEN = "⁦";
export const LTR_CLOSE = "⁩";
export const RLM = "‏";

const HTML_ESCAPES: Readonly<Record<string, string>> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
  "`": "&#96;",
};

/** Escapes text for HTML content and for double- or single-quoted attributes. */
export function escapeHtml(value: string): string {
  return value.replace(/[&<>"'`]/g, (character) => HTML_ESCAPES[character] ?? character);
}

/** Removes control and bidirectional-control characters and collapses whitespace; bounded length. */
export function cleanDisplayName(value: string): string {
  return value
    .replace(/[\u0000-\u001F\u007F-\u009F​-‏‪-‮⁠-⁩﻿]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 100);
}

/** "ساعة واحدة", "ساعتان", "3 ساعات" … "11 ساعة" (Arabic number agreement, Western digits). */
export function arabicHours(hours: number): string {
  const n = Math.max(1, Math.floor(hours));
  if (n === 1) return "ساعة واحدة";
  if (n === 2) return "ساعتان";
  if (n >= 3 && n <= 10) return `${n} ساعات`;
  return `${n} ساعة`;
}

/** A validity period in the most natural unit: whole days when it is a multiple of 24 hours. */
export function arabicValidity(hours: number): string {
  const n = Math.max(1, Math.floor(hours));
  if (n % 24 === 0) {
    const days = n / 24;
    if (days === 1) return "24 ساعة";
    if (days === 2) return "يومين";
    if (days >= 3 && days <= 10) return `${days} أيام`;
    return `${days} يومًا`;
  }
  return arabicHours(n);
}

function assertHttpUrl(url: string): string {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    // The URL is secret: it is not part of the message.
    throw new Error("The verification URL is not a valid URL");
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error("The verification URL must use http or https");
  }
  return parsed.toString();
}

export function renderVerificationEmail(input: VerificationEmailInput): RenderedEmail {
  const url = assertHttpUrl(input.verificationUrl);
  const name = cleanDisplayName(input.fullName);
  const validity = arabicValidity(input.expiresInHours);

  const greeting = name === "" ? "مرحبًا بك،" : `مرحبًا ${name}،`;
  const student = input.audience === "student";
  const intro = `تلقينا طلبًا لإنشاء حساب ${student ? "طالب" : "معلم"} في ${PLATFORM_NAME} باستخدام هذا البريد الإلكتروني. قبل المتابعة نحتاج إلى التأكد من أن هذا البريد يخصّك.`;
  const action = "اضغط على الزر التالي لتأكيد بريدك الإلكتروني ثم أكمل بياناتك واختر كلمة المرور:";
  const buttonLabel = "إكمال التسجيل";
  const expiry = `تنبيه: صلاحية الرابط ${validity} من وقت إرسال هذه الرسالة، ويمكن استخدامه مرة واحدة فقط. إذا انتهت صلاحيته فاطلب رابطًا جديدًا من صفحة التسجيل.`;
  const afterVerify = student
    ? "لن يُنشأ حسابك إلا بعد أن تُكمل بياناتك وتختار كلمة المرور بنفسك وتُدخل رمز المجموعة الذي أعطاك إياه معلمك، وبعدها يراجع المعلم طلب انضمامك إلى المجموعة."
    : "لن يُنشأ حسابك إلا بعد أن تُكمل بياناتك وتختار كلمة المرور بنفسك، وبعدها ستراجع إدارة المنصة طلبك قبل تفعيل ميزات المعلم.";
  const ignore = `إذا لم تطلب أنت إنشاء حساب في ${PLATFORM_NAME} فتجاهل هذه الرسالة ولا تضغط على الرابط؛ لن يتم إنشاء أي حساب ولن يتغير شيء.`;
  const fallbackText = "إن لم يعمل الزر، انسخ الرابط الموجود في النسخة النصية من هذه الرسالة والصقه في المتصفح.";
  const footer = `${PLATFORM_NAME} — منصة تعليمية للمعلمين والطلاب`;
  const automatic = "هذه رسالة آلية، يرجى عدم الرد عليها.";
  const preheader = `رابط تفعيل بريدك الإلكتروني في ${PLATFORM_NAME}`;

  const text = [
    `${RLM}${greeting}`,
    "",
    `${RLM}${intro}`,
    "",
    `${RLM}${action}`,
    `${LTR_OPEN}${url}${LTR_CLOSE}`,
    "",
    `${RLM}${expiry}`,
    "",
    `${RLM}${afterVerify}`,
    "",
    `${RLM}${ignore}`,
    "",
    "--",
    `${RLM}${footer}`,
    `${RLM}${automatic}`,
    "",
  ].join("\n");

  const safe = {
    greeting: escapeHtml(greeting),
    intro: escapeHtml(intro),
    action: escapeHtml(action),
    buttonLabel: escapeHtml(buttonLabel),
    expiry: escapeHtml(expiry),
    afterVerify: escapeHtml(afterVerify),
    ignore: escapeHtml(ignore),
    fallback: escapeHtml(fallbackText),
    footer: escapeHtml(footer),
    automatic: escapeHtml(automatic),
    preheader: escapeHtml(preheader),
    platform: escapeHtml(PLATFORM_NAME),
    subject: escapeHtml(VERIFICATION_SUBJECT),
    url: escapeHtml(url),
  };

  const paragraph = `margin:0 0 16px 0;font-family:${FONT_STACK};font-size:16px;line-height:1.9;color:${COLORS.text};text-align:right;`;

  // Table layout with inline styles: the only structure every mail client renders alike. The <style> block adds
  // the mobile adjustments for clients that support it; nothing depends on it.
  const html = `<!doctype html>
<html lang="ar" dir="rtl" xmlns="http://www.w3.org/1999/xhtml">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Type" content="text/html; charset=UTF-8">
<meta name="x-apple-disable-message-reformatting">
<meta name="color-scheme" content="light">
<meta name="supported-color-schemes" content="light">
<title>${safe.subject}</title>
<style>
  @media only screen and (max-width: 620px) {
    .container { width: 100% !important; }
    .px { padding-left: 20px !important; padding-right: 20px !important; }
    .button a { display: block !important; }
  }
</style>
</head>
<body dir="rtl" style="margin:0;padding:0;background-color:${COLORS.background};">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:${COLORS.background};font-size:1px;line-height:1px;">${safe.preheader}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" dir="rtl" style="background-color:${COLORS.background};">
  <tr>
    <td align="center" style="padding:24px 12px;">
      <table role="presentation" class="container" width="600" cellpadding="0" cellspacing="0" border="0" dir="rtl" style="width:600px;max-width:100%;background-color:${COLORS.white};border-radius:12px;overflow:hidden;">
        <tr>
          <td align="right" class="px" style="background-color:${COLORS.primary};padding:24px 32px;">
            <h1 style="margin:0;font-family:${FONT_STACK};font-size:24px;line-height:1.4;font-weight:700;color:${COLORS.white};text-align:right;">${safe.platform}</h1>
          </td>
        </tr>
        <tr>
          <td style="height:4px;line-height:4px;font-size:0;background-color:${COLORS.teal};">&nbsp;</td>
        </tr>
        <tr>
          <td align="right" class="px" style="padding:32px;">
            <p style="${paragraph}font-size:18px;font-weight:700;color:${COLORS.primary};">${safe.greeting}</p>
            <p style="${paragraph}">${safe.intro}</p>
            <p style="${paragraph}">${safe.action}</p>
            <table role="presentation" class="button" cellpadding="0" cellspacing="0" border="0" align="center" style="margin:8px auto 24px auto;">
              <tr>
                <td align="center" style="background-color:${COLORS.primary};border-radius:8px;">
                  <span dir="ltr"><a href="${safe.url}" dir="rtl" target="_blank" rel="noopener noreferrer" style="display:inline-block;padding:14px 32px;font-family:${FONT_STACK};font-size:17px;font-weight:700;line-height:1.4;color:${COLORS.white};text-decoration:none;border-radius:8px;border:2px solid ${COLORS.primary};">${safe.buttonLabel}</a></span>
                </td>
              </tr>
            </table>
            <p style="${paragraph}font-size:14px;color:${COLORS.muted};">${safe.fallback}</p>
            <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:8px 0 24px 0;">
              <tr>
                <td align="right" style="background-color:#EFF6FF;border-right:4px solid ${COLORS.blue};padding:14px 16px;border-radius:6px;">
                  <p style="margin:0;font-family:${FONT_STACK};font-size:15px;line-height:1.9;color:${COLORS.text};text-align:right;">${safe.expiry}</p>
                </td>
              </tr>
            </table>
            <p style="${paragraph}">${safe.afterVerify}</p>
            <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:8px 0 0 0;border-top:1px solid ${COLORS.border};">
              <tr>
                <td align="right" style="padding-top:20px;">
                  <p style="margin:0;font-family:${FONT_STACK};font-size:15px;line-height:1.9;color:${COLORS.muted};text-align:right;"><strong style="color:${COLORS.text};">${escapeHtml("إذا لم تسجّل أنت؟")}</strong> ${safe.ignore}</p>
                </td>
              </tr>
            </table>
          </td>
        </tr>
        <tr>
          <td align="center" class="px" style="background-color:${COLORS.background};padding:20px 32px;">
            <p style="margin:0 0 4px 0;font-family:${FONT_STACK};font-size:14px;line-height:1.8;color:${COLORS.primary};font-weight:700;text-align:center;">${safe.footer}</p>
            <p style="margin:0;font-family:${FONT_STACK};font-size:13px;line-height:1.8;color:${COLORS.muted};text-align:center;">${safe.automatic}</p>
          </td>
        </tr>
      </table>
    </td>
  </tr>
</table>
</body>
</html>
`;

  return { subject: VERIFICATION_SUBJECT, html, text };
}
