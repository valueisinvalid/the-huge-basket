/**
 * Tier A/B capture + optimistic title/description context for content scripts.
 * Depends on globals from lib/price-heuristics.js and lib/category-tags.js (load order).
 */

/**
 * @param {string} raw
 */
function thbStripDuplicateSiteTitle(raw) {
  var t = String(raw || "")
    .replace(/\s+/g, " ")
    .trim();
  var parts = t.split(/\s+[|\u2013\u2014/]\s+/);
  if (parts.length >= 2) {
    var last = parts[parts.length - 1];
    if (
      last.length <= 48 &&
      /\b(?:shop|store|official|online|usa|uk|com|inc|ltd|gmbh|tr|de|fr|es|nl|pl|ro|se)\b/i.test(
        last,
      )
    ) {
      var head = parts.slice(0, -1).join(" – ").trim();
      if (head.length >= 4) return head;
    }
  }
  return t;
}

function thbScrapeOgTitle() {
  var og = document.querySelector('meta[property="og:title"]');
  if (og && og.getAttribute("content"))
    return og.getAttribute("content").replace(/\s+/g, " ").trim();
  var tw = document.querySelector('meta[name="twitter:title"]');
  if (tw && tw.getAttribute("content"))
    return tw.getAttribute("content").replace(/\s+/g, " ").trim();
  return "";
}

function thbScrapeFirstMetaDescription() {
  var defs = [
    ['meta[property="og:description"]', "content"],
    ['meta[name="twitter:description"]', "content"],
    ['meta[name="description"]', "content"],
  ];
  for (var di = 0; di < defs.length; di += 1) {
    var el = document.querySelector(defs[di][0]);
    var raw = el && el.getAttribute ? el.getAttribute(defs[di][1]) : null;
    var v =
      typeof raw === "string" ? raw.replace(/\s+/g, " ").trim() : "";
    if (v) return v;
  }
  return "";
}

function thbProminentH1Text() {
  var sel =
    'main h1, article h1, [role="main"] h1, [itemtype*="schema.org/Product"] h1, h1';
  var nodes = document.querySelectorAll(sel);
  var best = "";
  var bestScore = 0;
  for (var i = 0; i < Math.min(nodes.length, 12); i += 1) {
    var h = nodes[i];
    var t =
      h && "innerText" in h && typeof h.innerText === "string"
        ? h.innerText.replace(/\s+/g, " ").trim()
        : "";
    if (!t || t.length < 2 || t.length > 480) continue;
    var fs = 16;
    try {
      var st = window.getComputedStyle(h);
      fs = parseFloat(st.fontSize) || 16;
    } catch (_e) {
      fs = 16;
    }
    var score = fs * Math.min(t.length, 120);
    if (score > bestScore) {
      bestScore = score;
      best = t;
    }
  }
  return best;
}

function thbWalkJsonLdProduct(node, acc) {
  if (!node || acc.name) return;
  if (Array.isArray(node)) {
    for (var i = 0; i < node.length && !acc.name; i += 1)
      thbWalkJsonLdProduct(node[i], acc);
    return;
  }
  if (typeof node !== "object" || node === null) return;
  var typ = node["@type"];
  var types = Array.isArray(typ) ? typ : typ != null ? [typ] : [];
  var matched = false;
  for (var ti = 0; ti < types.length; ti += 1) {
    if (String(types[ti]).toLowerCase() !== "product") continue;
    matched = true;
    if (typeof node.name === "string" && node.name.trim())
      acc.name = node.name.trim();
    if (
      typeof node.description === "string" &&
      node.description.trim() &&
      !acc.description
    )
      acc.description = node.description.replace(/\s+/g, " ").trim();
    break;
  }
  if (matched && acc.name) return;
  var keys = Object.keys(node);
  for (var ki = 0; ki < keys.length && !acc.name; ki += 1)
    thbWalkJsonLdProduct(node[keys[ki]], acc);
}

function thbJsonLdProductHints() {
  var acc = { name: "", description: "" };
  var nodes = document.querySelectorAll(
    'script[type="application/ld+json"]',
  );
  for (var i = 0; i < nodes.length; i += 1) {
    var el = nodes[i];
    if (!(el instanceof HTMLScriptElement)) continue;
    try {
      thbWalkJsonLdProduct(JSON.parse(el.textContent || ""), acc);
    } catch (_e) {
      continue;
    }
    if (acc.name && acc.description) break;
  }
  return acc;
}

