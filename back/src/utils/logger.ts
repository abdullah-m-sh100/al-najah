/**
 * Minimal logger. Silent under tests to keep test output readable.
 * Replace with a structured logger (e.g. pino) when needed.
 */
const silent = process.env.NODE_ENV === "test";

const stamp = (): string => new Date().toISOString();

export const logger = {
  info: (message: string): void => {
    if (!silent) console.log(`[${stamp()}] INFO  ${message}`);
  },
  warn: (message: string): void => {
    if (!silent) console.warn(`[${stamp()}] WARN  ${message}`);
  },
  error: (message: string, error?: unknown): void => {
    if (silent) return;
    console.error(`[${stamp()}] ERROR ${message}`);
    if (error instanceof Error && error.stack) console.error(error.stack);
  },
};
