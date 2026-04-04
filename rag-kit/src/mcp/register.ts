import { readFile } from "node:fs/promises";
import { resolve } from "node:path";

import type { Server } from "@modelcontextprotocol/sdk/server/index.js";
import {
  CallToolRequestSchema,
  ErrorCode,
  ListToolsRequestSchema,
  McpError,
} from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";

import { sendRagDigestEmail } from "../email-digest.js";
import { ingestDocuments, retrieveContext } from "../rag.js";
import * as storeState from "./store-state.js";

const IngestSchema = z.object({
  filePath: z.string().min(1).describe("Absolute or relative path to a UTF-8 text / markdown file"),
  sourceId: z
    .string()
    .optional()
    .describe("Logical id for citations (defaults to the file path)"),
});

const QuerySchema = z.object({
  query: z.string().min(1).describe("User question or search query"),
  topK: z.number().int().min(1).max(20).optional().describe("Number of chunks to return (default 5)"),
});

const RemoveSourceSchema = z.object({
  sourceId: z.string().min(1).describe("The sourceId / citation id to remove (same as used when ingesting)"),
});

const EmailRetrievalSchema = z.object({
  toEmail: z.string().email().describe("Recipient email for the retrieved passages"),
  query: z.string().min(1).describe("Search question — same as rag_retrieve"),
  topK: z.number().int().min(1).max(20).optional().describe("Number of chunks to include (default 5)"),
  subject: z.string().min(1).optional().describe("Email subject (default derived from query)"),
});

