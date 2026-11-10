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
      // T-1b: a `__Host-` name needs a Secure cookie, so it is only valid in production.
      NODE_ENV: "production",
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

describe("parseEnv — T-1b: UNVERIFIED_ACCOUNT_TTL_HOURS", () => {
  it("defaults to 72 hours (assumption A-12)", () => {
    expect(parseEnv(valid).UNVERIFIED_ACCOUNT_TTL_HOURS).toBe(72);
  });

  it.each([["24", 24], ["72", 72], ["720", 720]])("accepts %s", (raw, expected) => {
    expect(parseEnv({ ...valid, UNVERIFIED_ACCOUNT_TTL_HOURS: raw }).UNVERIFIED_ACCOUNT_TTL_HOURS).toBe(expected);
  });

  it.each(["0", "23", "721", "1.5", "abc", "-5", ""])("rejects %j", (raw) => {
    expect(() => parseEnv({ ...valid, UNVERIFIED_ACCOUNT_TTL_HOURS: raw })).toThrow(/UNVERIFIED_ACCOUNT_TTL_HOURS/);
  });

  it("must not be less than the verification-token lifetime", () => {
    expect(() =>
      parseEnv({ ...valid, EMAIL_VERIFICATION_TTL_HOURS: "48", UNVERIFIED_ACCOUNT_TTL_HOURS: "36" }),
    ).toThrow(/UNVERIFIED_ACCOUNT_TTL_HOURS: must not be less than EMAIL_VERIFICATION_TTL_HOURS/);
  });

  it("may equal the verification-token lifetime", () => {
    const env = parseEnv({ ...valid, EMAIL_VERIFICATION_TTL_HOURS: "48", UNVERIFIED_ACCOUNT_TTL_HOURS: "48" });
    expect(env.UNVERIFIED_ACCOUNT_TTL_HOURS).toBe(48);
  });

  it("the default (72) is valid against the largest allowed token lifetime only up to 72 h", () => {
    // 168 h tokens with the default 72 h account lifetime would be contradictory: it must be refused.
    expect(() => parseEnv({ ...valid, EMAIL_VERIFICATION_TTL_HOURS: "168" })).toThrow(/UNVERIFIED_ACCOUNT_TTL_HOURS/);
    expect(parseEnv({ ...valid, EMAIL_VERIFICATION_TTL_HOURS: "168", UNVERIFIED_ACCOUNT_TTL_HOURS: "168" }).UNVERIFIED_ACCOUNT_TTL_HOURS).toBe(168);
  });
});

describe("parseEnv — T-1b: TRUST_PROXY (§2.14.3, A-13)", () => {
  it("is unset by default", () => {
    expect(parseEnv(valid).TRUST_PROXY).toBeUndefined();
  });

  it.each([undefined, "", "   "])("treats %j as unset", (raw) => {
    const source = raw === undefined ? valid : { ...valid, TRUST_PROXY: raw };
    expect(parseEnv(source).TRUST_PROXY).toBeUndefined();
  });

  it('accepts "loopback"', () => {
    expect(parseEnv({ ...valid, TRUST_PROXY: "loopback" }).TRUST_PROXY).toBe("loopback");
    expect(parseEnv({ ...valid, TRUST_PROXY: " loopback " }).TRUST_PROXY).toBe("loopback");
  });

  it.each([["1", 1], ["2", 2], ["10", 10]])("accepts %s trusted hops as a number", (raw, expected) => {
    expect(parseEnv({ ...valid, TRUST_PROXY: raw }).TRUST_PROXY).toBe(expected);
  });

  it.each([
    "true", "false", "TRUE", "*", "0", "-1", "1.5", "01", "1e1", "0x10", "+2", "Infinity", "NaN",
    "LOOPBACK", "loopback,10.0.0.1", "10.0.0.1", "10.0.0.0/8", "::1", "linklocal", "uniquelocal",
    "127.0.0.1, 10.0.0.1", "yes", "99999999999999999999999",
  ])("refuses %j", (raw) => {
    expect(() => parseEnv({ ...valid, TRUST_PROXY: raw })).toThrow(/TRUST_PROXY/);
  });

  it("refuses with a message that does not echo the value", () => {
    for (const raw of ["TOPSECRET-VALUE", "10.99.88.77", "true"]) {
      let message = "";
      try {
        parseEnv({ ...valid, TRUST_PROXY: raw });
      } catch (error) {
        message = String(error);
      }
      expect(message).toContain("TRUST_PROXY");
      expect(message).not.toContain(raw);
    }
  });
});

describe("parseEnv — T-1b: the __Host- cookie prefix needs Secure (§2.4)", () => {
  const hostName = "__Host-alnajah_sid";

  it.each(["development", "test"] as const)("is refused when NODE_ENV=%s", (nodeEnv) => {
    expect(() => parseEnv({ ...valid, NODE_ENV: nodeEnv, SESSION_COOKIE_NAME: hostName })).toThrow(
      /SESSION_COOKIE_NAME: names starting with "__Host-" require a Secure cookie/,
    );
  });

  it("is refused when NODE_ENV is not given (development by default)", () => {
    expect(() => parseEnv({ ...valid, SESSION_COOKIE_NAME: hostName })).toThrow(/SESSION_COOKIE_NAME/);
  });

  it("is allowed in production", () => {
    expect(parseEnv({ ...valid, NODE_ENV: "production", SESSION_COOKIE_NAME: hostName }).SESSION_COOKIE_NAME).toBe(hostName);
  });

  it("the prefix check is case-insensitive (browsers treat the prefix that way)", () => {
    for (const name of ["__host-sid", "__HOST-sid", "__Host-sid"]) {
      expect(() => parseEnv({ ...valid, NODE_ENV: "development", SESSION_COOKIE_NAME: name })).toThrow(/SESSION_COOKIE_NAME/);
    }
  });

  it("ordinary names are unaffected in every environment", () => {
    for (const nodeEnv of ["development", "test", "production"] as const) {
      expect(parseEnv({ ...valid, NODE_ENV: nodeEnv, SESSION_COOKIE_NAME: "alnajah_sid" }).SESSION_COOKIE_NAME).toBe("alnajah_sid");
    }
    // A name merely containing the text elsewhere is not a prefix.
    expect(parseEnv({ ...valid, SESSION_COOKIE_NAME: "my__Host-sid" }).SESSION_COOKIE_NAME).toBe("my__Host-sid");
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
