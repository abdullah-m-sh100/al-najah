import express from "express";
import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { z, ZodError } from "zod";

import { errorHandler } from "../src/middlewares/error-handler.js";
import { logger } from "../src/utils/logger.js";
import { mapZodIssues, parseBody } from "../src/utils/validation.js";

const MARKER = "TOPSECRET-VALUE";

const schema = z.strictObject({
  name: z.string().min(3).max(5),
  email: z.email(),
  code: z.string().regex(/^\d+$/),
  years: z.number().int().min(0).max(60),
  tags: z.array(z.string()).min(1).max(2),
  level: z.enum(["x", "y"]),
  phone: z.string().refine(() => false, { message: "custom message", params: { code: "invalid_phone" } }),
  other: z.string().refine(() => false, { message: "unknown custom" }),
  nested: z.object({ list: z.array(z.string().min(2)) }).optional(),
});

const valid = {
  name: "abcd",
  email: "a@b.co",
  code: "123",
  years: 5,
  tags: ["a"],
  level: "x",
  phone: "ok",
  other: "ok",
};

// phone/other refinements always fail, so every case below ignores those two paths.
function codesFor(data: Record<string, unknown>, onlyPath?: string) {
  const result = schema.safeParse(data, { reportInput: true });
  if (result.success) return [];
  const mapped = mapZodIssues(result.error.issues);
  return onlyPath === undefined ? mapped : mapped.filter((i) => i.path === onlyPath);
}

describe("mapZodIssues — Zod 4 → contract code (F1-AC1)", () => {
  const cases: Array<[string, Record<string, unknown>, string, string]> = [
    ["missing field", { ...valid, name: undefined }, "name", "required"],
    ["wrong type", { ...valid, name: 5 }, "name", "invalid_type"],
    ["null", { ...valid, name: null }, "name", "invalid_type"],
    ["non-integer number", { ...valid, years: 2.5 }, "years", "invalid_type"],
    ["numeric string for a number", { ...valid, years: "5" }, "years", "invalid_type"],
    ["string too short", { ...valid, name: "ab" }, "name", "too_short"],
    ["string too long", { ...valid, name: "abcdefg" }, "name", "too_long"],
    ["array too short", { ...valid, tags: [] }, "tags", "too_few_items"],
    ["array too long", { ...valid, tags: ["a", "b", "c"] }, "tags", "too_many_items"],
    ["number below min", { ...valid, years: -1 }, "years", "out_of_range"],
    ["number above max", { ...valid, years: 61 }, "years", "out_of_range"],
    ["email format", { ...valid, email: "not-an-email" }, "email", "invalid_email"],
    ["regex format", { ...valid, code: "abc" }, "code", "invalid_format"],
    ["enum", { ...valid, level: "z" }, "level", "invalid_enum"],
    ["custom with contract code", valid, "phone", "invalid_phone"],
    ["custom without a contract code", valid, "other", "invalid_format"],
  ];

  it.each(cases)("%s", (_label, data, path, code) => {
    expect(codesFor(data, path)).toEqual([expect.objectContaining({ path, code })]);
  });

  it("reports the custom refinement's own message for a custom issue", () => {
    expect(codesFor(valid, "phone")[0]?.message).toBe("custom message");
  });

  it("F1-AC3: paths are dotted with indexes", () => {
    const result = schema.safeParse(
      { ...valid, nested: { list: ["ok", "x"] } },
      { reportInput: true },
    );
    expect(result.success).toBe(false);
    const paths = mapZodIssues((result as { error: ZodError }).error.issues).map((i) => i.path);
    expect(paths).toContain("nested.list.1");
  });

  it("F1-AC3: a root-level issue has the empty path", () => {
    const result = z.string().safeParse(5, { reportInput: true });
    const issues = mapZodIssues((result as { error: ZodError }).error.issues);
    expect(issues).toEqual([{ path: "", code: "invalid_type", message: expect.any(String) }]);
  });

  it("F1-AC4: unrecognized keys become one issue per key", () => {
    const strict = z.strictObject({ email: z.string() });
    const result = strict.safeParse({ email: "a", role: "admin", status: "approved" }, { reportInput: true });
    const issues = mapZodIssues((result as { error: ZodError }).error.issues);
    expect(issues.map((i) => [i.path, i.code])).toEqual([
      ["role", "unrecognized_key"],
      ["status", "unrecognized_key"],
    ]);
  });

  it("unrecognized keys keep the parent path", () => {
    const strict = z.strictObject({ inner: z.strictObject({ a: z.string() }) });
    const result = strict.safeParse({ inner: { a: "x", b: 1 } }, { reportInput: true });
    const issues = mapZodIssues((result as { error: ZodError }).error.issues);
    expect(issues.map((i) => i.path)).toEqual(["inner.b"]);
  });
});

