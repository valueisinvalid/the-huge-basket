/**
 * Tam sepet sayfası — çoklu sepet seçimi için storage kullanır.
 */

const DEFAULT_BASKET_ID = "default";

const STORAGE = {
  ITEMS_BY_BASKET: "thb_itemsByBasket",
  BASKET_CATALOG: "thb_basketCatalog",
  ACTIVE_BASKET_ID: "thb_activeBasketId",
};

let basketControlsWired = false;
let basketFxPageWired = false;

function sendRuntime(type) {
  return new Promise((resolve, reject) => {
    chrome.runtime.sendMessage({ type }, (_resp) => {
      const err = chrome.runtime.lastError;
      if (err) reject(new Error(err.message));
      else resolve(true);
    });
  });
}

async function warmupWorkspaceRoutine() {
  try {
    await sendRuntime("THB_WARM_WORKSPACE");
  } catch (_) {
    /* ilk istek için SW uyuyabilir */
  }
}

async function persistActiveBasketId(id) {
  await chrome.storage.local.set({ [STORAGE.ACTIVE_BASKET_ID]: id });
}

function formatMoneyTry(amount, currency) {
  if (typeof amount !== "number" || Number.isNaN(amount)) return "—";
  const cur =
    currency && /^[A-Z]{3}$/i.test(String(currency).trim())
      ? String(currency).trim().toUpperCase()
      : "";
  if (!cur) return String(amount);
  try {
    return new Intl.NumberFormat("tr-TR", {
      style: "currency",
      currency: cur,
      maximumFractionDigits: 2,
    }).format(amount);
  } catch {
    return `${amount} ${cur}`;
  }
}

function describeItemPrice(it) {
  if (it.priceLabel && String(it.priceLabel).trim()) {
    return String(it.priceLabel).trim();
  }
  if (typeof it.priceAmount === "number" && it.currency) {
    return formatMoneyTry(it.priceAmount, it.currency);
  }
  if (typeof it.priceAmount === "number") return String(it.priceAmount);
  return "—";
}

function thbDjb2Hex(s) {
  let h = 5381;
  const t = String(s || "");
  for (let i = 0; i < t.length; i += 1) {
    h = (h * 33) ^ t.charCodeAt(i);
  }
  return (h >>> 0).toString(16);
}

/**
 * @param {Record<string, any>} prev
 * @param {Record<string, any>} next
 * @param {string} sourceUrl
 */
function buildAnonEditRecord(prev, next, sourceUrl) {
  let domain = "";
  try {
    domain = new URL(String(sourceUrl || "")).hostname.slice(0, 120);
  } catch (_e) {
    domain = "";
  }
  const urlHash = thbDjb2Hex(String(sourceUrl || ""));
  /** @type {Record<string, unknown>} */
  const edits = {};
  const t0 = String(prev.title || "");
  const t1 = String(next.title || "");
  if (t0 !== t1) {
    edits.title = {
      aLen: t0.length,
      bLen: t1.length,
      aH: thbDjb2Hex(t0),
      bH: thbDjb2Hex(t1),
    };
  }
  const d0 = String(prev.description || "");
  const d1 = String(next.description || "");
  if (d0 !== d1) {
    edits.description = {
      aLen: d0.length,
      bLen: d1.length,
      aH: thbDjb2Hex(d0),
      bH: thbDjb2Hex(d1),
    };
  }
  const p0 = Array.isArray(prev.tags) ? prev.tags.join(",") : "";
  const p1 = Array.isArray(next.tags) ? next.tags.join(",") : "";
  if (p0 !== p1) {
    edits.tags = {
      aLen: p0.length,
      bLen: p1.length,
      aH: thbDjb2Hex(p0),
      bH: thbDjb2Hex(p1),
    };
  }
  const pa = prev.priceAmount;
  const na = next.priceAmount;
  const c0 = String(prev.currency || "").toUpperCase();
  const c1 = String(next.currency || "").toUpperCase();
  if (pa !== na || c0 !== c1) {
    edits.price = { amountChanged: pa !== na, currencyChanged: c0 !== c1 };
  }
  return { domain, urlHash, itemId: String(next.id || ""), edits };
}

