/**
 * Shared LLM helpers: prompt building, price grounding, post-processing.
 * Used by both Gemini (`gemini-extract.mjs`) and OpenRouter (`openrouter-extract.mjs`).
 */

export const TAG_ENUM = [
  "konaklama",
  "seyahat",
  "tekstil",
  "kisisel_bakim",
  "hobi",
  "elektronik",
  "gida",
  "ev_yasam",
  "genel",
];

export const CCY_SYMBOL_TO_CODE = {
  "€": "EUR",
  "£": "GBP",
  "$": "USD",
  "₺": "TRY",
  "¥": "JPY",
  "₽": "RUB",
  "₩": "KRW",
  "₹": "INR",
  "د.إ": "AED",
  kr: "SEK",
};
export const CCY_CODES = [
  "EUR", "USD", "GBP", "TRY", "JPY", "CHF", "AUD", "CAD", "PLN",
  "SEK", "NOK", "DKK", "AED", "SAR", "INR", "RUB", "KRW", "BRL", "MXN",
];
export const CCY_TOKEN_ALIASES = { TL: "TRY", "T.L.": "TRY", PLN: "PLN" };

export function trimCaptureForPrompt(body, maxTierB) {
  const cap = body.capture && typeof body.capture === "object" ? body.capture : {};
  const tierA = cap.tierA && typeof cap.tierA === "object" ? { ...cap.tierA } : {};
  if (tierA.visibleTextSample && tierA.visibleTextSample.length > 22000) {
    tierA.visibleTextSample = tierA.visibleTextSample.slice(0, 22000) + "…";
  }
  if (tierA.jsonLdJoined && tierA.jsonLdJoined.length > 12000) {
    tierA.jsonLdJoined = tierA.jsonLdJoined.slice(0, 12000) + "…";
  }
  let tierB =
    typeof cap.tierBHtml === "string"
      ? cap.tierBHtml
      : typeof body.tierBHtml === "string"
        ? body.tierBHtml
        : "";
  if (tierB.length > maxTierB) tierB = tierB.slice(0, maxTierB) + "…";
  const nets = Array.isArray(cap.networkCandidates) ? cap.networkCandidates.slice(-12) : [];
  const netsTrim = nets.map((n) => ({
    url: n.url,
    method: n.method,
    bodyText:
      typeof n.bodyText === "string" && n.bodyText.length > 14000
        ? n.bodyText.slice(0, 14000) + "…"
        : n.bodyText,
  }));
  return { tierA, tierBHtml: tierB, networkCandidates: netsTrim };
}

