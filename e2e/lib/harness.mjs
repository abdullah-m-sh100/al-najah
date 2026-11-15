// Shared harness of the isolated end-to-end suites (Sprint 3). No dependency of its own: it borrows `mongoose` and
// `argon2` from back/node_modules and drives a locally installed Chrome over the DevTools protocol (Node's WebSocket).
//
// Isolation rules, enforced here and not configurable away:
//  - the database name MUST end in "_test" (alnajah_dev / production are refused before any connection);
//  - the API is a COPY of back/dist in a fresh temporary folder, started with DOTENV_CONFIG_PATH pointing nowhere, so the
//    developer's back/.env is never read and the copy writes its own temporary .local-mail (never back/.local-mail);
//  - ports 3100 / 4100 must be free; the developer's 3000 / 4000 are never used, and the browser blocks requests to them;
//  - every run uses a random password; nothing secret is printed or written to the repository.
import { spawn, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { cpSync, existsSync, lstatSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, unlinkSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
export const BACK = join(ROOT, "back");
export const FRONT = join(ROOT, "front");
export const API_PORT = 4100;
export const WEB_PORT = 3100;
export const API = `http://localhost:${API_PORT}/api/v1`;
export const APP = `http://localhost:${WEB_PORT}`;
export const TEST_URI = process.env.E2E_MONGODB_URI ?? "mongodb://127.0.0.1:27017/alnajah_test";
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const backRequire = createRequire(join(BACK, "package.json"));
export const mongoose = backRequire("mongoose");
export const argon2 = backRequire("argon2");

/** A fresh password for every run (never a fixed credential). */
export const PASSWORD = `E2e-${randomBytes(9).toString("base64url")}-9`;

export function assertTestDatabase(uri = TEST_URI) {
  const name = /^mongodb(?:\+srv)?:\/\/[^/]*\/([^?]+)/.exec(uri)?.[1];
  if (!name || !/^[A-Za-z0-9][A-Za-z0-9_-]*_test$/.test(name)) {
    console.error(`refusing: E2E suites only run against a database whose name ends in "_test" (got "${name ?? "none"}")`);
    process.exit(2);
  }
  return name;
}

export async function assertPortsFree(ports = [API_PORT, WEB_PORT]) {
  for (const port of ports) {
    try {
      await fetch(`http://localhost:${port}/`);
      console.error(`refusing: something already listens on ${port}`);
      process.exit(2);
    } catch {}
  }
}

export async function connectTestDatabase() {
  const name = assertTestDatabase();
  await mongoose.connect(TEST_URI);
  if (mongoose.connection.name !== name) throw new Error("refusing: connected to an unexpected database");
  return (collection) => mongoose.connection.collection(collection);
}

/** A copy of the compiled API in a temporary folder (its own outbox), with node_modules linked, not copied. */
export function prepareApiCopy() {
  if (!existsSync(join(BACK, "dist", "server.js"))) {
    console.error("refusing: back/dist is missing — run `npm run build` in back/ first");
    process.exit(2);
  }
  const dir = mkdtempSync(join(tmpdir(), "alnajah-e2e-api-"));
  cpSync(join(BACK, "dist"), join(dir, "dist"), { recursive: true });
  cpSync(join(BACK, "package.json"), join(dir, "package.json"));
  symlinkSync(join(BACK, "node_modules"), join(dir, "node_modules"), process.platform === "win32" ? "junction" : "dir");
  const cleanup = () => {
    // Remove the LINK first (never what it points to), then the temporary copy.
    const link = join(dir, "node_modules");
    if (existsSync(link) && lstatSync(link).isSymbolicLink()) unlinkSync(link);
    if (existsSync(link)) throw new Error("refusing to delete: node_modules link could not be removed safely");
    rmSync(dir, { recursive: true, force: true });
  };
  return { dir, outbox: join(dir, ".local-mail"), cleanup };
}

export function startApi(dir, extraEnv = {}) {
  return spawn(process.execPath, ["dist/server.js"], {
    cwd: dir,
    stdio: "ignore",
    env: {
      PATH: process.env.PATH,
      SystemRoot: process.env.SystemRoot,
      DOTENV_CONFIG_PATH: join(dir, "no-such-env-file"),
      NODE_ENV: "development",
      PORT: String(API_PORT),
      MONGODB_URI: TEST_URI,
      FRONTEND_URL: APP,
      MAIL_LOCAL_OUTBOX: "true",
      ...extraEnv,
    },
  });
}

/** The production Next.js build must have been made for the isolated API (`NEXT_PUBLIC_API_BASE_URL=…:4100`). */
export function startWeb() {
  const staticDir = join(FRONT, ".next", "static");
  const bundled = (dir) => readdirSync(dir, { recursive: true }).some((f) => String(f).endsWith(".js") && readFileSync(join(dir, String(f)), "utf8").includes(`localhost:${API_PORT}`));
  if (!existsSync(staticDir) || !bundled(staticDir)) {
    console.error(`refusing: front/.next is not built for the isolated API. Run in front/: NEXT_PUBLIC_API_BASE_URL=${API} npm run build`);
    process.exit(2);
  }
  return spawn(process.execPath, [join(FRONT, "node_modules", "next", "dist", "bin", "next"), "start", "-p", String(WEB_PORT)], { cwd: FRONT, stdio: "ignore", env: { ...process.env, PORT: String(WEB_PORT) } });
}

export async function waitForStack({ web = false } = {}) {
  for (let i = 0; i < 120; i++) {
    try {
      if ((await fetch(`${API}/health`)).ok && (!web || (await fetch(`${APP}/login`)).ok)) return;
    } catch {}
    await sleep(500);
  }
  throw new Error("the isolated stack did not start");
}

export function readOutbox(outbox) {
  return existsSync(outbox) ? readdirSync(outbox).filter((f) => f.endsWith(".json")).sort().map((f) => JSON.parse(readFileSync(join(outbox, f), "utf8"))) : [];
}
export function latestToken(outbox, to) {
  const message = readOutbox(outbox).filter((m) => m.kind === "verification" && m.to === to).at(-1);
  return message ? new URL(message.verificationUrl).searchParams.get("token") : null;
}

/** Seeds an approved Sprint 1 user (and a teacher profile) directly in the TEST database. */
export async function seedUser(col, { email, role, fullName }) {
  const hash = await argon2.hash(PASSWORD, { type: argon2.argon2id });
  const at = new Date(Date.now() - 86_400_000);
  const _id = (
    await col("users").insertOne({
      fullName, email, phone: role === "teacher" ? "+201012345678" : null, passwordHash: hash, passwordChangedAt: new Date(Date.now() - 2 * 86_400_000),
      role, status: "approved", statusReason: null, statusChangedAt: null, statusChangedBy: null, emailVerifiedAt: at,
      emailVerification: { tokenHash: null, expiresAt: null, lastSentAt: null, sendCount: 0, windowStartedAt: null }, lastLoginAt: null, schemaVersion: 1, createdAt: at, updatedAt: at,
    })
  ).insertedId;
  if (role === "teacher") await col("teacherProfiles").insertOne({ userId: _id, subjects: ["الرياضيات"], gradeLevels: ["grade_10"], yearsOfExperience: 4, bio: "معلم رياضيات بخبرة في المرحلة الثانوية.", schemaVersion: 1, createdAt: at, updatedAt: at });
  return _id;
}

/** PASS/FAIL bookkeeping. Details of failures are shortened; secrets are never passed to `check`. */
export function checker() {
  const results = [];
  const check = (name, pass, detail) => {
    results.push(Boolean(pass));
    console.log(`${pass ? "PASS" : "FAIL"}  ${name}${pass ? "" : "  -> " + (JSON.stringify(detail) ?? "").slice(0, 300)}`);
  };
  const summary = () => {
    const failed = results.filter((r) => !r).length;
    console.log(`\n${results.length - failed}/${results.length} checks passed`);
    return failed;
  };
  return { check, summary };
}

export function chromePath() {
  if (process.env.E2E_CHROME_PATH) return process.env.E2E_CHROME_PATH;
  const candidates = process.platform === "win32"
    ? ["C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe", "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe"]
    : process.platform === "darwin" ? ["/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"] : ["/usr/bin/google-chrome", "/usr/bin/chromium"];
  const found = candidates.find((p) => existsSync(p));
  if (!found) {
    console.error("refusing: Chrome not found — set E2E_CHROME_PATH");
    process.exit(2);
  }
  return found;
}

/**
 * Builds EVERY index of the backend in the TEST database with the backend's own command (`db:ensure-indexes --scope all
 * --execute`), which itself refuses any non-"*_test" database without an explicit confirmation. The isolated API copy runs
 * with NODE_ENV=development, where nothing creates indexes by itself.
 */
export function ensureTestIndexes() {
  assertTestDatabase();
  const res = spawnSync(process.execPath, [join(BACK, "node_modules", "tsx", "dist", "cli.mjs"), "src/maintenance/ensure-indexes.ts", "--scope", "all", "--execute"], {
    cwd: BACK,
    encoding: "utf8",
    env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, DOTENV_CONFIG_PATH: join(BACK, "no-such-env-file"), MONGODB_URI: TEST_URI, NODE_ENV: "development" },
  });
  if (res.status !== 0) throw new Error(`could not build the test indexes: ${res.stderr || res.stdout}`);
}

/** A temporary private-storage folder for the API copy (never back/.local-storage). */
export function tempStorageDir() {
  return mkdtempSync(join(tmpdir(), "alnajah-e2e-storage-"));
}

/** A minimal valid PDF (signature + trailer). */
export function samplePdf(label = "sample") {
  return Buffer.from(`%PDF-1.4
1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj
2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj
3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] >> endobj
% ${label}
trailer << /Root 1 0 R >>
%%EOF
`, "latin1");
}
