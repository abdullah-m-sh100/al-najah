import { assertHttpUrl, cleanReason, layout, p, textFooter } from "./teacher-decision-email.js";
import { cleanDisplayName, COLORS, escapeHtml, FONT_STACK, LTR_CLOSE, LTR_OPEN, PLATFORM_NAME, RLM, type RenderedEmail } from "./verification-email.js";

/**
 * The Arabic membership-decision notifications (Sprint 3 contract §P, OD-S3-08, plan §8).
 *
 * Provider-independent: data in, `{ subject, html, text }` out; nothing here sends, logs or stores anything.
 *  - Fixed subjects: no name, no group name, nothing personal.
 *  - The same identity, RTL table layout and plain-text alternative as every platform email; Western digits.
 *  - Every variable (student name, group name, rejection reason) is cleaned of control/bidi characters and HTML-escaped;
 *    the reason is never rendered as HTML.
 *  - No token, password, internal id, phone, guardian data or group code. One public link: the login page.
 */

export type MembershipDecisionKind = "approved" | "rejected";

export const MEMBERSHIP_APPROVED_SUBJECT = `تم قبول طلب انضمامك إلى مجموعة في ${PLATFORM_NAME}`;
export const MEMBERSHIP_REJECTED_SUBJECT = `تحديث بشأن طلب انضمامك إلى مجموعة في ${PLATFORM_NAME}`;

export interface MembershipDecisionEmailInput {
  decision: MembershipDecisionKind;
  /** The student's stored name. */
  fullName: string;
  /** The group's stored name (teacher-written plain text). */
  groupName: string;
  /** Rejection only: the teacher's optional reason (OD-S3-12). `null` = none; nothing is invented. */
  reason: string | null;
  /** `{FRONTEND_URL}/login`. Must be http(s). */
  loginUrl: string;
}

function button(url: string, label: string): string {
  return `<table role="presentation" class="button" cellpadding="0" cellspacing="0" border="0" align="center" style="margin:8px auto 24px auto;">
              <tr>
                <td align="center" style="background-color:${COLORS.primary};border-radius:8px;">
                  <span dir="ltr"><a href="${escapeHtml(url)}" dir="rtl" target="_blank" rel="noopener noreferrer" style="display:inline-block;padding:14px 32px;font-family:${FONT_STACK};font-size:17px;font-weight:700;line-height:1.4;color:${COLORS.white};text-decoration:none;border-radius:8px;border:2px solid ${COLORS.primary};">${escapeHtml(label)}</a></span>
                </td>
              </tr>
            </table>`;
}

function box(title: string | null, lines: string[]): string {
  const heading = title
    ? `<p style="margin:0 0 6px 0;font-family:${FONT_STACK};font-size:15px;line-height:1.9;font-weight:700;color:${COLORS.primary};text-align:right;">${escapeHtml(title)}</p>\n`
    : "";
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:8px 0 24px 0;">
              <tr>
                <td align="right" dir="rtl" style="background-color:${COLORS.background};border-right:4px solid ${COLORS.teal};padding:14px 16px;border-radius:6px;">
                  ${heading}<p dir="rtl" style="margin:0;font-family:${FONT_STACK};font-size:15px;line-height:1.9;color:${COLORS.text};text-align:right;">${lines.map(escapeHtml).join("<br>")}</p>
                </td>
              </tr>
            </table>`;
}

export function renderMembershipDecisionEmail(input: MembershipDecisionEmailInput): RenderedEmail {
  const url = assertHttpUrl(input.loginUrl);
  const name = cleanDisplayName(input.fullName);
  const group = cleanDisplayName(input.groupName) || "المجموعة";
  const greeting = name === "" ? "مرحبًا بك،" : `مرحبًا ${name}،`;
  const groupTitle = "المجموعة:";
  const buttonLabel = "تسجيل الدخول";
  const security = "لن نطلب منك كلمة المرور عبر البريد الإلكتروني أبدًا.";

  if (input.decision === "approved") {
    const intro = `يسعدنا إبلاغك بأن المعلم وافق على طلب انضمامك إلى إحدى المجموعات في ${PLATFORM_NAME}.`;
    const access = "يمكنك الآن تسجيل الدخول لمتابعة مجموعاتك من لوحة الطالب.";
    const text = [
      `${RLM}${greeting}`,
      "",
      `${RLM}${intro}`,
      `${RLM}${groupTitle} ${group}`,
      "",
      `${RLM}${access}`,
      `${RLM}${buttonLabel}: ${LTR_OPEN}${url}${LTR_CLOSE}`,
      "",
      `${RLM}${security}`,
      "",
      ...textFooter,
    ].join("\n");
    const body = [
      p(escapeHtml(greeting), `font-size:18px;font-weight:700;color:${COLORS.primary};`),
      p(escapeHtml(intro)),
      box(groupTitle, [group]),
      p(escapeHtml(access)),
      button(url, buttonLabel),
      p(escapeHtml(security), `font-size:14px;color:${COLORS.muted};`),
    ].join("\n");
    return { subject: MEMBERSHIP_APPROVED_SUBJECT, html: layout(MEMBERSHIP_APPROVED_SUBJECT, intro, body), text };
  }

  const reason = input.reason === null ? "" : cleanReason(input.reason);
  const intro = `نود إبلاغك بأن المعلم لم يوافق على طلب انضمامك إلى إحدى المجموعات في ${PLATFORM_NAME}.`;
  const reasonTitle = "سبب الرفض:";
  const again = "يمكنك إرسال طلب جديد للمجموعة نفسها بعد مرور 24 ساعة من وقت هذا القرار، من لوحة الطالب.";
  const text = [
    `${RLM}${greeting}`,
    "",
    `${RLM}${intro}`,
    `${RLM}${groupTitle} ${group}`,
    "",
    ...(reason ? [`${RLM}${reasonTitle}`, ...reason.split("\n").map((line) => `${RLM}${line}`), ""] : []),
    `${RLM}${again}`,
    `${RLM}${buttonLabel}: ${LTR_OPEN}${url}${LTR_CLOSE}`,
    "",
    ...textFooter,
  ].join("\n");
  const body = [
    p(escapeHtml(greeting), `font-size:18px;font-weight:700;color:${COLORS.primary};`),
    p(escapeHtml(intro)),
    box(groupTitle, [group]),
    ...(reason ? [box(reasonTitle, reason.split("\n"))] : []),
    p(escapeHtml(again)),
    button(url, buttonLabel),
  ].join("\n");
  return { subject: MEMBERSHIP_REJECTED_SUBJECT, html: layout(MEMBERSHIP_REJECTED_SUBJECT, intro, body), text };
}
