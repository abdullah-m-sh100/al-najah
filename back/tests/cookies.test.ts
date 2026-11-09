import express from "express";
import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  clearSessionCookie,
  hasSessionCookie,
  readSessionCookie,
  serializeClearedSessionCookie,
  serializeSessionCookie,
  sessionCookieSecure,
  setSessionCookie,
} from "../src/utils/cookies.js";
import { logger } from "../src/utils/logger.js";

const NAME = "alnajah_sid";
const TOKEN = "q3R9mB0nT1vYk7d2Fz4sXw8uLpHcAe6JgN5oIiMtVbE";
const read = (cookie: string | undefined, name?: string) =>
  readSessionCookie({ headers: cookie === undefined ? {} : { cookie } }, name);

describe("readSessionCookie (F3-AC1, F3-AC4)", () => {
  it.each<[string, string | undefined, "absent" | "invalid" | "valid"]>([
    ["no Cookie header", undefined, "absent"],
    ["empty Cookie header", "", "absent"],
    ["other cookies only", "theme=dark; lang=ar", "absent"],
    ["a different case of the name (names are case-sensitive)", `ALNAJAH_SID=${TOKEN}`, "absent"],
    ["exactly one valid cookie", `${NAME}=${TOKEN}`, "valid"],
    ["valid cookie among others", `a=1; ${NAME}=${TOKEN}; b=2`, "valid"],
    ["spaces around separators are tolerated", `a=1 ;  ${NAME}=${TOKEN}  ; b=2`, "valid"],
    ["compact separators", `a=1;${NAME}=${TOKEN};c=3`, "valid"],
    ["exactly 512 characters", `${NAME}=${"a".repeat(512)}`, "valid"],
    ["513 characters", `${NAME}=${"a".repeat(513)}`, "invalid"],
    ["empty value", `${NAME}=`, "invalid"],
    ["value with only spaces", `${NAME}=   `, "invalid"],
    ["duplicate name, same value", `${NAME}=${TOKEN}; ${NAME}=${TOKEN}`, "invalid"],
    ["duplicate name, different values", `${NAME}=${TOKEN}; x=1; ${NAME}=other`, "invalid"],
    ["illegal character: space inside", `${NAME}=ab cd`, "invalid"],
    ["illegal character: percent-encoding is not decoded", `${NAME}=ab%41cd`, "invalid"],
    ["illegal character: quote", `${NAME}="${TOKEN}"`, "invalid"],
    ["illegal character: slash", `${NAME}=ab/cd`, "invalid"],
    ["garbage pairs are ignored (no '=')", `garbage; ;; =x; ${NAME}=${TOKEN}`, "valid"],
    ["garbage only", "garbage; ; =; ===", "absent"],
  ])("%s", (_label, header, state) => {
    expect(read(header).state).toBe(state);
  });

  it("returns the value untouched when valid", () => {
    expect(read(`${NAME}=${TOKEN}`)).toEqual({ state: "valid", value: TOKEN });
  });

  it("never throws on hostile headers", () => {
    for (const header of ["=", ";;;", "a=b=c; ===", "\u0000=1", "😀=😀", ";".repeat(10_000)]) {
      expect(() => read(header)).not.toThrow();
    }
  });

  it("F3-AC4: defaults to SESSION_COOKIE_NAME (alnajah_sid) and ignores any other name", () => {
    expect(read(`${NAME}=${TOKEN}`).state).toBe("valid");
    expect(read(`other_sid=${TOKEN}`).state).toBe("absent");
  });

  it("F3-AC4: a custom name is honoured and the default name is then ignored", () => {
    expect(read(`__Host-alnajah_sid=${TOKEN}`, "__Host-alnajah_sid").state).toBe("valid");
    expect(read(`${NAME}=${TOKEN}`, "__Host-alnajah_sid").state).toBe("absent");
  });

  it("hasSessionCookie is true for valid and invalid values, false when absent (§2.11.2)", () => {
    expect(hasSessionCookie({ headers: { cookie: `${NAME}=${TOKEN}` } })).toBe(true);
    expect(hasSessionCookie({ headers: { cookie: `${NAME}=` } })).toBe(true);
    expect(hasSessionCookie({ headers: { cookie: "theme=dark" } })).toBe(false);
    expect(hasSessionCookie({ headers: {} })).toBe(false);
  });
});

