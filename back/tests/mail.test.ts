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

describe("DevelopmentMailService (T-14: nothing secret is ever printed)", () => {
  it("logs a masked recipient only — never the link, the token or the full address", async () => {
    const spies = spyOnEverything();
    const info = spies[0] as ReturnType<typeof vi.spyOn>;

    await new DevelopmentMailService().sendVerificationEmail(message());

    expect(info).toHaveBeenCalledTimes(1);
    const line = String(info.mock.calls[0]?.[0]);
    expect(line).toContain("a***@example.com");
    for (const spy of spies) {
      const everything = JSON.stringify(spy.mock.calls);
      expect(everything).not.toContain(TOKEN);
      expect(everything).not.toContain("verify-email");
      expect(everything).not.toContain("ahmed@example.com");
      expect(everything).not.toContain("Ahmed");
    }
  });

  it("still renders the message, so a broken template or link fails in development too", async () => {
    await expect(new DevelopmentMailService().sendVerificationEmail(message("javascript:alert(1)"))).rejects.toThrow(/http or https/);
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
