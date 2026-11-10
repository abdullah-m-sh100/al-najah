import type { IncomingMessage } from "node:http";

import { env } from "../../config/env.js";

export interface FrontendInitiatedInput {
  /** Raw `Origin` header (several values arrive as an array). */
  origin: string | string[] | undefined;
  secFetchSite: string | string[] | undefined;
  referer: string | string[] | undefined;
  /** `FRONTEND_URL`, a bare origin. */
  allowedOrigin: string;
}

/**
 * Contract §2.11.3 S-2: may this request renew a session?
 *
 *  - `Origin` equals the allowed origin (direct cross-origin topology, §2.14.1); or
 *  - `Origin` is absent, `Sec-Fetch-Site` is `same-origin` and the `Referer`'s origin equals the allowed
 *    origin (same-origin development proxy, §2.14.2, where browsers omit `Origin` on same-origin GETs).
 *
 * A cross-site image, link or top-level navigation carries neither, so it never renews a session. A present
 * `Origin` that differs (including `null`, an empty value or several values) is never Frontend-initiated.
 */
export function isFrontendInitiated(input: FrontendInitiatedInput): boolean {
  const { origin, secFetchSite, referer, allowedOrigin } = input;

  if (origin !== undefined) return typeof origin === "string" && origin === allowedOrigin;

  if (secFetchSite !== "same-origin" || typeof referer !== "string") return false;
  try {
    return new URL(referer).origin === allowedOrigin;
  } catch {
    return false;
  }
}

export const isFrontendInitiatedRequest = (
  req: Pick<IncomingMessage, "headers">,
  allowedOrigin: string = env.FRONTEND_URL,
): boolean =>
  isFrontendInitiated({
    origin: req.headers.origin,
    secFetchSite: req.headers["sec-fetch-site"],
    referer: req.headers.referer,
    allowedOrigin,
  });
