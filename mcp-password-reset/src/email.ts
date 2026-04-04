import nodemailer from "nodemailer";

export interface EmailConfig {
  host: string;
  port: number;
  secure: boolean;
  user: string;
  pass: string;
  fromAddress: string;
}

export interface SendResetEmailOptions {
  toEmail: string;
  userName: string;
  resetUrl: string;
  config: EmailConfig;
}

/**
 * Sends the Microsoft password reset URL to the specified email address.
 */
export async function sendResetEmail(options: SendResetEmailOptions): Promise<void> {
  const { toEmail, userName, resetUrl, config } = options;

  const transporter = nodemailer.createTransport({
    host: config.host,
    port: config.port,
    secure: config.secure,
    auth: {
      user: config.user,
      pass: config.pass,
    },
  });

  await transporter.sendMail({
    from: `"IT Help Desk" <${config.fromAddress}>`,
    to: toEmail,
    subject: "Your Password Reset Link",
    text: `Hi ${userName},\n\nYour Microsoft password reset link is ready.\n\nClick here to reset your password:\n${resetUrl}\n\nThis link may expire soon — please use it promptly.\n\nIf you did not request this, please contact IT support immediately.\n\nIT Help Desk`,
    html: `
      <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px;">
        <div style="background: #0078d4; padding: 20px; border-radius: 8px 8px 0 0;">
          <h2 style="color: white; margin: 0;">Password Reset Request</h2>
        </div>
        <div style="background: #f5f5f5; padding: 24px; border-radius: 0 0 8px 8px; border: 1px solid #ddd;">
          <p style="font-size: 16px;">Hi <strong>${userName}</strong>,</p>
          <p>Your Microsoft password reset link has been retrieved. Click the button below to proceed:</p>
          <div style="text-align: center; margin: 30px 0;">
            <a href="${resetUrl}"
               style="background: #0078d4; color: white; padding: 14px 28px; border-radius: 4px;
                      text-decoration: none; font-size: 16px; font-weight: bold;">
              Reset My Password
            </a>
          </div>
          <p style="color: #666; font-size: 14px;">
            Or copy and paste this link into your browser:<br>
            <code style="background: #e8e8e8; padding: 4px 8px; border-radius: 4px; word-break: break-all;">${resetUrl}</code>
          </p>
          <hr style="border: none; border-top: 1px solid #ddd; margin: 20px 0;">
          <p style="color: #999; font-size: 12px;">
            ⚠️ This link may expire soon — please use it promptly.<br>
            If you did not request this reset, contact IT support immediately.
          </p>
        </div>
      </div>
    `,
  });
}
