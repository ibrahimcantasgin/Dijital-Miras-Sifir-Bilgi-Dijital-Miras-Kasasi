/**
 * REST API veri sözleşmesi (openapi.yaml ile birebir aynıdır).
 * Tüm ikili/şifreli alanlar Base64 metin olarak taşınır (Tablo 3.2).
 * Sunucu hiçbir alanda düz içerik, parola, kasa anahtarı veya parça değeri görmez (Tablo 2.3).
 */
import type { CertificateState, ClaimState, GrantState, ProcessState, ProcessTrigger, Role, ShareState, VaultState } from './states.js';
import type { AuditEvent, AuditResult } from './events.js';

export type B64 = string;
export type IsoDate = string;

// ---------- Hesap ve oturum (UC-01) ----------
export interface RegisterRequest {
  email: string;
  /** Tarayıcıda ana paroladan türetilen giriş doğrulayıcısı; ana parola sunucuya gitmez (FR-4.1.3) */
  authVerifier: B64;
  /** Ölüm belgesindeki kimlikle karşılaştırma için; sunucuda düz saklanır */
  fullName: string;
  /** YYYY-AA-GG */
  birthDate: string;
  /** İsteğe bağlı: ölüm belgesi incelenirken yöneticinin ulaşabilmesi için */
  phone?: string | null;
  /** “Okudum, anladım” işaretlenen aydınlatma metni sürümü. Açık rıza değildir. */
  noticeVersion: number;
  noticeRead: true;
}
export interface LoginRequest {
  email: string;
  authVerifier: B64;
}
export interface ReauthRequest {
  authVerifier: B64;
}
export interface OtpRequest {
  email: string;
}
export interface OtpVerifyRequest {
  email: string;
  code: string;
}
export interface MeResponse {
  role: Role;
  email: string;
  userId: string | null;
  /** Güncel aydınlatma metni henüz okunmadı; okunana kadar diğer uçlar 403 döner */
  noticeRequired: boolean;
  /** Eski sahip hesabında ad soyad veya doğum tarihi yok; aydınlatma ekranında istenir */
  profileRequired: boolean;
  /** Yalnız sahip: kayıtlı telefon */
  phone: string | null;
  isHeir: boolean;
  isTrustee: boolean;
}
export interface ReadNoticeRequest {
  version: number;
  read: true;
  /** profileRequired ise zorunlu */
  fullName?: string;
  birthDate?: string;
}
export interface PhoneRequest {
  phone: string | null;
}
export interface OkResponse {
  ok: true;
}

// ---------- Kasa ve varlık (UC-02, UC-03) ----------
export interface CreateVaultRequest {
  /** Kasa adı, kasa anahtarıyla şifreli (iv||şifreli metin) */
  nameEnc: B64;
  /** Kasa anahtarı, ana paroladan türetilen KEK ile sarmalanmış (FR-4.2.1) */
  wrappedKey: B64;
  /** Kasa anahtarı, sistemin açılış anahtarıyla şifreli: ölüm belgesi onaylanınca mirasçıya doğrudan açılır */
  releaseKey: B64;
}
export interface ReleaseKeyResponse {
  /** RSA-OAEP 3072 açık anahtar, SPKI */
  publicKey: B64;
}
export interface VaultReleaseKeyRequest {
  keyVersion: number;
  releaseKey: B64;
}
export interface VaultSummary {
  id: string;
  shortId: string;
  nameEnc: B64;
  wrappedKey: B64;
  state: VaultState;
  keyVersion: number;
  k: number | null;
  n: number | null;
  assetCount: number;
  activeHeirCount: number;
  deliveredShareCount: number;
  /** Belge yolu için kasa anahtarı kopyası var; yoksa sahibin tarayıcısı girişte ekler */
  releaseReady: boolean;
  createdAt: IsoDate;
}
export interface HeirDto {
  id: string;
  email: string;
  nameEnc: B64;
  grant: GrantState;
}
export interface ShareDto {
  index: number;
  keyVersion: number;
  state: ShareState;
  trusteeEmail: string;
  trusteeNameEnc: B64;
  /** Düz ad ve telefon: kasa açıldığında mirasçılara iletilir. Eski kayıtta ad null olabilir. */
  trusteeFullName: string | null;
  trusteePhone: string | null;
  commitment: string;
}
export interface ProcessDto {
  id: string;
  state: ProcessState;
  trigger: ProcessTrigger;
  openedAt: IsoDate;
}
export interface VaultDetail extends VaultSummary {
  heirs: HeirDto[];
  shares: ShareDto[];
  process: ProcessDto | null;
}
export interface AssetDto {
  id: string;
  iv: B64;
  blob: B64;
  keyVersion: number;
  createdAt: IsoDate;
}
export interface CreateAssetRequest {
  iv: B64;
  blob: B64;
}

