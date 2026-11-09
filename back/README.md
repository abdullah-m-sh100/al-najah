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

## Environment configuration

Configured in `.env` (never committed). Validated with Zod at startup; the server refuses
to start with a clear message (variable names only, never values) if something is missing or invalid.

| Variable       | Default (`.env.example`)                      | Description                                           |
| -------------- | --------------------------------------------- | ----------------------------------------------------- |
| `PORT`         | `4000`                                        | HTTP port                                             |
| `NODE_ENV`     | `development`                                 | `development`, `production` or `test`                 |
| `MONGODB_URI`  | `mongodb://127.0.0.1:27017/alnajah_dev`       | **Local development** database connection string      |
| `FRONTEND_URL` | `http://localhost:3000`                       | The one origin allowed by CORS (credentials enabled)  |

Tests do not read `.env`; `vitest.config.ts` injects fixed non-secret values.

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

## Project structure

```
back/
├── src/
│   ├── config/
│   │   ├── env.ts            # Zod-validated environment
│   │   └── database.ts       # Reusable Mongoose connect / disconnect
│   ├── modules/              # One folder per feature (health for now)
│   │   ├── health/
│   │   └── index.ts          # Mounts feature routers under /api/v1
│   ├── middlewares/          # error-handler, not-found
│   ├── utils/                # api-response, app-error, logger
│   ├── types/
│   ├── app.ts                # createApp(): Express (no listen, testable)
│   └── server.ts             # Entry point: listen, DB connect, graceful shutdown
├── tests/
├── tsconfig.json             # Typecheck (src + tests)
└── tsconfig.build.json       # Build (src only → dist/)
```

New features go in `src/modules/<feature>/` (routes, controller, service, schema/model) and are registered in `src/modules/index.ts`.
Throw `AppError` for expected client errors; everything else becomes a generic 500.
