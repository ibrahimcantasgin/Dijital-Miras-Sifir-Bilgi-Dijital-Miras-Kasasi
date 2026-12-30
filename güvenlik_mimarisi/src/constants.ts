/**
 * Ortak sabitler. Kaynakları: İsterler raporu (BR-xx, FR-x.x.x) ve
 * Yazılım Geliştirme Planı'ndaki BK kararları (BK-03, BK-08).
 */

/** BR-03 / BK-03: 2 ≤ K ≤ N ≤ 10 */
export const K_MIN = 2;
export const N_MAX = 10;

/** Yaşam sayacı (gün). Herkes için sabittir; sahibin her girişinde baştan başlar. */
export const LIVENESS_DAYS = 365;
/** Sayaçta bu kadar gün kalınca sahibe uyarı gider: son 28 günde haftada bir, son 5 günde her gün. */
export const REMINDER_DAYS = [28, 21, 14, 7, 5, 4, 3, 2, 1] as const;
/** Sunucu uzun süre kapalı kalıp hiç uyarı gönderemediyse kasa, ilk uyarıdan en az bu kadar saat sonra açılır. */
export const MIN_WARNING_HOURS = 24;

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

/** Dİ-6.1.6: güncel aydınlatma metni sürümü. Metin değişirse artırılır; herkes sonraki girişte metni yeniden okur. */
export const PRIVACY_NOTICE_VERSION = 4;

/** UC-13: ölüm belgesi PDF sınırı (bayt) ve karardan/iptalden sonra saklama süresi (gün) */
export const MAX_CERT_BYTES = 5 * 1024 * 1024;
export const CERT_RETENTION_DAYS = 30;
/**
 * GEÇİCİ (deneme ve tanıtım için): true iken ölüm belgesi olarak PDF dışındaki dosyalar da kabul edilir. false yapılınca
 * yalnız PDF kabul edilir. NODE_ENV=production iken bu ayara bakılmaz, sunucu her zaman yalnız PDF alır.
 */
export const ACCEPT_ANY_CERT_FILE: boolean = true;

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

/**
 * Ad soyad: harf, boşluk, nokta, kesme ve tire. Ad e-postalarda gösterildiği için bağlantı veya biçim işareti
 * oluşturabilecek karakterler kabul edilmez.
 */
export function normalizeFullName(name: string): string {
  return name.normalize('NFC').trim().replace(/\s+/g, ' ');
}
export function isValidFullName(name: string): boolean {
  return name.length >= 2 && name.length <= 100 && /^\p{L}[\p{L}\p{M}'’. -]*$/u.test(name);
}
/** Telefon: rakam, boşluk, +, parantez ve tire; 7–20 karakter */
export function isValidPhone(phone: string): boolean {
  return /^\+?[0-9() -]{7,20}$/.test(phone) && phone.replace(/\D/g, '').length >= 7;
}
/** Barkod: harf, rakam ve tire */
export function isValidBarcode(code: string): boolean {
  return /^[A-Za-z0-9-]{6,40}$/.test(code);
}
/** Türkiye saatine göre bugünün tarihi (YYYY-AA-GG) */
export function todayTr(now: Date): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Istanbul', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}
/** Gerçek bir takvim günü ve gelecekte değil. Biçim YYYY-AA-GG; metin karşılaştırması tarih sırasını korur. */
export function isPastOrTodayDate(d: string, now: Date): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d) || d < '1900-01-01') return false;
  const p = new Date(`${d}T00:00:00Z`);
  return !Number.isNaN(p.getTime()) && p.toISOString().slice(0, 10) === d && d <= todayTr(now);
}

/** Kasa kısa kimliği: UUID'nin ilk 8 onaltılık karakteri, büyük harf. Parça kartında görünür (FR-4.4.6). */
export function vaultShortId(vaultId: string): string {
  return vaultId.replace(/-/g, '').slice(0, 8).toUpperCase();
}

const DAY = 24 * 3600 * 1000;

/** Sayaçta kalan gün (yukarı yuvarlanır). Sayaç duruyorsa durduğu andaki değer; süre dolduysa 0. */
export function livenessDaysLeft(lastProofAt: Date, pausedAt: Date | null, now: Date): number {
  const at = pausedAt ?? now;
  return Math.max(0, Math.ceil((lastProofAt.getTime() + LIVENESS_DAYS * DAY - at.getTime()) / DAY));
}

/**
 * Bu kadar gün kala gönderilmesi gereken uyarının kademesi. Tarama bir süre çalışmadıysa kaçan kademeler
 * art arda gönderilmez; yalnız güncel kademe gider. Uyarı dönemi başlamadıysa veya süre dolduysa null.
 */
export function reminderStage(daysLeft: number): number | null {
  if (daysLeft <= 0) return null;
  const due = REMINDER_DAYS.filter((d) => daysLeft <= d);
  return due.length ? Math.min(...due) : null;
}
