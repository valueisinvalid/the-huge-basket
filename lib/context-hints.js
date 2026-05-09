/**
 * Sepet öğesi açıklamasına eklenen kısa bağlam çıkarımı (heuristik).
 * Service worker içinde price-heuristics.js sonrasında importScripts edilir.
 */

/** @param {unknown} payload */
/** @returns {string} */
function thbCxNormTxt(payload, field) {
  const p = payload && typeof payload === "object" ? payload : {};
  const raw = /** @type {any}*/ (p)[field];
  return typeof raw === "string"
    ? raw.replace(/\s+/g, " ").trim()
    : "";
}

/** @param {{ url?: string, pageTitle?: string, pageText?: string }} p */
function thbCxLodgingContext(p) {
  const url = String(p.url || "");
  return /booking\.|hotels\.|expedia\.|[/.]airbnb\.|agoda\./i.test(url);
}

/** @param {{ pageTitle?: string, pageText?: string, url?: string }} p */
function thbCxFlightContext(p) {
  const blob = `${String(p.pageTitle || "")} ${String(p.url || "")} ${String(p.pageText || "").slice(0, 2600)}`;
  return /\bryanair\b|easyjet|skyscanner|google\s+flights|flight|uçuş|havayolu|turkish\s+airlines|thy\.com|opodo\b|trip\.com\/flight\b|ferry\b|trainline\b|uç(?:ak)?\s*bilet/i.test(
    blob,
  );
}

/** @param {{ pageText?: string, pageTitle?: string, url?: string }} p */
function thbCxApparelContext(p) {
  const blob =
    `${String(p.url || "")} ${String(p.pageTitle || "")} ${String(p.pageText || "").slice(0, 4200)}`.toLowerCase();
  return (
    /\b(hm\.com|uniqlo|zara|lcw|koton|defacto|bershka|pull\s*&\s*bear)\b|\b(tişört|t-?shirt|jean|gömlek|elbise|sneaker|ayakkabi|footwear)\b|\b(?:size|beden|taille|größe)\b/.test(
      blob,
    ) || /\bFashionProduct|"@type"\s*:\s*"Wearable"/i.test(blob)
  );
}

/** @param {string} slice */
/** @returns {string} */
function thbCxExtractSize(slice) {
  const s = slice.slice(0, 26000);
  const patterns = [
    /\b(?:size|beden|taille|größe|beden\b)\s*[:\s]\s*(XXS|XS|S|M|L|XL|XXL|\d{1,3}(?:[/.]\d+)?(?:\s*[-/]\s*(?:XS|S|M|L|XL|XXL|\d{1,3}))?)\b/i,
    /\bselected\s+[:\s]*((?:XXS|XS|S|M|L|XL|XXL|[2-9]\d{1,2}))\b/i,
    /\bEU\s*[:\s]*(\d{2}(?:\/\d+)?|[3-9]\d{1,2}(?:\.5)?)\b/i,
  ];
  for (let pi = 0; pi < patterns.length; pi += 1) {
    const m = patterns[pi].exec(s);
    if (m && m[1]) return String(m[1]).trim();
  }
  return "";
}

/**
 * @returns {{ adults: number | null, children: number | null }}
 * @param {string} txt
 */
