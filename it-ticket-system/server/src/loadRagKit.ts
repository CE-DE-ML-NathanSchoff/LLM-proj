/**
 * Load rag-kit ESM `retrieveLoader` from this CommonJS server.
 * Bare specifier avoids `file://` resolution issues on Windows.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
let cache: any = null;

export async function loadRagRetrieve() {
  if (cache) return cache;
  cache = await import('rag-kit/retrieve-loader');
  return cache;
}
