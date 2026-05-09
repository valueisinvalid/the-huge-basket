/**
 * Huge Basket UI metinleri (TR / EN). Popup ve tam sepet sayfası dahil.
 * `AUTO`: tarayıcı dili İngilizce ailesindeyse en, değilse tr.
 */

/** @typedef {"tr"|"en"} ThbUiLang */

/** @type {readonly string[]} */
var THB_I18N_STORAGE_KEYS = Object.freeze([
  "thb_uiLocale",
  "thb_translateProducts",
]);

/**
 * Storage değeri: 'auto' | 'tr' | 'en'.
 * @param {unknown} pref
 * @returns {ThbUiLang}
 */
function thbNormalizeUiLocale(pref) {
  const p = pref === "auto" || pref === undefined || pref === null ? "auto" : String(pref).trim().toLowerCase();
  if (p === "en") return "en";
  if (p === "tr") return "tr";
  const nav =
    typeof navigator !== "undefined" &&
    typeof navigator.language === "string"
      ? navigator.language.toLowerCase()
      : "";
  if (nav.startsWith("en")) return "en";
  return "tr";
}

/** @param {unknown} pref */
async function thbLoadUiLangPref(pref) {
  if (pref !== undefined && pref !== null && pref !== "") {
    return thbNormalizeUiLocale(pref);
  }
  /** @type {any} */
  const hit = await chrome.storage.local.get(["thb_uiLocale"]);
  return thbNormalizeUiLocale(hit.thb_uiLocale);
}

/** @returns {Promise<ThbUiLang>} */
async function thbResolveUiLang() {
  try {
    return await thbLoadUiLangPref(undefined);
  } catch {
    return "tr";
  }
}

/** @typedef {Record<string, string>} MsgMap */

/** @type {{ tr: MsgMap, en: MsgMap }} */
var THB_MESSAGES = Object.freeze({
  tr: Object.freeze({
    tagline_app: "Alışveriş ve seyahati tek düzenli bir sepette toplayın.",

    settings_summary: "Ayarlar",

    caption_auto_capture: "Otomatik yakala",

    caption_auto_capture_body:
      'Mağazanın «sepete ekle», «siparişi tamamla» vb. uyumlu tıklamalarında yakalayıcı tetiklensin (metin tabanlı; site seçici yok).',

    logout: "Çıkış",

    login_heading: "Giriş",

    email: "E-posta",

    password: "Şifre",

    login_submit: "Giriş yap",

    login_hint_demo:
      "Demo: lib/config.js içinde USE_MOCK_API true kalsın; herhangi bir e-posta/şifre yeterli. Gerçek API için USE_MOCK_API false yapıp API_BASE_URL ayarlayın.",

    login_ok: "Giriş başarılı.",

    login_fail: "Giriş başarısız.",

    conn_error: "Bağlantı hatası.",

    dash_title: "Sepet",

    label_basket: "Sepet",

    label_currency: "Para birimi",

    label_ui_lang: "Arayüz dili",

    label_translate_products:

      "Ürün başlık ve özetleri arayüz diline çevir (ücretsiz servis limiti olabilir).",

    option_lang_auto: "Otomatik (tarayıcıya göre)",

    option_lang_tr: "Türkçe",

    option_lang_en: "English",

    session_fill: "Doluluk",

    session_open: "Oturum açık",

    totals_heading: "Toplamlar (tahmini)",

    no_resolvable_price:
      "Çözülebilir fiyat yok (eski kalemlerde alan olmayabilir).",

    open_full_page: "Tüm liste — sekme",

    chart_category_title: "Kategoriye göre (tahmini, seçilen para birimi)",

    chart_need_fx_or_price: "Grafik için kur ve çevrilebilir fiyat gerekiyor.",

    recent_heading: "Son eklenenler",

    recent_empty: "Henüz kalem yok.",

    product_fallback: "Öğe",

    page_open: "Sayfa",

    remove_aria: "Kaldır",

    new_basket_prompt: 'Yeni sepet adı (ör. yaz tatili)',
    fx_rates_missing: "Döviz kurları alınamadı; yerel tutarlar geçerlidir.",

    fx_no_convert_items:
      "Seçilen para birimine dönüşebilen kalem yok.",

    fx_approx_total: "Birleşik tahmini toplam",

    fx_via: "Kaynak",

    fx_skipped_line: "{{n}} kalem kura dahil edilmedi.",

    fx_module_missing:
      'Döviz özeti kullanılamıyor — uzantı paketinde fx eksik olabilir.',

    fx_rates_none:
      'Döviz kurları şu anda alınmadı; yalnızca yerel birim satırları geçerlidir.',

    fx_convert_none_roll:
      "Seçilen para birimine dönüşebilir fiyatlı kalem yok.",

    mixed_ecb_detail: "≈ Yaklaşık birleşik toplam ({{cur}}, ECB {{date}}): {{amt}}",

    fx_foot_ecb_hint: 'Frankfurter / ECB • yalnızca bakış için.',

    rates_service_soft: 'Kur servisi geçici olarak yanıt vermedi.',

    mock_suffix: "(tahmini)",

    new_basket_plus: "+",

    sw_item_added: "Ürün sepete alındı.",

    sw_login_required_sep:
      'Sepete eklemek için eklenti penceresinden giriş yapın.',

    sw_basket_full: "Bu sepet {{limit}} kalem ile dolu. Yer açın veya başka sepet seçin.",

    cs_add_to_basket: "Sepete ekle",

    cs_toast_need_reload:
      'Eklenti yanıt vermedi. Yeniden yükleyip tekrar deneyin.',

    cs_toast_unknown: "İşlem tamamlanamadı. Tekrar deneyin.",

    cs_toast_conn: "Bağlantı sorunu.",

    cs_reload_ext: "(Uzantıyı yeniden yükleyin.)",

    cs_tooltip_auto: "Huge Basket ile bu sayfadaki seçimi yakalayın",
  }),

  en: Object.freeze({
    tagline_app: "Keep shopping and travel in one orderly basket.",

    settings_summary: "Settings",

    caption_auto_capture: "Auto‑capture",

    caption_auto_capture_body:
      'When the store fires a compatible action (like “Add to basket” / “Complete purchase”), Huge Basket reacts using link text—not fixed CSS selectors.',

    logout: "Sign out",

    login_heading: "Sign in",

    email: "Email",

    password: "Password",

    login_submit: "Sign in",

    login_hint_demo:
      'Demo: leave USE_MOCK_API true in lib/config.js; any email/password works. Set USE_MOCK_API false and your API_BASE_URL for production.',

    login_ok: "Signed in successfully.",

    login_fail: "Sign‑in failed.",

    conn_error: "Connection error.",

    dash_title: "Basket",

    label_basket: "Basket",

    label_currency: "Currency",

    label_ui_lang: "Interface language",

    label_translate_products:
      'Translate captured titles/summaries to the interface language (free API limits may apply).',

    option_lang_auto: "Automatic",

    option_lang_tr: "Türkçe",

    option_lang_en: "English",

    session_fill: "Fill level",

    session_open: "Signed in",

    totals_heading: "Totals (estimated)",

    no_resolvable_price:
      'No convertible prices (legacy items might lack fields).',

    open_full_page: "Full list — new tab",

    chart_category_title: "By category (est., preferred currency)",

    chart_need_fx_or_price: "Chart needs FX rates and convertible prices.",

    recent_heading: "Recently added",

    recent_empty: "No items yet.",

    product_fallback: "Item",

    page_open: "Page",

    remove_aria: "Remove",

    new_basket_prompt: "New basket name (e.g. summer trip)",

    fx_rates_missing: 'Could not load FX; local currency lines still apply.',

    fx_no_convert_items: 'Nothing could convert into the chosen currency.',

    fx_approx_total: "Combined estimated total",

    fx_via: "Source",

    fx_skipped_line: "{{n}} items were omitted from FX conversion.",

    fx_module_missing:
      "FX rollup unavailable—the extension package may not include rates.",

    fx_rates_none:
      "Rates were not fetched; only per‑currency totals above apply.",

    fx_convert_none_roll:
      'No line items converted into the currency you picked.',

    mixed_ecb_detail:
      '≈ Estimated basket total ({{cur}}, ECB {{date}}): {{amt}}',

    fx_foot_ecb_hint:
      "Frankfurter / ECB — informational only.",

    rates_service_soft: "The FX service didn’t reply just now.",

    mock_suffix: "(est.)",

    new_basket_plus: "+",

    sw_item_added: "Item saved to your basket.",

    sw_login_required_sep:
      "Please sign in via the Huge Basket toolbar popup.",

    sw_basket_full:
      'This basket is full ({{limit}} items). Make room or pick another.',

    cs_add_to_basket: "Add to basket",

    cs_toast_need_reload:
      'No response—reload the extension and try again.',

    cs_toast_unknown: 'Could not finish. Please try again.',

    cs_toast_conn: "Connection issue.",

    cs_reload_ext: "(Reload the extension.)",

    cs_tooltip_auto: "Remember this listing to Huge Basket",
  }),
});

