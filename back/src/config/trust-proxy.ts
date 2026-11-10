import type { Express } from "express";

import type { Env, TrustProxySetting } from "./env.js";

/**
 * Applies `TRUST_PROXY` (contract §2.14.3) to Express.
 *
 * Unset → `false`: `req.ip` is the socket address and `X-Forwarded-For` is ignored, so a client cannot
 * choose its own rate-limit bucket. `loopback` trusts a proxy on the same machine only. A number N
 * trusts N proxy hops, and must equal the real number of proxies in front of the API: with a larger N
 * a client-supplied `X-Forwarded-For` entry can become `req.ip`.
 */
export function configureTrustProxy(app: Express, setting: TrustProxySetting | undefined): void {
  app.set("trust proxy", setting ?? false);
}

/** Human-readable description for the start-up log. Contains no secret. */
export function describeTrustProxy(setting: TrustProxySetting | undefined): string {
  if (setting === undefined) return "disabled (req.ip is the socket address)";
  if (setting === "loopback") return "loopback (a proxy on this machine)";
  return `${setting} proxy hop${setting === 1 ? "" : "s"}`;
}

/**
 * Production must be explicit: if no proxy setting is given the API assumes it is reached directly.
 * That is correct only when it really is; behind a proxy every client would share one rate-limit
 * bucket. Returns the warning to log, or null when nothing needs saying.
 */
export function trustProxyWarning(setting: TrustProxySetting | undefined, nodeEnv: Env["NODE_ENV"]): string | null {
  if (nodeEnv !== "production" || setting !== undefined) return null;
  return (
    "TRUST_PROXY is not set: the API assumes it is reached directly. If it runs behind a reverse proxy, " +
    "set TRUST_PROXY (see the README), otherwise all clients share one rate-limit bucket."
  );
}
