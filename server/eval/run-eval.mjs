/**
 * THB capture → /v1/basket/items/from-page evaluation.
 *
 * Usage (from repo `server/` after `npm start` in another terminal):
 *   npm run eval
 *
 * Env:
 *   THB_EVAL_API_BASE  — default http://127.0.0.1:3847
 *   THB_EVAL_BEARER   — Authorization Bearer (any non-empty if server THB_EXTENSION_BEARER unset)
 *
 * Fixtures: server/eval/fixtures/*.fixture.json
 * Shape: { "id", "description?", "request": { ...POST body }, "golden": { "product": { partial } } }
 * Only keys present under golden.product are asserted (subset). tags compared order-independently.
 */
import dotenv from "dotenv";
import { readFile, readdir } from "fs/promises";
import path from "path";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.join(__dirname, "..", ".env") });

const BASE = (
  process.env.THB_EVAL_API_BASE ||
  process.env.THB_API_BASE ||
  "http://127.0.0.1:3847"
).replace(/\/$/, "");
const BEARER =
  process.env.THB_EVAL_BEARER ||
  process.env.THB_EXTENSION_BEARER ||
  "eval-local-token";

const EPS = 0.02;

/**
 * @param {unknown} a
 * @param {unknown} b
 */
function valueEqual(a, b) {
  if (a === b) return true;
  if (typeof a === "number" && typeof b === "number") {
    return Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) <= EPS;
  }
  if (typeof a === "string" && typeof b === "string") {
    return a.trim() === b.trim();
  }
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) return false;
    const sa = [...a].map(String).sort();
    const sb = [...b].map(String).sort();
    return sa.every((v, i) => v === sb[i]);
  }
  return false;
}

/**
 * @param {Record<string, unknown>} actual
 * @param {Record<string, unknown>} golden
 * @param {string} prefix
 * @returns {string[]}
 */
function subsetDiff(actual, golden, prefix = "product.") {
  /** @type {string[]} */
  const errs = [];
  if (!golden || typeof golden !== "object") return errs;
  for (const key of Object.keys(golden)) {
    const p = prefix + key;
    const gv = golden[key];
    const av = actual[key];
    if (gv && typeof gv === "object" && !Array.isArray(gv)) {
      errs.push(...subsetDiff(/** @type {Record<string, unknown>}*/ (av || {}), /** @type {Record<string, unknown>}*/ (gv), `${p}.`));
      continue;
    }
    if (!valueEqual(av, gv)) {
      errs.push(`${p}: expected ${JSON.stringify(gv)} got ${JSON.stringify(av)}`);
    }
  }
  return errs;
}

async function postFixture(body) {
  const url = `${BASE}/v1/basket/items/from-page`;
  const res = await fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${BEARER}`,
    },
    body: JSON.stringify(body),
  });
  const text = await res.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = { _raw: text };
  }
  return { ok: res.ok, status: res.status, json };
}

async function main() {
  const dir = path.join(__dirname, "fixtures");
  let names;
  try {
    names = await readdir(dir);
  } catch (e) {
    console.error("No fixtures dir:", dir, e);
    process.exit(1);
  }
  const files = names.filter((n) => n.endsWith(".fixture.json")).sort();
  if (!files.length) {
    console.error("No *.fixture.json files in", dir);
    process.exit(1);
  }

  console.log(`THB eval → ${BASE}/v1/basket/items/from-page`);
  console.log(`Bearer: ${BEARER.slice(0, 12)}… (${BEARER.length} chars)\n`);

  let failed = 0;
  for (const file of files) {
    const raw = await readFile(path.join(dir, file), "utf8");
    /** @type {{ id?: string, description?: string, request?: Record<string, unknown>, golden?: { product?: Record<string, unknown> } }} */
    const spec = JSON.parse(raw);
    const id = spec.id || file;
    const desc = spec.description ? ` — ${spec.description}` : "";
    process.stdout.write(`● ${id}${desc}\n`);

    if (!spec.request || typeof spec.request !== "object") {
      console.error("  SKIP: missing request\n");
      failed += 1;
      continue;
    }

    const { ok, status, json } = await postFixture(spec.request);
    if (!ok) {
      console.error(`  HTTP ${status}`, JSON.stringify(json).slice(0, 400));
      failed += 1;
      continue;
    }

    const product =
      json && typeof json === "object" && json.product && typeof json.product === "object"
        ? json.product
        : null;
    if (!product) {
      console.error("  FAIL: no product in response", JSON.stringify(json).slice(0, 300));
      failed += 1;
      continue;
    }

    const usedFallback =
      !!(json && typeof json === "object" && json.llm && json.llm.fallbackUsed) ||
      String(product._fallback || "") === "heuristic";

    const golden = spec.golden && spec.golden.product ? spec.golden.product : null;
    const when = spec.goldenWhen || "always";
    if (when === "fallback" && !usedFallback) {
      console.log(
        "  SKIP golden (LLM path): set GEMINI_API_KEY empty or force error to assert heuristics.",
      );
      console.log("  snapshot:", {
        title: product.title,
        tags: product.tags,
        priceAmount: product.priceAmount,
        currency: product.currency,
      });
      console.log("");
      continue;
    }

    if (!golden || typeof golden !== "object") {
      console.log("  WARN: no golden.product — smoke only, product.title:", product.title);
      continue;
    }

    const errs = subsetDiff(
      /** @type {Record<string, unknown>}*/ (product),
      /** @type {Record<string, unknown>}*/ (golden),
      "product.",
    );
    if (errs.length) {
      failed += 1;
      console.error("  FAIL:");
      for (const line of errs) console.error("   ", line);
    } else {
      console.log("  OK", "tags" in golden ? `(tags ${JSON.stringify(product.tags)})` : "");
    }
    if (json.llm && json.llm.fallbackUsed) {
      console.log("  note: llm.fallbackUsed (no key or Gemini error) — heuristic path");
    }
    console.log("");
  }

  if (failed) {
    console.error(`Done: ${failed} fixture(s) failed`);
    process.exit(1);
  }
  console.log("All fixtures passed.");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