/**
 * @param {string} basketId
 * @param {string} itemId
 * @param {Record<string, any>} patch
 * @param {Record<string, any>} prevRow
 * @param {() => void} onDone
 */
function persistItemPatch(basketId, itemId, patch, prevRow, onDone) {
  chrome.storage.local.get([STORAGE.ITEMS_BY_BASKET], (snap) => {
    const mapRaw =
      snap[STORAGE.ITEMS_BY_BASKET] &&
      typeof snap[STORAGE.ITEMS_BY_BASKET] === "object" &&
      !Array.isArray(snap[STORAGE.ITEMS_BY_BASKET])
        ? /** @type {Record<string, any[]>}*/ snap[STORAGE.ITEMS_BY_BASKET]
        : {};
    const clone = {};
    Object.keys(mapRaw).forEach((k) => {
      clone[k] = Array.isArray(mapRaw[k]) ? mapRaw[k].slice() : [];
    });
    const list = Array.isArray(clone[basketId]) ? clone[basketId] : [];
    const idx = list.findIndex((r) => String(r.id) === String(itemId));
    if (idx === -1) {
      if (typeof onDone === "function") onDone();
      return;
    }
    const updated = { ...list[idx], ...patch };
    list[idx] = updated;
    clone[basketId] = list;

    const rec = buildAnonEditRecord(prevRow, updated, prevRow.sourceUrl || "");
    if (rec.edits && Object.keys(rec.edits).length > 0) {
      try {
        chrome.runtime.sendMessage(
          { type: "THB_LOG_ITEM_EDIT", record: rec },
          () => void chrome.runtime.lastError,
        );
      } catch (_e) {
        /* ignore */
      }
    }

    chrome.storage.local.set({ [STORAGE.ITEMS_BY_BASKET]: clone }, () => {
      if (typeof onDone === "function") onDone();
    });
  });
}

function thbFormatStoredDescription(it) {
  const s = String(it && it.description ? it.description : "")
    .replace(/\s+/g, " ")
    .trim();
  if (!s) return "";
  return s.length > 760 ? `${s.slice(0, 757)}…` : s;
}

/**
 * @param {HTMLElement} host
 * @param {string[] | undefined} tagIds
 */
function thbRenderTagChips(host, tagIds) {
  host.innerHTML = "";
  const arr = Array.isArray(tagIds) && tagIds.length ? tagIds : ["genel"];
  const labels =
    typeof THB_TAG_LABELS_TR !== "undefined" ? THB_TAG_LABELS_TR : {};
  for (let i = 0; i < arr.length; i += 1) {
    const tid = arr[i];
    const span = document.createElement("span");
    span.className = "tag-chip";
    span.textContent = labels[tid] || tid;
    host.appendChild(span);
  }
}

/**
 * Özet seçilen dövizde kategori harcama payları (donut) — popup taşındı.
 * @param {any[]} chronAsc
 */
