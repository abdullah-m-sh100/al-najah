import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";
import { ZodError } from "zod";

import {
  listStudentsQuerySchema,
  studentIdParamsSchema,
  studentMembershipsQuerySchema,
} from "../src/modules/admin/admin-students.schemas.js";
import {
  emptyMembershipCounts,
  toAdminStudentDetails,
  toAdminStudentMembership,
  toAdminStudentSummary,
  toMembershipCounts,
} from "../src/modules/admin/admin-students.mapper.js";
import {
  classifySearch,
  needsNameIndex,
  normalizeSearchText,
  SEARCH_TOKEN_MAX_LENGTH,
  SEARCH_TOKENS_MAX,
  SEARCH_TOKENS_VERSION,
  searchFilter,
} from "../src/modules/admin/student-search.js";
import { USER_DIRECTORY_INDEXES } from "../src/modules/auth/user-directory-indexes.js";
import { mapZodIssues, parseBody } from "../src/utils/validation.js";

/** Sprint 4.5 P1 - pure units of the Admin Student directory: normalisation, query building, validation, mapping. No database. */

const SRC = fileURLToPath(new URL("../src/", import.meta.url));
const read = (path: string) => readFileSync(join(SRC, path), "utf8");
/** The source without comments: the scans look at code, not at prose that names what the code must not do. */
const code = (path: string) => read(path).replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

describe("normalizeSearchText", () => {
  it("splits an Arabic name into words and keeps the article (it is part of real names)", () => {
    expect(normalizeSearchText("سارة أحمد الحسن")).toEqual(["ساره", "احمد", "الحسن"]);
  });

  it("folds hamza forms, alef maqsura, taa marbuta and the hamza carriers", () => {
    expect(normalizeSearchText("أحمد")).toEqual(normalizeSearchText("احمد"));
    expect(normalizeSearchText("إيمان")).toEqual(normalizeSearchText("ايمان"));
    expect(normalizeSearchText("آمنة")).toEqual(normalizeSearchText("امنه"));
    expect(normalizeSearchText("مصطفى")).toEqual(normalizeSearchText("مصطفي"));
    expect(normalizeSearchText("فاطمة")).toEqual(normalizeSearchText("فاطمه"));
    expect(normalizeSearchText("مؤمن")).toEqual(normalizeSearchText("مومن"));
    expect(normalizeSearchText("رئيس")).toEqual(normalizeSearchText("رييس"));
  });

  it("removes harakat, the dagger alef and tatweel", () => {
    expect(normalizeSearchText("مُحَمَّد")).toEqual(["محمد"]);
    expect(normalizeSearchText("مـحـمـد")).toEqual(["محمد"]);
    expect(normalizeSearchText("الرَّحْمَٰن")).toEqual(["الرحمن"]);
  });

  it("lower-cases Latin names, splits on punctuation and treats digits as part of a word", () => {
    expect(normalizeSearchText("Sara O'Brien-Smith")).toEqual(["sara", "o", "brien", "smith"]);
    expect(normalizeSearchText("  Ali   2nd ")).toEqual(["ali", "2nd"]);
  });

  it("applies NFKC (compatibility forms) before folding", () => {
    expect(normalizeSearchText("ｓａｒａ")).toEqual(["sara"]);
  });

  it("drops empty and repeated words, keeping the first occurrence", () => {
    expect(normalizeSearchText("علي علي  علي حسن")).toEqual(["علي", "حسن"]);
    expect(normalizeSearchText("")).toEqual([]);
    expect(normalizeSearchText("--- ...")).toEqual([]);
  });

  it("keeps at most 8 words of at most 50 characters", () => {
    const words = Array.from({ length: 12 }, (_, i) => `كلمه${"ا".repeat(i + 1)}`).join(" ");
    expect(normalizeSearchText(words)).toHaveLength(SEARCH_TOKENS_MAX);
    const long = normalizeSearchText("ب".repeat(120));
    expect(long).toHaveLength(1);
    expect(Array.from(long[0] as string)).toHaveLength(SEARCH_TOKEN_MAX_LENGTH);
  });

  it("is deterministic and idempotent on its own output", () => {
    const once = normalizeSearchText("  أَحْمَدُ  الشَّيخ  ");
    expect(normalizeSearchText(once.join(" "))).toEqual(once);
    expect(SEARCH_TOKENS_VERSION).toBe(1);
  });
});

