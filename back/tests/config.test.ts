import { describe, expect, it } from "vitest";

import { redactMongoUri } from "../src/config/database.js";
import { parseEnv } from "../src/config/env.js";

const valid = {
  MONGODB_URI: "mongodb://127.0.0.1:27017/alnajah_test",
  FRONTEND_URL: "http://localhost:3000/",
};

describe("parseEnv", () => {
  it("applies defaults and normalizes FRONTEND_URL to an origin", () => {
    const env = parseEnv(valid);

    expect(env.PORT).toBe(4000);
    expect(env.NODE_ENV).toBe("development");
    expect(env.FRONTEND_URL).toBe("http://localhost:3000");
  });

  it("rejects invalid values without echoing them", () => {
    const secret = "postgres://user:topsecret@host/db";

    expect(() => parseEnv({ ...valid, MONGODB_URI: secret })).toThrow(/MONGODB_URI/);
    try {
      parseEnv({ ...valid, MONGODB_URI: secret });
    } catch (error) {
      expect(String(error)).not.toContain("topsecret");
    }
  });

  it("requires MONGODB_URI and FRONTEND_URL", () => {
    expect(() => parseEnv({})).toThrow(/MONGODB_URI[\s\S]*FRONTEND_URL/);
  });
});

describe("parseEnv — authentication variables (T-1)", () => {
  it("applies the contract defaults", () => {
    const env = parseEnv(valid);

    expect(env.SESSION_COOKIE_NAME).toBe("alnajah_sid");
    expect(env.SESSION_IDLE_TTL_DAYS).toBe(7);
    expect(env.SESSION_ABSOLUTE_TTL_DAYS).toBe(30);
    expect(env.EMAIL_VERIFICATION_TTL_HOURS).toBe(24);
  });

  it("accepts explicit values, including a __Host- cookie name", () => {
    const env = parseEnv({
      ...valid,
      SESSION_COOKIE_NAME: "__Host-alnajah_sid",
      SESSION_IDLE_TTL_DAYS: "3",
      SESSION_ABSOLUTE_TTL_DAYS: "10",
      EMAIL_VERIFICATION_TTL_HOURS: "48",
    });

    expect(env.SESSION_COOKIE_NAME).toBe("__Host-alnajah_sid");
    expect(env.SESSION_IDLE_TTL_DAYS).toBe(3);
    expect(env.SESSION_ABSOLUTE_TTL_DAYS).toBe(10);
    expect(env.EMAIL_VERIFICATION_TTL_HOURS).toBe(48);
  });

  it.each([
    ["SESSION_IDLE_TTL_DAYS", "0"],
    ["SESSION_IDLE_TTL_DAYS", "366"],
    ["SESSION_IDLE_TTL_DAYS", "1.5"],
    ["SESSION_IDLE_TTL_DAYS", "abc"],
    ["SESSION_ABSOLUTE_TTL_DAYS", "0"],
    ["SESSION_ABSOLUTE_TTL_DAYS", "400"],
    ["EMAIL_VERIFICATION_TTL_HOURS", "0"],
    ["EMAIL_VERIFICATION_TTL_HOURS", "169"],
    ["SESSION_COOKIE_NAME", ""],
    ["SESSION_COOKIE_NAME", "has space"],
    ["SESSION_COOKIE_NAME", "semi;colon"],
    ["SESSION_COOKIE_NAME", "a".repeat(65)],
  ])("rejects %s=%j", (name, value) => {
    expect(() => parseEnv({ ...valid, [name]: value })).toThrow(new RegExp(name));
  });

  it("rejects an idle lifetime longer than the absolute lifetime", () => {
    expect(() =>
      parseEnv({ ...valid, SESSION_IDLE_TTL_DAYS: "31", SESSION_ABSOLUTE_TTL_DAYS: "30" }),
    ).toThrow(/SESSION_IDLE_TTL_DAYS: must not be greater than SESSION_ABSOLUTE_TTL_DAYS/);
  });

  it("allows idle equal to absolute", () => {
    expect(
      parseEnv({ ...valid, SESSION_IDLE_TTL_DAYS: "30", SESSION_ABSOLUTE_TTL_DAYS: "30" })
        .SESSION_IDLE_TTL_DAYS,
    ).toBe(30);
  });

  it("never echoes the offending values in the error message", () => {
    const marker = "TOPSECRET-VALUE";
    for (const [name, value] of [
      ["SESSION_COOKIE_NAME", `${marker} bad`],
      ["SESSION_IDLE_TTL_DAYS", marker],
      ["EMAIL_VERIFICATION_TTL_HOURS", marker],
      ["SESSION_ABSOLUTE_TTL_DAYS", marker],
    ] as const) {
      let message = "";
      try {
        parseEnv({ ...valid, [name]: value });
      } catch (error) {
        message = String(error);
      }
      expect(message).toContain(name);
      expect(message).not.toContain(marker);
    }
  });
});

describe("redactMongoUri", () => {
  it("hides credentials", () => {
    expect(redactMongoUri("mongodb://admin:p%40ss@db.local:27017/x")).toBe(
      "mongodb://***:***@db.local:27017/x",
    );
  });

  it("leaves credential-less URIs untouched", () => {
    expect(redactMongoUri("mongodb://127.0.0.1:27017/x")).toBe("mongodb://127.0.0.1:27017/x");
  });
});