export function buildPrompt(body, capturePack) {
  const locale = String(body.locale || "tr");
  const click = body.userClickContext || body.user_click_context || null;
  const tr = locale === "tr";
  const selectedVariants =
    (capturePack.tierA &&
      capturePack.tierA.selectedVariants &&
      typeof capturePack.tierA.selectedVariants === "object" &&
      capturePack.tierA.selectedVariants) ||
    null;

  const labelExamples = tr
    ? [
        "Tarih: 3–4 Haz 2026 (1 gece) • Kişi: 2 yetişkin • Oda: Stüdyo Daire • Lokasyon: Aleje Jerozolimskie 42/83, Varşova • Dahil: Wi-Fi, otopark, geç check-in • Politika: iade edilmez • Not: çok temiz (8.3), sigara içilmez.",
        "Tarih: 12 May 2026, 10:30 • Süre: 3 saat • Kişi: 2 yetişkin + 1 çocuk • Dil: İngilizce karşılama görevlisi • Dahil: zamanlı giriş, Sistina Şapeli, Rafael Odaları • Tur tipi: rehbersiz • Not: rehber/audio yok.",
        "Beden: M • Renk: Mavi • Malzeme: %100 pamuk 180g • Stok: 12 • Kargo: 50 EUR üzeri ücretsiz.",
      ]
    : [
        "Dates: 3–4 Jun 2026 (1 night) • Guests: 2 adults • Room: Studio • Location: Aleje Jerozolimskie 42/83, Warsaw • Included: Wi-Fi, parking, late check-in • Policy: non-refundable • Note: very clean (8.3), no smoking.",
        "Date: 12 May 2026, 10:30 • Duration: 3h • Party: 2 adults + 1 child • Language: English greeter • Included: timed entry, Sistine Chapel, Raphael Rooms • Tour type: self-guided • Note: no guide/audio.",
        "Size: M • Color: Blue • Material: 100% cotton 180g • Stock: 12 • Shipping: free over EUR 50.",
      ];

  const slotsLine = tr
    ? "Tarih, Kişi / Misafir, Süre, Oda / Beden, Renk, Malzeme, Lokasyon, Dil, Dahil, Hariç, Politika, Buluşma noktası, Not"
    : "Date, Guests/Party, Duration, Room/Size, Color, Material, Location, Language, Included, Excluded, Policy, Meeting point, Note";

  return `You are a STRICT, GROUNDED extractor. The ONLY sources of truth are the literal text inside the **tierA**, **tierBHtml**, **networkCandidates**, and **user_click_context** blocks BELOW. The Page URL is for product identity ONLY — do NOT use your own prior knowledge about that URL, brand, hotel, tour, museum, listing, or city. If a fact is not literally present in the blocks below, OMIT IT. Never invent details.

You extract ONE primary product or service from a noisy webpage and return ONLY a single JSON object (no markdown fences) with keys:
- title (string, concise, strip site name suffix)
- description (VERY SHORT structured string — target ≤ 220 chars, hard cap 320, AT MOST 4 slots; see DESCRIPTION FORMAT below)
- tag (string, exactly one of: ${TAG_ENUM.join(", ")})
- price_amount (number or null — payable total for THIS listing; ignore crossed-out "was" prices)
- currency (3-letter ISO if price_amount set, else empty string)
- price_label (short human-readable, e.g. "88,91 EUR")
- confidence (object with numbers 0..1: title, description, tag, price)

**Locale for user-facing phrasing:** ${locale} (write labels and values in this language; keep proper nouns / amounts as shown)

**Page URL:** ${String(body.url || "")}

**DESCRIPTION FORMAT — VERY IMPORTANT:**
- Do NOT write marketing paragraphs. The user wants quickly scannable facts.
- Format: "Label: value • Label: value." All on ONE line, separated by " • ".
- HARD LIMIT: at most 4 slots. Pick the 4 MOST USEFUL for the buyer (date, party size, total, key inclusion, size, color, room, etc.).
- Each slot value must be SHORT (≤ 40 chars). If a value is a long list, pick the 2 most defining items — never list more than 2 inside one slot.
- Suggested slots (use the ones that apply): ${slotsLine}.
- Optionally append ONE short factual sentence (<= 100 chars) starting with "${tr ? "Not:" : "Note:"}".
- NEVER repeat the same phrase / sentence twice (no "X · X", no "X • X").
- NEVER include cookie banners, terms blurbs, paragraphs of marketing fluff ("discover…", "explore at your own pace…", "world-class collection…").
- If page text contains long marketing prose, EXTRACT the facts from it and discard the rest.

**NEVER HALLUCINATE — STRICT GROUNDING:**
- A slot must appear in the description ONLY when the input text/JSON literally contains that value. Omit otherwise.
- DO NOT invent dates, party size, durations, prices, languages, inclusions, exclusions, policies, refund terms, or meeting points.
- If the page only shows "rehber/audio sağlanmaz" or "guide not included", you may write "Hariç: rehber, sesli rehber" — but DO NOT add unrelated items like "otel transferleri" / "hotel transfers" unless explicitly stated.
- It is fully acceptable to return a SHORT description with just 2–3 slots.

**PRICE & CURRENCY — STRICT:**
- Copy the currency code/symbol EXACTLY as shown on the page (USD, EUR, GBP, TRY, …). NEVER convert between currencies.
- If the page shows "93,08 USD" → price_amount=93.08 and currency="USD". Never substitute TRY just because locale=tr.
- price_label should mirror the price as displayed on the page (keep its decimal separator).
- IGNORE analytics/tracking placeholder values: tiny integers like "1 USD", "$1", "value=1", "currency=USD&value=1" inside script tags, GTM/dataLayer, Facebook pixel, query strings, exchange-rate widgets. These are NEVER the listing price.
- Prefer prices with cents/decimals (e.g. "92,50", "129.99") and prices appearing near words like "Toplam"/"Total"/"Tutar"/"Fiyat"/"Price"/"From"/"Itibaren".
- If the only candidates are tiny integers (< 5) without decimals, return price_amount=null instead of guessing.

**Examples of well-formatted descriptions (style only, do not copy values):**
- ${labelExamples[0]}
- ${labelExamples[1]}
- ${labelExamples[2]}

**Source priority:**
1. tierA JSON-LD (Product, Offer, LodgingBusiness, Hotel, TouristTrip, Event, Service).
2. networkCandidates (trimmed JSON API bodies) — often contains exact dates, party size, totals.
3. tierBHtml — disambiguation only when JSON-LD is incomplete.
4. visibleTextSample — last resort.
If user_click_context is provided on a multi-item page, anchor extraction to that DOM region.

**tierA:**
${JSON.stringify(capturePack.tierA).slice(0, 95000)}

**tierBHtml:**
${capturePack.tierBHtml ? capturePack.tierBHtml.slice(0, 85000) : "[empty]"}

**networkCandidates:**
${JSON.stringify(capturePack.networkCandidates).slice(0, 45000)}

**user_click_context:**
${click ? JSON.stringify(click).slice(0, 12000) : "null"}

**selectedVariants (AUTHORITATIVE for size/color):**
${selectedVariants ? JSON.stringify(selectedVariants) : "{}"}

**FINAL RULES (highest priority — override anything above if in conflict):**
- TITLE: always fill from pageTitle / tierA.documentTitle / a prominent heading in the blocks. Strip site-name suffix (e.g. " | GetYourGuide"). Title must not be empty if any input is provided.
- DESCRIPTION SLOTS:
  • Each "Label: value" segment MUST be COPIED VERBATIM (or near-verbatim) from text literally present in the blocks. Skip a slot if its value is not literally in the input.
  • PICK AT MOST 4 SLOTS. Choose the buyer's most useful facts. Prefer (in this order): Tarih/Date, Kişi/Guests, Toplam/Total, Süre/Duration, Beden/Size, Renk/Color, Oda/Room, Dahil(1–2 items), Lokasyon.
  • For "Dahil:" / "Hariç:" / "Included:" / "Excluded:" — keep at most 2 short items, separated by commas. NEVER list more than 2. NEVER add items based on outside knowledge.
  • If you cannot find any inclusions in the input, OMIT the Dahil slot entirely.
- **VARIANT (size/color) RULE — CRITICAL:**
  • The block "selectedVariants" below is AUTHORITATIVE. If it contains a "size" value, use exactly that for "Beden:" / "Size:" and IGNORE all other size lists on the page. Same for "color".
  • If selectedVariants is empty or missing the field, DO NOT include "Beden:" / "Size:" / "Renk:" / "Color:" at all — never enumerate all available options.
- PRICE: scan the blocks for the listing's payable price. Currency must match what is literally shown. If no price is literally present, return price_amount=null, currency="" and price_label="" (server will recover from text).
- If unsure between two prices, pick the one labelled "Toplam" / "Total" / "Tutar" / "Price".
- Output JSON only (no markdown fences, no preamble). Keep description ≤ 320 chars.
- ABSOLUTE BAN on facts you "know" but the page doesn't show: no museum rooms, no inclusions, no policies, no meeting points unless the exact phrase appears verbatim in the input blocks above.
`;
}

