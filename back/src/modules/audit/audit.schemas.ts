import { Types } from "mongoose";
import { z } from "zod";

import type { FieldIssueCode } from "../../types/api.js";
import { fieldIssueMessage } from "../../utils/validation.js";
import {
  AUDIT_ACTION_TARGET,
  AUDIT_ACTIONS,
  AUDIT_ACTOR_TYPES,
  AUDIT_LIMITS,
  AUDIT_TARGET_TYPES,
  type AuditAction,
  type AuditActorType,
  type AuditTargetType,
} from "./audit.constants.js";

/**
 * Validation of the audit foundation (P2 contract v1.2 sections 6, 9, 13.3). Every object is strict: an unknown key is
 * `unrecognized_key`, never ignored. Nothing here reads the database, and no message carries a submitted value (only paths
 * and codes), so a private reason can never travel inside a validation error.
 */

type Ctx = z.core.$RefinementCtx;

function fail(ctx: Ctx, code: FieldIssueCode, path: Array<string | number> = []): void {
  ctx.addIssue({ code: "custom", message: fieldIssueMessage(code), params: { code }, path });
}

/** Characters as a person counts them. */
const length = (value: string): number => Array.from(value).length;

const HEX24 = /^[0-9a-fA-F]{24}$/;

/**
 * An identifier: a 24-character hexadecimal string or an ObjectId. The result is always the lower-case text, so an operator
 * object such as `{ "$ne": null }` can never reach a query (it is `invalid_type`).
 */
export const objectIdText = z.custom<string | Types.ObjectId>().transform((raw, ctx) => {
  if (typeof raw !== "string" && !(raw instanceof Types.ObjectId)) {
    fail(ctx, "invalid_type");
    return z.NEVER;
  }
  const text = typeof raw === "string" ? raw : raw.toString();
  if (!HEX24.test(text)) {
    fail(ctx, "invalid_format");
    return z.NEVER;
  }
  return text.toLowerCase();
});

// ----------------------------------------------------------------------------------------------- the event to record

/** A status snapshot of `before` / `after`: the status only, never a personal datum. */
const statusSnapshot = z.strictObject({ status: z.string().max(AUDIT_LIMITS.statusMax).regex(/^[a-z][a-z0-9_]*$/) });

/** Control characters other than a line feed (carriage returns are normalised to line feeds first). */
const CONTROL_EXCEPT_LF = /[^\P{Cc}\n]/u;
const ANY_CONTROL = /\p{Cc}/u;

export type AuditMetaValue = string | number | boolean;
export type AuditMeta = Record<string, AuditMetaValue>;

/** The validated, normalised event that `record` stores (the time and the schema version are set by the service). */
export interface NormalizedAuditEvent {
  actorType: AuditActorType;
  actorId: string | null;
  actorLabel: string | null;
  action: AuditAction;
  targetType: AuditTargetType;
  targetId: string | null;
  before: { status: string } | null;
  after: { status: string } | null;
  reason: string | null;
  meta: AuditMeta;
  dedupeKey: string;
}

/** The transitions the four P2 events describe (P2 contract section 9): `[before, after]`. */
const P2_TRANSITIONS: Readonly<Partial<Record<AuditAction, readonly [string, string]>>> = {
  "student.suspended": ["approved", "suspended"],
  "student.reactivated": ["suspended", "approved"],
  "teacher.approved": ["pending_approval", "approved"],
  "teacher.rejected": ["pending_approval", "rejected"],
};

/** The metadata keys each P2 event may carry (P2 contract section 9). Other actions are checked structurally only. */
const P2_META_KEYS: Readonly<Partial<Record<AuditAction, readonly string[]>>> = {
  "student.suspended": ["sessionsRevoked", "sessionsRevokeFailed", "repaired", "transitionAt", "reasonSource"],
  "student.reactivated": ["repaired", "transitionAt", "reasonSource"],
  "teacher.approved": [],
  "teacher.rejected": [],
};

const META_KEY = /^[A-Za-z][A-Za-z0-9]{0,39}$/;
const RESERVED_KEYS = new Set(["constructor", "prototype"]);
const ISO_UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{3})?Z$/;

/** The key of an event of a target: `<action>:<targetId>:<stamp in milliseconds>` (03 section 6). */
const STAMP = /^[0-9]{10,16}$/;
/** The key of an event without a target: a run id or a plan hash (no colon, so it can never collide with the key above). */
const UNTARGETED_KEY = /^[A-Za-z0-9_.-]{1,200}$/;