async function renderBasketCategoryDonut(chronAsc) {
  const sec = document.getElementById("chartSectionPage");
  const titleEl = document.getElementById("chartTitlePage");
  const cav = document.getElementById("categoryDonutPage");
  const leg = document.getElementById("categoryLegendPage");
  const hintEl = document.getElementById("chartHintPage");
  if (!sec || !titleEl || !cav || !leg || !hintEl) return;

  /** @type {"tr"|"en"}*/
  let locale = "tr";
  try {
    locale =
      typeof thbResolveUiLang === "function"
        ? await thbResolveUiLang()
        : "tr";
  } catch (_) {
    locale = "tr";
  }

  titleEl.textContent =
    typeof thbT === "function"
      ? /** @type {any}*/ (thbT(locale, "chart_category_title"))
      : "Kategoriye göre (tahmini)";

  if (
    typeof thbEnsureFxRates !== "function" ||
    typeof thbCategorySpendShares !== "function" ||
    typeof thbIntlLocale !== "function" ||
    typeof THB_DONUT_COLORS === "undefined"
  ) {
    sec.classList.add("hidden");
    hintEl.textContent = "";
    return;
  }

  try {
    const fxSel = document.getElementById("fxPreferredCurrencyPage");
    const pref =
      fxSel && fxSel.value ? fxSel.value : await thbLoadPreferredCurrency();
    const pkg = await thbEnsureFxRates();

    /** @type {{ categoryId: string, amountConverted: number, share: number }[]}*/
    const shares =
      pkg && chronAsc && chronAsc.length
        ? thbCategorySpendShares(chronAsc, pref, pkg)
        : [];

    hintEl.textContent = "";
    leg.innerHTML = "";

    const cw = cav instanceof HTMLCanvasElement ? cav.width : 136;
    const ch = cav instanceof HTMLCanvasElement ? cav.height : 136;
    const ctx =
      cav instanceof HTMLCanvasElement ? cav.getContext("2d") : null;

    if (!ctx || !shares.length) {
      if (ctx instanceof CanvasRenderingContext2D) ctx.clearRect(0, 0, cw, ch);
      sec.classList.add("hidden");
      return;
    }

    sec.classList.remove("hidden");
    hintEl.textContent =
      typeof thbT === "function"
        ? /** @type {any}*/ (thbT(locale, "fx_foot_ecb_hint"))
        : "";

    ctx.clearRect(0, 0, cw, ch);
    const cx = cw / 2;
    const cy = ch / 2;
    const ro = Math.min(cw, ch) * (50 / 118);
    const ri = Math.min(cw, ch) * (32 / 118);
    let ang = -Math.PI / 2;

    /** @suppress {duplicate} Intl */
    const nfInt = new Intl.NumberFormat(thbIntlLocale(locale), {
      style: "percent",
      minimumFractionDigits: 0,
      maximumFractionDigits: 1,
    });
    const fd =
      typeof thbCurrencyFractionDigits === "function"
        ? thbCurrencyFractionDigits(pref)
        : 2;
    /** @suppress {duplicate} Intl */
    const nfCur = new Intl.NumberFormat(thbIntlLocale(locale), {
      style: "currency",
      currency: String(pref || "TRY"),
      minimumFractionDigits: fd,
      maximumFractionDigits: fd,
    });

    /** @type {readonly string[]} */
    const cols = THB_DONUT_COLORS;

    for (let i = 0; i < shares.length; i += 1) {
      const row = shares[i];
      const sliceShare = Math.max(row.share || 0, 0);
      const da = sliceShare * Math.PI * 2;
      const col = cols[i % cols.length] || "#2563eb";
      const a0 = ang;
      const a1 = ang + da;
      ctx.fillStyle = col;
      ctx.beginPath();
      ctx.arc(cx, cy, ro, a0, a1, false);
      ctx.arc(cx, cy, ri, a1, a0, true);
      ctx.closePath();
      ctx.fill();
      ang = a1;
    }

    for (let j = 0; j < shares.length; j += 1) {
      const rw = shares[j];
      const li = document.createElement("li");
      const dot = document.createElement("span");
      dot.className = "sw";
      dot.style.background = cols[j % cols.length] || "#64748b";
      const lbl = document.createElement("span");
      lbl.style.flex = "1";
      lbl.style.minWidth = "0";
      lbl.textContent =
        typeof thbChipLabel === "function"
          ? /** @type {any}*/ (thbChipLabel(locale, rw.categoryId))
          : rw.categoryId;
      const num = document.createElement("span");
      num.style.flexShrink = "0";
      num.textContent = `${nfCur.format(rw.amountConverted)} (${nfInt.format(rw.share)})`;
      li.appendChild(dot);
      li.appendChild(lbl);
      li.appendChild(num);
      leg.appendChild(li);
    }
  } catch (_) {
    sec.classList.add("hidden");
    hintEl.textContent = "";
  }
}

