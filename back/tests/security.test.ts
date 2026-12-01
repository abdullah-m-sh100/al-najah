import http from "node:http";
import type { AddressInfo } from "node:net";

import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { createApp } from "../src/app.js";
import { createAuthServices } from "../src/modules/auth/auth.routes.js";
import { noDatabaseSessions } from "./helpers/no-database-sessions.js";
import { isOriginAllowed } from "../src/middlewares/security.js";

const FRONTEND = "http://localhost:3000";
const COOKIE = "alnajah_sid=q3R9mB0nT1vYk7d2Fz4sXw8uLpHcAe6JgN5oIiMtVbE";

/** The six unsafe endpoints of Sprint 1 (v0.4 added complete-registration). Guards run before routing, so a request that passes them reaches the route:
 * "passes the guard" is observed as the route's own answer — `400 VALIDATION_ERROR` for the four endpoints built
 * so far (T-8b; the body is deliberately empty), and the JSON `404` for login and logout (T-9, not built yet). */
const LOGOUT = "/api/v1/auth/logout";
/** What a request with body `{}` that passed every guard gets from its route: validation errors, or 200 for logout. */
const passedStatus = (_path: string): number => (_path === LOGOUT ? 200 : 400);
const UNSAFE_PATHS = [
  "/api/v1/auth/teacher/register",
  "/api/v1/auth/verify-email",
  "/api/v1/auth/resend-verification",
  "/api/v1/auth/teacher/complete-registration",
  "/api/v1/auth/login",
  "/api/v1/auth/logout",
];

// A fresh app per test: every createApp() owns its own rate-limiter state, so the many requests
// these tests send to the same auth paths can never trip a limit.
// These tests exercise the guard pipeline without MongoDB: the session service is a stand-in that never touches a database.
const newApp = () => createApp({ auth: createAuthServices({ sessions: noDatabaseSessions }) });
let app = newApp();
beforeEach(() => {
  app = newApp();
});

describe("isOriginAllowed — the §2.11.2 decision table", () => {
  const allowedOrigin = FRONTEND;
  const base = { origin: undefined, referer: undefined, hasSessionCookie: false, allowedOrigin };

  it.each([
    ["row 1: Origin equals allowed, with cookie", { origin: FRONTEND, hasSessionCookie: true }, true],
    ["row 1: Origin equals allowed, no cookie", { origin: FRONTEND }, true],
    ["row 1: allowed Origin wins over a foreign Referer", { origin: FRONTEND, referer: "http://evil.example/" }, true],
    ["row 2: foreign Origin, no cookie", { origin: "http://evil.example" }, false],
    ["row 2: foreign Origin, with cookie", { origin: "http://evil.example", hasSessionCookie: true }, false],
    ["row 2: Origin 'null'", { origin: "null" }, false],
    ["row 2: empty Origin", { origin: "" }, false],
    ["row 2: foreign Origin beats an allowed Referer", { origin: "http://evil.example", referer: `${FRONTEND}/x` }, false],
    ["row 2: several Origin values", { origin: [FRONTEND, FRONTEND] }, false],
    ["row 3: no Origin, allowed Referer", { referer: `${FRONTEND}/login` }, true],
    ["row 3: allowed Referer, with cookie", { referer: `${FRONTEND}/`, hasSessionCookie: true }, true],
    ["row 4: no Origin, foreign Referer", { referer: "http://evil.example/" }, false],
    ["row 4: no Origin, lookalike Referer host", { referer: "http://localhost:3000.evil.example/" }, false],
    ["row 4: no Origin, unparsable Referer", { referer: "not a url" }, false],
    ["row 4: no Origin, several Referer values", { referer: [`${FRONTEND}/`, `${FRONTEND}/`] }, false],
    ["row 5: neither header, session cookie present", { hasSessionCookie: true }, false],
    ["row 6: neither header, no cookie", {}, true],
  ] as const)("%s", (_label, partial, expected) => {
    expect(isOriginAllowed({ ...base, ...partial } as Parameters<typeof isOriginAllowed>[0])).toBe(expected);
  });
});

