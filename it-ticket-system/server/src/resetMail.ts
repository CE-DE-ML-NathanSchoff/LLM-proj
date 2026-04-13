import nodemailer from "nodemailer";
import type { Transporter } from "nodemailer";

export function getAllowedDomains(): string[] {
  const raw = process.env.RESET_ALLOWED_EMAIL_DOMAINS?.trim();
  if (!raw) return [];
  return raw
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
}

function domainOf(email: string): string {
  const at = email.lastIndexOf("@");
  if (at < 1 || at === email.length - 1) throw new Error(`Invalid email: ${email}`);
  return email.slice(at + 1).toLowerCase();
}

function domainAllowed(domain: string, list: string[]): boolean {
  return list.some((a) => domain === a || domain.endsWith("." + a));
}

/** If RESET_ALLOWED_EMAIL_DOMAINS is set, both addresses must match. */
export function assertEmailsAllowed(userEmail: string, deliveryEmail: string): void {
  const list = getAllowedDomains();
  if (list.length === 0) return;
  for (const [label, em] of [
    ["userEmail", userEmail],
    ["deliveryEmail", deliveryEmail],
  ] as const) {
    const d = domainOf(em);
    if (!domainAllowed(d, list)) {
      throw new Error(`${label} domain "${d}" is not in RESET_ALLOWED_EMAIL_DOMAINS`);
    }
  }
}

export interface SmtpConfig {
  host: string;
  port: number;
  secure: boolean;
  user: string;
  pass: string;
  fromAddress: string;
}

/** True when using Gmail / Google Workspace SMTP (not host-based Office365 defaults). */
function useGmailSmtp(): boolean {
  const svc = process.env.SMTP_SERVICE?.trim().toLowerCase();
  if (svc === "gmail" || svc === "google") return true;
  const host = (process.env.SMTP_HOST ?? "").trim().toLowerCase();
  return host === "smtp.gmail.com" || host.endsWith(".gmail.com");
}

export function loadSmtpConfig(): SmtpConfig {
  const user = process.env.SMTP_USER?.trim();
  const pass = process.env.SMTP_PASS?.trim();
  if (!user || !pass) throw new Error("SMTP_USER and SMTP_PASS are required");
  if (useGmailSmtp()) {
    return {
      host: "smtp.gmail.com",
      port: 587,
      secure: false,
      user,
      pass,
      fromAddress: process.env.SMTP_FROM?.trim() || user,
    };
  }
  return {
    host: process.env.SMTP_HOST ?? "smtp.office365.com",
    port: parseInt(process.env.SMTP_PORT ?? "587", 10),
    secure: process.env.SMTP_SECURE === "true",
    user,
    pass,
    fromAddress: process.env.SMTP_FROM?.trim() || user,
  };
}

/** Nodemailer transport: uses built-in Gmail preset when SMTP_SERVICE=gmail or host is smtp.gmail.com. */
export function createSmtpTransporter(config: SmtpConfig): Transporter {
  if (useGmailSmtp() || config.host.toLowerCase() === "smtp.gmail.com") {
    return nodemailer.createTransport({
      service: "gmail",
      auth: { user: config.user, pass: config.pass },
    });
  }
  return nodemailer.createTransport({
    host: config.host,
    port: config.port,
    secure: config.secure,
    auth: { user: config.user, pass: config.pass },
  });
}

export function getPortalUrl(override?: string): string {
  const u = (override ?? process.env.RESET_DEFAULT_PORTAL_URL ?? "").trim();
  if (!u) throw new Error("Set RESET_DEFAULT_PORTAL_URL or pass portalUrl in the JSON body");
  try {
    new URL(u);
  } catch {
    throw new Error("Invalid portal URL");
  }
  return u;
}

export async function sendPasswordResetLink(opts: {
  toEmail: string;
  userName: string;
  resetUrl: string;
}): Promise<void> {
  const config = loadSmtpConfig();
  const transporter = createSmtpTransporter(config);

  const { toEmail, userName, resetUrl } = opts;

  await transporter.sendMail({
    from: `"IT Help Desk" <${config.fromAddress}>`,
    to: toEmail,
    subject: "Your Password Reset Link",
    text: `Hi ${userName},\n\nUse this link to reset your Microsoft password on the official site:\n${resetUrl}\n\nComplete any verification steps (including security checks) in your browser.\n\nIf you did not request this, contact IT support.\n`,
    html: `<p>Hi <strong>${escapeHtml(userName)}</strong>,</p>
<p>Use the link below to open the Microsoft password reset page. Complete verification in your browser.</p>
<p><a href="${encodeURI(resetUrl)}">Reset my password</a></p>
<p style="color:#666;font-size:14px;">Or copy: <code>${escapeHtml(resetUrl)}</code></p>`,
  });
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}
