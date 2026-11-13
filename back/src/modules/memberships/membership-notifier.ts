import { logger } from "../../utils/logger.js";
import { SCHEMA_VERSION } from "../auth/auth.constants.js";
import { User } from "../auth/models/user.model.js";
import { GROUP_SCHEMA_VERSION } from "../groups/group.constants.js";
import { Group } from "../groups/models/group.model.js";
import type { MailService } from "../mail/mail.service.js";
import type { MembershipDecisionNotifier } from "./memberships.service.js";

/**
 * The mail-based membership decision notifier (OD-S3-08, plan §8). Called by the memberships service ONLY after the
 * conditional update that committed the decision matched. Recipient, name and group name come from the PERSISTED
 * records (never from the request); the reason is the stored one. A student whose account is no longer `approved` is
 * not written to. Throws when the mail service fails — the service logs that by ids and keeps the decision.
 */
export function createMailMembershipNotifier(mail: MailService, loginUrl: string): MembershipDecisionNotifier {
  return async (event) => {
    const [student, group] = await Promise.all([
      User.findOne({ _id: event.studentId, role: "student", schemaVersion: SCHEMA_VERSION }).select("fullName email status").lean<{ fullName: string; email: string; status: string }>(),
      Group.findOne({ _id: event.groupId, schemaVersion: GROUP_SCHEMA_VERSION }).select("name").lean<{ name: string }>(),
    ]);
    if (!student || !group || student.status !== "approved") {
      logger.warn(`memberships.notification_skipped membershipId=${event.membershipId.toString()} decision=${event.decision}`);
      return;
    }
    await mail.sendMembershipDecisionEmail({
      to: student.email,
      fullName: student.fullName,
      groupName: group.name,
      decision: event.decision,
      reason: event.decision === "rejected" ? event.reason : null,
      loginUrl,
    });
  };
}
