/**
 * Merkezi eklenti yapılandırması (background service worker içinde importScripts ile yüklenir).
 * Popup ve content script doğrudan bu dosyayı kullanamaz; gerekli sabitleri kendi dosyalarında
 * minimal şekilde tekrar etmek yerine API adresini chrome.storage ile paylaşmak ileride genişletilebilir.
 * Bu iskelette background tek kaynak olarak API çağrılarını yönetir.
 */
/** global: importScripts ile yüklenince service worker kapsamında kök nesne oluşur */
var THB_CONFIG = Object.freeze({
  /**
   * Backend’iniz yokken eklenti yine çalışsın diye kullanılan yerel demo modu.
   * Kendi REST API’nizi yazdığınızda bunu false yapın ve API_BASE_URL’i gerçek adrese çevirin.
   */
  USE_MOCK_API: true,
  /** USE_MOCK_API false iken kullanılır. Üretimde mutlaka HTTPS. */
  API_BASE_URL: "https://api.example.com",
  ENDPOINTS: Object.freeze({
    /** POST { email, password } → Beklenen: { token: string } */
    LOGIN: "/v1/auth/login",
    /** POST { url, pageText, candidateImages, collectedAt } + Authorization Bearer */
    ADD_FROM_PAGE: "/v1/basket/items/from-page",
  }),
  /** innerText ile gelen gövdenin kesileceği üst karakter (LLM/token maliyeti ve istek boyutu için) */
  MAX_PAGE_TEXT_CHARS: 60000,
  /** Kullanıcı ayarlamazsa kullanılan varsayılan sepet öğesi limiti */
  DEFAULT_BASKET_LIMIT: 50,
  /** Her sayfadan toplanacak en fazla aday görsel URL sayısı */
  MAX_IMAGE_CANDIDATES: 12,
});
