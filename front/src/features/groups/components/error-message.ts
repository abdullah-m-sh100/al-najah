import { getErrorMessage } from "@/features/auth/messages";
import { isApiError } from "@/lib/api-client";

import { GROUPS_COPY } from "../copy";
import { classifyGroupFailure, retryAfterOf } from "../groups";

/** Arabic text for a failed groups request, chosen by code only; the server's message is never shown. */
export function groupErrorMessage(error: unknown): string {
  if (!isApiError(error)) return getErrorMessage({ code: "INTERNAL_SERVER_ERROR" });
  switch (classifyGroupFailure(error)) {
    case "unavailable":
      return GROUPS_COPY.errors.unavailable;
    case "rate_limited":
      return GROUPS_COPY.errors.rateLimited(retryAfterOf(error));
    case "profile_missing":
      return GROUPS_COPY.errors.profileMissing;
    default:
      return getErrorMessage(error);
  }
}
