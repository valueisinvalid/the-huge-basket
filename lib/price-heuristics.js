/**
 * Siteye özel seçici yok: innerText + (varsa) JSON-LD bloklarından olası tutar.
 * Oteller ve OTA checkout: toplam tutar için JSON-LD + “total/toplam” satırları ağırlıklı kullanılır.
 */

/** @typedef {{ priceLabel: string, priceAmount: number, currency: string }} PriceGuess */

/**
 * @param {string} sym
 */
function normCurrency(sym) {
  const raw = String(sym || "").trim();
  if (raw === "€") return "EUR";
  if (raw === "$") return "USD";
  if (raw === "£") return "GBP";
  if (raw === "₺") return "TRY";

  const s = raw.toLowerCase();
  if (s === "zł" || s === "pln") return "PLN";
  if (s === "eur" || s === "euro") return "EUR";
  if (s === "usd" || s === "us$") return "USD";
  if (s === "gbp" || s === "sterling") return "GBP";
  if (s === "try" || s === "tl" || s === "lira") return "TRY";
  if (s === "chf" || s === "sfr.") return "CHF";
  if (s === "sek") return "SEK";
  if (s === "nok") return "NOK";
  if (s === "dkk") return "DKK";
  if (s === "aud" || s === "a$") return "AUD";
  if (s === "cad" || s === "c$") return "CAD";
  if (s === "jpy" || s === "¥" || s === "yen") return "JPY";
  if (s === "cny" || s === "rmb" || s === "元") return "CNY";
  if (s === "inr" || s === "₹") return "INR";
  return raw.toUpperCase().slice(0, 8);
}

/** @param {string} tok */
function parseNumToken(tok) {
  const t = String(tok || "")
    .replace(/\s/g, "")
    .replace(/\u00a0/g, "");
  if (!t) return NaN;
  const lastComma = t.lastIndexOf(",");
  const lastDot = t.lastIndexOf(".");
  let norm;
  if (lastComma > lastDot) {
    norm = t.replace(/\./g, "").replace(",", ".");
  } else if (lastDot > lastComma) {
    norm = t.replace(/,/g, "");
  } else if (lastComma !== -1) {
    norm = t.replace(",", ".");
  } else {
    norm = t;
  }
  const n = Number.parseFloat(norm);
  return Number.isFinite(n) ? n : NaN;
}

/**
 * @param {string} url
 */
function thbIsLodgingOtaUrl(url) {
  return /booking\.com|hotels\.com|\bexpedia\.|\bagoda\.(?:com|[/.])|[/.]airbnb\.(?:com|[/.]|$)|(?:^|[/.])trivago\.(?:com|$)|hostelworld|vrbo\./i.test(
    String(url || ""),
  );
}

/** @param {string} w */
function thbLodgingSliceHasTotalAnchor(w) {
  if (
    /\b(grand\s+total|trip\s+total|total\s+for(?:\s+your)?\s+(?:stay|trip|booking)?|stay\s+total|total\s+amount|booking\s+total|checkout\s+total|(?:amount|balance)\s+due|pay(?:able)?\s+today|total\s+due|price\s+for\s+your\s+stay|due\s+(?:today|now)|(?:final|overall)\s+total|(?:sub)?total\b[\s\S]{0,6}\b(?:after|tax|included)|gesamtbetrag|zahlbar|zahlungsbetrag|montant\s+total|total\s+à\s+payer|total\s+a\s+pagar|toplam\s+tutar|ödenecek|genel\s+toplam|prices\s+include)\b/i.test(
      w,
    )
  )
    return true;
  if (/\btotal\s+savings\b|\bpricing\s+savings\b/i.test(w)) return false;
  if (
    /\btotal\b[\s:]*[€£$₺₹]|\btotal\b[^%\n]{0,22}\d{2,}[.,]\d{2}\s*(?:EUR|USD|GBP|TRY|€|£|\$)|\bpay\b[^%\n]{0,40}(?:EUR|USD|GBP|€|£|\$)\s*\d{2,}|\b(?:EUR|USD|GBP|€|£|\$)\s*\d{2,}[^\n]{0,36}\btotal\b|\bdue\b[^%\n]{0,40}(?:EUR|USD|GBP|€|£|\$)\s*\d{2,}/i.test(
      w,
    )
  )
    return true;
  return false;
}

