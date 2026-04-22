# MCP Password Reset Server

An MCP (Model Context Protocol) server that automates Microsoft 365 / Azure AD
**Self-Service Password Reset (SSPR)** for enterprise users.

## What It Does

1. Accepts user info (name + work email)
2. Opens a headless Chromium browser via Playwright
3. Navigates Microsoft's SSPR portal (`https://aka.ms/sspr`) or starts from a university IT portal
4. Clicks through to the verification step and captures the reset session URL
5. Emails the reset link to the user's work email **or** a personal/alternate email
6. Optionally sends the same link by SMS (Twilio) when `deliveryPhone` is provided

---

## Tools Exposed

### `reset_password`
| Parameter | Type | Required | Description |
|---|---|---|---|
| `userName` | string | ✅ | Full display name of the user |
| `userEmail` | string | ✅ | Microsoft 365 UPN / work email |
| `deliveryEmail` | string | ❌ | Alternate email to receive link (defaults to `userEmail`) |
| `tenantSsprUrl` | string | ❌ | Custom SSPR URL (defaults to `https://aka.ms/sspr`) |
| `universityPortalUrl` | string | ❌ | School IT/help URL to open first and follow reset/sign-in links |
| `deliveryPhone` | string | ❌ | E.164 mobile number (e.g. `+15551234567`) for optional SMS delivery |

### `check_server_health`
Returns server status and version. No parameters required.

---

## Prerequisites

- **Node.js** 18 or later
- **npm** 9 or later
- An SMTP account (Microsoft 365, Gmail, or any SMTP relay)
- Microsoft SSPR must be **enabled** in your Azure AD tenant

---

## Setup

### 1. Install dependencies

```bash
cd mcp-password-reset
npm install
npx playwright install chromium
```

### 2. Configure environment

```bash
cp .env.example .env
# Edit .env with your SMTP credentials
```

### 3. Build

```bash
npm run build
```

### 4. Add to Claude Desktop

Edit your Claude Desktop config file:
- **macOS**: `~/Library/Application Support/Claude/claude_desktop_config.json`
- **Windows**: `%APPDATA%\Claude\claude_desktop_config.json`

```json
{
  "mcpServers": {
    "password-reset": {
      "command": "node",
      "args": ["/absolute/path/to/mcp-password-reset/dist/index.js"],
      "env": {
        "SMTP_HOST": "smtp.office365.com",
        "SMTP_PORT": "587",
        "SMTP_SECURE": "false",
        "SMTP_USER": "helpdesk@yourcompany.com",
        "SMTP_PASS": "your-app-password",
        "SMTP_FROM": "helpdesk@yourcompany.com",
        "RESET_ALLOWED_EMAIL_DOMAINS": "yourcompany.com",
        "TWILIO_ACCOUNT_SID": "",
        "TWILIO_AUTH_TOKEN": "",
        "TWILIO_PHONE_NUMBER": ""
      }
    }
  }
}
```

Restart Claude Desktop.

---

## Usage Example (in Claude)

> "Please reset the password for Jane Smith, her email is jane.smith@contoso.com.
>  Send the link to her personal email: jane.personal@gmail.com"

Claude can call `reset_password` with:
```json
{
  "userName": "Jane Smith",
  "userEmail": "jane.smith@contoso.com",
  "deliveryEmail": "jane.personal@gmail.com",
  "universityPortalUrl": "https://it.university.edu/password-help",
  "deliveryPhone": "+15551234567"
}
```

---

## Customization

### Custom Tenant SSPR URL

Many enterprises have a branded login URL. Pass it via `tenantSsprUrl`:

```
https://login.microsoftonline.com/YOUR_TENANT_ID/oauth2/v2.0/authorize?...
```

Or your IT portal's password reset page if it wraps SSPR.

### Email Domain Allowlist

Set `RESET_ALLOWED_EMAIL_DOMAINS` to restrict `userEmail` and `deliveryEmail`, for example:

```bash
RESET_ALLOWED_EMAIL_DOMAINS=university.edu,students.university.edu
```

If unset, domain restrictions are disabled.

**Gmail as SMTP:** Set **`SMTP_SERVICE=gmail`** (or **`SMTP_HOST=smtp.gmail.com`**). Use **`SMTP_USER`** = your Gmail address and **`SMTP_PASS`** = a [Google App Password](https://support.google.com/accounts/answer/185833) (with 2-Step Verification enabled), not your normal password. If you use the allowlist, include **`gmail.com`** for personal Gmail recipients.

**Sender vs recipient (e.g. testerkit bot + ticket user):** `SMTP_USER` / `SMTP_FROM` only control **which account sends** mail (your bot, e.g. `noreply@testerkit…`). They are **not** the inbox that receives the reset link. The **To** address comes entirely from the tool call:

| Ticket field (`/api/tickets`) | `reset_password` argument |
|------------------------------|-----------------------------|
| `fullName` | `userName` |
| `userEmail` | `userEmail` (required — Microsoft work/school UPN for SSPR) |
| `deliveryEmail` if set | `deliveryEmail` — link is sent **here** |
| `deliveryEmail` empty | omit `deliveryEmail` — link is sent to `userEmail` |

So: put the bot credentials in MCP **env**; when calling the tool from a ticket, pass **`deliveryEmail` from the ticket** if the user gave an alternate address, otherwise rely on **`userEmail`** from the ticket. **`RESET_ALLOWED_EMAIL_DOMAINS`** applies to those recipient addresses (and the work `userEmail`), not to the bot sender domain.

### Extending the Browser Flow

Edit `src/browser.ts` to handle:
- **CAPTCHA** pages (you may need a CAPTCHA-solving service or manual bypass)
- **MFA prompts** (Microsoft Authenticator flow)
- **Custom identity providers** (Okta, Ping, ADFS)

---

## Architecture

```
Claude / AI Agent
      │
      │ MCP (stdio)
      ▼
┌─────────────────────┐
│  MCP Server         │
│  (src/index.ts)     │
│                     │
│  tool: reset_password
└──────┬──────────────┘
       │
       ├──► browser.ts  (Playwright → Microsoft SSPR portal)
       │         └── captures reset session URL
       │
       └──► email.ts    (Nodemailer → SMTP)
                 └── sends reset link to user
```

---

## Security Notes

- This server should be deployed **internally only** (not exposed to the internet)
- Use an **app password** or **OAuth2 SMTP** for the sending account, not your main password
- Restrict which users / roles can trigger this MCP tool in your deployment
- All activity should be logged for your IT audit trail
- Consider adding an allowlist of domains to restrict which emails can be targeted

---

## Troubleshooting

| Issue | Fix |
|---|---|
| "Could not locate email input" | Microsoft updated their SSPR UI — update selectors in `browser.ts` |
| Browser hangs on CAPTCHA | Set `headless: false` temporarily and solve manually; or use a CAPTCHA service |
| SMTP auth failed | Use an App Password, not your account password; check 2FA settings |
| SSPR not available | Verify SSPR is enabled in Azure AD → Password Reset settings |
