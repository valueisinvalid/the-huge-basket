/**
 * Frankfurter (EUR tabanı) güncel kurları ile çoklu para birimi sepet özeti.
 * `latest?from=EUR` → rates[X], 1 EUR = rates[X] adet X.
 */

var THB_FX_STORAGE_KEYS = Object.freeze({
  RATES_PAYLOAD: "thb_fx_rates",
  RATES_FETCHED_MS: "thb_fx_rates_fetched_ms",
  PREFERRED: "thb_preferred_currency",
});

/** @type {readonly string[]} */
var THB_FX_QUICK_PICKS = Object.freeze([
  "TRY",
  "EUR",
  "USD",
  "GBP",
  "CHF",
  "PLN",
  "SEK",
  "NOK",
  "DKK",
  "CZK",
  "HUF",
  "RON",
  "JPY",
  "CNY",
  "CAD",
  "AUD",
  "AED",
  "SAR",
  "INR",
  "BRL",
  "MXN",
]);

var THB_FX_CACHE_MS = 12 * 60 * 60 * 1000;

/** @typedef {{ base: string, date: string, rates: Record<string, number> }} FxPayload */

/**
 * @returns {Promise<string>}
 */
async function thbLoadPreferredCurrency() {
  const hit = await chrome.storage.local.get(THB_FX_STORAGE_KEYS.PREFERRED);
  const v = hit[THB_FX_STORAGE_KEYS.PREFERRED];
  if (typeof v === "string" && /^[A-Z]{3}$/.test(v.trim().toUpperCase())) {
    return v.trim().toUpperCase();
  }
  return "TRY";
}

/**
 * @param {string} iso
 */
async function thbSavePreferredCurrency(iso) {
  const up = String(iso || "TRY")
    .trim()
    .toUpperCase();
  await chrome.storage.local.set({
    [THB_FX_STORAGE_KEYS.PREFERRED]: /^[A-Z]{3}$/.test(up) ? up : "TRY",
  });
}

/** @param {string} iso */
function thbCurrencyFractionDigits(iso) {
  const u = String(iso || "")
    .trim()
    .toUpperCase();
  if (
    u === "JPY" ||
    u === "KRW" ||
    u === "VND" ||
    u === "ISK" ||
    u === "CLP"
  )
    return 0;
  return 2;
}

/**
 * @param {number} amount — major units (stored `priceAmount`)
 * @param {string} fromIso
 * @param {string} toIso
 * @param {FxPayload} payload
 * @returns {number | null}
 */
function thbConvertMajor(amount, fromIso, toIso, payload) {
  if (!Number.isFinite(amount)) return null;
  const from = String(fromIso || "")
    .trim()
    .toUpperCase();
  const to = String(toIso || "")
    .trim()
    .toUpperCase();
  if (from === to) return amount;
  if (!payload || !payload.rates) return null;
  const base = String(payload.base || "EUR").toUpperCase();
  const r = payload.rates;
  if (base !== "EUR") return null;

  /** @type {number} */
  let eur;
  if (from === "EUR") {
    eur = amount;
  } else {
    const rf = r[from];
    if (typeof rf !== "number" || !Number.isFinite(rf) || rf <= 0)
      return null;
    eur = amount / rf;
  }

  if (to === "EUR") return eur;
  const rt = r[to];
  if (typeof rt !== "number" || !Number.isFinite(rt) || rt <= 0) return null;
  return eur * rt;
}

/**
 * @typedef {{ priceAmount?: number, currency?: string, qty?: number }} ThbPriceLine
 */

/**
 * @param {readonly ThbPriceLine[]} items
 * @param {string} targetIso
 * @param {FxPayload | null} payload
 */
function thbConvertedMixedTotal(items, targetIso, payload) {
  const t = String(targetIso || "")
    .trim()
    .toUpperCase();
  if (!/^[A-Z]{3}$/.test(t))
    return {
      converted: null,
      target: "TRY",
      skippedCount: items.length,
      usedCount: 0,
      date: "",
    };
  /** @type {number} */
  let sum = 0;
  let used = 0;
  let skipped = 0;
  const date =
    payload && typeof payload.date === "string" ? payload.date : "";

  if (!payload) {
    return {
      converted: null,
      target: t,
      skippedCount: items.length,
      usedCount: 0,
      date,
    };
  }

  for (let i = 0; i < items.length; i += 1) {
    const it = items[i];
    const amt =
      typeof it.priceAmount === "number" ? it.priceAmount : Number.NaN;
    const curRaw =
      typeof it.currency === "string" ? it.currency.trim().toUpperCase() : "";
    if (!Number.isFinite(amt) || !/^[A-Z]{3}$/.test(curRaw)) {
      skipped += 1;
      continue;
    }
    const q =
      typeof it.qty === "number" && it.qty > 0 ? it.qty : 1;
    const conv = thbConvertMajor(amt * q, curRaw, t, payload);
    if (conv === null || !Number.isFinite(conv)) {
      skipped += 1;
      continue;
    }
    sum += conv;
    used += 1;
  }

  return {
    converted: used ? sum : null,
    target: t,
    skippedCount: skipped,
    usedCount: used,
    date,
  };
}

