export {
  buildLoginUrl,
  buildVerificationUrl,
  createMailService,
  DevelopmentMailService,
  InMemoryMailService,
  MailNotConfiguredError,
  maskEmail,
  renderTeacherDecisionMessage,
  renderVerificationMessage,
  UnconfiguredMailService,
  type MailService,
  type TeacherDecisionEmail,
  type VerificationEmail,
} from "./mail.service.js";
export {
  arabicHours,
  arabicValidity,
  escapeHtml,
  PLATFORM_NAME,
  renderVerificationEmail,
  VERIFICATION_SUBJECT,
  type RenderedEmail,
  type VerificationEmailInput,
} from "./templates/verification-email.js";
export {
  cleanReason,
  renderTeacherDecisionEmail,
  TEACHER_APPROVED_SUBJECT,
  TEACHER_REJECTED_SUBJECT,
  type TeacherDecisionEmailInput,
  type TeacherDecisionKind,
} from "./templates/teacher-decision-email.js";
export { clearOutbox, defaultOutboxDir, latestVerificationLink, listOutbox, LocalOutboxMailService, type OutboxEntry, type OutboxKind } from "./local-outbox.js";
export type { MailServiceOptions } from "./mail.service.js";
