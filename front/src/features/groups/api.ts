import { apiRequest } from "@/lib/api-client";

import { groupApiPath, listApiPath } from "./groups";
import type { CreateGroupRequest, GroupListResponse, GroupResponse } from "./types";

/**
 * The teacher groups endpoints (Sprint 3 contract §I) on the existing client: cookie session, JSON writes,
 * `ApiRequestError` on failure. Creation is never retried automatically.
 */

export const listGroups = (page: number, signal?: AbortSignal) =>
  apiRequest<GroupListResponse>(listApiPath(page), signal ? { signal } : {});

export const getGroup = (id: string, signal?: AbortSignal) =>
  apiRequest<GroupResponse>(groupApiPath(id), signal ? { signal } : {});

/** Body: `name` and, only when not blank, `description`. The server generates the code and takes the owner from the session. */
export const createGroup = (body: CreateGroupRequest) =>
  apiRequest<GroupResponse>("/teacher/groups", { method: "POST", body });
