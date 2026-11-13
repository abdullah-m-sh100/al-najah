import { config as loadDotenv } from "dotenv";

import { clearOutbox, defaultOutboxDir, latestVerificationLink, listOutbox } from "../modules/mail/local-outbox.js";

/**
 * `npm run mail:outbox` — LOCAL-ONLY helper to read the emails the development server saved in `back/.local-mail`
 * (only when `MAIL_LOCAL_OUTBOX=true`): verification emails and, since S2-UNIFIED-07, teacher-decision notices.
 * `--latest` / `--to` print verification LINKS only; a decision notice has no link.
 *
 *   npm run mail:outbox                    list (newest first), without links
 *   npm run mail:outbox -- --latest        print the newest link
 *   npm run mail:outbox -- --to a@b.com    print the newest link for that address
 *   npm run mail:outbox -- --clear         delete the saved messages
 *
 * A link contains a secret token: it is printed only when you ask for it, to your own terminal. The command
 * refuses to run when NODE_ENV=production.
 */

loadDotenv({ quiet: true, ...(process.env.DOTENV_CONFIG_PATH ? { path: process.env.DOTENV_CONFIG_PATH } : {}) });

if (process.env.NODE_ENV === "production") {
  console.error("The local mail outbox is a development aid and is not available when NODE_ENV=production.");
  process.exit(2);
}

const args = process.argv.slice(2);
const dir = defaultOutboxDir();

if (args.includes("--clear")) {
  console.log(`Removed ${clearOutbox(dir)} saved message(s).`);
  process.exit(0);
}

const entries = listOutbox(dir);
const toIndex = args.indexOf("--to");
const wanted = toIndex >= 0 ? args[toIndex + 1]?.trim().toLowerCase() : undefined;

if (args.includes("--latest") || wanted !== undefined) {
  const link = latestVerificationLink(entries, wanted);
  if (link === null) {
    console.error("No saved message matches. Is MAIL_LOCAL_OUTBOX=true set for the development server?");
    process.exit(1);
  }
  console.log(link);
  process.exit(0);
}

if (entries.length === 0) {
  console.log("The local outbox is empty. Start the API with MAIL_LOCAL_OUTBOX=true and request a verification email.");
} else {
  for (const entry of entries) {
    const kind =
      entry.kind === "teacher_decision" ? `decision:${entry.decision}` : entry.kind === "membership_decision" ? `membership:${entry.decision}` : "verification";
    console.log(`${entry.createdAt}  ${kind.padEnd(17)}  ${entry.to}  ${entry.subject}`);
  }
  console.log("\nUse --latest (or --to <email>) to print a link.");
}
