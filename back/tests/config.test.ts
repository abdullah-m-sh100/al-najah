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
