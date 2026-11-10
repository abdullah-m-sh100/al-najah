import type { Express } from "express";
import mongoose from "mongoose";
import request from "supertest";
import { vi } from "vitest";

import { createApp } from "../../src/app.js";
import { env } from "../../src/config/env.js";
import { createAuthServices, type AuthServicesOptions } from "../../src/modules/auth/auth.routes.js";
import { createPasswordHasher, type PasswordHasher } from "../../src/modules/auth/password-hasher.js";
import { InMemoryMailService } from "../../src/modules/mail/index.js";
import { logger } from "../../src/utils/logger.js";
import { fakeClock, serviceWithClock } from "./auth-fixtures.js";

/** Helpers shared by the email-first registration integration tests (contract v0.4). They only touch `alnajah_test`. */

export const ORIGIN = env.FRONTEND_URL;
export const REGISTER = "/api/v1/auth/teacher/register";
export const VERIFY = "/api/v1/auth/verify-email";
export const RESEND = "/api/v1/auth/resend-verification";
export const COMPLETE = "/api/v1/auth/teacher/complete-registration";
export const LOGIN = "/api/v1/auth/login";
export const LOGOUT = "/api/v1/auth/logout";
export const ME = "/api/v1/auth/me";

/** The teacher's own data, as the completion form submits it (the email is NOT part of it: it comes from the token). */
export const completionBody = (token: string, overrides: Record<string, unknown> = {}) => ({
  token,
  fullName: "أحمد محمود علي",
  phone: "+201012345678",
  password: "Passw0rd-x1",
  subjects: ["الرياضيات", "الفيزياء"],
  gradeLevels: ["grade_10", "grade_11", "grade_12"],
  yearsOfExperience: 8,
  bio: "معلم رياضيات بخبرة طويلة في تدريس المرحلة الثانوية.",
  ...overrides,
});

let sharedHasher: Promise<PasswordHasher> | null = null;
export const realHasher = (): Promise<PasswordHasher> => (sharedHasher ??= createPasswordHasher());

export interface Harness {
  app: Express;
  mail: InMemoryMailService;
  clock: ReturnType<typeof fakeClock>;
  hashCalls: { count: number };
  /** How many times the real hasher verified a password, and how many dummy verifications ran (unknown emails). */
  verifyCalls: { verify: number; dummy: number };
  post: (path: string, body?: unknown) => request.Test;
  /** A GET with no body and no Content-Type, like the Frontend's `/auth/me` call. */
  get: (path: string, headers?: Record<string, string>) => request.Test;
}

/** A fresh app (so the in-memory IP rate limits start empty), mail stand-in and clock. */
export async function createHarness(options: AuthServicesOptions = {}): Promise<Harness> {
  const hasher = await realHasher();
  const hashCalls = { count: 0 };
  const verifyCalls = { verify: 0, dummy: 0 };
  const counting: PasswordHasher = {
    ...hasher,
    hash: (plain) => {
      hashCalls.count += 1;
      return hasher.hash(plain);
    },
    verify: (encoded, plain) => {
      verifyCalls.verify += 1;
      return hasher.verify(encoded, plain);
    },
    verifyDummy: (plain) => {
      verifyCalls.dummy += 1;
      return hasher.verifyDummy(plain);
    },
  };
  // A sibling harness may share the mailer of another one (so one test can read every email that was sent).
  const mail = options.mail instanceof InMemoryMailService ? options.mail : new InMemoryMailService();
  const clock = fakeClock();
  const now = options.now ?? clock.now;
  // Sessions follow the same (fake) clock, so expiry, renewal and revocation can be tested by moving time.
  const sessions = options.sessions ?? serviceWithClock({ now });
  const auth = createAuthServices({ mail, now, getPasswordHasher: async () => counting, sessions, ...options });
  const app = createApp({ auth });
  const post = (path: string, body: unknown = {}) => request(app).post(path).set("Origin", ORIGIN).send(body as object);
  const get = (path: string, headers: Record<string, string> = {}) => {
    const req = request(app).get(path);
    for (const [name, value] of Object.entries(headers)) req.set(name, value);
    return req;
  };
  return { app, mail, clock, hashCalls, verifyCalls, post, get };
}

