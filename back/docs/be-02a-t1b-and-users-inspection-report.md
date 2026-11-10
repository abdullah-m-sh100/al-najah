# BE-02A — T-1b implementation and read-only inspection of `alnajah_dev.users`

| | |
| --- | --- |
| **Task** | Sprint 1 — BE-02A: implement T-1b and inspect the existing data (T-5a) |
| **Date** | 2026-11-09 |
| **Contract** | `contracts/sprint1-auth-contract.md` v0.3 — followed as written; **not edited** |
| **Branch** | `development` (base `6f237d7`). Nothing is committed, merged or pushed |
| **Inspection verdict** | **READY** — `alnajah_dev.users` exists and is **empty**; nothing conflicts with the v0.3 `users` model |
| **T-5** | **Not started.** It needs the owner's explicit approval (§9) |

## 1. T-1b — implementation

T-1b is "more environment variables: `TRUST_PROXY` (§2.14.3), `UNVERIFIED_ACCOUNT_TTL_HOURS` (A-12: integer 24–720, ≥ verification-token lifetime), and refusing a `__Host-` cookie name outside production (§2.4)", verified by env tests and AC-RL-05.

| Requirement | Implementation |
| --- | --- |
| `UNVERIFIED_ACCOUNT_TTL_HOURS` | Integer 24–720, default **72**. Refused when smaller than `EMAIL_VERIFICATION_TTL_HOURS`. Because that variable may be set up to 168 h, the default 72 h is itself refused when `EMAIL_VERIFICATION_TTL_HOURS` is above 72 and this one is not raised: an account must never expire before its verification link. |
| `TRUST_PROXY` | **Unset by default** (blank counts as unset). Accepts `loopback` or a whole number of trusted proxy hops (1 or more). Refuses `true`, `false`, `*`, `0`, negative, decimal, padded or exponent numbers, `LOOPBACK`, addresses, CIDR ranges, lists and anything else. Resolved to `"loopback" \| number \| undefined` in `Env`. |
| Applying it | `configureTrustProxy(app, env.TRUST_PROXY)` in `createApp()`: unset → Express `trust proxy = false`, so `X-Forwarded-For` is ignored and `req.ip` is the socket address (a client cannot choose its own rate-limit bucket). |
| `__Host-` cookie names | `SESSION_COOKIE_NAME` starting with `__Host-` is refused unless `NODE_ENV=production`. The check is **case-insensitive**, because browsers treat the prefix that way. |
| Production explicit | The server always logs the proxy setting at start-up and, **only in production with `TRUST_PROXY` unset**, logs a warning that behind a reverse proxy every client would share one rate-limit bucket. No value is assumed for production. |
| Safe validation | Every error names the variable, never its value (tested with marker strings, including for `TRUST_PROXY`). Nothing is logged that contains a secret or a credential. |
| Defaults | Development defaults are safe: no proxy trusted, no `__Host-` name, 72 h. `.env.example` documents all three (`TRUST_PROXY` is a commented line, because the correct default is "unset"). |

Notes for the owner (details in the contract are silent; nothing in the contract was changed):

- A **blank** `TRUST_PROXY=` is treated as unset. It is the safest reading and avoids a failure when a template line is copied empty.
- The number of hops is **not capped**, as the contract says "a positive integer". A number larger than the real count of proxies lets a client-supplied `X-Forwarded-For` entry become `req.ip`; the README and `.env.example` say it must equal the real number.
- `trust proxy` semantics were verified against Express's own compiled trust function, not assumed: `loopback` trusts `127.0.0.0/8`, `::1` and `::ffff:127.0.0.1` and no other address; *N* hops trusts exactly the first *N* hops.

### Files changed (T-1b)