describe("origin guard on unsafe endpoints (AC-CSRF-01 … 05, T-2)", () => {
  describe.each(UNSAFE_PATHS)("%s", (path) => {
    const post = () => request(app).post(path).set("Content-Type", "application/json").send("{}");

    it("AC-CSRF-01: a foreign Origin is rejected with and without a session cookie, without side effects", async () => {
      for (const cookie of [undefined, COOKIE]) {
        const req = post().set("Origin", "http://evil.example");
        const res = await (cookie ? req.set("Cookie", cookie) : req);

        expect(res.status).toBe(403);
        expect(res.body).toEqual({
          success: false,
          error: { code: "ORIGIN_NOT_ALLOWED", message: "Request origin is not allowed" },
        });
        expect(res.headers["set-cookie"]).toBeUndefined();
      }
    });

    it("an allowed Origin passes the guards (the route answers: 400 validation, or 200 for logout)", async () => {
      const res = await post().set("Origin", FRONTEND).set("Cookie", COOKIE);
      expect(res.status).toBe(passedStatus(path));
      if (path === LOGOUT) expect(res.body.success).toBe(true);
      else expect(res.body.error.code).toBe("VALIDATION_ERROR");
    });

    it("AC-CSRF-04: neither Origin nor Referer → 403 with the session cookie, passes without cookies", async () => {
      expect((await post().set("Cookie", COOKIE)).status).toBe(403);
      expect((await post()).status).toBe(passedStatus(path));
    });

    it("AC-CSRF-05: a cookie with another name only does not count as a session cookie", async () => {
      expect((await post().set("Cookie", "theme=dark; lang=ar")).status).toBe(passedStatus(path));
    });

    it("AC-CSRF-03: Referer fallback", async () => {
      expect((await post().set("Referer", `${FRONTEND}/login`)).status).toBe(passedStatus(path));
      expect((await post().set("Referer", "http://evil.example/")).status).toBe(403);
      expect((await post().set("Referer", "not a url")).status).toBe(403);
    });
  });

  it.each([
    ["null", "null"],
    ["empty string", ""],
    ["another port", "http://localhost:3001"],
    ["another scheme", "https://localhost:3000"],
    ["lookalike host", "http://localhost:3000.evil.example"],
    ["trailing slash", "http://localhost:3000/"],
    ["upper case", "HTTP://LOCALHOST:3000"],
    ["127.0.0.1", "http://127.0.0.1:3000"],
  ])("AC-CSRF-02: Origin %s → 403", async (_label, origin) => {
    const res = await request(app)
      .post("/api/v1/auth/login")
      .set("Content-Type", "application/json")
      .set("Origin", origin)
      .send("{}");

    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe("ORIGIN_NOT_ALLOWED");
  });
});

describe("two Origin headers (AC-CSRF-02) — raw HTTP", () => {
  let server: http.Server;
  let port: number;

  beforeAll(async () => {
    server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    port = (server.address() as AddressInfo).port;
  });
  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it("is rejected even when both values are the allowed origin", async () => {
    const options: http.RequestOptions = {
      host: "127.0.0.1",
      port,
      method: "POST",
      path: "/api/v1/auth/login",
      // Node really sends two `Origin` lines for an array value (verified: the server sees both
      // raw headers and joins them with ", "), but @types/node types `origin` as a plain string.
      headers: {
        origin: [FRONTEND, FRONTEND],
        "content-type": "application/json",
      } as unknown as http.OutgoingHttpHeaders,
    };
    const status = await new Promise<number>((resolve, reject) => {
      const req = http.request(options, (res: http.IncomingMessage) => {
        res.resume();
        resolve(res.statusCode ?? 0);
      });
      req.on("error", reject);
      req.end("{}");
    });

    expect(status).toBe(403);
  });
});

describe("JSON-only writes on auth paths (AC-CSRF-06, 07, F4-AC4)", () => {
  describe.each(UNSAFE_PATHS)("%s", (path) => {
    it.each([
      ["no Content-Type (body-less)", undefined],
      ["text/plain", "text/plain"],
      ["application/x-www-form-urlencoded", "application/x-www-form-urlencoded"],
      ["multipart/form-data", "multipart/form-data; boundary=x"],
      ["application/jsonp (lookalike)", "application/jsonp"],
    ])("%s → 415", async (_label, contentType) => {
      let req = request(app).post(path).set("Origin", FRONTEND);
      if (contentType) req = req.set("Content-Type", contentType).send("x=1");

      const res = await req;

      expect(res.status).toBe(415);
      expect(res.body).toEqual({
        success: false,
        error: { code: "UNSUPPORTED_MEDIA_TYPE", message: "Content-Type must be application/json" },
      });
    });

    it.each(["application/json", "application/json; charset=utf-8", "APPLICATION/JSON"])(
      "%s is accepted",
      async (contentType) => {
        const res = await request(app).post(path).set("Origin", FRONTEND).set("Content-Type", contentType).send("{}");
        expect(res.status).toBe(passedStatus(path));
      },
    );
  });

  it("AC-CSRF-07: foreign Origin + wrong content type → 403 (origin is checked first)", async () => {
    const res = await request(app)
      .post("/api/v1/auth/login")
      .set("Origin", "http://evil.example")
      .set("Content-Type", "text/plain")
      .send("x");

    expect(res.status).toBe(403);
  });

  it("AC-CSRF-07: allowed Origin + wrong content type → 415", async () => {
    const res = await request(app)
      .post("/api/v1/auth/login")
      .set("Origin", FRONTEND)
      .set("Content-Type", "text/plain")
      .send("x");

    expect(res.status).toBe(415);
  });

  it("F4-AC4 on the real app: malformed JSON on an auth path → 400 INVALID_JSON", async () => {
    const res = await request(app)
      .post("/api/v1/auth/login")
      .set("Origin", FRONTEND)
      .set("Content-Type", "application/json")
      .send('{"email":');

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("INVALID_JSON");
  });

  it("the JSON-only rule is scoped to /api/v1/auth (other write routes keep their own rules)", async () => {
    const res = await request(app).post("/api/v1/health").set("Origin", FRONTEND).set("Content-Type", "text/plain").send("x");
    expect(res.status).toBe(404);
  });

  it("the origin guard is global: a foreign Origin is rejected on any unsafe route", async () => {
    for (const path of ["/api/v1/health", "/anything", "/api/v1/groups"]) {
      const res = await request(app).delete(path).set("Origin", "http://evil.example");
      expect(res.status).toBe(403);
    }
  });
});

