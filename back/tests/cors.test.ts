import request from "supertest";
import { describe, expect, it } from "vitest";

import { createApp } from "../src/app.js";

const app = createApp();
const FRONTEND = "http://localhost:3000";

const corsHeaders = (headers: Record<string, unknown>) =>
  Object.keys(headers).filter((name) => name.startsWith("access-control-"));

describe("CORS additions (F-2)", () => {
  it("F2-AC1: preflight from the Frontend allows content-type, credentials and caches for 600 s", async () => {
    const res = await request(app)
      .options("/api/v1/auth/login")
      .set("Origin", FRONTEND)
      .set("Access-Control-Request-Method", "POST")
      .set("Access-Control-Request-Headers", "content-type");

    expect(res.status).toBe(204);
    expect(res.headers["access-control-allow-origin"]).toBe(FRONTEND);
    expect(res.headers["access-control-allow-credentials"]).toBe("true");
    expect(String(res.headers["access-control-allow-headers"]).toLowerCase()).toContain("content-type");
    expect(res.headers["access-control-max-age"]).toBe("600");
  });

  it("F2-AC2: other request headers are not allowed", async () => {
    const res = await request(app)
      .options("/api/v1/auth/login")
      .set("Origin", FRONTEND)
      .set("Access-Control-Request-Method", "POST")
      .set("Access-Control-Request-Headers", "authorization, x-custom");

    const allowed = String(res.headers["access-control-allow-headers"] ?? "").toLowerCase();
    expect(allowed).not.toContain("authorization");
    expect(allowed).not.toContain("x-custom");
  });

  it("F2-AC3: a normal response to the Frontend exposes Retry-After", async () => {
    const res = await request(app).get("/api/v1/health").set("Origin", FRONTEND);

    expect(String(res.headers["access-control-expose-headers"])).toContain("Retry-After");
  });

  it.each(["http://127.0.0.1:3000", "http://localhost:3001", "https://localhost:3000", "http://evil.example"])(
    "F2-AC4: foreign origin %s gets no Access-Control-* header (normal and preflight)",
    async (origin) => {
      const normal = await request(app).get("/api/v1/health").set("Origin", origin);
      const preflight = await request(app)
        .options("/api/v1/auth/login")
        .set("Origin", origin)
        .set("Access-Control-Request-Method", "POST")
        .set("Access-Control-Request-Headers", "content-type");

      expect(corsHeaders(normal.headers)).toEqual([]);
      expect(corsHeaders(preflight.headers)).toEqual([]);
    },
  );

  it("F2-AC4: a request without Origin gets no Access-Control-* header", async () => {
    const res = await request(app).get("/api/v1/health");
    expect(corsHeaders(res.headers)).toEqual([]);
  });

  it("F2-AC5: Allow-Origin is never * and Vary: Origin is present", async () => {
    for (const origin of [FRONTEND, "http://evil.example", "null", ""]) {
      const res = await request(app).get("/api/v1/health").set("Origin", origin);
      expect(res.headers["access-control-allow-origin"]).not.toBe("*");
    }
    const allowed = await request(app).get("/api/v1/health").set("Origin", FRONTEND);
    expect(String(allowed.headers.vary)).toContain("Origin");
  });
});
