/**
 * Reads a secret from an interactive terminal WITHOUT echoing it (contract §2.8: "a non-echoing prompt").
 * No dependency: the terminal is put in raw mode, so the operating system does not echo, and this code writes
 * nothing for the keys it receives — not the characters, not a mask, not their number.
 *
 * Refuses when the input is not a terminal (a pipe or a file could carry the secret somewhere it is logged).
 * Enter finishes, Backspace deletes, Ctrl+C / Ctrl+D abort. Raw mode is always restored.
 */

export interface SecretInput {
  isTTY?: boolean;
  setRawMode?: (mode: boolean) => unknown;
  on(event: "data", listener: (chunk: Buffer | string) => void): unknown;
  removeListener(event: "data", listener: (chunk: Buffer | string) => void): unknown;
  resume(): unknown;
  pause(): unknown;
  setEncoding?: (encoding: BufferEncoding) => unknown;
}

export interface SecretOutput {
  write(text: string): unknown;
}

export class HiddenInputUnavailable extends Error {
  constructor(message: string) {
    super(message);
    this.name = "HiddenInputUnavailable";
  }
}

export class HiddenInputAborted extends Error {
  constructor() {
    super("Input was cancelled");
    this.name = "HiddenInputAborted";
  }
}

const MAX_LENGTH = 1024; // far above the 128-character policy; stops a runaway paste

export function readHidden(prompt: string, input: SecretInput, output: SecretOutput): Promise<string> {
  if (!input.isTTY || typeof input.setRawMode !== "function") {
    return Promise.reject(new HiddenInputUnavailable("A password can only be typed at an interactive terminal (stdin is not a TTY)."));
  }
  const setRaw = input.setRawMode.bind(input);
  return new Promise<string>((resolve, reject) => {
    let value = "";
    const finish = (error: Error | null) => {
      input.removeListener("data", onData);
      try {
        setRaw(false);
      } catch {
        /* the terminal is gone: nothing to restore */
      }
      input.pause();
      output.write("\n");
      if (error) reject(error);
      else resolve(value);
    };
    const onData = (chunk: Buffer | string) => {
      const text = typeof chunk === "string" ? chunk : chunk.toString("utf8");
      for (const char of text) {
        if (char === "\r" || char === "\n") return finish(null);
        if (char === "\u0003" || char === "\u0004") return finish(new HiddenInputAborted());
        if (char === "\u0008" || char === "\u007f") {
          value = Array.from(value).slice(0, -1).join("");
          continue;
        }
        if (char === "\u001b") continue; // escape sequences (arrow keys…) are ignored
        if (char < " ") continue; // other control characters are never part of a password
        if (value.length >= MAX_LENGTH) return finish(new HiddenInputAborted());
        value += char;
      }
    };
    try {
      setRaw(true);
    } catch {
      reject(new HiddenInputUnavailable("The terminal cannot hide the input (raw mode is unavailable)."));
      return;
    }
    output.write(prompt);
    input.setEncoding?.("utf8");
    input.on("data", onData);
    input.resume();
  });
}

/** Reads a visible line from a terminal (used for the typed database-name confirmation, which is not a secret). */
export function readLine(prompt: string, input: SecretInput, output: SecretOutput): Promise<string> {
  if (!input.isTTY) return Promise.reject(new HiddenInputUnavailable("Confirmation must be typed at an interactive terminal."));
  return new Promise<string>((resolve) => {
    let value = "";
    const onData = (chunk: Buffer | string) => {
      const text = typeof chunk === "string" ? chunk : chunk.toString("utf8");
      for (const char of text) {
        if (char === "\r" || char === "\n") {
          input.removeListener("data", onData);
          input.pause();
          return resolve(value.trim());
        }
        value += char;
      }
    };
    output.write(prompt);
    input.setEncoding?.("utf8");
    input.on("data", onData);
    input.resume();
  });
}
