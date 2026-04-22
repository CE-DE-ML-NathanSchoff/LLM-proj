/**
 * MCP Streamable HTTP transport (stateless per request).
 * Bind: RAG_HTTP_HOST (default 127.0.0.1), RAG_HTTP_PORT (default 3344).
 * Optional auth: RAG_MCP_HTTP_TOKEN — require Authorization: Bearer <token>.
 *
 * Clients point at: http://<host>:<port>/mcp
 *
 * Loads `rag-kit/.env` (package root) so index paths and tokens can be set without shell exports.
 */
import { config as loadEnv } from "dotenv";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { createMcpExpressApp } from "@modelcontextprotocol/sdk/server/express.js";
import type { Request, Response } from "express";
import { registerRagKitHandlers } from "./register.js";
import * as storeState from "./store-state.js";

const __httpDir = dirname(fileURLToPath(import.meta.url));
loadEnv({ path: join(__httpDir, "..", "..", ".env") });

async function main() {
  await storeState.initStoreFromDisk();
  console.error(
    `[rag-kit HTTP] loaded ${storeState.globalStore.size} chunks from ${storeState.indexPath}`
  );

  const host = process.env.RAG_HTTP_HOST ?? "127.0.0.1";
  const port = parseInt(process.env.RAG_HTTP_PORT ?? "3344", 10);
  const bearer = process.env.RAG_MCP_HTTP_TOKEN?.trim();

  const app = createMcpExpressApp({ host });

  if (bearer) {
    app.use("/mcp", (req: Request, res: Response, next) => {
      const auth = req.headers.authorization ?? "";
      if (auth !== `Bearer ${bearer}`) {
        res.status(401).json({
          jsonrpc: "2.0",
          error: { code: -32000, message: "Unauthorized" },
          id: null,
        });
        return;
      }
      next();
    });
  }

  app.post("/mcp", async (req: Request, res: Response) => {
    const mcpServer = new Server(
      { name: "rag-kit", version: "0.2.0" },
      { capabilities: { tools: {} } }
    );
    registerRagKitHandlers(mcpServer);

    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
    });

    try {
      await mcpServer.connect(transport);
      res.on("close", () => {
        void transport.close();
        void mcpServer.close();
      });
      await transport.handleRequest(req, res, req.body);
    } catch (err) {
      console.error("[rag-kit HTTP] request error:", err);
      if (!res.headersSent) {
        res.status(500).json({
          jsonrpc: "2.0",
          error: { code: -32603, message: "Internal server error" },
          id: null,
        });
      }
    }
  });

  app.listen(port, host, () => {
    console.error(
      `[rag-kit HTTP] MCP at http://${host}:${port}/mcp` +
        (bearer ? " (auth required)" : " (no auth token set)")
    );
  });
}

main().catch((err) => {
  console.error("[rag-kit HTTP] fatal:", err);
  process.exit(1);
});