/**
 * Yer tutuculu metin (`{{limit}}`).
 * @param {string} template @param {Record<string,string|number>} vars */
function thbTpl(template, vars) {
  let s = String(template || "");
  const v = vars || {};
  const keys = Object.keys(v);
  for (let i = 0; i < keys.length; i += 1) {
    const k = keys[i];
    s = s.split("{{" + k + "}}").join(String(v[k]));
  }
  return s;
}

/** @param {ThbUiLang} lang @param {string} key */
function thbT(lang, key) {
  const L = lang === "en" ? "en" : "tr";
  const m =
    /** @type {MsgMap} */ (/** @type {unknown}*/ (/** @type {any}*/ (THB_MESSAGES)[L]));
  const v = m[key];
  if (typeof v === "string" && v !== "") return v;
  const fb = THB_MESSAGES.tr[key];
  return typeof fb === "string" ? fb : key;
}

/**
 * Chip etiketleri (category-tags.js yüklendiğinden emin olun).
 * @param {ThbUiLang} lang
 * @param {string} id
 */
function thbChipLabel(lang, id) {
  const tid = typeof id === "string" ? id.trim() || "genel" : "genel";
  if (lang === "en" && typeof THB_TAG_LABELS_EN !== "undefined") {
    return /** @type {Record<string,string>}*/ /** @type {any}*/ (THB_TAG_LABELS_EN)[tid] ||
      tid;
  }
  if (typeof THB_TAG_LABELS_TR !== "undefined") {
    return /** @type {Record<string,string>}*/ /** @type {any}*/ (THB_TAG_LABELS_TR)[tid] ||
      tid;
  }
  return tid;
}

/** Intl locale string */
/** @param {ThbUiLang} lang */
function thbIntlLocale(lang) {
  return lang === "en" ? "en-GB" : "tr-TR";
}
