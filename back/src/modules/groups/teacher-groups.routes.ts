import { Router } from "express";

import { createTeacherGroupRateLimiters, type TeacherGroupRateLimiters } from "../../middlewares/rate-limit.js";
import { sendSuccess } from "../../utils/api-response.js";
import { parseBody } from "../../utils/validation.js";
import type { AuthMiddleware } from "../auth/auth.middleware.js";
import { createGroupSchema, groupIdParamsSchema, listGroupsQuerySchema } from "./groups.schemas.js";
import type { TeacherGroupsService } from "./teacher-groups.service.js";

/**
 * `/api/v1/teacher` — approved-teacher API (Sprint 3 contract §G). Every route sits behind
 * `requireAuth → requireRole("teacher") → requireApproved`, mounted once for the whole router (Sprint 1 §5.2 teacher
 * stack), then per-teacher rate limits keyed by the validated user id. The owner of every query is
 * `req.auth.user._id`; no request field can choose it. State changes are POST only.
 */
export function createTeacherRouter(
  auth: AuthMiddleware,
  groups: TeacherGroupsService,
  limits: TeacherGroupRateLimiters = createTeacherGroupRateLimiters(),
): Router {
  const router = Router();
  router.use(auth.requireAuth, auth.requireRole("teacher"), auth.requireApproved);
  router.use(limits.read.middleware, limits.create.middleware);

  const ownerOf = (req: Parameters<Parameters<typeof router.get>[1]>[0]) => (req.auth as NonNullable<typeof req.auth>).user._id;

  router.post("/groups", async (req, res) => {
    const input = parseBody(createGroupSchema, req.body);
    sendSuccess(res, { group: await groups.create(ownerOf(req), input) }, "Group created", 201);
  });

  router.get("/groups", async (req, res) => {
    const query = parseBody(listGroupsQuerySchema, { ...req.query });
    sendSuccess(res, await groups.list(ownerOf(req), query));
  });

  router.get("/groups/:id", async (req, res) => {
    const { id } = parseBody(groupIdParamsSchema, { id: req.params.id });
    sendSuccess(res, { group: await groups.get(ownerOf(req), id) });
  });

  return router;
}
