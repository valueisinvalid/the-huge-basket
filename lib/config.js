/**
 * Merkezi eklenti yapılandırması (background service worker içinde importScripts ile yüklenir).
 * Popup ve content script doğrudan bu dosyayı kullanamaz; gerekli sabitleri kendi dosyalarında
 * minimal şekilde tekrar etmek yerine API adresini chrome.storage ile paylaşmak ileride genişletilebilir.
 * Bu iskelette background tek kaynak olarak API çağrılarını yönetir.
 */
/** global: importScripts ile yüklenince service worker kapsamında kök nesne oluşur */
var THB_CONFIG = Object.freeze({
  /**
   * true: yerel mock (LLM çağrısı yok). false: `API_BASE_URL` üzerinde canlı backend
   * (ör. `server/server.mjs` — Google Gemini ile /v1/basket/items/from-page).
   */
  USE_MOCK_API: false,
  /**
   * Canlı modda kullanılır. Yerel LLM API: repo kökünde `npm install` + `npm start` (server/).
   * Üretimde HTTPS + gerçek auth zorunludur.
   */
  API_BASE_URL: "http://127.0.0.1:3847",
  ENDPOINTS: Object.freeze({
    /** POST { email, password } → Beklenen: { token: string } */
    LOGIN: "/v1/auth/login",
    /** POST: url, pageText, semanticJsonLdSnippet, pageDescription, candidateImages, optional tierBHtml (bounded HTML) + Bearer */
    ADD_FROM_PAGE: "/v1/basket/items/from-page",
  }),
  /** innerText ile gelen gövdenin kesileceği üst karakter (LLM/token maliyeti ve istek boyutu için) */
  MAX_PAGE_TEXT_CHARS: 60000,
  /** Kullanıcı ayarlamazsa kullanılan varsayılan sepet öğesi limiti */
  DEFAULT_BASKET_LIMIT: 50,
  /** Her sayfadan toplanacak en fazla aday görsel URL sayısı */
  MAX_IMAGE_CANDIDATES: 12,
});