/** The token from the link of the n-th email (default: the latest). */
export function tokenFromEmail(mail: InMemoryMailService, index = -1): string {
  const message = mail.outbox.at(index);
  if (!message) throw new Error("no email was sent");
  const token = new URL(message.verificationUrl).searchParams.get("token");
  if (!token) throw new Error("the link carries no token");
  return token;
}

/** Step 1 of the flow: request the link for `email` and return the token that was emailed. */
export async function requestLink(h: Harness, email = "ahmed@example.com"): Promise<string> {
  const before = h.mail.outbox.length;
  const res = await h.post(REGISTER, { email });
  if (res.status !== 202) throw new Error(`the request step answered ${res.status}`);
  if (h.mail.outbox.length === before) throw new Error("no email was sent for this request");
  return tokenFromEmail(h.mail);
}

/** Steps 1 to 3: request a link, then complete with the teacher's own data. Returns the HTTP response of the completion. */
export async function registerFully(h: Harness, email = "ahmed@example.com", overrides: Record<string, unknown> = {}) {
  const token = await requestLink(h, email);
  const res = await h.post(COMPLETE, completionBody(token, overrides));
  return { token, res };
}

/** Records everything any channel prints, so a test can prove a secret never reached a log. */
export function captureLogs() {
  const spies = [
    vi.spyOn(logger, "info").mockImplementation(() => undefined),
    vi.spyOn(logger, "warn").mockImplementation(() => undefined),
    vi.spyOn(logger, "error").mockImplementation(() => undefined),
    vi.spyOn(console, "log").mockImplementation(() => undefined),
    vi.spyOn(console, "info").mockImplementation(() => undefined),
    vi.spyOn(console, "warn").mockImplementation(() => undefined),
    vi.spyOn(console, "error").mockImplementation(() => undefined),
  ];
  return {
    all: () => spies.map((spy) => JSON.stringify(spy.mock.calls)).join("\n"),
    lines: () => [spies[0], spies[1], spies[2]].flatMap((spy) => (spy as (typeof spies)[number]).mock.calls.map((call) => String(call[0]))),
  };
}

/** Raw documents (no Mongoose hiding), as stored. */
export const rawUsers = () => mongoose.connection.collection("users").find({}).sort({ _id: 1 }).toArray();
export const rawProfiles = () => mongoose.connection.collection("teacherProfiles").find({}).sort({ _id: 1 }).toArray();
export const rawSessions = () => mongoose.connection.collection("sessions").find({}).toArray();
export const rawPending = () => mongoose.connection.collection("pendingRegistrations").find({}).sort({ _id: 1 }).toArray();
export const snapshot = async () => JSON.stringify([await rawUsers(), await rawProfiles(), await rawSessions(), await rawPending()]);

/** Invariant I-1: no teacher user exists without a profile. */
export async function teachersWithoutProfile(): Promise<string[]> {
  const profiles = new Set((await rawProfiles()).map((p) => String(p.userId)));
  return (await rawUsers()).filter((u) => u.role === "teacher" && u.schemaVersion === 1 && !profiles.has(String(u._id))).map((u) => String(u._id));
}

/** The `name=value` pair and attributes of the session cookie a response set, or null. */
export function setCookieOf(res: request.Response): string | null {
  const header = res.headers["set-cookie"] as unknown as string[] | undefined;
  return header?.find((line) => line.startsWith(`${env.SESSION_COOKIE_NAME}=`)) ?? null;
}

/** The session token a response set (the cookie value), or null when it set none or cleared it. */
export function tokenOf(res: request.Response): string | null {
  const line = setCookieOf(res);
  const value = line?.split(";")[0]?.split("=")[1];
  return value ? value : null;
}

export const cookieHeader = (token: string): string => `${env.SESSION_COOKIE_NAME}=${token}`;
