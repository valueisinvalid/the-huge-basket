/**
 * ============================================================================
 * The Huge Basket — Popup
 * ============================================================================
 * - Giriş formu background service worker’a mesaj gönderir (THB_LOGIN).
 *   Başarılı olursa JWT chrome.storage.local içine yazılır (service worker tarafında).
 * - Çoklu isimli sepetler: thb_basketCatalog / thb_itemsByBasket.
 * - Son 3 ürün: aktif seçili sepet dizisinden.
 * - Doluluk: mevcut öğe sayısı / sepet limiti (thb_basketLimit veya varsayılan).
 */

const DEFAULT_BASKET_ID = "default";

const STORAGE_KEYS = {
  AUTH_TOKEN: "thb_authToken",
  ITEMS_BY_BASKET: "thb_itemsByBasket",
  BASKET_CATALOG: "thb_basketCatalog",
  ACTIVE_BASKET_ID: "thb_activeBasketId",
  BASKET_LIMIT: "thb_basketLimit",
  AUTO_CAPTURE_SITE: "thb_autoCaptureSiteCart",
  UI_LOCALE: "thb_uiLocale",
  TRANSLATE_PRODUCTS: "thb_translateProducts",
};

/** @type {"tr"|"en"} */
let popupEffectiveLocale = "tr";

/** `chrome.storage.local.get` için önceden derlenmiş anahtar listeleri (çok satırlı dizi yazımından kaçınmak için). */
const THB_KEYS_REMOVE_ENTRY = Object.freeze([
  STORAGE_KEYS.ITEMS_BY_BASKET,
  STORAGE_KEYS.BASKET_CATALOG,
  STORAGE_KEYS.ACTIVE_BASKET_ID,
]);

const THB_KEYS_AUTH_SNIP = Object.freeze([STORAGE_KEYS.AUTH_TOKEN]);

const THB_KEYS_DASH_REFRESH = Object.freeze([
  STORAGE_KEYS.BASKET_LIMIT,
  STORAGE_KEYS.ITEMS_BY_BASKET,
  STORAGE_KEYS.BASKET_CATALOG,
  STORAGE_KEYS.ACTIVE_BASKET_ID,
  STORAGE_KEYS.AUTH_TOKEN,
]);

const THB_KEYS_NEW_BASKET_CLONE = Object.freeze([
  STORAGE_KEYS.BASKET_CATALOG,
  STORAGE_KEYS.ITEMS_BY_BASKET,
]);

/**
 * Storage henüz yoksa (çoklu senaryo): lib/config.js → DEFAULT_BASKET_LIMIT ile tutarlı tutun.
 */
const DEFAULT_LIMIT_FALLBACK = 50;

const $ = (id) => document.getElementById(id);

/**
 * Dil + statik başlıklar — `popupEffectiveLocale` aşağıda kullanılır.
 * @param {"tr"|"en"} lang
 */
function applyPopupStaticTexts(lang) {
  popupEffectiveLocale = lang;
  document.documentElement.lang = lang === "en" ? "en" : "tr";
  if (typeof thbT !== "function") return;
  /** @type {NodeListOf<HTMLElement>}*/
  const n1 = document.querySelectorAll("[data-i18n]");
  for (let i = 0; i < n1.length; i += 1) {
    const k = n1[i].dataset.i18n;
    if (!k) continue;
    n1[i].textContent = /** @type {any}*/ thbT(lang, k);
  }
  /** @type {NodeListOf<HTMLElement>}*/
  const n2 = document.querySelectorAll("[data-i18n-text]");
  for (let j = 0; j < n2.length; j += 1) {
    const kj = n2[j].dataset.i18nText;
    if (!kj) continue;
    n2[j].textContent = /** @type {any}*/ thbT(lang, kj);
  }
}

