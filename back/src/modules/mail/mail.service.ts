import type { Env } from "../../config/env.js";
import { logger } from "../../utils/logger.js";
import { LocalOutboxMailService } from "./local-outbox.js";
import { renderMembershipDecisionEmail, type MembershipDecisionKind } from "./templates/membership-decision-email.js";
import { renderTeacherDecisionEmail, type TeacherDecisionKind } from "./templates/teacher-decision-email.js";
import { renderVerificationEmail, type RenderedEmail } from "./templates/verification-email.js";

/**
 * Mail service (contract task T-4). Only an interface and development/test stand-ins exist:
 * no email provider has been chosen (OD-03), so nothing here can send a real email.
 */

export interface VerificationEmail {
  to: string;
  /** Unknown at the request step of the email-first flow (v0.4): the greeting is then neutral. */
  fullName?: string;
  /** Link containing the single-use token. Secret: only ever put in the email itself. */
  verificationUrl: string;
  /** Lifetime of the link in hours, shown in the email (`EMAIL_VERIFICATION_TTL_HOURS`). Default 24 (§2.5). */
  expiresInHours?: number;
  /** Teacher (default) or student registration (Sprint 3 §P): only the wording changes. */
  audience?: "teacher" | "student";
}

/** What every provider hands to its transport: the Arabic template of T-14 (§12 L-5). */
export function renderVerificationMessage(message: VerificationEmail): RenderedEmail {
  return renderVerificationEmail({
    fullName: message.fullName ?? "",
    verificationUrl: message.verificationUrl,
    expiresInHours: message.expiresInHours ?? 24,
    ...(message.audience ? { audience: message.audience } : {}),
  });
}

/**
 * A teacher-decision notification (S2-UNIFIED-07, TA-D-08 / TA-D-13). Built by the teacher-approval service from the
 * PERSISTED teacher record after the decision was committed — never from request input.
 */
export interface TeacherDecisionEmail {
  to: string;
  fullName: string;
  decision: TeacherDecisionKind;
  /** Rejection reason as stored (`statusReason`); `null` = none. Ignored for approvals. */
  reason: string | null;
  /** `{FRONTEND_URL}/login`: a public page, no secret. */
  loginUrl: string;
}

export function renderTeacherDecisionMessage(message: TeacherDecisionEmail): RenderedEmail {
  return renderTeacherDecisionEmail({
    decision: message.decision,
    fullName: message.fullName,
    reason: message.decision === "rejected" ? message.reason : null,
    loginUrl: message.loginUrl,
  });
}

/**
 * A membership-decision notification (Sprint 3 §P, OD-S3-08). Built by the memberships notifier from the PERSISTED
 * membership, student and group after the decision was committed — never from request input.
 */
export interface MembershipDecisionEmail {
  to: string;
  fullName: string;
  groupName: string;
  decision: MembershipDecisionKind;
  /** Rejection reason as stored; `null` = none. Ignored for approvals. */
  reason: string | null;
  loginUrl: string;
}

export function renderMembershipDecisionMessage(message: MembershipDecisionEmail): RenderedEmail {
  return renderMembershipDecisionEmail({
    decision: message.decision,
    fullName: message.fullName,
    groupName: message.groupName,
    reason: message.decision === "rejected" ? message.reason : null,
    loginUrl: message.loginUrl,
  });
}

/** `{FRONTEND_URL}/login`. */
export function buildLoginUrl(frontendUrl: string): string {
  return new URL("/login", frontendUrl).toString();
}

/** `a***@example.com`: enough to recognise the recipient in a development log, not a usable address. */
export function maskEmail(address: string): string {
  const at = address.lastIndexOf("@");
  if (at < 1) return "***";
  return `${address.slice(0, 1)}***${address.slice(at)}`;
}

export interface MailService {
  /** Rejects when the email could not be handed over. Callers treat that as best effort (§4.1). */
  sendVerificationEmail(message: VerificationEmail): Promise<void>;
  /**
   * Rejects when the notification could not be handed over. The caller (teacher approval) has ALREADY committed the
   * decision and only logs the failure: a notification never undoes or retries a decision.
   */
  sendTeacherDecisionEmail(message: TeacherDecisionEmail): Promise<void>;
  /** Same contract as the teacher one: the membership decision is ALREADY committed; a rejection is only logged. */
  sendMembershipDecisionEmail(message: MembershipDecisionEmail): Promise<void>;
}

export class MailNotConfiguredError extends Error {
  constructor() {
    super("No mail provider is configured");
    this.name = "MailNotConfiguredError";
  }
}

/** `{FRONTEND_URL}/verify-email?token=<token>` (assumption A-8). */
export function buildVerificationUrl(frontendUrl: string, token: string): string {
  const url = new URL("/verify-email", frontendUrl);
  url.searchParams.set("token", token);
  return url.toString();
}

