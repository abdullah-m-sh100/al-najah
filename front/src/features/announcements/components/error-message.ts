import { getErrorMessage } from "@/features/auth/messages";
import { isApiError } from "@/lib/api-client";

export function formatErrorMessage(error: unknown): string {
  return isApiError(error) ? getErrorMessage(error) : getErrorMessage({ code: "INTERNAL_SERVER_ERROR" });
}
