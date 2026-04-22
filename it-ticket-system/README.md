# IT ticket system

HTTPS Express API with Prisma (SQLite), static HTML (user + admin), Anthropic ticket analysis, optional RAG context, and password-reset email delivery shared with **`mcp-password-reset`** (same `deliverPasswordReset` code path).

---

## Quick start (development)

1. `cd server` and run `npm install` (builds `mcp-password-reset` and `rag-kit` via `postinstall`).
2. Copy **`server/.env.example`** to **`server/.env`** and set at least **`ANTHROPIC_API_KEY`**. See [Environment](#environment) below.
3. TLS: create certs under `server/certs/` per `server/howto.txt` and `server/certs/README.md`, or set **`DEV_HTTP=1`** for plain HTTP in dev.
4. Database: `npx prisma migrate dev` and `npx prisma generate` if the DB is new.
5. `npm run dev` — open `https://localhost:8000/user.html` (or HTTP port if using `DEV_HTTP`).

API base: **`/api/tickets`**. Static UI: `client/` (user + admin HTML).

---

## Password reset: two delivery paths

The ticket server always uses **`mcp-password-reset/delivery`** (`deliverPasswordReset`). How that runs depends on **`TICKET_USE_MCP_PASSWORD_HTTP`**:

| Mode | What happens |
|------|----------------|
| **MCP HTTP** (`TICKET_USE_MCP_PASSWORD_HTTP=1`) | The server **calls** the password MCP over HTTP (`MCP_PASSWORD_HTTP_URL`, default `http://127.0.0.1:3355/mcp`). The **MCP process** runs `reset_password` / delivery using **that process’s environment** (SMTP, `RESET_*`). |
| **Local / in-process** (flag unset or `0`) | The server loads **`deliverPasswordReset` in the same Node process** and uses **`server/.env`** only. No separate MCP server required. |

If MCP HTTP is enabled but the HTTP call **throws** (connection refused, timeout, 5xx), the server **falls back** to in-process delivery and logs a warning. Metrics record **`httpFallback: true`** when that happens.

**Production preference:** Run the password MCP HTTP service and keep **`TICKET_USE_MCP_PASSWORD_HTTP=1`** so all password-reset mail goes through the dedicated MCP (one place for SMTP secrets and auditing). Ensure **`mcp-password-reset/.env`** exists (or export the same variables) so the MCP process can authenticate to SMTP.

### Diagram: request flow

```mermaid
flowchart LR
  subgraph ticket["Ticket server"]
    A[Create ticket / send SSPR] --> B{TICKET_USE_MCP_PASSWORD_HTTP?}
    B -->|no| L[deliverPasswordReset in-process]
    B -->|yes| H[POST MCP_PASSWORD_HTTP_URL]
    H -->|success| M[Result from MCP]
    H -->|network error| L
    L --> R[SMTP send]
    M --> R
  end
```

### Diagram: admin troubleshooting

Use this when a user reports “reset email did not arrive” or the UI shows an SMTP / MCP error.

```mermaid
flowchart TD
  S[Symptom: no email or error alert] --> Q1{TICKET_USE_MCP_PASSWORD_HTTP enabled?}
  Q1 -->|yes| Q2[Is MCP process running on MCP_PASSWORD_HTTP_URL?]
  Q2 -->|no| F1[Start: cd mcp-password-reset then npm run build and npm run mcp:http]
  Q2 -->|yes| Q3[Does mcp-password-reset/.env have SMTP_USER SMTP_PASS SMTP_FROM?]
  Q3 -->|no| F2[Copy .env.example; match server bot account App Password]
  Q3 -->|yes| Q4[Check ticket server logs for HTTP fallback warning]
  Q4 -->|fallback used| F3[MCP was unreachable; fix URL or firewall; or use local-only mode]
  Q4 -->|no fallback| Q5[Gmail 535: App Password 16 chars no spaces; 2FA on]
  Q1 -->|no| Q6[SMTP only in server/.env — verify same as above]
  F1 --> Q3
  F2 --> T[Test: submit password-reset ticket again]
  F3 --> T
  Q5 --> T
  Q6 --> T
```

---

## Run password reset with MCP HTTP (recommended checklist)

1. **Build** the password package once: from `it-ticket-system/server`, `npm run build:mcp` (or `npm install` at repo root).
2. **Configure MCP env:** copy **`mcp-password-reset/.env.example`** to **`mcp-password-reset/.env`** and set **`SMTP_*`**, **`RESET_DEFAULT_PORTAL_URL`** (or rely on link-only + URL in tool args), and optional **`RESET_ALLOWED_EMAIL_DOMAINS`**. Link-only is the default; omit **`RESET_LINK_ONLY`** or leave empty.
3. **Start MCP HTTP** (separate terminal), from `mcp-password-reset`:

   ```bash
   npm run mcp:http
   ```

   You should see a log line with `http://127.0.0.1:3355/mcp`.

4. **Configure ticket server** `server/.env`: **`TICKET_USE_MCP_PASSWORD_HTTP=1`**, **`MCP_PASSWORD_HTTP_URL=http://127.0.0.1:3355/mcp`**. Optional: **`MCP_PASSWORD_HTTP_TOKEN`** on both sides if you add auth.
5. **Start ticket server** (`npm run dev` in `server/`).
6. **Create a ticket** in `user.html`: category **Password or sign-in — email me the self-service reset link**, fill work email and optional delivery email. Submit. Or use **Admin → EMAIL SSPR LINK** on an existing ticket.

If step 3 is skipped, the ticket server may still send mail **only if** fallback in-process delivery succeeds (it will use **`server/.env`** SMTP).

---

## RAG MCP HTTP (optional)

Set **`TICKET_USE_MCP_RAG_HTTP=1`** and **`MCP_RAG_HTTP_URL`** (default `http://127.0.0.1:3344/mcp`). Start **`rag-kit`** HTTP:

```bash
cd rag-kit
npm run mcp:http
```

Copy **`rag-kit/.env.example`** to **`rag-kit/.env`** if you need **`RAG_INDEX_PATH`** or auth token **`RAG_MCP_HTTP_TOKEN`**.

If HTTP retrieval fails, the server falls back to in-process **`rag-kit/retrieve-loader`** when configured.

---

## Environment

| Variable | Where | Purpose |
|----------|--------|---------|
| `ANTHROPIC_API_KEY`, `ANTHROPIC_MODEL` | `server/.env` | Analyze / follow-up AI |
| `SMTP_*`, `RESET_*` | `server/.env` | Required for **local** delivery; also keep aligned with MCP `.env` when using MCP HTTP |
| `TICKET_USE_MCP_PASSWORD_HTTP` | `server/.env` | `1` = call password MCP HTTP first |
| `MCP_PASSWORD_HTTP_URL` | `server/.env` | Default `http://127.0.0.1:3355/mcp` |
| `TICKET_USE_MCP_RAG_HTTP`, `MCP_RAG_HTTP_URL` | `server/.env` | Optional RAG over HTTP |
| `AI_DEBUG` | `server/.env` | Set to `1` for extra `[aiService]` logs (no raw model bodies in logs) |

**Gmail:** **`SMTP_SERVICE=gmail`**, **`SMTP_USER`** = full address, **`SMTP_PASS`** = [App Password](https://support.google.com/accounts/answer/185833) — **16 characters, no spaces**.

---

## Metrics and routing

- After **Analyze with AI**, the model returns **`routingIntent`** (`password_reset` | `general` | `unknown`).
- **`AnalyticsEvent`** records `ticket.created`, `ticket.analyzed`, `sspr.email_sent`, `sspr.email_failed`. SSPR success payloads include **`deliveryChannel`** (`mcp-http` | `local`) and **`httpFallback`** when MCP HTTP was configured but in-process delivery completed the send.

---

## Testing

- **Schema:** `cd server && npm run test:db`
- **Smoke (server running):** `npm run test:smoke` — optional `SMOKE_BASE_URL`, `SMOKE_RUN_AI=1`
- **Manual:** Trust cert, submit ticket, run **Analyze with AI**, verify admin metrics and SSPR email path

---

## Next steps (planned)

- Broader **integration tests** (API + optional mocked SMTP).
- **Rate limiting** on ticket creation and sensitive routes.

---

## Deployment

For containerized deployment to a fresh device, use the root runbook at `../DEPLOY.md` plus `../docker-compose.yml`.

Branch: **`ticket-merge`** in the monorepo (`mcp-password-reset/`, `rag-kit/` alongside `it-ticket-system/`).