/**
 * Development: sends nothing and prints NOTHING secret. The log line carries a masked recipient only — never the
 * link or the token (a log is a place secrets must not be). The message is still rendered, so a template
 * problem shows up in development exactly as it would with a real provider.
 * It exists ONLY outside production — {@link createMailService} never returns it there.
 */
export class DevelopmentMailService implements MailService {
  async sendVerificationEmail(message: VerificationEmail): Promise<void> {
    renderVerificationMessage(message);
    logger.info(`[dev mail] verification email accepted for ${maskEmail(message.to)} (nothing is sent; the link is not printed)`);
  }

  async sendTeacherDecisionEmail(message: TeacherDecisionEmail): Promise<void> {
    renderTeacherDecisionMessage(message);
    // Nothing of the content (and never the reason) is printed.
    logger.info(`[dev mail] teacher ${message.decision} notification accepted for ${maskEmail(message.to)} (nothing is sent)`);
  }

  async sendMembershipDecisionEmail(message: MembershipDecisionEmail): Promise<void> {
    renderMembershipDecisionMessage(message);
    logger.info(`[dev mail] membership ${message.decision} notification accepted for ${maskEmail(message.to)} (nothing is sent)`);
  }
}

/** Tests: keeps messages in memory, prints nothing. */
export class InMemoryMailService implements MailService {
  readonly outbox: VerificationEmail[] = [];
  /** The rendered Arabic message for every entry of `outbox`, in the same order. */
  readonly rendered: RenderedEmail[] = [];
  /** Set to make the next sends fail (simulates a provider outage). */
  failWith: Error | null = null;
  /** Teacher-decision notifications, in order, with their rendered message. */
  readonly decisions: TeacherDecisionEmail[] = [];
  readonly renderedDecisions: RenderedEmail[] = [];
  /** Set to make the next decision notifications fail (a provider outage after the decision was committed). */
  failDecisionsWith: Error | null = null;
  /** Membership-decision notifications (Sprint 3), in order, with their rendered message. */
  readonly membershipDecisions: MembershipDecisionEmail[] = [];
  readonly renderedMembershipDecisions: RenderedEmail[] = [];
  failMembershipDecisionsWith: Error | null = null;

  async sendVerificationEmail(message: VerificationEmail): Promise<void> {
    if (this.failWith) throw this.failWith;
    const rendered = renderVerificationMessage(message);
    this.outbox.push(message);
    this.rendered.push(rendered);
  }

  async sendTeacherDecisionEmail(message: TeacherDecisionEmail): Promise<void> {
    if (this.failDecisionsWith) throw this.failDecisionsWith;
    const rendered = renderTeacherDecisionMessage(message);
    this.decisions.push(message);
    this.renderedDecisions.push(rendered);
  }

  async sendMembershipDecisionEmail(message: MembershipDecisionEmail): Promise<void> {
    if (this.failMembershipDecisionsWith) throw this.failMembershipDecisionsWith;
    const rendered = renderMembershipDecisionMessage(message);
    this.membershipDecisions.push(message);
    this.renderedMembershipDecisions.push(rendered);
  }

  clear(): void {
    this.membershipDecisions.length = 0;
    this.renderedMembershipDecisions.length = 0;
    this.failMembershipDecisionsWith = null;
    this.outbox.length = 0;
    this.rendered.length = 0;
    this.failWith = null;
    this.decisions.length = 0;
    this.renderedDecisions.length = 0;
    this.failDecisionsWith = null;
  }
}

/**
 * Production until a provider is chosen: fails loudly and never prints or stores the link
 * (which contains the token). Registration treats the failure as best effort, so users can
 * still request a resend once a provider exists.
 */
export class UnconfiguredMailService implements MailService {
  async sendVerificationEmail(): Promise<never> {
    throw new MailNotConfiguredError();
  }

  /** No provider (OD-03): the decision stands, the notification is reported as not sent (logged by the caller). */
  async sendTeacherDecisionEmail(): Promise<never> {
    throw new MailNotConfiguredError();
  }

  async sendMembershipDecisionEmail(): Promise<never> {
    throw new MailNotConfiguredError();
  }
}

export interface MailServiceOptions {
  /** Development only: write each email to the local outbox folder (never honoured in production or tests). */
  localOutbox?: boolean;
  /** Test hook for the outbox folder. */
  localOutboxDir?: string;
}

export function createMailService(nodeEnv: Env["NODE_ENV"], options: MailServiceOptions = {}): MailService {
  switch (nodeEnv) {
    case "production":
      // Whatever the options say: no outbox, no printing, no sending until a provider is chosen (OD-03).
      return new UnconfiguredMailService();
    case "test":
      return new InMemoryMailService();
    default:
      return options.localOutbox ? new LocalOutboxMailService(options.localOutboxDir) : new DevelopmentMailService();
  }
}