describe("preflight and safe methods (AC-CSRF-08, 11)", () => {
  it("AC-CSRF-08: an allowed preflight needs neither a cookie nor passes through the origin guard", async () => {
    const res = await request(app)
      .options("/api/v1/auth/login")
      .set("Origin", FRONTEND)
      .set("Access-Control-Request-Method", "POST")
      .set("Access-Control-Request-Headers", "content-type");

    expect(res.status).toBe(204);
  });

  it("AC-CSRF-08: a foreign preflight carries no Access-Control-* headers", async () => {
    const res = await request(app)
      .options("/api/v1/auth/login")
      .set("Origin", "http://evil.example")
      .set("Access-Control-Request-Method", "POST");

    expect(Object.keys(res.headers).filter((h) => h.startsWith("access-control-"))).toEqual([]);
  });

  it.each(UNSAFE_PATHS)("AC-CSRF-11: GET %s → 404 NOT_FOUND (no GET aliases)", async (path) => {
    const res = await request(app).get(path).set("Origin", FRONTEND);

    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe("NOT_FOUND");
  });

  it("AC-CSRF-11: X-HTTP-Method-Override has no effect", async () => {
    const res = await request(app)
      .post("/api/v1/auth/logout")
      .set("Origin", "http://evil.example")
      .set("Content-Type", "application/json")
      .set("X-HTTP-Method-Override", "GET")
      .send("{}");

    expect(res.status).toBe(403);

    const allowed = await request(app)
      .post("/api/v1/auth/logout")
      .set("Origin", FRONTEND)
      .set("Content-Type", "application/json")
      .set("X-HTTP-Method-Override", "GET")
      .send("{}");

    // POST is the method that ran: the override header never turned it into a GET (which would be a 404 here)
    expect(allowed.status).toBe(200);
  });
});

describe("Cache-Control: no-store on authentication paths (T-2)", () => {
  it.each([
    ["404 unknown auth route", () => request(app).get("/api/v1/auth/nope")],
    ["403 origin rejected", () => request(app).post("/api/v1/auth/login").set("Origin", "http://evil.example").set("Content-Type", "application/json").send("{}")],
    ["415 wrong content type", () => request(app).post("/api/v1/auth/login").set("Origin", FRONTEND)],
    ["400 malformed JSON", () => request(app).post("/api/v1/auth/login").set("Origin", FRONTEND).set("Content-Type", "application/json").send("{")],
    ["413 oversized body", () => request(app).post("/api/v1/auth/login").set("Origin", FRONTEND).set("Content-Type", "application/json").send(JSON.stringify({ pad: "x".repeat(20_000) }))],
  ])("%s", async (_label, send) => {
    const res = await send();
    expect(res.headers["cache-control"]).toBe("no-store");
  });

  it("is not forced onto non-auth routes", async () => {
    const res = await request(app).get("/api/v1/health");
    expect(res.headers["cache-control"]).toBeUndefined();
  });
});

/**
 * AC-CSRF-09 — GET allow-list.
 *
 * Express 5 keeps no mount-path string on its layers, so routes are identified by a signature
 * `<nesting depth>:<path relative to its router>`. The contract's allow-list is
 * `GET /api/v1/health` and `GET /api/v1/auth/me`; `/auth/me` arrives with T-9 (blocked by OD-01), and
 * this test MUST then be updated together with the contract (§2.11.3 S-3).
 */