async function wireBasketPageFxSelect() {
  const fxSel = document.getElementById("fxPreferredCurrencyPage");
  if (!fxSel || typeof THB_FX_QUICK_PICKS === "undefined") return;
  if (fxSel.options.length === 0) {
    for (let i = 0; i < THB_FX_QUICK_PICKS.length; i += 1) {
      const iso = THB_FX_QUICK_PICKS[i];
      const opt = document.createElement("option");
      opt.value = iso;
      opt.textContent = iso;
      fxSel.appendChild(opt);
    }
  }
  if (!basketFxPageWired) {
    basketFxPageWired = true;
    fxSel.addEventListener("change", async () => {
      await thbSavePreferredCurrency(fxSel.value);
      render();
    });
  }
  fxSel.value = await thbLoadPreferredCurrency();
}

/**
 * @param {any[]} itemsAsc
 */
async function appendBasketMixedFxCard(itemsAsc) {
  const sumBox = document.getElementById("sumBox");
  if (!sumBox || typeof thbEnsureFxRates !== "function") return;
  sumBox.querySelectorAll("[data-thb-fx-mixed]").forEach((n) => n.remove());

  try {
    const fxSel = document.getElementById("fxPreferredCurrencyPage");
    const pref =
      fxSel && fxSel.value ? fxSel.value : await thbLoadPreferredCurrency();
    const pkg = await thbEnsureFxRates();
    const agg = thbConvertedMixedTotal(itemsAsc, pref, pkg);

    const card = document.createElement("div");
    card.dataset.thbFxMixed = "1";
    card.className = "sum-card sum-card-fx";
    const lbl = document.createElement("span");
    lbl.className = "lbl";
    lbl.textContent = "Karışık toplam (tahmini)";

    const val = document.createElement("span");
    val.className = "val";

    const fd = thbCurrencyFractionDigits(agg.target);
    let subText = "Frankfurter / ECB; bilgi amaçlıdır.";
    if (agg.date) subText = `Frankfurter / ECB ${agg.date}; bilgi amaçlıdır.`;

    if (agg.converted !== null && pkg) {
      lbl.textContent = `Karışık toplam (${agg.target}, tahmini)`;
      try {
        val.textContent = new Intl.NumberFormat("tr-TR", {
          style: "currency",
          currency: agg.target,
          minimumFractionDigits: fd,
          maximumFractionDigits: fd,
        }).format(agg.converted);
      } catch {
        val.textContent = `${agg.converted.toFixed(fd)} ${agg.target}`;
      }
    } else if (!pkg) {
      val.textContent = "—";
      subText = "Kur verisi alınamadı. Ağ bağlantısını deneyin.";
    } else {
      val.textContent = "—";
      subText =
        "Dönüştürülebilir fiyatlı kalem yok veya kur setinde para birimi eksik.";
    }

    const sub = document.createElement("div");
    sub.className = "muted";
    sub.style.marginTop = "8px";
    sub.style.fontSize = "12px";
    sub.textContent = subText;

    card.appendChild(lbl);
    card.appendChild(val);
    card.appendChild(sub);

    if (agg.skippedCount > 0 && agg.converted !== null && pkg) {
      const note = document.createElement("div");
      note.className = "muted";
      note.style.marginTop = "6px";
      note.style.fontSize = "11px";
      note.textContent = `${agg.skippedCount} kalem toplama dahil edilmedi.`;
      card.appendChild(note);
    }

    sumBox.appendChild(card);
  } catch (_e) {
    /* sessiz — sepet özeti bloklanmasın */
  }
}

function summarizeTotals(itemsAsc) {
  const bucket = {};
  for (let i = 0; i < itemsAsc.length; i += 1) {
    const it = itemsAsc[i];
    if (typeof it.priceAmount !== "number" || !it.currency) continue;
    const code = String(it.currency).trim().toUpperCase();
    if (!code || code.length !== 3) continue;
    if (!bucket[code]) bucket[code] = 0;
    bucket[code] += it.priceAmount;
  }
  return bucket;
}