describe("unmapped issues (F1-AC7)", () => {
  afterEach(() => vi.restoreAllMocks());

  it("fall back to invalid_format, warn once with the Zod code only, and never log the input", () => {
    const warn = vi.spyOn(logger, "warn").mockImplementation(() => undefined);
    const union = z.union([z.string(), z.number()]);
    const result = union.safeParse({ marker: MARKER }, { reportInput: true });

    const issues = mapZodIssues((result as { error: ZodError }).error.issues);

    expect(issues).toEqual([{ path: "", code: "invalid_format", message: expect.any(String) }]);
    expect(warn).toHaveBeenCalledTimes(1);
    const logged = String(warn.mock.calls[0]?.[0]);
    expect(logged).toContain("validation.unmapped_issue");
    expect(logged).toContain("invalid_union");
    expect(logged).not.toContain(MARKER);
  });
});

describe("validation response through the real error handler", () => {
  const app = express();
  app.use(express.json());
  app.post("/login", (req, res) => {
    parseBody(
      z.strictObject({ email: z.email(), password: z.string().min(8).max(128) }),
      req.body,
    );
    res.json({ ok: true });
  });
  app.use(errorHandler);

  it("F1-AC2: envelope is unchanged and items have exactly path, code, message", async () => {
    const res = await request(app).post("/login").send({ email: "nope" });

    expect(res.status).toBe(400);
    expect(res.body.success).toBe(false);
    expect(res.body.error.code).toBe("VALIDATION_ERROR");
    expect(res.body.error.message).toBe("Request validation failed");
    expect(Array.isArray(res.body.error.details)).toBe(true);
    for (const item of res.body.error.details) {
      expect(Object.keys(item).sort()).toEqual(["code", "message", "path"]);
    }
    expect(res.body.error.details).toEqual([
      { path: "email", code: "invalid_email", message: expect.any(String) },
      { path: "password", code: "required", message: expect.any(String) },
    ]);
  });

  it("F1-AC5: never echoes submitted values (invalid, wrong-typed and unknown-field values)", async () => {
    const res = await request(app)
      .post("/login")
      .send({ email: `${MARKER}@@`, password: MARKER.slice(0, 3), extra: MARKER, nested: { a: MARKER } });

    expect(res.status).toBe(400);
    expect(JSON.stringify(res.body)).not.toContain(MARKER);
  });

  it("the only client-supplied text in a response is an unknown field's NAME, as the contract's path requires", async () => {
    const res = await request(app)
      .post("/login")
      .send({ email: "a@b.co", password: "long-enough-1", role: "admin" });

    expect(res.body.error.details).toEqual([
      { path: "role", code: "unrecognized_key", message: "Unrecognized field" },
    ]);
    expect(JSON.stringify(res.body)).not.toContain("admin");
  });

  it("an empty/absent body is treated as an empty object (every field required)", async () => {
    const res = await request(app).post("/login");

    expect(res.status).toBe(400);
    expect(res.body.error.details.map((i: { code: string }) => i.code)).toEqual(["required", "required"]);
  });
});
