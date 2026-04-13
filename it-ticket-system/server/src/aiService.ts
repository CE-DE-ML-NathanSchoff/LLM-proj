import Anthropic, { AuthenticationError } from "@anthropic-ai/sdk";

/** Trim and strip accidental quotes from .env (e.g. KEY="sk-ant-..."). */
function normalizeAnthropicKey(raw: string | undefined): string | undefined {
  if (raw === undefined || raw === "") return undefined;
  let s = raw.trim();
  if (
    (s.startsWith('"') && s.endsWith('"')) ||
    (s.startsWith("'") && s.endsWith("'"))
  ) {
    s = s.slice(1, -1).trim();
  }
  return s || undefined;
}

const apiKey = normalizeAnthropicKey(process.env.ANTHROPIC_API_KEY);
if (!apiKey) {
  console.warn("[aiService] ANTHROPIC_API_KEY missing — create server/.env (see it-ticket-system README).");
} else if (!apiKey.startsWith("sk-ant-")) {
  console.warn(
    "[aiService] ANTHROPIC_API_KEY should start with sk-ant- — check for typos or wrong key type."
  );
}

const anthropic = new Anthropic({ apiKey: apiKey ?? "" });

/** Default: current Haiku (see https://docs.anthropic.com/en/docs/about-claude/models). Override with ANTHROPIC_MODEL if your org differs. */
const CHAT_MODEL =
  process.env.ANTHROPIC_MODEL?.trim() || "claude-haiku-4-5";
if (apiKey) {
  console.log(`[aiService] model=${CHAT_MODEL}`);
}

export type RoutingIntent = "password_reset" | "general" | "unknown";

export interface AISolution {
  complexity: "simple" | "complex";
  analysis: string;
  solution: string;
  /** Auto-routing: password_reset = Microsoft/password/SSPR style requests */
  routingIntent: RoutingIntent;
}

function normalizeRoutingIntent(raw: unknown): RoutingIntent {
  const v = String(raw ?? "")
    .trim()
    .toLowerCase()
    .replace(/-/g, "_");
  if (v === "password_reset") return "password_reset";
  if (v === "general") return "general";
  return "unknown";
}

// --- PROMPT 1: ANALYSIS (JSON) ---
const SYSTEM_PROMPT = `
You are an expert IT support specialist.
Analyze the ticket.
1. Classify routingIntent: "password_reset" if the user is asking about Microsoft/work/school password, PIN, passphrase, unlock account, or self-service password reset. Otherwise "general".
2. Determine complexity: "simple" (single-step or well-scoped) vs "complex" (ambiguous, multi-system, or needs human judgment).
3. Write analysis and solution text.
Respond ONLY with a SINGLE-LINE, MINIFIED JSON object.
Do NOT use actual newlines or indentation in the response.
Escape newlines inside strings as "\\n".
Format: {"routingIntent":"password_reset"|"general","complexity":"simple"|"complex","analysis":"...","solution":"..."}
`;

// --- PROMPT 2: FOLLOW-UP (TEXT) ---
const FOLLOWUP_PROMPT = `
You are a helpful IT support assistant.
The user has a follow-up question about a previous solution provided for a ticket.
Answer the user's question clearly and concisely in plain text.
Do NOT return JSON.
`;

export async function analyzeTicket(title: string, description: string | null): Promise<AISolution> {
  console.log(`\n--- 🤖 STARTING AI ANALYSIS FOR: "${title}" ---`);

  try {
    if (!apiKey) throw new Error("Missing API Key");

    const userMessage = `Title: ${title}\nDescription: ${description || 'N/A'}`;

    const response = await anthropic.messages.create({
      model: CHAT_MODEL,
      system: SYSTEM_PROMPT,
      messages: [{ role: "user", content: userMessage }],
      max_tokens: 1024,
    });

    const contentBlock = response.content[0];
    if (!contentBlock || contentBlock.type !== 'text') {
      throw new Error("AI returned unexpected content type");
    }

    let rawText = contentBlock.text;
    console.log("🚀 CLAUDE RAW RESPONSE RECEIVED");

    // --- JSON SANITIZATION ---
    rawText = rawText.replace(/```json/g, '').replace(/```/g, '').trim();
    const firstOpen = rawText.indexOf('{');
    const lastClose = rawText.lastIndexOf('}');
    if (firstOpen !== -1 && lastClose !== -1) {
      rawText = rawText.substring(firstOpen, lastClose + 1);
    }
    
    // Escape bad control chars
    rawText = rawText.replace(/[\x00-\x1F\x7F-\x9F]/g, (c) => {
      switch (c) {
        case '\n': return '\\n';
        case '\r': return '\\r';
        case '\t': return '\\t';
        default: return ''; 
      }
    });

    const parsed = JSON.parse(rawText) as Partial<AISolution> & Record<string, unknown>;
    const routingIntent = normalizeRoutingIntent(parsed.routingIntent);
    const complexity =
      parsed.complexity === "complex" ? "complex" : "simple";
    const analysis = String(parsed.analysis ?? "");
    const solution = String(parsed.solution ?? "");

    console.log("✅ PARSED SUCCESSFULLY", { routingIntent, complexity });
    return { routingIntent, complexity, analysis, solution };

  } catch (error) {
    console.error("❌ AI SERVICE ERROR:", error);
    throw error; 
  }
}

// --- NEW: FOLLOW-UP FUNCTION ---
export async function answerFollowUp(title: string, originalSolution: string, userQuestion: string): Promise<string> {
  console.log(`\n--- 🤖 ANSWERING FOLLOW-UP ---`);
  try {
    if (!apiKey) throw new Error("Missing API Key");

    const context = `
    Ticket Title: ${title}
    Original Solution: ${originalSolution}
    User Question: ${userQuestion}
    `;

    const response = await anthropic.messages.create({
      model: CHAT_MODEL,
      system: FOLLOWUP_PROMPT,
      messages: [{ role: "user", content: context }],
      max_tokens: 512,
    });

    const contentBlock = response.content[0];
    if (!contentBlock || contentBlock.type !== 'text') throw new Error("AI returned unexpected content type");
    
    console.log("✅ FOLLOW-UP ANSWERED");
    return contentBlock.text;

  } catch (error) {
    console.error("❌ FOLLOW-UP ERROR:", error);
    throw error;
  }
}