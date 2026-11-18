import type { Types } from "mongoose";

import type { AuditAction, AuditActorType, AuditTargetType } from "./audit.constants.js";
import type { AdminAuditEventRecord } from "./models/admin-audit-event.model.js";

/**
 * The shape of an audit event on the way out (contract 04 section Q), built from a whitelist: a document is never passed
 * through. The internal `reason` leaves ONLY when the caller asks for it explicitly (the administrators' log); by default it
 * is not part of the object at all.
 */

export interface AuditEventDto {
  id: string;
  at: string;
  action: AuditAction;
  actor: { type: AuditActorType; id: string | null; fullName: string | null; label: string | null };
  target: { type: AuditTargetType; id: string | null };
  before: { status: string } | null;
  after: { status: string } | null;
  /** Present only when requested (administrators): internal, never for a student or a teacher. */
  reason?: string | null;
  meta: Record<string, string | number | boolean>;
}

export type AuditEventRow = AdminAuditEventRecord & { _id: Types.ObjectId };

export function toAuditEvent(row: AuditEventRow, actorNames: ReadonlyMap<string, string>, options: { includeReason: boolean }): AuditEventDto {
  const actorId = row.actorId === null || row.actorId === undefined ? null : row.actorId.toString();
  const dto: AuditEventDto = {
    id: row._id.toString(),
    at: row.at.toISOString(),
    action: row.action,
    actor: {
      type: row.actorType,
      id: actorId,
      // The name of an administrator, by a batch lookup; `null` when that account no longer exists. A system actor has a label.
      fullName: row.actorType === "admin" && actorId !== null ? (actorNames.get(actorId) ?? null) : null,
      label: row.actorLabel ?? null,
    },
    target: { type: row.targetType, id: row.targetId === null || row.targetId === undefined ? null : row.targetId.toString() },
    before: row.before ? { status: row.before.status } : null,
    after: row.after ? { status: row.after.status } : null,
    meta: { ...row.meta },
  };
  if (options.includeReason) dto.reason = row.reason ?? null;
  return dto;
}
