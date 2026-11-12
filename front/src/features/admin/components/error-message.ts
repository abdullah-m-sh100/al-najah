import { getErrorMessage } from "@/features/auth/messages";
import { isApiError } from "@/lib/api-client";

import { ADMIN_COPY } from "../copy";
import { retryAfterOf } from "../teachers";

/**
 * Arabic text for a failed admin request. `429 RATE_LIMITED` gets the admin wording (with the wait, when the server
 * sent a sane `retryAfterSeconds`); everything else uses the shared catalogue, chosen by code only. The server's own
 * message is never shown.
 */
export function adminErrorMessage(error: unknown): string {
  if (!isApiError(error)) return getErrorMessage({ code: "INTERNAL_SERVER_ERROR" });
  if (error.code === "RATE_LIMITED") return ADMIN_COPY.errors.rateLimited(retryAfterOf(error));
  return getErrorMessage(error);
}
