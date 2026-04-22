/**
 * MCP Streamable HTTP transport for mcp-password-reset.
 * Bind: MCP_PASSWORD_HTTP_HOST (default 127.0.0.1), MCP_PASSWORD_HTTP_PORT (default 3355)
 * Optional auth: MCP_PASSWORD_HTTP_TOKEN as Bearer token.
 *
 * Loads `mcp-password-reset/.env` (next to package.json) so SMTP and reset options
 * apply to this process without exporting variables in the shell.
 */
import { config as loadEnv } from "dotenv";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { createMcpExpressApp } from "@modelcontextprotocol/sdk/server/express.js";
import type { NextFunction, Request, Response } from "express";
import { registerPasswordResetHandlers } from "./handlers.js";

const __httpDir = dirname(fileURLToPath(import.meta.url));
loadEnv({ path: join(__httpDir, "..", ".env") });

async function main() {
  const host = process.env.MCP_PASSWORD_HTTP_HOST ?? "127.0.0.1";
  const port = parseInt(process.env.MCP_PASSWORD_HTTP_PORT ?? "3355", 10);
  const bearer = process.env.MCP_PASSWORD_HTTP_TOKEN?.trim();

  const app = createMcpExpressApp({ host });

  if (bearer) {
    app.use("/mcp", (req: Request, res: Response, next: NextFunction) => {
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
    const server = new Server(
      { name: "mcp-password-reset", version: "1.2.0" },
      { capabilities: { tools: {} } }
    );
    registerPasswordResetHandlers(server);
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
    });
    try {
      await server.connect(transport);
      res.on("close", () => {
        void transport.close();
        void server.close();
      });
      await transport.handleRequest(req, res, req.body);
    } catch (err) {
      console.error("[mcp-password-reset HTTP] request error:", err);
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
      `[mcp-password-reset HTTP] MCP at http://${host}:${port}/mcp` +
        (bearer ? " (auth required)" : " (no auth token set)")
    );
  });
}

main().catch((err) => {
  console.error("[mcp-password-reset HTTP] fatal:", err);
  process.exit(1);
});
