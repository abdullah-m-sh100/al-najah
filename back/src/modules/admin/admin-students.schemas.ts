import { z } from "zod";

import { MEMBERSHIP_STATUSES } from "../memberships/membership.constants.js";
import { fail, positiveInt, teacherIdParamsSchema } from "./admin-teachers.schemas.js";
import { classifySearch, SEARCH_QUERY_LIMITS } from "./student-search.js";

/**
 * Request validation of the Admin Student API (Sprint 4.5 contract 04 §L–§N). As everywhere in the project every
 * object is strict: an unknown parameter (`role`, `sort`, `workspaceId`, …) is `unrecognized_key`, never ignored, and a
 * repeated parameter (`?status=a&status=b`) is `invalid_type`. The client therefore cannot widen the query, choose the
 * role or the sort, or reach another collection.
 */

/** The account statuses a student can be filtered by (04 §L). */
export const STUDENT_LIST_STATUSES = ["approved", "suspended"] as const;
export type StudentListStatus = (typeof STUDENT_LIST_STATUSES)[number];

/** Same bounds as the other admin lists (04 §0): page size 20 by default, 50 at most; page 1–1000. */
export const STUDENT_LIST_LIMITS = { defaultPageSize: 20, maxPageSize: 50, maxPage: 1000 } as const;

/** Control characters, including line breaks: a search box holds one line of text. */
const CONTROL = /\p{Cc}/u;

/** Characters as a person counts them. */
const length = (value: string): number => Array.from(value).length;

/**
 * `q`: trimmed; empty means "no search"; 2–100 characters; no control characters; and it must contain at least one word
 * after normalisation (a query of only punctuation is refused instead of silently listing everyone).
 */
const searchQuery = z
  .string()
  .optional()
  .transform((raw, ctx) => {
    if (raw === undefined) return undefined;
    const value = raw.trim();
    if (value === "") return undefined;
    const size = length(value);
    if (size < SEARCH_QUERY_LIMITS.min) fail(ctx, "too_short");
    else if (size > SEARCH_QUERY_LIMITS.max) fail(ctx, "too_long");
    else if (CONTROL.test(value) || classifySearch(value) === null) fail(ctx, "invalid_format");
    return value;
  });

/** `GET /admin/students` query. */
export const listStudentsQuerySchema = z.strictObject({
  status: z.enum(STUDENT_LIST_STATUSES).optional(),
  q: searchQuery,
  page: positiveInt(STUDENT_LIST_LIMITS.maxPage, 1),
  pageSize: positiveInt(STUDENT_LIST_LIMITS.maxPageSize, STUDENT_LIST_LIMITS.defaultPageSize),
});
/** The parsed query; `q` may simply be absent (a caller outside HTTP need not spell out `q: undefined`). */
export type ListStudentsQuery = Omit<z.infer<typeof listStudentsQuerySchema>, "q"> & { q?: string | undefined };

/** `GET /admin/students/:id/memberships` query. */
export const studentMembershipsQuerySchema = z.strictObject({
  status: z.enum(MEMBERSHIP_STATUSES).optional(),
  page: positiveInt(STUDENT_LIST_LIMITS.maxPage, 1),
  pageSize: positiveInt(STUDENT_LIST_LIMITS.maxPageSize, STUDENT_LIST_LIMITS.defaultPageSize),
});
export type StudentMembershipsQuery = z.infer<typeof studentMembershipsQuerySchema>;

/** `:id` — a 24-character hexadecimal id, normalised to lower case (the same rule as the teacher routes). */
export const studentIdParamsSchema = teacherIdParamsSchema;
