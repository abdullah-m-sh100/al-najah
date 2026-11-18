import { Types } from "mongoose";
import type { z } from "zod";

import { SCHEMA_VERSION } from "../auth/auth.constants.js";
import { systemClock, type Clock } from "../auth/clock.js";
import { User } from "../auth/models/user.model.js";
import { AUDIT_SCHEMA_VERSION } from "./audit.constants.js";
import { AuditInputError, AuditWriteError } from "./audit.errors.js";
import { toAuditEvent, type AuditEventDto, type AuditEventRow } from "./audit.mapper.js";
import { dedupeKeyLookupSchema, parsedAuditListQuerySchema, recordAuditEventSchema, type AuditListQuery } from "./audit.schemas.js";
import { createAuditIndexGuard } from "./audit-index-guard.js";
import { AUDIT_DEDUPE_INDEX } from "./audit-indexes.js";
import { AdminAuditEvent } from "./models/admin-audit-event.model.js";

/**
 * The audit foundation (Sprint 4.5 P2-A): `record`, `has` and `list` over the append-only `adminAuditLog`.
 *
 * What it deliberately does NOT do: change or remove an event, repair a missing event, guess a coverage start, or decide for
 * the callers. The status actions (P2-B) keep the order "guard, conditional status change, sessions, event"; the unique
 * `dedupeKey` is what makes a retry safe.
 */

/** The accepted input of `record` before validation (a caller may pass ObjectIds or their text). */
export type RecordAuditEventInput = z.input<typeof recordAuditEventSchema>;

export type RecordAuditEventResult = { status: "recorded"; id: string } | { status: "duplicate" };

export interface AuditListResult {
  events: AuditEventDto[];
  pagination: { page: number; pageSize: number; total: number; totalPages: number };
}

export interface AuditService {
  /**
   * The readiness gate: resolves when the audit writes are safe, otherwise `503 SERVICE_UNAVAILABLE` (AppError). A caller
   * that changes a status calls it BEFORE the change, so nothing can be changed that cannot be audited.
   */
  ensureWritable(): Promise<void>;
  /** Validates, checks the gate, then appends the event. A repeat of the same transition is `duplicate`, not a failure. */
  record(input: RecordAuditEventInput): Promise<RecordAuditEventResult>;
  /** Whether an event with this key exists. */
  has(dedupeKey: string): Promise<boolean>;
  /** The log, newest first, with at most one filter group. The internal `reason` is returned only with `includeReason`. */
  list(query: AuditListQuery, options?: { includeReason?: boolean }): Promise<AuditListResult>;
}

export interface AuditServiceOptions {
  now?: Clock;
  /** Replaces the readiness gate (tests). The default checks the real index of the connected database. */
  ensureIndexes?: () => Promise<void>;
}

function issuesOf(error: z.ZodError): Array<{ path: string; code: string }> {
  return error.issues.map((issue) => {
    const params = (issue as { params?: { code?: unknown } }).params;
    return { path: issue.path.map(String).join("."), code: typeof params?.code === "string" ? params.code : issue.code };
  });
}

/** A duplicate-key error on the unique `dedupeKey` index, and only on it (any other write failure is a failure). */
export function isDuplicateOnDedupeKey(error: unknown): boolean {
  if (typeof error !== "object" || error === null) return false;
  const candidate = error as { code?: unknown; keyPattern?: Record<string, unknown>; message?: unknown };
  if (candidate.code !== 11000) return false;
  if (candidate.keyPattern !== undefined) {
    const keys = Object.keys(candidate.keyPattern);
    return keys.length === 1 && keys[0] === "dedupeKey";
  }
  return typeof candidate.message === "string" && candidate.message.includes(`index: ${AUDIT_DEDUPE_INDEX}`);
}

export function createAuditService(options: AuditServiceOptions = {}): AuditService {
  const now = options.now ?? systemClock;
  const ensureWritable = options.ensureIndexes ?? createAuditIndexGuard();

  async function actorNames(rows: readonly AuditEventRow[]): Promise<Map<string, string>> {
    const ids = [...new Set(rows.filter((row) => row.actorType === "admin" && row.actorId).map((row) => (row.actorId as Types.ObjectId).toString()))];
    if (ids.length === 0) return new Map();
    const users = await User.find({ _id: { $in: ids.map((id) => new Types.ObjectId(id)) }, schemaVersion: SCHEMA_VERSION })
      .select("fullName")
      .lean<Array<{ _id: Types.ObjectId; fullName: string }>>();
    return new Map(users.map((user) => [user._id.toString(), user.fullName]));
  }

  return {
    ensureWritable,

    async record(input) {
      const parsed = recordAuditEventSchema.safeParse(input);
      if (!parsed.success) throw new AuditInputError(issuesOf(parsed.error));
      const event = parsed.data;
      // The gate comes after the cheap validation and before any write: no event without the unique index.
      await ensureWritable();
      try {
        const created = await AdminAuditEvent.create({
          at: now(),
          actorType: event.actorType,
          actorId: event.actorId === null ? null : new Types.ObjectId(event.actorId),
          actorLabel: event.actorLabel,
          action: event.action,
          targetType: event.targetType,
          targetId: event.targetId === null ? null : new Types.ObjectId(event.targetId),
          before: event.before,
          after: event.after,
          reason: event.reason,
          meta: event.meta,
          dedupeKey: event.dedupeKey,
          schemaVersion: AUDIT_SCHEMA_VERSION,
        });
        return { status: "recorded", id: created._id.toString() };
      } catch (error) {
        // The same transition was recorded before (a retry, or a repair that raced): that is a success for the caller.
        if (isDuplicateOnDedupeKey(error)) return { status: "duplicate" };
        // Anything else is a failure. The error keeps its NAME only: no reason, no value, no driver text.
        throw new AuditWriteError(event.action, event.targetType, event.targetId, error instanceof Error ? error.name : "unknown");
      }
    },

    async has(dedupeKey) {
      const parsed = dedupeKeyLookupSchema.safeParse(dedupeKey);
      if (!parsed.success) throw new AuditInputError(issuesOf(parsed.error));
      return (await AdminAuditEvent.exists({ dedupeKey: parsed.data })) !== null;
    },

    async list(query, listOptions = {}) {
      const parsed = parsedAuditListQuerySchema.safeParse(query);
      if (!parsed.success) throw new AuditInputError(issuesOf(parsed.error));
      const { page, pageSize, targetType, targetId, actorId, action } = parsed.data;

      // At most one group (checked above), each by equality on an indexed field: IDX-06, IDX-07, IDX-08, or IDX-05 for none.
      const filter: Record<string, unknown> = {};
      if (targetType !== undefined && targetId !== undefined) {
        filter.targetType = targetType;
        filter.targetId = new Types.ObjectId(targetId);
      } else if (actorId !== undefined) filter.actorId = new Types.ObjectId(actorId);
      else if (action !== undefined) filter.action = action;

      const [total, rows] = await Promise.all([
        AdminAuditEvent.countDocuments(filter),
        // Newest first, with `_id` as the tie-break so equal times keep one deterministic order across pages.
        AdminAuditEvent.find(filter)
          .sort({ at: -1, _id: -1 })
          .skip((page - 1) * pageSize)
          .limit(pageSize)
          .lean<AuditEventRow[]>(),
      ]);
      const names = await actorNames(rows);
      const includeReason = listOptions.includeReason === true;
      return {
        events: rows.map((row) => toAuditEvent(row, names, { includeReason })),
        pagination: { page, pageSize, total, totalPages: Math.ceil(total / pageSize) },
      };
    },
  };
}