// ---------- Mirasçı ve yetki (UC-04, UC-05) ----------
export interface AddHeirRequest {
  email: string;
  /** Ad soyad, kasa anahtarıyla şifreli */
  nameEnc: B64;
}

/** Mirasçıyı düzenle: e-posta veya şifreli ad */
export type UpdateHeirRequest = AddHeirRequest;

// ---------- Eşik ve parçalar (UC-06) ----------
export interface ThresholdRequest {
  k: number;
  n: number;
}
export interface TrusteeShareInput {
  index: number;
  email: string;
  nameEnc: B64;
  fullName: string;
  phone?: string | null;
  /** Parçanın SHA-256 taahhüt özeti (onaltılık); parça değeri sunucuya gitmez (FR-4.4.4, FR-4.4.5) */
  commitment: string;
}
/** Sahibin "parçayı bu kişiye bizzat teslim ettim" beyanı */
export interface DeliverShareRequest {
  handedOver: true;
}
export interface DistributeSharesRequest {
  keyVersion: number;
  k: number;
  trustees: TrusteeShareInput[];
}
export interface RekeyRequest {
  /** Güncel sürüm + 1 olmalıdır (FR-4.4.7) */
  newKeyVersion: number;
  wrappedKey: B64;
  releaseKey: B64;
  nameEnc: B64;
  k: number;
  assets: { id: string; iv: B64; blob: B64 }[];
  heirs: { id: string; nameEnc: B64 }[];
  trustees: TrusteeShareInput[];
}

// ---------- Yaşam kanıtı ve güvenlik ayarları (UC-07, UC-08) ----------
export interface LivenessVaultStatus {
  vaultId: string;
  shortId: string;
  state: VaultState;
  process: ProcessDto | null;
}
export interface LivenessStatus {
  /** Sayacın üst sınırı (365) */
  totalDays: number;
  daysLeft: number;
  lastProofAt: IsoDate;
  deadline: IsoDate;
  /** Ölüm belgesi sunulduğu için sayacın durduğu an */
  pausedAt: IsoDate | null;
  /** Bu dönemde gönderilen uyarılar (kalan gün) */
  remindersSent: number[];
  /** İncelenen veya kasaları açmış ölüm belgesi başvurusu */
  certificate: { id: string; state: CertificateState; createdAt: IsoDate } | null;
  now: IsoDate;
  vaults: LivenessVaultStatus[];
}
export interface LivenessConfirmRequest {
  authVerifier: B64;
}
export interface ChangePasswordRequest {
  currentAuthVerifier: B64;
  newAuthVerifier: B64;
  vaultKeys: { vaultId: string; wrappedKey: B64 }[];
}

// ---------- Mirasçı portalı ve talepler (UC-09, UC-10, UC-11) ----------
export interface PortalCertificate {
  id: string;
  state: CertificateState;
  createdAt: IsoDate;
  decidedAt: IsoDate | null;
  rejectReason: string | null;
}
export interface TrusteeContact {
  /** Eski kayıtta ad yoksa null; yalnız e-posta gösterilir */
  fullName: string | null;
  email: string;
  phone: string | null;
}
export interface PortalHeirVault {
  vaultId: string;
  shortId: string;
  ownerEmail: string;
  vaultState: VaultState;
  grant: GrantState;
  /** Kasa açıksa hangi yoldan açıldığı. OLUM_BELGESI ise mirasçı doğrudan açar. */
  openedBy: ProcessTrigger | null;
  /** Belge onaylanınca doğrudan açılabilir. Yalnız eski sürümde oluşturulup sahibi sonradan girmemiş kasada false. */
  releaseReady: boolean;
  claim: { id: string; state: ClaimState; count: number; k: number } | null;
  /** Bu mirasçının bu kasa sahibi için son ölüm belgesi başvurusu */
  certificate: PortalCertificate | null;
  /** Bu kasa sahibi için (herhangi bir mirasçıdan) incelenen başvuru var */
  certificatePending: boolean;
  /** Anahtar parçayla toplanıyorsa (doğal yol veya doğrudan açılamayan eski kasa) ve yetki AKTİF ise dolu */
  trustees: TrusteeContact[];
}