async function popupRefreshLocaleBindings() {
  const hit = await chrome.storage.local.get([
    STORAGE_KEYS.UI_LOCALE,
    STORAGE_KEYS.TRANSLATE_PRODUCTS,
    STORAGE_KEYS.AUTO_CAPTURE_SITE,
  ]);

  /** @suppress {ambiguous} coerce */
  const raw =
    /** @type {{
     * thb_uiLocale?: string,
     * thb_translateProducts?: unknown,
    }}*/


    /** @type {any}*/ (hit);

  /** @suppress {ambiguous} coerce */
  const skimAuto = /** @type {any}*/ (hit)[STORAGE_KEYS.AUTO_CAPTURE_SITE];

  const selLang = $("uiLangSelect");
  if (selLang) {
    const v = typeof raw.thb_uiLocale === "string" ? raw.thb_uiLocale : "auto";
    selLang.value = v === "en" ? "en" : v === "tr" ? "tr" : "auto";
  }
  const chkTr = $("translateProductsCheckbox");
  if (chkTr) {
    chkTr.checked =
      raw.thb_translateProducts === true ||
      raw.thb_translateProducts === "true";
  }
  const autoCh = $("autoCaptureCheckbox");
  if (autoCh) {
    autoCh.checked =
      skimAuto === undefined ||
      skimAuto === null
        ? true
        : skimAuto !== false;
  }

  const eff =
    typeof thbNormalizeUiLocale === "function"
      ? thbNormalizeUiLocale(raw.thb_uiLocale)
      : "tr";
  applyPopupStaticTexts(eff);
}

let popupLocaleControlsWired = false;

/** Dil / çeviri seçicilerinde tek sefer bağla. */
function wireLocaleControlsOnce() {
  if (popupLocaleControlsWired) return;
  popupLocaleControlsWired = true;
  const sel = $("uiLangSelect");
  if (sel) {
    sel.addEventListener("change", async () => {
      await chrome.storage.local.set({
        [STORAGE_KEYS.UI_LOCALE]: sel.value === "auto" ? "auto" : sel.value,
      });
      await refreshDashboard();
    });
  }
  const trCh = $("translateProductsCheckbox");
  if (trCh) {
    trCh.addEventListener("change", async () => {
      await chrome.storage.local.set({
        [STORAGE_KEYS.TRANSLATE_PRODUCTS]: !!trCh.checked,
      });
    });
  }
}

/** Dizi değilse boş dizi döndürür (aynı referansı paylaşmaz). */
function thbBucketCopy(v) {
  if (Array.isArray(v)) {
    return v.slice();
  }
  return [];
}

/** Storage’dan gelen sepet haritasını güvenli biçimde nesneye çevirir. */
function thbBasketMapFromStorage(v) {
  if (v !== null && typeof v === "object" && !Array.isArray(v)) {
    return /** @type {Record<string, any[]>} */ (v);
  }
  return {};
}

/** Okuma için: yalnızca dizi ise döndürür, değilse []. */
function thbExistingArray(v) {
  return Array.isArray(v) ? v : [];
}

/** Küçük bilgi satırı (.fx-muted) — `className` / `note` adı karmaşasından kaçınır. */
function thbFxMutedDiv(message) {
  const el = document.createElement("div");
  el.setAttribute("class", "fx-muted");
  el.textContent = String(message != null ? message : "");
  return el;
}

function thbShortSnippet(text, maxLen) {
  const s = String(text || "")
    .replace(/\s+/g, " ")
    .trim();
  if (!s) return "";
  const m =
    typeof maxLen === "number" && maxLen > 20 ? maxLen : 140;
  return s.length > m ? `${s.slice(0, m - 1)}…` : s;
}

/**
 * @param {HTMLElement} host
 * @param {string[] | undefined} tagIds
 */
function thbRenderTagChips(host, tagIds) {
  host.innerHTML = "";
  const arr = Array.isArray(tagIds) && tagIds.length ? tagIds : ["genel"];
  const fallback =
    typeof THB_TAG_LABELS_TR !== "undefined"
      ? /** @type {Record<string,string>}*/ /** @type {any}*/ (THB_TAG_LABELS_TR)
      : {};
  for (let i = 0; i < arr.length; i += 1) {
    const id = arr[i];
    const span = document.createElement("span");
    span.className = "tag-chip";
    span.textContent =
      typeof thbChipLabel === "function"
        ? thbChipLabel(popupEffectiveLocale, id)
        : fallback[id] || id;
    host.appendChild(span);
  }
}

