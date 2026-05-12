/**
 * The Huge Basket — minimal LLM backend for Chrome extension.
 * POST /v1/basket/items/from-page (Bearer), POST /v1/auth/login (dev)
 */
import dotenv from "dotenv";
import path from "path";
import { fileURLToPath } from "url";
import express from "express";
import { extractProductWithGemini } from "./gemini-extract.mjs";
import { extractProductWithOpenRouter } from "./openrouter-extract.mjs";
import { buildHeuristicProduct } from "./heuristic-fallback.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.join(__dirname, ".env") });

const app = express();
app.use(express.json({ limit: "4mb" }));

function verifyBearer(req, res, next) {
  const want = process.env.THB_EXTENSION_BEARER;
  const h = req.headers.authorization || "";
  const tok = h.startsWith("Bearer ") ? h.slice(7).trim() : "";
  if (!tok) {
    res.status(401).json({ message: "Authorization Bearer token required" });
    return;
  }
  if (want && String(want).trim() && tok !== String(want).trim()) {
    res.status(403).json({ message: "Invalid bearer token" });
    return;
  }
  next();
}

app.get("/health", (_req, res) => {
  res.json({ ok: true, service: "thb-from-page-api" });
});

app.post("/v1/auth/login", (req, res) => {
  const expected = process.env.THB_DEV_LOGIN_PASSWORD;
  const password = req.body && typeof req.body.password === "string" ? req.body.password : "";
  if (expected && password !== String(expected)) {
    res.status(401).json({ message: "Invalid credentials" });
    return;
  }
  const token =
    (process.env.THB_EXTENSION_BEARER && String(process.env.THB_EXTENSION_BEARER).trim()) ||
    `thb-dev-${Date.now()}`;
  res.json({
    token,
    mock: false,
    note: "Use this token as Authorization: Bearer for /v1/basket/items/from-page",
  });
});

function resolveProvider() {
  const raw = String(process.env.LLM_PROVIDER || "").trim().toLowerCase();
  if (raw === "openrouter" || raw === "or") return "openrouter";
  if (raw === "gemini" || raw === "google" || raw === "google_gemini") return "gemini";
  if (String(process.env.OPENROUTER_API_KEY || "").trim()) return "openrouter";
  if (String(process.env.GEMINI_API_KEY || "").trim()) return "gemini";
  return "none";
}

async function runExtractor(body, clientEntryId, provider) {
  if (provider === "openrouter") return extractProductWithOpenRouter(body, clientEntryId);
  if (provider === "gemini") return extractProductWithGemini(body, clientEntryId);
  throw new Error("No LLM provider configured (set OPENROUTER_API_KEY or GEMINI_API_KEY)");
}

app.post("/v1/basket/items/from-page", verifyBearer, async (req, res) => {
  const body = req.body && typeof req.body === "object" ? req.body : {};
  const clientEntryId =
    typeof body.clientEntryId === "string" && body.clientEntryId.trim()
      ? body.clientEntryId.trim()
      : `srv-${Date.now()}`;

  const primary = resolveProvider();
  try {
    const product = await runExtractor(body, clientEntryId, primary);
    res.json({
      ok: true,
      product,
      llm: product._llm || { provider: primary },
    });
  } catch (err) {
    console.error(`[THB] ${primary} extraction failed:`, err instanceof Error ? err.message : err);
    const fallback = buildHeuristicProduct(body, clientEntryId);
    res.json({
      ok: true,
      product: fallback,
      llm: {
        fallbackUsed: true,
        provider: primary,
        error: err instanceof Error ? err.message : String(err),
      },
    });
  }
});

const port = Number(process.env.PORT || 3847);
const server = app.listen(port, "127.0.0.1", () => {
  const prov = resolveProvider();
  console.log(`The Huge Basket API http://127.0.0.1:${port}`);
  console.log(`  POST /v1/auth/login  POST /v1/basket/items/from-page`);
  if (prov === "openrouter") {
    const mdl = process.env.OPENROUTER_MODEL || "openai/gpt-4o-mini";
    console.log(`  LLM provider: openrouter  model: ${mdl}`);
  } else if (prov === "gemini") {
    const chain =
      process.env.GEMINI_MODEL_FALLBACKS ||
      process.env.GEMINI_MODEL ||
      "gemini-2.5-flash";
    console.log(`  LLM provider: gemini  models: ${chain}`);
  } else {
    console.warn(
      "  WARN: No LLM provider configured — /from-page will always use heuristic fallback.",
    );
    console.warn(`       Set OPENROUTER_API_KEY or GEMINI_API_KEY in ${path.join(__dirname, ".env")}`);
  }
});

server.on("error", (err) => {
  if (/** @type {NodeJS.ErrnoException} */ (err).code === "EADDRINUSE") {
    console.error(
      `\nPort ${port} is already in use (another server or app is listening on 127.0.0.1:${port}).\n`,
    );
    console.error("Fix one of:");
    console.error(`  1) Stop the other process, then retry. Find it:  lsof -nP -iTCP:${port} -sTCP:LISTEN`);
    console.error(`  2) Use another port: in server/.env set  PORT=3848  (and match API_BASE_URL in lib/config.js)\n`);
    process.exit(1);
  }
  throw err;
});