/** Ölüm belgesi onaylanınca yetkili mirasçıya verilen paket. İçerik mirasçının tarayıcısında çözülür. */
export interface HeirPackage {
  vaultId: string;
  shortId: string;
  keyVersion: number;
  /** Kasa anahtarı, onaltılık. Yalnız onaydan sonra verilir. */
  vaultKey: string;
  nameEnc: B64;
  assets: { id: string; iv: B64; blob: B64 }[];
}

// ---------- Ölüm belgesi (UC-13, UC-14) ----------
export interface DeathCertificateRequest {
  /** Yönetici gerekirse başvurana ulaşır */
  applicantName: string;
  applicantPhone: string;
  barcode: string;
  /** YYYY-AA-GG; gelecekte olamaz */
  deathDate: string;
  /** PDF, Base64 */
  document: B64;
  confirmed: true;
}
export interface AdminCertificateItem {
  id: string;
  vaultShortId: string;
  ownerEmail: string;
  state: CertificateState;
  createdAt: IsoDate;
  decidedAt: IsoDate | null;
}
export interface AdminCertificateDetail extends AdminCertificateItem {
  /** Sahibin bütün kasaları; onayda yetkili mirasçısı olanların hepsi açılır */
  vaults: { shortId: string; state: VaultState; activeHeirs: number; releaseReady: boolean }[];
  ownerPhone: string | null;
  /** Belge içeriğiyle birlikte silinir */
  applicantName: string | null;
  applicantPhone: string | null;
  ownerFullName: string | null;
  ownerBirthDate: string | null;
  /** Mirasçı sonradan silindiyse null */
  heirEmail: string | null;
  barcode: string;
  deathDate: string;
  docSha256: string;
  /** Saklama süresi dolunca belge içeriği silinir */
  documentAvailable: boolean;
  rejectReason: string | null;
}
export interface CertificateDecisionRequest {
  decision: 'ONAYLA' | 'REDDET';
  barcodeVerified?: boolean;
  identityMatched?: boolean;
  reason?: string;
}

export interface PortalTrusteeClaim {
  claimId: string;
  vaultId: string;
  shortId: string;
  ownerEmail: string;
  keyVersion: number;
  k: number;
  count: number;
  state: ClaimState;
  /** Bu kişiye güncel sürümde atanmış parça indeksleri */
  indices: number[];
  /** Bu talepte zaten sunulmuş indeksler */
  submittedIndices: number[];
  /** Talep açık anahtarı (SPKI, Base64); parça bu anahtarla şifrelenir (FR-4.8.3) */
  publicKey: B64;
}
export interface PortalOverview {
  heir: PortalHeirVault[];
  trustee: PortalTrusteeClaim[];
}
export interface CreateClaimRequest {
  vaultId: string;
  publicKey: B64;
  /** Talep özel anahtarı, talep parolasıyla sarmalanmış (FR-4.7.6) */
  wrappedPrivateKey: B64;
}
export interface ClaimDto {
  id: string;
  vaultId: string;
  shortId: string;
  state: ClaimState;
  count: number;
  k: number;
  keyVersion: number;
  createdAt: IsoDate;
}
export interface SubmitShareRequest {
  index: number;
  keyVersion: number;
  commitment: string;
  /** Parça, talep açık anahtarıyla RSA-OAEP şifreli */
  encryptedShare: B64;
}
export interface ClaimPackage {
  claimId: string;
  vaultId: string;
  shortId: string;
  keyVersion: number;
  k: number;
  wrappedPrivateKey: B64;
  nameEnc: B64;
  submissions: { index: number; commitment: string; encryptedShare: B64 }[];
  assets: { id: string; iv: B64; blob: B64 }[];
}
export interface ExcludeSharesRequest {
  indices: number[];
}

// ---------- Denetim günlüğü (UC-12) ----------
export interface AuditItem {
  id: number;
  at: IsoDate;
  event: AuditEvent;
  actorRole: string;
  actorId: string | null;
  vaultId: string | null;
  result: AuditResult;
  reason: string | null;
}
export interface AuditPage {
  items: AuditItem[];
  page: number;
  pageSize: number;
  total: number;
}
