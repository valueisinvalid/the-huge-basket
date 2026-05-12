/**
 * ============================================================================
 * The Huge Basket — Background Service Worker (Manifest V3)
 * ============================================================================
 * Görevleri:
 *  - Content script’ten gelen "ham sayfa yükünü" alır.
 *  - chrome.storage.local üzerinden JWT ve sepet limiti doğrular.
 *  - Limit veya kimlik doğrulama başarısızsa API çağrısı yapmadan cevap döner.
 *  - Uygunsa REST API’ye POST atar (LLM/backend ürünü anlamlandırır).
 *
 * NOT: MV3 service worker zaman zaman uyku moduna girer; kalıcı state için storage kullanın.
 */

// config.js ile aynı klasör hiyerarşisinden ../lib ile yüklenir
importScripts("../lib/config.js");
importScripts("../lib/price-heuristics.js");
importScripts("../lib/category-tags.js");
importScripts("../lib/i18n.js");
importScripts("../lib/context-hints.js");
importScripts("../lib/translate-mymemory.js");
importScripts("../lib/thb-extract-fastpath.js");

/** @typedef {{ url: string, pageText: string, semanticJsonLdSnippet?: string, candidateImages: string[], collectedAt: string, pageTitle?: string, basketId?: string, pageDescription?: string }} PageDumpPayload */

const DEFAULT_BASKET_ID = "default";

const STORAGE_KEYS = Object.freeze({
  AUTH_TOKEN: "thb_authToken",
  /** Eski sürüm tek sepet; migrasyon sonra silinir */
  LEGACY_BASKET_ITEMS: "thb_basketItems",
  /** @type {Record<string, { id?: string, title?: string, imageUrl?: string, sourceUrl?: string, addedAt: string, basketId?: string, priceLabel?: string, priceAmount?: number|null, currency?: string, tags?: string[] }[]> } */
  ITEMS_BY_BASKET: "thb_itemsByBasket",
  /** @type {{ id: string, name: string, createdAt: string }[]} */
  BASKET_CATALOG: "thb_basketCatalog",
  ACTIVE_BASKET_ID: "thb_activeBasketId",
  BASKET_LIMIT: "thb_basketLimit",
  /** @type {string} — anonymized edit events for offline improvement (FIFO cap in handler). */
  TRAINING_EDIT_LOG: "thb_trainingEditLog",
});

/**
 * Eski düz liste varsa nesneye aktarır; katalog/boş sepet oluşturur.
 */
async function ensureWorkspaceNormalized() {
  const raw = await chrome.storage.local.get([
    STORAGE_KEYS.LEGACY_BASKET_ITEMS,
    STORAGE_KEYS.ITEMS_BY_BASKET,
    STORAGE_KEYS.BASKET_CATALOG,
    STORAGE_KEYS.ACTIVE_BASKET_ID,
  ]);

  let itemsMapRaw = raw[STORAGE_KEYS.ITEMS_BY_BASKET];
  let catalog = raw[STORAGE_KEYS.BASKET_CATALOG];
  let activeId =
    typeof raw[STORAGE_KEYS.ACTIVE_BASKET_ID] === "string" &&
    raw[STORAGE_KEYS.ACTIVE_BASKET_ID].trim() !== ""
      ? raw[STORAGE_KEYS.ACTIVE_BASKET_ID].trim()
      : DEFAULT_BASKET_ID;

  const modernMap =
    itemsMapRaw !== null &&
    typeof itemsMapRaw === "object" &&
    !Array.isArray(itemsMapRaw);

  /** @type {Record<string, any[]>} */
  let itemsMap = {};

  if (!modernMap) {
    /** @type {any[]} */
    const legacyFlat = Array.isArray(raw[STORAGE_KEYS.LEGACY_BASKET_ITEMS])
      ? raw[STORAGE_KEYS.LEGACY_BASKET_ITEMS]
      : [];
    const seeded = legacyFlat.map((row) =>
      typeof row === "object" && row !== null
        ? { ...row, basketId: DEFAULT_BASKET_ID }
        : row,
    );
    catalog = [
      {
        id: DEFAULT_BASKET_ID,
        name: "Genel",
        createdAt: new Date().toISOString(),
      },
    ];
    itemsMap = { [DEFAULT_BASKET_ID]: seeded };
    activeId = DEFAULT_BASKET_ID;

    await chrome.storage.local.set({
      [STORAGE_KEYS.ITEMS_BY_BASKET]: itemsMap,
      [STORAGE_KEYS.BASKET_CATALOG]: catalog,
      [STORAGE_KEYS.ACTIVE_BASKET_ID]: activeId,
    });
    await chrome.storage.local.remove(STORAGE_KEYS.LEGACY_BASKET_ITEMS);
  } else {
    itemsMap = /** @type {Record<string, any[]>}*/ (itemsMapRaw);
  }

  if (!Array.isArray(catalog) || catalog.length === 0) {
    catalog = [
      {
        id: DEFAULT_BASKET_ID,
        name: "Genel",
        createdAt: new Date().toISOString(),
      },
    ];
    await chrome.storage.local.set({ [STORAGE_KEYS.BASKET_CATALOG]: catalog });
  }

  for (let i = 0; i < catalog.length; i += 1) {
    const cid = catalog[i].id;
    if (!Array.isArray(itemsMap[cid])) {
      itemsMap[cid] = [];
    }
  }

  let activeResolved = catalog.some((row) => row.id === activeId)
    ? activeId
    : catalog[0].id;

  if (activeResolved !== activeId) {
    activeId = activeResolved;
    await chrome.storage.local.set({
      [STORAGE_KEYS.ACTIVE_BASKET_ID]: activeId,
    });
  }

  await chrome.storage.local.set({
    [STORAGE_KEYS.ITEMS_BY_BASKET]: itemsMap,
    [STORAGE_KEYS.BASKET_CATALOG]: catalog,
  });

  return { catalog, itemsMap, activeId };
}

