/**
 * REST API veri sözleşmesi (openapi.yaml ile birebir aynıdır).
 * Tüm ikili/şifreli alanlar Base64 metin olarak taşınır (Tablo 3.2).
 * Sunucu hiçbir alanda düz içerik, parola, kasa anahtarı veya parça değeri görmez (Tablo 2.3).
 */
import type { ClaimState, GrantState, ProcessState, Role, ShareState, VaultState } from './states.js';
import type { AuditEvent, AuditResult } from './events.js';

export type B64 = string;
export type IsoDate = string;

// ---------- Hesap ve oturum (UC-01) ----------
export interface RegisterRequest {
  email: string;
  /** Tarayıcıda ana paroladan türetilen giriş doğrulayıcısı; ana parola sunucuya gitmez (FR-4.1.3) */
  authVerifier: B64;
  consentVersion: number;
  consent: true;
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
  /** Dİ-6.1.6: yeni aydınlatma metni sürümü onay bekliyor */
  consentRequired: boolean;
  isHeir: boolean;
  isTrustee: boolean;
}
export interface ConsentResponse {
  version: number;
  text: string;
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
  commitment: string;
}
export interface ProcessDto {
  id: string;
  state: ProcessState;
  startedAt: IsoDate;
  endsAt: IsoDate;
  stagesSent: number[];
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

// ---------- Eşik ve parçalar (UC-06) ----------
export interface ThresholdRequest {
  k: number;
  n: number;
}
export interface TrusteeShareInput {
  index: number;
  email: string;
  nameEnc: B64;
  /** Parçanın SHA-256 taahhüt özeti (onaltılık); parça değeri sunucuya gitmez (FR-4.4.4, FR-4.4.5) */
  commitment: string;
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
  intervalDays: number;
  lastProofAt: IsoDate;
  /** son yaşam kanıtı + aralık */
  deadline: IsoDate;
  now: IsoDate;
  vaults: LivenessVaultStatus[];
}
export interface LivenessConfirmRequest {
  authVerifier: B64;
}
export interface IntervalRequest {
  intervalDays: number;
}
export interface ChangePasswordRequest {
  currentAuthVerifier: B64;
  newAuthVerifier: B64;
  vaultKeys: { vaultId: string; wrappedKey: B64 }[];
}

// ---------- Mirasçı portalı ve talepler (UC-09, UC-10, UC-11) ----------
export interface PortalHeirVault {
  vaultId: string;
  shortId: string;
  ownerEmail: string;
  vaultState: VaultState;
  grant: GrantState;
  claim: { id: string; state: ClaimState; count: number; k: number } | null;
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
