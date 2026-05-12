/**
 * OpenRouter provider — OpenAI-compatible chat completions endpoint.
 * Shared prompt + post-processing live in llm-shared.mjs.
 *
 * Docs: https://openrouter.ai/docs/quickstart
 *  POST https://openrouter.ai/api/v1/chat/completions
 */
import {
  trimCaptureForPrompt,
  buildPrompt,
  normalizeParsedProduct,
  isRateLimitedErr,
} from "./llm-shared.mjs";

const OR_ENDPOINT = "https://openrouter.ai/api/v1/chat/completions";

function getModelChain() {
  const raw = String(process.env.OPENROUTER_MODEL_FALLBACKS || "").trim();
  if (raw) {
    const chain = raw.split(",").map((s) => s.trim()).filter(Boolean);
    if (chain.length) return chain;
  }
  return [process.env.OPENROUTER_MODEL || "openai/gpt-4o-mini"];
}

async function callOpenRouter(key, modelId, prompt) {
  const ctrl = new AbortController();
  const timeout = setTimeout(() => ctrl.abort(), 60000);
  try {
    const resp = await fetch(OR_ENDPOINT, {
      method: "POST",
      signal: ctrl.signal,
      headers: {
        Authorization: `Bearer ${key}`,
        "Content-Type": "application/json",
        "HTTP-Referer":
          process.env.OPENROUTER_REFERER || "https://github.com/o-7/the-huge-basket",
        "X-Title": process.env.OPENROUTER_APP_NAME || "The Huge Basket",
      },
      body: JSON.stringify({
        model: modelId,
        temperature: 0,
        max_tokens: 4096,
        response_format: { type: "json_object" },
        messages: [
          {
            role: "system",
            content:
              "You output ONLY a single valid JSON object. No markdown fences, no preamble, no commentary.",
          },
          { role: "user", content: prompt },
        ],
      }),
    });
    const bodyText = await resp.text();
    if (!resp.ok) {
      const err = new Error(`OpenRouter ${resp.status}: ${bodyText.slice(0, 400)}`);
      // @ts-ignore
      err.status = resp.status;
      throw err;
    }
    let json;
    try {
      json = JSON.parse(bodyText);
    } catch (_e) {
      throw new Error(`OpenRouter non-JSON response: ${bodyText.slice(0, 200)}`);
    }
    const choice = json && json.choices && json.choices[0];
    const finish = choice && choice.finish_reason;
    const content =
      choice && choice.message && typeof choice.message.content === "string"
        ? choice.message.content
        : "";
    if (!content) {
      if (finish === "length") {
        throw new Error(
          `OpenRouter model "${modelId}" cut off at max_tokens before emitting JSON — try a larger model or raise max_tokens.`,
        );
      }
      if (finish === "content_filter") {
        throw new Error(`OpenRouter model "${modelId}" blocked the prompt (content_filter).`);
      }
      const errInfo =
        json && json.error
          ? typeof json.error === "string"
            ? json.error
            : JSON.stringify(json.error).slice(0, 240)
          : "no message";
      throw new Error(
        `OpenRouter empty content (finish=${finish || "unknown"}) — ${errInfo}`,
      );
    }
    if (finish === "length") {
      console.warn(
        `[THB] OpenRouter model "${modelId}" hit max_tokens (finish=length) but returned partial content; parsing anyway.`,
      );
    }
    return content;
  } finally {
    clearTimeout(timeout);
  }
}

/**
 * @param {Record<string, unknown>} body
 * @param {string} clientEntryId
 */
export async function extractProductWithOpenRouter(body, clientEntryId) {
  const key = process.env.OPENROUTER_API_KEY;
  if (!key || !String(key).trim()) {
    throw new Error("OPENROUTER_API_KEY is not set");
  }
  const capturePack = trimCaptureForPrompt(body, 100000);
  const prompt = buildPrompt(body, capturePack);

  const chain = getModelChain();
  let text = "";
  let modelId = chain[0];
  let lastErr = null;
  for (const candidate of chain) {
    try {
      text = await callOpenRouter(String(key).trim(), candidate, prompt);
      modelId = candidate;
      break;
    } catch (e) {
      lastErr = e;
      const status = /** @type {{ status?: number }} */ (e).status;
      if (isRateLimitedErr(e) || status === 429 || status === 402 || status === 503) {
        console.warn(
          `[THB] OpenRouter model ${candidate} unavailable (${status || "?"}); trying next fallback`,
        );
        continue;
      }
      throw e;
    }
  }
  if (!text) {
    throw lastErr || new Error("OpenRouter: all models failed");
  }
  if (process.env.THB_LOG_LLM_RAW === "1") {
    console.log("[THB] OpenRouter raw (first 800):", String(text).slice(0, 800));
  }
  return normalizeParsedProduct(text, body, capturePack, clientEntryId, {
    provider: "openrouter",
    model: modelId,
  });
}