function checkMeta(action: AuditAction, reason: string | null, meta: Record<string, unknown>, ctx: Ctx): AuditMeta {
  const out: AuditMeta = {};
  const keys = Object.keys(meta);
  if (keys.length > AUDIT_LIMITS.metaMaxKeys) fail(ctx, "too_many_items", ["meta"]);
  const allowed = P2_META_KEYS[action];
  for (const key of keys) {
    const value = meta[key];
    if (!META_KEY.test(key) || RESERVED_KEYS.has(key)) {
      fail(ctx, "invalid_format", ["meta", key]);
      continue;
    }
    if (allowed !== undefined && !allowed.includes(key)) {
      fail(ctx, "unrecognized_key", ["meta", key]);
      continue;
    }
    if (typeof value === "boolean") out[key] = value;
    else if (typeof value === "number" && Number.isFinite(value)) out[key] = value;
    else if (typeof value === "string") {
      if (value.length > AUDIT_LIMITS.metaStringMax) fail(ctx, "too_long", ["meta", key]);
      else if (value.includes("@") || ANY_CONTROL.test(value)) fail(ctx, "invalid_format", ["meta", key]);
      else out[key] = value;
    } else fail(ctx, "invalid_type", ["meta", key]);
  }

  // The documented value of each P2 key.
  const isInt = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v >= 0;
  if ("sessionsRevoked" in out && !isInt(out.sessionsRevoked)) fail(ctx, "invalid_type", ["meta", "sessionsRevoked"]);
  if ("sessionsRevokeFailed" in out && out.sessionsRevokeFailed !== true) fail(ctx, "invalid_format", ["meta", "sessionsRevokeFailed"]);
  if ("sessionsRevoked" in out && "sessionsRevokeFailed" in out) fail(ctx, "invalid_format", ["meta", "sessionsRevokeFailed"]);
  if ("repaired" in out && out.repaired !== true) fail(ctx, "invalid_format", ["meta", "repaired"]);
  if ("transitionAt" in out && (typeof out.transitionAt !== "string" || !ISO_UTC.test(out.transitionAt) || Number.isNaN(Date.parse(out.transitionAt)))) {
    fail(ctx, "invalid_format", ["meta", "transitionAt"]);
  }
  if ("reasonSource" in out && out.reasonSource !== "repair_request") fail(ctx, "invalid_format", ["meta", "reasonSource"]);

  // A repair is marked as such: `transitionAt` and `reasonSource` exist only in a repaired event, and a reason given in a repair
  // is always marked as given during the repair (decision A-9): it is never presented as the confirmed historical reason.
  const repaired = out.repaired === true;
  if (!repaired && ("transitionAt" in out || "reasonSource" in out)) fail(ctx, "invalid_format", ["meta", "repaired"]);
  if (repaired && !("transitionAt" in out)) fail(ctx, "required", ["meta", "transitionAt"]);
  if (repaired && reason !== null && out.reasonSource !== "repair_request") fail(ctx, "required", ["meta", "reasonSource"]);
  if ((!repaired || reason === null) && "reasonSource" in out) fail(ctx, "invalid_format", ["meta", "reasonSource"]);
  return out;
}

const recordInputSchema = z.strictObject({
  actorType: z.enum(AUDIT_ACTOR_TYPES),
  actorId: objectIdText.nullable().optional(),
  actorLabel: z.string().nullable().optional(),
  action: z.enum(AUDIT_ACTIONS),
  targetType: z.enum(AUDIT_TARGET_TYPES),
  targetId: objectIdText.nullable().optional(),
  before: statusSnapshot.nullable().optional(),
  after: statusSnapshot.nullable().optional(),
  reason: z.string().nullable().optional(),
  meta: z.record(z.string(), z.unknown()).optional(),
  dedupeKey: z.string(),
});

