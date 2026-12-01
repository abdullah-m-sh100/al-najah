import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

/**
 * The backend half of `AC-LANG-05` (Sprint 1 contract §8.12: "Arabic appears only in message catalogues, templates and
 * UI"). Arabic is allowed in the mail module (templates and mail copy) and in the files named below, ONE BY ONE — never
 * a folder, pattern or suffix. Adding a file needs an owner decision and a record in
 * `docs/ac-lang-05-localization-exception.md`.
 */
export const ARABIC_MAIL_DIRECTORY = "src/modules/mail/";
export const ARABIC_EXCEPTION_FILES: readonly string[] = ["src/modules/notifications/notification-messages.ar.ts"];

const LITERAL = /[؀-ۿ]/;
/** The same characters written as escapes (`\uXXXX`, `\u{XXX}`): still Arabic source text, so still covered. */
const ESCAPED = /\\u(?:06[0-9a-fA-F]{2}|\{0*6[0-9a-fA-F]{2}\})/;

export const containsArabic = (text: string): boolean => LITERAL.test(text) || ESCAPED.test(text);

export const isArabicAllowed = (file: string): boolean => file.startsWith(ARABIC_MAIL_DIRECTORY) || ARABIC_EXCEPTION_FILES.includes(file);

/** Every `.ts` / `.tsx` file under a directory, except node_modules and build output. */
export function sourceFiles(directory: string): string[] {
  const found: string[] = [];
  for (const name of readdirSync(directory)) {
    if (name === "node_modules" || name === "dist" || name === ".next") continue;
    const path = join(directory, name);
    if (statSync(path).isDirectory()) found.push(...sourceFiles(path));
    else if (/\.(ts|tsx)$/.test(name)) found.push(path);
  }
  return found;
}

/** The source files of `<backRoot>/src` that hold Arabic, as `src/...` paths with forward slashes. */
export function filesWithArabic(backRoot: string): string[] {
  return sourceFiles(join(backRoot, "src"))
    .filter((path) => containsArabic(readFileSync(path, "utf8")))
    .map((path) => relative(backRoot, path).replace(/\\/g, "/"))
    .sort();
}