/** @param {string} w */
function thbSliceSuggestsSavingsDiscountOrStrike(w) {
  if (!w) return false;
  if (/you'?re\s+savin(?:g)?|you\s+save\b|(^|[\s(])save\s+[€£$₺₹]/im.test(w)) return true;
  if (
    /\b(?:reward|coupon|promo(?:tion)?|member|exclusive|instant|price|rate)\s+savings\b/i.test(
      w,
    )
  )
    return true;
  if (/\bcash\s*-?\s*back\b|\brebate\b|\brabais\b|\bremise\b|\beconomies\b/i.test(w))
    return true;
  if (
    /\bdescuentos?\b|\bspar(?:en|ein)?\b|\brabatts?\b|\brisparm(?:io|i)\b|\brisparmi\s+di\b/i.test(
      w,
    )
  )
    return true;
  if (/\bnightly\s+savings\b|\bincludes\s+savings\b|\bcompared\s+to\s+[€£$\d]/i.test(w))
    return true;
  if (
    /\bstrike\s*-?\s*through|original\s+fares?|was\s*[:']\s*[€£$₺₹]|\bstatt\s+[€£$₺₹]/i.test(
      w,
    )
  )
    return true;
  if (
    /\bdiscount(?!ed\b)/i.test(w) &&
    /\b(save|saved|savin|off)\b/i.test(w)
  )
    return true;
  if (/\btoday'?s\s+deal\b|\b\d{1,3}\s*%\s+(?:discount|off)\b/i.test(w)) return true;
  if (/\btotal\s+savings\b|\bpricing\s+savings\b/i.test(w)) return true;
  return false;
}

/** @param {string} w */
function thbJsonLdWindowLooksLikeNightUnitOnly(win) {
  const hasUnitNight =
    /UnitPriceSpecification|unitText[^\n]{0,24}night|\b(?:per|\/)\s*night\b|"unitCode"\s*:\s*"DAY"|referenceQuantity[^\n]{0,40}DAY|priceSpecification[^\n]{0,80}(?:daily|DAY|\bNIGHT\b)/i.test(
      win,
    );
  const hasBookingTotalHint =
    /LodgingReservation|HotelReservation|VacationRentalReservation|LodgingBooking|ConfirmedQuantity\b|bookingTotal|depositTotal|checkoutOffer|"total(?:Price|Payout)?"\s*:\s*"[\d.]+|"priceTotal"|Reservation\b.*\btotal|"total"\s*:\s*"[1-9][\d.]*/i.test(
      win,
    );
  return hasUnitNight && !hasBookingTotalHint;
}

/**
 * Küçük indirim / nightly “from €” yakalamalarını ele.
 * @param {string} slice
 * @param {number} index
 * @param {number} labelLen
 */
function thbRejectLodgingPriceCandidate(slice, index, labelLen) {
  const pad = Math.max(labelLen || 24, 32);
  const w = slice.slice(
    Math.max(0, index - 118),
    Math.min(slice.length, index + pad + 118),
  );
  if (thbLodgingSliceHasTotalAnchor(w)) return false;
  if (thbSliceSuggestsSavingsDiscountOrStrike(w)) return true;
  if (
    /\b(?:starting\s+|only\s+)?(?:from|desde|ab|von|(?:vanaf\s+))(€|EUR|£|USD|\$\s*|₺|\bEUR\b|\bUSD\b|\bTRY\b|\bGBP\b)/i.test(
      w,
    ) &&
    /\b(?:night|nights|\b(?:nuit|noches)|gece\b|per\s*-?\s*night|(?:\/|pro|par)\s*-?\s*night)\b/i.test(
      w,
    )
  ) {
    return true;
  }
  return false;
}

/**
 * @param {string} slice
 * @param {number} index
 */
function thbRejectRetailPureSavingsLine(slice, index, labelLen) {
  const w = slice.slice(
    Math.max(0, index - 108),
    Math.min(slice.length, index + Math.max(labelLen, 36) + 108),
  );
  const lw = w.toLowerCase();
  if (
    /\btotal\b|\bprice\b\s*[:]|\bwarenkorb\b|\bcheckout\b|\bin\s+winkel/i.test(lw)
  )
    return false;
  return thbSliceSuggestsSavingsDiscountOrStrike(w);
}

/** @returns {number} */
function inferStayNightsFromUrl(urlStr) {
  if (!urlStr) return 0;
  let u;
  try {
    u = new URL(urlStr);
  } catch {
    return 0;
  }
  const cand = [
    ["checkin", "checkout"],
    ["check_in", "check_out"],
    ["checkIn", "checkOut"],
    ["fromDate", "toDate"],
    ["startDate", "endDate"],
    ["arrival", "departure"],
    ["date_from", "date_to"],
    ["fechainicio", "fechafin"],
    ["travel_start", "travel_end"],
    ["travelStartDate", "travelEndDate"],
    ["tripStart", "tripEnd"],
    ["frm", "to"],
    ["from", "to"],
    ["sid", ""],
  ];

  /** @returns {number} */
  function daysBetweenYmd(ci, co) {
    const a = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(ci).trim());
    const b = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(co).trim());
    if (!a || !b) return 0;
    const t0 = Date.UTC(+a[1], +a[2] - 1, +a[3]);
    const t1 = Date.UTC(+b[1], +b[2] - 1, +b[3]);
    const d = Math.round((t1 - t0) / 86400000);
    return d > 0 && d < 60 ? d : 0;
  }

  for (let i = 0; i < cand.length; i += 1) {
    const a = cand[i][0];
    const b = cand[i][1];
    if (!b) continue;
    const ci = u.searchParams.get(a) || u.searchParams.get(a.replace(/_/g, ""));
    const co = u.searchParams.get(b) || u.searchParams.get(b.replace(/_/g, ""));
    const d = daysBetweenYmd(ci, co);
    if (d) return d;
  }
  return 0;
}

