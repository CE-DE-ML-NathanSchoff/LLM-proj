import { ErrorCode, McpError } from "@modelcontextprotocol/sdk/types.js";

/**
 * Comma-separated allowed email domains in RESET_ALLOWED_EMAIL_DOMAINS (e.g. "contoso.com,student.university.edu").
 * Empty / unset = no restriction (backward compatible).
 * Matching: exact domain or subdomains (e.g. allowlist "university.edu" allows mail.cs.university.edu).
 */
export function getAllowedEmailDomains(): string[] {
  const raw = process.env.RESET_ALLOWED_EMAIL_DOMAINS?.trim();
  if (!raw) return [];
  return raw
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
}

function domainOfEmail(email: string): string {
  const at = email.lastIndexOf("@");
  if (at < 1 || at === email.length - 1) {
    throw new McpError(ErrorCode.InvalidParams, `Invalid email address: ${email}`);
  }
  return email.slice(at + 1).toLowerCase();
}

function isDomainAllowed(domain: string, allowed: string[]): boolean {
  return allowed.some((a) => domain === a || domain.endsWith("." + a));
}

export function assertEmailAllowed(email: string, label: string, allowed: string[]): void {
  if (allowed.length === 0) return;
  const domain = domainOfEmail(email);
  if (!isDomainAllowed(domain, allowed)) {
    throw new McpError(
      ErrorCode.InvalidParams,
      `${label} domain "${domain}" is not in RESET_ALLOWED_EMAIL_DOMAINS.`
    );
  }
}

/** Validate work email and delivery email when an allowlist is configured. */
export function assertResetEmailsAllowed(
  userEmail: string,
  deliveryEmail: string,
  allowed: string[]
): void {
  assertEmailAllowed(userEmail, "userEmail", allowed);
  assertEmailAllowed(deliveryEmail, "deliveryEmail", allowed);
}
