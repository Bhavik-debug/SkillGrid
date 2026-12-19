// Private file storage for resumes. Two adapters behind one interface:
//   Vercel Blob  when BLOB_READ_WRITE_TOKEN is set (hosted deployments)
//   local disk   in RESUME_STORAGE_DIR (development, Docker with a volume)
// Files are only ever read by server code; no route serves them.

import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";

import { resumeStorageDir } from "@/lib/config";
import { AppError } from "@/lib/server/errors";

export interface FileStore {
  readonly name: "blob" | "disk";
  /** Stores the bytes and returns the key to read them back with. */
  put(name: string, bytes: Uint8Array): Promise<string>;
  get(key: string): Promise<Buffer>;
  /** Deleting something already gone is not an error. */
  remove(key: string): Promise<void>;
}

export class StoredFileMissingError extends Error {
  constructor(key: string) {
    super(`Stored file is missing: ${key}`);
    this.name = "StoredFileMissingError";
  }
}

const DISK_PREFIX = "disk:";

export class DiskStore implements FileStore {
  readonly name = "disk" as const;
  private readonly root: string;

  constructor(dir: string) {
    this.root = path.resolve(/* turbopackIgnore: true */ process.cwd(), dir);
  }

  private locate(key: string): string {
    const file = path.resolve(this.root, key.slice(DISK_PREFIX.length));
    if (!key.startsWith(DISK_PREFIX) || !file.startsWith(this.root + path.sep)) throw new Error("Invalid storage key");
    return file;
  }

  async put(name: string, bytes: Uint8Array): Promise<string> {
    const key = `${DISK_PREFIX}${name}`;
    const file = this.locate(key);
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, bytes, { mode: 0o600, flag: "wx" });
    return key;
  }

  async get(key: string): Promise<Buffer> {
    try {
      return await readFile(this.locate(key));
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "ENOENT") throw new StoredFileMissingError(key);
      throw err;
    }
  }

  async remove(key: string): Promise<void> {
    await rm(this.locate(key), { force: true });
  }
}

class BlobStore implements FileStore {
  readonly name = "blob" as const;

  async put(name: string, bytes: Uint8Array): Promise<string> {
    const { put } = await import("@vercel/blob");
    const blob = await put(name, Buffer.from(bytes), { access: "private", contentType: "application/pdf" });
    return blob.url;
  }

  async get(key: string): Promise<Buffer> {
    const { get } = await import("@vercel/blob");
    const found = await get(key, { access: "private" });
    if (!found || found.statusCode !== 200) throw new StoredFileMissingError(key);
    return Buffer.from(await new Response(found.stream).arrayBuffer());
  }

  async remove(key: string): Promise<void> {
    const { del } = await import("@vercel/blob");
    await del(key);
  }
}

function disk(): DiskStore | null {
  const dir = resumeStorageDir();
  return dir ? new DiskStore(dir) : null;
}

/** Where new files go. Throws a user-readable error when nothing is configured. */
export function resumeStore(): FileStore {
  if (process.env.BLOB_READ_WRITE_TOKEN) return new BlobStore();
  const store = disk();
  if (store) return store;
  throw new AppError("UNAVAILABLE", "Resume upload isn't configured on this server, so nothing was saved. Add your skills by hand instead.");
}

/** The store holding an existing file, whatever is configured for new ones. */
export function storeFor(key: string): FileStore {
  if (!key.startsWith(DISK_PREFIX)) return new BlobStore();
  const store = disk();
  if (!store) throw new Error("File is on local disk but RESUME_STORAGE_DIR is not set");
  return store;
}
