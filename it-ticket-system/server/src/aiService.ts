import Anthropic from '@anthropic-ai/sdk';
import * as dotenv from 'dotenv';
import path from 'path';

// 1. Explicitly load the .env file
dotenv.config({ path: path.resolve(__dirname, '../.env') });

// 2. DEBUG: Check API Key
const apiKey = process.env.ANTHROPIC_API_KEY;
console.log("------------------------------------------------");
console.log("🔑 API KEY CHECK:");
if (apiKey) {
  console.log("✅ Found key starting with:", apiKey.substring(0, 10) + "...");
} else {
  console.log("❌ NO API KEY FOUND. Please check server/.env file.");
}
console.log("------------------------------------------------");

const anthropic = new Anthropic({ apiKey: apiKey });

interface AISolution {
  complexity: "simple" | "complex";
  analysis: string; 
  solution: string; 
}

// --- PROMPT 1: ANALYSIS (JSON) ---
const SYSTEM_PROMPT = `
You are an expert IT support specialist.
Analyze the ticket. 
1. Determine complexity ("simple" or "complex").
2. Write a solution or escalation summary.
3. Respond ONLY with a SINGLE-LINE, MINIFIED JSON object.
4. Do NOT use actual newlines or indentation in the response.
5. Escape all newlines inside strings as "\\n".
Format: {"complexity": "...", "analysis": "...", "solution": "..."}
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
      model: "claude-3-haiku-20240307", 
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

    const parsed = JSON.parse(rawText) as AISolution;
    console.log("✅ PARSED SUCCESSFULLY");
    return parsed;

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
      model: "claude-3-haiku-20240307", 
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