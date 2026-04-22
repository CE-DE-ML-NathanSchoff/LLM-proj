import type { RagChunkRef } from './aiService';
import { loadRagRetrieve } from './loadRagKit';
import { callRagRetrieveMcp, useMcpRagHttp } from './mcpHttpClient';

function isRagEnabled(): boolean {
  const v = process.env.TICKET_USE_RAG?.trim().toLowerCase();
  return v === '1' || v === 'true' || v === 'yes';
}

function ragTopK(): number {
  const n = parseInt(process.env.TICKET_RAG_TOP_K ?? '5', 10);
  return Number.isFinite(n) && n > 0 ? Math.min(20, n) : 5;
}

/**
 * When TICKET_USE_RAG=1, embeds the query and returns top-k chunks from RAG_INDEX_PATH
 * (same index as rag-kit MCP). Requires OPENAI_API_KEY.
 */
export async function retrieveRagChunksForQuery(
  query: string
): Promise<RagChunkRef[] | undefined> {
  if (!isRagEnabled()) return undefined;
  const q = query.trim();
  if (!q) return undefined;

  try {
    if (useMcpRagHttp()) {
      const remote = await callRagRetrieveMcp(q, ragTopK());
      if (!remote.chunks?.length) return undefined;
      return remote.chunks.map((c) => ({
        id: c.id,
        text: c.text,
        sourceId: c.sourceId,
        metadata: c.metadata,
      }));
    }

    const mod = await loadRagRetrieve();
    const res = await mod.retrieveUniversityContext(q, ragTopK());
    if (!res.chunks?.length) return undefined;
    return res.chunks.map(
      (c: {
        id: string;
        text: string;
        sourceId: string;
        metadata?: Record<string, string>;
      }) => ({
        id: c.id,
        text: c.text,
        sourceId: c.sourceId,
        metadata: c.metadata,
      })
    );
  } catch (e) {
    console.warn('[ragBridge] retrieval failed:', e);
    return undefined;
  }
}
