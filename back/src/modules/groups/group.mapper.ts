/**
 * The only shape a group leaves the server in (Sprint 3 contract §A): an explicit allow-list. Never returned:
 * `teacherId` (the caller IS the owner), `schemaVersion`, `__v`, `_id` (exposed as `id`).
 */

export interface GroupSource {
  _id: { toString(): string };
  name: string;
  description?: string | null;
  code: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface TeacherGroupDto {
  id: string;
  name: string;
  description: string | null;
  /** The invitation code, shown to the owning teacher only (contract §B). */
  code: string;
  createdAt: string;
  updatedAt: string;
}

export function toTeacherGroup(group: GroupSource): TeacherGroupDto {
  return {
    id: group._id.toString(),
    name: group.name,
    description: group.description ?? null,
    code: group.code,
    createdAt: group.createdAt.toISOString(),
    updatedAt: group.updatedAt.toISOString(),
  };
}