/** @param {string} text */
function inferStayNightsFromText(text) {
  const s = String(text || "").slice(0, 12000);
  const m1 =
    /\b(\d{1,2})\s*(?:night|nights|gece|noche|noches|nächte|\bnuits?\b|notti|\bnätter\b|\bübernachtungen\b)\b/i.exec(
      s,
    );
  if (m1) {
    const n = parseInt(m1[1], 10);
    if (n > 0 && n < 60) return n;
  }
  const m2 =
    /\b(\d{1,2})\s*x\s*(?:night|nights|gece|noches|nächte)\b/i.exec(s);
  if (m2) {
    const n = parseInt(m2[1], 10);
    if (n > 0 && n < 60) return n;
  }
  const mRu = /\b(\d{1,2})\s*(?:ноч(?:ь|ей|и)|сут(?:ок|ки))\b/iu.exec(s);
  if (mRu) {
    const n = parseInt(mRu[1], 10);
    if (n > 0 && n < 60) return n;
  }
  return 0;
}

/**
 * JSON-LD metninde "price" + yakınında "priceCurrency" çiftlerini toplar.
 * @param {string} mergedSight
 * @param {boolean} [lodging] — doğruysa gecelik UnitPrice bloklarını (checkout toplamı değil) atlar.
 * @returns {{ amount: number, currency: string, pos: number }[]}
 */
function thbHarvestJsonLdPricePairs(mergedSight, lodging) {
  const MARK = "[[STRUCTURED_HINTS]]";
  const ix = mergedSight.indexOf(MARK);
  /** JSON-LD bölümü başlangıcı (tüm görünüm metnine göre mutlak karakter dizini) */
  let ldBase = 0;
  /** @type {string} */
  let ld = mergedSight;
  if (ix !== -1) {
    ldBase = ix + MARK.length;
    while (ldBase < mergedSight.length && /\s/.test(mergedSight.charAt(ldBase)))
      ldBase += 1;
    ld = mergedSight.slice(ldBase);
  }
  /** @type {{ amount: number, currency: string, pos: number }[]} */
  const out = [];
  const re = /"price"\s*:\s*"?([\d]{1,3}(?:[.,]\d{3})*(?:[.,]\d{2})|[\d]+\.?\d{0,2})"?/gi;
  let m;
  while ((m = re.exec(ld)) !== null) {
    const posInLd = m.index;
    const globalPos = ldBase + posInLd;
    const winMerged = mergedSight.slice(
      Math.max(0, globalPos - 480),
      Math.min(mergedSight.length, globalPos + 520),
    );
    if (lodging && thbJsonLdWindowLooksLikeNightUnitOnly(winMerged)) continue;

    const winL = ld.slice(Math.max(0, posInLd - 420), posInLd + 100);
    const winR = ld.slice(posInLd, Math.min(ld.length, posInLd + 420));
    const curM =
      winL.match(/"priceCurrency"\s*:\s*"([A-Z]{3})"/) ||
      winR.match(/"priceCurrency"\s*:\s*"([A-Z]{3})"/);
    const cur = curM ? curM[1] : "";
    if (!cur) continue;
    const amount = parseNumToken(m[1]);
    if (!Number.isFinite(amount) || amount < 4 || amount > 700000) continue;
    if (amount === 2024 || amount === 2025 || amount === 2026) continue;
    out.push({ amount, currency: cur, pos: globalPos });
  }
  return out;
}