/**
 * chrome.runtime.sendMessage için Promise sarmalayıcı
 * @param {object} message
 */
function describeItemPrice(it) {
  const intlLc =
    typeof thbIntlLocale === "function"
      ? thbIntlLocale(popupEffectiveLocale)
      : "tr-TR";
  if (it.priceLabel && String(it.priceLabel).trim()) {
    return String(it.priceLabel).trim();
  }
  if (
    typeof it.priceAmount === "number" &&
    typeof it.currency === "string" &&
    /^[A-Z]{3}$/i.test(it.currency.trim())
  ) {
    const cur = it.currency.trim().toUpperCase();
    try {
      return new Intl.NumberFormat(intlLc, {
        style: "currency",
        currency: cur,
      }).format(it.priceAmount);
    } catch (_e) {
      return `${it.priceAmount} ${cur}`;
    }
  }
  if (typeof it.priceAmount === "number") return String(it.priceAmount);
  return "—";
}

function summarizeTotals(items) {
  const bucket = {};
  for (let i = 0; i < items.length; i += 1) {
    const it = items[i];
    if (typeof it.priceAmount !== "number" || !it.currency) continue;
    const code = String(it.currency).trim().toUpperCase();
    if (!code || code.length !== 3) continue;
    if (!bucket[code]) bucket[code] = 0;
    bucket[code] += it.priceAmount;
  }
  return bucket;
}

function renderTotalsByCurrency(items) {
  const el = $("totalsByCurrency");
  if (!el) return;
  const sums = summarizeTotals(items);
  const keys = Object.keys(sums);
  const intlLc =
    typeof thbIntlLocale === "function"
      ? thbIntlLocale(popupEffectiveLocale)
      : "tr-TR";
  el.innerHTML = "";
  if (!keys.length) {
    el.textContent =
      typeof thbT === "function"
        ? thbT(popupEffectiveLocale, "no_resolvable_price")
        : "—";
    return;
  }
  for (let k = 0; k < keys.length; k += 1) {
    const c = keys[k];
    const amt = sums[c];
    const line = document.createElement("div");
    line.textContent =
      `${c}: ` +
      (() => {
        try {
          return new Intl.NumberFormat(intlLc, {
            style: "currency",
            currency: c,
          }).format(amt);
        } catch (_e) {
          return `${amt} ${c}`;
        }
      })() +
      " " +
      (typeof thbT === "function"
        ? thbT(popupEffectiveLocale, "mock_suffix")
        : "(…)");
    el.appendChild(line);
  }
}

