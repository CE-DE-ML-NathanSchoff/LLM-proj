import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { chromium, Browser, Page, Frame, Locator } from "playwright";

export interface MicrosoftSSPROptions {
  /** The user's Microsoft/work email (UPN) */
  userEmail: string;
  /** Microsoft / tenant SSPR entry URL (default https://aka.ms/sspr) */
  tenantLoginUrl?: string;
  /**
   * If set, the browser first opens this page (e.g. the university IT portal)
   * and follows likely “password / reset / sign in” links until it reaches
   * Microsoft login or SSPR, then continues the same username flow.
   */
  universityPortalUrl?: string;
  /** Max link-hops from the university portal (default 6) */
  portalMaxHops?: number;
  /** Milliseconds to wait for elements (default: 10000) */
  timeout?: number;
  /** Run browser in headless mode (default: true) */
  headless?: boolean;
}

export interface SSPRResult {
  success: boolean;
  resetUrl?: string;
  lastUrl?: string;
  screenshotBase64?: string;
  error?: string;
}

function isMicrosoftAuthOrSsprPage(page: Page): boolean {
  const u = page.url();
  if (
    /login\.microsoftonline\.com/i.test(u) ||
    /passwordreset\.microsoftonline\.com/i.test(u) ||
    /signup\.microsoft\.com/i.test(u) ||
    /aka\.ms\/sspr/i.test(u)
  ) {
    return true;
  }
  return false;
}

async function screenshotBase64(page: Page): Promise<string> {
  const buf = await page.screenshot();
  return buf.toString("base64");
}

function getManualPauseMs(): number {
  const v = process.env.RESET_MANUAL_PAUSE_MS?.trim();
  if (!v) return 0;
  const n = parseInt(v, 10);
  return Number.isFinite(n) ? Math.min(300000, Math.max(0, n)) : 0;
}

async function maybeWriteDebugScreenshot(page: Page, tag: string): Promise<void> {
  const dir = process.env.RESET_DEBUG_SCREENSHOT_DIR?.trim();
  if (!dir) return;
  await mkdir(dir, { recursive: true });
  const filePath = join(dir, `sspr-${tag}-${Date.now()}.png`);
  await page.screenshot({ path: filePath, fullPage: true });
  console.error(`[SSPR] Debug screenshot written: ${filePath}`);
}

const extendedEmailCssSelectors = [
  'input[id="usernameInput"]',
  'input[name="loginfmt"]',
  'input[id="i0116"]',
  'input[id="iSigninName"]',
  'input[name="UserName"]',
  'input[name="signInName"]',
  'input[name="identifier"]',
  'input[autocomplete="username"]',
  'input[type="email"]',
  'input[placeholder*="email" i]',
  'input[placeholder*="username" i]',
];

/** True if locator looks like Microsoft HIP/captcha challenge field (avoid mistaking for email). */
function isProbablyNotEmailField(loc: Locator): Promise<boolean> {
  return loc
    .evaluate((el: HTMLInputElement) => {
      const type = (el.getAttribute("type") || "").toLowerCase();
      const name = (el.getAttribute("name") || "").toLowerCase();
      const id = (el.getAttribute("id") || "").toLowerCase();
      const aria = (el.getAttribute("aria-label") || "").toLowerCase();
      if (type === "password") return true;
      if (/hip|challenge|captcha|proof|iVerify|audio|picture/i.test(name + id + aria)) return true;
      return false;
    })
    .catch(() => true);
}

/**
 * Microsoft SSPR / recovery often labels the field "Email or Username" in a table + HIP caption.
 */
async function findEmailUsernameField(page: Page): Promise<{ locator: Locator; frameUrl: string } | null> {
  const frames: Frame[] = page.frames();
  for (const frame of frames) {
    const byRole = [
      frame.getByRole("textbox", { name: /email or username/i }).first(),
      frame.getByRole("textbox", { name: /^email$/i }).first(),
      frame.getByLabel(/email or username/i).first(),
      frame.getByPlaceholder(/email|username|sign in/i).first(),
    ];
    for (const loc of byRole) {
      if ((await loc.count()) > 0 && (await loc.isVisible().catch(() => false))) {
        if (await isProbablyNotEmailField(loc)) continue;
        return { locator: loc, frameUrl: frame.url() || page.url() };
      }
    }
    for (const sel of extendedEmailCssSelectors) {
      const loc = frame.locator(sel).first();
      if ((await loc.count()) > 0 && (await loc.isVisible().catch(() => false))) {
        if (await isProbablyNotEmailField(loc)) continue;
        return { locator: loc, frameUrl: frame.url() || page.url() };
      }
    }
  }
  return null;
}

async function waitForEmailField(
  page: Page,
  maxWaitMs: number
): Promise<{ locator: Locator; frameUrl: string } | null> {
  const deadline = Date.now() + maxWaitMs;
  while (Date.now() < deadline) {
    const found = await findEmailUsernameField(page);
    if (found) return found;
    await page.waitForTimeout(1500);
  }
  return findEmailUsernameField(page);
}

