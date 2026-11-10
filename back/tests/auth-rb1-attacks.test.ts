import mongoose from "mongoose";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { PendingRegistration, Session, TeacherProfile, User } from "../src/modules/auth/models/index.js";
import {
  COMPLETE,
  REGISTER,
  VERIFY,
  captureLogs,
  completionBody,
  createHarness,
  rawPending,
  rawProfiles,
  rawSessions,
  rawUsers,
  realHasher,
  snapshot,
  tokenFromEmail,
  type Harness,
} from "./helpers/auth-api.js";
import { clearCollections, connectTestDatabase, disconnectTestDatabase, isTestDatabaseReachable } from "./helpers/test-db.js";

/**
 * RB-1 — account pre-hijacking (contract §2.9, AC-RB1-01 … 08, task S1-UNIFIED-03).
 * The attacker knows only the victim's email address. Every secret the attacker could use is
 * either never stored, or delivered only to the victim's mailbox.
 */

const reachable = await isTestDatabaseReachable();
const VICTIM = "victim@example.com";
const ATTACKER_PASSWORD = "AttackerChosenPw-123";
const VICTIM_PASSWORD = "VictimOwnPassw0rd-456";

/** Every document of every collection of the test database, as text: nothing may hide anywhere. */
async function wholeDatabase(): Promise<string> {
  const names = (await mongoose.connection.db!.listCollections({}, { nameOnly: true }).toArray()).map((c) => c.name);
  const all = await Promise.all(names.map((name) => mongoose.connection.collection(name).find({}).toArray()));
  return JSON.stringify(all);
}