async function renderTotalsWithFx(items) {
  const convEl = $("totalsFxLine");
  renderTotalsByCurrency(items);
  if (!convEl) return;
  convEl.innerHTML = "";
  const sums = summarizeTotals(items);

  if (!Object.keys(sums).length) {
    return;
  }

  if (
    typeof thbLoadPreferredCurrency !== "function" ||
    typeof thbEnsureFxRates !== "function" ||
    typeof thbConvertedMixedTotal !== "function" ||
    typeof thbCurrencyFractionDigits !== "function"
  ) {
    convEl.appendChild(
      thbFxMutedDiv(thbT(popupEffectiveLocale, "fx_module_missing")),
    );
    return;
  }

  const fxSel = $("fxPreferredCurrency");
  const pref =
    fxSel && fxSel.value
      ? fxSel.value
      : await thbLoadPreferredCurrency();

  const intlLc =
    typeof thbIntlLocale === "function"
      ? thbIntlLocale(popupEffectiveLocale)
      : "tr-TR";

  try {
    const pkg = await thbEnsureFxRates();
    const agg = thbConvertedMixedTotal(items, pref, pkg);
    if (!pkg) {
      convEl.appendChild(thbFxMutedDiv(thbT(popupEffectiveLocale, "fx_rates_none")));
      return;
    }
    if (agg.converted === null) {
      convEl.appendChild(
        thbFxMutedDiv(thbT(popupEffectiveLocale, "fx_convert_none_roll")),
      );
      return;
    }
    const fd = thbCurrencyFractionDigits(agg.target);
    const strong = document.createElement("div");
    strong.className = "fx-total-line";
    const cur = String(agg.target);
    const dLabel = agg.date ? String(agg.date) : "—";
    const nfFmt = new Intl.NumberFormat(intlLc, {
      style: "currency",
      currency: cur,
      minimumFractionDigits: fd,
      maximumFractionDigits: fd,
    });
    const amtStr = nfFmt.format(agg.converted);
    strong.textContent =
      typeof thbTpl === "function" && typeof thbT === "function"
        ? thbTpl(thbT(popupEffectiveLocale, "mixed_ecb_detail"), {
            cur,
            date: dLabel,
            amt: amtStr,
          })
        : `≈ ${amtStr}`;
    convEl.appendChild(strong);
    const skippedFx = Number(agg.skippedCount) || 0;
    if (skippedFx > 0) {
      convEl.appendChild(
        thbFxMutedDiv(
          thbTpl(thbT(popupEffectiveLocale, "fx_skipped_line"), {
            n: skippedFx,
          }),
        ),
      );
    }
    const foot = thbFxMutedDiv(thbT(popupEffectiveLocale, "fx_foot_ecb_hint"));
    foot.style.fontSize = "10px";
    foot.style.marginTop = "4px";
    convEl.appendChild(foot);
  } catch (_e) {
    convEl.textContent = thbT(popupEffectiveLocale, "rates_service_soft");
  }
}

/**
 * @param {{ id?: string, addedAt?: string, sourceUrl?: string, basketId?: string }} target
 */
async function removeBasketEntry(target) {
  await warmupWorkspaceRoutine();
  const snap = await chrome.storage.local.get(THB_KEYS_REMOVE_ENTRY);

  const mapRaw = thbBasketMapFromStorage(snap[STORAGE_KEYS.ITEMS_BY_BASKET]);

  const clone = {};
  const mapKeys = Object.keys(mapRaw);
  for (let i = 0; i < mapKeys.length; i += 1) {
    const k = mapKeys[i];
    clone[k] = thbBucketCopy(mapRaw[k]);
  }

  const rawCat = snap[STORAGE_KEYS.BASKET_CATALOG];
  const catalog = thbExistingArray(rawCat);
  const aidSnap = snap[STORAGE_KEYS.ACTIVE_BASKET_ID];
  let activeFallback = DEFAULT_BASKET_ID;
  if (catalog.some((row) => row.id === aidSnap)) {
    activeFallback =
      typeof aidSnap === "string" && aidSnap.trim() !== ""
        ? aidSnap.trim()
        : DEFAULT_BASKET_ID;
  } else if (catalog[0]) {
    activeFallback = catalog[0].id;
  }

  let bucketId =
    typeof target.basketId === "string" && target.basketId.trim() !== ""
      ? target.basketId.trim()
      : activeFallback;
  if (!Array.isArray(clone[bucketId])) {
    clone[bucketId] = [];
  }

  const list = clone[bucketId];

  let idx =
    target.id != null && String(target.id) !== ""
      ? list.findIndex((row) => String(row.id) === String(target.id))
      : -1;

  if (idx === -1 && target.addedAt && target.sourceUrl) {
    idx = list.findIndex((row) => {
      return (
        row.addedAt === target.addedAt &&
        row.sourceUrl === target.sourceUrl
      );
    });
  }

  if (idx === -1) return;
  list.splice(idx, 1);
  clone[bucketId] = list;
  await chrome.storage.local.set({
    [STORAGE_KEYS.ITEMS_BY_BASKET]: clone,
  });
}

function sendToBackground(message) {
  return new Promise((resolve, reject) => {
    try {
      chrome.runtime.sendMessage(message, (response) => {
        const err = chrome.runtime.lastError;
        if (err) {
          reject(new Error(err.message));
          return;
        }
        resolve(response);
      });
    } catch (e) {
      reject(e);
    }
  });
}