function thbCollectJsonLdRawParts(maxTotal) {
  var nodes = Array.from(
    document.querySelectorAll('script[type="application/ld+json"]'),
  ).filter(function (n) {
    return n instanceof HTMLScriptElement && n.textContent;
  });
  var parts = [];
  var tally = 0;
  for (var i = 0; i < nodes.length && tally < maxTotal; i += 1) {
    var raw = String(nodes[i].textContent || "")
      .trim()
      .replace(/\s+/g, " ");
    if (!raw) continue;
    var bite = raw.slice(0, Math.min(raw.length, maxTotal - tally, 8000));
    tally += bite.length + 16;
    parts.push(bite);
  }
  return parts;
}

function thbReadGlobalJsonIfPresent(name, maxChars) {
  try {
    var w = /** @type {any} */ (window)[name];
    if (w == null) return "";
    var s = JSON.stringify(w);
    if (!s || s === "{}") return "";
    return s.length <= maxChars ? s : s.slice(0, maxChars) + "…";
  } catch (_e) {
    return "";
  }
}

function thbHydrationBlobs(maxEach) {
  var keys = ["__NEXT_DATA__", "__NUXT__", "__INITIAL_STATE__"];
  var out = [];
  for (var i = 0; i < keys.length; i += 1) {
    var blob = thbReadGlobalJsonIfPresent(keys[i], maxEach);
    if (blob) out.push({ key: keys[i], json: blob });
  }
  return out;
}

function thbMetaImages(maxN) {
  var urls = [];
  var og = document.querySelector('meta[property="og:image"]');
  if (og && og.content) urls.push(og.content.trim());
  var tw = document.querySelector('meta[name="twitter:image"]');
  if (tw && tw.content) urls.push(tw.content.trim());
  return urls.filter(Boolean).slice(0, maxN);
}

function thbToAbsUrl(src) {
  try {
    return new URL(src, document.baseURI).href;
  } catch (_e) {
    return "";
  }
}

function thbPickLargestFromSrcset(srcset) {
  if (!srcset) return "";
  try {
    var parts = String(srcset).split(",");
    var best = "";
    var bestW = 0;
    for (var i = 0; i < parts.length; i += 1) {
      var seg = parts[i].trim();
      if (!seg) continue;
      var sp = seg.split(/\s+/);
      var url = sp[0];
      var descTok = sp[1] || "";
      var wm = /^(\d+)w$/.exec(descTok);
      var w = wm ? parseInt(wm[1], 10) : 0;
      if (!best || w > bestW) {
        best = url;
        bestW = w;
      }
    }
    return best;
  } catch (_e) {
    return "";
  }
}

function thbPickFromDynamicImageAttr(jsonStr) {
  if (!jsonStr) return "";
  try {
    var obj = JSON.parse(jsonStr);
    if (!obj || typeof obj !== "object") return "";
    var bestUrl = "";
    var bestArea = 0;
    var keys = Object.keys(obj);
    for (var i = 0; i < keys.length; i += 1) {
      var k = keys[i];
      var dim = obj[k];
      var area = Array.isArray(dim) && dim.length >= 2 ? Number(dim[0]) * Number(dim[1]) : 0;
      if (area > bestArea) {
        bestUrl = k;
        bestArea = area;
      }
    }
    return bestUrl;
  } catch (_e) {
    return "";
  }
}