export function parsePriceNumber(s) {
  if (!s) return NaN;
  let clean = String(s).replace(/[\u00A0\s]/g, "");
  const hasComma = clean.includes(",");
  const hasDot = clean.includes(".");
  if (hasComma && hasDot) {
    if (clean.lastIndexOf(",") > clean.lastIndexOf(".")) {
      clean = clean.replace(/\./g, "").replace(",", ".");
    } else {
      clean = clean.replace(/,/g, "");
    }
  } else if (hasComma) {
    const cm = clean.match(/,(\d{1,2})$/);
    if (cm) clean = clean.replace(/\./g, "").replace(",", ".");
    else clean = clean.replace(/,/g, "");
  } else if (hasDot) {
    const dm = clean.match(/\.(\d{1,2})$/);
    if (!dm) clean = clean.replace(/\./g, "");
  }
  return Number(clean);
}

const NON_PRICE_CONTEXT_RE = /(currency\s*[=:]|value\s*[=:]\s*1\b|rate\s*[=:]|exchange|conversion|per\s+|\bfee\b|shipping|quantity\s*[=:]|qty\s*[=:]|weight\s*[=:]|count\s*[=:]|tip|points?|coupon|discount\s*code|tax\s*id|order_id|item_id|product_id|aff|amazon\s*tag|gclid|fbclid|utm_|gtm|partner_id|store_id|seller_id|store\s*credit|loyalty|reward)/i;
const TOTAL_CONTEXT_RE = /(total|toplam|tutar|grand\s*total|payable|ödenecek|son\s*fiyat|booking\s*price|trip\s*total|order\s*total|due\s+today)/i;
const PRICEY_CONTEXT_RE = /(price|fiyat|amount|listing|booking|adult|kişi|night|gece|guest|misafir|from|itibaren)/i;

