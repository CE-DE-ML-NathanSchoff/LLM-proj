# IT ticket system (web + API)

HTTPS Express server with Prisma (SQLite), static HTML client (user + admin), and Anthropic-powered ticket analysis.

## Run (development)

1. `cd server` — install deps: `npm install`
2. Create **`server/.env`** with at least `ANTHROPIC_API_KEY=sk-ant-…` (needed for **Analyze with AI**). Optional: `ANTHROPIC_MODEL` (defaults to `claude-haiku-4-5`), `SMTP_*`, `RESET_DEFAULT_PORTAL_URL`, `RESET_ALLOWED_EMAIL_DOMAINS`, `RESET_LINK_ONLY=true` (recommended: email the portal URL without Playwright), `DEV_HTTP=1` to silence TLS warnings.
3. After `npm install` in **`server/`**, the **`mcp-password-reset`** package is built automatically (`postinstall`). If you change that package’s TypeScript, run `npm run build:mcp` from **`server/`** before starting the app.
4. Create TLS files under `server/certs/` per `server/howto.txt` and `server/certs/README.md`.
5. `npx prisma migrate dev` and `npx prisma generate` if the DB is new.
6. `npm run dev` — open `https://localhost:8000/user.html` (see howto for trusting mkcert).

The API is mounted at `/api/tickets`. Static files are served from `client/`.

## Password reset (SSPR link)

The web server uses the same delivery code as the **`mcp-password-reset`** package (`deliverPasswordReset` from `mcp-password-reset/dist/deliver.js`): link-only mode, optional Playwright, SMTP, audit log, and allowlist — not a separate mailer.

Set `SMTP_*`, `RESET_DEFAULT_PORTAL_URL`, and optionally `RESET_ALLOWED_EMAIL_DOMAINS` in `server/.env`. For the ticket app, set **`RESET_LINK_ONLY=true`** unless you intentionally want the server to launch Chromium (Playwright) to capture a session URL — heavier and often blocked by CAPTCHA/MFA.

**Gmail / Google Workspace as SMTP:** The default host is Microsoft 365; Gmail will fail unless you switch the transport.

1. Set **`SMTP_SERVICE=gmail`** (or **`SMTP_HOST=smtp.gmail.com`**).
2. **`SMTP_USER`** = your full Gmail address; **`SMTP_PASS`** = a **[Google App Password](https://support.google.com/accounts/answer/185833)** (16 characters), not your normal login password — enable 2-Step Verification first, then create an app password for “Mail”.
3. If you use **`RESET_ALLOWED_EMAIL_DOMAINS`**, include **`gmail.com`** (and any other domains you send to), or remove that variable while testing.

**Microsoft 365 (default):** Leave `SMTP_HOST` unset or set `smtp.office365.com`; use an app password or SMTP AUTH as allowed by your tenant.

- **User portal:** choose **Password or sign-in — email me the self-service reset link** when creating a ticket. The server emails the portal link to the alternate notification email if set, otherwise the work/school email. The JSON response includes `ssprEmail: { sent, sentTo?, resetUrl? }` or `{ sent: false, error }` if mail failed (ticket is still created).
- **Admin:** **EMAIL SSPR LINK** on any ticket. API: `POST /api/tickets/:id/send-password-reset` with optional body `{ "portalUrl": "https://..." }`.

## Auto-routing & metrics

- After **Analyze with AI**, the model sets **`routingIntent`** (`password_reset` | `general` | `unknown`). Password-reset tickets get tailored copy and simple cases stay user-visible; complex cases escalate.
- **`AnalyticsEvent`** stores append-only rows (`eventType`, optional `ticketId`, JSON in **`payload` text**). Events: `ticket.created`, `ticket.analyzed`, `sspr.email_sent`, `sspr.email_failed`.
- Summary: `GET /api/tickets/metrics/summary?days=7` — counts by `eventType` (no raw ticket bodies).
- For published research: export SQLite or query `AnalyticsEvent`; avoid storing PII in `payload` (current events omit email content).

## Testing integration

**1. Schema / DB (no server):** `cd server && npm run test:db` — validates Prisma schema.

**2. Automated smoke (server running):** Terminal A: `npm run dev`. Terminal B: `npm run test:smoke` (defaults to **http://localhost:8000**). If you use mkcert HTTPS, run `set SMOKE_BASE_URL=https://localhost:8000` before smoke (PowerShell: `$env:SMOKE_BASE_URL='https://localhost:8000'`). Optional AI: `SMOKE_RUN_AI=1` plus `ANTHROPIC_API_KEY` in `.env`.

**3. Manual E2E:** Trust cert per `howto.txt`, open `user.html`, submit a ticket, click **Analyze with AI**, open `admin.html`, confirm **routingIntent** and use **EMAIL SSPR LINK** after setting `SMTP_*` in `.env`.

**4. SSPR email:** Requires real SMTP in `.env`; smoke does not send mail — test that path manually from admin.

## Branch

Integrated on branch `ticket-merge` as **Layout A** inside the LLM-proj monorepo (`mcp-password-reset/`, `rag-kit/`).
