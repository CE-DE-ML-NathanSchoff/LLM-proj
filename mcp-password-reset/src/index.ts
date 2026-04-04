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
import { appendFile, mkdir } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { homedir } from "node:os";
import {
  CallToolRequestSchema,
  ErrorCode,
  ListToolsRequestSchema,
  McpError,
} from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import {
  assertResetEmailsAllowed,
  getAllowedEmailDomains,
} from "./allowlist.js";
import { getMicrosoftResetUrl } from "./browser.js";
import { sendResetEmail, type EmailConfig } from "./email.js";
import { sendResetSms } from "./sms.js";

// ── Environment / Config ────────────────────────────────────────────────────

function requireEnv(name: string): string {
  const val = process.env[name];
  if (!val) throw new Error(`Missing required environment variable: ${name}`);
  return val;
}

function getEmailConfig(): EmailConfig {
  return {
    host: process.env.SMTP_HOST ?? "smtp.office365.com",
    port: parseInt(process.env.SMTP_PORT ?? "587", 10),
    secure: process.env.SMTP_SECURE === "true",
    user: requireEnv("SMTP_USER"),
    pass: requireEnv("SMTP_PASS"),
    fromAddress: process.env.SMTP_FROM ?? requireEnv("SMTP_USER"),
  };
}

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

/**
 * When true: no Playwright — email/SMS the Microsoft password-reset **portal** URL only
 * (user completes CAPTCHA/security steps in the browser themselves).
 */
function isLinkOnlyMode(): boolean {
  const v = process.env.RESET_LINK_ONLY?.trim().toLowerCase();
  return v === "true" || v === "1" || v === "yes";
}

function getAuditLogPath(): string {
  const configured = process.env.RESET_AUDIT_LOG_PATH?.trim();
  if (configured) return resolve(configured);
  return join(homedir(), ".mcp-password-reset", "audit-log.jsonl");
}

async function writeAuditLog(entry: Record<string, unknown>): Promise<void> {
  const path = getAuditLogPath();
  await mkdir(dirname(path), { recursive: true });
  await appendFile(path, JSON.stringify(entry) + "\n", "utf-8");
}

// ── Tool Input Schema ───────────────────────────────────────────────────────

const ResetPasswordSchema = z.object({
  /** Full display name of the user */
  userName: z.string().min(1).describe("Full name of the user (e.g. 'Jane Smith')"),

  /** The user's Microsoft work/school email (UPN) */
  userEmail: z
    .string()
    .email()
    .describe("The user's Microsoft 365 / Azure AD email address (e.g. jane@contoso.com)"),

  /**
   * Where to send the reset link.
   * If omitted, sends to `userEmail`.
   * Useful when the account is locked and the user can't access their work email.
   */
  deliveryEmail: z
    .string()
    .email()
    .optional()
    .describe(
      "Optional: personal or alternate email to receive the reset link. " +
        "Defaults to the user's work email."
    ),

  /**
   * Custom tenant SSPR URL (optional).
   * Defaults to https://aka.ms/sspr (Microsoft global SSPR portal).
   * Enterprise tenants may have a custom URL like:
   *   https://login.microsoftonline.com/<tenant>/oauth2/v2.0/...
   */
  tenantSsprUrl: z
    .string()
    .url()
    .optional()
    .describe("Optional: custom SSPR URL for your tenant. Defaults to https://aka.ms/sspr"),

  /** University or IT landing page (optional). The browser follows likely reset/sign-in links to Microsoft. */
  universityPortalUrl: z
    .string()
    .url()
    .optional()
    .describe(
      "Optional: your school's IT / help page URL. The tool will try to reach Microsoft's sign-in or SSPR from there."
    ),

  /** E.164 phone number for SMS (e.g. +15551234567). Requires Twilio env vars. */
  deliveryPhone: z
    .string()
    .min(10)
    .optional()
    .describe(
      "Optional: mobile number in E.164 format (e.g. +1...). Sends the reset link by SMS via Twilio in addition to email."
    ),
});