export function pickGroundedPrice(body, capturePack) {
  const parts = [];
  parts.push(String(body.pageText || ""));
  parts.push(String(body.pageDescription || ""));
  parts.push(String(body.pageTitle || ""));
  parts.push(String(capturePack.tierA?.visibleTextSample || ""));
  parts.push(String(capturePack.tierA?.jsonLdJoined || ""));
  if (Array.isArray(capturePack.networkCandidates)) {
    for (const n of capturePack.networkCandidates) parts.push(String(n.bodyText || ""));
  }
  if (typeof capturePack.tierBHtml === "string") parts.push(capturePack.tierBHtml);
  const haystack = parts.join("\n");

  const re =
    /([₺€£$¥₽₩₹]|TRY|EUR|USD|GBP|JPY|CHF|AUD|CAD|PLN|SEK|NOK|DKK|AED|SAR|INR|RUB|KRW|BRL|MXN|TL)\s?([\d]{1,3}(?:[.,\u00A0\s]\d{3})*(?:[.,]\d{1,2})?)|([\d]{1,3}(?:[.,\u00A0\s]\d{3})*(?:[.,]\d{1,2})?)\s?([₺€£$¥₽₩₹]|TRY|EUR|USD|GBP|JPY|CHF|AUD|CAD|PLN|SEK|NOK|DKK|AED|SAR|INR|RUB|KRW|BRL|MXN|TL)/gi;
  const hits = [];
  let m;
  while ((m = re.exec(haystack)) !== null && hits.length < 60) {
    const ccyTokRaw = (m[1] || m[4] || "").toString();
    const ccyTok = ccyTokRaw.toUpperCase();
    const numTok = (m[2] || m[3] || "").toString();
    let code =
      CCY_SYMBOL_TO_CODE[ccyTokRaw] ||
      CCY_TOKEN_ALIASES[ccyTok] ||
      (CCY_CODES.includes(ccyTok) ? ccyTok : "");
    if (!code) continue;
    const amt = parsePriceNumber(numTok);
    if (!Number.isFinite(amt) || amt <= 0) continue;
    const idx = m.index;
    const ctxRaw = haystack.slice(Math.max(0, idx - 80), idx + 80);
    const ctx = ctxRaw.toLowerCase();

    const hasDecimals = /[.,]\d{2}/.test(numTok);
    const isTotal = TOTAL_CONTEXT_RE.test(ctx);
    const isPricey = PRICEY_CONTEXT_RE.test(ctx);
    const isNonPrice = NON_PRICE_CONTEXT_RE.test(ctx);

    // Reject obvious analytics placeholders: small integers with no decimals in non-price context.
    if (!hasDecimals && amt < 2) continue;
    if (!hasDecimals && amt < 10 && isNonPrice) continue;
    if (amt < 0.5) continue;

    let score = 0;
    if (isTotal) score += 12;
    if (isPricey) score += 4;
    if (hasDecimals) score += 6;
    if (amt >= 10) score += 3;
    if (amt >= 50) score += 1;
    if (isNonPrice) score -= 8;
    // Penalty for very tiny values (likely placeholders)
    if (amt < 5 && !hasDecimals) score -= 5;
    // Penalty for round 1/2-digit integers like "1 USD", "2 USD"
    if (!hasDecimals && amt <= 5) score -= 4;
    // Earlier hits get a small tiebreak only when scores are equal (DOM order proxy).
    hits.push({ amount: amt, currency: code, label: `${numTok} ${code}`.trim(), idx, score, isTotal });
  }
  if (!hits.length) return null;
  hits.sort((a, b) => (b.score === a.score ? a.idx - b.idx : b.score - a.score));
  return { first: hits[0], haystack };
}

