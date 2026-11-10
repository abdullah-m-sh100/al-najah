# Al Najah API (`alnajah-api`)

Backend for **منصة النجاح** — Node.js, Express 5, TypeScript (strict, ES modules), MongoDB (Mongoose), Zod.

> Status: **BE-01 — foundation only.** No authentication, users, or business features yet.

## Requirements

- Node.js **20+** (developed on 24)
- npm
- MongoDB (local) — only needed once features use the database. `GET /api/v1/health` works without it.

## Installation

```bash
cd back
npm install
cp .env.example .env     # Windows PowerShell: Copy-Item .env.example .env
```

## Commands

| Command             | Description                                                |
| ------------------- | ---------------------------------------------------------- |
| `npm run dev`       | Start with auto-reload (`tsx watch`)                       |
| `npm run build`     | Compile TypeScript to `dist/`                              |
| `npm start`         | Run the compiled server (`node dist/server.js`)            |
| `npm run typecheck` | Type-check `src/` and `tests/` without emitting            |
| `npm test`          | Run the Vitest + Supertest suite once                      |
| `npm run test:watch`| Run tests in watch mode                                    |
| `npm run db:inspect-users` | **Read-only** inspection of the `users` collection of the database in `MONGODB_URI` (add `-- --json` for JSON). Prints counts, index definitions, field names and BSON types — never document values or credentials |

## Environment configuration

Configured in `.env` (never committed). Validated with Zod at startup; the server refuses
to start with a clear message (variable names only, never values) if something is missing or invalid.

| Variable       | Default (`.env.example`)                      | Description                                           |
| -------------- | --------------------------------------------- | ----------------------------------------------------- |
| `PORT`         | `4000`                                        | HTTP port                                             |
| `NODE_ENV`     | `development`                                 | `development`, `production` or `test`                 |
| `MONGODB_URI`  | `mongodb://127.0.0.1:27017/alnajah_dev`       | **Local development** database connection string      |
| `FRONTEND_URL` | `http://localhost:3000`                       | The one origin allowed by CORS (credentials enabled)  |
| `SESSION_COOKIE_NAME` | `alnajah_sid`                          | Session cookie name (A–Z a–z 0–9 `_` `-`, ≤ 64). Suggested in production: `__Host-alnajah_sid` |
| `SESSION_IDLE_TTL_DAYS` | `7`                                  | Idle session lifetime in days (1–365); must not exceed the absolute lifetime |
| `SESSION_ABSOLUTE_TTL_DAYS` | `30`                             | Absolute session lifetime in days (1–365) |
| `EMAIL_VERIFICATION_TTL_HOURS` | `24`                          | Verification-link lifetime in hours (1–168) |
| `UNVERIFIED_ACCOUNT_TTL_HOURS` | `72`                          | How long a never-verified account may exist before it is removed (24–720); must not be less than `EMAIL_VERIFICATION_TTL_HOURS` |
| `TRUST_PROXY`  | *(unset)*                                     | Leave **unset** when the API is reached directly. `loopback` (a proxy on the same machine) or a whole number of trusted proxy hops (must equal the real number of proxies). `true`, `*`, address lists and anything else are **refused** at start-up. Blank = unset |

The authentication variables are optional (defaults shown) and only prepare Sprint 1. Two rules are enforced at start-up (the error names the variable, never its value):

- A `SESSION_COOKIE_NAME` starting with `__Host-` (case-insensitive) is accepted **only** when `NODE_ENV=production`, because browsers refuse such a cookie unless it is `Secure`, and `Secure` is only set in production.
- `TRUST_PROXY` decides where the client IP used by the rate limits comes from. Unset, `X-Forwarded-For` is ignored, so clients cannot choose their own rate-limit bucket. In production the server logs a warning when it is unset, because behind a reverse proxy every client would then share one bucket. What value production needs depends on how production is fronted, which has not been decided (contract OD-04).

Tests do not read `.env`; `vitest.config.ts` injects fixed non-secret values. **Tests refuse to run** unless
`MONGODB_URI` names a database ending in `_test` (`tests/setup.ts`); database tests use the local `alnajah_test` and are
reported as skipped if no MongoDB answers. Test files run one at a time (`fileParallelism: false`) because they share that one
database. Tests never read `.env` and never contact `alnajah_dev`.

## MongoDB setup (local development)

Use a **local** database for development. Never point `MONGODB_URI` at production.

- **Windows / macOS / Linux installer:** install MongoDB Community Server from
  <https://www.mongodb.com/try/download/community>, make sure the service is running
  (default port `27017`), and keep the default URI from `.env.example`.
- **Authentication enabled?** Create a dev user and use
  `mongodb://<username>:<password>@127.0.0.1:27017/alnajah_dev?authSource=admin`.
  Credentials are masked in logs.
- **Atlas (optional):** a free *development* cluster also works; use its `mongodb+srv://` string.

