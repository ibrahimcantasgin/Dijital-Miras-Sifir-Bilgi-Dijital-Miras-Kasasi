/**
 * Durum modeli (İsterler Tablo 4.1). Adlar veritabanında ve API'de aynen kullanılır.
 * Durum geçişleri yalnızca backend/src/stateMachine.ts üzerinden yapılır.
 */

export const VaultState = {
  TASLAK: 'TASLAK',
  HAZIR: 'HAZIR',
  ONAY_SURECINDE: 'ONAY_SURECINDE',
  TALEBE_ACIK: 'TALEBE_ACIK',
} as const;
export type VaultState = (typeof VaultState)[keyof typeof VaultState];

export const ProcessState = {
  SURUYOR: 'SURUYOR',
  SURE_DOLDU: 'SURE_DOLDU',
  /** Ölüm belgesi onaylandı; kasa 30 gün beklenmeden açıldı */
  BELGEYLE_ACILDI: 'BELGEYLE_ACILDI',
  SAHIP_IPTAL: 'SAHIP_IPTAL',
} as const;
export type ProcessState = (typeof ProcessState)[keyof typeof ProcessState];

/** Kasanın hangi yoldan açıldığı (veya açılacağı) */
export const ProcessTrigger = {
  DOGAL_DONGU: 'DOGAL_DONGU',
  OLUM_BELGESI: 'OLUM_BELGESI',
} as const;
export type ProcessTrigger = (typeof ProcessTrigger)[keyof typeof ProcessTrigger];

/** Ölüm belgesi başvurusu (UC-13, UC-14) */
export const CertificateState = {
  INCELEMEDE: 'INCELEMEDE',
  ONAYLANDI: 'ONAYLANDI',
  REDDEDILDI: 'REDDEDILDI',
  IPTAL: 'IPTAL',
} as const;
export type CertificateState = (typeof CertificateState)[keyof typeof CertificateState];

export const GrantState = {
  YOK: 'YOK',
  AKTIF: 'AKTIF',
  GERI_ALINDI: 'GERI_ALINDI',
} as const;
export type GrantState = (typeof GrantState)[keyof typeof GrantState];

export const ShareState = {
  DAGITIM_BEKLIYOR: 'DAGITIM_BEKLIYOR',
  DAGITILDI: 'DAGITILDI',
  GECERSIZ: 'GECERSIZ',
} as const;
export type ShareState = (typeof ShareState)[keyof typeof ShareState];

export const ClaimState = {
  PARCA_BEKLIYOR: 'PARCA_BEKLIYOR',
  ERISIME_HAZIR: 'ERISIME_HAZIR',
  IPTAL: 'IPTAL',
} as const;
export type ClaimState = (typeof ClaimState)[keyof typeof ClaimState];

export const UserState = {
  DOGRULAMA_BEKLIYOR: 'DOGRULAMA_BEKLIYOR',
  ETKIN: 'ETKIN',
} as const;
export type UserState = (typeof UserState)[keyof typeof UserState];

export const Role = {
  /** Kasa sahibi: parolalı giriş */
  SAHIP: 'SAHIP',
  /** Sistem yöneticisi: parolalı giriş; denetim günlüğü ve ölüm belgesi başvuruları */
  YONETICI: 'YONETICI',
  /** Mirasçı ve güvenilir kişi: OTP ile portal girişi */
  PORTAL: 'PORTAL',
} as const;
export type Role = (typeof Role)[keyof typeof Role];

/** "Açık süreç": SÜRÜYOR, SÜRE DOLDU veya BELGEYLE AÇILDI (liveness_one_open_uq indeksiyle aynı küme) */
export const OPEN_PROCESS_STATES: ProcessState[] = [ProcessState.SURUYOR, ProcessState.SURE_DOLDU, ProcessState.BELGEYLE_ACILDI];
/** Kasanın TALEBE AÇIK olduğu süreç durumları: talep yalnız bu süreçlere bağlanır */
export const CLAIMABLE_PROCESS_STATES: ProcessState[] = [ProcessState.SURE_DOLDU, ProcessState.BELGEYLE_ACILDI];
/** "Açık talep": PARÇA BEKLİYOR veya ERİŞİME HAZIR */
export const OPEN_CLAIM_STATES: ClaimState[] = [ClaimState.PARCA_BEKLIYOR, ClaimState.ERISIME_HAZIR];
/** BR-09: kilitli kasa durumları */
export const LOCKED_VAULT_STATES: VaultState[] = [VaultState.ONAY_SURECINDE, VaultState.TALEBE_ACIK];

/** Ekranda gösterilecek Türkçe durum adları */
export const STATE_LABELS: Record<string, string> = {
  TASLAK: 'TASLAK',
  HAZIR: 'HAZIR',
  ONAY_SURECINDE: 'ONAY SÜRECİNDE',
  TALEBE_ACIK: 'TALEBE AÇIK',
  SURUYOR: 'SÜRÜYOR',
  SURE_DOLDU: 'SÜRE DOLDU',
  BELGEYLE_ACILDI: 'BELGEYLE AÇILDI',
  SAHIP_IPTAL: 'SAHİP TARAFINDAN İPTAL',
  INCELEMEDE: 'İNCELEMEDE',
  ONAYLANDI: 'ONAYLANDI',
  REDDEDILDI: 'REDDEDİLDİ',
  YOK: 'YOK',
  AKTIF: 'AKTİF',
  GERI_ALINDI: 'GERİ ALINDI',
  DAGITIM_BEKLIYOR: 'DAĞITIM BEKLİYOR',
  DAGITILDI: 'DAĞITILDI',
  GECERSIZ: 'GEÇERSİZ',
  PARCA_BEKLIYOR: 'PARÇA BEKLİYOR',
  ERISIME_HAZIR: 'ERİŞİME HAZIR',
  IPTAL: 'İPTAL',
  DOGRULAMA_BEKLIYOR: 'DOĞRULAMA BEKLİYOR',
  ETKIN: 'ETKİN',
};
