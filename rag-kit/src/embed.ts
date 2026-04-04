/**
 * Embeddings via OpenAI REST API (text-embedding-3-small by default).
 * Set OPENAI_API_KEY in the environment.
 */

export interface EmbedBatchResult {
  embeddings: number[][];
  model: string;
}

const OPENAI_URL = "https://api.openai.com/v1/embeddings";

export async function embedTexts(
  inputs: string[],
  model = process.env.OPENAI_EMBEDDING_MODEL ?? "text-embedding-3-small"
): Promise<EmbedBatchResult> {
  const key = process.env.OPENAI_API_KEY;
  if (!key) {
    throw new Error(
      "OPENAI_API_KEY is not set. RAG retrieval requires an embedding provider; " +
        "configure OpenAI or swap embedTexts for your own implementation."
    );
  }

  const res = await fetch(OPENAI_URL, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${key}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ model, input: inputs }),
  });

  if (!res.ok) {
    const err = await res.text();
    throw new Error(`OpenAI embeddings failed (${res.status}): ${err}`);
  }

  const data = (await res.json()) as {
    data: { embedding: number[]; index: number }[];
    model: string;
  };
  const sorted = [...data.data].sort((a, b) => a.index - b.index);
  return { embeddings: sorted.map((d) => d.embedding), model: data.model };
}

/** Cosine similarity between two equal-length vectors */
export function cosineSimilarity(a: number[], b: number[]): number {
  if (a.length !== b.length || a.length === 0) return 0;
  let dot = 0,
    na = 0,
    nb = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  const d = Math.sqrt(na) * Math.sqrt(nb);
  return d === 0 ? 0 : dot / d;
}
