# IT ticket system (web + API)

HTTPS Express server with Prisma (SQLite), static HTML client (user + admin), and Anthropic-powered ticket analysis.

## Run (development)

1. `cd server` — install deps: `npm install`
2. Copy `.env` from `.env.example` pattern (see `server` README); set `ANTHROPIC_API_KEY`.
3. Create TLS files under `server/certs/` per `server/howto.txt` and `server/certs/README.md`.
4. `npx prisma migrate dev` and `npx prisma generate` if the DB is new.
5. `npm run dev` — open `https://localhost:8000/user.html` (see howto for trusting mkcert).

The API is mounted at `/api/tickets`. Static files are served from `client/`.

## Password reset (SSPR link)

Copy `server/.env.example` → `server/.env` and set `SMTP_*`, `RESET_DEFAULT_PORTAL_URL`, and optionally `RESET_ALLOWED_EMAIL_DOMAINS`. Admin: **EMAIL SSPR LINK** on a ticket. API: `POST /api/tickets/:id/send-password-reset` with optional body `{ "portalUrl": "https://..." }`.

## Branch

Integrated on branch `ticket-merge` as **Layout A** inside the LLM-proj monorepo (`mcp-password-reset/`, `rag-kit/`).
