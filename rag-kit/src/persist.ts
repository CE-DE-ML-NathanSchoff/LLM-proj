import { mkdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import { dirname } from "node:path";

import type { ChunkRecord } from "./store.js";
import { VectorStore } from "./store.js";

const FORMAT_VERSION = 1;

export interface PersistedIndexFile {
  version: typeof FORMAT_VERSION;
  savedAt: string;
  chunks: ChunkRecord[];
}

/**
 * Load chunks from disk into a new store. Missing file → empty store.
 */
export async function loadIndexFile(filePath: string): Promise<VectorStore> {
  const store = new VectorStore();
  let raw: string;
  try {
    raw = await readFile(filePath, "utf-8");
  } catch (e) {
    const err = e as NodeJS.ErrnoException;
    if (err.code === "ENOENT") return store;
    throw e;
  }

  const parsed = JSON.parse(raw) as PersistedIndexFile;
  if (parsed.version !== FORMAT_VERSION || !Array.isArray(parsed.chunks)) {
    throw new Error(`Invalid RAG index file (expected version ${FORMAT_VERSION})`);
  }

  for (const c of parsed.chunks) {
    if (
      typeof c.id !== "string" ||
      typeof c.text !== "string" ||
      !Array.isArray(c.embedding) ||
      c.embedding.some((n) => typeof n !== "number")
    ) {
      throw new Error(`Malformed chunk record: ${c.id}`);
    }
  }

  store.upsert(parsed.chunks as ChunkRecord[]);
  return store;
}

/**
 * Write store to disk (atomic best-effort: temp file then rename).
 */
export async function saveIndexFile(filePath: string, store: VectorStore): Promise<void> {
  const payload: PersistedIndexFile = {
    version: FORMAT_VERSION,
    savedAt: new Date().toISOString(),
    chunks: [...store.all()],
  };

  const json = JSON.stringify(payload);
  await mkdir(dirname(filePath), { recursive: true });

  const tmp = `${filePath}.${process.pid}.tmp`;
  await writeFile(tmp, json, "utf-8");

  try {
    await unlink(filePath);
  } catch (e) {
    const err = e as NodeJS.ErrnoException;
    if (err.code !== "ENOENT") throw e;
  }

  try {
    await rename(tmp, filePath);
  } catch {
    await writeFile(filePath, json, "utf-8");
    try {
      await unlink(tmp);
    } catch {
      /* ignore */
    }
  }
}
