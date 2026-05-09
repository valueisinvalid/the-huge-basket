/**
 * Siteye özel DOM seçici yok: URL + başlık + metin özeti üzerinden sezgisel kategori etiketi.
 * Önemli: schema.org `@type":"Product"` tüm ürün sayfalarında geçer; elektronik etiketiyle eşlenmemeli.
 */

/** @type {Record<string,string>} Türkçe etiket adları — chip metni */
var THB_TAG_LABELS_TR = Object.freeze({
  konaklama: "Konaklama",
  seyahat: "Seyahat",
  tekstil: "Tekstil",
  kisisel_bakim: "Kişisel bakım",
  hobi: "Hobi",
  elektronik: "Elektronik",
  gida: "Gıda & market",
  ev_yasam: "Ev & yaşam",
  genel: "Genel",
});

/** Chip metni — İngilizce arayüz (lib/i18n.js thbChipLabel). */
var THB_TAG_LABELS_EN = Object.freeze({
  konaklama: "Lodging",
  seyahat: "Travel",
  tekstil: "Apparel",
  kisisel_bakim: "Personal care",
  hobi: "Hobbies",
  elektronik: "Electronics",
  gida: "Groceries",
  ev_yasam: "Home & living",
  genel: "General",
});

/** @type {Record<string,string>} */
var THB_TAG_ALIASES = Object.freeze({
  travel: "seyahat",
  flight: "seyahat",
  flights: "seyahat",
  airline: "seyahat",
  hotel: "konaklama",
  accommodation: "konaklama",
  lodging: "konaklama",
  apparel: "tekstil",
  clothing: "tekstil",
  fashion: "tekstil",
  textile: "tekstil",
  beauty: "kisisel_bakim",
  cosmetics: "kisisel_bakim",
  personal_care: "kisisel_bakim",
  hobbies: "hobi",
  hobby: "hobi",
  electronics: "elektronik",
  tech: "elektronik",
  food: "gida",
  grocery: "gida",
  homeware: "ev_yasam",
  home: "ev_yasam",
  general: "genel",
  other: "genel",
});

var THB_TAG_RULES = Object.freeze([
  {
    id: "konaklama",
    patterns: [
      /booking\.com|hotels\.com|\.airbnb\.|trivago|expedia(?:\.com)?\.|\/hotel\/|\/hotels\/|\/holidays?\//i,
      /h10\.cdn|travel-assets|hotel\.reviews/i,
      /\b(?:hostel|hotel|otel|konak(?:lama)?|suite room|bungalow)\b/i,
      /\b(?:per|\/)\s*(?:night|gece)|\b(?:gecelik)|\bkahvaltı\b.*\bdahil\b|\bbreakfast\b|\bcheck-?out\b.*\bcheck-?in\b/i,
      /"(?:LodgingBusiness|Hotel|HotelRoom)"/i,
    ],
  },
  {
    id: "seyahat",
    patterns: [
      /ryanair|easyjet|skyscanner|google\s*flights|\bru\b\.com\/|\bflight\b|uçuş|havayolu|pegasus\b|turkish\s*airlines|(?:^|\/)thy\.com|flypgs\.com/i,
      /lufthansa|wizz|kiwi\.com|opodo\b|trip\.com\/flight|trainline\b|(?:tren|train)\s*bileti|\bferry\b|hertz\b|sixt\b/i,
      /"(?:Flight(?:Reservation)?|TouristTrip|Airline|FlightReservation)"/i,
    ],
  },
  {
    id: "tekstil",
    patterns: [
      /\b(?:lcw\b|lcwaikiki|de\s*facto|defacto\.|koton\.|(?:^|\/)hm\.(?:com|[\w.]+))\b|\bershka|pull.?bear\b/i,
      /\b(?:giyim|elbise|tişört|t-?shirt|jean(?:s)?|denim|gömlek|mont|(?:ceket)|triko)\b|\buniqlo\b|\bzara\b|textile|apparel|footwear\b/i,
      /"(?:WearAction|Wearable|Fashion|FashionProduct)"/i,
    ],
  },
  {
    id: "kisisel_bakim",
    patterns: [
      /\b(?:parfü?m(?:e)?|kozmetik|skincare|şampuan|diş\s*(?:macunu)?|tıraş|gillette|dermo|cilt\b|rutin\b|mak(?:e)?yaj)\b|\bbeauty\b|\bSPA\b(?!\shotel)/i,
    ],
  },
  {
    id: "hobi",
    patterns: [
      /\b(?:oyuncak|lego\b|puzzle\b|gitar\b|kamp\s*|outdoor\b|\bbalık|camping\b|(?:board\s*games?))\b|\bOyuncak\b|\bhobi\b/i,
    ],
  },
  /** Yalnızca güçlü teknoloji sinyalleri — asla generic "Product" JSON-LD kullanılmaz. */
  {
    id: "elektronik",
    patterns: [
      /\b(?:iphone\b|ipad\b|macbook|airpods|galaxy\s*[sz]\d|pixel\b|ssd\b|(?:nvidia|geforce|rtx\b)|playstation|xbox\b|oled\s*tv)\b/i,
      /\blaptop\b|\bnotebook\s*pc\b|\btablet\b(?:\s*pc\b)?|\bkulaklık\b|(?:headphon|mediamarkt|best\s*buy|teknosa|currys)\b/i,
      /\b\d{4,5}\s*(?:mah|mhz|ghz|gb\b|ddr)\b|"ComputerHardware"|"MobilePhone"|"ElectronicsStore"/i,
    ],
  },
  {
    id: "gida",
    patterns: [
      /\b(?:süpermarket|grocery|\bUber\s*Eats|getir|Migros|Carrefour|whole\sfoods)\b|\byemek\s*(?:sepet|teslim)/i,
    ],
  },
  {
    id: "ev_yasam",
    patterns: [
      /\bIKEA\b|mobilya|furniture|nevresim|(?:mutfak|kitchen)\s*gere/i,
    ],
  },
]);