/**
 * Hedef sepet kimliği: payload seçili ise ve katalogdaysa kullanılır; aksi aktif sepets.
 * @param {PageDumpPayload} payload
 */
function resolveBasketIdForMutation(payload, workspace) {
  const req =
    typeof payload.basketId === "string"
      ? payload.basketId.trim()
      : "";
  if (
    req !== "" &&
    workspace.catalog.some((row) => row.id === req)
  ) {
    return req;
  }
  return workspace.activeId;
}

/**
 * API kökünü ve yolu birleştirir.
 * @param {string} path
 */
function buildUrl(path) {
  const base = THB_CONFIG.API_BASE_URL.replace(/\/$/, "");
  const p = path.startsWith("/") ? path : `/${path}`;
  return `${base}${p}`;
}

/** Fiyat heuristic’leri için yapısal veriyi düz görünür metne ekler */
function mergePriceSightText(payload) {
  const a =
    typeof payload.pageText === "string" ? payload.pageText : "";
  const b =
    typeof payload.semanticJsonLdSnippet === "string"
      ? payload.semanticJsonLdSnippet
      : "";
  return `${a}\n[[STRUCTURED_HINTS]]\n${b}`.slice(0, 65000);
}

/**
 * Backend yokken: gerçekçi bir ürün cevabı üretir (yalnızca storage’a yazmak için).
 * LLM yoktur; başlık sayfa başlığı veya görünür metnin kısaltmasından türetilir.
 * @param {PageDumpPayload} payload
 */
function buildMockBackendResponse(payload) {
  const preferredId =
    typeof payload.clientEntryId === "string" &&
    payload.clientEntryId.trim() !== ""
      ? payload.clientEntryId.trim()
      : "";
  let title =
    (payload.pageTitle && String(payload.pageTitle).trim()) || "";
  if (!title && payload.pageText) {
    const snippet = payload.pageText.replace(/\s+/g, " ").trim().slice(0, 96);
    title = snippet ? `${snippet}${snippet.length >= 96 ? "…" : ""}` : "Sayfadaki öğe (demo)";
  }
  if (!title) title = "Demo ürün";
  const imageUrl =
    Array.isArray(payload.candidateImages) && payload.candidateImages.length
      ? payload.candidateImages[0]
      : "";
  const sight = mergePriceSightText(/** @type {PageDumpPayload}*/ payload);
  const priceGuess = guessPrimaryPriceFromVisibleText(sight, payload.url || "");
  return {
    mock: true,
    product: {
      id: preferredId || `mock-${Date.now()}`,
      title,
      imageUrl,
      sourceUrl: payload.url,
      priceLabel: priceGuess ? priceGuess.priceLabel : "",
      priceAmount: priceGuess ? priceGuess.priceAmount : null,
      currency: priceGuess ? priceGuess.currency : "",
    },
  };
}

/**
 * Sunucunun döndürdüğü alanları ve gerekiyorsa sayfa içi metinden sezgisel fiyat tahminini birleştirir.
 * @param {Record<string, any>} product — apiJson içindeki düzleştirilmiş ürün
 * @param {PageDumpPayload | null | undefined} pagePayload
 */
function mergeBasketPriceFields(product, pagePayload) {
  const pr = product || {};
  let priceLabel = String(pr.priceLabel || pr.priceDisplay || pr.formattedPrice || "").trim();
  let currency = String(pr.currency || pr.currencyCode || "").trim();
  let rawAmount =
    typeof pr.priceAmount === "number"
      ? pr.priceAmount
      : typeof pr.amount === "number"
        ? pr.amount
        : typeof pr.unitPrice === "number"
          ? pr.unitPrice
          : NaN;

  const pageGuess =
    pagePayload &&
    ((pagePayload.pageText && pagePayload.pageText.trim() !== "") ||
      (typeof pagePayload.semanticJsonLdSnippet === "string" &&
        pagePayload.semanticJsonLdSnippet.trim() !== ""))
      ? guessPrimaryPriceFromVisibleText(
          mergePriceSightText(
            /** @type {PageDumpPayload}*/ (pagePayload || {}),
          ),
          typeof pagePayload.url === "string" ? pagePayload.url : "",
        )
      : null;

  if (pageGuess) {
    if (!priceLabel && pageGuess.priceLabel) priceLabel = pageGuess.priceLabel;
    if (!Number.isFinite(rawAmount)) rawAmount = pageGuess.priceAmount;
    if (!currency && pageGuess.currency) currency = pageGuess.currency;
  }

  let priceAmount = Number.isFinite(rawAmount)
    ? Math.round(rawAmount * 100) / 100
    : null;

  return { priceLabel, currency, priceAmount };
}

/**
 * Açıklama: API + sayfadaki özet/meta.
 * @param {Record<string, any>} product
 * @param {PageDumpPayload | null | undefined} pagePayload
 */
function mergeBasketDescription(product, pagePayload) {
  const pr = product || {};
  let d = "";
  if (typeof pr.description === "string" && pr.description.trim())
    d = pr.description.trim();
  if (
    (!d || d.length < 8) &&
    pagePayload &&
    typeof pagePayload.pageDescription === "string"
  )
    d = pagePayload.pageDescription.trim();
  if (!d.length && pagePayload && pagePayload.pageText) {
    d = String(pagePayload.pageText)
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 560);
    if (d.length >= 557) d = `${d}…`;
  }
  if (!d.length && pagePayload && pagePayload.pageTitle) {
    d = String(pagePayload.pageTitle).trim();
  }
  if (d.length > 920) return `${d.slice(0, 917)}…`;
  return d;
}

