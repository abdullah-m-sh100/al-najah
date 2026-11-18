import type { AuditAction, AuditTargetType } from "./audit.constants.js";

/**
 * Errors of the audit foundation. Neither carries a submitted value or a database message: a private reason, an identifier
 * of a person or a driver error text can therefore never leave through an error that is logged or serialised by mistake.
 */

/** The input was not valid. `issues` hold the path and the code of each problem, never the value. */
export class AuditInputError extends Error {
  constructor(public readonly issues: ReadonlyArray<{ path: string; code: string }>) {
    super(`Invalid audit input: ${issues.map((issue) => `${issue.path || "(root)"}:${issue.code}`).join(", ")}`);
    this.name = "AuditInputError";
  }
}

/**
 * The event could not be written (a duplicate of the same transition is NOT an error: `record` answers `duplicate`). The
 * caller decides what to do (the P2 status actions answer `500` and log the identifiers below; they are the only data kept).
 */
export class AuditWriteError extends Error {
  constructor(
    public readonly action: AuditAction,
    public readonly targetType: AuditTargetType,
    public readonly targetId: string | null,
    public readonly errorName: string,
  ) {
    super("The audit event could not be written");
    this.name = "AuditWriteError";
  }
}