function renderBasketSelect(catalogSorted, activeId, itemsMap) {
  const sel = document.getElementById("basketPageSelect");
  if (!sel) return;
  sel.innerHTML = "";
  catalogSorted.forEach((row) => {
    const opt = document.createElement("option");
    opt.value = row.id;
    const c = Array.isArray(itemsMap[row.id]) ? itemsMap[row.id].length : 0;
    opt.textContent = `${row.name} (${c})`;
    sel.appendChild(opt);
  });
  sel.value = activeId;
}

/**
 * @param {{ id?: string, addedAt?: string, sourceUrl?: string, basketId?: string }} target
 */
function removeBasketEntry(target, done) {
  chrome.storage.local.get(
    [
      STORAGE.ITEMS_BY_BASKET,
      STORAGE.BASKET_CATALOG,
      STORAGE.ACTIVE_BASKET_ID,
    ],
    (snap) => {
      const mapRaw =
        snap[STORAGE.ITEMS_BY_BASKET] &&
        typeof snap[STORAGE.ITEMS_BY_BASKET] === "object" &&
        !Array.isArray(snap[STORAGE.ITEMS_BY_BASKET])
          ? /** @type {Record<string, any[]>}*/ snap[STORAGE.ITEMS_BY_BASKET]
          : {};

      const clone = {};
      Object.keys(mapRaw).forEach((k) => {
        clone[k] = Array.isArray(mapRaw[k]) ? mapRaw[k].slice() : [];
      });

      const catalog = Array.isArray(snap[STORAGE.BASKET_CATALOG])
        ? snap[STORAGE.BASKET_CATALOG]
        : [];

      let activeFallback = DEFAULT_BASKET_ID;
      if (catalog.some((row) => row.id === snap[STORAGE.ACTIVE_BASKET_ID])) {
        activeFallback =
          snap[STORAGE.ACTIVE_BASKET_ID] || DEFAULT_BASKET_ID;
      } else if (catalog[0]) {
        activeFallback = catalog[0].id;
      }

      const bucket =
        typeof target.basketId === "string" && target.basketId.trim() !== ""
          ? target.basketId.trim()
          : activeFallback;

      if (!Array.isArray(clone[bucket])) clone[bucket] = [];
      const list = clone[bucket];

      let idx =
        target.id != null && target.id !== ""
          ? list.findIndex((row) => String(row.id) === String(target.id))
          : -1;

      if (idx === -1 && target.addedAt && target.sourceUrl) {
        idx = list.findIndex(
          (row) =>
            row.addedAt === target.addedAt &&
            row.sourceUrl === target.sourceUrl,
        );
      }

      if (idx === -1) {
        if (typeof done === "function") done();
        return;
      }
      list.splice(idx, 1);
      clone[bucket] = list;
      chrome.storage.local.set(
        { [STORAGE.ITEMS_BY_BASKET]: clone },
        () => {
          if (typeof done === "function") done();
        },
      );
    },
  );
}

