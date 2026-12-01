# AC-LANG-05 — Backend localization exception for in-app notification messages

| | |
| --- | --- |
| **Status** | Owner-authorized (2026-12-01, `ALNAJAH-POST-S7-LOCALIZATION-AND-READINESS`) |
| **Changes a contract?** | No. No contract file is edited. |
| **Exception** | exactly one file: `back/src/modules/notifications/notification-messages.ar.ts` |

## 1. The rule

Sprint 1 auth contract (unchanged):

- §8.12 **AC-LANG-05 English identifiers:** "API paths, JSON fields, enum values, error and field codes and TypeScript names contain no Arabic (a scan over `back/src` and `front/src/**/types.ts`); Arabic appears only in message catalogues, templates and UI."
- §12 **L-6:** in-app notifications are Arabic. **L-8:** identifiers stay English.

The contract therefore allows a message catalogue. The narrower rule "backend Arabic only under `src/modules/mail/`" was the form of the **test**, written when mail held the only backend messages.

## 2. What happened

Sprint 7 composes notification text on the server. It was first written as `\uXXXX` escapes, which the literal-character scan did not see: the text satisfied the test without being readable or governed.

## 3. The decision

1. The nine messages live in `notification-messages.ar.ts` as readable Arabic templates. Identifiers, logic and data access stay out of that file; the stored titles and bodies are unchanged.
2. The test names that one file. No folder, pattern or filename suffix is allowed. The mail directory is allowed as before.
3. The scan now also treats `\u06XX` and `\u{6XX}` escapes as Arabic, so the same bypass fails the build.

## 4. Enforcement

| File | What it proves |
| --- | --- |
| `tests/helpers/arabic-source-guard.ts` | the allow-list (mail directory + the exact file) and the scan |
| `tests/sprint1-acceptance-gaps.test.ts` | the real tree passes; the list is exactly one existing file; planted Arabic is rejected (literal, escaped, same name elsewhere, look-alike names and folders) |
| `tests/notification-messages.test.ts` | the nine stored payloads are pinned; the catalogue is complete, readable and import-free; the Q&A messages take the group name only |

## 5. Limits

The scan covers U+0600–U+06FF, as before: not the Arabic Supplement or Presentation Forms blocks, and not characters built at run time from numeric code points. It reads `.ts` and `.tsx` files under `back/src`.

## 6. Adding another file

Requires an owner decision, an entry in `ARABIC_EXCEPTION_FILES`, the matching test expectation and a row here.