async function warmupWorkspaceRoutine() {
  try {
    await sendToBackground({ type: "THB_WARM_WORKSPACE" });
  } catch (_) {
    /* ilk açılışta SW yanıtlamıyorsa bile devam — sonraki eklemede konsolide olur */
  }
}

/**
 * Oturum ve sepet görünümünü storage’dan yeniler
 */
async function refreshDashboard() {
  await popupRefreshLocaleBindings();

  const skim = await chrome.storage.local.get(THB_KEYS_AUTH_SNIP);
  const token = skim[STORAGE_KEYS.AUTH_TOKEN];
  const authedPreview = Boolean(token);

  $("authSection").classList.toggle("hidden", authedPreview);
  $("dashboardSection").classList.toggle("hidden", !authedPreview);
  $("logoutBtn").classList.toggle("hidden", !authedPreview);

  if (!authedPreview) {
    wireLocaleControlsOnce();
    return;
  }

  await warmupWorkspaceRoutine();

  const data = await chrome.storage.local.get(THB_KEYS_DASH_REFRESH);
  const limit =
    typeof data[STORAGE_KEYS.BASKET_LIMIT] === "number"
      ? data[STORAGE_KEYS.BASKET_LIMIT]
      : DEFAULT_LIMIT_FALLBACK;

  const itemsMap = thbBasketMapFromStorage(data[STORAGE_KEYS.ITEMS_BY_BASKET]);

  /** @type {{ id: string, name: string, createdAt: string }[]} */
  let catalog = thbBucketCopy(data[STORAGE_KEYS.BASKET_CATALOG]);

  if (!catalog.length) {
    catalog = [
      {
        id: DEFAULT_BASKET_ID,
        name: "Genel",
        createdAt: new Date().toISOString(),
      },
    ];
  }

  let activeId =
    typeof data[STORAGE_KEYS.ACTIVE_BASKET_ID] === "string" &&
    data[STORAGE_KEYS.ACTIVE_BASKET_ID].trim() !== ""
      ? data[STORAGE_KEYS.ACTIVE_BASKET_ID].trim()
      : catalog[0].id;

  if (!catalog.some((row) => row.id === activeId)) {
    activeId = catalog[0].id;
    await chrome.storage.local.set({
      [STORAGE_KEYS.ACTIVE_BASKET_ID]: activeId,
    });
  }

  const items = thbExistingArray(itemsMap[activeId]);

  const basketSelect = $("basketSelect");
  if (basketSelect) {
    basketSelect.innerHTML = "";
    catalog
      .slice()
      .sort((a, b) =>
        String(a.name).localeCompare(
          String(b.name),
          popupEffectiveLocale === "en" ? "en" : "tr",
          {
            sensitivity: "base",
          },
        ),
      )
      .forEach((b) => {
        const opt = document.createElement("option");
        opt.value = b.id;
        const count = thbExistingArray(itemsMap[b.id]).length;
        opt.textContent = `${b.name} (${count})`;
        basketSelect.appendChild(opt);
      });
    basketSelect.value = activeId;
  }

  const fxSel = $("fxPreferredCurrency");
  if (
    fxSel &&
    typeof THB_FX_QUICK_PICKS !== "undefined" &&
    typeof thbLoadPreferredCurrency === "function" &&
    typeof thbSavePreferredCurrency === "function"
  ) {
    if (fxSel.options.length === 0) {
      for (let fi = 0; fi < THB_FX_QUICK_PICKS.length; fi += 1) {
        const iso = THB_FX_QUICK_PICKS[fi];
        const opt = document.createElement("option");
        opt.value = iso;
        opt.textContent = iso;
        fxSel.appendChild(opt);
      }
    }
    if (!fxSel.dataset.fxWired) {
      fxSel.dataset.fxWired = "1";
      fxSel.addEventListener("change", async () => {
        await thbSavePreferredCurrency(fxSel.value);
        await refreshDashboard();
      });
    }
    fxSel.value = await thbLoadPreferredCurrency();
  }

  const fillEl = $("fillRatio");
  if (fillEl) fillEl.textContent = `${items.length} / ${limit}`;

  try {
    await renderTotalsWithFx(items);
  } catch (e) {
    const convEl = $("totalsFxLine");
    if (convEl) {
      convEl.textContent =
        e instanceof Error
          ? `${thbT(popupEffectiveLocale, "rates_service_soft")} (${e.message})`
          : thbT(popupEffectiveLocale, "rates_service_soft");
    }
  }

  const recent = items.slice(-3).reverse();
  const list = $("recentList");
  const empty = $("recentEmpty");
  if (!list || !empty) return;
  list.innerHTML = "";

  if (recent.length === 0) {
    empty.classList.remove("hidden");
  } else {
    empty.classList.add("hidden");
    for (const it of recent) {
      const li = document.createElement("li");
      li.className = "recent-item";

      const img = document.createElement("img");
      img.className = "recent-thumb";
      img.alt = "";
      if (it.imageUrl) {
        img.src = it.imageUrl;
      }

      const meta = document.createElement("div");
      meta.className = "recent-meta";

      const title = document.createElement("div");
      title.className = "recent-title";
      title.textContent =
        it.title ||
        (typeof thbT === "function"
          ? thbT(popupEffectiveLocale, "product_fallback")
          : "Ürün");

      const tagsRow = document.createElement("div");
      tagsRow.className = "recent-tags";
      thbRenderTagChips(tagsRow, it.tags);

      const snip = thbShortSnippet(it.description, 120);

      const rowPrice = document.createElement("div");
      rowPrice.className = "recent-row-bottom";
      const price = document.createElement("div");
      price.className = "recent-price";
      price.textContent = describeItemPrice(it);
      const openMini = document.createElement("button");
      openMini.type = "button";
      openMini.className = "recent-open-mini";
      openMini.textContent =
        typeof thbT === "function"
          ? thbT(popupEffectiveLocale, "page_open")
          : "Sayfa";
      if (it.sourceUrl) {
        openMini.addEventListener("click", () => {
          chrome.tabs.create({ url: it.sourceUrl });
        });
      } else {
        openMini.disabled = true;
      }
      rowPrice.appendChild(price);
      rowPrice.appendChild(openMini);

      const time = document.createElement("div");
      time.className = "recent-time";
      time.textContent = it.addedAt
        ? new Date(it.addedAt).toLocaleString(
            typeof thbIntlLocale === "function"
              ? thbIntlLocale(popupEffectiveLocale)
              : "tr-TR",
            {
              day: "2-digit",
              month: "short",
              hour: "2-digit",
              minute: "2-digit",
            },
          )
        : "";

      meta.appendChild(title);
      meta.appendChild(tagsRow);
      if (snip) {
        const descLine = document.createElement("div");
        descLine.className = "recent-snippet";
        descLine.textContent = snip;
        meta.appendChild(descLine);
      }
      meta.appendChild(rowPrice);
      meta.appendChild(time);

      const delBtn = document.createElement("button");
      delBtn.type = "button";
      delBtn.className = "recent-delete-btn";
      const rm =
        typeof thbT === "function"
          ? thbT(popupEffectiveLocale, "remove_aria")
          : "Kaldır";
      delBtn.setAttribute("aria-label", rm);
      delBtn.title = rm;
      delBtn.textContent = "✕";
      delBtn.addEventListener("click", async () => {
        await removeBasketEntry({
          id: it.id,
          addedAt: it.addedAt,
          sourceUrl: it.sourceUrl,
          basketId: it.basketId || activeId,
        });
        await refreshDashboard();
      });

      li.appendChild(img);
      li.appendChild(meta);
      li.appendChild(delBtn);
      list.appendChild(li);
    }
  }

  wireLocaleControlsOnce();
}