/**
 * API etiketleri ile sayfa sinyallerinden türetilenleri birleştirir.
 * @param {Record<string, any>} product
 * @param {PageDumpPayload | null | undefined} pagePayload
 * @returns {string[]}
 */
function mergeBasketTags(product, pagePayload) {
  const pr = product || {};
  /** @type {string[]} */
  const fromApi = [];
  if (Array.isArray(pr.tags)) {
    for (let i = 0; i < pr.tags.length; i += 1) {
      const n = thbNormalizeTagToken(String(pr.tags[i]));
      if (n) fromApi.push(n);
    }
  } else if (typeof pr.category === "string" && pr.category.trim()) {
    const n = thbNormalizeTagToken(pr.category);
    if (n) fromApi.push(n);
  }

  const inferred = guessTagsFromPageDump({
    url: pagePayload && pagePayload.url,
    pageTitle: pagePayload && pagePayload.pageTitle,
    pageText: pagePayload && pagePayload.pageText,
    semanticJsonLdSnippet:
      pagePayload && pagePayload.semanticJsonLdSnippet,
  });

  /** @type {string[]} */
  const merged = [];
  const seen = new Set();
  const push = (t) => {
    if (!t || seen.has(t)) return;
    seen.add(t);
    merged.push(t);
  };
  for (let i = 0; i < inferred.length; i += 1) push(inferred[i]);
  for (let i = 0; i < fromApi.length; i += 1) push(fromApi[i]);
  if (!merged.length) merged.push("genel");
  return merged.slice(0, 3);
}

/**
 * Token + seçili aktif sepetski kalemler + kabuk meta.
 */
async function readAuthAndBasketState() {
  const data = await chrome.storage.local.get([
    STORAGE_KEYS.AUTH_TOKEN,
    STORAGE_KEYS.BASKET_LIMIT,
  ]);

  const workspace = await ensureWorkspaceNormalized();
  /** @type {any[]} */
  const activeBucket = Array.isArray(workspace.itemsMap[workspace.activeId])
    ? workspace.itemsMap[workspace.activeId]
    : [];

  const token = data[STORAGE_KEYS.AUTH_TOKEN] || null;
  const limit =
    typeof data[STORAGE_KEYS.BASKET_LIMIT] === "number"
      ? data[STORAGE_KEYS.BASKET_LIMIT]
      : THB_CONFIG.DEFAULT_BASKET_LIMIT;
  return { token, workspace, activeItems: activeBucket, limit };
}

/**
 * Başarılı eklemeden sonra sepet öğelerini ve son 3 ürün görünümünü günceller.
 * Backend’in döndürdüğü alanlar siteye göre değişebileceği için esnek parse edilir.
 * @param {object} apiJson
 * @param {string} fallbackSourceUrl
 * @param {PageDumpPayload | undefined} pagePayload ham metin yeniden kullanılacaksa
 */
async function persistBasketAfterSuccess(apiJson, fallbackSourceUrl, pagePayload) {
  const prefs = await chrome.storage.local.get([
    "thb_uiLocale",
    "thb_translateProducts",
  ]);
  const localeRaw = prefs.thb_uiLocale;
  const locale =
    typeof thbNormalizeUiLocale === "function"
      ? thbNormalizeUiLocale(localeRaw)
      : "tr";
  const translateOn =
    prefs.thb_translateProducts === true ||
    prefs.thb_translateProducts === "true";

  const ws = await ensureWorkspaceNormalized();

  /** @type {Record<string, any[]>} */
  const nextMap = {};
  const keysExisting = Object.keys(ws.itemsMap);
  for (let z = 0; z < keysExisting.length; z += 1) {
    const k = keysExisting[z];
    nextMap[k] = Array.isArray(ws.itemsMap[k])
      ? ws.itemsMap[k].slice()
      : [];
  }

  const basketIdResolved = resolveBasketIdForMutation(
    /** @type {PageDumpPayload}*/ (pagePayload),
    ws,
  );

  if (!Array.isArray(nextMap[basketIdResolved])) {
    nextMap[basketIdResolved] = [];
  }

  const product =
    apiJson.product ||
    apiJson.item ||
    apiJson.data ||
    apiJson;

  const priceMerged = mergeBasketPriceFields(product, pagePayload);
  const tagsMerged = mergeBasketTags(product, pagePayload);
  /** @type {string[]} */
  const hintLines =
    typeof thbExtractContextHintLines === "function"
      ? thbExtractContextHintLines(pagePayload, locale)
      : [];
  let descMerged = mergeBasketDescription(product, pagePayload);
  if (hintLines.length) {
    const sepHint = locale === "en" ? " · " : " · ";
    descMerged =
      hintLines.join(sepHint) + (descMerged ? sepHint + descMerged : "");
  }

  /** @type {string} */
  let tit =
    product.title ||
    product.name ||
    product.normalizedTitle ||
    (locale === "en" ? "New item" : "Yeni ürün");
  const titleBefore = tit;
  let descWorking = descMerged;

  const tgtLng = locale === "en" ? "en" : "tr";

  const doTrNow =
    translateOn &&
    typeof thbTranslateViaMyMemory === "function" &&
    typeof thbT === "function";
  try {
    if (doTrNow && tit.trim().length > 1 && tit.trim().length < 920) {
      const nt = await thbTranslateViaMyMemory(String(tit), tgtLng);
      if (
        nt &&
        typeof nt === "string" &&
        nt.trim().toLowerCase() !== String(tit).trim().toLowerCase()
      ) {
        tit = nt.trim();
      }
    }

    const maxBlob = 980;
    if (doTrNow && descWorking && descWorking.trim().length > 1) {
      if (descWorking.length <= maxBlob) {
        const nd = await thbTranslateViaMyMemory(descWorking.trim(), tgtLng);
        if (nd && nd.length > 8) descWorking = nd.trim();
      } else {
        const nd = await thbTranslateViaMyMemory(
          descWorking.slice(0, maxBlob).trim() + "…",
          tgtLng,
        );
        if (nd && nd.length > 8) descWorking = nd.trim();
      }
    }
  } catch (_trE) {
    tit = titleBefore;
    descWorking = descMerged;
  }

  const newEntry = {
    id: product.id != null ? String(product.id) : `local-${Date.now()}`,
    basketId: basketIdResolved,
    title: tit,
    imageUrl:
      product.imageUrl ||
      product.image ||
      product.primaryImage ||
      "",
    sourceUrl: product.sourceUrl || product.url || fallbackSourceUrl,
    addedAt: new Date().toISOString(),
    priceLabel: priceMerged.priceLabel,
    currency: priceMerged.currency,
    priceAmount: priceMerged.priceAmount,
    tags: tagsMerged,
    description: descWorking,
  };

  if (
    translateOn &&
    (titleBefore !== tit || descMerged.trim() !== descWorking.trim())
  ) {
    newEntry.originalTitle = titleBefore;
    newEntry.originalDescription = descMerged;
  }

  nextMap[basketIdResolved] = [...nextMap[basketIdResolved], newEntry];
  await chrome.storage.local.set({
    [STORAGE_KEYS.ITEMS_BY_BASKET]: nextMap,
  });
}

