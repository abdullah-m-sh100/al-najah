import "dotenv/config";
import { z } from "zod";

const isHttpUrl = (value: string): boolean => {
  try {
    const { protocol } = new URL(value);
    return protocol === "http:" || protocol === "https:";
  } catch {
    return false;
  }
};

const envSchema = z
  .object({
    NODE_ENV: z.enum(["development", "production", "test"]).default("development"),
    PORT: z.coerce.number().int().min(1).max(65535).default(4000),
    MONGODB_URI: z
      .string()
      .trim()
      .regex(/^mongodb(\+srv)?:\/\/.+/, "must start with mongodb:// or mongodb+srv://"),
    // Normalized to a bare origin (no path / trailing slash) so it can be used
    // directly as the CORS allowed origin.
    FRONTEND_URL: z
      .string()
      .trim()
      .refine(isHttpUrl, "must be a valid http(s) URL, e.g. http://localhost:3000")
      .transform((value) => new URL(value).origin),

    // --- Authentication (Sprint 1 contract §2.4, §2.5; defaults are assumption A-1 / A-5) ---
    // Cookie names are RFC 6265 tokens; this stricter alphabet also matches the cookie reader.
    SESSION_COOKIE_NAME: z
      .string()
      .regex(/^[A-Za-z0-9_-]{1,64}$/, "must be 1-64 characters from A-Z a-z 0-9 _ -")
      .default("alnajah_sid"),
    SESSION_IDLE_TTL_DAYS: z.coerce.number().int().min(1).max(365).default(7),
    SESSION_ABSOLUTE_TTL_DAYS: z.coerce.number().int().min(1).max(365).default(30),
    EMAIL_VERIFICATION_TTL_HOURS: z.coerce.number().int().min(1).max(168).default(24),

    // --- T-1b (contract §2.5 A-12, §2.14.3 A-13) ---
    // How long a never-verified account may exist before the sweeper removes it.
    UNVERIFIED_ACCOUNT_TTL_HOURS: z.coerce.number().int().min(24).max(720).default(72),
    // Local-only manual testing of verification emails (contract v0.4). Off by default. When "true" the development
    // mail stand-in writes each email to a git-ignored folder instead of only logging a masked line. It can never be
    // on in production (see the refinement below) and has no HTTP exposure.
    MAIL_LOCAL_OUTBOX: z
      .enum(["true", "false"], { error: 'must be "true" or "false"' })
      .default("false")
      .transform((value) => value === "true"),
    // Sprint 3 contract §P.2: ADULT student self-registration. Off by default and fail closed: only "true" opens it, any
    // value other than "true"/"false" stops the API at start-up, and "true" is refused with NODE_ENV=production (age
    // assurance and legal review are release blockers). Minor registration has no switch at all: it is closed in code.
    STUDENT_REGISTRATION_ENABLED: z
      .enum(["true", "false"], { error: 'must be "true" or "false"' })
      .default("false")
      .transform((value) => value === "true"),
    // Unset (or blank) = the API is not behind a proxy. Only `loopback` or a whole number of
    // trusted proxy hops is accepted: `true`, `*`, address lists and anything else would let a
    // client forge its IP and walk around the IP rate limits. The error never echoes the value.
    TRUST_PROXY: z
      .string()
      .trim()
      .optional()
      .transform((value, ctx): TrustProxySetting | undefined => {
        if (value === undefined || value === "") return undefined;
        if (value === "loopback") return "loopback";
        if (/^[1-9][0-9]*$/.test(value) && Number.isSafeInteger(Number(value))) return Number(value);
        ctx.addIssue({
          code: "custom",
          message: 'must be unset, "loopback", or a whole number of trusted proxy hops (1 or more)',
        });
        return z.NEVER;
      }),
  })
  .refine((value) => value.SESSION_IDLE_TTL_DAYS <= value.SESSION_ABSOLUTE_TTL_DAYS, {
    path: ["SESSION_IDLE_TTL_DAYS"],
    message: "must not be greater than SESSION_ABSOLUTE_TTL_DAYS",
  })
  .refine((value) => value.UNVERIFIED_ACCOUNT_TTL_HOURS >= value.EMAIL_VERIFICATION_TTL_HOURS, {
    path: ["UNVERIFIED_ACCOUNT_TTL_HOURS"],
    message: "must not be less than EMAIL_VERIFICATION_TTL_HOURS",
  })
  // A mail outbox holds verification links: it must not exist where real users are.
  .refine((value) => !(value.NODE_ENV === "production" && value.MAIL_LOCAL_OUTBOX), {
    path: ["MAIL_LOCAL_OUTBOX"],
    message: "is a local development aid and is not allowed when NODE_ENV=production",
  })
  // Student self-registration is a local/test capability until a release decision exists (contract §P.2).
  .refine((value) => !(value.NODE_ENV === "production" && value.STUDENT_REGISTRATION_ENABLED), {
    path: ["STUDENT_REGISTRATION_ENABLED"],
    message: "cannot be enabled when NODE_ENV=production (age assurance and legal review are pending)",
  })
  // The `__Host-` prefix makes a browser refuse the cookie unless it is `Secure`, and `Secure` is only
  // set in production (plain http://localhost in development). Prefixes are case-insensitive.
  .refine(
    (value) => value.NODE_ENV === "production" || !/^__host-/i.test(value.SESSION_COOKIE_NAME),
    {
      path: ["SESSION_COOKIE_NAME"],
      message: 'names starting with "__Host-" require a Secure cookie and are only allowed when NODE_ENV=production',
    },
  );

/** What `TRUST_PROXY` resolves to: Express's `loopback` keyword or a number of trusted hops. */
export type TrustProxySetting = "loopback" | number;

export type Env = z.infer<typeof envSchema>;

/**
 * Validates a raw environment object. On failure it throws an error that names
 * the offending variables but never prints their values (they may be secrets).
 */
export function parseEnv(source: NodeJS.ProcessEnv): Env {
  const result = envSchema.safeParse(source);
  if (!result.success) {
    const problems = result.error.issues
      .map((issue) => `  - ${issue.path.join(".") || "(root)"}: ${issue.message}`)
      .join("\n");
    throw new Error(
      `Invalid environment configuration:\n${problems}\n` +
        "Copy .env.example to .env and fill in the missing values.",
    );
  }
  return result.data;
}

export const env: Env = parseEnv(process.env);
