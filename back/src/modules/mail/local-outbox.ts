import { randomBytes } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { logger } from "../../utils/logger.js";
import type { MailService, VerificationEmail } from "./mail.service.js";
import { maskEmail, renderVerificationMessage } from "./mail.service.js";

/**
 * LOCAL-ONLY outbox for trying the verification flow by hand (contract v0.4, Phase 6).
 *
 * What it is: a development stand-in that, instead of sending, writes the rendered email — including the link,
 * which carries the secret token — to a folder inside `back/` that git ignores.
 * What keeps it safe:
 *  - it exists only when `NODE_ENV` is `development` AND `MAIL_LOCAL_OUTBOX=true` (the environment schema refuses the
 *    flag in production, and `createMailService` ignores it there);
 *  - nothing is sent anywhere, and no HTTP route reads or serves the folder;
 *  - the normal log line carries a masked recipient only — the link is never logged; it is shown only when a
 *    developer runs `npm run mail:outbox` on their own machine;
 *  - the folder is fixed relative to this source tree (it cannot be pointed at a served directory), created with
 *    owner-only permissions where the platform supports them, and trimmed to the latest few messages.
 */

const MAX_MESSAGES = 30;

/** `back/.local-mail`, wherever this file runs from (`src/modules/mail` or `dist/modules/mail`). */
export const defaultOutboxDir = (): string => resolve(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", ".local-mail");

export interface OutboxEntry {
  file: string;
  to: string;
  subject: string;
  createdAt: string;
  verificationUrl: string;
}

interface StoredMessage extends OutboxEntry {
  html: string;
  text: string;
}

const SAFE_NAME = /^[0-9]{13}-[0-9a-f]{12}\.json$/;

function ensureDir(dir: string): void {
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true, mode: 0o700 });
}

function files(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).filter((name) => SAFE_NAME.test(name)).sort();
}

export class LocalOutboxMailService implements MailService {
  constructor(private readonly dir: string = defaultOutboxDir()) {}

  async sendVerificationEmail(message: VerificationEmail): Promise<void> {
    const rendered = renderVerificationMessage(message);
    ensureDir(this.dir);
    const file = `${Date.now()}-${randomBytes(6).toString("hex")}.json`;
    const stored: StoredMessage = {
      file,
      to: message.to,
      subject: rendered.subject,
      createdAt: new Date().toISOString(),
      verificationUrl: message.verificationUrl,
      html: rendered.html,
      text: rendered.text,
    };
    const target = join(this.dir, file);
    writeFileSync(target, JSON.stringify(stored, null, 2), { encoding: "utf8", mode: 0o600 });
    try {
      chmodSync(target, 0o600);
    } catch {
      // Not every platform supports POSIX modes; the folder is git-ignored and local either way.
    }
    for (const old of files(this.dir).slice(0, -MAX_MESSAGES)) rmSync(join(this.dir, old), { force: true });

    // The link is NOT logged. The recipient is masked, so the log line is useless to anyone but its owner.
    logger.info(`[dev mail] verification email for ${maskEmail(message.to)} saved to the local outbox (run: npm run mail:outbox)`);
  }
}

/** Newest first. Unreadable or foreign files are ignored. */
export function listOutbox(dir: string = defaultOutboxDir()): OutboxEntry[] {
  const entries: OutboxEntry[] = [];
  for (const name of files(dir).reverse()) {
    try {
      const parsed = JSON.parse(readFileSync(join(dir, name), "utf8")) as Partial<StoredMessage>;
      if (typeof parsed.to === "string" && typeof parsed.verificationUrl === "string") {
        entries.push({
          file: name,
          to: parsed.to,
          subject: String(parsed.subject ?? ""),
          createdAt: String(parsed.createdAt ?? ""),
          verificationUrl: parsed.verificationUrl,
        });
      }
    } catch {
      // skip
    }
  }
  return entries;
}

/** Removes only the outbox's own message files. Returns how many. */
export function clearOutbox(dir: string = defaultOutboxDir()): number {
  const names = files(dir);
  for (const name of names) rmSync(join(dir, name), { force: true });
  return names.length;
}