| File | Change |
| --- | --- |
| `src/config/env.ts` | the two variables, three refinements, the `TrustProxySetting` type |
| `src/config/trust-proxy.ts` | **new** — `configureTrustProxy`, `describeTrustProxy`, `trustProxyWarning` |
| `src/app.ts` | calls `configureTrustProxy` |
| `src/server.ts` | start-up log line and production warning |
| `.env.example`, `README.md` | documentation of the new variables and rules |
| `tests/config.test.ts` | updated one T-1 test (it accepted a `__Host-` name in development, which T-1b now forbids) and added the T-1b cases |
| `tests/trust-proxy.test.ts` | **new** — AC-RL-05 behaviour with real requests |

## 2. T-5a — what was built

The contract bundles two things in T-5a: the read-only inspection and `db:ensure-indexes`. This task asked for the inspection only, and rule R-DB4 says index creation runs **after the owner has reviewed this report**, so:

- **Built:** the read-only inspection tool and its tests.
- **Not built (deliberately):** `db:ensure-indexes`. It needs the index specifications of T-5 and must not run before the review below. It remains in T-5a's scope for the next step.

### Safety design of the inspection

| Property | How it is enforced |
| --- | --- |
| Cannot write | The tool talks to the database only through `InspectableDb` (`src/maintenance/readonly-db.ts`), an interface with six read methods and no way to insert, update, delete, create or remove. |
| Aggregations are restricted | `aggregate` accepts only the stages `$match $limit $project $group $unwind $count $sort $addFields` and rejects `$out`, `$merge`, `$function`, `$accumulator` and `$where` anywhere in a pipeline (tested). |
| Values never leave the server | The field census and every count are computed by MongoDB (`$objectToArray` + `$type`, `countDocuments`, `$group`). Document values are never transferred to this process, so nothing printed can contain one. |
| Only counts and names are printed | Collection, index and field names, BSON type names, counts. Partial-index filters are printed with every literal replaced by `<value>`. Validators are reduced to field names. `role` and `status` are reported as "count per allowed value + count of anything else". `schemaVersion` is reported only for numeric values. |
| No credentials | The command prints the database name first and, on errors, a redacted URI (`mongodb://***:***@…`). |
| No side effects on connect | `autoIndex: false`, `autoCreate: false`, no models exist. |
| `.env` cannot hijack tests | The command reads `.env` quietly and honours `DOTENV_CONFIG_PATH`; the tests point it at a non-existent file. |
| Bounded work | Sample of at most 20 documents (first 20 in natural order); whole-collection checks skipped above 100 000 documents; every command has a 30 s time limit. |

Command: `npm run db:inspect-users` (text) or `npm run db:inspect-users -- --json`. It prints a verdict (`READY`, `REVIEW_REQUIRED`, `BLOCKED`) from its findings.

Checks it performs: collection existence, type (view / capped), validator, collation; document count; every index and its compatibility with the three required indexes of §6.1 (name, keys, `unique`, `sparse`, TTL, collation, partial filter); a field census with BSON types against the contract's field table; legacy-data presence and `schemaVersion` metadata; email problems (missing, non-string, upper-case, duplicates, case-only duplicates); role/status values outside the allowed sets; and whether `teacherProfiles`, `teacherprofiles` or `sessions` already exist.

### Files added (T-5a)

`src/maintenance/{readonly-db,users-inspection,users-schema-spec,inspect-users}.ts`, `src/utils/redact-uri.ts` (the redaction helper moved out of `database.ts`, which re-exports it), a `db:inspect-users` script in `package.json` (no dependency change), `tests/users-inspection.test.ts`, `tests/db-safety.test.ts`, and `fileParallelism: false` in `vitest.config.ts`.

## 3. Existing `users` collection status

Inspection run on 2026-11-09 against `mongodb://127.0.0.1:27017/alnajah_dev` (the URI was given explicitly, without credentials, so the command could not take another one from `.env`; I did not read that file).

| Item | Result |
| --- | --- |
| Server | MongoDB 9.0.4, **standalone** (no replica set) |
| Collections in `alnajah_dev` | **only `users`** |
| `users` exists | **yes** — an ordinary collection (not a view, not capped); options `{}` (no validator, no collation) |
| Origin of the collection | **unknown.** It was not created by this project's code (no model exists and nothing here creates collections); it may have been created by hand or by another tool |
| Related collections (`teacherProfiles`, `teacherprofiles`, `sessions`) | none exists |

