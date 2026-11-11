/**
 * Environment isolation for tests that start a child process with an explicit configuration.
 *
 * A developer's local `.env` may legitimately enable local-only aids (the development mail outbox). Those values must
 * never decide the outcome of a test that configures a child process itself, e.g. one that runs under
 * NODE_ENV=production, where such aids are (correctly) refused by the configuration.
 */

/** Variables a local `.env` may set for development that no explicitly configured child process may inherit. */
export const LOCAL_ONLY_VARIABLES = ["MAIL_LOCAL_OUTBOX"] as const;

/**
 * The current environment without the local-only variables, plus `overrides`. An override is applied last, so a test
 * that wants such a variable (to prove the production guard, for instance) must set it explicitly.
 */
export function isolatedChildEnv(overrides: Record<string, string | undefined> = {}): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env };
  for (const name of LOCAL_ONLY_VARIABLES) delete env[name];
  for (const [name, value] of Object.entries(overrides)) {
    if (value === undefined) delete env[name];
    else env[name] = value;
  }
  return env;
}
