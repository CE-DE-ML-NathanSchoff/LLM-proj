/**
 * Load the ESM `mcp-password-reset` deliver module from this CommonJS server.
 */
import path from 'path';
import { pathToFileURL } from 'url';
import { createRequire } from 'module';

const req = createRequire(__filename);

// eslint-disable-next-line @typescript-eslint/no-explicit-any
let cache: any = null;

/** Built `dist/deliver.js` exports `deliverPasswordReset` + `ResetPasswordSchema`. */
export async function loadMcpDelivery() {
  if (cache) return cache;
  const pkgJson = req.resolve('mcp-password-reset/package.json');
  const dir = path.dirname(pkgJson);
  const deliverPath = path.join(dir, 'dist', 'deliver.js');
  const url = pathToFileURL(deliverPath).href;
  cache = await import(url);
  return cache;
}