describe.skipIf(!reachable)("RB-1: the attacker cannot create or take over an account for an email they do not control", () => {
  let h: Harness;

  beforeAll(async () => {
    await connectTestDatabase();
    await Promise.all([User.init(), TeacherProfile.init(), Session.init(), PendingRegistration.init()]);
  });
  beforeEach(async () => {
    await clearCollections();
    h = await createHarness();
  });
  afterEach(() => vi.restoreAllMocks());
  afterAll(async () => {
    await clearCollections();
    await disconnectTestDatabase();
  });

  const sibling = () => createHarness({ now: h.clock.now, mail: h.mail });

  it("AC-RB1-01 the attacker requests the victim's email: only a pending record exists — no user, no profile, no session", async () => {
    const res = await h.post(REGISTER, { email: VICTIM });
    expect(res.status).toBe(202);
    expect(await rawUsers()).toHaveLength(0);
    expect(await rawProfiles()).toHaveLength(0);
    expect(await rawSessions()).toHaveLength(0);
    const pending = await rawPending();
    expect(pending).toHaveLength(1);
    expect(Object.keys(pending[0] as object)).not.toEqual(expect.arrayContaining(["passwordHash", "password", "fullName", "phone", "subjects", "bio"]));
    // The only email goes to the victim's address, never to the requester.
    expect(h.mail.outbox.map((m) => m.to)).toEqual([VICTIM]);
  });

  it("AC-RB1-02 the attacker cannot choose credentials in advance: a password (or any profile field) sent with the request is rejected and stored nowhere", async () => {
    const logs = captureLogs();
    const res = await h.post(REGISTER, { email: VICTIM, password: ATTACKER_PASSWORD, fullName: "المهاجم المنتحل", phone: "+201000000001", subjects: ["الرياضيات"], bio: "ا".repeat(30) });
    expect(res.status).toBe(400);
    expect(res.body.error.details.map((i: { code: string }) => i.code)).toEqual(expect.arrayContaining(["unrecognized_key"]));
    // ... and nothing was created, sent or hashed
    expect(await wholeDatabase()).not.toContain(ATTACKER_PASSWORD);
    expect(await wholeDatabase()).not.toContain("المهاجم المنتحل");
    expect(await rawPending()).toHaveLength(0);
    expect(h.mail.outbox).toHaveLength(0);
    expect(h.hashCalls.count).toBe(0);
    expect(logs.all()).not.toContain(ATTACKER_PASSWORD);
    expect(JSON.stringify(res.body)).not.toContain(ATTACKER_PASSWORD);
  });

  it("AC-RB1-03 no authenticatable account exists for the victim's email until the owner completes: there is no user document to log in to", async () => {
    await h.post(REGISTER, { email: VICTIM });
    expect(await User.countDocuments({ email: VICTIM })).toBe(0);
    expect(await User.countDocuments()).toBe(0);
    // the pending record has no password hash, so nothing can ever verify the attacker's password
    expect(await wholeDatabase()).not.toMatch(/\$argon2/);
  });

  it("AC-RB1-04 the attacker cannot complete without the victim's token — guesses, empty, other people's tokens create nothing", async () => {
    await h.post(REGISTER, { email: VICTIM });
    const attackerToken = await (async () => {
      const other = await sibling();
      await other.post(REGISTER, { email: "attacker@example.com" });
      return tokenFromEmail(h.mail); // the attacker's OWN token, for the attacker's OWN mailbox
    })();
    const before = await snapshot();

    for (const token of ["x".repeat(43), "q3R9mB0nT1vYk7d2Fz4sXw8uLpHcAe6JgN5oIiMtVbE", "' || 1 || '", "../../etc/passwd", "0".repeat(64)]) {
      const res = await (await sibling()).post(COMPLETE, completionBody(token, { password: ATTACKER_PASSWORD }));
      expect(res.status, token).toBe(400);
      expect(res.body.error.code).toBe("VERIFICATION_TOKEN_INVALID");
    }
    expect(await snapshot()).toBe(before);

    // The attacker's own token can only ever create the attacker's OWN address: the email is not a field.
    const smuggle = await (await sibling()).post(COMPLETE, completionBody(attackerToken, { email: VICTIM }));
    expect(smuggle.status).toBe(400);
    expect(smuggle.body.error.details).toContainEqual(expect.objectContaining({ path: "email", code: "unrecognized_key" }));
    const own = await (await sibling()).post(COMPLETE, completionBody(attackerToken));
    expect(own.status).toBe(201);
    expect(own.body.data.user.email).toBe("attacker@example.com");
    expect(await User.countDocuments({ email: VICTIM })).toBe(0);
    expect(await PendingRegistration.countDocuments({ email: VICTIM })).toBe(1); // the victim's request is untouched
  });

  it("AC-RB1-05 the victim opens their link and sets their OWN password and profile; the attacker's password does not work", async () => {
    // the attacker acts first, with a password of their choice
    await h.post(REGISTER, { email: VICTIM, password: ATTACKER_PASSWORD });
    await h.post(REGISTER, { email: VICTIM });
    const token = tokenFromEmail(h.mail); // delivered to the victim's mailbox

    const check = await h.post(VERIFY, { token });
    expect(check.body.data).toEqual({ email: VICTIM, role: "teacher" }); // the form is shown for the victim's email

    const done = await h.post(COMPLETE, completionBody(token, { password: VICTIM_PASSWORD, fullName: "الضحية صاحب البريد", phone: "+201055555555", subjects: ["الكيمياء"], bio: "نبذة الضحية الحقيقية عن خبرتها في التدريس." }));
    expect(done.status).toBe(201);
    expect(done.body.data.user).toMatchObject({ email: VICTIM, fullName: "الضحية صاحب البريد", status: "pending_approval", phone: "+201055555555" });

    const hasher = await realHasher();
    const [user] = await User.find({ email: VICTIM }).select("+passwordHash").lean();
    expect(await hasher.verify(user?.passwordHash as string, VICTIM_PASSWORD)).toBe(true);
    expect(await hasher.verify(user?.passwordHash as string, ATTACKER_PASSWORD)).toBe(false);
    expect((await rawProfiles())[0]).toMatchObject({ subjects: ["الكيمياء"] });
    expect(await wholeDatabase()).not.toContain(ATTACKER_PASSWORD);
    expect(await wholeDatabase()).not.toContain(VICTIM_PASSWORD);
    expect(await rawSessions()).toHaveLength(0);
  });

  it("AC-RB1-06 afterwards the attacker cannot take the address: a new request is a no-op, completion with any token fails", async () => {
    await h.post(REGISTER, { email: VICTIM });
    const victimToken = tokenFromEmail(h.mail);
    expect((await h.post(COMPLETE, completionBody(victimToken, { password: VICTIM_PASSWORD }))).status).toBe(201);
    const after = await snapshot();
    const sent = h.mail.outbox.length;

    h.clock.advance(61_000);
    const retry = await (await sibling()).post(REGISTER, { email: VICTIM });
    expect(retry.status).toBe(202);
    await new Promise((resolve) => setTimeout(resolve, 25));
    expect(h.mail.outbox).toHaveLength(sent); // no email
    expect(await snapshot()).toBe(after); // no change at all

    for (const token of [victimToken, "y".repeat(43)]) {
      const res = await (await sibling()).post(COMPLETE, completionBody(token, { password: ATTACKER_PASSWORD }));
      expect(res.status).toBe(400);
    }
    expect(await snapshot()).toBe(after);
  });

  it("AC-RB1-07 a pending record never overwrites or reserves against an existing account, and a rotation never creates a user", async () => {
    await h.post(REGISTER, { email: VICTIM });
    const first = tokenFromEmail(h.mail);
    h.clock.advance(61_000);
    await (await sibling()).post(REGISTER, { email: VICTIM }); // rotation
    await vi.waitFor(() => expect(h.mail.outbox).toHaveLength(2));
    expect(await rawUsers()).toHaveLength(0);
    expect((await h.post(VERIFY, { token: first })).body.error.code).toBe("VERIFICATION_TOKEN_INVALID");

    // once the owner has an account, even a stale pending record cannot touch it
    expect((await h.post(COMPLETE, completionBody(tokenFromEmail(h.mail), { password: VICTIM_PASSWORD }))).status).toBe(201);
    const [before] = await User.find({ email: VICTIM }).select("+passwordHash").lean();
    h.clock.advance(61_000);
    await (await sibling()).post(REGISTER, { email: VICTIM });
    const [afterUser] = await User.find({ email: VICTIM }).select("+passwordHash").lean();
    expect(afterUser).toEqual(before);
  });

  it("AC-RB1-08 griefing is bounded: at most 1 email per 60 s and 5 per 24 h for the victim; the newest link always completes the registration for the victim", async () => {
    // the attacker hammers the endpoint, spread over many IPs (a new app = a new IP budget) and over time
    for (let i = 0; i < 12; i++) {
      await (await sibling()).post(REGISTER, { email: VICTIM });
      await (await sibling()).post(REGISTER, { email: VICTIM }); // a second request inside the cooldown
      h.clock.advance(61_000);
    }
    expect(h.mail.outbox.length).toBe(5); // never more than 5 per 24 h
    expect(h.mail.outbox.every((m) => m.to === VICTIM)).toBe(true); // every link goes to the victim's own mailbox

    // the victim simply uses the newest email
    const newest = tokenFromEmail(h.mail);
    const done = await (await sibling()).post(COMPLETE, completionBody(newest, { password: VICTIM_PASSWORD }));
    expect(done.status).toBe(201);
    expect(done.body.data.user.email).toBe(VICTIM);
    // the older emails are superseded and harmless
    for (let i = 0; i < h.mail.outbox.length - 1; i++) {
      expect((await (await sibling()).post(VERIFY, { token: tokenFromEmail(h.mail, i) })).status).toBe(400);
    }
  });

  it("a flood of requests from one address is stopped by the IP limit before it can create records", async () => {
    const statuses: number[] = [];
    for (let i = 0; i < 9; i++) statuses.push((await h.post(REGISTER, { email: `target${i}@example.com` })).status);
    expect(statuses.filter((s) => s === 202)).toHaveLength(5);
    expect(statuses.filter((s) => s === 429)).toHaveLength(4);
    expect(await PendingRegistration.countDocuments()).toBe(5);
  });

  it("AC-LOG precondition: after the whole attack no session exists and nothing in the database or logs holds the attacker's password", async () => {
    const logs = captureLogs();
    await h.post(REGISTER, { email: VICTIM, password: ATTACKER_PASSWORD });
    await h.post(REGISTER, { email: VICTIM });
    await h.post(COMPLETE, completionBody(tokenFromEmail(h.mail), { password: VICTIM_PASSWORD }));
    expect(await rawSessions()).toHaveLength(0);
    expect(await wholeDatabase()).not.toContain(ATTACKER_PASSWORD);
    expect(logs.all()).not.toContain(ATTACKER_PASSWORD);
    expect(logs.all()).not.toContain(VICTIM_PASSWORD);
  });
});