/**
 * Ham sayfa verisini backend’e POST eder.
 * Backend tarafında LLM bu payload’dan başlık/fiyat/varyant çıkarımı yapar.
 * @param {PageDumpPayload} payload
 * @param {string} token
 */
async function postPageDumpToApi(payload, token) {
  const url = buildUrl(THB_CONFIG.ENDPOINTS.ADD_FROM_PAGE);
  /** @type {AbortSignal | undefined} */
  let signal;
  try {
    if (typeof AbortSignal !== "undefined" && AbortSignal.timeout) {
      signal = AbortSignal.timeout(65000);
    }
  } catch (_e) {
    signal = undefined;
  }
  const res = await fetch(url, {
    method: "POST",
    signal,
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({
      url: payload.url,
      pageText: payload.pageText,
      candidateImages: payload.candidateImages,
      collectedAt: payload.collectedAt,
      pageTitle: payload.pageTitle || null,
      basketId: payload.basketId || null,
      semanticJsonLdSnippet: payload.semanticJsonLdSnippet || null,
      pageDescription:
        typeof payload.pageDescription === "string"
          ? payload.pageDescription.slice(0, 920)
          : null,
      tierBHtml:
        typeof payload.tierBHtml === "string" && payload.tierBHtml.length
          ? payload.tierBHtml.slice(0, 200000)
          : null,
      clientEntryId:
        typeof payload.clientEntryId === "string" ? payload.clientEntryId : null,
      locale: typeof payload.locale === "string" ? payload.locale : "tr",
      capture:
        payload.capture && typeof payload.capture === "object"
          ? payload.capture
          : {
              /** Eski/legacy yol: sade pageText'i tierA gibi paketleyip prompt'a yapısal veri sağla. */
              tierA: {
                url: payload.url || "",
                canonicalUrl: payload.url || "",
                documentTitle: payload.pageTitle || "",
                meta: {
                  ogTitle: "",
                  ogDescription: "",
                  metaDescription: payload.pageDescription || "",
                },
                jsonLdJoined: payload.semanticJsonLdSnippet || "",
                visibleTextSample:
                  typeof payload.pageText === "string"
                    ? payload.pageText.slice(0, 28000)
                    : "",
                candidateImages: Array.isArray(payload.candidateImages)
                  ? payload.candidateImages
                  : [],
                collectedAt: payload.collectedAt || new Date().toISOString(),
              },
              tierBHtml: null,
              networkCandidates: [],
            },
      userClickContext:
        payload.userClickContext && typeof payload.userClickContext === "object"
          ? payload.userClickContext
          : null,
    }),
  });

  const text = await res.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = { raw: text };
  }

  if (!res.ok) {
    const message =
      (json && (json.message || json.error || json.detail)) ||
      `API hatası: ${res.status}`;
    throw new Error(message);
  }
  return json;
}

/**
 * Tier A/B capture → PageDumpPayload (reconcile / API).
 * @param {{ tierA?: Record<string, any>, networkCandidates?: any[], tierBHtml?: string | null, basketId?: string }} capture
 * @param {string} entryId
 */
