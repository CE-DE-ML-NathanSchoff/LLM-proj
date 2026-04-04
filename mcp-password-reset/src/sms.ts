/**
 * Optional SMS delivery via Twilio REST API (no extra npm dependency).
 */

export interface SendResetSmsOptions {
  toE164: string;
  userName: string;
  resetUrl: string;
}

function requireTwilioEnv(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`Missing ${name} (required for SMS delivery)`);
  return v;
}

/**
 * Sends a short password-reset notification SMS.
 */
export async function sendResetSms(options: SendResetSmsOptions): Promise<void> {
  const accountSid = requireTwilioEnv("TWILIO_ACCOUNT_SID");
  const authToken = requireTwilioEnv("TWILIO_AUTH_TOKEN");
  const from = requireTwilioEnv("TWILIO_PHONE_NUMBER");

  const bodyText = `Hi ${options.userName}, your password reset link: ${options.resetUrl}`;

  const form = new URLSearchParams({
    To: options.toE164,
    From: from,
    Body: bodyText.slice(0, 1600),
  });

  const auth = Buffer.from(`${accountSid}:${authToken}`).toString("base64");
  const url = `https://api.twilio.com/2010-04-01/Accounts/${accountSid}/Messages.json`;

  const res = await fetch(url, {
    method: "POST",
    headers: {
      Authorization: `Basic ${auth}`,
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: form.toString(),
  });

  if (!res.ok) {
    const errBody = await res.text();
    throw new Error(`Twilio SMS failed (${res.status}): ${errBody}`);
  }
}
