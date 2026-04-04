import nodemailer from "nodemailer";

import type { RagQueryResult } from "./rag.js";

function requireEnv(name: string): string {
  const val = process.env[name];
  if (!val) throw new Error(`Missing required environment variable: ${name}`);
  return val;
}

export function getSmtpConfigOrThrow(): {
  host: string;
  port: number;
  secure: boolean;
  user: string;
  pass: string;
  fromAddress: string;
} {
  return {
    host: process.env.SMTP_HOST ?? "smtp.office365.com",
    port: parseInt(process.env.SMTP_PORT ?? "587", 10),
    secure: process.env.SMTP_SECURE === "true",
    user: requireEnv("SMTP_USER"),
    pass: requireEnv("SMTP_PASS"),
    fromAddress: process.env.SMTP_FROM ?? requireEnv("SMTP_USER"),
  };
}

/**
 * Email retrieved RAG chunks (evidence) to a user — same SMTP_* env as password-reset MCP.
 */
export async function sendRagDigestEmail(options: {
  toEmail: string;
  subject: string;
  query: string;
  result: RagQueryResult;
}): Promise<void> {
  const cfg = getSmtpConfigOrThrow();
  const transporter = nodemailer.createTransport({
    host: cfg.host,
    port: cfg.port,
    secure: cfg.secure,
    auth: { user: cfg.user, pass: cfg.pass },
  });

  const lines = options.result.chunks.map(
    (c, i) =>
      `--- Source ${i + 1}: ${c.sourceId} ---\n${c.text}\n`
  );
  const textBody = [
    `Your question: ${options.query}`,
    "",
    "Retrieved passages:",
    "",
    ...lines,
  ].join("\n");

  const htmlChunks = options.result.chunks
    .map(
      (c, i) =>
        `<div style="margin-bottom:16px;border-left:3px solid #0078d4;padding-left:12px;">
        <p style="color:#666;font-size:12px;margin:0 0 8px 0;">Source ${i + 1}: <code>${escapeHtml(c.sourceId)}</code></p>
        <pre style="white-space:pre-wrap;font-family:inherit;margin:0;">${escapeHtml(c.text)}</pre>
        </div>`
    )
    .join("");

  const htmlBody = `
    <div style="font-family: Arial, sans-serif; max-width: 720px; margin: 0 auto;">
      <p><strong>Your question:</strong> ${escapeHtml(options.query)}</p>
      <h3 style="color:#0078d4;">Retrieved passages</h3>
      ${htmlChunks}
    </div>`;

  await transporter.sendMail({
    from: `"RAG digest" <${cfg.fromAddress}>`,
    to: options.toEmail,
    subject: options.subject,
    text: textBody,
    html: htmlBody,
  });
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}