function render() {
  const sumBox = document.getElementById("sumBox");
  const cards = document.getElementById("cards");
  const emptyHint = document.getElementById("emptyHint");
  const itemCountLabel = document.getElementById("itemCountLabel");

  chrome.storage.local.get(
    [
      STORAGE.ITEMS_BY_BASKET,
      STORAGE.BASKET_CATALOG,
      STORAGE.ACTIVE_BASKET_ID,
    ],
    (snap) => {
      const mapRaw =
        snap[STORAGE.ITEMS_BY_BASKET] &&
        typeof snap[STORAGE.ITEMS_BY_BASKET] === "object" &&
        !Array.isArray(snap[STORAGE.ITEMS_BY_BASKET])
          ? snap[STORAGE.ITEMS_BY_BASKET]
          : {};

      let catalog = Array.isArray(snap[STORAGE.BASKET_CATALOG])
        ? snap[STORAGE.BASKET_CATALOG].slice()
        : [];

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
        typeof snap[STORAGE.ACTIVE_BASKET_ID] === "string"
          ? snap[STORAGE.ACTIVE_BASKET_ID].trim()
          : DEFAULT_BASKET_ID;

      if (!catalog.some((x) => x.id === activeId)) {
        activeId = catalog[0].id;
      }

      /** @type {Record<string, any[]>} */
      const safeMap = {};
      catalog.forEach((c) => {
        safeMap[c.id] = Array.isArray(mapRaw[c.id])
          ? mapRaw[c.id].slice()
          : [];
      });

      const catalogSorted = catalog.slice().sort((a, b) =>
        String(a.name).localeCompare(String(b.name), "tr", {
          sensitivity: "base",
        }),
      );

      renderBasketSelect(catalogSorted, activeId, safeMap);

      const chronAsc = safeMap[activeId] ? safeMap[activeId].slice() : [];
      const itemsDesc = chronAsc.slice().reverse();

      const activeMeta = catalog.find((c) => c.id === activeId);
      const activeName = activeMeta ? activeMeta.name : "Bu sepet";

      itemCountLabel.textContent = `${itemsDesc.length} kalem (${activeName})`;

      sumBox.innerHTML = "";
      const totals = summarizeTotals(chronAsc);
      const curKeys = Object.keys(totals);

      if (!curKeys.length) {
        const nc = document.createElement("div");
        nc.className = "sum-card";
        nc.innerHTML =
          '<span class="lbl">Toplam (tahmini)</span><span class="val">—</span><div class="muted" style="margin-top:8px;font-size:13px">Bu sepette fiyatı çözülebilir kalem yok veya katalog boş.</div>';
        sumBox.appendChild(nc);
      } else {
        for (let j = 0; j < curKeys.length; j += 1) {
          const c = curKeys[j];
          const sc = document.createElement("div");
          sc.className = "sum-card";
          const lbl = document.createElement("span");
          lbl.className = "lbl";
          lbl.textContent = `Toplam (${c}, tahmini)`;
          const val = document.createElement("span");
          val.className = "val";
          val.textContent = formatMoneyTry(totals[c], c);
          sc.appendChild(lbl);
          sc.appendChild(val);
          sumBox.appendChild(sc);
        }
      }

      cards.innerHTML = "";

      emptyHint.innerHTML =
        `<strong>${activeName}</strong> sepetinde kalem yok. Aktif sepeti üst menüden seçin; sonra uçuş / otel / satıcı sayfasında Huge Basket yüzen düğmesini deneyin. ` +
        "Sayfa yüklendikten birkaç saniye sonra yeniden eklemek SPA sitelerinde fiyat çıkarımına yardım edebilir.";

      const runMixedFxUi = () => {
        void (async () => {
          await wireBasketPageFxSelect();
          await appendBasketMixedFxCard(chronAsc);
          await renderBasketCategoryDonut(chronAsc);
        })();
      };

      if (!itemsDesc.length) {
        emptyHint.classList.remove("hidden");
        runMixedFxUi();
        return;
      }
      emptyHint.classList.add("hidden");

      for (let k = 0; k < itemsDesc.length; k += 1) {
        const it = itemsDesc[k];
        const card = document.createElement("article");
        card.className = "card";

        const img = document.createElement("img");
        img.className = "thumb";
        img.alt = "";
        if (it.imageUrl) img.src = it.imageUrl;

        const meta = document.createElement("div");
        const ht = document.createElement("h2");
        ht.className = "meta-title";
        ht.textContent = it.title || "Ürün";

        const tagRow = document.createElement("div");
        tagRow.className = "tag-row";
        thbRenderTagChips(tagRow, it.tags);

        const descBlock = thbFormatStoredDescription(it);
        const descEl = document.createElement("p");
        descEl.className = "card-desc";
        if (descBlock) descEl.textContent = descBlock;

        const row = document.createElement("div");
        row.className = "row";
        const price = document.createElement("span");
        price.className = "price-pill";
        price.textContent = describeItemPrice(it);
        row.appendChild(price);

        const dateLine = document.createElement("div");
        dateLine.className = "date-line";
        dateLine.textContent = it.addedAt
          ? `${new Date(it.addedAt).toLocaleString("tr-TR", {
              day: "2-digit",
              month: "short",
              year: "numeric",
              hour: "2-digit",
              minute: "2-digit",
            })} · ekleme zamanı`
          : "";

        meta.appendChild(ht);
        meta.appendChild(tagRow);
        if (descBlock) meta.appendChild(descEl);
        meta.appendChild(row);
        meta.appendChild(dateLine);

        if (it.thbReconcilePending) {
          const rs = document.createElement("div");
          rs.className = "reconcile-strip";
          rs.textContent = "Arka planda veri senkronize ediliyor…";
          meta.appendChild(rs);
        }

        const prevSnap = { ...it };

        const editBox = document.createElement("div");
        editBox.className = "card-edit";

        const labTit = document.createElement("label");
        labTit.textContent = "Başlık";
        const titIn = document.createElement("input");
        titIn.type = "text";
        titIn.value = it.title || "";
        labTit.appendChild(titIn);

        const labDesc = document.createElement("label");
        labDesc.textContent = "Açıklama";
        const descTa = document.createElement("textarea");
        descTa.value =
          it.description != null && String(it.description).trim()
            ? String(it.description).replace(/\s+/g, " ").trim()
            : descBlock || "";
        labDesc.appendChild(descTa);

        const labTag = document.createElement("label");
        labTag.textContent = "Kategori etiketi";
        const tagSel = document.createElement("select");
        const tagKeys =
          typeof THB_TAG_LABELS_TR === "object" && THB_TAG_LABELS_TR
            ? Object.keys(THB_TAG_LABELS_TR)
            : ["genel"];
        const curTag =
          Array.isArray(it.tags) && it.tags.length ? String(it.tags[0]) : "genel";
        for (let ti = 0; ti < tagKeys.length; ti += 1) {
          const op = document.createElement("option");
          op.value = tagKeys[ti];
          op.textContent =
            (THB_TAG_LABELS_TR && THB_TAG_LABELS_TR[tagKeys[ti]]) || tagKeys[ti];
          tagSel.appendChild(op);
        }
        if (tagKeys.indexOf(curTag) !== -1) tagSel.value = curTag;
        else tagSel.value = "genel";
        labTag.appendChild(tagSel);

        const rowPrice = document.createElement("div");
        rowPrice.className = "card-edit-row2";
        const labAmt = document.createElement("label");
        labAmt.textContent = "Tutar (sayı)";
        const amtIn = document.createElement("input");
        amtIn.type = "number";
        amtIn.step = "any";
        amtIn.placeholder = "ör. 49.99";
        if (typeof it.priceAmount === "number" && Number.isFinite(it.priceAmount)) {
          amtIn.value = String(it.priceAmount);
        }
        labAmt.appendChild(amtIn);
        const labCur = document.createElement("label");
        labCur.textContent = "Para (ISO)";
        const curIn = document.createElement("input");
        curIn.type = "text";
        curIn.maxLength = 3;
        curIn.placeholder = "TRY";
        curIn.value = it.currency ? String(it.currency).toUpperCase().slice(0, 3) : "";
        labCur.appendChild(curIn);
        rowPrice.appendChild(labAmt);
        rowPrice.appendChild(labCur);

        const act = document.createElement("div");
        act.className = "card-edit-actions";
        const saveBtn = document.createElement("button");
        saveBtn.type = "button";
        saveBtn.className = "save-edit-btn";
        saveBtn.textContent = "Kaydet";
        saveBtn.addEventListener("click", () => {
          const rawAmt = amtIn.value.trim();
          const amt = rawAmt === "" ? NaN : Number.parseFloat(rawAmt);
          const curU = curIn.value.trim().toUpperCase();
          /** @type {Record<string, any>} */
          const patch = {
            title: titIn.value.replace(/\s+/g, " ").trim().slice(0, 500),
            description: descTa.value.replace(/\s+/g, " ").trim().slice(0, 920),
            tags: [tagSel.value],
          };
          if (Number.isFinite(amt) && /^[A-Z]{3}$/.test(curU)) {
            const rounded = Math.round(amt * 100) / 100;
            patch.priceAmount = rounded;
            patch.currency = curU;
            patch.priceLabel = formatMoneyTry(rounded, curU);
          }
          persistItemPatch(
            activeId,
            String(it.id),
            patch,
            prevSnap,
            render,
          );
        });
        act.appendChild(saveBtn);

        editBox.appendChild(labTit);
        editBox.appendChild(labDesc);
        editBox.appendChild(labTag);
        editBox.appendChild(rowPrice);
        editBox.appendChild(act);
        meta.appendChild(editBox);

        const footer = document.createElement("div");
        footer.className = "card-footer split";
        const openBtn = document.createElement("button");
        openBtn.type = "button";
        openBtn.className = "open-product-btn";
        openBtn.textContent = "Ürünü aç";
        if (it.sourceUrl) {
          openBtn.addEventListener("click", () => {
            chrome.tabs.create({ url: it.sourceUrl });
          });
        } else {
          openBtn.disabled = true;
        }
        footer.appendChild(openBtn);

        const delBtn = document.createElement("button");
        delBtn.type = "button";
        delBtn.className = "danger-btn";
        delBtn.textContent = "Sepetten çıkar";
        delBtn.addEventListener("click", () => {
          removeBasketEntry(
            {
              id: it.id,
              addedAt: it.addedAt,
              sourceUrl: it.sourceUrl,
              basketId: it.basketId || activeId,
            },
            render,
          );
        });
        footer.appendChild(delBtn);
        meta.appendChild(footer);

        card.appendChild(img);
        card.appendChild(meta);
        cards.appendChild(card);
      }

      runMixedFxUi();
    },
  );
}

