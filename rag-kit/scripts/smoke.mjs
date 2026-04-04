/**
 * Quick verification: chunking (offline) + optional OpenAI embed/retrieve/persist.
 * Usage (from rag-kit/): npm run smoke
 * With full checks: set OPENAI_API_KEY in the environment first.
 */

import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { chunkText } from "../dist/chunk.js";
import { embedTexts, cosineSimilarity } from "../dist/embed.js";
import { ingestDocuments, retrieveContext } from "../dist/rag.js";
import { loadIndexFile, saveIndexFile } from "../dist/persist.js";
import { VectorStore } from "../dist/store.js";

const text = ["First paragraph about testing.", "", "Second paragraph with more words for chunking."].join(
  "\n\n"
);
const parts = chunkText(text, { chunkSize: 80, chunkOverlap: 10 });
if (parts.length === 0) throw new Error("chunkText returned no chunks");

if (!process.env.OPENAI_API_KEY) {
  console.log("smoke (partial): chunking OK; set OPENAI_API_KEY to run embed + RAG + persist checks");
  process.exit(0);
}

const { embeddings } = await embedTexts(["sync test phrase", "sync test phrase"]);
const sim = cosineSimilarity(embeddings[0], embeddings[1]);
if (sim < 0.99) throw new Error(`embedding similarity unexpectedly low: ${sim}`);

const store = new VectorStore();
await ingestDocuments(store, [
  {
    sourceId: "smoke-doc",
    text: "The capital of France is Paris. Lyon is another French city.",
  },
]);
const result = await retrieveContext(store, "What is the capital of France?", 3);
if (!result.chunks.some((c) => c.text.toLowerCase().includes("paris"))) {
  throw new Error("retrieve did not return expected content");
}

const dir = await mkdtemp(join(tmpdir(), "rag-kit-smoke-"));
const indexPath = join(dir, "index.json");
await saveIndexFile(indexPath, store);
const reloaded = await loadIndexFile(indexPath);
if (reloaded.size !== store.size) {
  throw new Error(`persist reload: expected ${store.size} chunks, got ${reloaded.size}`);
}
await rm(dir, { recursive: true, force: true });

console.log("smoke: full rag-kit checks passed");
