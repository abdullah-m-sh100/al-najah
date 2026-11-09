import express from "express";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { z } from "zod";

import { createApp } from "../src/app.js";
import { configureBodyParsers } from "../src/middlewares/body-parsers.js";
import { errorHandler } from "../src/middlewares/error-handler.js";
import { parseBody } from "../src/utils/validation.js";

/** A syntactically valid JSON object of (about) the requested size in bytes. */
const jsonOfSize = (bytes: number): string => {
  const overhead = JSON.stringify({ pad: "" }).length;
  return JSON.stringify({ pad: "x".repeat(Math.max(0, bytes - overhead)) });
};
const KB = 1024;

// Mini app wired with the REAL parser configuration and error handler.
const mini = express();
configureBodyParsers(mini);
mini.post("/api/v1/auth/echo", (req, res) => {
  parseBody(z.strictObject({ email: z.string() }), req.body);
  res.json({ ok: true });
});
mini.post("/api/v1/other/echo", (req, res) => {
  res.json({ ok: true, received: JSON.stringify(req.body).length });
});
mini.use(errorHandler);

const send = (path: string, body: string, type = "application/json") =>
  request(mini).post(path).set("Content-Type", type).send(body);

describe("auth body limit (F-4)", () => {
  it.each([17 * KB, 200 * KB])("F4-AC1: %d-byte JSON to an auth path → 413 PAYLOAD_TOO_LARGE", async (size) => {
    const res = await send("/api/v1/auth/echo", jsonOfSize(size));

    expect(res.status).toBe(413);
    expect(res.body).toEqual({
      success: false,
      error: { code: "PAYLOAD_TOO_LARGE", message: "Request body is too large" },
    });
  });

  it("F4-AC1: a 15 KB body is accepted and reaches validation", async () => {
    const res = await send("/api/v1/auth/echo", jsonOfSize(15 * KB));

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("VALIDATION_ERROR");
  });

  it("F4-AC2: the small limit holds although a 1 MB parser exists (100 KB)", async () => {
    const res = await send("/api/v1/auth/echo", jsonOfSize(100 * KB));
    expect(res.status).toBe(413);
  });

  it.each(["/API/V1/AUTH/echo", "/api/v1/Auth/echo", "/Api/V1/auth/echo"])(
    "F4-AC2: a differently-cased path (%s) cannot dodge the small limit",
    async (path) => {
      const res = await send(path, jsonOfSize(100 * KB));
      expect(res.status).toBe(413);
    },
  );

  it("F4-AC3: non-auth routes keep the 1 MB limit (500 KB accepted, 2 MB rejected)", async () => {
    const ok = await send("/api/v1/other/echo", jsonOfSize(500 * KB));
    const tooBig = await send("/api/v1/other/echo", jsonOfSize(2 * KB * KB));

    expect(ok.status).toBe(200);
    expect(ok.body.received).toBeGreaterThan(500 * KB - 100);
    expect(tooBig.status).toBe(413);
    expect(tooBig.body.error.code).toBe("PAYLOAD_TOO_LARGE");
  });

  it("F4-AC4: malformed JSON on an auth path → 400 INVALID_JSON", async () => {
    const res = await send("/api/v1/auth/echo", '{"email":');

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("INVALID_JSON");
  });

  it("a non-object JSON body on an auth path is rejected as invalid JSON (strict mode)", async () => {
    const res = await send("/api/v1/auth/echo", '"just a string"');

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("INVALID_JSON");
  });

  it("a body sent as another content type is not parsed (left to the 415 guard)", async () => {
    const res = await send("/api/v1/auth/echo", jsonOfSize(100 * KB), "text/plain");

    // Not JSON → not parsed → no 413 from the parser; validation sees an empty body.
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("VALIDATION_ERROR");
  });
});

describe("F-4 on the real app", () => {
  const app = createApp();

  it("an oversized body to a real auth path is rejected before routing", async () => {
    const res = await request(app)
      .post("/api/v1/auth/login")
      .set("Content-Type", "application/json")
      .send(jsonOfSize(17 * KB));

    expect(res.status).toBe(413);
    expect(res.body.error.code).toBe("PAYLOAD_TOO_LARGE");
  });

  it("F4-AC5: the limit is a constant, not a new environment variable", async () => {
    const { parseEnv } = await import("../src/config/env.js");
    const env = parseEnv({
      MONGODB_URI: "mongodb://127.0.0.1:27017/alnajah_test",
      FRONTEND_URL: "http://localhost:3000",
    });
    expect(Object.keys(env).filter((key) => /BODY|LIMIT/i.test(key))).toEqual([]);
  });
});
