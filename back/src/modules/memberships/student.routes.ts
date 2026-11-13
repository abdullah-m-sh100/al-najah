import { Router, type Request } from "express";

import {
  createGroupCodeLimiters,
  createStudentRateLimiters,
  markGroupCodeFailure,
  type GroupCodeLimiters,
  type StudentRateLimiters,
} from "../../middlewares/rate-limit.js";
import { sendSuccess } from "../../utils/api-response.js";
import { AppError } from "../../utils/app-error.js";
import { parseBody } from "../../utils/validation.js";
import type { AuthMiddleware } from "../auth/auth.middleware.js";
import { emptySchema, idParamsSchema, joinGroupSchema, studentListQuerySchema } from "./memberships.schemas.js";
import type { MembershipsService } from "./memberships.service.js";

/**
 * `/api/v1/student` — approved-student API (Sprint 3 contract §P.3). Every route sits behind
 * `requireAuth → requireRole("student") → requireApproved`, then per-student budgets keyed by the validated user id.
 * The student of every query is `req.auth.user._id`; no request field can choose it. State changes are POST only.
 */
export function createStudentRouter(
  auth: AuthMiddleware,
  memberships: MembershipsService,
  limits: StudentRateLimiters = createStudentRateLimiters(),
  codeLimits: GroupCodeLimiters = createGroupCodeLimiters(),
): Router {
  const router = Router();
  router.use(auth.requireAuth, auth.requireRole("student"), auth.requireApproved);
  router.use(limits.read.middleware, limits.write.middleware);

  const studentOf = (req: Request) => (req.auth as NonNullable<Request["auth"]>).user._id;

  // Own memberships only (documented S-3 extension G-D-09).
  router.get("/memberships", async (req, res) => {
    const query = parseBody(studentListQuerySchema, { ...req.query });
    sendSuccess(res, await memberships.listForStudent(studentOf(req), query));
  });

  // Join by code. Failed codes are counted per account and per IP (OD-S3-09, shared with registration completion).
  router.post("/memberships", codeLimits.perIp.middleware, codeLimits.perIdentity.middleware, async (req, res) => {
    const { groupCode } = parseBody(joinGroupSchema, req.body);
    try {
      const { outcome, membership } = await memberships.join(studentOf(req), groupCode);
      const message = outcome === "created" ? "Membership requested" : outcome === "reapplied" ? "Membership requested again" : "Membership already exists";
      sendSuccess(res, { membership, outcome }, message, outcome === "created" ? 201 : 200);
    } catch (error) {
      if (error instanceof AppError && error.code === "INVALID_GROUP_CODE") markGroupCodeFailure(res);
      throw error;
    }
  });

  router.post("/memberships/:id/leave", async (req, res) => {
    const { id } = parseBody(idParamsSchema, { id: req.params.id });
    parseBody(emptySchema, req.body);
    sendSuccess(res, { membership: await memberships.leave(studentOf(req), id) }, "Left the group");
  });

  return router;
}
