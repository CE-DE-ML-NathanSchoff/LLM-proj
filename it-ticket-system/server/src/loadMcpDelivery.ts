/// <reference path="./mcp-shims.d.ts" />
/**
 * Load the ESM `mcp-password-reset` deliver module from this CommonJS server.
 * Use bare specifier + `import()` so Node resolves `exports` (avoid `file://` on Windows/ts-node).
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
let cache: any = null;

/** Built `dist/deliver.js` exports `deliverPasswordReset` + `ResetPasswordSchema`. */
export async function loadMcpDelivery() {
  if (cache) return cache;
  cache = await import('mcp-password-reset/delivery');
  return cache;
}