describe("classifySearch and searchFilter", () => {
  it("no query means no search and no extra filter", () => {
    expect(classifySearch(undefined)).toEqual({ kind: "none" });
    expect(searchFilter({ kind: "none" })).toEqual({});
  });

  it("a query with @ is an email PREFIX range on the lower-cased query (no regular expression)", () => {
    const search = classifySearch("Sara@Exa");
    expect(search).toEqual({ kind: "email", prefix: "sara@exa" });
    expect(searchFilter(search as never)).toEqual({ email: { $gte: "sara@exa", $lt: "sara@exa￿" } });
    expect(needsNameIndex(search as never)).toBe(false);
  });

  it("a name query is one $elemMatch prefix range per word, ANDed", () => {
    const search = classifySearch("سارة أح");
    expect(search).toEqual({ kind: "name", words: ["ساره", "اح"] });
    expect(searchFilter(search as never)).toEqual({
      $and: [
        { searchTokens: { $elemMatch: { $gte: "ساره", $lt: "ساره￿" } } },
        { searchTokens: { $elemMatch: { $gte: "اح", $lt: "اح￿" } } },
      ],
    });
    expect(needsNameIndex(search as never)).toBe(true);
  });

  it("uses at most 5 words of a long query", () => {
    const search = classifySearch("أ1 ب2 ج3 د4 هـ5 و6 ز7");
    expect(search?.kind === "name" && search.words.length).toBe(5);
  });

  it("a query with no searchable word is refused (null), never 'everyone'", () => {
    expect(classifySearch("-- ..")).toBeNull();
  });

  it("never emits a regular expression or an unbounded operator", () => {
    const text = JSON.stringify([searchFilter(classifySearch("سارة أحمد") as never), searchFilter(classifySearch("a@b") as never)]);
    expect(text).not.toMatch(/\$regex|\$where|\$text|\$expr|\$function/);
    expect(code("modules/admin/student-search.ts")).not.toMatch(/\$regex/);
    // The only RegExp objects are the fixed Arabic folding classes built from code points - never from the client's text.
    expect(code("modules/admin/student-search.ts").match(/new RegExp\(/g)).toHaveLength(6);
  });

  it("the $elemMatch form rejects the false positive a bare range allows", () => {
    // ["ab","zz"] satisfies { $gte: "ac" } (via "zz") and { $lt: "ac￿" } (via "ab") with DIFFERENT elements.
    const tokens = ["ab", "zz"];
    const bare = tokens.some((t) => t >= "ac") && tokens.some((t) => t < "ac￿");
    const elem = tokens.some((t) => t >= "ac" && t < "ac￿");
    expect(bare).toBe(true);
    expect(elem).toBe(false);
  });
});

describe("Admin Student request schemas", () => {
  const parse = (query: Record<string, unknown>) => parseBody(listStudentsQuerySchema, query);
  const issues = (query: Record<string, unknown>) => {
    try {
      parse(query);
      return null;
    } catch (error) {
      expect(error).toBeInstanceOf(ZodError);
      return mapZodIssues((error as ZodError).issues);
    }
  };

  it("defaults: page 1, 20 rows, no filter", () => {
    expect(parse({})).toEqual({ page: 1, pageSize: 20 });
  });

  it("accepts a status of approved or suspended only", () => {
    expect(parse({ status: "suspended" })).toMatchObject({ status: "suspended" });
    expect(issues({ status: "pending_approval" })?.[0]).toMatchObject({ path: "status", code: "invalid_enum" });
    expect(issues({ status: "" })?.[0]).toMatchObject({ code: "invalid_enum" });
  });

  it("bounds the page size (50) and page (1000) and refuses non-canonical numbers", () => {
    expect(parse({ pageSize: "50", page: "1000" })).toMatchObject({ pageSize: 50, page: 1000 });
    expect(issues({ pageSize: "51" })?.[0]).toMatchObject({ path: "pageSize", code: "out_of_range" });
    expect(issues({ page: "1001" })?.[0]).toMatchObject({ path: "page", code: "out_of_range" });
    for (const bad of ["0", "-1", "01", "1.5", " 2", "abc", ""]) expect(issues({ page: bad })?.[0], bad).toMatchObject({ path: "page", code: "invalid_format" });
  });

  it("trims q; an empty q is no search; 2-100 characters; no control characters", () => {
    expect(parse({ q: "  سارة " })).toMatchObject({ q: "سارة" });
    expect(parse({ q: "   " }).q).toBeUndefined();
    expect(parse({ q: "" }).q).toBeUndefined();
    expect(issues({ q: "س" })?.[0]).toMatchObject({ path: "q", code: "too_short" });
    expect(parse({ q: "سا" })).toMatchObject({ q: "سا" });
    expect(parse({ q: "ب".repeat(100) }).q).toHaveLength(100);
    expect(issues({ q: "ب".repeat(101) })?.[0]).toMatchObject({ code: "too_long" });
    expect(issues({ q: "سارة\nأحمد" })?.[0]).toMatchObject({ code: "invalid_format" });
    expect(issues({ q: "سارة\u0000" })?.[0]).toMatchObject({ code: "invalid_format" });
  });

  it("refuses a query with no searchable word instead of listing everyone", () => {
    expect(issues({ q: "!!" })?.[0]).toMatchObject({ path: "q", code: "invalid_format" });
    expect(parse({ q: "a@" })).toMatchObject({ q: "a@" }); // an email prefix needs no word
  });

  it("refuses unknown and repeated parameters", () => {
    expect(issues({ role: "teacher" })?.[0]).toMatchObject({ path: "role", code: "unrecognized_key" });
    expect(issues({ sort: "name" })?.[0]).toMatchObject({ code: "unrecognized_key" });
    expect(issues({ workspaceId: "x" })?.[0]).toMatchObject({ code: "unrecognized_key" });
    expect(issues({ q: ["a", "b"] })?.[0]).toMatchObject({ path: "q", code: "invalid_type" });
    expect(issues({ status: ["approved", "suspended"] })?.[0]).toMatchObject({ path: "status" });
  });

  it("memberships query: the four membership statuses, same paging", () => {
    for (const status of ["pending", "approved", "rejected", "removed"]) expect(parseBody(studentMembershipsQuerySchema, { status })).toMatchObject({ status });
    expect(() => parseBody(studentMembershipsQuerySchema, { status: "suspended" })).toThrow();
    expect(() => parseBody(studentMembershipsQuerySchema, { q: "x" })).toThrow();
  });

  it(":id is 24 hex characters, lower-cased", () => {
    expect(parseBody(studentIdParamsSchema, { id: "ABCDEF0123456789abcdef01" })).toEqual({ id: "abcdef0123456789abcdef01" });
    for (const bad of ["abc", "g".repeat(24), "a".repeat(23), "a".repeat(25), "../../etc"]) expect(() => parseBody(studentIdParamsSchema, { id: bad }), bad).toThrow();
  });
});

describe("Admin Student mappers (explicit allow-lists)", () => {
  const created = new Date("2031-05-01T10:00:00.000Z");
  // A document as it could come back from the database: every secret and internal field present.
  const dirty = {
    _id: { toString: () => "aaaaaaaaaaaaaaaaaaaaaaaa" },
    fullName: "سارة أحمد",
    email: "sara@example.com",
    phone: "+201112223334",
    status: "approved" as const,
    statusChangedAt: null,
    createdAt: created,
    passwordHash: "$argon2id$secret",
    passwordChangedAt: created,
    emailVerification: { tokenHash: "tokenhashvalue" },
    statusReason: "private",
    statusChangedBy: { toString: () => "bbbbbbbbbbbbbbbbbbbbbbbb" },
    schemaVersion: 1,
    searchTokens: ["ساره"],
    searchTokensVersion: 1,
    lastLoginAt: created,
    updatedAt: created,
    __v: 0,
  };

  it("the summary has exactly the contract's fields and nothing from the document leaks", () => {
    const summary = toAdminStudentSummary(dirty, toMembershipCounts({ approved: 2, removed: 1 }), { teachersCount: 2, currentTeachersCount: 1 });
    expect(Object.keys(summary).sort()).toEqual(["createdAt", "currentTeachersCount", "email", "fullName", "id", "membershipsByStatus", "phone", "status", "statusChangedAt", "teachersCount"]);
    expect(summary).toMatchObject({ id: "aaaaaaaaaaaaaaaaaaaaaaaa", membershipsByStatus: { pending: 0, approved: 2, rejected: 0, removed: 1 }, teachersCount: 2, currentTeachersCount: 1, createdAt: created.toISOString() });
    expect(JSON.stringify(summary)).not.toMatch(/argon2|tokenhash|private|bbbbbbbb|searchTokens|schemaVersion|lastLogin|updatedAt|__v|ساره/);
  });

  it("an absent phone is null and a missing aggregation row is a row of zeros", () => {
    expect(toAdminStudentSummary({ ...dirty, phone: undefined }, emptyMembershipCounts(), { teachersCount: 0, currentTeachersCount: 0 }).phone).toBeNull();
    expect(toMembershipCounts(undefined)).toEqual({ pending: 0, approved: 0, rejected: 0, removed: 0 });
  });

  it("the details add the age profile and the relations, and a missing profile is null", () => {
    const relations = { teachers: [], subjects: [], unclassifiedGroupsCount: 0, relationsTruncated: false };
    const summary = toAdminStudentSummary(dirty, emptyMembershipCounts(), { teachersCount: 0, currentTeachersCount: 0 });
    expect(toAdminStudentDetails(summary, null, relations).profile).toBeNull();
    const details = toAdminStudentDetails(summary, { ageCategory: "adult", ageAssurance: "self_declared", ageDeclaredAt: created }, relations);
    expect(details.profile).toEqual({ ageCategory: "adult", ageAssurance: "self_declared", ageDeclaredAt: created.toISOString() });
    expect(Object.keys(details.profile as object).sort()).toEqual(["ageAssurance", "ageCategory", "ageDeclaredAt"]);
  });

  it("a membership entry never carries the group code, seats, the rejection reason, the history or a teacher email", () => {
    const entry = toAdminStudentMembership(
      { _id: { toString: () => "m1" }, groupId: { toString: () => "g1" }, teacherId: { toString: () => "t1" }, status: "rejected", requestedAt: created, statusChangedAt: created, removedBy: null },
      { name: "الرياضيات", workspaceId: null },
      { fullName: "خالد محمود", status: "approved" },
    );
    expect(entry).toEqual({
      membership: { id: "m1", status: "rejected", requestedAt: created.toISOString(), statusChangedAt: created.toISOString(), removedBy: null },
      group: { id: "g1", name: "الرياضيات", workspaceId: null },
      teacher: { id: "t1", fullName: "خالد محمود", status: "approved" },
      subject: null,
    });
  });

  it("orphans: a missing group or teacher keeps its id and shows null names (detectable, never invented)", () => {
    const entry = toAdminStudentMembership(
      { _id: { toString: () => "m1" }, groupId: { toString: () => "g1" }, teacherId: { toString: () => "t1" }, status: "approved", requestedAt: created, statusChangedAt: created },
      undefined,
      undefined,
    );
    expect(entry.group).toEqual({ id: "g1", name: null, workspaceId: null });
    expect(entry.teacher).toEqual({ id: "t1", fullName: null, status: null });
    expect(entry.subject).toBeNull();
    expect(entry.membership.removedBy).toBeNull();
  });
});

describe("directory index definitions (03 section 11.1)", () => {
  it("are exactly IDX-01..03 with $eq-only partial filters", () => {
    expect(USER_DIRECTORY_INDEXES.map((i) => [i.name, i.key, i.unique ?? false, i.partialFilterExpression ?? null])).toEqual([
      ["role_1__id_-1", { role: 1, _id: -1 }, false, null],
      ["role_1_status_1__id_-1", { role: 1, status: 1, _id: -1 }, false, null],
      ["searchTokens_1__id_-1", { searchTokens: 1, _id: -1 }, false, { role: { $eq: "student" } }],
    ]);
  });
});

describe("source hygiene of the read-only directory", () => {
  const files = ["modules/admin/admin-students.service.ts", "modules/admin/admin-students.mapper.ts", "modules/admin/admin-students.schemas.ts", "modules/admin/student-search.ts", "modules/admin/student-directory-guard.ts"];

  it("contains no write operation of any kind", () => {
    for (const file of files) {
      expect(code(file), file).not.toMatch(/\.(create|insertOne|insertMany|updateOne|updateMany|findOneAndUpdate|findByIdAndUpdate|replaceOne|deleteOne|deleteMany|findOneAndDelete|findOneAndReplace|bulkWrite|save|remove|drop|createIndex|createIndexes|ensureIndexes)\(|\$out|\$merge|upsert/);
    }
  });

  it("the directory routes are GET only and use no state-changing verb (P2-B adds its two POST actions in their own block)", () => {
    const routes = read("modules/admin/admin.routes.ts");
    const directory = routes.slice(routes.indexOf("Sprint 4.5 P1: the student directory"), routes.indexOf("Sprint 4.5 P2-B: student suspension"));
    expect(directory.match(/router\.(get|post|put|patch|delete)\(/g)).toEqual(["router.get(", "router.get(", "router.get("]);
    const status = routes.slice(routes.indexOf("Sprint 4.5 P2-B: student suspension"), routes.indexOf('router.post("/teachers/:id/approve"'));
    expect(status.match(/router\.(get|post|put|patch|delete)\(/g)).toEqual(["router.post(", "router.post("]);
  });

  it("the backend source of the feature holds no Arabic letters (AC-LANG-05)", () => {
    for (const file of [...files, "modules/admin/student-search-backfill.ts", "maintenance/students-search-backfill.ts", "modules/auth/user-directory-indexes.ts"]) {
      expect(/[؀-ۿ]/.test(read(file)), file).toBe(false);
    }
  });
});