function buildPageDumpFromCapture(capture, entryId) {
  const tierA = capture && capture.tierA ? capture.tierA : {};
  const nets = Array.isArray(capture.networkCandidates)
    ? capture.networkCandidates
    : [];
  const netText = nets
    .map((n) => (n && typeof n.bodyText === "string" ? n.bodyText : ""))
    .join("\n")
    .slice(0, 36000);
  const visible = String(tierA.visibleTextSample || "");
  const maxC = THB_CONFIG.MAX_PAGE_TEXT_CHARS || 60000;
  const pageText = `${visible}\n${netText}`.slice(0, maxC);
  const meta = tierA.meta && typeof tierA.meta === "object" ? tierA.meta : {};
  const pageDescription = [meta.ogDescription, meta.metaDescription]
    .filter((x) => typeof x === "string" && x.trim())
    .join(" · ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 920);
  const tierB =
    typeof capture.tierBHtml === "string" && capture.tierBHtml.length
      ? capture.tierBHtml.slice(0, 200000)
      : null;

  return {
    url: typeof tierA.url === "string" ? tierA.url : "",
    pageTitle: typeof tierA.documentTitle === "string" ? tierA.documentTitle : "",
    pageText,
    semanticJsonLdSnippet: String(tierA.jsonLdJoined || "").slice(0, 13000),
    candidateImages: Array.isArray(tierA.candidateImages)
      ? tierA.candidateImages
      : [],
    collectedAt:
      typeof tierA.collectedAt === "string"
        ? tierA.collectedAt
        : new Date().toISOString(),
    pageDescription,
    basketId: typeof capture.basketId === "string" ? capture.basketId : "",
    clientEntryId: entryId,
    tierBHtml: tierB,
    userClickContext:
      capture && capture.clickContext && typeof capture.clickContext === "object"
        ? capture.clickContext
        : null,
  };
}

/**
 * @param {Record<string, any[]>} itemsMap
 */
function cloneItemsMapShallow(itemsMap) {
  /** @type {Record<string, any[]>} */
  const next = {};
  const keys = Object.keys(itemsMap);
  for (let i = 0; i < keys.length; i += 1) {
    const k = keys[i];
    next[k] = Array.isArray(itemsMap[k]) ? itemsMap[k].slice() : [];
  }
  return next;
}

async function getThbUiLocaleQuick() {
  const skim = await chrome.storage.local.get(["thb_uiLocale"]);
  return typeof thbNormalizeUiLocale === "function"
    ? thbNormalizeUiLocale(
        /** @type {{ thb_uiLocale?: string }}*/ (skim).thb_uiLocale,
      )
    : "tr";
}

/**
 * @param {Record<string, any>} cur
 * @param {ReturnType<typeof thbFastPathFromCapture>} fp
 * @param {Record<string, number>} fc
 */
function applyHighConfidenceFastPath(cur, fp, fc) {
  const out = { ...cur };
  const T_TITLE = 0.8;
  const T_DESC = 0.72;
  const T_PRICE = 0.83;
  const T_TAG = 0.7;
  if (fp.title && fc.title >= T_TITLE) out.title = fp.title;
  if (fp.description && fc.description >= T_DESC) {
    out.description = String(fp.description).slice(0, 920);
  }
  if (fc.price >= T_PRICE && Number.isFinite(fp.priceAmount) && fp.currency) {
    out.priceAmount = fp.priceAmount;
    out.currency = fp.currency;
    out.priceLabel = fp.priceLabel;
  }
  if (fc.tag >= T_TAG && fp.tagToken) {
    const tok =
      typeof thbNormalizeTagToken === "function"
        ? thbNormalizeTagToken(fp.tagToken)
        : "";
    if (tok) out.tags = [tok];
  }
  return out;
}

/**
 * LLM ürünü öncelikli birleştirir; boş alanlarda mevcut merge* sezgileri kullanılır.
 * @param {Record<string, any>} cur
 * @param {PageDumpPayload} pageDump
 * @param {Record<string, any>} raw
 */
function mergeLlmProductFirst(cur, pageDump, raw) {
  const p = raw || {};
  /** @type {Record<string, any>} */
  let out = { ...cur };

  const llmTitle = String(p.title || p.name || "").trim();
  if (llmTitle) out.title = llmTitle.slice(0, 500);

  const llmDesc = String(p.description || "").trim();
  if (llmDesc.length > 12) {
    out.description = llmDesc.slice(0, 920);
  } else {
    const fb = mergeBasketDescription(p, pageDump);
    if (fb && String(fb).trim().length > 12) {
      out.description = String(fb).slice(0, 920);
    }
  }

  if (Array.isArray(p.tags) && p.tags.length) {
    /** @type {string[]} */
    const norm = [];
    for (let i = 0; i < p.tags.length; i += 1) {
      const t =
        typeof thbNormalizeTagToken === "function"
          ? thbNormalizeTagToken(String(p.tags[i]))
          : "";
      if (t) norm.push(t);
    }
    if (norm.length) out.tags = norm.slice(0, 3);
  } else if (typeof p.tag === "string" && p.tag.trim()) {
    const one =
      typeof thbNormalizeTagToken === "function"
        ? thbNormalizeTagToken(p.tag)
        : "";
    if (one) out.tags = [one];
  } else {
    const mt = mergeBasketTags(p, pageDump);
    if (mt.length) out.tags = mt.slice(0, 3);
  }

  const amt =
    typeof p.priceAmount === "number"
      ? p.priceAmount
      : typeof p.price_amount === "number"
        ? p.price_amount
        : NaN;
  const curCode = String(p.currency || p.currencyCode || "")
    .trim()
    .toUpperCase();
  if (Number.isFinite(amt) && /^[A-Z]{3}$/.test(curCode)) {
    out.priceAmount = Math.round(amt * 100) / 100;
    out.currency = curCode;
    const pl = String(p.priceLabel || p.price_label || "").trim();
    out.priceLabel = pl || `${out.priceAmount} ${out.currency}`;
  } else {
    const m = mergeBasketPriceFields(p, pageDump);
    if (m.priceLabel) out.priceLabel = m.priceLabel;
    if (m.currency) out.currency = m.currency;
    if (Number.isFinite(m.priceAmount)) out.priceAmount = m.priceAmount;
  }

  const img = p.imageUrl || p.image || p.primaryImage;
  if (typeof img === "string" && img.trim() && !out.imageUrl) {
    out.imageUrl = img.trim();
  }

  return out;
}

/**
 * Silent reconcile: mock modda JSON-LD + mock; canlı modda LLM birincil, ağ hatasında sezgisel yedek.
 * @param {string} basketId
 * @param {string} entryId
 * @param {{ tierA?: Record<string, any>, networkCandidates?: any[], tierBHtml?: string | null, clickContext?: Record<string, unknown> | null }} capture
 */
async function reconcileBasketRow(basketId, entryId, capture) {
  const pageDump = buildPageDumpFromCapture(
    { ...capture, basketId },
    entryId,
  );
  const fp = thbFastPathFromCapture(capture);
  const fc = fp.confidence || {};

  const ws = await ensureWorkspaceNormalized();
  const nextMap = cloneItemsMapShallow(ws.itemsMap);
  const rowList = Array.isArray(nextMap[basketId]) ? nextMap[basketId] : [];
  const idx = rowList.findIndex((r) => String(r.id) === String(entryId));
  if (idx === -1) return;

  /** @type {Record<string, any>} */
  let cur = { ...rowList[idx] };

  const T_TITLE = 0.8;
  const T_DESC = 0.72;
  const T_PRICE = 0.83;
  const T_TAG = 0.7;

  if (THB_CONFIG.USE_MOCK_API) {
    cur = applyHighConfidenceFastPath(cur, fp, fc);
    const apiResult = buildMockBackendResponse(pageDump);
    const product =
      apiResult.product || apiResult.item || apiResult.data || apiResult;
    const priceMerged = mergeBasketPriceFields(product, pageDump);
    const tagsMerged = mergeBasketTags(product, pageDump);
    const descMerged = mergeBasketDescription(product, pageDump);

    if (fc.title < T_TITLE) {
      const t = product.title || product.name;
      if (typeof t === "string" && t.trim()) cur.title = t.trim();
    }
    if (fc.description < T_DESC && descMerged && descMerged.length > 12) {
      if (!cur.description || String(cur.description).length < 20) {
        cur.description = descMerged.slice(0, 920);
      }
    }
    if (fc.price < T_PRICE) {
      if (priceMerged.priceLabel) cur.priceLabel = priceMerged.priceLabel;
      if (priceMerged.currency) cur.currency = priceMerged.currency;
      if (Number.isFinite(priceMerged.priceAmount))
        cur.priceAmount = priceMerged.priceAmount;
    }
    if (fc.tag < T_TAG && tagsMerged.length) {
      cur.tags = tagsMerged.slice(0, 3);
    }
    const img =
      product.imageUrl || product.image || product.primaryImage || "";
    if (img && !cur.imageUrl) cur.imageUrl = img;
  } else {
    pageDump.capture = {
      tierA: capture.tierA,
      tierBHtml: pageDump.tierBHtml,
      networkCandidates: Array.isArray(capture.networkCandidates)
        ? capture.networkCandidates
        : [],
    };
    if (capture.clickContext && typeof capture.clickContext === "object") {
      pageDump.userClickContext = capture.clickContext;
    }
    pageDump.locale = await getThbUiLocaleQuick();

    /** @type {Record<string, any> | null} */
    let apiResult = null;
    try {
      const auth = await readAuthAndBasketState();
      if (auth.token) {
        apiResult = await postPageDumpToApi(pageDump, auth.token);
      }
    } catch (_e) {
      apiResult = null;
    }

    if (apiResult) {
      const product =
        apiResult.product || apiResult.item || apiResult.data || apiResult;
      cur = mergeLlmProductFirst(cur, pageDump, product);
    } else {
      cur = applyHighConfidenceFastPath(cur, fp, fc);
      const mock = buildMockBackendResponse(pageDump);
      const product =
        mock.product || mock.item || mock.data || mock;
      const priceMerged = mergeBasketPriceFields(product, pageDump);
      const tagsMerged = mergeBasketTags(product, pageDump);
      const descMerged = mergeBasketDescription(product, pageDump);
      if (fc.title < T_TITLE) {
        const t = product.title || product.name;
        if (typeof t === "string" && t.trim()) cur.title = t.trim();
      }
      if (fc.description < T_DESC && descMerged && descMerged.length > 12) {
        if (!cur.description || String(cur.description).length < 20) {
          cur.description = descMerged.slice(0, 920);
        }
      }
      if (fc.price < T_PRICE) {
        if (priceMerged.priceLabel) cur.priceLabel = priceMerged.priceLabel;
        if (priceMerged.currency) cur.currency = priceMerged.currency;
        if (Number.isFinite(priceMerged.priceAmount))
          cur.priceAmount = priceMerged.priceAmount;
      }
      if (fc.tag < T_TAG && tagsMerged.length) {
        cur.tags = tagsMerged.slice(0, 3);
      }
      const img =
        product.imageUrl || product.image || product.primaryImage || "";
      if (img && !cur.imageUrl) cur.imageUrl = img;
    }
  }

  cur.thbReconcilePending = false;
  cur.thbOptimistic = false;
  cur.thbLastReconcileAt = new Date().toISOString();

  rowList[idx] = cur;
  nextMap[basketId] = rowList;
  await chrome.storage.local.set({
    [STORAGE_KEYS.ITEMS_BY_BASKET]: nextMap,
  });
}

/**
 * @param {Record<string, any>} record
 */
async function appendTrainingEditLog(record) {
  const key = STORAGE_KEYS.TRAINING_EDIT_LOG;
  const raw = await chrome.storage.local.get([key]);
  const arr = Array.isArray(raw[key]) ? raw[key].slice() : [];
  const row =
    record && typeof record === "object"
      ? { ...record, at: record.at || new Date().toISOString() }
      : { at: new Date().toISOString() };
  arr.push(row);
  while (arr.length > 400) arr.shift();
  await chrome.storage.local.set({ [key]: arr });
}

/**
 * Optimistic UI: storage write first, reconcile async (no user wait).
 * @param {{ basketId?: string, optimisticSnapshot: Record<string, any>, capture: Record<string, any> }} payload
 */
async function handleOptimisticAddToBasket(payload) {
  let { token, workspace, limit } = await readAuthAndBasketState();

  const skimLoc = await chrome.storage.local.get(["thb_uiLocale"]);
  const locUi =
    typeof thbNormalizeUiLocale === "function"
      ? thbNormalizeUiLocale(
          /** @type {{ thb_uiLocale?: string }}*/ (skimLoc).thb_uiLocale,
        )
      : "tr";

  const resolvedBasketKey = resolveBasketIdForMutation(
    /** @type {PageDumpPayload}*/ (payload),
    workspace,
  );
  const bucketNow = Array.isArray(workspace.itemsMap[resolvedBasketKey])
    ? workspace.itemsMap[resolvedBasketKey]
    : [];

  if (!token && THB_CONFIG.USE_MOCK_API) {
    token = `mock-jwt:auto:${Date.now()}`;
    await chrome.storage.local.set({ [STORAGE_KEYS.AUTH_TOKEN]: token });
  }

  if (!token) {
    return {
      ok: false,
      code: "AUTH_REQUIRED",
      message: thbT(locUi, "sw_login_required_sep"),
    };
  }

  if (bucketNow.length >= limit) {
    return {
      ok: false,
      code: "BASKET_LIMIT_EXCEEDED",
      message:
        typeof thbTpl === "function" && typeof thbT === "function"
          ? thbTpl(thbT(locUi, "sw_basket_full"), { limit })
          : `Bu sepet ${limit} kalem ile dolu.`,
    };
  }

  const snap = payload.optimisticSnapshot || {};
  const entryId =
    typeof snap.id === "string" && snap.id.trim() !== ""
      ? snap.id.trim()
      : `opt-${Date.now()}`;

  /** @type {string[]} */
  const tagsIn =
    Array.isArray(snap.tags) && snap.tags.length
      ? snap.tags.map((t) => String(t)).filter(Boolean)
      : ["genel"];

  const newEntry = {
    id: entryId,
    basketId: resolvedBasketKey,
    title: typeof snap.title === "string" && snap.title.trim() ? snap.title.trim() : "Item",
    description:
      typeof snap.description === "string" && snap.description.trim()
        ? snap.description.trim().slice(0, 920)
        : "",
    imageUrl: typeof snap.imageUrl === "string" ? snap.imageUrl : "",
    sourceUrl:
      typeof snap.sourceUrl === "string" && snap.sourceUrl.trim()
        ? snap.sourceUrl.trim()
        : payload.capture &&
            payload.capture.tierA &&
            typeof payload.capture.tierA.url === "string"
          ? payload.capture.tierA.url
          : "",
    addedAt: new Date().toISOString(),
    priceLabel: typeof snap.priceLabel === "string" ? snap.priceLabel : "",
    currency: typeof snap.currency === "string" ? snap.currency : "",
    priceAmount:
      typeof snap.priceAmount === "number" && Number.isFinite(snap.priceAmount)
        ? snap.priceAmount
        : null,
    tags: tagsIn.slice(0, 3),
    thbOptimistic: true,
    thbReconcilePending: true,
  };

  const ws2 = await ensureWorkspaceNormalized();
  const nextMap = cloneItemsMapShallow(ws2.itemsMap);
  if (!Array.isArray(nextMap[resolvedBasketKey])) {
    nextMap[resolvedBasketKey] = [];
  }
  nextMap[resolvedBasketKey] = [...nextMap[resolvedBasketKey], newEntry];
  await chrome.storage.local.set({
    [STORAGE_KEYS.ITEMS_BY_BASKET]: nextMap,
  });

  const cap = payload.capture && typeof payload.capture === "object"
    ? payload.capture
    : {};
  void reconcileBasketRow(resolvedBasketKey, entryId, {
    ...cap,
    basketId: resolvedBasketKey,
  }).catch(() => {});

  return {
    ok: true,
    code: "ADDED",
    immediate: true,
    id: entryId,
    message: typeof thbT === "function" ? thbT(locUi, "sw_item_added") : "OK.",
  };
}

/**
 * Content script ADD_TO_BASKET mesajını işler.
 * @param {PageDumpPayload | Record<string, any>} payload
 */
async function handleAddToBasket(payload) {
  if (payload && payload.capture && payload.optimisticSnapshot) {
    return handleOptimisticAddToBasket(
      /** @type {{ basketId?: string, optimisticSnapshot: Record<string, any>, capture: Record<string, any> }}*/ (
        payload
      ),
    );
  }

  let { token, workspace, limit } = await readAuthAndBasketState();

  const skimLoc = await chrome.storage.local.get(["thb_uiLocale"]);
  const locUi =
    typeof thbNormalizeUiLocale === "function"
      ? thbNormalizeUiLocale(
          /** @type {{ thb_uiLocale?: string }}*/ (skimLoc).thb_uiLocale,
        )
      : "tr";

  const resolvedBasketKey = resolveBasketIdForMutation(
    /** @type {PageDumpPayload}*/ (payload),
    workspace,
  );
  const bucketNow = Array.isArray(workspace.itemsMap[resolvedBasketKey])
    ? workspace.itemsMap[resolvedBasketKey]
    : [];

  /**
   * Mock modda token yoksa otomatik yerel oturum: backend olmayan kullanıcılar popup’a
   * uğramadan da Huge Basket deposuna yazabilsin (gerçek API’de token sunucudan şart kalır).
   */
  if (!token && THB_CONFIG.USE_MOCK_API) {
    token = `mock-jwt:auto:${Date.now()}`;
    await chrome.storage.local.set({ [STORAGE_KEYS.AUTH_TOKEN]: token });
  }

  if (!token) {
    return {
      ok: false,
      code: "AUTH_REQUIRED",
      message: thbT(locUi, "sw_login_required_sep"),
    };
  }

  if (bucketNow.length >= limit) {
    return {
      ok: false,
      code: "BASKET_LIMIT_EXCEEDED",
      message:
        typeof thbTpl === "function" && typeof thbT === "function"
          ? thbTpl(thbT(locUi, "sw_basket_full"), { limit })
          : `Bu sepet ${limit} kalem ile dolu.`,
    };
  }

  try {
    const apiResult = THB_CONFIG.USE_MOCK_API
      ? buildMockBackendResponse(payload)
      : await postPageDumpToApi(payload, token);
    await persistBasketAfterSuccess(apiResult, payload.url, payload);
    return {
      ok: true,
      code: "ADDED",
      message: typeof thbT === "function" ? thbT(locUi, "sw_item_added") : "OK.",
      backend: apiResult,
    };
  } catch (err) {
    return {
      ok: false,
      code: "API_ERROR",
      message: err instanceof Error ? err.message : String(err),
    };
  }
}

/**
 * Popup’tan tetiklenebilir basit giriş (JWT storage’a yazılır).
 * Üretimde refresh token, cihaz kilidi vb. eklenmelidir.
 */
async function handleLoginRequest(credentials) {
  if (THB_CONFIG.USE_MOCK_API) {
    const safeEmail =
      (credentials.email && String(credentials.email).trim()) ||
      "demo@local";
    const token = `mock-jwt:${Date.now()}:${encodeURIComponent(safeEmail).slice(0, 120)}`;
    await chrome.storage.local.set({ [STORAGE_KEYS.AUTH_TOKEN]: token });
    return { ok: true, mock: true };
  }

  const url = buildUrl(THB_CONFIG.ENDPOINTS.LOGIN);
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      email: credentials.email,
      password: credentials.password,
    }),
  });
  const text = await res.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = {};
  }

  if (!res.ok) {
    return {
      ok: false,
      message:
        (json && (json.message || json.error)) || `Giriş başarısız (${res.status})`,
    };
  }

  const token =
    (json && (json.token || json.access_token || json.jwt)) || null;
  if (!token) {
    return {
      ok: false,
      message: "Sunucu geçerli bir token döndürmedi.",
    };
  }

  await chrome.storage.local.set({ [STORAGE_KEYS.AUTH_TOKEN]: token });
  return { ok: true };
}

