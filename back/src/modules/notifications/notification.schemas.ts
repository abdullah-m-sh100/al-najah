import { z } from "zod";

import { NOTIFICATION_LIMITS } from "./notification.constants.js";

export const notificationListQuerySchema = z
  .object({
    page: z.coerce.number().int().min(1).max(NOTIFICATION_LIMITS.pageMax).default(1),
    limit: z.coerce.number().int().min(1).max(NOTIFICATION_LIMITS.pageSizeMax).default(NOTIFICATION_LIMITS.pageSizeDefault),
    unreadOnly: z
      .enum(["true", "false"])
      .optional()
      .transform((val) => val === "true"),
  })
  .strict();
