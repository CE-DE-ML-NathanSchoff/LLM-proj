import { cosineSimilarity } from "./embed.js";

export interface ChunkRecord {
  id: string;
  text: string;
  embedding: number[];
  metadata?: Record<string, string>;
}

/** Simple in-memory dense vector store with brute-force top-k (fine for <~50k chunks). */
export class VectorStore {
  private chunks: ChunkRecord[] = [];

  upsert(records: ChunkRecord[]): void {
    const byId = new Map(this.chunks.map((c) => [c.id, c] as const));
    for (const r of records) byId.set(r.id, r);
    this.chunks = [...byId.values()];
  }

  get size(): number {
    return this.chunks.length;
  }

  clear(): void {
    this.chunks = [];
  }

  /** Drop all chunks for a logical source so re-ingest does not leave stale segments. */
  removeBySourceId(sourceId: string): void {
    this.chunks = this.chunks.filter((c) => c.metadata?.sourceId !== sourceId);
  }

  search(queryEmbedding: number[], topK: number): ChunkRecord[] {
    if (this.chunks.length === 0) return [];
    const scored = this.chunks.map((c) => ({
      c,
      score: cosineSimilarity(queryEmbedding, c.embedding),
    }));
    scored.sort((a, b) => b.score - a.score);
    return scored.slice(0, topK).map((s) => s.c);
  }

  all(): readonly ChunkRecord[] {
    return this.chunks;
  }
}