/**
 * İlk yüklemede sepet limiti anahtarı yoksa yapılandırmadan varsayılan yazar.
 * Böylece popup’taki doluluk oranı ile background doğrulaması tek kaynakta buluşur.
 */
chrome.runtime.onInstalled.addListener(async () => {
  const data = await chrome.storage.local.get([
    STORAGE_KEYS.BASKET_LIMIT,
    "thb_preferred_currency",
  ]);
  if (typeof data[STORAGE_KEYS.BASKET_LIMIT] !== "number") {
    await chrome.storage.local.set({
      [STORAGE_KEYS.BASKET_LIMIT]: THB_CONFIG.DEFAULT_BASKET_LIMIT,
    });
  }
  if (typeof data.thb_preferred_currency !== "string") {
    await chrome.storage.local.set({ thb_preferred_currency: "TRY" });
  }
});

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!message || typeof message.type !== "string") {
    return;
  }

  if (message.type === "THB_ADD_TO_BASKET") {
    handleAddToBasket(message.payload).then(sendResponse).catch((err) => {
      sendResponse({
        ok: false,
        code: "UNKNOWN",
        message: err instanceof Error ? err.message : String(err),
      });
    });
    return true;
  }

  if (message.type === "THB_LOGIN") {
    handleLoginRequest(message.credentials).then(sendResponse).catch((err) => {
      sendResponse({
        ok: false,
        message: err instanceof Error ? err.message : String(err),
      });
    });
    return true;
  }

  if (message.type === "THB_LOGOUT") {
    chrome.storage.local
      .remove(STORAGE_KEYS.AUTH_TOKEN)
      .then(() => sendResponse({ ok: true }));
    return true;
  }

  if (message.type === "THB_WARM_WORKSPACE") {
    ensureWorkspaceNormalized()
      .then(() => sendResponse({ ok: true }))
      .catch((err) =>
        sendResponse({
          ok: false,
          message: err instanceof Error ? err.message : String(err),
        }),
      );
    return true;
  }

  if (message.type === "THB_LOG_ITEM_EDIT") {
    appendTrainingEditLog(message.record || {})
      .then(() => sendResponse({ ok: true }))
      .catch((err) =>
        sendResponse({
          ok: false,
          message: err instanceof Error ? err.message : String(err),
        }),
      );
    return true;
  }
});