export function priceAppearsInSources(amount, currency, haystack) {
  if (!Number.isFinite(amount) || amount <= 0) return false;
  const intPart = Math.trunc(amount);
  const candidates = new Set();
  candidates.add(String(intPart));
  candidates.add(amount.toFixed(2));
  candidates.add(amount.toFixed(2).replace(".", ","));
  candidates.add(amount.toFixed(0));
  candidates.add(amount.toString());
  candidates.add(amount.toString().replace(".", ","));
  const hayLower = haystack.toLowerCase();
  for (const c of candidates) {
    if (!c) continue;
    if (hayLower.includes(c.toLowerCase())) {
      if (currency) {
        const sym = Object.entries(CCY_SYMBOL_TO_CODE).find(([, code]) => code === currency)?.[0];
        if (hayLower.includes(currency.toLowerCase()) || (sym && hayLower.includes(sym.toLowerCase()))) {
          return true;
        }
      } else {
        return true;
      }
    }
  }
  return false;
}

export function inferCurrencyFromLabel(label) {
  if (!label) return "";
  const up = String(label).toUpperCase();
  for (const code of CCY_CODES) {
    if (up.includes(code)) return code;
  }
  for (const alias of Object.keys(CCY_TOKEN_ALIASES)) {
    if (up.includes(alias)) return CCY_TOKEN_ALIASES[alias];
  }
  for (const sym of Object.keys(CCY_SYMBOL_TO_CODE)) {
    if (String(label).includes(sym)) return CCY_SYMBOL_TO_CODE[sym];
  }
  return "";
}

/**
 * Parse the raw JSON text from the LLM and normalize into the product shape.
 * Applies grounding, title fallback, currency aliasing.
 *
 * @param {string} rawText
 * @param {Record<string, unknown>} body
 * @param {ReturnType<typeof trimCaptureForPrompt>} capturePack
 * @param {string} clientEntryId
 * @param {{ provider: string, model: string }} providerInfo
 */
