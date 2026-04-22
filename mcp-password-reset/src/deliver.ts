/**
 * Core password-reset delivery (same logic as MCP tool `reset_password`).
 * Used by the stdio MCP server and by the IT ticket web server.
 */
import { appendFile, mkdir } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { homedir } from "node:os";
import { McpError } from "@modelcontextprotocol/sdk/types.js";
import {
  assertResetEmailsAllowed,
  getAllowedEmailDomains,
} from "./allowlist.js";
import { getMicrosoftResetUrl } from "./browser.js";
import { sendResetEmail } from "./email.js";
import { sendResetSms } from "./sms.js";
import type { ResetPasswordInput } from "./resetSchema.js";

export { ResetPasswordSchema, type ResetPasswordInput } from "./resetSchema.js";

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
 * When unset, default to link-only (email portal URL, no Playwright).
 * Set `RESET_LINK_ONLY=false` (or `0` / `no`) to enable browser automation for SSPR.
 */
export function isLinkOnlyMode(): boolean {
  const raw = process.env.RESET_LINK_ONLY?.trim();
  if (raw === undefined || raw === "") return true;
  const v = raw.toLowerCase();
  if (v === "false" || v === "0" || v === "no") return false;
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

export type DeliverPasswordResetSuccess = {
  success: true;
  /** True when email failed but SMS delivered (if phone was provided). */
  partial?: boolean;
  deliveryMode: "link_only" | "automated";
  message: string;
  userName: string;
  userEmail: string;
  deliveryEmail: string;
  deliveryPhone: string | null;
  smsStatus: "skipped" | "sent" | "failed";
  smsError?: string;
  emailError?: string;
  attemptsUsed: number;
  maxAttempts: number;
  resetUrl: string;
  timestamp: string;
};

export type DeliverPasswordResetFailure = {
  success: false;
  error: string;
  hint?: string;
  phase?: "sspr_navigation" | "email_delivery" | "validation";
  attemptsUsed?: number;
  maxAttempts?: number;
  lastAttemptUrl?: string | null;
  fallbackUrl?: string;
  screenshotAvailable?: boolean;
  resetUrl?: string;
  emailError?: string;
  partial?: boolean;
  note?: string;
};

export type DeliverPasswordResetResult =
  | DeliverPasswordResetSuccess
  | DeliverPasswordResetFailure;

/**
 * Run the same flow as MCP `reset_password` (browser or link-only, then email/SMS).
 */
export async function deliverPasswordReset(
  input: ResetPasswordInput
): Promise<DeliverPasswordResetResult> {
  const deliveryEmail = input.deliveryEmail ?? input.userEmail;
  const fallbackUrl =
    input.universityPortalUrl ?? input.tenantSsprUrl ?? "https://aka.ms/sspr";
  const maxAttempts = getMaxAttempts();
  const headless = getHeadlessMode();
  const linkOnly = isLinkOnlyMode();

  try {
    assertResetEmailsAllowed(
      input.userEmail,
      deliveryEmail,
      getAllowedEmailDomains()
    );
  } catch (e) {
    if (e instanceof McpError) {
      return {
        success: false,
        error: e.message,
        phase: "validation",
      };
    }
    throw e;
  }

  console.error(
    `[mcp-password-reset/deliver] ${input.userName} <${input.userEmail}> → ${deliveryEmail}`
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
      return {
        success: false,
        error:
          "Link-only mode: provide tenantSsprUrl or set RESET_DEFAULT_PORTAL_URL in env.",
        phase: "validation",
      };
    }
    attemptsUsed = 1;
    console.error(`[deliver] link-only: ${resetUrlForDelivery}`);
  } else {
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
        success: false,
        error: ssprResult.error ?? "Unknown error during SSPR navigation.",
        hint:
          "The SSPR portal may require CAPTCHA/HIP or MFA. Use RESET_HEADLESS=false, " +
          "RESET_MANUAL_PAUSE_MS=120000 to solve CAPTCHA in the browser window after email is filled, " +
          "or set RESET_DEBUG_SCREENSHOT_DIR to capture PNGs. " +
          "Or use link-only mode (default unless RESET_LINK_ONLY=false) to email the portal URL without browser automation.",
        phase: "sspr_navigation",
        screenshotAvailable: !!ssprResult.screenshotBase64,
        attemptsUsed,
        maxAttempts,
        lastAttemptUrl: ssprResult.lastUrl ?? null,
        fallbackUrl,
      };
    }

    resetUrlForDelivery = ssprResult.resetUrl;
  }

  try {
    await sendResetEmail({
      toEmail: deliveryEmail,
      userName: input.userName,
      resetUrl: resetUrlForDelivery,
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

    const timestamp = new Date().toISOString();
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
      timestamp,
    });

    return {
      success: true,
      deliveryMode: linkOnly ? "link_only" : "automated",
      message:
        `Password reset link sent to ${deliveryEmail}` +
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
      timestamp,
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
        const timestamp = new Date().toISOString();
        return {
          success: true,
          partial: true,
          deliveryMode: linkOnly ? "link_only" : "automated",
          message: `Email failed, but SMS was sent to ${input.deliveryPhone.trim()}.`,
          emailError: emailMessage,
          userName: input.userName,
          userEmail: input.userEmail,
          deliveryEmail,
          deliveryPhone: input.deliveryPhone.trim(),
          smsStatus: "sent" as const,
          attemptsUsed,
          maxAttempts,
          resetUrl: resetUrlForDelivery,
          timestamp,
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
      success: false,
      error: emailMessage,
      phase: "email_delivery",
      resetUrl: resetUrlForDelivery,
      fallbackUrl,
      note:
        "The reset URL was captured but email delivery failed. The URL may be included for manual delivery.",
    };
  }
}