## 4. Document count

**0 documents.** Confirmed by three independent measures, because emptiness was not assumed:

| Measure | Value |
| --- | --- |
| `countDocuments({})` (exact) | 0 |
| `estimatedDocumentCount()` (metadata) | 0 |
| First document (`find().limit(1)`) | none |

Consequently the field census, the `schemaVersion` metadata, the email checks and the role/status distribution have nothing to report: **there is no existing field, no BSON type and no `schemaVersion` value to compare**, and no data that the "legacy document" rules of §6.5 would have to protect today.

## 5. Index compatibility

| Existing index | Classification |
| --- | --- |
| `_id_` `[_id:1]` | built-in |

| Required by the contract (§6.1) | Status |
| --- | --- |
| `email_1` `[email:1]`, unique | **missing** — can be created; no conflict |
| `emailVerification.tokenHash_1` `[emailVerification.tokenHash:1]`, unique, partial (`$type: string`) | **missing** — can be created; no conflict |
| `role_1_status_1_createdAt_-1` `[role:1, status:1, createdAt:-1]` | **missing** — can be created; no conflict |

No unsafe index exists: no TTL index (which would delete users), no unique index on another field (which would collide on `null`), no index with a different collation, nothing named like a required index with other options. Creating the three indexes on an empty collection cannot fail on duplicates.

## 6. Schema compatibility

| Aspect | Result |
| --- | --- |
| Existing fields | none (empty collection) → no type mismatch, no unknown legacy field |
| Document validator | none → new users will not be rejected by a schema |
| Default collation | none → `email` uniqueness and lookups behave as the contract assumes |
| `schemaVersion` | no document carries it; the marker is free for the Sprint 1 models |
| Mongoose naming | model `User` → `users` (matches). `TeacherProfile` would default to `teacherprofiles`, not the contract's `teacherProfiles`: the explicit collection name required by §6 must be set (neither spelling exists today) |

Readiness for safe Mongoose model creation: **yes**, subject to §8.

## 7. Migration risks

No data migration is needed: the collection is empty. The remaining risks are about **time** and **process**, not about existing data:

| # | Risk | Mitigation |
| --- | --- | --- |
| R1 | **The result is a snapshot.** Something outside this project (a developer tool, another application) could insert documents or indexes after 2026-11-09 22:06. | Re-run `npm run db:inspect-users` immediately before any index is created; treat anything but `READY` as a stop. |
| R2 | The collection's origin is unknown; it may be intended for something else. | The owner confirms it may be used for the platform's users (§9, condition 1). |
| R3 | Creating the first index changes the collection (the first and only write to `alnajah_dev` in this chain). | Allowed only through the explicit, create-only command of R-DB4 after approval; a local export first is recommended (cheap: the collection is empty). |
| R4 | `autoIndex` left on by a model would build indexes at server start-up without the review. | T-5 must set `autoIndex: false` outside tests (AC-DB-06) and use explicit collection names. |
| R5 | A model with `syncIndexes()` or `autoCreate` would modify the collection implicitly. | Forbidden by R-DB2; guarded by the source-scanning test of AC-DB-04, already in place. |
| R6 | Standalone server: no transactions. | Already the contract's assumption (§2.9); nothing changes. |
| R7 | One accidental, **read-only** inspection reached the database named in `back/.env` during development of the tests (§10). | Fixed; tests can no longer read `.env`. |

## 8. Test results

| Check | Result |
| --- | --- |
| `npm run typecheck` | ✅ clean |
| `npm run build` | ✅ clean (the four `maintenance` modules compile into `dist/`) |
| `npm test` | ✅ **449 passed, 0 failed, 0 skipped** in 14 files (the previous report: 313) |

