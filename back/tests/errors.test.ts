import express from "express";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { z } from "zod";

import { createApp } from "../src/app.js";
import { errorHandler } from "../src/middlewares/error-handler.js";
import { AppError } from "../src/utils/app-error.js";
import { parseBody } from "../src/utils/validation.js";

const app = createApp();

describe("unknown routes", () => {
  it("returns a JSON 404 for an unknown API route", async () => {
    const res = await request(app).get("/api/v1/does-not-exist");

    expect(res.status).toBe(404);
    expect(res.headers["content-type"]).toMatch(/application\/json/);
    expect(res.body).toEqual({
      success: false,
      error: {
        code: "NOT_FOUND",
        message: "Route not found: GET /api/v1/does-not-exist",
      },
    });
  });

  it("returns a JSON 404 for a known path with an unsupported method", async () => {
    const res = await request(app).delete("/api/v1/health");

    expect(res.status).toBe(404);
    expect(res.body.success).toBe(false);
    expect(res.body.error.code).toBe("NOT_FOUND");
  });
});

describe("error response structure", () => {
  // A tiny app wired with the real error handler and routes that fail on purpose.
  const failing = express();
  failing.get("/boom", () => {
    throw new Error("secret internal detail: db password is hunter2");
  });
  failing.get("/app-error", () => {
    throw new AppError(409, "CONFLICT", "Already exists", { field: "email" });
  });
  failing.get("/zod", () => {
    parseBody(z.object({ name: z.string() }), {});
  });
  failing.get("/zod-plain", () => {
    // A caller that forgot parseBody: no `input` is reported, so the fallback code applies.
    z.object({ name: z.string() }).parse({});
  });
  failing.use(errorHandler);

  it("hides internals of unexpected errors behind a generic 500", async () => {
    const res = await request(failing).get("/boom");

    expect(res.status).toBe(500);
    expect(res.body).toEqual({
      success: false,
      error: {
        code: "INTERNAL_SERVER_ERROR",
        message: "An unexpected error occurred",
      },
    });
    expect(JSON.stringify(res.body)).not.toContain("hunter2");
  });

  it("serializes AppError with its status, code, message and details", async () => {
    const res = await request(failing).get("/app-error");

    expect(res.status).toBe(409);
    expect(res.body).toEqual({
      success: false,
      error: { code: "CONFLICT", message: "Already exists", details: { field: "email" } },
    });
  });

  it("maps Zod validation failures to 400 VALIDATION_ERROR", async () => {
    const res = await request(failing).get("/zod");

    expect(res.status).toBe(400);
    expect(res.body.success).toBe(false);
    expect(res.body.error.code).toBe("VALIDATION_ERROR");
    expect(res.body.error.details).toEqual([
      { path: "name", code: "required", message: expect.any(String) },
    ]);
  });

  it("falls back to invalid_type when validation did not report the input", async () => {
    const res = await request(failing).get("/zod-plain");

    expect(res.status).toBe(400);
    expect(res.body.error.details).toEqual([
      { path: "name", code: "invalid_type", message: expect.any(String) },
    ]);
  });

  it("returns 400 INVALID_JSON for a malformed JSON body on the real app", async () => {
    const res = await request(app)
      .post("/api/v1/health")
      .set("Content-Type", "application/json")
      .send('{"broken":');

    expect(res.status).toBe(400);
    expect(res.body).toEqual({
      success: false,
      error: { code: "INVALID_JSON", message: "Request body contains invalid JSON" },
    });
  });
});
