import { createHash, randomBytes } from "node:crypto";
import { createReadStream, type ReadStream } from "node:fs";
import { lstat, mkdir, open, readdir, rename, rm, stat } from "node:fs/promises";
import { join, resolve, sep } from "node:path";
import type { Readable } from "node:stream";

import { STORAGE_KEY_PATTERN } from "./content.constants.js";

/**
 * Private PDF storage on the local filesystem (contract §8), behind an interface so an object store can replace it
 * later without touching the API.
 *
 * Layout: `<root>/tmp/<key>.part` (an upload in progress, never served) and `<root>/pdf/<key>` (finalised files).
 * `root` comes from `CONTENT_STORAGE_DIR` (default `back/.local-storage`, git-ignored, never inside a static folder).
 * The ONLY thing ever joined to a path is a 32-hex random key, checked again here; the resolved path must stay inside
 * the root, and the root folders must be real directories (not symbolic links). Files are created exclusively
 * (`wx`, 0600) and finalised by fsync + rename (atomic on one filesystem), so a reader never sees a partial file.
 */

export interface StoredFileInfo {
  sizeBytes: number;
  sha256: string;
}

export type UploadRejection = "too_large" | "invalid_pdf" | "incomplete";

export class UploadRejectedError extends Error {
  constructor(readonly reason: UploadRejection) {
    super(`upload rejected: ${reason}`);
    this.name = "UploadRejectedError";
  }
}

export interface ContentStorage {
  readonly root: string;
  /** A fresh random key. */
  newKey(): string;
  /** Streams `source` to the temporary file of `key`, bounded by `maxBytes`, checking the PDF signature and trailer. */
  writeTemp(key: string, source: Readable, maxBytes: number): Promise<StoredFileInfo>;
  /** fsync'ed temp file → final location (atomic rename). */
  finalize(key: string): Promise<void>;
  /** Idempotent removals. */
  removeTemp(key: string): Promise<void>;
  removeFinal(key: string): Promise<void>;
  /** The finalised file, or `null` when it is missing. */
  openFinal(key: string): Promise<{ stream: ReadStream; sizeBytes: number } | null>;
  /** Keys present on disk with their modification time (maintenance only). */
  listFinal(): Promise<Array<{ key: string; mtime: Date }>>;
  listTemp(): Promise<Array<{ key: string; mtime: Date }>>;
}

const assertKey = (key: string): string => {
  if (!STORAGE_KEY_PATTERN.test(key)) throw new Error("invalid storage key");
  return key;
};

const PDF_SIGNATURE = Buffer.from("%PDF-");
const PDF_EOF = Buffer.from("%%EOF");
const TAIL_BYTES = 2048;

export function createLocalContentStorage(rootDir: string): ContentStorage {
  const root = resolve(rootDir);
  const tmpDir = join(root, "tmp");
  const pdfDir = join(root, "pdf");
  let ready: Promise<void> | null = null;

  async function ensureDirs(): Promise<void> {
    ready ??= (async () => {
      for (const dir of [root, tmpDir, pdfDir]) {
        await mkdir(dir, { recursive: true, mode: 0o700 });
        const info = await lstat(dir);
        if (info.isSymbolicLink() || !info.isDirectory()) throw new Error("content storage folder is not a real directory");
      }
    })().catch((error: unknown) => {
      ready = null;
      throw error;
    });
    return ready;
  }

  const inside = (dir: string, name: string): string => {
    const full = resolve(dir, name);
    if (!full.startsWith(dir + sep)) throw new Error("path escapes the storage folder");
    return full;
  };
  const tempPath = (key: string) => inside(tmpDir, `${assertKey(key)}.part`);
  const finalPath = (key: string) => inside(pdfDir, assertKey(key));

  async function list(dir: string, pattern: RegExp): Promise<Array<{ key: string; mtime: Date }>> {
    await ensureDirs();
    const out: Array<{ key: string; mtime: Date }> = [];
    for (const name of await readdir(dir)) {
      const match = pattern.exec(name);
      if (!match) continue;
      try {
        const info = await lstat(join(dir, name));
        if (info.isFile()) out.push({ key: match[1] as string, mtime: info.mtime });
      } catch {
        // vanished meanwhile
      }
    }
    return out;
  }

  return {
    root,
    newKey: () => randomBytes(16).toString("hex"),

    async writeTemp(key, source, maxBytes) {
      await ensureDirs();
      const path = tempPath(key);
      const handle = await open(path, "wx", 0o600);
      const hash = createHash("sha256");
      let size = 0;
      let head = Buffer.alloc(0);
      let tail = Buffer.alloc(0);
      try {
        for await (const chunk of source) {
          const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array);
          size += buffer.length;
          if (size > maxBytes) throw new UploadRejectedError("too_large");
          if (head.length < PDF_SIGNATURE.length) {
            head = Buffer.concat([head, buffer.subarray(0, PDF_SIGNATURE.length - head.length)]);
            if (head.length >= PDF_SIGNATURE.length && !head.subarray(0, PDF_SIGNATURE.length).equals(PDF_SIGNATURE)) {
              throw new UploadRejectedError("invalid_pdf");
            }
          }
          tail = Buffer.concat([tail, buffer]).subarray(-TAIL_BYTES);
          hash.update(buffer);
          await handle.write(buffer);
        }
        if (size === 0) throw new UploadRejectedError("incomplete");
        // Basic structure: the signature and an end-of-file marker. Not a guarantee that the PDF is harmless.
        if (!head.equals(PDF_SIGNATURE) || !tail.includes(PDF_EOF)) throw new UploadRejectedError("invalid_pdf");
        await handle.sync();
      } catch (error) {
        await handle.close().catch(() => undefined);
        await rm(path, { force: true }).catch(() => undefined);
        throw error;
      }
      await handle.close();
      return { sizeBytes: size, sha256: hash.digest("hex") };
    },

    async finalize(key) {
      await ensureDirs();
      await rename(tempPath(key), finalPath(key));
    },

    async removeTemp(key) {
      await rm(tempPath(key), { force: true });
    },

    async removeFinal(key) {
      await rm(finalPath(key), { force: true });
    },

    async openFinal(key) {
      await ensureDirs();
      const path = finalPath(key);
      try {
        const info = await stat(path);
        if (!info.isFile()) return null;
        return { stream: createReadStream(path), sizeBytes: info.size };
      } catch {
        return null;
      }
    },

    listFinal: () => list(pdfDir, /^([0-9a-f]{32})$/),
    listTemp: () => list(tmpDir, /^([0-9a-f]{32})\.part$/),
  };
}