export function normalizeParsedProduct(rawText, body, capturePack, clientEntryId, providerInfo) {
  let parsed;
  try {
    parsed = JSON.parse(rawText);
  } catch (_e) {
    const m = String(rawText || "").match(/\{[\s\S]*\}/);
    parsed = m ? JSON.parse(m[0]) : {};
  }
  if (!parsed || typeof parsed !== "object" || !Object.keys(parsed).length) {
    throw new Error("LLM returned empty/unparseable JSON");
  }

  const rawTag = String(parsed.tag || "genel").trim().toLowerCase();
  const tag = TAG_ENUM.includes(rawTag) ? rawTag : "genel";

  let amt =
    parsed.price_amount === null || parsed.price_amount === undefined
      ? null
      : Number(parsed.price_amount);
  let currency = String(parsed.currency || "").trim().toUpperCase();
  if (CCY_TOKEN_ALIASES[currency]) currency = CCY_TOKEN_ALIASES[currency];
  if (!/^[A-Z]{3}$/.test(currency)) currency = "";
  let priceLabelOut = String(parsed.price_label || "").trim().slice(0, 96);

  const grounded = pickGroundedPrice(body, capturePack);
  const labelHasDecimals = /[.,]\d{2}/.test(priceLabelOut);

  // Reject obvious placeholder prices from LLM ("1 USD", "2 USD" without decimals).
  if (Number.isFinite(amt) && amt > 0 && amt < 5 && !labelHasDecimals) {
    console.warn("[THB] LLM returned suspiciously small integer price; discarding", {
      llm: { amt, currency, priceLabelOut },
    });
    amt = null;
    currency = "";
    priceLabelOut = "";
  }

  if (Number.isFinite(amt) && amt > 0) {
    if (!grounded || !priceAppearsInSources(amt, currency, grounded.haystack)) {
      console.warn("[THB] LLM price not grounded; nulling", {
        llm: { amt, currency },
        grounded: grounded ? grounded.first : null,
      });
      amt = null;
      currency = "";
      priceLabelOut = "";
    } else if (
      grounded &&
      grounded.first &&
      grounded.first.amount !== amt &&
      typeof grounded.first.score === "number" &&
      grounded.first.score >= 12 &&
      amt < 5
    ) {
      // LLM picked something tiny while we have a high-confidence Total hit; prefer grounded.
      console.warn("[THB] Overriding LLM tiny price with grounded Total hit", {
        llm: { amt, currency },
        grounded: grounded.first,
      });
      amt = grounded.first.amount;
      currency = grounded.first.currency;
      priceLabelOut = grounded.first.label;
    } else if (!currency) {
      currency =
        (grounded && grounded.first && grounded.first.currency) ||
        inferCurrencyFromLabel(priceLabelOut);
    }
  }
  if ((!Number.isFinite(amt) || !amt) && grounded && grounded.first) {
    amt = grounded.first.amount;
    currency = grounded.first.currency;
    priceLabelOut = grounded.first.label;
  }

  let titleOut = String(parsed.title || "").trim();
  if (!titleOut) {
    titleOut = String(
      body.pageTitle ||
        capturePack.tierA?.documentTitle ||
        capturePack.tierA?.meta?.ogTitle ||
        "",
    )
      .replace(/\s+[|\-–·]\s+[^|\-–·]{2,60}$/u, "")
      .trim();
  }
  const descOut = String(parsed.description || "").replace(/\s+/g, " ").trim();

  return {
    title: titleOut.slice(0, 500),
    description: descOut.slice(0, 320),
    tags: [tag],
    priceAmount: Number.isFinite(amt) ? Math.round(amt * 100) / 100 : null,
    currency: /^[A-Z]{3}$/.test(currency) ? currency : "",
    priceLabel: priceLabelOut,
    imageUrl:
      Array.isArray(body.candidateImages) && body.candidateImages[0]
        ? String(body.candidateImages[0])
        : "",
    sourceUrl: String(body.url || ""),
    id: clientEntryId,
    confidence: parsed.confidence && typeof parsed.confidence === "object" ? parsed.confidence : {},
    _llm: { model: providerInfo.model, provider: providerInfo.provider },
  };
}

export function isRateLimitedErr(err) {
  const m = err && err.message ? String(err.message) : "";
  return /\b429\b|Too\s+Many\s+Requests|RESOURCE_EXHAUSTED|quota|rate.?limit/i.test(m);
}