type ResetPasswordInput = z.infer<typeof ResetPasswordSchema>;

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
    // Validate input
    const parseResult = ResetPasswordSchema.safeParse(args);
    if (!parseResult.success) {
      throw new McpError(
        ErrorCode.InvalidParams,
        `Invalid parameters: ${parseResult.error.message}`
      );
    }

    const input: ResetPasswordInput = parseResult.data;
    const deliveryEmail = input.deliveryEmail ?? input.userEmail;
    const fallbackUrl =
      input.universityPortalUrl ?? input.tenantSsprUrl ?? "https://aka.ms/sspr";
    const maxAttempts = getMaxAttempts();
    const headless = getHeadlessMode();
    const linkOnly = isLinkOnlyMode();

    assertResetEmailsAllowed(
      input.userEmail,
      deliveryEmail,
      getAllowedEmailDomains()
    );

    console.error(
      `[MCP] reset_password called for ${input.userName} <${input.userEmail}> → sending to ${deliveryEmail}`
    );

    let resetUrlForDelivery: string;
    let attemptsUsed = 0;

    if (linkOnly) {
      resetUrlForDelivery = (
        input.tenantSsprUrl?.trim() ||
        process.env.RESET_DEFAULT_PORTAL_URL?.trim() ||
        ""
      ).trim();
      if (!resetUrlForDelivery) {
        throw new McpError(
          ErrorCode.InvalidParams,
          "Link-only mode (RESET_LINK_ONLY=true): provide tenantSsprUrl on the tool call or set RESET_DEFAULT_PORTAL_URL in MCP env."
        );
      }
      attemptsUsed = 1;
      console.error(
        `[MCP] link-only: emailing portal URL (no browser): ${resetUrlForDelivery}`
      );
    } else {
      // Step 1: Run browser automation to get the reset URL (with retries)
      let ssprResult = await getMicrosoftResetUrl({
        userEmail: input.userEmail,
        tenantLoginUrl: input.tenantSsprUrl,
        universityPortalUrl: input.universityPortalUrl,
        headless,
      });
      attemptsUsed++;
      while (attemptsUsed < maxAttempts && (!ssprResult.success || !ssprResult.resetUrl)) {
        ssprResult = await getMicrosoftResetUrl({
          userEmail: input.userEmail,
          tenantLoginUrl: input.tenantSsprUrl,
          universityPortalUrl: input.universityPortalUrl,
          headless,
        });
        attemptsUsed++;
      }

      if (!ssprResult.success || !ssprResult.resetUrl) {
        await writeAuditLog({
          event: "reset_password_failed",
          deliveryMode: "automated",
          userName: input.userName,
          userEmail: input.userEmail,
          deliveryEmail,
          attemptsUsed,
          maxAttempts,
          error: ssprResult.error ?? "Unknown error during SSPR navigation.",
          lastAttemptUrl: ssprResult.lastUrl ?? null,
          fallbackUrl,
          timestamp: new Date().toISOString(),
        });
        return {
          content: [
            {
              type: "text",
              text: JSON.stringify({
                success: false,
                error: ssprResult.error ?? "Unknown error during SSPR navigation.",
                hint:
                  "The SSPR portal may require CAPTCHA/HIP or MFA. Use RESET_HEADLESS=false, " +
                  "RESET_MANUAL_PAUSE_MS=120000 to solve CAPTCHA in the browser window after email is filled, " +
                  "or set RESET_DEBUG_SCREENSHOT_DIR to capture PNGs. " +
                  "Or set RESET_LINK_ONLY=true to email the portal URL without browser automation.",
                screenshotAvailable: !!ssprResult.screenshotBase64,
                attemptsUsed,
                maxAttempts,
                lastAttemptUrl: ssprResult.lastUrl ?? null,
                fallbackUrl,
              }),
            },
          ],
          isError: true,
        };
      }

      resetUrlForDelivery = ssprResult.resetUrl;
    }

    // Step 2: Email and/or SMS the reset URL
    try {
      const emailConfig = getEmailConfig();
      await sendResetEmail({
        toEmail: deliveryEmail,
        userName: input.userName,
        resetUrl: resetUrlForDelivery,
        config: emailConfig,
      });

      let smsStatus: "skipped" | "sent" | "failed" = "skipped";
      let smsError: string | undefined;
      if (input.deliveryPhone?.trim()) {
        try {
          await sendResetSms({
            toE164: input.deliveryPhone.trim(),
            userName: input.userName,
            resetUrl: resetUrlForDelivery,
          });
          smsStatus = "sent";
        } catch (smsErr) {
          smsStatus = "failed";
          smsError = smsErr instanceof Error ? smsErr.message : String(smsErr);
        }
      }

      await writeAuditLog({
        event: "reset_password_success",
        deliveryMode: linkOnly ? "link_only" : "automated",
        userName: input.userName,
        userEmail: input.userEmail,
        deliveryEmail,
        deliveryPhone: input.deliveryPhone?.trim() ?? null,
        attemptsUsed,
        maxAttempts,
        smsStatus,
        resetUrl: resetUrlForDelivery,
        timestamp: new Date().toISOString(),
      });
      return {
        content: [
          {
            type: "text",
            text: JSON.stringify({
              success: true,
              deliveryMode: linkOnly ? "link_only" : "automated",
              message: `Password reset link sent to ${deliveryEmail}` +
                (smsStatus === "sent" ? ` and by SMS to ${input.deliveryPhone?.trim()}.` : "."),
              userName: input.userName,
              userEmail: input.userEmail,
              deliveryEmail,
              deliveryPhone: input.deliveryPhone?.trim() ?? null,
              smsStatus,
              ...(smsError ? { smsError } : {}),
              attemptsUsed,
              maxAttempts,
              resetUrl: resetUrlForDelivery,
              timestamp: new Date().toISOString(),
            }),
          },
        ],
      };
    } catch (emailErr) {
      const emailMessage =
        emailErr instanceof Error ? emailErr.message : String(emailErr);

      if (input.deliveryPhone?.trim()) {
        try {
          await sendResetSms({
            toE164: input.deliveryPhone.trim(),
            userName: input.userName,
            resetUrl: resetUrlForDelivery,
          });
          return {
            content: [
              {
                type: "text",
                text: JSON.stringify({
                  success: true,
                  partial: true,
                  message: `Email failed, but SMS was sent to ${input.deliveryPhone.trim()}.`,
                  emailError: emailMessage,
                  userName: input.userName,
                  userEmail: input.userEmail,
                  attemptsUsed,
                  maxAttempts,
                  resetUrl: resetUrlForDelivery,
                  timestamp: new Date().toISOString(),
                }),
              },
            ],
          };
        } catch {
          /* fall through */
        }
      }

      await writeAuditLog({
        event: "reset_password_delivery_failed",
        deliveryMode: linkOnly ? "link_only" : "automated",
        userName: input.userName,
        userEmail: input.userEmail,
        deliveryEmail,
        attemptsUsed,
        maxAttempts,
        emailError: emailMessage,
        resetUrl: resetUrlForDelivery,
        fallbackUrl,
        timestamp: new Date().toISOString(),
      });
      return {
        content: [
          {
            type: "text",
            text: JSON.stringify({
              success: false,
              phase: "email_delivery",
              error: emailMessage,
              resetUrl: resetUrlForDelivery,
              fallbackUrl,
              note: "The reset URL was captured but email delivery failed. The URL is included above for manual delivery.",
            }),
          },
        ],
        isError: true,
      };
    }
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