/**
 * Giriş formu: email/şifre background’a iletilir; token storage’a yazılır
 */
async function onLoginSubmit(ev) {
  ev.preventDefault();
  await popupRefreshLocaleBindings();
  const msg = $("loginMessage");
  const submit = $("loginSubmit");
  msg.textContent = "";
  msg.className = "message";

  const email = $("email").value.trim();
  const password = $("password").value;

  submit.disabled = true;
  try {
    /** @type {any} */
    const res = await sendToBackground({
      type: "THB_LOGIN",
      credentials: { email, password },
    });

    if (res && res.ok) {
      msg.classList.add("success");
      msg.textContent = thbT(popupEffectiveLocale, "login_ok");
      $("password").value = "";
      await refreshDashboard();
    } else {
      msg.classList.add("error");
      msg.textContent =
        (res && res.message) || thbT(popupEffectiveLocale, "login_fail");
    }
  } catch (e) {
    msg.classList.add("error");
    msg.textContent =
      e instanceof Error
        ? e.message
        : thbT(popupEffectiveLocale, "conn_error");
  } finally {
    submit.disabled = false;
  }
}

async function onLogout() {
  await sendToBackground({ type: "THB_LOGOUT" });
  await refreshDashboard();
}

let popupBasketChromeWired = false;

