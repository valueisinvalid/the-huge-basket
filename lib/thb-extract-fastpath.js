/**
 * High-confidence extraction from Tier A JSON-LD (no LLM).
 * importScripts order: after category-tags.js for thbNormalizeTagToken if needed.
 */

/**
 * @param {unknown} node
 * @param {(o: Record<string, unknown>) => void} visit
 */
function thbWalkJsonUnknown(node, visit) {
  if (!node) return;
  if (Array.isArray(node)) {
    for (var i = 0; i < node.length; i += 1) thbWalkJsonUnknown(node[i], visit);
    return;
  }
  if (typeof node !== "object" || node === null) return;
  visit(/** @type {Record<string, unknown>} */ (node));
  var keys = Object.keys(node);
  for (var k = 0; k < keys.length; k += 1)
    thbWalkJsonUnknown(node[keys[k]], visit);
}

/**
 * @param {string} jsonLdJoined
 * @param {string} pageUrl
 */
function thbFastPathFromJsonLdJoined(jsonLdJoined, pageUrl) {
  var out = {
    hit: false,
    title: "",
    description: "",
    priceLabel: "",
    priceAmount: NaN,
    currency: "",
    tagToken: "",
    confidence: {
      title: 0,
      description: 0,
      price: 0,
      tag: 0,
    },
  };

  var chunks = String(jsonLdJoined || "").split("\n---\n");
  /** @type {unknown[]} */
  var roots = [];
  for (var cj = 0; cj < chunks.length; cj += 1) {
    try {
      roots.push(JSON.parse(chunks[cj]));
    } catch (_e2) {
      /* skip invalid segment */
    }
  }
  if (!roots.length) return out;

  var bestOfferAmt = NaN;
  var bestOfferCur = "";
  var bestOfferLabel = "";

  for (var ri = 0; ri < roots.length; ri += 1) {
    var root = roots[ri];
    thbWalkJsonUnknown(root, function (o) {
    var typ = o["@type"];
    var types = Array.isArray(typ) ? typ : typ != null ? [typ] : [];
    var tl = types.map(function (x) {
      return String(x).toLowerCase();
    });

    if (
      tl.some(function (t) {
        return (
          t === "product" ||
          t === "lodgingbusiness" ||
          t === "hotel" ||
          t === "touristtrip" ||
          t === "event" ||
          t === "service"
        );
      })
    ) {
      if (typeof o.name === "string" && o.name.trim() && !out.title) {
        out.title = o.name.trim();
        out.confidence.title = 0.93;
      }
      if (
        typeof o.description === "string" &&
        o.description.trim() &&
        !out.description
      ) {
        out.description = String(o.description)
          .replace(/\s+/g, " ")
          .trim()
          .slice(0, 920);
        out.confidence.description = 0.86;
      }
      if (tl.indexOf("lodgingbusiness") !== -1 || tl.indexOf("hotel") !== -1) {
        out.tagToken = "konaklama";
        out.confidence.tag = 0.78;
      } else if (tl.indexOf("touristtrip") !== -1) {
        out.tagToken = "seyahat";
        out.confidence.tag = 0.78;
      }
    }

    var offers = o.offers || o.offer;
    if (offers) {
      var arr = Array.isArray(offers) ? offers : [offers];
      for (var ai = 0; ai < arr.length; ai += 1) {
        var of = arr[ai];
        if (!of || typeof of !== "object") continue;
        var price =
          /** @type {any} */ (of).price ||
          /** @type {any} */ (of).lowPrice ||
          /** @type {any} */ (of).highPrice;
        var cur = String(
          /** @type {any} */ (of).priceCurrency ||
            /** @type {any} */ (of).pricecurrency ||
            "",
        ).trim();
        var amt = typeof price === "number" ? price : parseFloat(String(price));
        if (Number.isFinite(amt) && amt > 0 && cur.length === 3) {
          if (!Number.isFinite(bestOfferAmt) || amt > bestOfferAmt) {
            bestOfferAmt = amt;
            bestOfferCur = cur.toUpperCase();
            bestOfferLabel = String(price) + " " + bestOfferCur;
          }
        }
      }
    }
  });
  }

  if (Number.isFinite(bestOfferAmt) && bestOfferCur) {
    out.priceAmount = Math.round(bestOfferAmt * 100) / 100;
    out.currency = bestOfferCur;
    out.priceLabel = bestOfferLabel;
    out.confidence.price = 0.9;
  }

  if (out.title) out.hit = true;
  if (!out.tagToken) {
    out.tagToken = "";
    out.confidence.tag = 0;
  }

  return out;
}

/**
 * @param {{ tierA?: { jsonLdJoined?: string, url?: string }, networkCandidates?: { bodyText?: string }[] }} capture
 */
function thbFastPathFromCapture(capture) {
  var tierA = capture && capture.tierA ? capture.tierA : {};
  var url = typeof tierA.url === "string" ? tierA.url : "";
  var fp = thbFastPathFromJsonLdJoined(
    String(tierA.jsonLdJoined || ""),
    url,
  );

  if (!fp.hit || !fp.title) {
    var nets = Array.isArray(capture.networkCandidates)
      ? capture.networkCandidates
      : [];
    for (var i = nets.length - 1; i >= 0 && !fp.title; i -= 1) {
      var txt = nets[i] && nets[i].bodyText;
      if (typeof txt !== "string" || txt.length < 20) continue;
      try {
        var j = JSON.parse(txt);
        var sub = thbFastPathFromJsonLdJoined(txt, url);
        if (sub.title) {
          fp = sub;
          break;
        }
        if (j && typeof j === "object") {
          var name =
            /** @type {any} */ (j).name ||
            /** @type {any} */ (j).title ||
            (/** @type {any} */ (j).product &&
              /** @type {any} */ (j).product.name);
          if (typeof name === "string" && name.trim()) {
            fp.title = name.trim();
            fp.confidence.title = 0.72;
            fp.hit = true;
            var p =
              /** @type {any} */ (j).price ||
              /** @type {any} */ (j).amount;
            var c = String(/** @type {any} */ (j).currency || "").trim();
            if (typeof p === "number" && c.length === 3) {
              fp.priceAmount = p;
              fp.currency = c.toUpperCase();
              fp.priceLabel = String(p) + " " + fp.currency;
              fp.confidence.price = 0.68;
            }
            break;
          }
        }
      } catch (_e) {
        continue;
      }
    }
  }

  return fp;
}

/**
 * @param {ReturnType<typeof thbFastPathFromCapture>} fp
 */
function thbFastPathCompleteEnough(fp, minTitle, minPrice) {
  if (!fp || !fp.hit) return false;
  if (!fp.title || fp.title.length < minTitle) return false;
  if (minPrice && (!Number.isFinite(fp.priceAmount) || !fp.currency))
    return false;
  return true;
}
