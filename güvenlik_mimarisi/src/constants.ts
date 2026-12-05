/**
 * Ortak sabitler. Kaynakları: İsterler raporu (BR-xx, FR-x.x.x) ve
 * Yazılım Geliştirme Planı'ndaki BK kararları (BK-03, BK-08).
 */

/** BR-03 / BK-03: 2 ≤ K ≤ N ≤ 10 */
export const K_MIN = 2;
export const N_MAX = 10;

/** BR-05 / FR-4.6.1: yaşam kanıtı aralığı seçenekleri (gün) ve varsayılan (BK-03) */
export const INTERVAL_OPTIONS = [30, 60, 90, 180] as const;
export const DEFAULT_INTERVAL_DAYS = 90;

/** BR-05: kademeli hatırlatma günleri; 0. gün ilk hatırlatmadır */
export const STAGE_DAYS = [0, 7, 14, 21, 28] as const;
/** FR-4.5.10: onay süresi */
export const PROCESS_DAYS = 30;

/** FR-4.7.1: OTP süresi ve uzunluğu */
export const OTP_TTL_MINUTES = 10;
export const OTP_LENGTH = 6;

/** FR-4.1.2: ana parola en az 12 karakter */
export const PASSWORD_MIN_LENGTH = 12;

/** FR-4.1.5 / NFR-5.2.2: 15 dakikada 5 başarısız deneme sınırı */
export const ATTEMPT_WINDOW_MINUTES = 15;
export const ATTEMPT_MAX = 5;

/** NFR-5.2.1: oturum hareketsizlik süreleri (dakika) */
export const SESSION_IDLE_MINUTES = { SAHIP: 30, YONETICI: 30, PORTAL: 15 } as const;

/** FR-4.2.4 / BK-08: varlık boyut sınırı (düz içerik, bayt) */
export const MAX_ASSET_BYTES = 1024 * 1024;

/** FR-4.10 / UC-12: sayfa başına denetim kaydı */
export const AUDIT_PAGE_SIZE = 50;

/** NFR-5.3.3: geçici SMTP hatasında yeniden deneme gecikmeleri (dakika) */
export const SMTP_RETRY_MINUTES = [5, 15, 60] as const;

/** Dİ-6.1.6: güncel aydınlatma metni sürümü */
export const CONSENT_VERSION = 1;

/** Varlık türleri (Şekil 3.1) */
export const ASSET_TYPES = ['HESAP', 'KRIPTO', 'BELGE', 'NOT'] as const;
export type AssetType = (typeof ASSET_TYPES)[number];

/**
 * Dİ-6.1.11: e-postalar yerel ayardan bağımsız küçük harfe çevrilir.
 * String.prototype.toLowerCase Türkçe I/ı dönüşümü uygulamaz ("I" → "i").
 */
export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

/** BR-03 / FR-4.4.1 */
export function isValidThreshold(k: number, n: number): boolean {
  return Number.isInteger(k) && Number.isInteger(n) && k >= K_MIN && k <= n && n <= N_MAX;
}

/** Kasa kısa kimliği: UUID'nin ilk 8 onaltılık karakteri, büyük harf. Parça kartında görünür (FR-4.4.6). */
export function vaultShortId(vaultId: string): string {
  return vaultId.replace(/-/g, '').slice(0, 8).toUpperCase();
}
