#!/usr/bin/env node
/**
 * Integration smoke test — run with the dev server already up:
 *   cd server && npm run dev
 * In another terminal:
 *   npm run test:smoke
 *
 * Default base is HTTP (matches dev server when mkcert files are missing).
 * For HTTPS + mkcert: SMOKE_BASE_URL=https://localhost:8000 npm run test:smoke
 * Does NOT call Anthropic unless you set SMOKE_RUN_AI=1 (costs API usage).
 */

if ((process.env.SMOKE_BASE_URL || "").startsWith("https:")) {
  process.env.NODE_TLS_REJECT_UNAUTHORIZED = "0";
}

const BASE = process.env.SMOKE_BASE_URL || "http://localhost:8000";
const API = `${BASE}/api/tickets`;

const email = `smoke.${Date.now()}@example.com`;

async function req(method, path, body) {
  const r = await fetch(`${API}${path}`, {
    method,
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await r.text();
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    json = text;
  }
  if (!r.ok) {
    throw new Error(`${method} ${path} -> ${r.status}: ${text.slice(0, 400)}`);
  }
  return json;
}

async function main() {
  console.log("Smoke:", BASE);

  const summary = await req("GET", "/metrics/summary?days=7");
  if (typeof summary?.total !== "number") throw new Error("metrics/summary shape unexpected");
  console.log("  OK metrics/summary total=", summary.total);

  const created = await req("POST", "/", {
    title: "Smoke test ticket",
    description: "Automated integration check",
    fullName: "Smoke User",
    userEmail: email,
  });
  if (!created?.id) throw new Error("create ticket failed");
  console.log("  OK ticket created id=", created.id);

  const current = await req("GET", `/current?userEmail=${encodeURIComponent(email)}`);
  if (!Array.isArray(current) || !current.some((t) => t.id === created.id)) {
    throw new Error("ticket not visible in /current");
  }
  console.log("  OK /current lists new ticket");

  if (process.env.SMOKE_RUN_AI === "1") {
    console.log("  … running AI analyze (SMOKE_RUN_AI=1)");
    const analyzed = await req("POST", `/${created.id}/analyze`);
    if (!analyzed?.routingIntent) console.warn("  (warn) no routingIntent on ticket — check AI response");
    else console.log("  OK analyze routingIntent=", analyzed.routingIntent);
  } else {
    console.log("  skip AI analyze (set SMOKE_RUN_AI=1 to test Anthropic + routing)");
  }

  console.log("\nAll smoke checks passed.");
}

main().catch((e) => {
  console.error("\nSMOKE FAILED:", e.message);
  process.exit(1);
});
