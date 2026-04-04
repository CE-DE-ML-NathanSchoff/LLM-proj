export interface ChunkOptions {
  /** Target max characters per chunk */
  chunkSize: number;
  /** Characters duplicated at chunk boundaries for context */
  chunkOverlap: number;
  /** Split on paragraph breaks when possible */
  respectParagraphs?: boolean;
}

const DEFAULTS: ChunkOptions = {
  chunkSize: 800,
  chunkOverlap: 120,
  respectParagraphs: true,
};

/**
 * Splits plain text into overlapping chunks. Tuned for general docs / markdown.
 * For code or PDFs, consider sentence-aware or structure-aware splitters.
 */
export function chunkText(text: string, options: Partial<ChunkOptions> = {}): string[] {
  const { chunkSize, chunkOverlap, respectParagraphs } = { ...DEFAULTS, ...options };
  const normalized = text.replace(/\r\n/g, "\n").trim();
  if (!normalized) return [];

  const parts: string[] =
    respectParagraphs && normalized.includes("\n\n")
      ? normalized.split(/\n\n+/).filter(Boolean)
      : [normalized];

  const chunks: string[] = [];
  let buf = "";

  const flush = () => {
    const t = buf.trim();
    if (t) chunks.push(t);
    buf = "";
  };

  for (const part of parts) {
    if (part.length <= chunkSize) {
      if (buf.length + part.length + 2 <= chunkSize) {
        buf += (buf ? "\n\n" : "") + part;
      } else {
        flush();
        buf = part;
      }
      continue;
    }

    flush();
    for (let i = 0; i < part.length; i += chunkSize - chunkOverlap) {
      chunks.push(part.slice(i, i + chunkSize).trim());
    }
  }
  flush();
  return chunks.filter((c) => c.length > 0);
}