| File | Tests | File | Tests |
| --- | ---: | --- | ---: |
| `security.test.ts` | 111 | `db-safety.test.ts` *(new)* | 17 |
| `config.test.ts` | 74 | `trust-proxy.test.ts` *(new)* | 15 |
| `users-inspection.test.ts` *(new)* | 52 | `body-limit.test.ts` | 13 |
| `cookies.test.ts` | 42 | `mail.test.ts` | 12 |
| `test-db.test.ts` | 35 | `cors.test.ts` | 9 |
| `rate-limit.test.ts` | 31 | `errors.test.ts` | 7 |
| `validation.test.ts` | 26 | `health.test.ts` | 5 |

Acceptance criteria covered by this task:

| Criterion | State |
| --- | --- |
| AC-RL-05 (`TRUST_PROXY`) | ✅ |
| T-1b env tests | ✅ |
| AC-DB-01 (inspection is read-only; no value in the output) | ✅ snapshots of documents and indexes before and after; seven marker strings never appear in text or JSON |
| AC-DB-02 (conflict detection) | ✅ detection and report; the half "`db:ensure-indexes` aborts without changes" waits for that command |
| AC-DB-03 (safe idempotent index creation) | ⏳ needs `db:ensure-indexes` |
| AC-DB-04 (no destructive calls in `src/`) | ✅ source scan |
| AC-DB-05, AC-DB-06 | ⏳ need the T-5 models |
| AC-DB-07 (ASCII identifiers) | ✅ repository scan |
| AC-DB-08 (test database only) | ✅ existing guard |

The inspection tests ran against the local `alnajah_test` only (guarded by `assertTestDatabase`), with scenarios for: an absent collection, an empty one, legacy documents with conflicting indexes, a TTL index, duplicate and upper-case emails, type mismatches, `schemaVersion` metadata, a validator, the exact required indexes, a sparse unique index, the 20-document sample bound, and an existing related collection. Scenario collections are removed afterwards (verified: none left).

## 9. Recommendation for T-5

**The data side is clear: proceed with T-5 once the owner approves.** The inspection found an empty collection with only `_id_`, no validator or collation, no related collections and no schema or index conflict. T-5 has **not** been started.

Conditions for the approval (all taken from contract §6.5):

1. **Confirm that `alnajah_dev.users` may be used for the platform's users** (its origin is unknown, §3).
2. Re-run `npm run db:inspect-users` right before the first index creation and stop on any verdict other than `READY` (R1).
3. Create the three indexes only with the explicit, create-only `db:ensure-indexes` command — still to be built as the rest of T-5a — never through `autoIndex` or `syncIndexes()` (R4, R5).
4. Build the models with `schemaVersion = 1`, explicit collection names (`users`, `teacherProfiles`, `sessions`) and `autoIndex: false` outside tests.
5. Optional, cheap: take a local export of `alnajah_dev` first.

Suggested order after approval: `db:ensure-indexes` (create-only, with AC-DB-02/03) → T-5 models (AC-DB-05/06, index tests on `alnajah_test`) → T-6.

## 10. Disclosure

- While the CLI tests were being written, one test ran the command **without** `MONGODB_URI` and the command (which reads `.env` by default) found the URI configured in `back/.env`; it then performed one **read-only** inspection of that database. Nothing was written. The output was not displayed or stored, and I did not read `.env`. The cause was fixed in the same task: tests now set `DOTENV_CONFIG_PATH` to a non-existent file, the command honours that variable, and a test asserts that without `MONGODB_URI` the command refuses to run. After the whole suite, `alnajah_dev` was re-checked and is exactly as found.
- The only commands run against `alnajah_dev` were the read-only inspection (text and JSON) and a separate read-only confirmation script (names, counts, first-document existence, index names). No document, index or collection was created, changed or removed.
- Not done, on purpose: no `User`/`Session` model, no authentication route, no dependency installed, no `db:ensure-indexes`, nothing committed or pushed, nothing outside `back/` modified, the contract unchanged.
