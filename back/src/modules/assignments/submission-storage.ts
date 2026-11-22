import { dirname, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

import { env } from "../../config/env.js";
import { createLocalContentStorage, type ContentStorage } from "../content/content-storage.js";

/**
 * The DEDICATED private storage of student submissions (Sprint 6 contract §7, S6-20). It is the Sprint 4 local storage
 * (same safety rules: opaque keys, real directories, exclusive 0600 creates, PDF signature and trailer, bounded size) pointed
 * at a DIFFERENT root, so `content:cleanup` — which only reads the lesson root — can never see or remove a submission file.
 *
 * Root: `SUBMISSION_STORAGE_DIR`, else `back/.local-storage/submissions` (git-ignored, never static). Layout below it:
 * `tmp/<key>.part` and `pdf/<key>`. The lesson storage uses `<CONTENT root>/tmp` and `<CONTENT root>/pdf`; the two roots
 * must therefore never be the same folder nor lie inside each other's `tmp` / `pdf`: {@link assertIsolatedStorageRoots}
 * refuses to build the module otherwise.
 *
 * Development storage only: no quota, no antivirus, no retention (contract §7, §17).
 */

/** `back/.local-storage/submissions`, wherever this file runs from (`src/modules/assignments` or `dist/modules/assignments`). */
export const defaultSubmissionDir = (): string => resolve(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", ".local-storage", "submissions");

export const configuredSubmissionDir = (fallback: string): string => env.SUBMISSION_STORAGE_DIR ?? fallback;

const norm = (path: string): string => (process.platform === "win32" ? resolve(path).toLowerCase() : resolve(path));
const within = (child: string, parent: string): boolean => child === parent || child.startsWith(parent + sep);

/**
 * Throws when the submission root and the lesson root could ever touch the same file: equal roots, or either root inside
 * the other's `tmp` / `pdf` folder (the only places `content:cleanup` reads).
 */
export function assertIsolatedStorageRoots(contentRoot: string, submissionRoot: string): void {
  const content = norm(contentRoot);
  const submissions = norm(submissionRoot);
  const contentDirs = [resolve(content, "tmp"), resolve(content, "pdf")];
  const submissionDirs = [resolve(submissions, "tmp"), resolve(submissions, "pdf")];
  if (content === submissions || contentDirs.some((dir) => within(submissions, dir)) || submissionDirs.some((dir) => within(content, dir))) {
    throw new Error("submission storage must be a separate folder from the lesson storage");
  }
}

export function createSubmissionStorage(submissionRoot: string, contentRoot: string): ContentStorage {
  assertIsolatedStorageRoots(contentRoot, submissionRoot);
  return createLocalContentStorage(submissionRoot);
}