export const recordAuditEventSchema = recordInputSchema.transform((input, ctx): NormalizedAuditEvent => {
  const { actorType, action, targetType } = input;
  const actorId = input.actorId ?? null;
  const targetId = input.targetId ?? null;

  // The actor: an administrator is identified; the system is labelled.
  const label = input.actorLabel === undefined || input.actorLabel === null ? null : input.actorLabel.trim();
  if (actorType === "admin") {
    if (actorId === null) fail(ctx, "required", ["actorId"]);
    if (label !== null) fail(ctx, "invalid_format", ["actorLabel"]);
  } else {
    if (actorId !== null) fail(ctx, "invalid_format", ["actorId"]);
    if (label === null || label === "") fail(ctx, "required", ["actorLabel"]);
    else if (length(label) > AUDIT_LIMITS.actorLabelMax || ANY_CONTROL.test(label) || label.includes("@")) fail(ctx, "invalid_format", ["actorLabel"]);
  }

  // The target: an action describes one kind of target; only a system event has none.
  if (AUDIT_ACTION_TARGET[action] !== targetType) fail(ctx, "invalid_format", ["targetType"]);
  if (targetType === "system") {
    if (targetId !== null) fail(ctx, "invalid_format", ["targetId"]);
  } else if (targetId === null) fail(ctx, "required", ["targetId"]);

  // The reason: plain text for administrators only, trimmed, never longer than 500 characters.
  let reason: string | null = null;
  if (input.reason !== undefined && input.reason !== null) {
    const value = input.reason.replace(/\r\n?/g, "\n").trim();
    const size = length(value);
    if (size < 1) fail(ctx, "too_short", ["reason"]);
    else if (size > AUDIT_LIMITS.reasonMax) fail(ctx, "too_long", ["reason"]);
    else if (CONTROL_EXCEPT_LF.test(value)) fail(ctx, "invalid_format", ["reason"]);
    else reason = value;
  }

  // The statuses of the four P2 events (P2 contract section 9).
  const before = input.before ?? null;
  const after = input.after ?? null;
  const transition = P2_TRANSITIONS[action];
  if (transition !== undefined) {
    if (before?.status !== transition[0]) fail(ctx, "invalid_enum", ["before"]);
    if (after?.status !== transition[1]) fail(ctx, "invalid_enum", ["after"]);
  }
  if (action === "student.suspended" && reason === null) fail(ctx, "required", ["reason"]);
  if (action === "teacher.approved" && reason !== null) fail(ctx, "invalid_format", ["reason"]);

  const meta = checkMeta(action, reason, input.meta ?? {}, ctx);

  // The key: the identity of the transition (03 section 6). It must describe THIS action and THIS target.
  const key = input.dedupeKey;
  if (key.length < 1 || key.length > AUDIT_LIMITS.dedupeKeyMax) fail(ctx, key.length < 1 ? "required" : "too_long", ["dedupeKey"]);
  else if (targetId !== null) {
    const prefix = `${action}:${targetId}:`;
    if (!key.startsWith(prefix) || !STAMP.test(key.slice(prefix.length))) fail(ctx, "invalid_format", ["dedupeKey"]);
  } else if (!UNTARGETED_KEY.test(key)) fail(ctx, "invalid_format", ["dedupeKey"]);

  return {
    actorType,
    actorId,
    actorLabel: actorType === "system" ? label : null,
    action,
    targetType,
    targetId,
    before,
    after,
    reason,
    meta,
    dedupeKey: key,
  };
});

/** A key given to `has`: the characters a key may contain, nothing else. */
export const dedupeKeyLookupSchema = z.string().min(1).max(AUDIT_LIMITS.dedupeKeyMax).regex(/^[A-Za-z0-9_.:-]+$/);

// ------------------------------------------------------------------------------------------------------- the read query

const filterShape = {
  targetType: z.enum(AUDIT_TARGET_TYPES).optional(),
  targetId: objectIdText.optional(),
  actorId: objectIdText.optional(),
  action: z.enum(AUDIT_ACTIONS).optional(),
};

/**
 * At most ONE filter group (04 section Q): (`targetType` with `targetId`), or `actorId`, or `action`. This makes sure a query
 * uses exactly one of the indexes IDX-06 / IDX-07 / IDX-08 (IDX-05 without a filter).
 */
function oneFilterGroup(value: { targetType?: unknown; targetId?: unknown; actorId?: unknown; action?: unknown }, ctx: Ctx): void {
  const target = value.targetType !== undefined || value.targetId !== undefined;
  if (target && (value.targetType === undefined || value.targetId === undefined)) {
    fail(ctx, "invalid_format", [value.targetType === undefined ? "targetType" : "targetId"]);
  }
  const groups = [target, value.actorId !== undefined, value.action !== undefined].filter(Boolean).length;
  if (groups > 1) fail(ctx, "invalid_format", [value.actorId !== undefined ? "actorId" : "action"]);
}

/** A positive integer sent as a query string ("1", "20"): anything else is refused. */
const pageParam = (max: number, fallback: number) =>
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

/** The raw query string of the future `GET /admin/audit-log` (04 section Q). A repeated parameter is `invalid_type`. */
export const auditListQuerySchema = z
  .strictObject({
    ...filterShape,
    page: pageParam(AUDIT_LIMITS.pageMax, 1),
    pageSize: pageParam(AUDIT_LIMITS.pageSizeMax, AUDIT_LIMITS.pageSizeDefault),
  })
  .superRefine(oneFilterGroup);

/** The parsed query the service accepts (numbers, not strings), validated again by the service. */
export const parsedAuditListQuerySchema = z
  .strictObject({
    ...filterShape,
    page: z.number().int().min(1).max(AUDIT_LIMITS.pageMax),
    pageSize: z.number().int().min(1).max(AUDIT_LIMITS.pageSizeMax),
  })
  .superRefine(oneFilterGroup);

export interface AuditListQuery {
  targetType?: AuditTargetType | undefined;
  targetId?: string | undefined;
  actorId?: string | undefined;
  action?: AuditAction | undefined;
  page: number;
  pageSize: number;
}