document.addEventListener("DOMContentLoaded", async () => {
  await warmupWorkspaceRoutine();
  render();

  document.getElementById("reloadBtn").addEventListener("click", () => {
    void warmupWorkspaceRoutine().then(render);
  });

  if (!basketControlsWired) {
    basketControlsWired = true;
    const sel = document.getElementById("basketPageSelect");
    const nb = document.getElementById("basketPageNewBtn");
    if (sel) {
      sel.addEventListener("change", async (ev) => {
        const v = /** @type {HTMLSelectElement}*/ (ev.target).value;
        await persistActiveBasketId(v);
        render();
      });
    }
    if (nb) {
      nb.addEventListener("click", async () => {
        const nameRaw = window.prompt("Yeni sepet adı", "");
        if (nameRaw === null) return;
        const nm = String(nameRaw).trim();
        if (!nm) return;

        await warmupWorkspaceRoutine();
        chrome.storage.local.get(
          [
            STORAGE.BASKET_CATALOG,
            STORAGE.ITEMS_BY_BASKET,
          ],
          async (fresh) => {
            const cat = Array.isArray(fresh[STORAGE.BASKET_CATALOG])
              ? fresh[STORAGE.BASKET_CATALOG].slice()
              : [];

            const rawMap =
              fresh[STORAGE.ITEMS_BY_BASKET] &&
              typeof fresh[STORAGE.ITEMS_BY_BASKET] === "object" &&
              !Array.isArray(fresh[STORAGE.ITEMS_BY_BASKET])
                ? /** @type {Record<string, any[]>}*/ fresh[STORAGE.ITEMS_BY_BASKET]
                : {};

            const mapNext = {};
            Object.keys(rawMap).forEach((kk) => {
              mapNext[kk] = Array.isArray(rawMap[kk])
                ? rawMap[kk].slice()
                : [];
            });

            const nid = `trip-${Date.now()}`;
            cat.push({
              id: nid,
              name: nm,
              createdAt: new Date().toISOString(),
            });
            mapNext[nid] = [];
            await chrome.storage.local.set({
              [STORAGE.BASKET_CATALOG]: cat,
              [STORAGE.ITEMS_BY_BASKET]: mapNext,
              [STORAGE.ACTIVE_BASKET_ID]: nid,
            });
            render();
          },
        );
      });
    }
  }

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "local") return;
    if (
      changes[STORAGE.ITEMS_BY_BASKET] ||
      changes[STORAGE.BASKET_CATALOG] ||
      changes[STORAGE.ACTIVE_BASKET_ID] ||
      changes.thb_preferred_currency
    ) {
      render();
    }
  });
});