async function pageHasUsernameStep(page: Page): Promise<boolean> {
  return (await findEmailUsernameField(page)) !== null;
}

async function findFirstVisibleLocatorInFrames(
  page: Page,
  selectors: string[]
): Promise<{ locator: Locator; frameUrl: string } | null> {
  const frames: Frame[] = page.frames();
  for (const frame of frames) {
    for (const selector of selectors) {
      const loc = frame.locator(selector).first();
      if ((await loc.count()) > 0 && (await loc.isVisible().catch(() => false))) {
        return { locator: loc, frameUrl: frame.url() || page.url() };
      }
    }
  }
  return null;
}

/**
 * From a university or vendor landing page, click through to Microsoft SSO / SSPR.
 */
async function navigateFromUniversityPortal(
  page: Page,
  startUrl: string,
  maxHops: number
): Promise<{ ok: boolean; error?: string }> {
  const visited = new Set<string>();

  try {
    await page.goto(startUrl, { waitUntil: "domcontentloaded", timeout: 45000 });
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    return { ok: false, error: `Could not open university portal: ${message}` };
  }

  for (let hop = 0; hop < maxHops; hop++) {
    const current = page.url();
    if (visited.has(current)) {
      return { ok: false, error: "Portal navigation loop detected (same URL repeated)." };
    }
    visited.add(current);

    if (isMicrosoftAuthOrSsprPage(page) || (await pageHasUsernameStep(page))) {
      return { ok: true };
    }

    const linkPatterns: RegExp[] = [
      /forgot.*password/i,
      /reset.*password/i,
      /password\s*reset/i,
      /change.*password/i,
      /microsoft.*365/i,
      /sign\s*in/i,
      /net\s*id/i,
      /account\s*recovery/i,
    ];

    let clicked = false;

    for (const re of linkPatterns) {
      const roleLink = page.getByRole("link", { name: re }).first();
      if ((await roleLink.count()) > 0 && (await roleLink.isVisible().catch(() => false))) {
        try {
          await Promise.all([
            page.waitForLoadState("domcontentloaded", { timeout: 30000 }).catch(() => {}),
            roleLink.click({ timeout: 15000 }),
          ]);
        } catch {
          continue;
        }
        clicked = true;
        break;
      }
    }

    if (!clicked) {
      const hrefRegex =
        /password|reset|sspr|microsoftonline|aka\.ms|\/saml|\/cas|\/sso|\/oauth/i;
      const anchors = page.locator("a[href]");
      const n = await anchors.count();
      for (let i = 0; i < Math.min(n, 40); i++) {
        const a = anchors.nth(i);
        const href = (await a.getAttribute("href")) ?? "";
        if (!href || href.startsWith("#") || href.startsWith("javascript:")) continue;
        if (!hrefRegex.test(href) && !(await a.textContent().then((t) => hrefRegex.test(t ?? "")))) {
          continue;
        }
        try {
          await Promise.all([
            page.waitForLoadState("domcontentloaded", { timeout: 30000 }).catch(() => {}),
            a.click({ timeout: 15000 }),
          ]);
          clicked = true;
          break;
        } catch {
          continue;
        }
      }
    }

    if (!clicked) {
      return {
        ok: false,
        error:
          "Could not find a password-reset, sign-in, or Microsoft-related link on this portal page. " +
          "Try passing tenantLoginUrl with your school’s exact reset URL, or a deeper portal URL.",
      };
    }

    await page.waitForTimeout(800);
  }

  if (isMicrosoftAuthOrSsprPage(page) || (await pageHasUsernameStep(page))) {
    return { ok: true };
  }
  return {
    ok: false,
    error: `Gave up after ${maxHops} steps — did not reach Microsoft login or SSPR.`,
  };
}

/**
 * Navigates Microsoft's Self-Service Password Reset (SSPR) flow using Playwright.
 * Optionally starts from a university portal URL.
 */
