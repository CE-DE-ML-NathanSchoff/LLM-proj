import { homedir } from "node:os";
import { join, resolve } from "node:path";

import { loadIndexFile, saveIndexFile } from "../persist.js";
import { VectorStore } from "../store.js";

export let globalStore = new VectorStore();
export let indexPath = "";

export function defaultIndexPath(): string {
  const override = process.env.RAG_INDEX_PATH?.trim();
  if (override) return resolve(override);
  return join(homedir(), ".rag-kit", "index.json");
}

export async function initStoreFromDisk(): Promise<void> {
  indexPath = defaultIndexPath();
  globalStore = await loadIndexFile(indexPath);
}

export async function persistStore(): Promise<void> {
  await saveIndexFile(indexPath, globalStore);
}