/**
 * Pie / donut grafikleri: birincil etikete göre, hedef ISO cinsinden dağılım.
 * @param {readonly ThbPriceLine[]} items
 * @param {string} targetIso
 * @param {FxPayload | null} payload
 * @returns {{ categoryId: string, amountConverted: number, share: number }[]}
 */
function thbCategorySpendShares(items, targetIso, payload) {
  /** @type {Record<string, number>} */
  const sums = {};
  const tIso = String(targetIso || "").trim().toUpperCase();

  const tlist = Array.isArray(items) ? items : [];
  let totalConverted = 0;

  if (!payload || !payload.rates || !/^[A-Z]{3}$/.test(tIso)) return [];

  for (let i = 0; i < tlist.length; i += 1) {
    const it = tlist[i];
    const amt =
      typeof it.priceAmount === "number" ? it.priceAmount : Number.NaN;
    const curRaw =
      typeof it.currency === "string"
        ? it.currency.trim().toUpperCase()
        : "";
    if (!Number.isFinite(amt) || !/^[A-Z]{3}$/.test(curRaw)) continue;

    /** @type {any}*/
    const anyIt = /** @type {any}*/ (it);
    const tagsRaw = anyIt.tags;
    let catKey = "genel";
    if (Array.isArray(tagsRaw) && tagsRaw.length) {
      catKey =
        typeof tagsRaw[0] === "string" && tagsRaw[0].trim()
          ? tagsRaw[0].trim()
          : "genel";
    }

    const q =
      typeof it.qty === "number" && it.qty > 0 ? it.qty : 1;
    const conv = thbConvertMajor(amt * q, curRaw, tIso, payload);
    if (conv === null || !Number.isFinite(conv)) continue;
    sums[catKey] = (sums[catKey] || 0) + conv;
    totalConverted += conv;
  }

  if (totalConverted <= 0 || !Number.isFinite(totalConverted)) return [];

  const rows = Object.keys(sums)
    .map((k) => {
      const a = sums[k];
      const share =
        typeof a === "number" && Number.isFinite(a)
          ? a / totalConverted
          : 0;
      return { categoryId: k, amountConverted: a, share };
    })
    .sort((a, b) => b.amountConverted - a.amountConverted);
  return rows;
}

/**
 * @returns {Promise<FxPayload>}
 */
async function thbFetchFxPayloadFresh() {
  const ctrl =
    typeof AbortSignal !== "undefined" && AbortSignal.timeout
      ? AbortSignal.timeout(12000)
      : undefined;
  const res = await fetch(
    "https://api.frankfurter.app/latest?from=EUR",
    {
      cache: "no-store",
      signal: ctrl,
    },
  );
  if (!res.ok) throw new Error("fx-http-" + String(res.status));
  /** @type {{ base?: string, date?: string, rates?: Record<string, number> }} */
  const j = await res.json();
  /** @type {Record<string, number>} */
  const rates = {};
  if (j.rates && typeof j.rates === "object") {
    const keys = Object.keys(j.rates);
    for (let i = 0; i < keys.length; i += 1) {
      const k = keys[i].trim().toUpperCase();
      const v = Number(j.rates[keys[i]]);
      if (/^[A-Z]{3}$/.test(k) && Number.isFinite(v) && v > 0) rates[k] = v;
    }
  }
  return {
    base:
      typeof j.base === "string" ? j.base.trim().toUpperCase() : "EUR",
    date: typeof j.date === "string" ? j.date : "",
    rates,
  };
}

/**
 * @returns {Promise<FxPayload | null>}
 */
async function thbEnsureFxRates() {
  const got = await chrome.storage.local.get([
    THB_FX_STORAGE_KEYS.RATES_PAYLOAD,
    THB_FX_STORAGE_KEYS.RATES_FETCHED_MS,
  ]);
  const fetched = Number(got[THB_FX_STORAGE_KEYS.RATES_FETCHED_MS]) || 0;
  /** @type {FxPayload | null} */
  const cached = got[THB_FX_STORAGE_KEYS.RATES_PAYLOAD] || null;
  const stale = Date.now() - fetched > THB_FX_CACHE_MS;
  if (
    !stale &&
    cached &&
    cached.base &&
    cached.rates &&
    Object.keys(cached.rates).length
  )
    return cached;
  try {
    const payload = await thbFetchFxPayloadFresh();
    await chrome.storage.local.set({
      [THB_FX_STORAGE_KEYS.RATES_PAYLOAD]: payload,
      [THB_FX_STORAGE_KEYS.RATES_FETCHED_MS]: Date.now(),
    });
    return payload;
  } catch (_e) {
    if (
      cached &&
      cached.base &&
      cached.rates &&
      Object.keys(cached.rates).length
    )
      return cached;
    return null;
  }
}
