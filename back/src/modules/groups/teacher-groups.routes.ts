import { Router } from "express";

import { createTeacherGroupRateLimiters, type TeacherGroupRateLimiters } from "../../middlewares/rate-limit.js";
import { sendSuccess } from "../../utils/api-response.js";
import { parseBody } from "../../utils/validation.js";
import { emptySchema, idParamsSchema, rejectMembershipSchema, teacherListQuerySchema } from "../memberships/memberships.schemas.js";
import type { MembershipsService } from "../memberships/memberships.service.js";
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
  memberships?: MembershipsService,
): Router {
  const router = Router();
  router.use(auth.requireAuth, auth.requireRole("teacher"), auth.requireApproved);
  // Reads share one budget; each kind of write has its own (group creation must not eat the decision budget).
  router.use(limits.read.middleware);

  const ownerOf = (req: Parameters<Parameters<typeof router.get>[1]>[0]) => (req.auth as NonNullable<typeof req.auth>).user._id;

  router.post("/groups", limits.create.middleware, async (req, res) => {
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

  if (memberships) {
    // The membership queue of ONE owned group (documented S-3 extension G-D-09). Foreign group → 404.
    router.get("/groups/:id/memberships", async (req, res) => {
      const { id } = parseBody(groupIdParamsSchema, { id: req.params.id });
      const query = parseBody(teacherListQuerySchema, { ...req.query });
      sendSuccess(res, await memberships.listForTeacher(ownerOf(req), id, query));
    });

    router.post("/memberships/:id/approve", limits.decide.middleware, async (req, res) => {
      const { id } = parseBody(idParamsSchema, { id: req.params.id });
      parseBody(emptySchema, req.body);
      sendSuccess(res, { membership: await memberships.approve(ownerOf(req), id) }, "Membership approved");
    });

    router.post("/memberships/:id/reject", limits.decide.middleware, async (req, res) => {
      const { id } = parseBody(idParamsSchema, { id: req.params.id });
      const { reason } = parseBody(rejectMembershipSchema, req.body);
      sendSuccess(res, { membership: await memberships.reject(ownerOf(req), id, reason) }, "Membership rejected");
    });

    router.post("/memberships/:id/remove", limits.decide.middleware, async (req, res) => {
      const { id } = parseBody(idParamsSchema, { id: req.params.id });
      parseBody(emptySchema, req.body);
      sendSuccess(res, { membership: await memberships.remove(ownerOf(req), id) }, "Membership removed");
    });
  }

  return router;
}