function thbIsLikelyProductImageUrl(href) {
  if (!href || typeof href !== "string") return false;
  if (href.length >= 2000) return false;
  if (href.startsWith("data:")) return false;
  if (/\.(svg|gif)(\?|#|$)/i.test(href) && !/m\.media-amazon|images-na\.ssl-images-amazon/.test(href))
    return false;
  if (/sprite|placeholder|transparent\.png|grey-pixel|1x1|blank\.gif/i.test(href)) return false;
  if (/^https?:\/\/(?:[^/]+\/)?(?:icons?|logos?)\//i.test(href)) return false;
  return true;
}

function thbCollectImageCandidatesQuick(maxCount) {
  var set = new Set(
    thbMetaImages(maxCount).map(thbToAbsUrl).filter(Boolean),
  );

  /** @type {Array<{href: string, area: number}>} */
  var ranked = [];

  function pushIfLikely(href, area) {
    if (!href) return;
    var abs = thbToAbsUrl(href);
    if (!abs || !thbIsLikelyProductImageUrl(abs)) return;
    if (set.has(abs)) return;
    ranked.push({ href: abs, area: area || 0 });
  }

  var amazonAnchors = document.querySelectorAll(
    "#landingImage, #imgTagWrapperId img, #main-image-container img, #altImages img, .imageBlock img",
  );
  for (var ai = 0; ai < amazonAnchors.length; ai += 1) {
    var el = amazonAnchors[ai];
    var dyn = el.getAttribute("data-a-dynamic-image");
    var dynPick = thbPickFromDynamicImageAttr(dyn);
    if (dynPick) pushIfLikely(dynPick, 1024 * 1024);
    var oldHires = el.getAttribute("data-old-hires") || el.getAttribute("data-zoom-hires");
    if (oldHires) pushIfLikely(oldHires, 900 * 900);
  }

  var imgs = Array.from(document.querySelectorAll("img"));
  for (var i = 0; i < imgs.length; i += 1) {
    var img = imgs[i];
    var w = img.naturalWidth || img.width || 0;
    var h = img.naturalHeight || img.height || 0;
    var area = w * h;
    var srcsetBest =
      thbPickLargestFromSrcset(img.getAttribute("srcset") || img.getAttribute("data-srcset"));
    if (srcsetBest) pushIfLikely(srcsetBest, Math.max(area, 320 * 320));
    var dataSrc =
      img.getAttribute("data-src") ||
      img.getAttribute("data-original") ||
      img.getAttribute("data-lazy-src") ||
      img.getAttribute("data-zoom-image") ||
      img.getAttribute("data-large-image");
    if (dataSrc) pushIfLikely(dataSrc, area);
    if (img.src) pushIfLikely(img.src, area);
  }

  var sources = Array.from(document.querySelectorAll("picture source[srcset]"));
  for (var si = 0; si < sources.length; si += 1) {
    var ss = sources[si].getAttribute("srcset");
    var pick = thbPickLargestFromSrcset(ss);
    if (pick) pushIfLikely(pick, 600 * 600);
  }

  ranked.sort(function (a, b) {
    return b.area - a.area;
  });
  for (var ri = 0; ri < ranked.length && set.size < maxCount; ri += 1) {
    set.add(ranked[ri].href);
  }
  return Array.from(set).slice(0, maxCount);
}

function thbDetectSelectedVariants() {
  /** @type {{ size?: string, color?: string }} */
  var out = {};

  var sizeSel = document.querySelector(
    'select[name*="size" i]:not([disabled]), select[id*="size" i]:not([disabled])',
  );
  if (sizeSel && sizeSel.selectedIndex >= 0) {
    var opt = sizeSel.options[sizeSel.selectedIndex];
    var v = opt && opt.text ? opt.text.trim() : "";
    if (v && !/^(seçin|select|choose|size|beden|--?)/i.test(v) && v.length <= 40) out.size = v;
  }

  var selectedSizeBtn = document.querySelector(
    'button[aria-pressed="true"][data-test*="size" i], button[aria-pressed="true"][data-testid*="size" i], [role="radio"][aria-checked="true"][data-test*="size" i], button.selected[data-test*="size" i], li.selected button[data-test*="size" i]',
  );
  if (!out.size && selectedSizeBtn) {
    var t = (selectedSizeBtn.textContent || "").replace(/\s+/g, " ").trim();
    if (t && t.length <= 40) out.size = t;
  }
  if (!out.size) {
    var pressedAny = document.querySelectorAll('button[aria-pressed="true"], [aria-checked="true"]');
    for (var pi = 0; pi < pressedAny.length && pi < 30 && !out.size; pi += 1) {
      var b = pressedAny[pi];
      var label =
        (b.getAttribute("aria-label") || b.textContent || "").replace(/\s+/g, " ").trim();
      if (!label || label.length > 40) continue;
      var inSizeBlock = b.closest('[data-test*="size" i], [data-testid*="size" i], [aria-label*="size" i], [aria-label*="beden" i]');
      if (inSizeBlock) {
        out.size = label;
        break;
      }
    }
  }

  var colorSelected =
    document.querySelector(
      'input[name*="color" i]:checked + label, [data-test*="color" i] [aria-pressed="true"], [data-testid*="color" i] [aria-pressed="true"]',
    ) ||
    document.querySelector('[aria-label*="selected color" i], [data-test*="selected-color" i]');
  if (colorSelected) {
    var c =
      colorSelected.getAttribute("aria-label") ||
      colorSelected.getAttribute("title") ||
      (colorSelected.textContent || "");
    c = c.replace(/\s+/g, " ").trim();
    if (c && c.length <= 40) out.color = c;
  }

  return out;
}

/**
 * @param {number} visibleMax
 * @param {number} jsonLdMaxTotal
 */
function thbBuildTierACapture(visibleMax, jsonLdMaxTotal) {
  var href = "";
  try {
    href = location.href;
  } catch (_e) {
    href = "";
  }
  var canonical = "";
  try {
    var link = document.querySelector('link[rel="canonical"]');
    if (link && link.href) canonical = link.href;
  } catch (_e2) {
    canonical = "";
  }
  var jsonParts = thbCollectJsonLdRawParts(jsonLdMaxTotal);
  var jsonJoined = jsonParts.join("\n---\n").slice(0, jsonLdMaxTotal);
  var body = document.body;
  var vis =
    body && typeof body.innerText === "string"
      ? body.innerText.replace(/\s+/g, " ").trim().slice(0, visibleMax)
      : "";

  return {
    url: href,
    canonicalUrl: canonical || href,
    documentTitle: document.title || "",
    lang: document.documentElement.lang || "",
    meta: {
      ogTitle: thbScrapeOgTitle(),
      ogDescription: (function () {
        var m = document.querySelector('meta[property="og:description"]');
        return m && m.content
          ? String(m.content).replace(/\s+/g, " ").trim()
          : "";
      })(),
      metaDescription: thbScrapeFirstMetaDescription(),
    },
    jsonLdJoined: jsonJoined,
    jsonLdBlockCount: jsonParts.length,
    hydration: thbHydrationBlobs(10000),
    visibleTextSample: vis,
    candidateImages: thbCollectImageCandidatesQuick(12),
    selectedVariants: thbDetectSelectedVariants(),
    collectedAt: new Date().toISOString(),
  };
}

/**
 * @param {{ jsonLdJoined: string, hydration: { key: string, json: string }[] }} tierA
 * @param {{ bodyText?: string }[]} netEntries
 */
function thbTierBNeeded(tierA, netEntries) {
  var j = String(tierA.jsonLdJoined || "");
  var hasStruct = /\b(Product|Offer|LodgingBusiness|Hotel|TouristTrip)\b/i.test(
    j,
  );
  var net = Array.isArray(netEntries) ? netEntries : [];
  if (j.length >= 1200 && hasStruct && net.length >= 2) return false;
  if (j.length >= 900 && hasStruct) return false;
  return true;
}

function thbBuildBoundedHtmlTierB(maxChars) {
  var root =
    document.querySelector("main") ||
    document.querySelector('[role="main"]') ||
    document.querySelector("article") ||
    document.body;
  if (!root) return "";
  var html = root.innerHTML || "";
  html = html.replace(
    /<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi,
    "",
  );
  html = html.replace(/\s+/g, " ").trim();
  return html.slice(0, maxChars);
}

/**
 * @param {{ url: string, documentTitle: string, meta: { ogTitle: string, ogDescription: string, metaDescription: string }, jsonLdJoined: string, visibleTextSample: string, candidateImages: string[] }} tierA
 * @param {{ bodyText?: string }[]} netEntries
 */
function thbBuildOptimisticSnapshot(tierA, netEntries) {
  var pd = thbJsonLdProductHints();
  var og = tierA.meta && tierA.meta.ogTitle ? tierA.meta.ogTitle : "";
  var h1 = thbProminentH1Text();
  var docT = tierA.documentTitle || "";
  var title = thbStripDuplicateSiteTitle(
    pd.name || og || h1 || docT || "Item",
  );

  var desc =
    (pd.description && pd.description.slice(0, 900)) ||
    (tierA.meta && tierA.meta.ogDescription
      ? tierA.meta.ogDescription.slice(0, 900)
      : "") ||
    (tierA.meta && tierA.meta.metaDescription
      ? tierA.meta.metaDescription.slice(0, 900)
      : "");

  var netBlob = "";
  if (Array.isArray(netEntries) && netEntries.length) {
    for (var i = netEntries.length - 1; i >= 0 && !netBlob; i -= 1) {
      var b = netEntries[i] && netEntries[i].bodyText;
      if (typeof b === "string" && b.length > 40) netBlob = b.slice(0, 12000);
    }
  }

  var sight =
    String(tierA.jsonLdJoined || "").slice(0, 14000) +
    "\n" +
    String(tierA.visibleTextSample || "").slice(0, 52000) +
    "\n" +
    netBlob;
  var priceGuess =
    typeof guessPrimaryPriceFromVisibleText === "function"
      ? guessPrimaryPriceFromVisibleText(sight, tierA.url || "")
      : null;

  var tags =
    typeof guessTagsFromPageDump === "function"
      ? guessTagsFromPageDump({
          url: tierA.url,
          pageTitle: title,
          pageText: String(tierA.visibleTextSample || "").slice(0, 12000),
          semanticJsonLdSnippet: String(tierA.jsonLdJoined || "").slice(0, 8000),
        })
      : ["genel"];
  if (!tags || !tags.length) tags = ["genel"];

  var img =
    tierA.candidateImages && tierA.candidateImages.length
      ? tierA.candidateImages[0]
      : "";

  return {
    title: title,
    description: desc || title,
    tags: tags.slice(0, 3),
    priceLabel: priceGuess ? priceGuess.priceLabel : "",
    priceAmount:
      priceGuess && typeof priceGuess.priceAmount === "number"
        ? priceGuess.priceAmount
        : null,
    currency: priceGuess ? priceGuess.currency : "",
    imageUrl: img,
    sourceUrl: tierA.url || "",
  };
}