Startup behavior:

- The HTTP server starts first, then connects to MongoDB.
- If MongoDB is unreachable: **development** logs the error and keeps running; **production** logs the error and exits with code 1.

## API

Base path: `/api/v1`

### Response format

```jsonc
// success
{ "success": true, "data": {}, "message": "Success" }

// error
{ "success": false, "error": { "code": "INTERNAL_SERVER_ERROR", "message": "An unexpected error occurred" } }
```

Errors may include `error.details` (e.g. the list of validation issues for `VALIDATION_ERROR`).
Unexpected errors are logged on the server and always returned as a generic 500: internal messages and stack traces are never sent to clients.

Error codes so far: `NOT_FOUND` (404), `INVALID_JSON` (400), `VALIDATION_ERROR` (400), `PAYLOAD_TOO_LARGE` (413), `INTERNAL_SERVER_ERROR` (500).

### `GET /api/v1/health`

Liveness check, independent of MongoDB.

```bash
curl http://localhost:4000/api/v1/health
```

```json
{
  "success": true,
  "data": { "status": "ok", "service": "alnajah-api" },
  "message": "Success"
}
```

Any unknown route returns a JSON `404` with code `NOT_FOUND`.

## CORS

Only `FRONTEND_URL` is allowed, with `credentials: true` so cookies can be used later. Other origins receive no CORS headers.
Allowed request header: `Content-Type`; `Retry-After` is exposed to the browser; preflight results are cached for 600 s.
Open the Frontend through `http://localhost:3000` (not `127.0.0.1`: that is a different origin and is rejected).

## Authentication foundation (Sprint 1 — in progress)

The Sprint 1 contract is [`docs/contracts/sprint1-auth-contract.md`](docs/contracts/sprint1-auth-contract.md)
(Draft v0.2, awaiting sign-off). Progress, results, blocked tasks and contract clarifications are tracked in
[`docs/sprint1-implementation-status.md`](docs/sprint1-implementation-status.md).

**No authentication endpoint exists yet.** What is in place, ahead of the endpoints:

- **Validation codes.** Validation failures return `details: [{ path, code, message }]` with stable codes
  (`required`, `too_short`, `invalid_email`, …); controllers must validate with `parseBody(schema, body)` from `src/utils/validation.ts`.
- **CSRF guards** (`src/middlewares/security.ts`). Any unsafe method (`POST/PUT/PATCH/DELETE`) is checked against
  `Origin`/`Referer` → `403 ORIGIN_NOT_ALLOWED`. Under `/api/v1/auth` writes must also be `Content-Type: application/json`
  (`415`) and every response carries `Cache-Control: no-store`.
- **Body limit.** `/api/v1/auth/*` accepts at most 16 KB of JSON; everything else keeps 1 MB (`src/middlewares/body-parsers.ts`).
- **Rate limits** (`src/middlewares/rate-limit.ts`): in-memory, per IP, `429 RATE_LIMITED` with `Retry-After` and
  `details.retryAfterSeconds`. They reset on restart and are not shared between instances.
  Behind a reverse proxy, configure Express `trust proxy`, otherwise every client shares one bucket.
- **Cookie helper** (`src/utils/cookies.ts`): strict reading and `Max-Age`-correct set/clear of the session cookie. No dependency.
- **Mail** (`src/modules/mail/`): interface plus a development stub that prints the link **only outside production**.
  No email provider is configured, so production cannot send mail yet.

Guard order for an unsafe request: origin check → JSON content type (auth paths) → rate limit → body parsing → handler.

## Project structure

```
back/
├── src/
│   ├── config/
│   │   ├── env.ts            # Zod-validated environment
│   │   └── database.ts       # Reusable Mongoose connect / disconnect
│   ├── modules/              # One folder per feature
│   │   ├── health/
│   │   ├── mail/             # MailService interface + dev/test/unconfigured stand-ins
│   │   └── index.ts          # Mounts feature routers under /api/v1
│   ├── maintenance/          # read-only database inspection (db:inspect-users); no write path exists
│   ├── middlewares/          # error-handler, not-found, security, body-parsers, rate-limit
│   ├── utils/                # api-response, app-error, logger, validation, cookies
│   ├── types/
│   ├── app.ts                # createApp(): Express (no listen, testable)
│   └── server.ts             # Entry point: listen, DB connect, graceful shutdown
├── docs/
│   ├── contracts/            # sprint1-auth-contract.md (source of truth for Sprint 1)
│   └── sprint1-implementation-status.md
├── tests/                    # *.test.ts, setup.ts (test-database guard), helpers/
├── tsconfig.json             # Typecheck (src + tests)
└── tsconfig.build.json       # Build (src only → dist/)
```

New features go in `src/modules/<feature>/` (routes, controller, service, schema/model) and are registered in `src/modules/index.ts`.
Throw `AppError` for expected client errors; everything else becomes a generic 500.