describe("serializeSessionCookie (F3-AC2)", () => {
  it("sets HttpOnly; SameSite=Lax; Path=/; Max-Age and no Domain; no Secure in development", () => {
    const header = serializeSessionCookie(TOKEN, 604_800, { name: NAME, secure: false });

    expect(header).toBe(`${NAME}=${TOKEN}; Path=/; HttpOnly; SameSite=Lax; Max-Age=604800`);
    expect(header).not.toMatch(/Domain/i);
    expect(header).not.toMatch(/Secure/i);
  });

  it("adds Secure when the config says production", () => {
    expect(serializeSessionCookie(TOKEN, 60, { name: NAME, secure: true })).toMatch(/; Secure$/);
  });

  it("Secure follows NODE_ENV: only production", () => {
    expect(sessionCookieSecure("production")).toBe(true);
    expect(sessionCookieSecure("development")).toBe(false);
    expect(sessionCookieSecure("test")).toBe(false);
  });

  it("floors fractional seconds and never emits a negative Max-Age", () => {
    expect(serializeSessionCookie(TOKEN, 59.9, { name: NAME, secure: false })).toContain("Max-Age=59");
    expect(serializeSessionCookie(TOKEN, -5, { name: NAME, secure: false })).toContain("Max-Age=0");
  });

  it.each(["", "a b", "a;b", "a\r\nSet-Cookie: x=1", "a=b", "x".repeat(513)])(
    "refuses a value that could break the header (%j)",
    (value) => {
      expect(() => serializeSessionCookie(value, 60, { name: NAME, secure: false })).toThrow();
    },
  );
});

describe("serializeClearedSessionCookie (F3-AC3)", () => {
  it("uses the same attributes with Max-Age=0 and an Expires in the past", () => {
    const header = serializeClearedSessionCookie({ name: NAME, secure: false });

    expect(header).toBe(
      `${NAME}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT`,
    );
  });

  it("keeps Secure in production so the browser matches and deletes the cookie", () => {
    expect(serializeClearedSessionCookie({ name: NAME, secure: true })).toMatch(/; Secure$/);
  });

  it("matches the set header attribute for attribute (except value, Max-Age and Expires)", () => {
    const strip = (h: string) =>
      h
        .split("; ")
        .filter((p) => !/^(Max-Age|Expires)=/.test(p))
        .map((p) => (p.startsWith(`${NAME}=`) ? NAME : p));
    expect(strip(serializeClearedSessionCookie({ name: NAME, secure: true }))).toEqual(
      strip(serializeSessionCookie(TOKEN, 60, { name: NAME, secure: true })),
    );
  });
});

describe("through Express", () => {
  const app = express();
  app.get("/set", (_req, res) => {
    setSessionCookie(res, TOKEN, 3600);
    res.json({ ok: true });
  });
  app.get("/clear", (_req, res) => {
    clearSessionCookie(res);
    res.json({ ok: true });
  });
  app.get("/untouched", (_req, res) => {
    res.json({ ok: true });
  });

  it("setSessionCookie writes one Set-Cookie header", async () => {
    const res = await request(app).get("/set");
    expect(res.headers["set-cookie"]).toEqual([
      `${NAME}=${TOKEN}; Path=/; HttpOnly; SameSite=Lax; Max-Age=3600`,
    ]);
  });

  it("clearSessionCookie writes the clearing header", async () => {
    const res = await request(app).get("/clear");
    expect(res.headers["set-cookie"]?.[0]).toContain("Max-Age=0");
  });

  it("F3-AC6: routes that do not use the helper are unaffected", async () => {
    const res = await request(app).get("/untouched").set("Cookie", `${NAME}=garbage value`);
    expect(res.status).toBe(200);
    expect(res.headers["set-cookie"]).toBeUndefined();
  });
});

describe("F3-AC5: cookie values never reach the logs", () => {
  afterEach(() => vi.restoreAllMocks());

  it("no logger or console call sees the token while the helper runs", () => {
    const spies = [
      vi.spyOn(logger, "info"),
      vi.spyOn(logger, "warn"),
      vi.spyOn(logger, "error"),
      vi.spyOn(console, "log"),
      vi.spyOn(console, "warn"),
      vi.spyOn(console, "error"),
    ];

    read(`${NAME}=${TOKEN}`);
    read(`${NAME}=${TOKEN}; ${NAME}=${TOKEN}`);
    read(`${NAME}=bad value ${TOKEN}`);
    serializeSessionCookie(TOKEN, 60, { name: NAME, secure: false });
    try {
      serializeSessionCookie(`bad ${TOKEN}`, 60, { name: NAME, secure: false });
    } catch (error) {
      expect(String(error)).not.toContain(TOKEN);
    }

    for (const spy of spies) {
      expect(JSON.stringify(spy.mock.calls)).not.toContain(TOKEN);
    }
  });
});
