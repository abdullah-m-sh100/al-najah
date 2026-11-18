/**
 * Constants of the admin audit log (Sprint 4.5 P2-A; contract 03 section 6 and the P2 contract v1.2 section 9).
 * Plain data, no Mongoose and no configuration, so tooling and tests can import it freely.
 */

export const AUDIT_COLLECTION = "adminAuditLog";
export const AUDIT_SCHEMA_VERSION = 1;

export const AUDIT_ACTOR_TYPES = ["admin", "system"] as const;
export type AuditActorType = (typeof AUDIT_ACTOR_TYPES)[number];

export const AUDIT_TARGET_TYPES = ["student", "teacher", "subject", "workspace", "classification", "system"] as const;
export type AuditTargetType = (typeof AUDIT_TARGET_TYPES)[number];

/** The closed list of events (03 section 6). P2 emits only the first four; the others are emitted from P3. */
export const AUDIT_ACTIONS = [
  "student.suspended",
  "student.reactivated",
  "teacher.approved",
  "teacher.rejected",
  "subject.created",
  "subject.renamed",
  "subject.archived",
  "subject.restored",
  "workspace.approved",
  "workspace.rejected",
  "workspace.suspended",
  "workspace.reactivated",
  "workspace.archived",
  "classification.approved",
  "classification.rejected",
  "classification.activated",
  "classification.reverted",
  "legacy.proposals.seeded",
] as const;
export type AuditAction = (typeof AUDIT_ACTIONS)[number];

/** The only events P2 writes (P2 contract section 9). */
export const P2_AUDIT_ACTIONS = ["student.suspended", "student.reactivated", "teacher.approved", "teacher.rejected"] as const;
export type P2AuditAction = (typeof P2_AUDIT_ACTIONS)[number];

/** The target type each action belongs to: an event can never describe a target of another kind. */
export const AUDIT_ACTION_TARGET: Readonly<Record<AuditAction, AuditTargetType>> = {
  "student.suspended": "student",
  "student.reactivated": "student",
  "teacher.approved": "teacher",
  "teacher.rejected": "teacher",
  "subject.created": "subject",
  "subject.renamed": "subject",
  "subject.archived": "subject",
  "subject.restored": "subject",
  "workspace.approved": "workspace",
  "workspace.rejected": "workspace",
  "workspace.suspended": "workspace",
  "workspace.reactivated": "workspace",
  "workspace.archived": "workspace",
  "classification.approved": "classification",
  "classification.rejected": "classification",
  "classification.activated": "classification",
  "classification.reverted": "classification",
  "legacy.proposals.seeded": "system",
};

/**
 * Limits. `reasonMax`, `metaMaxKeys` and the page bounds are contract values (03 section 6, 04 section 0 and Q); the others
 * are internal safety bounds of this implementation, not business rules.
 */
export const AUDIT_LIMITS = {
  reasonMax: 500,
  metaMaxKeys: 10,
  pageMax: 1000,
  pageSizeDefault: 20,
  pageSizeMax: 50,
  statusMax: 40,
  actorLabelMax: 100,
  dedupeKeyMax: 200,
  metaKeyMax: 40,
  metaStringMax: 100,
} as const;

/**
 * A reconciliation retry window of the same-admin repair (decision D-P2-2): 10 minutes. Defined here because the P2
 * contract keeps it with the audit constants; nothing in the audit foundation uses it yet (the repair belongs to P2-B).
 */
export const AUDIT_REPAIR_WINDOW_MS = 10 * 60 * 1000;
