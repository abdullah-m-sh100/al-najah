import type { Env } from "../../config/env.js";
import { logger } from "../../utils/logger.js";
import { LocalOutboxMailService } from "./local-outbox.js";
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
}

/** What every provider hands to its transport: the Arabic template of T-14 (§12 L-5). */
export function renderVerificationMessage(message: VerificationEmail): RenderedEmail {
  return renderVerificationEmail({
    fullName: message.fullName ?? "",
    verificationUrl: message.verificationUrl,
    expiresInHours: message.expiresInHours ?? 24,
  });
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
}

/** Tests: keeps messages in memory, prints nothing. */
export class InMemoryMailService implements MailService {
  readonly outbox: VerificationEmail[] = [];
  /** The rendered Arabic message for every entry of `outbox`, in the same order. */
  readonly rendered: RenderedEmail[] = [];
  /** Set to make the next sends fail (simulates a provider outage). */
  failWith: Error | null = null;

  async sendVerificationEmail(message: VerificationEmail): Promise<void> {
    if (this.failWith) throw this.failWith;
    const rendered = renderVerificationMessage(message);
    this.outbox.push(message);
    this.rendered.push(rendered);
  }

  clear(): void {
    this.outbox.length = 0;
    this.rendered.length = 0;
    this.failWith = null;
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
