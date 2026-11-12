/**
 * Teacher groups — mirror of `back/docs/contracts/sprint3-groups-membership-contract.md` §I (and the backend mapper
 * `group.mapper.ts`). Only fields the API returns exist here; the owner id is never returned.
 */

export interface TeacherGroup {
  id: string;
  name: string;
  description: string | null;
  /** 8 symbols, stored without separators; shown as XXXX-XXXX. Returned to the owning teacher only. */
  code: string;
  createdAt: string; // ISO-8601
  updatedAt: string;
}

export interface GroupsPagination {
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
}

/** `data` of `GET /teacher/groups`. */
export interface GroupListResponse {
  groups: TeacherGroup[];
  pagination: GroupsPagination;
}

/** `data` of `POST /teacher/groups` (201) and `GET /teacher/groups/:id`. */
export interface GroupResponse {
  group: TeacherGroup;
}

/** `POST /teacher/groups` body: these two fields and nothing else (strict on the server). */
export interface CreateGroupRequest {
  name: string;
  description?: string;
}
