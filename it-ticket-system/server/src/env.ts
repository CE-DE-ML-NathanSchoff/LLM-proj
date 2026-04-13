/**
 * Load first from index.ts so ANTHROPIC_API_KEY and SMTP_* exist before any route/ai module runs.
 * Uses server/.env (next to package.json), not cwd — works when npm is invoked from the monorepo root.
 */
import path from "path";
import dotenv from "dotenv";

const envPath = path.resolve(__dirname, "../.env");
const result = dotenv.config({ path: envPath, quiet: true });

if (result.error) {
  if ((result.error as NodeJS.ErrnoException).code === "ENOENT") {
    console.warn(
      `[env] No file at ${envPath} — create it with ANTHROPIC_API_KEY=… (see it-ticket-system README).`
    );
  } else {
    console.warn("[env] dotenv:", result.error.message);
  }
} else {
  const n = Object.keys(result.parsed || {}).length;
  if (n > 0) {
    console.log(`[env] Loaded ${n} variable(s) from .env`);
  }
}
