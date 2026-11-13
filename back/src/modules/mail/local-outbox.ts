import { randomBytes } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { logger } from "../../utils/logger.js";
import type { MailService, MembershipDecisionEmail, TeacherDecisionEmail, VerificationEmail } from "./mail.service.js";
import { maskEmail, renderMembershipDecisionMessage, renderTeacherDecisionMessage, renderVerificationMessage } from "./mail.service.js";
import type { RenderedEmail } from "./templates/verification-email.js";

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

/** `verification`: the sign-up link (secret token). `teacher_decision` / `membership_decision`: notices (no secret). */
export type OutboxKind = "verification" | "teacher_decision" | "membership_decision";

export interface OutboxEntry {
  file: string;
  kind: OutboxKind;
  to: string;
  subject: string;
  createdAt: string;
  /** Verification messages only; `null` for decision notifications. */
  verificationUrl: string | null;
  /** Decision notifications only. */
  decision?: "approved" | "rejected";
}

interface StoredMessage {
  file: string;
  /** Absent in files written before S2-UNIFIED-07: those are verification messages. */
  kind?: OutboxKind;
  to: string;
  subject: string;
  createdAt: string;
  verificationUrl?: string;
  decision?: "approved" | "rejected";
  html: string;
  text: string;
}

/**
 * Message file names: `<13-digit milliseconds>-<6-digit sequence>-<12 hex>.json`.
 * The sequence makes the order deterministic when several messages are written in the same millisecond (or when
 * the clock steps back): within one process, every new name sorts after the previous one for that folder. The random
 * part only keeps names unique. Files written before the sequence existed (`<ms>-<12 hex>.json`) are still listed and
 * cleared, sorted before newer files of the same millisecond.
 */
const SAFE_NAME = /^([0-9]{13})-(?:([0-9]{6})-)?[0-9a-f]{12}\.json$/;
const MAX_SEQUENCE = 999_999;

/** The last name issued per folder in this process: its millisecond and sequence. */
const issued = new Map<string, { ms: number; seq: number }>();

/** The next (millisecond, sequence) pair for `dir`: never before the previous one, whatever the clock says. */
function nextStamp(dir: string, now: number): { ms: number; seq: number } {
  const last = issued.get(dir);
  let next: { ms: number; seq: number };
  if (!last || now > last.ms) next = { ms: now, seq: 0 };
  else if (last.seq < MAX_SEQUENCE) next = { ms: last.ms, seq: last.seq + 1 };
  else next = { ms: last.ms + 1, seq: 0 }; // a million messages in one millisecond: borrow the next millisecond
  issued.set(dir, next);
  return next;
}

/** Sort key of a file name: (milliseconds, sequence); the old format has sequence -1. */
function sortKey(name: string): [number, number] {
  const match = SAFE_NAME.exec(name);
  return [Number(match?.[1] ?? 0), match?.[2] === undefined ? -1 : Number(match[2])];
}

function ensureDir(dir: string): void {
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true, mode: 0o700 });
}

/** The outbox's own message files, oldest first. */
function files(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((name) => SAFE_NAME.test(name))
    .sort((a, b) => {
      const [msA, seqA] = sortKey(a);
      const [msB, seqB] = sortKey(b);
      return msA - msB || seqA - seqB || (a < b ? -1 : a > b ? 1 : 0);
    });
}

export class LocalOutboxMailService implements MailService {
  constructor(
    private readonly dir: string = defaultOutboxDir(),
    /** Injectable clock (tests write several messages in one millisecond). */
    private readonly now: () => number = Date.now,
  ) {}

  async sendVerificationEmail(message: VerificationEmail): Promise<void> {
    const rendered = renderVerificationMessage(message);
    this.save(message.to, rendered, { kind: "verification", verificationUrl: message.verificationUrl });
    // The link is NOT logged. The recipient is masked, so the log line is useless to anyone but its owner.
    logger.info(`[dev mail] verification email for ${maskEmail(message.to)} saved to the local outbox (run: npm run mail:outbox)`);
  }

  async sendTeacherDecisionEmail(message: TeacherDecisionEmail): Promise<void> {
    const rendered = renderTeacherDecisionMessage(message);
    this.save(message.to, rendered, { kind: "teacher_decision", decision: message.decision });
    // Neither the content nor the reason is logged.
    logger.info(`[dev mail] teacher ${message.decision} notification for ${maskEmail(message.to)} saved to the local outbox (run: npm run mail:outbox)`);
  }

  async sendMembershipDecisionEmail(message: MembershipDecisionEmail): Promise<void> {
    const rendered = renderMembershipDecisionMessage(message);
    this.save(message.to, rendered, { kind: "membership_decision", decision: message.decision });
    logger.info(`[dev mail] membership ${message.decision} notification for ${maskEmail(message.to)} saved to the local outbox (run: npm run mail:outbox)`);
  }

  /** Same file format, naming, ordering, permissions and 30-message cap for every kind of message. */
  private save(to: string, rendered: RenderedEmail, extra: Pick<StoredMessage, "kind" | "verificationUrl" | "decision">): void {
    ensureDir(this.dir);
    const stamp = nextStamp(resolve(this.dir), this.now());
    const file = `${String(stamp.ms).padStart(13, "0")}-${String(stamp.seq).padStart(6, "0")}-${randomBytes(6).toString("hex")}.json`;
    const stored: StoredMessage = {
      file,
      ...extra,
      to,
      subject: rendered.subject,
      createdAt: new Date(stamp.ms).toISOString(),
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
  }
}

/** Newest first. Unreadable or foreign files are ignored. */
export function listOutbox(dir: string = defaultOutboxDir()): OutboxEntry[] {
  const entries: OutboxEntry[] = [];
  for (const name of files(dir).reverse()) {
    try {
      const parsed = JSON.parse(readFileSync(join(dir, name), "utf8")) as Partial<StoredMessage>;
      if (typeof parsed.to !== "string") continue;
      const common = { file: name, to: parsed.to, subject: String(parsed.subject ?? ""), createdAt: String(parsed.createdAt ?? "") };
      if (parsed.kind === "teacher_decision" || parsed.kind === "membership_decision") {
        if (parsed.decision === "approved" || parsed.decision === "rejected") {
          entries.push({ ...common, kind: parsed.kind, verificationUrl: null, decision: parsed.decision });
        }
      } else if ((parsed.kind === undefined || parsed.kind === "verification") && typeof parsed.verificationUrl === "string") {
        // Files without `kind` were written before S2-UNIFIED-07: verification messages.
        entries.push({ ...common, kind: "verification", verificationUrl: parsed.verificationUrl });
      }
    } catch {
      // skip
    }
  }
  return entries;
}

/**
 * The newest VERIFICATION link (optionally for one address) for `npm run mail:outbox -- --latest / --to`.
 * Decision notices carry no link and are never returned.
 */
export function latestVerificationLink(entries: readonly OutboxEntry[], to?: string): string | null {
  const wanted = to?.trim().toLowerCase();
  const match = entries.find((entry) => entry.kind === "verification" && entry.verificationUrl !== null && (wanted === undefined || entry.to.toLowerCase() === wanted));
  return match?.verificationUrl ?? null;
}

/** Removes only the outbox's own message files. Returns how many. */
export function clearOutbox(dir: string = defaultOutboxDir()): number {
  const names = files(dir);
  for (const name of names) rmSync(join(dir, name), { force: true });
  return names.length;
}
