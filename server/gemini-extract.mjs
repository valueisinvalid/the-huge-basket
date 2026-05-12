/**
 * Gemini provider — uses @google/generative-ai SDK.
 * Shared prompt + post-processing live in llm-shared.mjs.
 */
import { GoogleGenerativeAI } from "@google/generative-ai";
import {
  trimCaptureForPrompt,
  buildPrompt,
  normalizeParsedProduct,
  isRateLimitedErr,
} from "./llm-shared.mjs";

function getModelChain() {
  const raw = String(process.env.GEMINI_MODEL_FALLBACKS || "").trim();
  if (raw) {
    const chain = raw
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    if (chain.length) return chain;
  }
  return [process.env.GEMINI_MODEL || "gemini-2.5-flash"];
}

/**
 * @param {Record<string, unknown>} body
 * @param {string} clientEntryId
 */
export async function extractProductWithGemini(body, clientEntryId) {
  const key = process.env.GEMINI_API_KEY;
  if (!key || !String(key).trim()) {
    throw new Error("GEMINI_API_KEY is not set");
  }
  const genAI = new GoogleGenerativeAI(String(key).trim());
  const capturePack = trimCaptureForPrompt(body, 100000);
  const prompt = buildPrompt(body, capturePack);

  const chain = getModelChain();
  let text = "";
  let modelId = chain[0];
  let lastErr = null;
  for (const candidate of chain) {
    try {
      const model = genAI.getGenerativeModel({
        model: candidate,
        generationConfig: {
          temperature: 0,
          maxOutputTokens: 8192,
          responseMimeType: "application/json",
        },
      });
      const result = await model.generateContent(prompt);
      text = result.response.text();
      modelId = candidate;
      break;
    } catch (e) {
      lastErr = e;
      if (isRateLimitedErr(e)) {
        console.warn(`[THB] Gemini model ${candidate} rate-limited; trying next fallback`);
        continue;
      }
      throw e;
    }
  }
  if (!text) {
    throw lastErr || new Error("Gemini: all models failed");
  }
  if (process.env.THB_LOG_LLM_RAW === "1") {
    console.log("[THB] Gemini raw (first 800):", String(text).slice(0, 800));
  }
  return normalizeParsedProduct(text, body, capturePack, clientEntryId, {
    provider: "google_gemini",
    model: modelId,
  });
}
