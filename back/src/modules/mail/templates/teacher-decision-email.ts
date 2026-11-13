import {
  cleanDisplayName,
  COLORS,
  escapeHtml,
  FONT_STACK,
  LTR_CLOSE,
  LTR_OPEN,
  PLATFORM_NAME,
  RLM,
  type RenderedEmail,
} from "./verification-email.js";

/**
 * The Arabic teacher-decision notifications (S2-UNIFIED-07, teacher-approval contract TA-D-08 / TA-D-13).
 *
 * Provider-independent: data in, `{ subject, html, text }` out; nothing here sends, logs or stores anything.
 *  - Fixed subjects with no personal data.
 *  - HTML `lang="ar" dir="rtl"` + a plain-text alternative, the same identity and table layout as the verification
 *    email; Western digits.
 *  - Every variable value (name, rejection reason) is cleaned and HTML-escaped; the reason is never rendered as HTML.
 *  - No token, no password, no reset link, no internal id. The approval email links to the public login page only;
 *    the rejection email has no link and offers no action (re-opening a rejected application is not implemented).
 */

export type TeacherDecisionKind = "approved" | "rejected";

export const TEACHER_APPROVED_SUBJECT = `تم اعتماد حسابك في ${PLATFORM_NAME}`;
export const TEACHER_REJECTED_SUBJECT = `تحديث بشأن طلب تسجيلك في ${PLATFORM_NAME}`;

export interface TeacherDecisionEmailInput {
  decision: TeacherDecisionKind;
  /** Escaped; control and bidirectional-control characters removed; never in the subject. */
  fullName: string;
  /** Rejection only: the text the admin wrote FOR the teacher (contract §4.4). `null` = none; nothing is invented. */
  reason: string | null;
  /** Approval only: `{FRONTEND_URL}/login`. Must be http(s). Public, carries no secret. */
  loginUrl: string;
}

/** Removes control characters except line feeds and every format/bidi-control character; normalises lines; bounded. */
export function cleanReason(value: string): string {
  return value
    .replace(/\r\n?/g, "\n")
    .replace(/(?!\n)\p{Cc}/gu, " ")
    .replace(/\p{Cf}/gu, "")
    .split("\n")
    .map((line) => line.replace(/[ \t]+/g, " ").trim())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
    .slice(0, 500);
}

export function assertHttpUrl(url: string): string {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error("The login URL is not a valid URL");
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") throw new Error("The login URL must use http or https");
  return parsed.toString();
}

const paragraph = `margin:0 0 16px 0;font-family:${FONT_STACK};font-size:16px;line-height:1.9;color:${COLORS.text};text-align:right;`;
export const p = (html: string, extra = "") => `<p style="${paragraph}${extra}">${html}</p>`;

export function layout(subject: string, preheader: string, body: string): string {
  const footer = escapeHtml(`${PLATFORM_NAME} — منصة تعليمية للمعلمين والطلاب`);
  const automatic = escapeHtml("هذه رسالة آلية، يرجى عدم الرد عليها.");
  return `<!doctype html>
<html lang="ar" dir="rtl" xmlns="http://www.w3.org/1999/xhtml">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Type" content="text/html; charset=UTF-8">
<meta name="x-apple-disable-message-reformatting">
<meta name="color-scheme" content="light">
<meta name="supported-color-schemes" content="light">
<title>${escapeHtml(subject)}</title>
<style>
  @media only screen and (max-width: 620px) {
    .container { width: 100% !important; }
    .px { padding-left: 20px !important; padding-right: 20px !important; }
    .button a { display: block !important; }
  }
</style>
</head>
<body dir="rtl" style="margin:0;padding:0;background-color:${COLORS.background};">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:${COLORS.background};font-size:1px;line-height:1px;">${escapeHtml(preheader)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" dir="rtl" style="background-color:${COLORS.background};">
  <tr>
    <td align="center" style="padding:24px 12px;">
      <table role="presentation" class="container" width="600" cellpadding="0" cellspacing="0" border="0" dir="rtl" style="width:600px;max-width:100%;background-color:${COLORS.white};border-radius:12px;overflow:hidden;">
        <tr>
          <td align="right" class="px" style="background-color:${COLORS.primary};padding:24px 32px;">
            <h1 style="margin:0;font-family:${FONT_STACK};font-size:24px;line-height:1.4;font-weight:700;color:${COLORS.white};text-align:right;">${escapeHtml(PLATFORM_NAME)}</h1>
          </td>
        </tr>
        <tr>
          <td style="height:4px;line-height:4px;font-size:0;background-color:${COLORS.teal};">&nbsp;</td>
        </tr>
        <tr>
          <td align="right" class="px" style="padding:32px;">
${body}
          </td>
        </tr>
        <tr>
          <td align="center" class="px" style="background-color:${COLORS.background};padding:20px 32px;">
            <p style="margin:0 0 4px 0;font-family:${FONT_STACK};font-size:14px;line-height:1.8;color:${COLORS.primary};font-weight:700;text-align:center;">${footer}</p>
            <p style="margin:0;font-family:${FONT_STACK};font-size:13px;line-height:1.8;color:${COLORS.muted};text-align:center;">${automatic}</p>
          </td>
        </tr>
      </table>
    </td>
  </tr>
</table>
</body>
</html>
`;
}