document.addEventListener("DOMContentLoaded", () => {
  $("loginForm").addEventListener("submit", onLoginSubmit);
  $("logoutBtn").addEventListener("click", onLogout);
  $("openBasketPageBtn").addEventListener("click", () => {
    chrome.tabs.create({ url: chrome.runtime.getURL("pages/basket.html") });
  });
  $("autoCaptureCheckbox").addEventListener("change", async (ev) => {
    await chrome.storage.local.set({
      [STORAGE_KEYS.AUTO_CAPTURE_SITE]: ev.target.checked,
    });
  });
  refreshDashboard();

  if (!popupBasketChromeWired) {
    popupBasketChromeWired = true;
    const sel = $("basketSelect");
    if (sel) {
      sel.addEventListener("change", async (ev) => {
        const v = /** @type {HTMLSelectElement}*/ (ev.target).value;
        await chrome.storage.local.set({
          [STORAGE_KEYS.ACTIVE_BASKET_ID]: v,
        });
        await refreshDashboard();
      });
    }
    const nb = $("newBasketBtn");
    if (nb) {
      nb.addEventListener("click", async () => {
        const nameRaw = window.prompt(
          thbT(popupEffectiveLocale, "new_basket_prompt"),
          "",
        );
        if (nameRaw === null) return;
        const name = String(nameRaw).trim();
        if (!name) return;

        await warmupWorkspaceRoutine();
        const fresh = await chrome.storage.local.get(THB_KEYS_NEW_BASKET_CLONE);
        const cat = thbBucketCopy(fresh[STORAGE_KEYS.BASKET_CATALOG]);
        const mapRaw = thbBasketMapFromStorage(fresh[STORAGE_KEYS.ITEMS_BY_BASKET]);
        const mapNext = {};
        Object.keys(mapRaw).forEach((k) => {
          mapNext[k] = thbBucketCopy(mapRaw[k]);
        });
        const nid = `trip-${Date.now()}`;
        cat.push({
          id: nid,
          name,
          createdAt: new Date().toISOString(),
        });
        mapNext[nid] = [];
        await chrome.storage.local.set({
          [STORAGE_KEYS.BASKET_CATALOG]: cat,
          [STORAGE_KEYS.ITEMS_BY_BASKET]: mapNext,
          [STORAGE_KEYS.ACTIVE_BASKET_ID]: nid,
        });
        await refreshDashboard();
      });
    }
  }

  /**
   * Content script başka sekmede ürün eklediğinde popup açıksa anlık güncelleme
   */
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "local") return;
    if (
      changes[STORAGE_KEYS.ITEMS_BY_BASKET] ||
      changes[STORAGE_KEYS.BASKET_CATALOG] ||
      changes[STORAGE_KEYS.ACTIVE_BASKET_ID] ||
      changes[STORAGE_KEYS.AUTH_TOKEN] ||
      changes.thb_preferred_currency ||
      changes[STORAGE_KEYS.UI_LOCALE] ||
      changes[STORAGE_KEYS.TRANSLATE_PRODUCTS]
    ) {
      refreshDashboard();
    }
    if (changes[STORAGE_KEYS.AUTO_CAPTURE_SITE]) {
      void popupRefreshLocaleBindings();
    }
  });
});