function thbCxGuestGuess(txt) {
  const s = String(txt || "").slice(0, 32000);
  let adults = null;
  let children = null;

  const a1 =
    /\b(\d+)\s*(?:yetiskins?|yetişkins?|\badults?\b(?:\s*only|\s*&|\s*\())/i.exec(
      s,
    );
  if (a1) adults = parseInt(a1[1], 10);
  else {
    const a2 =
      /\b(?:for\s+)(\d+)\s*(?:yetiskins?|adults?\b(?:\s*only|\s*&)?)/i.exec(s);
    if (a2) adults = parseInt(a2[1], 10);
  }

  const c1 =
    /\b(\d+)\s*(?:children|child\b|cocuks?|\bcocuk\b|kids?\b(?:\(\d+\))?)/i.exec(
      s,
    );
  if (c1) children = parseInt(c1[1], 10);

  if (
    adults !== null &&
    (Number.isNaN(adults) || adults < 0 || adults > 30)
  ) {
    adults = null;
  }
  if (
    children !== null &&
    (Number.isNaN(children) || children < 0 || children > 20)
  ) {
    children = null;
  }

  return { adults, children };
}

/** @param {string} text */
function thbCxFlightBriefLine(text) {
  const lines = String(text || "")
    .split(/\n/)
    .map((l) =>
      String(l || "")
        .replace(/\u00a0/g, " ")
        .trim(),
    )
    .filter(Boolean);
  const max = Math.min(lines.length, 220);
  for (let li = 0; li < max; li += 1) {
    const ln = lines[li];
    if (ln.length < 460 && /\d{1,2}[:.]?\s*\d{2}/.test(ln) && (/[–\-→]/.test(ln) || /\bto\b/i.test(ln))) {
      return ln;
    }
  }
  return "";
}

/** @typedef {{ url?: string, pageTitle?: string, pageText?: string, semanticJsonLdSnippet?: string }} PageCx */

/** @returns {string[]}
 * @param {PageCx | undefined | null} payload
 * @param {"tr"|"en"} locale */

function thbExtractContextHintLines(payload, locale) {
  /** @type {string[]} */
  const out = [];
  if (!payload) return out;
  const isEn = locale === "en";

  const pageText = thbCxNormTxt(payload, "pageText");
  const url = String(payload.url || "").trim();
  const title = thbCxNormTxt(payload, "pageTitle");
  const ld = thbCxNormTxt(payload, "semanticJsonLdSnippet").slice(0, 6400);

  /** @type {string} */
  const combine = `${pageText} ${ld}`;
  const peek = `${title} ${url} ${combine}`.slice(0, 5000);

  if (typeof inferStayNightsFromUrl === "undefined" ||
    typeof inferStayNightsFromText === "undefined") {
    return out;
  }

  if (thbCxLodgingContext(payload)) {
    const nights =
      inferStayNightsFromUrl(url) || inferStayNightsFromText(pageText || combine);
    const { adults, children } = thbCxGuestGuess(pageText || combine || peek);

    const partsGuest = [];
    if (adults !== null && adults !== undefined) {
      partsGuest.push(
        isEn
          ? adults === 1
            ? "1 adult"
            : `${adults} adults`
          : adults === 1
            ? "1 yetişkin"
            : `${adults} yetişkin`,
      );
    }
    if (children !== null && children !== undefined && children > 0) {
      partsGuest.push(
        isEn
          ? children === 1
            ? "1 child"
            : `${children} children`
          : children === 1
            ? "1 çocuk"
            : `${children} çocuk`,
      );
    }

    if (partsGuest.length || nights >= 1) {
      let line =
        partsGuest.length > 0 ? partsGuest.join(isEn ? ", " : " · ") : "";
      if (nights >= 1) {
        const nPhrase =
          nights === 1
            ? isEn
              ? "1 night"
              : "1 gece"
            : isEn
              ? `${nights} nights`
              : `${nights} gece`;
        line =
          line.length > 0
            ? `${line}${isEn ? " · " : " · "}${nPhrase}`
            : nPhrase;
      }
      if (line.length > 0) out.push(line);
    }

    const di = /\b(\d{1,2})\s+[A-Za-zäöüşğ]{3,9}\s+(\d{4})/.exec(pageText.slice(0, 8000));
    const di2 =
      /\b(\d{4})-(\d{2})-(\d{2})\b[^\n]{0,16}\b(\d{4})-(\d{2})-(\d{2})\b/.exec(
        pageText.slice(0, 9000),
      );
    let dateHint = "";
    if (di) dateHint = di[0].replace(/\s+/g, " ");
    else if (di2)
      dateHint = `${di2[1]}-${di2[2]}-${di2[3]} → ${di2[4]}-${di2[5]}-${di2[6]}`;
    if (dateHint.length > 4 && dateHint.length < 90)
      out.push(isEn ? `Stay: ${dateHint}` : `Tarihler: ${dateHint}`);
  } else if (thbCxFlightContext(payload)) {
    const ln = thbCxFlightBriefLine(pageText);
    const q = ln || title;
    if (q.length > 4 && q.length < 440)
      out.push(isEn ? `Itinerary: ${q.slice(0, 320)}` : `Uçuş: ${q.slice(0, 320)}`);
  } else if (thbCxApparelContext(payload)) {
    const sz = thbCxExtractSize(pageText.length ? pageText : peek);
    if (sz.length)
      out.push(
        isEn
          ? `Size / variant detected: ${sz}`
          : `Beden / varyant ipucu: ${sz}`,
      );
  }

  return out.slice(0, 4);
}
