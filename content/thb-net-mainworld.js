/**
 * MAIN world: fetch/XHR JSON ring buffer → postMessage to isolated content script.
 * Must stay tiny; no extension APIs.
 */
(function thbNetMainWorldInit() {
  try {
    if (/** @type {any} */ (window).__THB_NET_MAIN_INSTALLED__) return;
    /** @type {any} */ (window).__THB_NET_MAIN_INSTALLED__ = true;

    var RING_MAX = 24;
    var MAX_JSON_CHARS = 36000;
    var ring = [];

    function safeJsonSnippet(obj) {
      try {
        var s = JSON.stringify(obj);
        if (s.length <= MAX_JSON_CHARS) return s;
        return s.slice(0, MAX_JSON_CHARS) + "…";
      } catch (_e) {
        return "";
      }
    }

    function looksProductishJson(str) {
      if (!str || str.length < 24) return false;
      var t = str.slice(0, 12000).toLowerCase();
      return (
        /\b(price|amount|offers?|sku|currency|product|title|name|description|variants|availability|lodging|hotel|checkout|total)\b/.test(
          t,
        ) && /\b("|')(?:price|name|title|description|sku)\b/.test(t)
      );
    }

    function pushRing(entry) {
      ring.push(entry);
      if (ring.length > RING_MAX) ring.shift();
      try {
        window.postMessage(
          {
            source: "THB_NET_MAIN",
            type: "THB_NET_ENTRY",
            entry: entry,
          },
          "*",
        );
      } catch (_e2) {
        /* ignore */
      }
    }

    function maybeCaptureJson(url, method, parsed) {
      if (!parsed || typeof parsed !== "object") return;
      var sn = safeJsonSnippet(parsed);
      if (!sn || !looksProductishJson(sn)) return;
      pushRing({
        kind: "json",
        url: String(url || "").slice(0, 2000),
        method: String(method || "GET").slice(0, 16),
        capturedAt: new Date().toISOString(),
        bodyText: sn,
      });
    }

    var ofetch = window.fetch;
    if (typeof ofetch === "function") {
      window.fetch = function thbWrappedFetch(input, init) {
        /**
         * Tasarım: sayfanın fetch'lerini SADECE gözlemliyoruz. Hiçbir koşulda yeni istek
         * başlatmıyoruz, hata yutmuyoruz, hata mesajı/promise reddi türetmiyoruz.
         * Sayfanın kendi CSP/CORS hataları bizden değil; biz sadece çağrı yığınında pas
         * eden katmanız. Bu yüzden orijinal davranışı bire bir geri döndürüyoruz.
         */
        var reqUrl =
          typeof input === "string"
            ? input
            : input && typeof input.url === "string"
              ? input.url
              : String(input || "");
        var method =
          init && init.method
            ? String(init.method)
            : input &&
                typeof input === "object" &&
                typeof input.method === "string"
              ? input.method
              : "GET";
        var p;
        try {
          p = ofetch.apply(this, arguments);
        } catch (eSync) {
          return Promise.reject(eSync);
        }
        if (!p || typeof p.then !== "function") return p;
        return p.then(
          function (res) {
            try {
              if (!res || typeof res.clone !== "function") return res;
              var ct =
                (res.headers && typeof res.headers.get === "function"
                  ? res.headers.get("content-type")
                  : "") || "";
              if (!/json/i.test(ct)) return res;
              var clone = res.clone();
              clone
                .json()
                .then(function (j) {
                  maybeCaptureJson(reqUrl, method, j);
                })
                .catch(function () {});
            } catch (_e3) {
              /* ignore */
            }
            return res;
          },
          function (errPass) {
            throw errPass;
          },
        );
      };
    }

    var XO = window.XMLHttpRequest;
    if (typeof XO === "function") {
      window.XMLHttpRequest = function ThbXHR() {
        var xhr = new XO();
        var _url = "";
        var _method = "GET";
        try {
          var open = xhr.open;
          xhr.open = function (m, u) {
            try {
              _method = String(m || "GET");
              _url = String(u || "");
            } catch (_eMeta) {
              /* ignore */
            }
            return open.apply(xhr, arguments);
          };
          var send = xhr.send;
          xhr.send = function (_body) {
            try {
              xhr.addEventListener("load", function () {
                try {
                  var ct = xhr.getResponseHeader("content-type") || "";
                  if (!/json/i.test(ct)) return;
                  var t = xhr.responseText;
                  if (!t || t.length > 512 * 1024) return;
                  var j = JSON.parse(t);
                  maybeCaptureJson(_url, _method, j);
                } catch (_e4) {
                  /* ignore */
                }
              });
            } catch (_eAddL) {
              /* ignore */
            }
            return send.apply(xhr, arguments);
          };
        } catch (_eWrap) {
          /* ignore — sayfa orijinal XHR davranışını alır */
        }
        return xhr;
      };
      window.XMLHttpRequest.prototype = XO.prototype;
    }
  } catch (_outer) {
    /* ignore */
  }
})();
