/**
 * ============================================================================
 * The Huge Basket — Content Script
 * ============================================================================
 * - Sayfaya yüzen "Sepetime Ekle" arayüzünü ekler (Shadow DOM ile stil izolasyonu).
 * - Tıklanınca köşede yükleme animasyonu ve sonuç geri bildirimi gösterir.
 * - İsteğe bağlı: mağazanın kendi «sepete ekle» metni/aria’sı yakalandığında aynı
 *   akış tetiklenir (çok dillı regex; XPath veya sabit ürün CSS seçici yok).
 * - Ürün verisi: URL, sayfa innerText, og:image + genel img adayları.
 * - Anlamlandırma backend/LLM’de yapılır; burada sadece ham bağlam toplanır.
 */

(function initTheHugeBasketContent() {
  const HOST_ID = "thb-basket-host";
  const MSG_ADD = "THB_ADD_TO_BASKET";
  const STORAGE_AUTO_CAPTURE = "thb_autoCaptureSiteCart";
  const STORAGE_UI_LOCALE = "thb_uiLocale";
  const STORAGE_ACTIVE_BASKET = "thb_activeBasketId";
  const DEFAULT_BASKET_ID = "default";
  const THB_NET_RING_MAX = 28;
  /** @type {{ kind?: string, url?: string, method?: string, capturedAt?: string, bodyText?: string }[]} */
  const thbNetRing = [];

  window.addEventListener(
    "message",
    function thbOnPageMessage(ev) {
      if (ev.source !== window) return;
      const d = ev.data;
      if (
        !d ||
        d.source !== "THB_NET_MAIN" ||
        d.type !== "THB_NET_ENTRY" ||
        !d.entry
      ) {
        return;
      }
      thbNetRing.push(d.entry);
      if (thbNetRing.length > THB_NET_RING_MAX) thbNetRing.shift();
    },
    false,
  );

  /** İç sayfa FAB — popup’taki dile göre uyumlar (minimal sözlük). */
  const CS_UI = Object.freeze({
    tr: Object.freeze({
      fab_add: "Sepete ekle",
      toast_saved_ok: "Huge Basket ile kaydedildi.",
      toast_no_response:
        'Eklenti yanıt vermedi. Yeniden yükleyip tekrar deneyin.',
      toast_generic: 'İşlem tamamlanamadı. Lütfen tekrar deneyin.',
      toast_conn: "Bağlantı hatası.",
    }),
    en: Object.freeze({
      fab_add: "Add to basket",
      toast_saved_ok: "Saved to Huge Basket.",
      toast_no_response: "No reply—reload the extension and try again.",
      toast_generic: "Could not finish. Please try again.",
      toast_conn: "Connection issue.",
    }),
  });

  /** @returns {"tr"|"en"}
   * @param {unknown} raw */
  function csNormalizeLocale(raw) {
    const r = typeof raw === "string" ? raw.trim().toLowerCase() : "auto";
    if (r === "en") return "en";
    if (r === "tr") return "tr";
    const n =
      typeof navigator !== "undefined" && navigator.language
        ? String(navigator.language).toLowerCase()
        : "";
    return n.startsWith("en") ? "en" : "tr";
  }

  /** @param {"tr"|"en"} lang */
  /** @param {string} key */
  function csT(lang, key) {
    const bucket = lang === "en" ? CS_UI.en : CS_UI.tr;
    return /** @type {Record<string,string>}*/ /** @type {any}*/ (bucket)[key] || key;
  }

  if (document.getElementById(HOST_ID)) {
    return;
  }

  function collectMetaImageUrls() {
    const urls = [];
    const og = document.querySelector('meta[property="og:image"]');
    if (og && og.content) urls.push(og.content.trim());
    const tw = document.querySelector('meta[name="twitter:image"]');
    if (tw && tw.content) urls.push(tw.content.trim());
    return urls.filter(Boolean);
  }

  function toAbsoluteUrl(src) {
    try {
      return new URL(src, document.baseURI).href;
    } catch {
      return "";
    }
  }

  function collectImageCandidates(maxCount) {
    const set = new Set(collectMetaImageUrls().map(toAbsoluteUrl).filter(Boolean));
    const imgs = Array.from(document.querySelectorAll("img[src]"));

    imgs.sort((a, b) => {
      const aw = a.naturalWidth || a.width || 0;
      const ah = a.naturalHeight || a.height || 0;
      const bw = b.naturalWidth || b.width || 0;
      const bh = b.naturalHeight || b.height || 0;
      return bw * bh - aw * ah;
    });

    for (const img of imgs) {
      const href = toAbsoluteUrl(img.src);
      if (
        href &&
        !href.startsWith("data:") &&
        href.length < 2000 &&
        !set.has(href)
      ) {
        set.add(href);
      }
      if (set.size >= maxCount) break;
    }
    return Array.from(set).slice(0, maxCount);
  }

  function scrapeVisibleText(maxChars) {
    const root = document.body;
    if (!root) return "";
    const txt = root.innerText || "";
    const cleaned = txt.replace(/\s+/g, " ").trim();
    return cleaned.slice(0, maxChars);
  }

  /**
   * Booking.com / Google Hotels / bazı havayolu SEO blokları için standart LD+JSON
   * bloklarının hamını toplar; ürün DOM seçicisi değildir — yalnızca type attribute.
   */
  function scrapeMetaDescriptions() {
    const out = [];
    const defs = [
      ['meta[property="og:description"]', "content"],
      ['meta[name="twitter:description"]', "content"],
      ['meta[name="description"]', "content"],
    ];
    for (let di = 0; di < defs.length; di += 1) {
      const sel = defs[di][0];
      const attr = defs[di][1];
      const el = document.querySelector(sel);
      let v =
        el && el.getAttribute
          ? el.getAttribute(attr)
          : "";
      v = typeof v === "string" ? v.trim() : "";
      if (v.length && out.indexOf(v) === -1) out.push(v);
    }
    return out.join(" · ").replace(/\s+/g, " ").trim();
  }

  function scrapeOgTitle() {
    const og = document.querySelector('meta[property="og:title"]');
    if (og && og.getAttribute("content"))
      return og.getAttribute("content").replace(/\s+/g, " ").trim();
    const tw = document.querySelector('meta[name="twitter:title"]');
    if (tw && tw.getAttribute("content"))
      return tw.getAttribute("content").replace(/\s+/g, " ").trim();
    return "";
  }

  function scrapeFirstMetaDescriptionCandidate() {
    const defs = [
      ['meta[property="og:description"]', "content"],
      ['meta[name="twitter:description"]', "content"],
      ['meta[name="description"]', "content"],
    ];
    for (let di = 0; di < defs.length; di += 1) {
      const el = document.querySelector(defs[di][0]);
      const raw =
        el && el.getAttribute ? el.getAttribute(defs[di][1]) : null;
      const v =
        typeof raw === "string"
          ? raw.replace(/\s+/g, " ").trim()
          : "";
      if (v) return v;
    }
    return "";
  }

  function isRetailMetaBoilerplate(txt) {
    const t = String(txt || "").toLowerCase();
    if (t.length < 18) return false;
    return (
      /\b(?:cookie|gdpr|privacy\s+policy|terms\s+of\s+(?:use|service)|newsletter|sign\s*up|subscribe|javascript|enable\s+javascript|welcome\s+to)\b/.test(
        t,
      ) ||
      /\bfree\s+(?:shipping|delivery)\s+on\s+(?:all\s+)?orders\b/.test(t) ||
      /\bshop\s+the\s+(?:latest|new)\b/.test(t)
    );
  }

  function stripDuplicateSiteTitle(raw) {
    let t = String(raw || "").replace(/\s+/g, " ").trim();
    const parts = t.split(/\s+[|\u2013\u2014/]\s+/);
    if (parts.length >= 2) {
      const last = parts[parts.length - 1];
      if (
        last.length <= 48 &&
        /\b(?:shop|store|official|online|usa|uk|com|inc|ltd|gmbh|tr|de|fr|es|nl|pl|ro|se)\b/i.test(
          last,
        )
      ) {
        const head = parts.slice(0, -1).join(" – ").trim();
        if (head.length >= 4) return head;
      }
    }
    return t;
  }

  function walkJsonLdForProduct(node, acc) {
    if (!node || acc.name) return;
    if (Array.isArray(node)) {
      for (let i = 0; i < node.length && !acc.name; i += 1) {
        walkJsonLdForProduct(node[i], acc);
      }
      return;
    }
    if (typeof node !== "object" || node === null) return;

    const typ = node["@type"];
    const types = Array.isArray(typ) ? typ : typ != null ? [typ] : [];
    let matchedProduct = false;
    for (let ti = 0; ti < types.length; ti += 1) {
      if (String(types[ti]).toLowerCase() !== "product") continue;
      matchedProduct = true;
      if (typeof node.name === "string" && node.name.trim())
        acc.name = node.name.trim();
      if (
        typeof node.description === "string" &&
        node.description.trim() &&
        !acc.description
      ) {
        acc.description = node.description.replace(/\s+/g, " ").trim();
      }
      break;
    }
    if (matchedProduct && acc.name) return;
    const keys = Object.keys(node);
    for (let ki = 0; ki < keys.length && !acc.name; ki += 1) {
      walkJsonLdForProduct(node[keys[ki]], acc);
    }
  }

  function scrapeProductFromJsonLd() {
    /** @type {{ name: string, description: string }} */
    const acc = { name: "", description: "" };
    const nodes = document.querySelectorAll(
      'script[type="application/ld+json"]',
    );
    for (let i = 0; i < nodes.length; i += 1) {
      const el = nodes[i];
      if (!(el instanceof HTMLScriptElement)) continue;
      let data;
      try {
        data = JSON.parse(el.textContent || "");
      } catch {
        continue;
      }
      walkJsonLdForProduct(data, acc);
      if (acc.name && acc.description) break;
    }
    return acc;
  }

  function isTravelLodgingHost(host) {
    return /booking\.|hotels\.com|expedia\.|(?:^|[/.])agoda\.|(?:^|[/.])airbnb\.|trivago|travel-assets|holidays?\./i.test(
      String(host || ""),
    );
  }

  /**
   * Ham satır listesiyle DOM seçicisiz özet yakalar (havayolu / otel blokları için).
   */
  function scrapeTravelSnippetFromVisibleEarly() {
    const root = document.body;
    if (!(root instanceof HTMLElement)) return "";
    let host = "";
    try {
      host = location.hostname || "";
    } catch (_) {
      host = "";
    }
    const txt = typeof root.innerText === "string" ? root.innerText : "";
    const raw = txt.split(/\n/).map(function (l) {
      return l.replace(/\u00a0/g, " ").trim();
    });
    /** @type {string[]} */
    const lines = [];
    let iLine = 0;
    while (iLine < raw.length && lines.length < 160) {
      if (raw[iLine]) lines.push(raw[iLine]);
      iLine += 1;
    }

    /** Ryanair vb. */
    if (
      /ryanair\.|easyjet\.|^www\.pegasus|^www\.flypgs|^www\.sunexpress/i.test(
        host,
      )
    ) {
      for (let j = 0; j < lines.length; j += 1) {
        const ln = lines[j];
        if (
          /\d{1,2}[:.]\d{2}\s*[-–→]\s*\d{1,2}[:.]?\d{0,2}/.test(ln) &&
          ln.length < 360
        ) {
          return ln;
        }
        if (/^\s*from\b.+\sto\b/i.test(ln) && ln.length < 360) return ln;
      }
    }

    if (
      /booking\.|hotels\.|expedia\.|(?:^|[/.])agoda\.|(?:^|[/.])airbnb\.|trivago|travel-assets|holidays?\./i.test(
        host,
      )
    ) {
      for (let j = 0; j < Math.min(lines.length, 220); j += 1) {
        const ln = lines[j];
        if (ln.length < 380 && ln.length > 12) {
          if (
            /(?:guests?|yetiskin|yetişkin|adults?|children|oda|rooms?|night|gece|stay|check\W*[- ]?\s*(?:in|out)|giriş|çıkış|tarih)/i.test(
              ln,
            ) &&
            /[\w\u00c0-\u024f]+\s+[\w\u00c0-\u024f]|(\d[\d\s,./]+\d)|(Mon|Tue|Wed|Thu|Fri|\d{1,2}[./-]\d{1,4})/.test(
              ln,
            )
          ) {
            return ln;
          }
        }
      }
    }

    return "";
  }

  function composePageDescription() {
    let host = "";
    try {
      host = location.hostname || "";
    } catch (_) {
      host = "";
    }

    if (isTravelLodgingHost(host)) {
      const meta = scrapeMetaDescriptions();
      const hint = scrapeTravelSnippetFromVisibleEarly();
      /** @type {string[]} */
      const segs = [];
      if (meta) segs.push(meta);
      if (hint && (!meta || meta.indexOf(hint) === -1)) segs.push(hint);
      if (!segs.length && document.title && document.title.trim())
        segs.push(document.title.trim());
      let s = segs.join(" ").replace(/\s+/g, " ").trim();
      if (s.length > 840) s = `${s.slice(0, 837)}…`;
      return s;
    }

    const pd = scrapeProductFromJsonLd();
    const ogTitle = scrapeOgTitle();
    const titleLine = stripDuplicateSiteTitle(
      pd.name ||
        ogTitle ||
        (document.title && document.title.trim()) ||
        "",
    );
    const metaOne = scrapeFirstMetaDescriptionCandidate();

    /** @type {string[]} */
    const pack = [];
    if (titleLine) pack.push(titleLine);

    let desc = "";
    if (pd.description && !isRetailMetaBoilerplate(pd.description)) {
      desc = pd.description;
    } else if (metaOne && !isRetailMetaBoilerplate(metaOne)) {
      desc = metaOne;
    }

    if (desc.length) {
      const head = titleLine.toLowerCase().slice(0, 28);
      const overlap =
        head.length >= 6 && desc.toLowerCase().indexOf(head) !== -1;
      if (!overlap) {
        let d = desc.replace(/\s+/g, " ").trim();
        if (d.length > 300) d = `${d.slice(0, 297)}…`;
        pack.push(d);
      }
    }

    let s = pack.join(" · ").replace(/\s+/g, " ").trim();
    if (!s.length && document.title) s = document.title.trim();
    if (s.length > 520) s = `${s.slice(0, 517)}…`;
    return s;
  }

  function scrapeJsonLdBundles(maxAccum) {
    try {
      const nodes = Array.from(
        document.querySelectorAll('script[type="application/ld+json"]'),
      ).filter((n) => n instanceof HTMLScriptElement && n.textContent);
      /** @type {string[]} */
      const parts = [];
      let tally = 0;
      for (let i = 0; i < nodes.length && tally < maxAccum; i += 1) {
        const raw =
          typeof nodes[i].textContent === "string"
            ? nodes[i].textContent.trim().replace(/\s+/g, " ")
            : "";
        if (!raw) continue;
        const bite = raw.slice(
          0,
          Math.min(raw.length, maxAccum - tally, 8000),
        );
        tally += bite.length + 16;
        parts.push(bite);
      }
      return parts.join("\n---\n").slice(0, maxAccum);
    } catch {
      return "";
    }
  }

  function buildFlexiblePagePayload() {
    const maxChars = 80000;
    const maxImages = 12;
    return {
      url: location.href,
      pageTitle: document.title || "",
      pageText: scrapeVisibleText(maxChars),
      semanticJsonLdSnippet: scrapeJsonLdBundles(13000),
      candidateImages: collectImageCandidates(maxImages),
      collectedAt: new Date().toISOString(),
      pageDescription: composePageDescription(),
    };
  }

  /**
   * FAB tıklaması için LLM’e gönderilecek hafif DOM bağlamı (çoklu ürün sayfaları).
   * @param {MouseEvent | SubmitEvent | null | undefined} ev
   */
  function captureClickContextForLlm(ev) {
    if (!ev || !(ev.target instanceof Element)) return null;
    const t = ev.target;
    function snippet(el, max) {
      try {
        const h = el.outerHTML || "";
        return h.length > max ? h.slice(0, max) + "…" : h;
      } catch (_e) {
        return "";
      }
    }
    const ancestors = [];
    let n = t.parentElement;
    for (let i = 0; i < 3 && n; i += 1) {
      ancestors.push(snippet(n, 1800));
      n = n.parentElement;
    }
    return {
      targetOuterHtml: snippet(t, 4000),
      ancestorOuterHtmls: ancestors,
    };
  }

  /**
   * Optimistic add: Tier A (+ optional Tier B) + MAIN-world net ring; no full outerHTML.
   * @param {string} basketId
   * @param {MouseEvent | SubmitEvent | null | undefined} pointerEvent
   */
  function buildOptimisticAddPayload(basketId, pointerEvent) {
    if (typeof thbBuildTierACapture !== "function") {
      return {
        basketId,
        optimisticSnapshot: null,
        capture: null,
        legacyFallback: true,
      };
    }
    const tierA = thbBuildTierACapture(28000, 14000);
    const netSlice = thbNetRing.slice(-THB_NET_RING_MAX);
    const tierBHtml =
      typeof thbTierBNeeded === "function" &&
      typeof thbBuildBoundedHtmlTierB === "function" &&
      thbTierBNeeded(tierA, netSlice)
        ? thbBuildBoundedHtmlTierB(120000)
        : null;
    const optimisticSnapshotRaw =
      typeof thbBuildOptimisticSnapshot === "function"
        ? thbBuildOptimisticSnapshot(tierA, netSlice)
        : null;
    const optimisticSnapshot =
      optimisticSnapshotRaw && typeof optimisticSnapshotRaw === "object"
        ? optimisticSnapshotRaw
        : {
            title: document.title || "Item",
            description: "",
            tags: ["genel"],
            priceLabel: "",
            priceAmount: null,
            currency: "",
            imageUrl: "",
            sourceUrl: tierA.url || "",
          };
    const entryId = `opt-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
    const clickContext =
      pointerEvent && typeof captureClickContextForLlm === "function"
        ? captureClickContextForLlm(pointerEvent)
        : null;
    return {
      basketId,
      optimisticSnapshot: { ...optimisticSnapshot, id: entryId },
      capture: {
        tierA,
        tierBHtml,
        networkCandidates: netSlice.map((x) => ({ ...x })),
        ...(clickContext ? { clickContext } : {}),
      },
      legacyFallback: false,
    };
  }

  function buildShadowMarkup() {
    return `
      <style>
        :host { all: initial; }

        .panel {
          display: flex;
          flex-direction: column;
          align-items: flex-end;
          gap: 10px;
          font-family: system-ui, -apple-system, "Segoe UI", Roboto, Ubuntu, sans-serif;
          color: #0f172a;
          -webkit-font-smoothing: antialiased;
          pointer-events: auto;
        }

        .btn {
          display: inline-flex;
          align-items: center;
          gap: 10px;
          border: 0;
          border-radius: 999px;
          padding: 12px 18px;
          cursor: pointer;
          font-weight: 600;
          font-size: 14px;
          letter-spacing: 0.02em;
          box-shadow:
            0 10px 25px rgba(15, 23, 42, 0.15),
            0 4px 10px rgba(15, 23, 42, 0.08);
          background: linear-gradient(135deg, #6366f1, #22d3ee);
          color: #fff;
          transition: transform 0.15s ease, box-shadow 0.15s ease, opacity 0.15s ease;
          outline: none;
        }

        .btn:hover:not(:disabled) {
          transform: translateY(-1px);
          box-shadow:
            0 14px 30px rgba(99, 102, 241, 0.35),
            0 6px 14px rgba(15, 23, 42, 0.12);
        }

        .btn:active:not(:disabled) {
          transform: translateY(0);
        }

        .btn:disabled {
          opacity: 0.6;
          cursor: wait;
        }

        .btn-icon {
          width: 18px;
          height: 18px;
          border-radius: 6px;
          background: rgba(255, 255, 255, 0.25);
          display: grid;
          place-items: center;
          font-size: 12px;
        }

        .toast {
          min-width: 220px;
          max-width: 320px;
          padding: 12px 14px;
          border-radius: 14px;
          border: 1px solid rgba(15, 23, 42, 0.08);
          box-shadow:
            0 12px 30px rgba(15, 23, 42, 0.12),
            0 4px 10px rgba(15, 23, 42, 0.08);
          background: rgba(255, 255, 255, 0.96);
          backdrop-filter: blur(8px);
          font-size: 13px;
          line-height: 1.4;
          opacity: 0;
          transform: translateY(10px);
          transition: opacity 0.2s ease, transform 0.2s ease;
          pointer-events: none;
          margin-top: -4px;
        }

        .toast.show {
          opacity: 1;
          transform: translateY(0);
        }

        .toast[data-tone="success"] {
          border-color: rgba(34, 197, 94, 0.45);
          color: #14532d;
        }

        .toast[data-tone="error"] {
          border-color: rgba(248, 113, 113, 0.55);
          color: #7f1d1d;
        }

        .loader-wrap {
          position: fixed;
          right: 20px;
          bottom: 100px;
          display: none;
          z-index: 2147483647;
          pointer-events: none;
          filter: drop-shadow(0 8px 20px rgba(15, 23, 42, 0.2));
        }

        .loader-wrap.active {
          display: block;
        }

        .loader-bubble {
          width: 48px;
          height: 48px;
          border-radius: 16px;
          background: linear-gradient(135deg, #6366f1, #38bdf8);
          display: grid;
          place-items: center;
        }

        .spinner {
          width: 24px;
          height: 24px;
          border-radius: 50%;
          border: 3px solid rgba(255, 255, 255, 0.35);
          border-top-color: #ffffff;
          animation: spin 0.85s linear infinite;
        }

        @keyframes spin {
          to {
            transform: rotate(360deg);
          }
        }
      </style>

      <div class="panel" part="panel">
        <button type="button" class="btn" id="thb-add" aria-live="polite">
          <span class="btn-icon" aria-hidden="true">＋</span>
          <span id="thbFabLabelText">Huge Basket</span>
        </button>
        <div class="toast" id="thb-toast" role="status" aria-live="polite"></div>
      </div>

      <div class="loader-wrap" id="thb-loader" aria-hidden="true">
        <div class="loader-bubble">
          <div class="spinner"></div>
        </div>
      </div>
    `;
  }

  const host = document.createElement("div");
  host.id = HOST_ID;
  document.documentElement.appendChild(host);
  const shadow = host.attachShadow({ mode: "open" });
  shadow.innerHTML = buildShadowMarkup();

  const btn = shadow.getElementById("thb-add");
  const fabLabelSpan = shadow.getElementById("thbFabLabelText");
  const toast = shadow.getElementById("thb-toast");
  const loader = shadow.getElementById("thb-loader");

  /** @type {"tr"|"en"} */
  let csPageLocale = csNormalizeLocale("auto");

  function applyCapturedShellLocale(lang) {
    csPageLocale = lang;
    if (fabLabelSpan) fabLabelSpan.textContent = csT(lang, "fab_add");
  }

  /** Mağaza UI’sine göre metin sinyali; kötüye kullanımı azaltmak için olumsuzlar önce. */
  const CART_NEGATIVE_LABEL_HINTS = [
    /\b(remove|removed|delete)\b/i,
    /wish[\s-]?list/i,
    /\bfavorit/i,
    /\bfavourit/i,
    /compare/i,
    /karşılaştır/i,
    /\bshare\b/i,
    /paylaş/i,
    /\b(usun|usuń)\b/i,
    /kaldır/i,
    /\b(entfernen|löschen)\b/i,
    /\b(?:newsletter|eabonn(?:ement|eer)|abo\s*kostenlos|privacy\s+policy)\b/i,
    /\b(?:abonnieren|inscription\s+(?:news|à))\b/i,
    /coupon|kupon|rabatt|promo(?=\s*code)/i,
  ];

  const CART_POSITIVE_LABEL_HINTS = [
    /add\s*to\s*(cart|trolley|bag|basket)/i,
    /\badd\s+items?\s+to\b/i,
    /\b(place|submit)\s+(?:your\s+)?(?:order|purchase)\b/i,
    /\bcomplete\s+(?:booking|purchase|payment)\b/i,
    /\bbuy\s+now\b/i,
    /quick\s*buy/i,
    /\bbuy\s+it\s+now\b/i,
    /\bpay\s+now\b|\bfinalize\s+purchase\b/i,
    /\bjetzt\s+(?:buchen|kaufen)\b|\bweiter\s+zur\s+kasse\b|\bzur\s+kasse\b(?:\s+gehen)?/i,
    /\bbestätigen\s+und\s+kaufen\b/i,
    /\b(?:effectuer\s+(?:le\s+|votre\s+)?paiement|réserver)\b/i,
    /\b(book|reserve)\s+now\b/i,
    /\bconfirmar\s+(?:pedido|reserva|compra)\b|\bconfirm\s+booking\b/i,
    /sepete\s*ekle/i,
    /in\s+den\s+warenkorb/i,
    /in\s+die\s+warenkorb/i,
    /zum\s+warenkorb/i,
    /warenkorb\s*legen/i,
    /ajouter\s+au\s+panier/i,
    /aggiungi(\s+a[l'])?(\s+i[l])?\s+carrello/i,
    /añadir\s+a[l']?\s*carrito/i,
    /agregar\s+a[l']?\s*carrito/i,
    /adicionar\s+ao\s+carrinho/i,
    /adicionar\s+à\s+sacola/i,
    /dodaj\s+do\s+koszyka/i,
    /kup\s+teraz/i,
    /toevoegen\s+aan\s+de\s*winkelmand/i,
    /\bin\s+de\s*winkelmand\b/i,
    /legg\s+i\s+handlekurv/i,
    /lägg\s+i\s+varukorg/i,
    /lägg\s+i\s+kundvagn/i,
    /\btilføj\s+til\s+kurv\b/i,
    /přidat\s+do\s+košíku/i,
    /\bkosárba\b/i,
    /\blisää(?:\s+tähän)?\s+ostoskor(?:iin)?\b/iu,
    /\badaug[aă]\s+(?:în|in)\s+cos\b/iu,
    /(?:добавить|добавьте)\s+(?:товар\s+)?в\s+корзину/iu,
    /カートに入れる/u,
    /加入购物车/u,
    /\bvoeg\s+toe\s+(?:aan\s+(?:je\s+|de\s+))?winkelwagen/i,
  ];

  const NATIVE_ADD_COOLDOWN_MS = 1100;
  let lastNativeHugeBasketAddTs = 0;
  let autoCapturePrefersOn = true;
  let nativeListenersAttached = false;

  function eventOriginatesFromHugeBasketShell(ev) {
    const path =
      typeof ev.composedPath === "function" ? ev.composedPath() : [];
    for (let i = 0; i < path.length; i += 1) {
      const n = path[i];
      if (n instanceof HTMLElement && n.id === HOST_ID) return true;
    }
    return false;
  }

  function nearestClickableSemanticTarget(raw) {
    if (!(raw instanceof Element)) return null;
    const sel =
      'button, [role="button"], input[type="submit"], input[type="button"], input[type="image"], a[href]:not([href^="javascript:"])';
    const cand = raw.closest(sel);
    if (!cand) return null;

    if (cand instanceof HTMLButtonElement && cand.disabled) return null;
    if (cand instanceof HTMLInputElement && cand.disabled) return null;

    const ariaDis = cand.getAttribute("aria-disabled");
    if (ariaDis === "true") return null;
    if (cand.getAttribute("aria-hidden") === "true") return null;

    const style =
      typeof window !== "undefined" ? window.getComputedStyle(cand) : null;
    if (style && (style.visibility === "hidden" || Number(style.opacity) === 0)) {
      return null;
    }

    return cand;
  }

  function squeezeControlLabel(el) {
    const parts = [];
    const aria = el.getAttribute("aria-label") || "";
    if (aria) parts.push(aria);
    const title = el.getAttribute("title") || "";
    if (title) parts.push(title);

    if (el instanceof HTMLInputElement) {
      if (el.value) parts.push(el.value);
      const altAttr = el.getAttribute("alt");
      if (altAttr) parts.push(altAttr);
      if (el.labels && el.labels[0] && el.labels[0].textContent) {
        parts.push(el.labels[0].textContent);
      }
    }

    let body = "";
    if ("innerText" in el && typeof el.innerText === "string") {
      body = el.innerText || "";
    } else if (el.textContent) {
      body = el.textContent;
    }
    body = body.replace(/\s+/g, " ").trim();
    if (body.length > 440) body = body.slice(0, 440) + " …";
    if (body) parts.push(body);

    return parts.join(" — ").replace(/\s+/g, " ").trim();
  }

  function labelLooksLikeBasketAdd(bundle) {
    const lower = bundle.toLowerCase();
    if (!lower) return false;
    for (let i = 0; i < CART_NEGATIVE_LABEL_HINTS.length; i += 1) {
      if (CART_NEGATIVE_LABEL_HINTS[i].test(lower)) return false;
    }
    for (let j = 0; j < CART_POSITIVE_LABEL_HINTS.length; j += 1) {
      if (CART_POSITIVE_LABEL_HINTS[j].test(lower)) return true;
    }
    return false;
  }

  function submitEventLooksLikeBasketAdd(ev) {
    const form = ev.target;
    if (!(form instanceof HTMLFormElement)) return false;

    const queue = [];
    if ("submitter" in ev && ev.submitter instanceof HTMLElement) {
      queue.push(ev.submitter);
    }
    if (queue.length === 0) {
      const fallback = form.querySelector(
        'button[type="submit"], input[type="submit"], input[type="image"], button:not([type])',
      );
      if (fallback instanceof HTMLElement) queue.push(fallback);
    }

    for (let k = 0; k < queue.length; k += 1) {
      const node = queue[k];
      const clickable = nearestClickableSemanticTarget(node);
      if (!clickable) continue;
      if (labelLooksLikeBasketAdd(squeezeControlLabel(clickable))) return true;
      if (labelLooksLikeBasketAdd(squeezeControlLabel(node))) return true;
    }
    return false;
  }

  function showToast(tone, text) {
    if (!toast) return;
    toast.dataset.tone = tone;
    toast.textContent = text;
    toast.classList.add("show");
    window.clearTimeout(showToast._t);
    showToast._t = window.setTimeout(() => {
      toast.classList.remove("show");
    }, 4500);
  }

  function attachActiveBasketId(basePayload) {
    return new Promise((resolve, reject) => {
      chrome.storage.local.get([STORAGE_ACTIVE_BASKET], (snap) => {
        const err = chrome.runtime.lastError;
        if (err) {
          reject(new Error(err.message));
          return;
        }
        const id =
          typeof snap[STORAGE_ACTIVE_BASKET] === "string" &&
          snap[STORAGE_ACTIVE_BASKET].trim() !== ""
            ? snap[STORAGE_ACTIVE_BASKET].trim()
            : DEFAULT_BASKET_ID;
        resolve({ ...basePayload, basketId: id });
      });
    });
  }

  function sendAddRequest(payload) {
    return new Promise((resolve, reject) => {
      try {
        chrome.runtime.sendMessage(
          { type: MSG_ADD, payload },
          (response) => {
            const err = chrome.runtime.lastError;
            if (err) {
              reject(new Error(err.message));
              return;
            }
            resolve(response);
          },
        );
      } catch (e) {
        reject(e);
      }
    });
  }

  async function executeHugeBasketAddCycle(kind, evForFabStop) {
    const isFab = kind === "fab_click";
    if (isFab && evForFabStop && typeof evForFabStop.preventDefault === "function") {
      evForFabStop.preventDefault();
      evForFabStop.stopPropagation();
    }

    try {
      if (isFab && btn) btn.disabled = true;

      const base = await attachActiveBasketId({});
      const basketId =
        typeof base.basketId === "string" && base.basketId.trim() !== ""
          ? base.basketId.trim()
          : DEFAULT_BASKET_ID;
      const pack = buildOptimisticAddPayload(
        basketId,
        kind === "fab_click" ? evForFabStop : null,
      );
      /** @type {Record<string, unknown>} */
      let enriched;
      if (pack.legacyFallback || !pack.optimisticSnapshot || !pack.capture) {
        enriched = await attachActiveBasketId(buildFlexiblePagePayload());
      } else {
        enriched = {
          basketId: pack.basketId,
          optimisticSnapshot: pack.optimisticSnapshot,
          capture: pack.capture,
        };
      }

      const res = await sendAddRequest(enriched);
      if (res === undefined) {
        showToast("error", csT(csPageLocale, "toast_no_response"));
      } else if (res && res.ok) {
        const okMsg =
          typeof res.message === "string" && res.message.trim()
            ? String(res.message).trim()
            : csT(csPageLocale, "toast_saved_ok");
        showToast("success", okMsg);
      } else {
        const msg =
          (res && res.message && String(res.message).trim()) ||
          csT(csPageLocale, "toast_generic");
        showToast("error", msg);
      }
    } catch (e) {
      showToast(
        "error",
        e instanceof Error ? e.message : csT(csPageLocale, "toast_conn"),
      );
    } finally {
      if (isFab && btn) btn.disabled = false;
    }
  }

  function maybeHandleNativePointerIntent(ev) {
    if (!autoCapturePrefersOn) return;
    if (!(ev instanceof MouseEvent) || ev.button !== 0) return;
    if (eventOriginatesFromHugeBasketShell(ev)) return;

    const t = ev.target;
    if (!(t instanceof Element)) return;
    const clickable = nearestClickableSemanticTarget(t);
    if (!clickable) return;
    if (!labelLooksLikeBasketAdd(squeezeControlLabel(clickable))) return;

    const now = Date.now();
    if (now - lastNativeHugeBasketAddTs < NATIVE_ADD_COOLDOWN_MS) return;
    lastNativeHugeBasketAddTs = now;

    void executeHugeBasketAddCycle("native_site");
  }

  function maybeHandleNativeSubmit(ev) {
    if (!autoCapturePrefersOn) return;
    if (eventOriginatesFromHugeBasketShell(ev)) return;
    if (!ev || ev.type !== "submit") return;
    if (!submitEventLooksLikeBasketAdd(ev)) return;

    const now = Date.now();
    if (now - lastNativeHugeBasketAddTs < NATIVE_ADD_COOLDOWN_MS) return;
    lastNativeHugeBasketAddTs = now;

    void executeHugeBasketAddCycle("native_site");
  }

  function attachNativeListenersOnce() {
    if (nativeListenersAttached) return;
    nativeListenersAttached = true;
    document.addEventListener("click", maybeHandleNativePointerIntent, true);
    document.addEventListener("submit", maybeHandleNativeSubmit, true);
  }

  function syncAutoCaptureFromStorage(snap) {
    if (!snap || !Object.prototype.hasOwnProperty.call(snap, STORAGE_AUTO_CAPTURE)) {
      autoCapturePrefersOn = true;
      return;
    }
    autoCapturePrefersOn = snap[STORAGE_AUTO_CAPTURE] !== false;
  }

  chrome.storage.local.get(
    [STORAGE_AUTO_CAPTURE, STORAGE_UI_LOCALE],
    (snap) => {
      syncAutoCaptureFromStorage(snap);
      applyCapturedShellLocale(
        csNormalizeLocale(
          snap && typeof snap === "object"
            ? /** @type {{ thb_uiLocale?: string }}*/
              /** @type {any}*/ (snap)[STORAGE_UI_LOCALE]
            : "auto",
        ),
      );
      attachNativeListenersOnce();
    },
  );

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "local") return;
    const locCh = /** @type {{ newValue?: unknown }}*/ (
      /** @type {any}*/ (changes)[STORAGE_UI_LOCALE]
    );
    if (locCh && Object.prototype.hasOwnProperty.call(locCh, "newValue")) {
      applyCapturedShellLocale(csNormalizeLocale(locCh.newValue));
    }
    if (!changes[STORAGE_AUTO_CAPTURE]) return;
    const nv = /** @type {{ newValue?: unknown }}*/ (
      /** @type {any}*/ (changes)[STORAGE_AUTO_CAPTURE]
    ).newValue;
    autoCapturePrefersOn = nv !== false;
  });

  async function onFabAddClick(ev) {
    await executeHugeBasketAddCycle("fab_click", ev);
  }

  btn.addEventListener("click", onFabAddClick, true);
})();