export async function getMicrosoftResetUrl(options: MicrosoftSSPROptions): Promise<SSPRResult> {
  const {
    userEmail,
    tenantLoginUrl = "https://aka.ms/sspr",
    universityPortalUrl,
    portalMaxHops = 6,
    headless = true,
  } = options;

  let browser: Browser | null = null;

  try {
    browser = await chromium.launch({
      headless,
      args: ["--no-sandbox", "--disable-setuid-sandbox"],
    });

    const context = await browser.newContext({
      userAgent:
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 " +
        "(KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
      viewport: { width: 1280, height: 800 },
    });

    const page: Page = await context.newPage();

    if (universityPortalUrl?.trim()) {
      console.error(`[SSPR] Starting from university portal: ${universityPortalUrl}`);
      const nav = await navigateFromUniversityPortal(page, universityPortalUrl.trim(), portalMaxHops);
      if (!nav.ok) {
        console.error(`[SSPR] Portal hop failed (${nav.error}) — opening tenant/SSPR URL: ${tenantLoginUrl}`);
        await page.goto(tenantLoginUrl, { waitUntil: "networkidle", timeout: 30000 });
      } else {
        console.error(`[SSPR] Reached auth/reset flow at: ${page.url()}`);
      }
    } else {
      console.error(`[SSPR] Navigating to ${tenantLoginUrl}`);
      await page.goto(tenantLoginUrl, { waitUntil: "networkidle", timeout: 30000 });
    }
    await page.waitForTimeout(2000);
    await maybeWriteDebugScreenshot(page, "after-nav");

    if (!isMicrosoftAuthOrSsprPage(page) && !(await pageHasUsernameStep(page))) {
      const screenshot = await screenshotBase64(page);
      await maybeWriteDebugScreenshot(page, "not-ms-page");
      return {
        success: false,
        lastUrl: page.url(),
        screenshotBase64: screenshot,
        error:
          "This page does not look like Microsoft sign-in or SSPR. " +
          "Specify universityPortalUrl + Microsoft tenant URL, or tenantLoginUrl for your school’s reset entry.",
      };
    }

    const waitMs = parseInt(process.env.RESET_EMAIL_FIELD_WAIT_MS ?? "35000", 10);
    const emailField = await waitForEmailField(page, Number.isFinite(waitMs) ? waitMs : 35000);
    if (!emailField) {
      const screenshot = await screenshotBase64(page);
      await maybeWriteDebugScreenshot(page, "no-email-field");
      const hipError = await page
        .getByText(/error in getting captcha|captcha|characters in the picture/i)
        .first()
        .isVisible()
        .catch(() => false);
      return {
        success: false,
        lastUrl: page.url(),
        screenshotBase64: screenshot,
        error:
          "Could not locate email/username input on the sign-in or SSPR page. " +
          (hipError
            ? "Microsoft HIP/CAPTCHA may be failing to load — try again, or set RESET_MANUAL_PAUSE_MS (headed mode) to solve the challenge manually before Next."
            : "If the page shows CAPTCHA, set RESET_HEADLESS=false and RESET_MANUAL_PAUSE_MS=120000, solve CAPTCHA in the window, then wait."),
      };
    }

    await emailField.locator.fill(userEmail);
    console.error(
      `[SSPR] Entered email: ${userEmail} (frame: ${emailField.frameUrl || page.url()})`
    );

    const pauseMs = getManualPauseMs();
    if (pauseMs > 0 && !headless) {
      console.error(
        `[SSPR] Pausing ${pauseMs}ms for manual CAPTCHA/HIP (RESET_MANUAL_PAUSE_MS). Complete the challenge, then automation will click Next.`
      );
      await page.waitForTimeout(pauseMs);
      await maybeWriteDebugScreenshot(page, "after-manual-pause");
    }

    const nextSelectors = [
      'input[id="nextButton"]',
      'input[id="idSIButton9"]',
      'input[type="submit"]',
      'button[type="submit"]',
      'button[name="next"]',
      'button[aria-label*="next" i]',
      'button:has-text("Next")',
      'button:has-text("Continue")',
      'input[value="Next"]',
    ];

    const nextButton = await findFirstVisibleLocatorInFrames(page, nextSelectors);
    if (!nextButton) {
      const screenshot = await screenshotBase64(page);
      return {
        success: false,
        lastUrl: page.url(),
        screenshotBase64: screenshot,
        error: "Could not locate the Next/Submit button.",
      };
    }

    await Promise.all([
      page.waitForNavigation({ waitUntil: "networkidle", timeout: 30000 }).catch(() => {}),
      nextButton.locator.click(),
    ]);

    console.error(`[SSPR] Clicked Next — current URL: ${page.url()}`);

    await page.waitForTimeout(2000);

    const emailOptionSelectors = [
      'div[data-value="Email"]',
      'li:has-text("Email")',
      'button:has-text("Email my alternate email")',
      'span:has-text("Email")',
      "#emailVerification",
    ];

    for (const selector of emailOptionSelectors) {
      const el = page.locator(selector).first();
      if ((await el.count()) > 0 && (await el.isVisible().catch(() => false))) {
        await el.click();
        console.error(`[SSPR] Selected Email verification method`);
        await page.waitForTimeout(1500);
        break;
      }
    }

    const sendSelectors = [
      'input[id="sendEmailButton"]',
      'button:has-text("Send email")',
      'button:has-text("Send")',
      'input[value="Send Email"]',
      'input[value="Send"]',
    ];

    for (const selector of sendSelectors) {
      const el = page.locator(selector).first();
      if ((await el.count()) > 0 && (await el.isVisible().catch(() => false))) {
        await el.click();
        console.error(`[SSPR] Clicked Send Email`);
        await page.waitForTimeout(2000);
        break;
      }
    }

    const currentUrl = page.url();
    const screenshot = await screenshotBase64(page);

    console.error(`[SSPR] Captured reset session URL: ${currentUrl}`);

    return {
      success: true,
      resetUrl: currentUrl,
      lastUrl: currentUrl,
      screenshotBase64: screenshot,
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error(`[SSPR] Error: ${message}`);
    return {
      success: false,
      lastUrl: undefined,
      error: message,
    };
  } finally {
    if (browser) await browser.close();
  }
}
