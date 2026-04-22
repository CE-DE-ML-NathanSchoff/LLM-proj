import type { Server } from "@modelcontextprotocol/sdk/server/index.js";
import {
  CallToolRequestSchema,
  ErrorCode,
  ListToolsRequestSchema,
  McpError,
} from "@modelcontextprotocol/sdk/types.js";
import { join, resolve } from "node:path";
import { homedir } from "node:os";
import { getAllowedEmailDomains } from "./allowlist.js";
import { deliverPasswordReset, isLinkOnlyMode } from "./deliver.js";
import { ResetPasswordSchema } from "./resetSchema.js";

function getMaxAttempts(): number {
  const raw = process.env.RESET_MAX_ATTEMPTS?.trim();
  if (!raw) return 4;
  const n = parseInt(raw, 10);
  if (!Number.isFinite(n)) return 4;
  return Math.min(10, Math.max(1, n));
}

function getHeadlessMode(): boolean {
  return process.env.RESET_HEADLESS !== "false";
}

export function getAuditLogPath(): string {
  const configured = process.env.RESET_AUDIT_LOG_PATH?.trim();
  if (configured) return resolve(configured);
  return join(homedir(), ".mcp-password-reset", "audit-log.jsonl");
}

export function registerPasswordResetHandlers(server: Server): void {
  server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: [
      {
        name: "reset_password",
        description:
          "Sends the Microsoft password-reset portal link by email (and optional SMS). " +
          "Playwright is skipped unless RESET_LINK_ONLY=false (default is link-only).",
        inputSchema: {
          type: "object",
          properties: {
            userName: { type: "string" },
            userEmail: { type: "string" },
            deliveryEmail: { type: "string" },
            tenantSsprUrl: { type: "string" },
            universityPortalUrl: { type: "string" },
            deliveryPhone: { type: "string" },
          },
          required: ["userName", "userEmail"],
        },
      },
      {
        name: "check_server_health",
        description: "Returns the health status of the MCP password reset server.",
        inputSchema: { type: "object", properties: {}, required: [] },
      },
    ],
  }));

  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    const { name, arguments: args } = request.params;

    if (name === "check_server_health") {
      const allowedDomains = getAllowedEmailDomains();
      return {
        content: [
          {
            type: "text",
            text: JSON.stringify({
              status: "ok",
              server: "mcp-password-reset",
              version: "1.2.0",
              emailDomainAllowlistEnabled: allowedDomains.length > 0,
              emailDomainAllowlistCount: allowedDomains.length,
              resetLinkOnly: isLinkOnlyMode(),
              defaultPortalUrlConfigured: Boolean(
                process.env.RESET_DEFAULT_PORTAL_URL?.trim()
              ),
              maxAttempts: getMaxAttempts(),
              headless: getHeadlessMode(),
              auditLogPath: getAuditLogPath(),
              timestamp: new Date().toISOString(),
            }),
          },
        ],
      };
    }

    if (name === "reset_password") {
      const parseResult = ResetPasswordSchema.safeParse(args);
      if (!parseResult.success) {
        throw new McpError(
          ErrorCode.InvalidParams,
          `Invalid parameters: ${parseResult.error.message}`
        );
      }
      const outcome = await deliverPasswordReset(parseResult.data);
      if (outcome.success) {
        return { content: [{ type: "text", text: JSON.stringify(outcome) }] };
      }
      return {
        content: [{ type: "text", text: JSON.stringify(outcome) }],
        isError: true,
      };
    }

    throw new McpError(ErrorCode.MethodNotFound, `Unknown tool: ${name}`);
  });
}
