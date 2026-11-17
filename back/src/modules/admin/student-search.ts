/**
 * Student directory search (Sprint 4.5 P1; contract 03 section 7, 04 section L, 07 section 3). Pure: no Mongoose, no
 * network, no clock - the unit tests load it directly. Backend source holds no Arabic letters (rule AC-LANG-05), so every
 * Arabic character below is built from its code point.
 *
 * Two kinds of search, both bounded, none of them a regular expression typed by the client:
 *
 *   - by NAME: the stored `users.searchTokens` (normalised words of the name, written once) are matched by PREFIX with
 *     index-friendly `$gte`/`$lt` ranges, one `$elemMatch` per typed word (AND between words);
 *   - by EMAIL: a query containing "@" is a prefix range on the stored (lower-case) `users.email`.
 *
 * Why `$elemMatch` and not a bare range: on an array field a bare `{ $gte: a, $lt: b }` may be satisfied by two
 * DIFFERENT elements (`["ab","zz"]` matches the range for "ac" through "zz" >= "ac" and "ab" < "ac"+U+FFFF), which would
 * return students that do not contain the word at all. `$elemMatch` forces one element to satisfy both bounds.
 */

/** Version of the normalisation algorithm. A change of the algorithm bumps it and the backfill re-indexes the stale ones. */
export const SEARCH_TOKENS_VERSION = 1;

/** Stored tokens: at most 8 words, each at most 50 characters (03 section 7). */
export const SEARCH_TOKENS_MAX = 8;
export const SEARCH_TOKEN_MAX_LENGTH = 50;

/** The typed query: 2-100 characters, at most 5 words are used (04 section L). */
export const SEARCH_QUERY_LIMITS = { min: 2, max: 100, maxWords: 5 } as const;

const chars = (...codePoints: number[]): string => String.fromCodePoint(...codePoints);

const ALEF = chars(0x0627);
const YAA = chars(0x064a);
const HAA = chars(0x0647);
const WAW = chars(0x0648);

/** Arabic harakat (U+064B-U+065F), the dagger alef (U+0670) and the tatweel (U+0640). */
const DIACRITICS = new RegExp(`[${chars(0x064b)}-${chars(0x065f)}${chars(0x0670)}${chars(0x0640)}]`, "g");
/** Alef with hamza above, hamza below, madda, and alef wasla. */
const ALEF_FORMS = new RegExp(`[${chars(0x0623, 0x0625, 0x0622, 0x0671)}]`, "g");
const ALEF_MAQSURA = new RegExp(chars(0x0649), "g");
const TAA_MARBUTA = new RegExp(chars(0x0629), "g");
const HAMZA_ON_WAW = new RegExp(chars(0x0624), "g");
const HAMZA_ON_YAA = new RegExp(chars(0x0626), "g");

/**
 * Folds the spelling variants people actually type into one form, and splits the result into words.
 *
 *   NFKC -> lower case -> harakat/tatweel removed -> alef forms (hamza above/below, madda, wasla) -> plain alef,
 *   alef maqsura -> yaa, taa marbuta -> haa, hamza on waw -> waw, hamza on yaa -> yaa ->
 *   everything that is not a letter or digit becomes a space -> split -> drop empty and repeated words.
 *
 * Unlike the navigation search, the definite article (alef-laam) is NOT removed: it is part of real names, and a prefix
 * typed from the start of such a name must find it. Returns at most {@link SEARCH_TOKENS_MAX} words of at most
 * {@link SEARCH_TOKEN_MAX_LENGTH} characters.
 */
export function normalizeSearchText(raw: string): string[] {
  const folded = raw
    .normalize("NFKC")
    .toLowerCase()
    .replace(DIACRITICS, "")
    .replace(ALEF_FORMS, ALEF)
    .replace(ALEF_MAQSURA, YAA)
    .replace(TAA_MARBUTA, HAA)
    .replace(HAMZA_ON_WAW, WAW)
    .replace(HAMZA_ON_YAA, YAA)
    .replace(/[^\p{L}\p{N}]+/gu, " ");
  const seen = new Set<string>();
  const words: string[] = [];
  for (const word of folded.split(" ")) {
    if (word === "") continue;
    const token = Array.from(word).slice(0, SEARCH_TOKEN_MAX_LENGTH).join("");
    if (seen.has(token)) continue;
    seen.add(token);
    words.push(token);
    if (words.length === SEARCH_TOKENS_MAX) break;
  }
  return words;
}

/** The highest BMP code unit: every string starting with `prefix` sorts below `prefix` + this character. */
const PREFIX_END = String.fromCharCode(0xffff);
const prefixEnd = (prefix: string): string => `${prefix}${PREFIX_END}`;

export type StudentSearch =
  | { kind: "none" }
  | { kind: "email"; prefix: string }
  | { kind: "name"; words: string[] };

/**
 * Decides which search a (trimmed, already length-checked) query is. A query with "@" is an email prefix; anything else
 * is a name search over at most {@link SEARCH_QUERY_LIMITS.maxWords} normalised words. A query that normalises to no
 * word at all (only punctuation) is `null`: the caller refuses it as an invalid format instead of returning everyone.
 */
export function classifySearch(query: string | undefined): StudentSearch | null {
  if (query === undefined || query === "") return { kind: "none" };
  if (query.includes("@")) return { kind: "email", prefix: query.toLowerCase() };
  const words = normalizeSearchText(query).slice(0, SEARCH_QUERY_LIMITS.maxWords);
  return words.length === 0 ? null : { kind: "name", words };
}

/** The part of the `users` filter a search adds (to `{ role: "student", schemaVersion: 1 }` and the status). */
export function searchFilter(search: StudentSearch): Record<string, unknown> {
  switch (search.kind) {
    case "none":
      return {};
    case "email":
      return { email: { $gte: search.prefix, $lt: prefixEnd(search.prefix) } };
    case "name":
      return {
        $and: search.words.map((word) => ({ searchTokens: { $elemMatch: { $gte: word, $lt: prefixEnd(word) } } })),
      };
  }
}

/** Whether a search needs the name index and the completed backfill (the readiness gate of 03 section 11.4). */
export const needsNameIndex = (search: StudentSearch): boolean => search.kind === "name";
