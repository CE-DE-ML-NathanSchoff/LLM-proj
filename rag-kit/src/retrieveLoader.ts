/**
 * Lazy-loaded index + retrieval for embedding in other apps (e.g. IT ticket server).
 * Same index file and logic as the MCP server (`RAG_INDEX_PATH` or ~/.rag-kit/index.json).
 */
import { homedir } from "node:os";
import { join, resolve } from "node:path";

import type { VectorStore } from "./store.js";
import { loadIndexFile } from "./persist.js";
import { retrieveContext, type RagQueryResult } from "./rag.js";

export function defaultRagIndexPath(): string {
  const override = process.env.RAG_INDEX_PATH?.trim();
  if (override) return resolve(override);
  return join(homedir(), ".rag-kit", "index.json");
}

let cached: VectorStore | null = null;
let loadPromise: Promise<VectorStore> | null = null;

async function getStore(): Promise<VectorStore> {
  if (cached) return cached;
  if (!loadPromise) {
    const path = defaultRagIndexPath();
    loadPromise = loadIndexFile(path).then((s) => {
      cached = s;
      return s;
    });
  }
  return loadPromise;
}

/** For tests or hot-reload after ingest. */
export function resetRagStoreCache(): void {
  cached = null;
  loadPromise = null;
}

export type UniversityRetrieveResult = RagQueryResult & {
  indexPath: string;
  chunkCount: number;
};

/**
 * Embed `query`, return top-k chunks from the persisted vector index.
 * Requires OPENAI_API_KEY (same as MCP rag_retrieve).
 */
export async function retrieveUniversityContext(
  query: string,
  topK: number
): Promise<UniversityRetrieveResult> {
  const store = await getStore();
  const indexPath = defaultRagIndexPath();
  const chunkCount = store.size;
  if (chunkCount === 0) {
    return { chunks: [], indexPath, chunkCount: 0 };
  }
  const result = await retrieveContext(store, query, topK);
  return { ...result, indexPath, chunkCount };
}
