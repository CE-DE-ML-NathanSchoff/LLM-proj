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
import { join, resolve } from "node:path";
import { homedir } from "node:os";
import {
  CallToolRequestSchema,
  ErrorCode,
  ListToolsRequestSchema,
  McpError,
} from "@modelcontextprotocol/sdk/types.js";
import {
  getAllowedEmailDomains,
} from "./allowlist.js";
import { deliverPasswordReset, isLinkOnlyMode } from "./deliver.js";
import { ResetPasswordSchema } from "./resetSchema.js";

// ── Environment / Config (health endpoint) ──────────────────────────────────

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

function getAuditLogPath(): string {
  const configured = process.env.RESET_AUDIT_LOG_PATH?.trim();
  if (configured) return resolve(configured);
  return join(homedir(), ".mcp-password-reset", "audit-log.jsonl");
}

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

// List available tools
server.setRequestHandler(ListToolsRequestSchema, async () => ({
  tools: [
    {
      name: "reset_password",
      description:
        "Sends the Microsoft password-reset portal link by email (and optional SMS). " +
        "If the server has RESET_LINK_ONLY=true, Playwright is skipped — you pass tenantSsprUrl (or set RESET_DEFAULT_PORTAL_URL). " +
        "Otherwise the browser may try to drive the SSPR flow before emailing (CAPTCHA/MFA may block automation).",
      inputSchema: {
        type: "object",
        properties: {
          userName: {
            type: "string",
            description: "Full name of the user (e.g. 'Jane Smith')",
          },
          userEmail: {
            type: "string",
            description: "The user's Microsoft 365 work email / UPN",
          },
          deliveryEmail: {
            type: "string",
            description:
              "Optional alternate email to receive the reset link (e.g. personal email). " +
              "Defaults to userEmail.",
          },
          tenantSsprUrl: {
            type: "string",
            description:
              "Microsoft password-reset portal URL, e.g. https://passwordreset.microsoftonline.com/?whr=frostburg.edu. " +
              "Required in link-only mode unless RESET_DEFAULT_PORTAL_URL is set in server env.",
          },
          universityPortalUrl: {
            type: "string",
            description:
              "Optional: university IT portal URL to open first; the tool follows links toward Microsoft sign-in/SSPR.",
          },
          deliveryPhone: {
            type: "string",
            description:
              "Optional E.164 phone for SMS (e.g. +15551234567). Configure TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, TWILIO_PHONE_NUMBER.",
          },
        },
        required: ["userName", "userEmail"],
      },
    },
    {
      name: "check_server_health",
      description: "Returns the health status of the MCP password reset server.",
      inputSchema: {
        type: "object",
        properties: {},
        required: [],
      },
    },
  ],
}));

// Handle tool calls
server.setRequestHandler(CallToolRequestSchema, async (request) => {
  const { name, arguments: args } = request.params;

  // ── Tool: check_server_health ───────────────────────────────────────────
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

  // ── Tool: reset_password ────────────────────────────────────────────────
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
      return {
        content: [{ type: "text", text: JSON.stringify(outcome) }],
      };
    }

    return {
      content: [{ type: "text", text: JSON.stringify(outcome) }],
      isError: true,
    };
  }

  throw new McpError(ErrorCode.MethodNotFound, `Unknown tool: ${name}`);
});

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