export const textFooter = ["--", `${RLM}${PLATFORM_NAME} — منصة تعليمية للمعلمين والطلاب`, `${RLM}هذه رسالة آلية، يرجى عدم الرد عليها.`, ""];

function renderApproved(greeting: string, loginUrl: string): RenderedEmail {
  const url = assertHttpUrl(loginUrl);
  const intro = `يسعدنا إبلاغك بأنه تمت الموافقة على طلب تسجيلك كمعلم في ${PLATFORM_NAME}.`;
  const access = "أصبح بإمكانك الآن تسجيل الدخول والاستفادة من الميزات المتاحة لحسابات المعلمين.";
  const wish = "نتمنى لك تجربة تعليمية موفقة.";
  const security = "سجّل الدخول بالبريد الإلكتروني وكلمة المرور اللذين اخترتهما عند التسجيل. لن نطلب منك كلمة المرور عبر البريد الإلكتروني أبدًا.";
  const buttonLabel = "تسجيل الدخول";

  const text = [
    `${RLM}${greeting}`,
    "",
    `${RLM}${intro}`,
    "",
    `${RLM}${access}`,
    `${RLM}${buttonLabel}: ${LTR_OPEN}${url}${LTR_CLOSE}`,
    "",
    `${RLM}${security}`,
    "",
    `${RLM}${wish}`,
    "",
    ...textFooter,
  ].join("\n");

  const body = [
    p(escapeHtml(greeting), `font-size:18px;font-weight:700;color:${COLORS.primary};`),
    p(escapeHtml(intro)),
    p(escapeHtml(access)),
    `<table role="presentation" class="button" cellpadding="0" cellspacing="0" border="0" align="center" style="margin:8px auto 24px auto;">
              <tr>
                <td align="center" style="background-color:${COLORS.primary};border-radius:8px;">
                  <span dir="ltr"><a href="${escapeHtml(url)}" dir="rtl" target="_blank" rel="noopener noreferrer" style="display:inline-block;padding:14px 32px;font-family:${FONT_STACK};font-size:17px;font-weight:700;line-height:1.4;color:${COLORS.white};text-decoration:none;border-radius:8px;border:2px solid ${COLORS.primary};">${escapeHtml(buttonLabel)}</a></span>
                </td>
              </tr>
            </table>`,
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:8px 0 24px 0;">
              <tr>
                <td align="right" style="background-color:#EFF6FF;border-right:4px solid ${COLORS.blue};padding:14px 16px;border-radius:6px;">
                  <p style="margin:0;font-family:${FONT_STACK};font-size:15px;line-height:1.9;color:${COLORS.text};text-align:right;">${escapeHtml(security)}</p>
                </td>
              </tr>
            </table>`,
    p(escapeHtml(wish), `color:${COLORS.primary};font-weight:700;`),
  ].join("\n");

  return { subject: TEACHER_APPROVED_SUBJECT, html: layout(TEACHER_APPROVED_SUBJECT, intro, body), text };
}

function renderRejected(greeting: string, rawReason: string | null): RenderedEmail {
  const reason = rawReason === null ? "" : cleanReason(rawReason);
  const intro = `نود إبلاغك بأنه لم تتم الموافقة على طلب تسجيلك كمعلم في ${PLATFORM_NAME}.`;
  const reasonTitle = "سبب الرفض:";
  const contact = "للاستفسار، يُرجى التواصل مع إدارة المنصة.";
  const thanks = "شكرًا لاهتمامك بالانضمام إلينا.";

  const text = [
    `${RLM}${greeting}`,
    "",
    `${RLM}${intro}`,
    "",
    ...(reason ? [`${RLM}${reasonTitle}`, ...reason.split("\n").map((line) => `${RLM}${line}`), ""] : []),
    `${RLM}${contact}`,
    "",
    `${RLM}${thanks}`,
    "",
    ...textFooter,
  ].join("\n");

  const reasonHtml = reason
    ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:8px 0 24px 0;">
              <tr>
                <td align="right" dir="rtl" style="background-color:${COLORS.background};border-right:4px solid ${COLORS.blue};padding:14px 16px;border-radius:6px;">
                  <p style="margin:0 0 6px 0;font-family:${FONT_STACK};font-size:15px;line-height:1.9;font-weight:700;color:${COLORS.primary};text-align:right;">${escapeHtml(reasonTitle)}</p>
                  <p dir="rtl" style="margin:0;font-family:${FONT_STACK};font-size:15px;line-height:1.9;color:${COLORS.text};text-align:right;">${reason.split("\n").map(escapeHtml).join("<br>")}</p>
                </td>
              </tr>
            </table>`
    : "";

  const body = [
    p(escapeHtml(greeting), `font-size:18px;font-weight:700;color:${COLORS.primary};`),
    p(escapeHtml(intro)),
    ...(reasonHtml ? [reasonHtml] : []),
    p(escapeHtml(contact)),
    p(escapeHtml(thanks)),
  ].join("\n");

  return { subject: TEACHER_REJECTED_SUBJECT, html: layout(TEACHER_REJECTED_SUBJECT, intro, body), text };
}

export function renderTeacherDecisionEmail(input: TeacherDecisionEmailInput): RenderedEmail {
  const name = cleanDisplayName(input.fullName);
  const greeting = name === "" ? "مرحبًا بك،" : `مرحبًا ${name}،`;
  return input.decision === "approved" ? renderApproved(greeting, input.loginUrl) : renderRejected(greeting, input.reason);
}
