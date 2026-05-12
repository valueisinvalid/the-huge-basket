/**
 * Lightweight server-side fallback when Gemini fails (mirrors extension ideas only).
 */

function pickTitle(body) {
  const t = String(body.pageTitle || "").trim();
  if (t) return t.slice(0, 500);
  const u = String(body.url || "");
  try {
    const host = new URL(u).hostname;
    return `Sayfa — ${host}`.slice(0, 500);
  } catch {
    return "Öğe";
  }
}

function pickDescription(body) {
  const d = String(body.pageDescription || "").trim();
  if (d.length > 20) return d.slice(0, 920);
  const pt = String(body.pageText || "").replace(/\s+/g, " ").trim();
  return pt.slice(0, 920) || pickTitle(body);
}

/** @type {readonly string[]} */
const TAGS = Object.freeze([
  "konaklama",
  "seyahat",
  "tekstil",
  "kisisel_bakim",
  "hobi",
  "elektronik",
  "gida",
  "ev_yasam",
  "genel",
]);

function guessTag(url, text) {
  const pack = `${url}\n${text}`.toLowerCase();
  if (/booking\.|hotels\.|airbnb|expedia|trivago|\/hotel\//i.test(pack))
    return "konaklama";
  if (/flight|uçuş|ryanair|easyjet|pegasus|thy\.|trainline|ferry/i.test(pack))
    return "seyahat";
  if (/amazon\.|ebay\.|shop|cart|ürün|product/i.test(pack)) return "elektronik";
  return "genel";
}

/**
 * Very rough EUR/USD/TRY scan (fallback only).
 * @param {string} blob
 */
function guessPrice(blob) {
  const s = String(blob || "").slice(0, 24000);
  const m =
    s.match(/\b(?:EUR|€)\s*(\d{1,3}(?:[ .,\u00A0]\d{3})*(?:[.,]\d{2})?)\b/i) ||
    s.match(/\b(\d{1,3}(?:[ .,\u00A0]\d{3})*[.,]\d{2})\s*(?:EUR|€)\b/i);
  if (m) {
    const raw = m[1].replace(/[^\d.,]/g, "").replace(/\./g, "").replace(",", ".");
    const n = parseFloat(raw);
    if (Number.isFinite(n) && n > 0 && n < 800000)
      return { priceAmount: Math.round(n * 100) / 100, currency: "EUR", priceLabel: `${n} EUR` };
  }
  const m2 =
    s.match(/\b(?:USD|\$)\s*(\d{1,3}(?:[ ,.\u00A0]\d{3})*(?:\.\d{2})?)\b/i) ||
    s.match(/\b(\d{1,3}(?:[ ,.\u00A0]\d{3})*\.\d{2})\s*USD\b/i);
  if (m2) {
    const raw = m2[1].replace(/[^\d.]/g, "");
    const n = parseFloat(raw);
    if (Number.isFinite(n) && n > 0 && n < 800000)
      return { priceAmount: Math.round(n * 100) / 100, currency: "USD", priceLabel: `${n} USD` };
  }
  return { priceAmount: null, currency: "", priceLabel: "" };
}

/**
 * @param {Record<string, unknown>} body
 * @param {string} clientEntryId
 */
export function buildHeuristicProduct(body, clientEntryId) {
  const text = [
    String(body.pageText || ""),
    String(body.semanticJsonLdSnippet || ""),
    Array.isArray(body.capture?.networkCandidates)
      ? body.capture.networkCandidates.map((n) => n.bodyText).join("\n")
      : "",
  ].join("\n");
  const url = String(body.url || "");
  const price = guessPrice(text);
  const imgs = Array.isArray(body.candidateImages) ? body.candidateImages : [];
  return {
    id: clientEntryId || `srv-${Date.now()}`,
    title: pickTitle(body),
    description: pickDescription(body),
    tags: [guessTag(url, text)].filter((t) => TAGS.includes(t)),
    priceAmount: price.priceAmount,
    currency: price.currency,
    priceLabel: price.priceLabel,
    imageUrl: imgs[0] ? String(imgs[0]) : "",
    sourceUrl: url,
    _fallback: "heuristic",
  };
}
