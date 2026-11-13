import { z } from "zod";

import type { FieldIssueCode } from "../../types/api.js";
import { fieldIssueMessage } from "../../utils/validation.js";
import { optionalArabicReason } from "../admin/admin-teachers.schemas.js";
import { groupCodeInput } from "../auth/auth.schemas.js";
import { MEMBERSHIP_LIST_LIMITS, MEMBERSHIP_STATUSES } from "./membership.constants.js";

/**
 * Request validation of the membership API (Sprint 3 contract §P.3). Every object is strict: `studentId`, `teacherId`,
 * `groupId`, `status`, `removedBy`, `role` … are `unrecognized_key` — the session decides the actor, the stored records
 * decide the owner, the route decides the transition.
 */

type Ctx = z.core.$RefinementCtx;
const fail = (ctx: Ctx, code: FieldIssueCode): void => {
  ctx.addIssue({ code: "custom", message: fieldIssueMessage(code), params: { code } });
};

const positiveInt = (max: number, fallback: number) =>
  z
    .string()
    .optional()
    .transform((raw, ctx) => {
      if (raw === undefined) return fallback;
      if (!/^[1-9][0-9]{0,6}$/.test(raw)) {
        fail(ctx, "invalid_format");
        return fallback;
      }
      const value = Number(raw);
      if (value > max) fail(ctx, "out_of_range");
      return value;
    });

const page = positiveInt(MEMBERSHIP_LIST_LIMITS.maxPage, 1);
const pageSize = positiveInt(MEMBERSHIP_LIST_LIMITS.maxPageSize, MEMBERSHIP_LIST_LIMITS.defaultPageSize);

/** `GET /student/memberships?status=&page=&pageSize=` — every status when absent. */
export const studentListQuerySchema = z.strictObject({ status: z.enum(MEMBERSHIP_STATUSES).optional(), page, pageSize });
export type StudentListQuery = z.infer<typeof studentListQuerySchema>;

/** `GET /teacher/groups/:id/memberships?status=&page=&pageSize=` — the pending queue by default. */
export const teacherListQuerySchema = z.strictObject({ status: z.enum(MEMBERSHIP_STATUSES).default("pending"), page, pageSize });
export type TeacherListQuery = z.infer<typeof teacherListQuerySchema>;

/** `:id` — 24 hexadecimal characters, normalised to lower case. */
export const idParamsSchema = z.strictObject({
  id: z.string().transform((raw, ctx) => {
    if (!/^[0-9a-fA-F]{24}$/.test(raw)) fail(ctx, "invalid_format");
    return raw.toLowerCase();
  }),
});

/** `POST /student/memberships`. */
export const joinGroupSchema = z.strictObject({ groupCode: groupCodeInput });

/** `POST …/leave`, `…/approve`, `…/remove`: no field at all. */
export const emptySchema = z.strictObject({});

/** `POST /teacher/memberships/:id/reject` (OD-S3-12): optional Arabic plain text, ≤ 500 — the Sprint 2 reason rule. */
export const rejectMembershipSchema = z.strictObject({ reason: optionalArabicReason });
