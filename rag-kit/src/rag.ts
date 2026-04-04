import { chunkText, type ChunkOptions } from "./chunk.js";
import { embedTexts } from "./embed.js";
import { VectorStore, type ChunkRecord } from "./store.js";

export interface IngestDocument {
  /** Logical source id (file path, URL slug, etc.) */
  sourceId: string;
  /** Raw text content */
  text: string;
  /** Extra filters later (e.g. product, tenant) */
  metadata?: Record<string, string>;
}

export interface IngestOptions extends Partial<ChunkOptions> {
  batchSize?: number;
}

export interface RagQueryResult {
  chunks: { id: string; text: string; sourceId: string; metadata?: Record<string, string> }[];
}

function makeChunkId(sourceId: string, index: number): string {
  return `${sourceId}#${index}`;
}

/**
 * Ingests a list of documents: chunk → embed → upsert into the store.
 */
export async function ingestDocuments(
  store: VectorStore,
  docs: IngestDocument[],
  options: IngestOptions = {}
): Promise<{ chunksAdded: number }> {
  const batchSize = options.batchSize ?? 32;
  const records: ChunkRecord[] = [];

  for (const doc of docs) {
    const pieces = chunkText(doc.text, options);
    const texts = pieces.map((text, index) => ({
      id: makeChunkId(doc.sourceId, index),
      text,
      metadata: {
        sourceId: doc.sourceId,
        chunkIndex: String(index),
        ...(doc.metadata ?? {}),
      },
    }));

    for (let i = 0; i < texts.length; i += batchSize) {
      const batch = texts.slice(i, i + batchSize);
      const { embeddings } = await embedTexts(batch.map((b) => b.text));
      for (let j = 0; j < batch.length; j++) {
        records.push({
          id: batch[j].id,
          text: batch[j].text,
          embedding: embeddings[j],
          metadata: batch[j].metadata,
        });
      }
    }
  }

  store.upsert(records);
  return { chunksAdded: records.length };
}

/**
 * Embed the question and return the top-k most similar chunks (no LLM synthesis here).
 */
export async function retrieveContext(
  store: VectorStore,
  query: string,
  topK: number
): Promise<RagQueryResult> {
  const { embeddings } = await embedTexts([query]);
  const q = embeddings[0];
  const hits = store.search(q, topK);

  return {
    chunks: hits.map((c) => ({
      id: c.id,
      text: c.text,
      sourceId: c.metadata?.sourceId ?? "unknown",
      metadata: c.metadata,
    })),
  };
}
