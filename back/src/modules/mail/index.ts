export {
  buildVerificationUrl,
  createMailService,
  DevelopmentMailService,
  InMemoryMailService,
  MailNotConfiguredError,
  maskEmail,
  renderVerificationMessage,
  UnconfiguredMailService,
  type MailService,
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
export { clearOutbox, defaultOutboxDir, listOutbox, LocalOutboxMailService, type OutboxEntry } from "./local-outbox.js";
export type { MailServiceOptions } from "./mail.service.js";