/** Register ListTools + CallTool handlers on a Server instance (stdio or HTTP transport). */
export function registerRagKitHandlers(server: Server): void {
  server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: [
      {
        name: "rag_ingest_file",
        description:
          "Chunk and index a UTF-8 text or markdown file. Persists to RAG_INDEX_PATH on disk. " +
          "Requires OPENAI_API_KEY. Re-ingesting the same sourceId replaces that source's chunks.",
        inputSchema: {
          type: "object",
          properties: {
            filePath: { type: "string", description: "Path to the file" },
            sourceId: { type: "string", description: "Optional citation id" },
          },
          required: ["filePath"],
        },
      },
      {
        name: "rag_retrieve",
        description:
          "Given a question, return the most relevant text chunks from the indexed corpus. " +
          "Pass these chunks into the model context and answer using them as ground truth.",
        inputSchema: {
          type: "object",
          properties: {
            query: { type: "string" },
            topK: { type: "number", description: "Default 5" },
          },
          required: ["query"],
        },
      },
      {
        name: "rag_remove_source",
        description:
          "Remove all chunks for a given sourceId from the index and save to disk. " +
          "Use the same sourceId string used when ingesting (or the resolved file path).",
        inputSchema: {
          type: "object",
          properties: {
            sourceId: { type: "string", description: "Source id to purge" },
          },
          required: ["sourceId"],
        },
      },
      {
        name: "rag_email_retrieval",
        description:
          "Run RAG retrieval for a query and email the top matching passages to the user. " +
          "Requires SMTP_USER, SMTP_PASS (and optional SMTP_HOST, etc.) like the password-reset MCP.",
        inputSchema: {
          type: "object",
          properties: {
            toEmail: { type: "string", description: "Where to send the digest" },
            query: { type: "string", description: "Question to search the index" },
            topK: { type: "number", description: "Default 5" },
            subject: { type: "string", description: "Optional subject line" },
          },
          required: ["toEmail", "query"],
        },
      },
      {
        name: "rag_stats",
        description: "Return chunk count and active index file path.",
        inputSchema: { type: "object", properties: {}, required: [] },
      },
      {
        name: "rag_clear",
        description: "Clear all chunks and persist an empty index to disk.",
        inputSchema: { type: "object", properties: {}, required: [] },
      },
    ],
  }));

  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    const { name, arguments: raw } = request.params;
    const { globalStore, indexPath } = storeState;

    if (name === "rag_stats") {
      return {
        content: [
          {
            type: "text",
            text: JSON.stringify({
              chunkCount: globalStore.size,
              indexPath,
            }),
          },
        ],
      };
    }

    if (name === "rag_clear") {
      globalStore.clear();
      await storeState.persistStore();
      return {
        content: [
          {
            type: "text",
            text: JSON.stringify({ cleared: true, indexPath }),
          },
        ],
      };
    }

    if (name === "rag_remove_source") {
      const parsed = RemoveSourceSchema.safeParse(raw);
      if (!parsed.success) {
        throw new McpError(ErrorCode.InvalidParams, parsed.error.message);
      }
      const before = globalStore.size;
      globalStore.removeBySourceId(parsed.data.sourceId);
      const removed = before - globalStore.size;
      await storeState.persistStore();
      return {
        content: [
          {
            type: "text",
            text: JSON.stringify({
              ok: true,
              sourceId: parsed.data.sourceId,
              chunksRemoved: removed,
              storeSize: globalStore.size,
              indexPath,
            }),
          },
        ],
      };
    }

    if (name === "rag_ingest_file") {
      const parsed = IngestSchema.safeParse(raw);
      if (!parsed.success) {
        throw new McpError(ErrorCode.InvalidParams, parsed.error.message);
      }
      const { filePath, sourceId } = parsed.data;
      const path = resolve(filePath);
      let text: string;
      try {
        text = await readFile(path, "utf-8");
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        throw new McpError(ErrorCode.InvalidParams, `Cannot read file: ${msg}`);
      }
      const sid = sourceId ?? path;
      globalStore.removeBySourceId(sid);
      const { chunksAdded } = await ingestDocuments(
        globalStore,
        [{ sourceId: sid, text }],
        {}
      );
      await storeState.persistStore();
      return {
        content: [
          {
            type: "text",
            text: JSON.stringify({
              ok: true,
              sourceId: sid,
              chunksAdded,
              storeSize: globalStore.size,
              indexPath,
            }),
          },
        ],
      };
    }

    if (name === "rag_retrieve") {
      const parsed = QuerySchema.safeParse(raw);
      if (!parsed.success) {
        throw new McpError(ErrorCode.InvalidParams, parsed.error.message);
      }
      const { query, topK } = parsed.data;
      if (globalStore.size === 0) {
        return {
          content: [
            {
              type: "text",
              text: JSON.stringify({
                warning: "Vector store is empty. Ingest files with rag_ingest_file first.",
                chunks: [],
              }),
            },
          ],
        };
      }
      const result = await retrieveContext(globalStore, query, topK ?? 5);
      return {
        content: [
          {
            type: "text",
            text: JSON.stringify(result, null, 2),
          },
        ],
      };
    }

    if (name === "rag_email_retrieval") {
      const parsed = EmailRetrievalSchema.safeParse(raw);
      if (!parsed.success) {
        throw new McpError(ErrorCode.InvalidParams, parsed.error.message);
      }
      const { toEmail, query, topK, subject } = parsed.data;
      if (globalStore.size === 0) {
        throw new McpError(
          ErrorCode.InvalidParams,
          "Vector store is empty. Ingest files with rag_ingest_file before emailing retrieval results."
        );
      }
      let result;
      try {
        result = await retrieveContext(globalStore, query, topK ?? 5);
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        throw new McpError(ErrorCode.InternalError, `RAG retrieval failed: ${msg}`);
      }
      try {
        await sendRagDigestEmail({
          toEmail,
          query,
          result,
          subject: subject ?? `RAG results: ${query.slice(0, 60)}${query.length > 60 ? "…" : ""}`,
        });
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        throw new McpError(
          ErrorCode.InternalError,
          `Email failed (check SMTP_* env): ${msg}`
        );
      }
      return {
        content: [
          {
            type: "text",
            text: JSON.stringify({
              ok: true,
              toEmail,
              query,
              chunksEmailed: result.chunks.length,
              indexPath,
            }),
          },
        ],
      };
    }

    throw new McpError(ErrorCode.MethodNotFound, `Unknown tool: ${name}`);
  });
}
