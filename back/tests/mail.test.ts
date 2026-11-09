import { afterEach, describe, expect, it, vi } from "vitest";

import {
  buildVerificationUrl,
  createMailService,
  DevelopmentMailService,
  InMemoryMailService,
  MailNotConfiguredError,
  UnconfiguredMailService,
} from "../src/modules/mail/index.js";
import { logger } from "../src/utils/logger.js";

const TOKEN = "q3R9mB0nT1vYk7d2Fz4sXw8uLpHcAe6JgN5oIiMtVbE";
const message = (url = buildVerificationUrl("http://localhost:3000", TOKEN)) => ({
  to: "ahmed@example.com",
  fullName: "Ahmed Mahmoud Ali",
  verificationUrl: url,
});

/** Every channel a stray log line could leave through. */
const spyOnEverything = () => [
  vi.spyOn(logger, "info").mockImplementation(() => undefined),
  vi.spyOn(logger, "warn").mockImplementation(() => undefined),
  vi.spyOn(logger, "error").mockImplementation(() => undefined),
  vi.spyOn(console, "log").mockImplementation(() => undefined),
  vi.spyOn(console, "info").mockImplementation(() => undefined),
  vi.spyOn(console, "warn").mockImplementation(() => undefined),
  vi.spyOn(console, "error").mockImplementation(() => undefined),
];

afterEach(() => vi.restoreAllMocks());

describe("buildVerificationUrl (assumption A-8)", () => {
  it("builds {FRONTEND_URL}/verify-email?token=<token>", () => {
    expect(buildVerificationUrl("http://localhost:3000", TOKEN)).toBe(
      `http://localhost:3000/verify-email?token=${TOKEN}`,
    );
  });

  it("tolerates a trailing slash or a path on the base URL", () => {
    expect(buildVerificationUrl("http://localhost:3000/", TOKEN)).toBe(
      `http://localhost:3000/verify-email?token=${TOKEN}`,
    );
    expect(buildVerificationUrl("http://localhost:3000/some/path", TOKEN)).toBe(
      `http://localhost:3000/verify-email?token=${TOKEN}`,
    );
  });

  it("percent-encodes characters that could change the query", () => {
    const url = buildVerificationUrl("http://localhost:3000", "a&b=c d#e");
    expect(new URL(url).searchParams.get("token")).toBe("a&b=c d#e");
    expect(url).not.toContain("&b=");
  });
});

describe("createMailService picks the stand-in by environment", () => {
  it.each([
    ["development", DevelopmentMailService],
    ["test", InMemoryMailService],
    ["production", UnconfiguredMailService],
  ] as const)("%s", (nodeEnv, expected) => {
    expect(createMailService(nodeEnv)).toBeInstanceOf(expected);
  });

  it("never returns the printing development service in production", () => {
    expect(createMailService("production")).not.toBeInstanceOf(DevelopmentMailService);
  });
});

describe("DevelopmentMailService", () => {
  it("prints the recipient and the link (development only)", async () => {
    const info = vi.spyOn(logger, "info").mockImplementation(() => undefined);

    await new DevelopmentMailService().sendVerificationEmail(message());

    expect(info).toHaveBeenCalledTimes(1);
    expect(String(info.mock.calls[0]?.[0])).toContain(`verify-email?token=${TOKEN}`);
    expect(String(info.mock.calls[0]?.[0])).toContain("ahmed@example.com");
  });
});

describe("UnconfiguredMailService (production until OD-03 is decided)", () => {
  it("rejects with MailNotConfiguredError", async () => {
    await expect(new UnconfiguredMailService().sendVerificationEmail()).rejects.toBeInstanceOf(
      MailNotConfiguredError,
    );
  });

  it("never prints or stores the link, and the error carries no token", async () => {
    const spies = spyOnEverything();
    const service = createMailService("production");

    let error: unknown;
    try {
      await service.sendVerificationEmail(message());
    } catch (caught) {
      error = caught;
    }

    expect(error).toBeInstanceOf(MailNotConfiguredError);
    expect(String(error)).not.toContain(TOKEN);
    for (const spy of spies) expect(JSON.stringify(spy.mock.calls)).not.toContain(TOKEN);
  });
});

describe("InMemoryMailService (AC-REG-01 'handed to the mailer', AC-REG-11, AC-SEC-01)", () => {
  it("records what was handed over and prints nothing", async () => {
    const spies = spyOnEverything();
    const mail = new InMemoryMailService();

    await mail.sendVerificationEmail(message());

    expect(mail.outbox).toEqual([message()]);
    for (const spy of spies) expect(spy).not.toHaveBeenCalled();
  });

  it("can simulate a provider outage and recover", async () => {
    const mail = new InMemoryMailService();
    mail.failWith = new Error("provider down");

    await expect(mail.sendVerificationEmail(message())).rejects.toThrow("provider down");
    expect(mail.outbox).toHaveLength(0);

    mail.clear();
    await mail.sendVerificationEmail(message());
    expect(mail.outbox).toHaveLength(1);
  });
});