/**
 * @param {string} slice
 * @param {function(number, string, number, string, string): void} pushCand
 */
function thbPushLodgingTotalLineCandidates(slice, pushCand) {
  /** Konaklama / checkout satırlarındaki anahtar sözcükler (EN/DE/FR/ES/IT/NL/Nordic + TR) */
  const label =
    "(?:grand\\s+total|total\\s*(?:for\\s*your)?(?:trip|stay|amount)?|" +
    "balance\\s*due|pay(?:able)?\\s*today|" +
    "amount\\s*due|trip\\s*total|stay\\s*total|final(?:\\s+(?:balance|price|amount))?|" +
    "gesamt(?:betrag|preis)|zahlbar|zahlungsbetrag|" +
    "montant(?:\\s+(?:total|final))?(?:\\s+ttc|\\s+h\\.?t\\.?)?|total\\s+à\\s+payer|" +
    "somme(?:\\s+totale|\\s+due)|" +
    "total\\s+a\\s+pagar|total\\s+general|importe(?:\\s+total)?|" +
    "totale(?:\\s+pagare|\\s+soggiorno|\\s+prenotazione)?|" +
    "totaal(?:prijs|\\s+(?:tarief|bedrag))?|" +
    "summa|slutsumma|samlet\\s+(?:beløb|belop)|" +
    "toplam|ödenecek|genel\\s+toplam|konaklama\\s*ücreti)";
  const tailCur =
    "(TRY|TL|EUR|USD|GBP|CHF|SEK|NOK|DKK|PLN|AUD|CAD|CNY|JPY|INR|MXN|BRL|€|\\$|£|₺|¥)";
  const leadingTok =
    "((?:EUR|USD|GBP|CHF|TRY|TL|PLN|SEK|NOK|DKK|AUD|CAD|CNY|JPY|INR|MXN|BRL)\\b|\\$|£|₺|¥|€)";
  const re = new RegExp(
    "\\b" +
      label +
      "\\b\\s*[:\\s]*(?:\\([^)]{0,12}\\))?\\s*" +
      "(?:" +
      leadingTok +
      "\\s*" +
      ")?" +
      "([\\d\\s'.,]{4,22})\\s*" +
      "(" +
      tailCur +
      ")?",
    "gi",
  );
  let m;
  while ((m = re.exec(slice)) !== null) {
    const rawNum = m[2]
      .replace(/\s/g, "")
      .replace(/\u00a0/g, "")
      .replace(/'/g, "");
    const amt = parseNumToken(rawNum);
    const rawLead = typeof m[1] === "string" ? m[1].trim() : "";
    const rawTail = typeof m[3] === "string" ? m[3].trim() : "";
    let curHint = rawTail ? normCurrency(rawTail) : "";
    if (!curHint || curHint.length !== 3) {
      curHint = rawLead ? normCurrency(rawLead) : "";
    }
    if (!curHint || curHint.length !== 3) {
      const full = String(m[0] || "");
      if (/€/.test(full) || /\bEUR\b/i.test(full)) curHint = "EUR";
      else if (/\$/.test(full) || /\bUSD\b/i.test(full)) curHint = "USD";
      else if (/£/.test(full) || /\bGBP\b/i.test(full)) curHint = "GBP";
      else if (/₺/.test(full) || /\bTRY\b/i.test(full) || /\bTL\b/i.test(full))
        curHint = "TRY";
    }
    if (!curHint || curHint.length !== 3) continue;
    if (!Number.isFinite(amt) || amt < 20) continue;
    pushCand(m.index, m[0].trim().slice(0, 96), amt, curHint);
  }
}

/**
 * @param {string} pageText
 * @param {string} [pageUrl]
 * @returns {PriceGuess | null}
 */
function guessPrimaryPriceFromVisibleText(pageText, pageUrl) {
  if (!pageText || typeof pageText !== "string") return null;
  const slice = pageText.slice(0, 52000);
  const lodging = pageUrl && thbIsLodgingOtaUrl(pageUrl);
  const nights =
    inferStayNightsFromUrl(String(pageUrl || "")) ||
    inferStayNightsFromText(slice);

  /** @type {{ index: number, priceLabel: string, priceAmount: number, currency: string }[]} */
  const candidates = [];

  function pushCand(index, raw, amount, curCode) {
    if (!Number.isFinite(amount) || amount <= 0 || amount > 800000) return;
    const priceLabel = raw.trim().slice(0, 96);
    const labelLen = priceLabel.length;
    if (lodging && thbRejectLodgingPriceCandidate(slice, index, labelLen)) return;
    if (!lodging && thbRejectRetailPureSavingsLine(slice, index, labelLen)) return;
    candidates.push({
      index,
      priceLabel,
      priceAmount: Math.round(amount * 100) / 100,
      currency: curCode,
    });
  }

  const runners = [
    () => {
      const re = /\b(\d{1,3}(?:[ \u00A0.]\d{3})*,\d{2})\s*(zł|PLN)\b/gi;
      let m;
      while ((m = re.exec(slice)) !== null) {
        pushCand(m.index, m[0], parseNumToken(m[1]), normCurrency(m[2]));
      }
    },
    () => {
      const re = /\b(PLN|zł)\s*(\d{1,3}(?:[ \u00A0.]\d{3})*,\d{2})\b/gi;
      let m;
      while ((m = re.exec(slice)) !== null) {
        pushCand(m.index, m[0], parseNumToken(m[2]), normCurrency(m[1]));
      }
    },
    () => {
      const re =
        /\$\s*(\d{1,3}(?:[ \u00A0,]\d{3})*\.\d{2})\b|\b(\d{1,3}(?:[ \u00A0,]\d{3})*\.\d{2})\s*(USD|\$)/gi;
      let m;
      while ((m = re.exec(slice)) !== null) {
        const tok = m[1] || m[2];
        pushCand(m.index, m[0], parseNumToken(tok), "USD");
      }
    },
    () => {
      const numEuComma = "\\d{1,3}(?:[ \\u00A0.]\\d{3})*,\\d{2}";
      let m;
      const reEuAfter = new RegExp(
        "\\b(" + numEuComma + ")\\s*(€|EUR)\\b",
        "gi",
      );
      while ((m = reEuAfter.exec(slice)) !== null) {
        pushCand(m.index, m[0], parseNumToken(m[1]), "EUR");
      }
      const reEuBefore = new RegExp(
        "(?:\\bEUR|€)\\s*(" + numEuComma + ")\\b",
        "gi",
      );
      while ((m = reEuBefore.exec(slice)) !== null) {
        pushCand(m.index, m[0], parseNumToken(m[1]), "EUR");
      }
    },
    () => {
      const re = /\b(\d{1,3}(?:[ \u00A0,]\d{3})*\.\d{2})\s*(€|EUR)\b/gi;
      let m;
      while ((m = re.exec(slice)) !== null) {
        pushCand(m.index, m[0], parseNumToken(m[1]), "EUR");
      }
    },
    () => {
      const re =
        /\bEUR\s*[:\u2013\u2014\-]?\s*(\d{1,3}(?:[ \u00A0,]\d{3})*(?:[.,]\d{2}))\b/gi;
      let m;
      while ((m = re.exec(slice)) !== null) {
        pushCand(m.index, m[0], parseNumToken(m[1]), "EUR");
      }
    },
    () => {
      if (lodging) return;
      const re =
        /\bfrom\s*[:\u2013\u2014\-]?\s*(€|EUR|£|GBP|\$|USD)?\s*(\d{1,3}(?:[ \u00A0.,]\d{3})*(?:[.,]\d{2}))\b/gi;
      let m;
      while ((m = re.exec(slice)) !== null) {
        const curHint = m[1] ? normCurrency(m[1]) : "EUR";
        pushCand(m.index, m[0], parseNumToken(m[2]), curHint);
      }
    },
    () => {
      const re =
        /(?:EUR|€)\s*(\d{1,3}(?:[ \u00A0,]\d{3})*[.,]\d{2})\b|\b(\d{1,3}(?:[ \u00A0,]\d{3})*[.,]\d{2})\s*€\b/gi;
      let m;
      while ((m = re.exec(slice)) !== null) {
        const tok = m[1] || m[2];
        pushCand(m.index, m[0], parseNumToken(tok), "EUR");
      }
    },
    () => {
      const re = /\b£\s*(\d{1,3}(?:[,\u00A0 ]\d{3})*(?:\.\d{2}))\b/gi;
      let m;
      while ((m = re.exec(slice)) !== null) {
        pushCand(m.index, m[0], parseNumToken(m[1]), "GBP");
      }
    },
    () => {
      const re = /\b(\d{1,3}(?:[,\u00A0 ]\d{3})*(?:\.\d{2}))\s*GBP\b/gi;
      let m;
      while ((m = re.exec(slice)) !== null) {
        pushCand(m.index, m[0], parseNumToken(m[1]), "GBP");
      }
    },
    () => {
      const re =
        /\b(CHF|SFr\.)\s*(\d{1,3}(?:['\u00A0 ]\d{3})*(?:\.\d{2}))|(\d{1,3}(?:['\u00A0 ]\d{3})*(?:\.\d{2}))\s*CHF\b/gi;
      let m;
      while ((m = re.exec(slice)) !== null) {
        const tok = m[2] || m[3];
        pushCand(m.index, m[0], parseNumToken(tok), "CHF");
      }
    },
    () => {
      const re =
        /\b(\d{1,3}(?:[ \u00A0.]\d{3})*,\d{2})\s*(TRY|TL|₺)\b|\b(TRY|TL|₺)\s*(\d{1,3}(?:[ \u00A0.]\d{3})*,\d{2})\b/gi;
      let m;
      while ((m = re.exec(slice)) !== null) {
        const numPart = m[1] || m[4];
        pushCand(m.index, m[0], parseNumToken(numPart), "TRY");
      }
    },
    () => {
      const re =
        /\bTRY\s*(\d{1,3}(?:[.,\u00a0]\d{3})*,\d{2})\b|\b(\d{1,3}(?:[.]\d{3})+,\d{2})\s*TRY\b/gi;
      let m;
      while ((m = re.exec(slice)) !== null) {
        const tok = m[1] || m[2];
        pushCand(m.index, m[0], parseNumToken(tok), "TRY");
      }
    },
    () => {
      const re =
        /(\d{1,3}(?:[ \u00A0.,]\d{3})*(?:[.,]\d{2}))\s*(€|EUR|\$|USD|£|GBP|CHF)(?=[\s\S]{0,36}(?:per\s*night|\/\s*night|\bgece\b|pro\s*nacht|par\s+nuit|por\s+noche|per\s+natt|за\s+ноч))/gi;
      let m;
      while ((m = re.exec(slice)) !== null) {
        pushCand(m.index, m[0], parseNumToken(m[1]), normCurrency(m[2]));
      }
    },
  ];

  for (let i = 0; i < runners.length; i += 1) runners[i]();

  if (lodging) {
    thbPushLodgingTotalLineCandidates(slice, pushCand);
    const harvested = thbHarvestJsonLdPricePairs(pageText, lodging);
    for (let h = 0; h < harvested.length; h += 1) {
      const row = harvested[h];
      pushCand(
        row.pos,
        "JSON-LD " + row.amount + " " + row.currency,
        row.amount,
        row.currency,
      );
    }
  }

  if (!candidates.length) return null;

  function score(c) {
    let s = 420 - Math.min(320, c.index * 0.035);
    const winStart = Math.max(0, c.index - 140);
    const winEnd = Math.min(
      slice.length,
      c.index + c.priceLabel.length + 160,
    );
    const ctx = slice.slice(winStart, winEnd).toLowerCase();

    const boost = [
      "total",
      "toplam",
      "summe",
      "betrag",
      "montant",
      "fare",
      "flight",
      "ticket",
      "return",
      "passenger",
      "tax",
      "fee",
      "price",
      "night",
      "room",
      "stay",
      "hotel",
      "booking",
      "includes",
      "trip",
      "€",
      "eur",
      "£",
      "usd",
      "json-ld",
    ];
    const lodgingBoost = [
      "stay total",
      "trip total",
      "grand total",
      "amount due",
      "due today",
      "price for",
      "reservation total",
      "konaklama",
      "ödenecek",
      "genel",
      "gesamt",
      "zahlbar",
      "à payer",
      "a pagar",
      "somme ",
      "importe ",
      "montant ",
      "checkout ",
    ];
    let b = 0;
    for (; b < boost.length; b += 1) {
      if (ctx.includes(boost[b])) s += lodging ? 22 : 15;
    }
    for (b = 0; b < lodgingBoost.length; b += 1) {
      if (ctx.includes(lodgingBoost[b])) s += lodging ? 28 : 14;
    }

    /** JSON-LD’den düşük indeks ile eklenmiş adayları öne al */
    if (c.priceLabel.indexOf("JSON-LD") !== -1) s += lodging ? 90 : 20;

    const penal = [
      "was ",
      "before",
      "save ",
      "% off",
      "% rabatt",
      "rabais",
      "instead of",
      "old price",
      "sparpreis",
      " vorher ",
      "statt ",
      "soldes",
    ];
    for (let p = 0; p < penal.length; p += 1) {
      if (ctx.includes(penal[p])) s -= lodging ? 30 : 22;
    }

    if (lodging) {
      if (
        thbSliceSuggestsSavingsDiscountOrStrike(slice.slice(winStart, winEnd)) &&
        !thbLodgingSliceHasTotalAnchor(slice.slice(winStart, winEnd))
      ) {
        s -= 88;
      }
      if (/\btotal\s+savings\b/i.test(ctx)) s -= 115;
      if (
        /\b(?:starting|only)\s+from\b|\bfrom\s+[€£$₺₹]\s*\d|\bfrom\s+eur\b|\bfrom\s+usd\b/i.test(
          ctx,
        ) &&
        !thbLodgingSliceHasTotalAnchor(slice.slice(winStart, winEnd))
      )
        s -= nights >= 2 ? 58 : 24;
      if (/\bmember\s+discount\b|\bvip\s+savings\b|\bdeal\s+price\s+savings\b/i.test(ctx))
        s -= 45;
    }

    const perNightLodging =
      ctx.includes("per night") ||
      ctx.includes("pro nacht") ||
      ctx.includes("par nuit") ||
      ctx.includes("por noche") ||
      ctx.includes("per natt") ||
      ctx.includes("/ night") ||
      ctx.includes("за но");
    if (lodging && perNightLodging) s -= nights >= 2 ? 18 : 0;
    if (c.priceAmount < 2.5) s -= 18;
    if (c.priceAmount >= 15 && c.priceAmount < 200000) s += lodging ? 12 : 8;
    return s;
  }

  let best = candidates[0];
  let bestScore = score(best);
  for (let j = 1; j < candidates.length; j += 1) {
    const sc = score(candidates[j]);
    if (sc > bestScore || (sc === bestScore && candidates[j].index < best.index)) {
      best = candidates[j];
      bestScore = sc;
    }
  }

  if (lodging && nights >= 2) {
    /** Gecelik tutar sızmışsa, skor seçiminden daha yüksek toplamlı LD var ise üste çek */
    const tryBucket = [];
    let k = 0;
    for (; k < candidates.length; k += 1) {
      if (candidates[k].currency === best.currency)
        tryBucket.push(candidates[k]);
    }
    if (tryBucket.length) {
      let maxAm = tryBucket[0].priceAmount;
      let pick = tryBucket[0];
      let kk = 1;
      for (; kk < tryBucket.length; kk += 1) {
        if (tryBucket[kk].priceAmount > maxAm) {
          maxAm = tryBucket[kk].priceAmount;
          pick = tryBucket[kk];
        }
      }
      const multGuess = Math.max(best.priceAmount * nights, best.priceAmount);
      if (
        maxAm >= multGuess * 0.88 ||
        (maxAm >= best.priceAmount * 1.85 && nights >= 2)
      ) {
        best = pick;
        best.priceLabel = best.priceLabel.includes("JSON-LD")
          ? `${best.currency} · tahmini konaklama toplamı`
          : best.priceLabel.slice(0, 96);
      }
    }
  }

  return best;
}
