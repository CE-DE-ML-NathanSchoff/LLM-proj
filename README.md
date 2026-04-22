# LLM-proj — MCP tooling (RAG + password reset)

Local [Model Context Protocol](https://modelcontextprotocol.io/) servers for retrieval-augmented workflows and Microsoft self-service password reset (SSPR) link delivery.

## Repository layout

| Path | Role |
|------|------|
| `rag-kit/` | Chunk, embed, query, and optional HTTP/MCP entrypoints for RAG. |
| `mcp-password-reset/` | MCP tools: `check_server_health`, `reset_password` (email portal link; optional browser flow). |
| `rag-data/` | Sample playbook content; index path is configurable via `RAG_INDEX_PATH`. |
| `claude_desktop_config.example.json` | Template for Cursor / Claude Desktop MCP wiring (no secrets). |
| `it-ticket-system/` | IT helpdesk tickets: Express + Prisma + static `client/` (user + admin). See `it-ticket-system/README.md`. |

See each package README for tool names and environment variables.

### `mcptester/` folder

If you use a `mcptester` directory inside this repo, it is only a **workspace helper** in Cursor. The **Git repository root** is this folder (`mcp` / LLM-proj), not `mcptester`.

## Why `dist/` is not in Git

Compiled JavaScript under `**/dist/` is **gitignored**. TypeScript sources live in `src/`; you **build** before running MCP `args` that point at `dist/...`.

After cloning:

```bash
cd rag-kit
npm ci
npm run build

cd ../mcp-password-reset
npm ci
npm run build
```

Use `npm install` instead of `npm ci` if no lockfile is present. Confirm these paths exist before pointing your MCP client at them:

- `rag-kit/dist/mcp/index.js`
- `mcp-password-reset/dist/index.js`

Optional: remove `**/dist/` from `.gitignore` and commit `dist/` if you want clone-and-run without a build step (larger diffs).

## Configuration and secrets

- Copy `claude_desktop_config.example.json` (or package `.env.example` files) and fill values **outside** this repo, or use a `*.local.json` MCP config path that is gitignored.
- Do **not** commit real API keys, SMTP passwords, or Gmail app passwords. `.gitignore` excludes `.env`, `*.local.json`, `chat.key`, and similar patterns.
- Rotate any credential that was ever pasted into chat or committed by mistake.

## Line endings

This repo includes `.gitattributes` so text files normalize to LF on checkout (helpful on Windows + mixed teams).

## Docker

For fresh-machine deployment (copy env files, `docker compose up -d --build`, verification, troubleshooting), use:

- `DEPLOY.md` (primary runbook)
- `docker-compose.yml` (services)
- per-service Dockerfiles under `it-ticket-system/server/`, `mcp-password-reset/`, and `rag-kit/`

## Remote

Upstream: [github.com/CE-DE-ML-NathanSchoff/LLM-proj](https://github.com/CE-DE-ML-NathanSchoff/LLM-proj)
