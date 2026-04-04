/**
 * MCP server (stdio): RAG ingest + retrieval with persisted index.
 */

import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";

import { registerRagKitHandlers } from "./register.js";
import * as storeState from "./store-state.js";

const server = new Server(
  { name: "rag-kit", version: "0.2.0" },
  { capabilities: { tools: {} } }
);

registerRagKitHandlers(server);

async function main() {
  try {
    await storeState.initStoreFromDisk();
    console.error(
      `[rag-kit MCP] loaded ${storeState.globalStore.size} chunks from ${storeState.indexPath}`
    );
  } catch (e) {
      console.error("[rag-kit MCP] failed to load index:", e);
      process.exit(1);
  }

  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error("[rag-kit MCP] stdio ready");
}

main().catch((err) => {
  console.error("[rag-kit MCP] fatal:", err);
  process.exit(1);
});
