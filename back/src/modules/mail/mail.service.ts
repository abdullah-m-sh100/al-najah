import type { Env } from "../../config/env.js";
import { logger } from "../../utils/logger.js";

/**
 * Mail service (contract task T-4). Only an interface and development/test stand-ins exist:
 * no email provider has been chosen (OD-03), so nothing here can send a real email.
 */

export interface VerificationEmail {
  to: string;
  fullName: string;
  /** Link containing the single-use token. Secret: only ever put in the email itself. */
  verificationUrl: string;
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
 * Development: prints the link so a developer can complete the flow by hand.
 * It exists ONLY outside production — {@link createMailService} never returns it there.
 */
export class DevelopmentMailService implements MailService {
  async sendVerificationEmail(message: VerificationEmail): Promise<void> {
    logger.info(`[dev mail] Verification email for ${message.to}: ${message.verificationUrl}`);
  }
}

/** Tests: keeps messages in memory, prints nothing. */
export class InMemoryMailService implements MailService {
  readonly outbox: VerificationEmail[] = [];
  /** Set to make the next sends fail (simulates a provider outage). */
  failWith: Error | null = null;

  async sendVerificationEmail(message: VerificationEmail): Promise<void> {
    if (this.failWith) throw this.failWith;
    this.outbox.push(message);
  }

  clear(): void {
    this.outbox.length = 0;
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

export function createMailService(nodeEnv: Env["NODE_ENV"]): MailService {
  switch (nodeEnv) {
    case "production":
      return new UnconfiguredMailService();
    case "test":
      return new InMemoryMailService();
    default:
      return new DevelopmentMailService();
  }
}
