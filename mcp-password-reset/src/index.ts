/**
 * MCP Password Reset Server
 *
 * Exposes a single tool: `reset_password`
 * - Takes user info (name, work email, optional override email)
 * - Navigates Microsoft's SSPR portal with Playwright
 * - Captures the reset session URL
 * - Emails it to the specified address
 */

import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { registerPasswordResetHandlers } from "./handlers.js";

// ── MCP Server Setup ────────────────────────────────────────────────────────

const server = new Server(
  {
    name: "mcp-password-reset",
    version: "1.2.0",
  },
  {
    capabilities: {
      tools: {},
    },
  }
);

registerPasswordResetHandlers(server);

// ── Start Server ────────────────────────────────────────────────────────────

async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error("[MCP] Password Reset Server running on stdio");
}

main().catch((err) => {
  console.error("[MCP] Fatal error:", err);
  process.exit(1);
});