describe("AC-CSRF-09: GET allow-list", () => {
  interface Layer {
    route?: { path: string; methods: Record<string, boolean> };
    handle?: { stack?: Layer[] };
  }

  function collectGetRoutes(stack: Layer[], depth = 0): string[] {
    const found: string[] = [];
    for (const layer of stack) {
      if (layer.route) {
        if (layer.route.methods.get) found.push(`${depth}:${layer.route.path}`);
      } else if (layer.handle?.stack) {
        found.push(...collectGetRoutes(layer.handle.stack, depth + 1));
      }
    }
    return found.sort();
  }

  // Today: only GET /api/v1/health (app → apiV1Router → healthRouter → "/").
  // health, GET /auth/me since T-9, and — Sprint 2 teacher-approval contract decision TA-D-07, extending S-3 — the two
  // read-only admin routes GET /admin/teachers and GET /admin/teachers/:id (admin session required, no write).
  // Sprint 3 groups contract decision G-D-08 (another documented S-3 update): the approved-teacher, owner-scoped,
  // read-only GET /teacher/groups and GET /teacher/groups/:id.
  // Sprint 3 contract §P.3, decision G-D-09: GET /auth/student/registration-status (public, no data), the owner-scoped
  // GET /teacher/groups/:id/memberships and the student's own GET /student/memberships — all read-only.
  // Sprint 4 content contract §9, decision C-D-01 (another documented S-3 extension): read-only content routes, each
  // registered on BOTH the teacher (owner-scoped) and the student (approved-membership) router — hence twice.
  // Sprint 4.5 P1 (contract 04 section T, an AC-CSRF-09 update): the admin student directory - three read-only GET routes,
  // GET /admin/students, /admin/students/:id and /admin/students/:id/memberships (admin session required, no write).
  // Sprint 4.5 P2-C (04 section T already lists it): the read-only admin audit log GET /admin/audit-log.
  // Sprint 5 quizzes contract §10 (another documented S-3 extension): the teacher's owner-scoped GET /teacher/groups/:id/quizzes,
  // /teacher/quizzes/:id, /attempts and /attempts/:attemptId, and the student's own GET /student/quizzes (list), /:id, /:id/attempt
  // and /:id/result — all read-only, session and role required, answers served only to their owner.
  // Sprint 6 contract section 10 (another documented S-3 extension): the teacher's owner-scoped read routes of assignments, their
  // submissions (list, detail, the student's PDF) and the private Q&A inbox/thread, and the student's own GET /student/assignments
  // (list, /:id, /:id/submission/file) and GET /student/qa/threads (list, /:id) - twelve read-only routes, session and role required,
  // every record served only to its owner.
  // Sprint 7 contract section 7: announcements and notifications read routes (teacher group announcements, announcement detail,
  // student announcements list and detail, the teacher notifications list and unread count, and the student's own
  // GET /student/notifications (/, /unread-count) router).
  const ALLOWED_GET_ROUTES = [
    "2:/",
    "2:/",
    "2:/",
    "2:/",
    "2:/:id",
    "2:/:id",
    "2:/:id/attempt",
    "2:/:id/result",
    "2:/:id/submission/file",
    "2:/announcements/:id",
    "2:/announcements/:id",
    "2:/assignments/:id",
    "2:/assignments/:id/submissions",
    "2:/assignments/:id/submissions/:submissionId",
    "2:/assignments/:id/submissions/:submissionId/file",
    "2:/attachments/:id/file",
    "2:/attachments/:id/file",
    "2:/audit-log",
    "2:/groups",
    "2:/groups/:id",
    "2:/groups/:id/announcements",
    "2:/groups/:id/announcements",
    "2:/groups/:id/assignments",
    "2:/groups/:id/lessons",
    "2:/groups/:id/lessons",
    "2:/groups/:id/memberships",
    "2:/groups/:id/qa/threads",
    "2:/groups/:id/quizzes",
    "2:/lessons/:id",
    "2:/lessons/:id",
    "2:/me",
    "2:/memberships",
    "2:/notifications",
    "2:/notifications/unread-count",
    "2:/qa/threads/:id",
    "2:/quizzes/:id",
    "2:/quizzes/:id/attempts",
    "2:/quizzes/:id/attempts/:attemptId",
    "2:/student/registration-status",
    "2:/students",
    "2:/students/:id",
    "2:/students/:id/memberships",
    "2:/teachers",
    "2:/teachers/:id",
    "2:/threads",
    "2:/threads/:id",
    "2:/unread-count",
  ];

  it("registers no GET/HEAD route beyond the allow-list", () => {
    const stack = (app as unknown as { router: { stack: Layer[] } }).router.stack;
    expect(collectGetRoutes(stack)).toEqual(ALLOWED_GET_ROUTES);
  });
});
