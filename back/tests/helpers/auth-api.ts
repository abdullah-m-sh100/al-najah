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
import { fakeClock } from "./auth-fixtures.js";

/** Helpers shared by the registration, verification and resend integration tests. They only touch `alnajah_test`. */

export const ORIGIN = env.FRONTEND_URL;
export const REGISTER = "/api/v1/auth/teacher/register";
export const VERIFY = "/api/v1/auth/verify-email";
export const RESEND = "/api/v1/auth/resend-verification";

export const validBody = (overrides: Record<string, unknown> = {}) => ({
  fullName: "أحمد محمود علي",
  email: "ahmed@example.com",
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
  post: (path: string, body?: unknown) => request.Test;
}

/** A fresh app (so the in-memory IP rate limits start empty), mail stand-in and clock. */
export async function createHarness(options: AuthServicesOptions = {}): Promise<Harness> {
  const hasher = await realHasher();
  const hashCalls = { count: 0 };
  const counting: PasswordHasher = {
    ...hasher,
    hash: (plain) => {
      hashCalls.count += 1;
      return hasher.hash(plain);
    },
  };
  const mail = new InMemoryMailService();
  const clock = fakeClock();
  const auth = createAuthServices({ mail, now: clock.now, getPasswordHasher: async () => counting, ...options });
  const app = createApp({ auth });
  const post = (path: string, body: unknown = {}) => request(app).post(path).set("Origin", ORIGIN).send(body as object);
  return { app, mail, clock, hashCalls, post };
}

/** The token from the link of the n-th email (default: the latest). */
export function tokenFromEmail(mail: InMemoryMailService, index = -1): string {
  const message = mail.outbox.at(index);
  if (!message) throw new Error("no email was sent");
  const token = new URL(message.verificationUrl).searchParams.get("token");
  if (!token) throw new Error("the link carries no token");
  return token;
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
export const snapshot = async () => JSON.stringify([await rawUsers(), await rawProfiles(), await rawSessions()]);

/** Invariant I-1: no teacher user exists without a profile. */
export async function teachersWithoutProfile(): Promise<string[]> {
  const profiles = new Set((await rawProfiles()).map((p) => String(p.userId)));
  return (await rawUsers()).filter((u) => u.role === "teacher" && u.schemaVersion === 1 && !profiles.has(String(u._id))).map((u) => String(u._id));
}
