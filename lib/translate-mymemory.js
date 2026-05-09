/**
 * MyMemory Translate (ücretsiz kotası sınırlı; üretim için kendi anahtarınızı bağlayın).
 * Service worker veya HTTPS fetch izni olan bağlamdan çağırın.
 */

/**
 * @param {string} text
 * @param {"tr"|"en"} target
 * @returns {Promise<string>}
 */
async function thbTranslateViaMyMemory(text, target) {
  const q = String(text || "").trim();
  if (!q || q.length < 2) return q;
  const tgt = target === "en" ? "en-US" : "tr";
  /** Kısıt: uzun blokları bölerek istek yap */
  const cap = 480;
  if (q.length <= cap) {
    return await thbMyMemoryFetchOnce(q, tgt);
  }

  /** @type {string[]} */
  const segments = [];
  let off = 0;
  while (off < q.length && segments.length < 8) {
    const bite = q.slice(off, off + cap);
    if (!bite.trim()) break;
    // Anlamlı sınır: nokta / ·
    let cutPos = bite.length;
    if (bite.length >= cap && off + cap < q.length) {
      const lx = bite.lastIndexOf(". ");
      const bx = bite.lastIndexOf(" · ");
      const cx = bite.lastIndexOf(", ");
      const best = Math.max(lx, bx, cx);
      if (best >= cap - 220) cutPos = best + (lx === best ? 2 : lx === bx ? bx : 2);
    }
    segments.push(q.slice(off, off + cutPos));
    off += cutPos;
    await new Promise((r) => setTimeout(r, 220));
  }

  /** @type {string[]} */
  const outs = [];
  for (let i = 0; i < segments.length; i += 1) {
    outs.push(await thbMyMemoryFetchOnce(segments[i].trim(), tgt));
    await new Promise((r) => setTimeout(r, 240));
  }
  return outs.join(" ").replace(/\s+/g, " ").trim();
}

/**
 * @param {string} phrase
 * @param {string} tgt
 */
async function thbMyMemoryFetchOnce(phrase, tgt) {
  const qp = phrase.slice(0, 500);
  const url =
    "https://api.mymemory.translated.net/get?q=" +
    encodeURIComponent(qp) +
    "&langpair=Auto|" +
    encodeURIComponent(tgt.split("-")[0]);
  try {
    const ctrl =
      typeof AbortSignal !== "undefined" && AbortSignal.timeout
        ? AbortSignal.timeout(11000)
        : undefined;
    const res = await fetch(url, { cache: "no-store", signal: ctrl });
    if (!res.ok) return phrase;
    const json = /** @type {any}*/ (await res.json());
    const t =
      json &&
      json.responseData &&
      typeof json.responseData.translatedText === "string"
        ? json.responseData.translatedText
        : "";
    if (!t || t.trim().length < 1) return phrase;
    if (/\bINVALID\s+LANGUAGE\b/i.test(t)) return phrase;
    return t.trim();
  } catch (_) {
    return phrase;
  }
}
