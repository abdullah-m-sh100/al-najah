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

const envSchema = z.object({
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
});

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
