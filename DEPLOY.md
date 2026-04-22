# Docker Deployment Guide

This project can run on a fresh machine with Docker Desktop + Git only.

## 1) Prerequisites

- Install Docker Desktop (or Docker Engine + Compose plugin)
- Install Git
- Open a terminal in the repo root

## 2) Clone and prepare env files

From repo root (`mcp`):

- `copy it-ticket-system\\server\\.env.example it-ticket-system\\server\\.env`
- `copy mcp-password-reset\\.env.example mcp-password-reset\\.env`
- `copy rag-kit\\.env.example rag-kit\\.env`

Then edit each file:

### `it-ticket-system/server/.env`
- `ANTHROPIC_API_KEY`
- SMTP values if you want local fallback delivery
- keep `TICKET_USE_MCP_PASSWORD_HTTP=1`
- keep `TICKET_USE_MCP_RAG_HTTP=1`

### `mcp-password-reset/.env`
- `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM`
- For Gmail: app password is 16 chars, no spaces
- `RESET_DEFAULT_PORTAL_URL` for link-only mode

### `rag-kit/.env`
- Optional `RAG_INDEX_PATH` (Compose defaults to `/data/index.json`)

## 3) Build and run

```bash
docker compose up -d --build
```

Services:
- Ticket app: [http://localhost:8000/user.html](http://localhost:8000/user.html)
- Admin page: [http://localhost:8000/admin.html](http://localhost:8000/admin.html)
- Password MCP HTTP: `http://localhost:3355/mcp`
- RAG MCP HTTP: `http://localhost:3344/mcp`

## 4) Verify

```bash
docker compose ps
docker compose logs -f ticket-server
docker compose logs -f mcp-password-reset-http
docker compose logs -f rag-kit-http
```

Create a password-reset ticket and confirm email delivery works.

## 5) Common operations

### Stop

```bash
docker compose down
```

### Stop and delete volumes (DB + RAG index)

```bash
docker compose down -v
```

### Rebuild after code changes

```bash
docker compose up -d --build
```

## Troubleshooting

- `mcp-password-reset-http` failing with SMTP 535:
  - fix app password / credentials in `mcp-password-reset/.env`
- ticket server cannot reach MCP:
  - confirm both MCP containers are running (`docker compose ps`)
- no RAG results:
  - inspect `rag-kit-http` logs and verify index volume is mounted
- Prisma errors on boot:
  - check `ticket-server` logs; migrations run at container startup