/** Giyim / mağaza: elektronik yalnızca üstteki “sert” anahtarlarla kalsın. */
function thbApparelSignals(packLc) {
  return /\b(?:lcw\b|lcwaikiki|koton\b|(?:^|[/?&])hm\.|\bt-?shirt|tişört|gömlek|elbise|beden\b|sizes?\b|rakamlı\s+giyim|\bSKU\b|ürün\s+kodu|sepet|add\s*to\s*cart|add\s+to\s+bag)/i.test(
    packLc,
  );
}

function thbStrongElectronicsSignals(packLc) {
  return /\b(?:iphone\b|ipad\b|macbook|airpods|laptop\b|\btablet\b\s*pc|galaxy\s*[sz]|oled\s*tv|playstation|xbox\b|ssd\b|\brtx\b\s*\d|nvidia|mediamarkt\b|electronics\s*&?\s*(?:store|department))\b/i.test(
    packLc,
  );
}

/** @returns {string} */
function thbNormalizeTagToken(raw) {
  const base = String(raw || "")
    .trim()
    .toLowerCase()
    .replace(/[\s\-]+/g, "_");
  if (THB_TAG_LABELS_TR[base]) return base;
  if (THB_TAG_ALIASES[base]) return THB_TAG_ALIASES[base];
  return "";
}

/** @typedef {{ url?: string, pageTitle?: string, pageText?: string, semanticJsonLdSnippet?: string }} PageSignals */

/**
 * @param {PageSignals} snapshot
 * @returns {string[]}
 */
function guessTagsFromPageDump(snapshot) {
  const pack = `${String(snapshot.url || "")}\n${String(
    snapshot.pageTitle || "",
  )}\n${String(snapshot.pageText || "").slice(0, 8000)}\n${String(
    snapshot.semanticJsonLdSnippet || "",
  ).slice(0, 5000)}`;
  const packLc = pack.toLowerCase();
  const hay = packLc;
  /** @type {string[]} */
  const out = [];
  for (let i = 0; i < THB_TAG_RULES.length; i += 1) {
    const rule = THB_TAG_RULES[i];
    let hit = false;
    for (let j = 0; j < rule.patterns.length; j += 1) {
      if (rule.patterns[j].test(hay)) {
        hit = true;
        break;
      }
    }
    if (hit) out.push(rule.id);
    if (out.length >= 3) break;
  }

  /** “Product” sayfalarında elektronik hayalet etiketini at. */
  if (out.includes("elektronik")) {
    if (thbApparelSignals(packLc) && !thbStrongElectronicsSignals(packLc)) {
      const f = out.filter((id) => id !== "elektronik");
      out.length = 0;
      for (let k = 0; k < f.length; k += 1) out.push(f[k]);
    }
  }

  /** Hobi + “instrument” kelimesi moda sayfalarında görünebilir; tekstil baskınsa hobi at. */
  if (out.includes("hobi") && out.includes("tekstil") && !/\b(?:lego|puzzle|oyuncak|puan)\b/i.test(hay)) {
    const f2 = out.filter((id) => id !== "hobi");
    out.length = 0;
    for (let k = 0; k < f2.length; k += 1) out.push(f2[k]);
  }

  return out;
}

/** Kategori donut dilimleri — popup ve tam sepet sayfası (canvas). */
var THB_DONUT_COLORS = Object.freeze([
  "#2563eb",
  "#0d9488",
  "#7c3aed",
  "#d97706",
  "#e11d48",
  "#64748b",
  "#0891b2",
]);
