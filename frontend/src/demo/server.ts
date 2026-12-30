/**
 * DEMO MODU: tarayıcı içinde çalışan sahte API. Yalnız `npm run dev:demo` ile açılır; üretim derlemesine girmez.
 *
 * - Her e-posta/parola ile giriş kabul edilir ("admin" veya "yonetici" ile başlayan e-posta yönetici olur).
 * - Portalda her 6 haneli kod kabul edilir; kullanıcı hem mirasçı hem güvenilir kişidir.
 * - Portaldaki ilk kasa süre dolduğu için açıktır (güvenilir kişi yolu); ikincisi kapalıdır ve ölüm belgesi yönetici
 *   onayından geçince mirasçıya doğrudan açılır.
 * - Şifreleme gerçektir: örnek veriler tarayıcıda @dm/crypto ile şifrelenir, talep/parça/çözme akışı uçtan uca çalışır.
 * - Veriler yalnız bu sekmenin sessionStorage'ında tutulur; "Demo verilerini sıfırla" ile silinir.
 */
import {
  commitShare,
  exportKeyHex,
  generateClaimKeyPair,
  encodeShareCode,
  encryptAsset,
  encryptShareForClaim,
  generateVaultKey,
  sealText,
  splitKey,
  unwrapKey,
  wrapKey,
  type AssetPlain,
} from '@dm/crypto';
import {
  ACCEPT_ANY_CERT_FILE,
  ERROR_MESSAGES,
  ErrorCode,
  LIVENESS_DAYS,
  livenessDaysLeft,
  normalizeEmail,
  privacyNotice,
  REMINDER_DAYS,
  Role,
  vaultShortId,
  type AdminCertificateDetail,
  type AdminCertificateItem,
  type AssetDto,
  type AuditItem,
  type ClaimDto,
  type HeirDto,
  type PortalOverview,
  type TrusteeContact,
  type LivenessStatus,
  type MeResponse,
  type ProcessDto,
  type ShareDto,
  type VaultDetail,
  type VaultSummary,
} from '@dm/shared';
import { ApiError } from '../api';
import { encodeHeirLabel } from '../format';

const DAY = 24 * 3600 * 1000;
const KEY = 'dm-demo-v4';
const TRUSTEE_INDEX = 3;

interface DVault {
  id: string;
  ownerEmail: string;
  nameEnc: string;
  wrappedKey: string;
  state: VaultDetail['state'];
  keyVersion: number;
  k: number | null;
  n: number | null;
  createdAt: string;
  heirs: HeirDto[];
  shares: ShareDto[];
  process: ProcessDto | null;
  assets: AssetDto[];
  /** Portal kasası: demo kullanıcısı mirasçıdır; belge onaylanınca verilecek kasa anahtarı */
  heirKey?: string;
}

interface DCert {
  id: string;
  vaultId: string;
  heirEmail: string;
  state: AdminCertificateItem['state'];
  barcode: string;
  deathDate: string;
  docSha256: string;
  rejectReason: string | null;
  applicantName: string;
  applicantPhone: string;
  createdAt: string;
  decidedAt: string | null;
}

interface DClaim {
  id: string;
  vaultId: string;
  heirEmail: string;
  state: ClaimDto['state'];
  publicKey: string;
  wrappedPrivateKey: string;
  keyVersion: number;
  createdAt: string;
  submissions: { index: number; commitment: string; encryptedShare: string }[];
}

interface Store {
  me: MeResponse | null;
  lastProofAt: string;
  pausedAt: string | null;
  remindersSent: number[];
  /** “Okudum, anladım” diyen e-postalar */
  noticeReads: string[];
  phone: string | null;
  vaults: DVault[];
  /** Portal kasaları (mirası olunan) ve parça değerleri: yalnız demo otomatik parça sunumu için */
  portal: { vault: DVault; shares: Record<number, string> }[];
  certs: DCert[];
  claims: DClaim[];
  audit: AuditItem[];
  auditSeq: number;
}

function fresh(): Store {
  return { me: null, lastProofAt: new Date().toISOString(), pausedAt: null, remindersSent: [], noticeReads: [], phone: null, vaults: [], portal: [], certs: [], claims: [], audit: [], auditSeq: 1 };
}

let store: Store = load();
/** Sunulan PDF'ler yalnız bellekte tutulur (sekme depolama kotasını doldurmasın) */
const documents = new Map<string, string>();

function load(): Store {
  try {
    const raw = sessionStorage.getItem(KEY);
    if (raw) return JSON.parse(raw) as Store;
  } catch {
    /* boş */
  }
  return fresh();
}
function save() {
  try {
    sessionStorage.setItem(KEY, JSON.stringify(store));
  } catch {
    /* kota: yok sayılır */
  }
}

export function resetDemo() {
  store = fresh();
  documents.clear();
  save();
}

const uuid = () => crypto.randomUUID();
const now = () => new Date();
const iso = (d: Date) => d.toISOString();
const fail = (status: number, code: ErrorCode): never => {
  throw new ApiError(status, code, ERROR_MESSAGES[code] ?? 'Beklenmeyen bir hata oluştu.');
};

function log(event: AuditItem['event'], vaultId: string | null, result: AuditItem['result'] = 'BASARILI', reason: string | null = null, actorRole?: string) {
  const role = actorRole ?? (store.me?.role === Role.PORTAL ? 'PORTAL' : store.me?.role === Role.YONETICI ? 'YONETICI' : 'SAHIP');
  store.audit.unshift({ id: store.auditSeq++, at: iso(now()), event, actorRole: role, actorId: null, vaultId, result, reason });
}

// ---------- Örnek içerik ----------
const SAMPLE_ASSETS: AssetPlain[] = [
  {
    type: 'HESAP',
    title: 'E-posta hesabı',
    fields: { 'Hizmet / adres': 'posta.com', 'Kullanıcı adı': 'ornek.kisi@posta.com', Parola: 'Ornek-Parola-123', Not: 'Hesabın arşivlenmesini istiyorum.' },
  },
  {
    type: 'KRIPTO',
    title: 'Donanım cüzdanı',
    fields: { 'Cüzdan / ağ': 'Donanım cüzdanı · Bitcoin', 'Kurtarma ifadesi': 'örnek kelime bir iki üç dört beş altı yedi sekiz dokuz on on bir' },
  },
  {
    type: 'BELGE',
    title: 'Tapu taraması (PDF)',
    fields: { Açıklama: 'Örnek belge (demo)' },
    file: { name: 'tapu-ornek.pdf', mime: 'application/pdf', dataB64: btoa('%PDF-1.4\n% Dijital Miras demo belgesi\n') },
  },
];

async function encryptedAssets(key: CryptoKey, createdBase: number): Promise<AssetDto[]> {
  return Promise.all(
    SAMPLE_ASSETS.map(async (a, i) => ({ id: uuid(), keyVersion: 1, createdAt: iso(new Date(createdBase + i * 2 * DAY)), ...(await encryptAsset(a, key)) })),
  );
}

/** Sahip girişinde çağrılır: KEK ile açılabilen örnek kasa yoksa oluşturur. */
export async function ensureOwnerSeed(kek: CryptoKey, email: string) {
  const mine = store.vaults.filter((v) => v.ownerEmail === email);
  if (mine.length) {
    try {
      await unwrapKey(mine[0].wrappedKey, kek);
      return; // aynı parola: mevcut demo verisi kullanılır
    } catch {
      store.vaults = store.vaults.filter((v) => v.ownerEmail !== email); // farklı parola: yeniden üret
    }
  }
  const key = await generateVaultKey();
  const id = uuid();
  const base = now().getTime() - 20 * DAY;
  store.vaults.push({
    id,
    ownerEmail: email,
    nameEnc: await sealText('Aile Kasası', key),
    wrappedKey: await wrapKey(key, kek),
    state: 'TASLAK',
    keyVersion: 1,
    k: null,
    n: null,
    createdAt: iso(new Date(base)),
    heirs: [
      { id: uuid(), email: 'ayse.y@ornek.com', nameEnc: await sealText(encodeHeirLabel({ name: 'Ayşe Yılmaz', relation: 'Kızı' }), key), grant: 'YOK' },
      { id: uuid(), email: 'can.y@ornek.com', nameEnc: await sealText(encodeHeirLabel({ name: 'Can Yılmaz', relation: 'Oğlu' }), key), grant: 'YOK' },
    ],
    shares: [],
    process: null,
    assets: await encryptedAssets(key, base),
  });
  log('KASA_OLUSTURMA', id, 'BASARILI', null, 'SAHIP');
  save();
}

/** Demoda kopya saklanmaz; açık anahtar yalnız arayüzün aynı adımı çalıştırması içindir */
let releaseKey: string | null = null;

const TRUSTEE_NAMES = ['Ahmet Kara', 'Zeynep Demir', 'Deniz Aydın', 'Burak Şahin', 'Elif Çelik'];

/** Portal girişinde: mirası olunan iki örnek kasa (K=3/N=5); kullanıcı mirasçı ve 3. parçanın sahibi */
async function ensurePortalSeed() {
  if (store.portal.length) return;
  const make = async (ownerEmail: string, name: string, state: VaultDetail['state']) => {
    const key = await generateVaultKey();
    const shares = await splitKey(key, 3, 5);
    const base = now().getTime() - 120 * DAY;
    const vault: DVault = {
      id: uuid(),
      ownerEmail,
      nameEnc: await sealText(name, key),
      wrappedKey: '',
      state,
      keyVersion: 1,
      k: 3,
      n: 5,
      createdAt: iso(new Date(base)),
      heirs: [],
      shares: await Promise.all(
        shares.map(async (s) => ({
          index: s.index,
          keyVersion: 1,
          state: 'DAGITILDI' as const,
          trusteeEmail: `kisi${s.index}@ornek.com`,
          trusteeNameEnc: '',
          trusteeFullName: TRUSTEE_NAMES[s.index - 1],
          trusteePhone: s.index === 2 ? '+90 555 000 00 02' : null,
          commitment: await commitShare(s),
        })),
      ),
      process: null,
      assets: await encryptedAssets(key, base),
    };
    vault.heirKey = await exportKeyHex(key);
    if (state === 'TALEBE_ACIK') vault.process = { id: uuid(), state: 'SURE_DOLDU', trigger: 'DOGAL_DONGU', openedAt: iso(new Date(now().getTime() - 2 * DAY)) };
    store.portal.push({ vault, shares: Object.fromEntries(shares.map((s) => [s.index, s.value])) });
  };
  await make('mehmet.y@ornek.com', 'Mehmet Yılmaz · Aile Kasası', 'TALEBE_ACIK');
  await make('hasan.er@ornek.com', 'Hasan Er · Kasam', 'HAZIR');
  save();
}

/** Demo panelinde gösterilen, bu kullanıcıya ait parça kodları (yalnız süresi dolan veya talep açılmış kasalar) */
export function demoTrusteeCodes(): { ownerEmail: string; code: string }[] {
  return store.portal
    .filter((p) => p.vault.process?.trigger === 'DOGAL_DONGU' || store.claims.some((c) => c.vaultId === p.vault.id && c.state !== 'IPTAL'))
    .map((p) => ({
      ownerEmail: p.vault.ownerEmail,
      code: encodeShareCode({ vaultShortId: vaultShortId(p.vault.id), version: 1, index: TRUSTEE_INDEX, share: p.shares[TRUSTEE_INDEX] }),
    }));
}

/** Oturumdaki sahip hakkında incelenen bir ölüm belgesi başvurusu oluşturur (Yaşam Kanıtı uyarısı) */
export function demoSubmitCertificate(): boolean {
  const v = ownerVaults()[0];
  if (!v || pendingCert(v.ownerEmail)) return false;
  addCert(v, v.heirs[0]?.email ?? 'ayse.y@ornek.com', 'ORNEK-DEMO-1', iso(now()).slice(0, 10), '0'.repeat(64), 'Ayşe Yılmaz', '+90 555 000 00 07');
  save();
  return true;
}

export function demoRole(): MeResponse['role'] | null {
  return store.me?.role ?? null;
}

/** Sayacı ileri alır: 4 gün kala görünümü veya süresi dolmuş görünüm (HAZIR kasalar açılır) */
export function demoSetCounter(daysLeft: number) {
  store.lastProofAt = iso(new Date(now().getTime() - (LIVENESS_DAYS - daysLeft) * DAY));
  store.remindersSent = REMINDER_DAYS.filter((d) => d >= Math.max(1, daysLeft));
  if (daysLeft <= 0) {
    store.lastProofAt = iso(new Date(now().getTime() - LIVENESS_DAYS * DAY));
    for (const v of ownerVaults().filter((x) => x.state === 'HAZIR')) {
      v.state = 'TALEBE_ACIK';
      v.process = { id: uuid(), state: 'SURE_DOLDU', trigger: 'DOGAL_DONGU', openedAt: iso(now()) };
      log('SUREC_SURE_DOLDU', v.id, 'BASARILI', null, 'ZAMANLAYICI');
    }
  }
  save();
}

/** Sunucudaki recordProofOfLife ile aynı kural: sahibin her girişi */
function proofOfLife() {
  store.lastProofAt = iso(now());
  store.pausedAt = null;
  store.remindersSent = [];
  const me = store.me;
  if (me) cancelCerts(me.email, undefined, true);
  for (const v of ownerVaults()) {
    if (v.state !== 'TALEBE_ACIK') continue;
    v.process = null;
    v.state = 'TASLAK';
    refreshReadiness(v);
    log('SUREC_IPTAL', v.id);
  }
  log('YASAM_KANITI', null);
}

// ---------- Yardımcılar ----------
function requireMe(role?: MeResponse['role']): MeResponse {
  if (!store.me) fail(401, ErrorCode.OTURUM_GEREKLI);
  if (role && store.me!.role !== role) fail(403, ErrorCode.YETKI_YOK);
  return store.me!;
}
function ownerVaults(): DVault[] {
  const me = store.me;
  return me ? store.vaults.filter((v) => v.ownerEmail === me.email) : [];
}
function vaultOf(id: string): DVault {
  requireMe(Role.SAHIP);
  return ownerVaults().find((v) => v.id === id) ?? fail(404, ErrorCode.BULUNAMADI);
}
const currentShares = (v: DVault) => v.shares.filter((s) => s.keyVersion === v.keyVersion && s.state !== 'GECERSIZ');
function refreshReadiness(v: DVault) {
  if (v.state !== 'TASLAK' && v.state !== 'HAZIR') return;
  const cur = currentShares(v);
  const ready = v.assets.length > 0 && v.heirs.some((h) => h.grant === 'AKTIF') && cur.length > 0 && cur.every((s) => s.state === 'DAGITILDI');
  v.state = ready ? 'HAZIR' : 'TASLAK';
}
/** Başvuru kasa değil sahip hakkındadır */
const certOwner = (c: DCert) => vaultById(c.vaultId).ownerEmail;
const pendingCert = (ownerEmail: string) => store.certs.find((c) => certOwner(c) === ownerEmail && c.state === 'INCELEMEDE');
function addCert(v: DVault, heirEmail: string, barcode: string, deathDate: string, docSha256: string, applicantName: string, applicantPhone: string): DCert {
  const c: DCert = {
    id: uuid(),
    vaultId: v.id,
    heirEmail,
    state: 'INCELEMEDE',
    barcode,
    deathDate,
    docSha256,
    applicantName,
    applicantPhone,
    rejectReason: null,
    createdAt: iso(now()),
    decidedAt: null,
  };
  store.certs.push(c);
  if (store.me?.email === v.ownerEmail) store.pausedAt = iso(now());
  log('BELGE_BASVURUSU', v.id, 'BASARILI', null, 'PORTAL');
  return c;
}
/** Sahibin girişi, yetki geri alma, silme ve e-posta değişikliği incelenen (girişte onaylanmış) başvuruyu düşürür */
function cancelCerts(ownerEmail: string, heirEmail?: string, approvedToo = false) {
  for (const c of store.certs) {
    if (certOwner(c) !== ownerEmail || (heirEmail && c.heirEmail !== heirEmail)) continue;
    if (c.state === 'INCELEMEDE' || (approvedToo && c.state === 'ONAYLANDI')) {
      c.state = 'IPTAL';
      if (store.me?.email === ownerEmail) store.pausedAt = null;
      log('BELGE_IPTAL', c.vaultId);
    }
  }
}
const allVaults = () => [...store.vaults, ...store.portal.map((p) => p.vault)];
const vaultById = (id: string) => allVaults().find((v) => v.id === id) ?? fail(404, ErrorCode.BULUNAMADI);
function certItem(c: DCert): AdminCertificateItem {
  return { id: c.id, vaultShortId: vaultShortId(c.vaultId), ownerEmail: vaultById(c.vaultId).ownerEmail, state: c.state, createdAt: c.createdAt, decidedAt: c.decidedAt };
}
function certDetail(c: DCert): AdminCertificateDetail {
  return {
    ...certItem(c),
    vaults: allVaults()
      .filter((v) => v.ownerEmail === certOwner(c))
      .map((v) => {
        const active = v.heirs.filter((h) => h.grant === 'AKTIF');
        // Portal kasasında demo kullanıcısı tek yetkili mirasçıdır
        return v.heirKey
          ? { shortId: vaultShortId(v.id), state: v.state, activeHeirs: 1, releaseReady: true }
          : { shortId: vaultShortId(v.id), state: v.state, activeHeirs: active.length, releaseReady: true };
      }),
    ownerPhone: null,
    applicantName: c.applicantName,
    applicantPhone: c.applicantPhone,
    ownerFullName: 'Örnek Sahip',
    ownerBirthDate: '1950-03-04',
    heirEmail: c.heirEmail,
    barcode: c.barcode,
    deathDate: c.deathDate,
    docSha256: c.docSha256,
    documentAvailable: documents.has(c.id),
    rejectReason: c.rejectReason,
  };
}
const contacts = (v: DVault): TrusteeContact[] =>
  currentShares(v).map((s) => ({ fullName: s.trusteeFullName, email: s.trusteeEmail, phone: s.trusteePhone }));

type TrusteeInput = { index: number; email: string; fullName: string; phone?: string | null; nameEnc: string; commitment: string };
const toShares = (trustees: TrusteeInput[], keyVersion: number): ShareDto[] =>
  trustees.map((t) => ({
    index: t.index,
    keyVersion,
    state: 'DAGITIM_BEKLIYOR',
    trusteeEmail: t.email,
    trusteeNameEnc: t.nameEnc,
    trusteeFullName: t.fullName,
    trusteePhone: t.phone ?? null,
    commitment: t.commitment,
  }));

function unlocked(v: DVault) {
  if (v.state === 'TALEBE_ACIK') fail(409, ErrorCode.KASA_KILITLI);
}
function summary(v: DVault): VaultSummary {
  const cur = currentShares(v);
  return {
    id: v.id,
    shortId: vaultShortId(v.id),
    nameEnc: v.nameEnc,
    wrappedKey: v.wrappedKey,
    state: v.state,
    keyVersion: v.keyVersion,
    k: v.k,
    n: v.n,
    assetCount: v.assets.length,
    activeHeirCount: v.heirs.filter((h) => h.grant === 'AKTIF').length,
    deliveredShareCount: cur.filter((s) => s.state === 'DAGITILDI').length,
    releaseReady: true,
    createdAt: v.createdAt,
  };
}
const detail = (v: DVault): VaultDetail => ({ ...summary(v), heirs: v.heirs, shares: v.shares, process: v.process });

function liveness(): LivenessStatus {
  const last = new Date(store.lastProofAt);
  const cert = store.certs.filter((c) => certOwner(c) === store.me?.email && (c.state === 'INCELEMEDE' || c.state === 'ONAYLANDI')).at(-1);
  return {
    totalDays: LIVENESS_DAYS,
    daysLeft: livenessDaysLeft(last, store.pausedAt ? new Date(store.pausedAt) : null, now()),
    lastProofAt: store.lastProofAt,
    deadline: iso(new Date(last.getTime() + LIVENESS_DAYS * DAY)),
    pausedAt: store.pausedAt,
    remindersSent: store.remindersSent,
    certificate: cert ? { id: cert.id, state: cert.state, createdAt: cert.createdAt } : null,
    now: iso(now()),
    vaults: ownerVaults().map((v) => ({ vaultId: v.id, shortId: vaultShortId(v.id), state: v.state, process: v.process })),
  };
}

function claimDto(c: DClaim): ClaimDto {
  const v = vaultById(c.vaultId);
  return { id: c.id, vaultId: c.vaultId, shortId: vaultShortId(v.id), state: c.state, count: c.submissions.length, k: v.k!, keyVersion: c.keyVersion, createdAt: c.createdAt };
}
function myClaim(id: string): DClaim {
  requireMe(Role.PORTAL);
  // Demo kullanıcısı hem mirasçı hem güvenilir kişidir; kendi talebine parça sunabilir
  return store.claims.find((x) => x.id === id) ?? fail(404, ErrorCode.BULUNAMADI);
}
function claimState(c: DClaim) {
  if (c.state === 'IPTAL') return;
  c.state = c.submissions.length >= vaultById(c.vaultId).k! ? 'ERISIME_HAZIR' : 'PARCA_BEKLIYOR';
}

const LABELS: [string, string][] = [
  ['GIRIS_BASARILI', 'SAHIP'],
  ['VARLIK_OLUSTURMA', 'SAHIP'],
  ['MIRASCI_EKLEME', 'SAHIP'],
  ['EPOSTA_HATASI', 'SISTEM'],
];
function seedAudit() {
  if (store.audit.length > 3) return;
  const t = now().getTime();
  const vid = store.portal[0]?.vault.id ?? uuid();
  LABELS.forEach(([e, r], i) =>
    store.audit.push({
      id: store.auditSeq++,
      at: iso(new Date(t - (10 - i) * 3600 * 1000)),
      event: e as AuditItem['event'],
      actorRole: r,
      actorId: null,
      vaultId: vid,
      result: e === 'EPOSTA_HATASI' ? 'BASARISIZ' : 'BASARILI',
      reason: e === 'EPOSTA_HATASI' ? 'SMTP_HATASI' : null,
    }),
  );
  store.audit.push({ id: store.auditSeq++, at: iso(new Date(t - 3 * 3600 * 1000)), event: 'PARCA_SUNUMU_KABUL', actorRole: 'PORTAL', actorId: null, vaultId: vid, result: 'BASARILI', reason: null });
  store.audit.push({ id: store.auditSeq++, at: iso(new Date(t - 2 * 3600 * 1000)), event: 'PARCA_SUNUMU_RED', actorRole: 'PORTAL', actorId: null, vaultId: vid, result: 'REDDEDILDI', reason: 'PARCA_TEKRAR' });
  store.audit.sort((a, b) => b.at.localeCompare(a.at));
}

// ---------- Uç noktalar ----------
type Body = Record<string, unknown>;

async function route(method: string, path: string, body: Body): Promise<unknown> {
  const [p, qs] = path.split('?');
  const seg = p.split('/').filter(Boolean);
  const m = (pattern: string) => {
    const ps = pattern.split('/').filter(Boolean);
    if (ps.length !== seg.length) return null;
    const out: Record<string, string> = {};
    for (let i = 0; i < ps.length; i++) {
      if (ps[i].startsWith(':')) out[ps[i].slice(1)] = decodeURIComponent(seg[i]);
      else if (ps[i] !== seg[i]) return null;
    }
    return out;
  };
  const is = (verb: string, pattern: string) => (method === verb ? m(pattern) : null);
  let r: Record<string, string> | null;

  // Hesap ve oturum
  if (is('GET', '/privacy-notice')) return privacyNotice('demo@dijitalmiras.example');
  if (is('POST', '/auth/register') || is('POST', '/auth/verify-email') || is('POST', '/auth/resend-verification') || is('POST', '/auth/otp/request'))
    return { ok: true };
  if (is('POST', '/auth/login')) {
    const email = normalizeEmail(String(body.email ?? 'demo@ornek.com'));
    const admin = /^(admin|yonetici)/.test(email);
    store.me = { role: admin ? Role.YONETICI : Role.SAHIP, email, userId: uuid(), noticeRequired: !admin && !store.noticeReads.includes(email), profileRequired: false, phone: admin ? null : store.phone, isHeir: false, isTrustee: false };
    if (!admin) proofOfLife();
    if (admin) {
      await ensurePortalSeed();
      seedAudit();
    }
    log('GIRIS_BASARILI', null);
    return store.me;
  }
  if (is('POST', '/auth/otp/verify')) {
    const code = String(body.code ?? '');
    if (!/^\d{6}$/.test(code)) fail(400, ErrorCode.OTP_GECERSIZ);
    await ensurePortalSeed();
    const email = normalizeEmail(String(body.email ?? 'ayse.y@ornek.com'));
    store.me = { role: Role.PORTAL, email, userId: null, noticeRequired: !store.noticeReads.includes(email), profileRequired: false, phone: null, isHeir: true, isTrustee: true };
    log('OTP_GIRIS_BASARILI', null);
    return store.me;
  }
  if (is('GET', '/auth/me')) return requireMe();
  if (is('POST', '/auth/logout')) {
    if (store.me) log('CIKIS', null);
    store.me = null;
    return { ok: true };
  }
  if (is('POST', '/auth/reauth')) return (requireMe(Role.SAHIP), proofOfLife(), { ok: true });
  if (is('POST', '/account/privacy-notice')) {
    const me = requireMe();
    if (body.read !== true) fail(400, ErrorCode.AYDINLATMA_GEREKLI);
    store.noticeReads.push(me.email);
    store.me = { ...me, noticeRequired: false };
    log('AYDINLATMA_OKUNDU', null);
    return { ok: true };
  }
  if (store.me?.noticeRequired) fail(403, ErrorCode.AYDINLATMA_GEREKLI);
  if (is('PUT', '/account/phone')) {
    const me = requireMe(Role.SAHIP);
    store.phone = body.phone ? String(body.phone) : null;
    store.me = { ...me, phone: store.phone };
    log('TELEFON_DEGISIKLIGI', null);
    return store.me;
  }
  if (is('PUT', '/account/password')) {
    requireMe(Role.SAHIP);
    for (const vk of (body.vaultKeys as { vaultId: string; wrappedKey: string }[]) ?? []) {
      const v = ownerVaults().find((x) => x.id === vk.vaultId);
      if (v) v.wrappedKey = vk.wrappedKey;
    }
    log('PAROLA_DEGISIKLIGI', null);
    return { ok: true };
  }

  // Kasalar ve varlıklar
  if (is('GET', '/vaults')) return (requireMe(Role.SAHIP), ownerVaults().map(summary));
  if (is('GET', '/release-key')) return { publicKey: (releaseKey ??= (await generateClaimKeyPair()).publicKeyB64) };
  if (is('POST', '/vaults')) {
    const me = requireMe(Role.SAHIP);
    const v: DVault = {
      id: uuid(),
      ownerEmail: me.email,
      nameEnc: String(body.nameEnc),
      wrappedKey: String(body.wrappedKey),
      state: 'TASLAK',
      keyVersion: 1,
      k: null,
      n: null,
      createdAt: iso(now()),
      heirs: [],
      shares: [],
      process: null,
      assets: [],
    };
    store.vaults.push(v);
    log('KASA_OLUSTURMA', v.id);
    return summary(v);
  }
  if ((r = is('GET', '/vaults/:id'))) return detail(vaultOf(r.id));
  if ((r = is('GET', '/vaults/:id/assets'))) return vaultOf(r.id).assets;
  if ((r = is('POST', '/vaults/:id/assets'))) {
    const v = vaultOf(r.id);
    unlocked(v);
    const a: AssetDto = { id: uuid(), iv: String(body.iv), blob: String(body.blob), keyVersion: v.keyVersion, createdAt: iso(now()) };
    v.assets.push(a);
    refreshReadiness(v);
    log('VARLIK_OLUSTURMA', v.id);
    return a;
  }
  if ((r = is('POST', '/vaults/:id/heirs'))) {
    const v = vaultOf(r.id);
    unlocked(v);
    const email = normalizeEmail(String(body.email));
    if (v.heirs.some((h) => h.email === email)) fail(409, ErrorCode.MIRASCI_MEVCUT);
    const h: HeirDto = { id: uuid(), email, nameEnc: String(body.nameEnc), grant: 'YOK' };
    v.heirs.push(h);
    log('MIRASCI_EKLEME', v.id);
    return h;
  }
  if ((r = method === 'PUT' || method === 'DELETE' ? m('/vaults/:id/heirs/:hid') : null)) {
    const v = vaultOf(r.id);
    unlocked(v);
    const h = v.heirs.find((x) => x.id === r!.hid) ?? fail(404, ErrorCode.BULUNAMADI);
    if (method === 'DELETE') {
      v.heirs = v.heirs.filter((x) => x !== h);
      cancelCerts(v.ownerEmail, h.email);
      refreshReadiness(v);
      log('MIRASCI_SILME', v.id);
      return { ok: true };
    }
    const email = normalizeEmail(String(body.email));
    if (v.heirs.some((x) => x !== h && x.email === email)) fail(409, ErrorCode.MIRASCI_MEVCUT);
    if (email !== h.email) cancelCerts(v.ownerEmail, h.email);
    Object.assign(h, { email, nameEnc: String(body.nameEnc) });
    log('MIRASCI_DUZENLEME', v.id);
    return h;
  }
  if ((r = method === 'PUT' || method === 'DELETE' ? m('/vaults/:id/heirs/:hid/grant') : null)) {
    const v = vaultOf(r.id);
    unlocked(v);
    const h = v.heirs.find((x) => x.id === r!.hid) ?? fail(404, ErrorCode.BULUNAMADI);
    h.grant = method === 'PUT' ? 'AKTIF' : 'GERI_ALINDI';
    if (method === 'DELETE') cancelCerts(v.ownerEmail, h.email);
    refreshReadiness(v);
    log('YETKI_DEGISIKLIGI', v.id);
    return h;
  }
  if ((r = is('POST', '/vaults/:id/shares'))) {
    const v = vaultOf(r.id);
    unlocked(v);
    const trustees = body.trustees as TrusteeInput[];
    v.k = Number(body.k);
    v.n = trustees.length;
    v.shares = toShares(trustees, v.keyVersion);
    refreshReadiness(v);
    log('PARCA_DAGITIMI', v.id);
    return detail(v);
  }
  if ((r = is('POST', '/vaults/:id/shares/:idx/delivered'))) {
    const v = vaultOf(r.id);
    if (body.handedOver !== true) fail(422, ErrorCode.TESLIM_BEYANI_GEREKLI);
    const s = currentShares(v).find((x) => x.index === Number(r!.idx)) ?? fail(404, ErrorCode.BULUNAMADI);
    s.state = 'DAGITILDI';
    refreshReadiness(v);
    log('PARCA_TESLIM', v.id);
    return { ok: true };
  }
  if ((r = is('PUT', '/vaults/:id/rekey'))) {
    const v = vaultOf(r.id);
    unlocked(v);
    if (Number(body.newKeyVersion) !== v.keyVersion + 1) fail(409, ErrorCode.SURUM_UYUSMAZ);
    v.keyVersion += 1;
    v.wrappedKey = String(body.wrappedKey);
    v.nameEnc = String(body.nameEnc);
    for (const a of body.assets as { id: string; iv: string; blob: string }[]) {
      const t = v.assets.find((x) => x.id === a.id);
      if (t) Object.assign(t, { iv: a.iv, blob: a.blob, keyVersion: v.keyVersion });
    }
    for (const h of body.heirs as { id: string; nameEnc: string }[]) {
      const t = v.heirs.find((x) => x.id === h.id);
      if (t) t.nameEnc = h.nameEnc;
    }
    for (const s of v.shares) s.state = 'GECERSIZ';
    const trustees = body.trustees as TrusteeInput[];
    v.k = Number(body.k);
    v.n = trustees.length;
    v.shares.push(...toShares(trustees, v.keyVersion));
    v.state = 'TASLAK';
    refreshReadiness(v);
    log('ANAHTAR_YENILEME', v.id);
    return detail(v);
  }

  // Yaşam kanıtı ve ayarlar
  if (is('GET', '/liveness/status')) return (requireMe(Role.SAHIP), liveness());
  if (is('POST', '/liveness/confirm')) {
    requireMe(Role.SAHIP);
    proofOfLife();
    return liveness();
  }

  // Portal
  if (is('GET', '/portal/vaults')) {
    const me = requireMe(Role.PORTAL);
    const overview: PortalOverview = {
      heir: store.portal.map(({ vault: v }) => {
        const mine = store.claims.filter((c) => c.vaultId === v.id && c.heirEmail === me.email && c.state !== 'IPTAL').at(-1);
        const cert = store.certs.filter((c) => certOwner(c) === v.ownerEmail && c.heirEmail === me.email).at(-1);
        return {
          vaultId: v.id,
          shortId: vaultShortId(v.id),
          ownerEmail: v.ownerEmail,
          vaultState: v.state,
          grant: 'AKTIF' as const,
          openedBy: v.process?.trigger ?? null,
          releaseReady: true,
          certificatePending: !!pendingCert(v.ownerEmail),
          claim: mine ? { id: mine.id, state: mine.state, count: mine.submissions.length, k: v.k! } : null,
          certificate: cert ? { id: cert.id, state: cert.state, createdAt: cert.createdAt, decidedAt: cert.decidedAt, rejectReason: cert.rejectReason } : null,
          trustees: v.process?.trigger === 'DOGAL_DONGU' || mine ? contacts(v) : [],
        };
      }),
      trustee: store.claims
        .filter((c) => c.state !== 'IPTAL')
        .map((c) => {
          const v = vaultById(c.vaultId);
          return {
            claimId: c.id,
            vaultId: v.id,
            shortId: vaultShortId(v.id),
            ownerEmail: v.ownerEmail,
            keyVersion: 1,
            k: v.k!,
            count: c.submissions.length,
            state: c.state,
            indices: [TRUSTEE_INDEX],
            submittedIndices: c.submissions.map((s) => s.index),
            publicKey: c.publicKey,
          };
        }),
    };
    return overview;
  }
  if ((r = is('POST', '/portal/vaults/:id/death-certificate'))) {
    const me = requireMe(Role.PORTAL);
    const v = store.portal.find((p) => p.vault.id === r!.id)?.vault ?? fail(403, ErrorCode.YETKI_YOK);
    if (v.process?.trigger === 'OLUM_BELGESI') fail(409, ErrorCode.BELGE_SURECI_KAPALI);
    if (pendingCert(v.ownerEmail)) fail(409, ErrorCode.BASVURU_MEVCUT);
    const doc = String(body.document ?? '');
    const bytes = Uint8Array.from(atob(doc), (c) => c.charCodeAt(0));
    if (!ACCEPT_ANY_CERT_FILE && new TextDecoder('latin1').decode(bytes.slice(0, 5)) !== '%PDF-') fail(422, ErrorCode.BELGE_GECERSIZ);
    const hash = [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map((x) => x.toString(16).padStart(2, '0')).join('');
    const c = addCert(v, me.email, String(body.barcode), String(body.deathDate), hash, String(body.applicantName), String(body.applicantPhone));
    documents.set(c.id, doc);
    return { id: c.id, state: c.state, createdAt: c.createdAt, decidedAt: null, rejectReason: null };
  }
  if ((r = is('GET', '/portal/vaults/:id/heir-package'))) {
    requireMe(Role.PORTAL);
    const v = store.portal.find((p) => p.vault.id === r!.id)?.vault ?? fail(403, ErrorCode.YETKI_YOK);
    if (v.process?.trigger !== 'OLUM_BELGESI') fail(403, ErrorCode.ERISIM_KOSULLARI);
    log('GORUNTULEME', v.id);
    return { vaultId: v.id, shortId: vaultShortId(v.id), keyVersion: v.keyVersion, vaultKey: v.heirKey!, nameEnc: v.nameEnc, assets: v.assets.map((a) => ({ id: a.id, iv: a.iv, blob: a.blob })) };
  }
  if (is('POST', '/claims')) {
    const me = requireMe(Role.PORTAL);
    const p = store.portal.find((x) => x.vault.id === body.vaultId) ?? fail(403, ErrorCode.YETKI_YOK);
    if (p.vault.state !== 'TALEBE_ACIK') fail(409, ErrorCode.MIRAS_SURECI_KAPALI);
    if (store.claims.some((c) => c.vaultId === p.vault.id && c.heirEmail === me.email && c.state !== 'IPTAL')) fail(409, ErrorCode.ACIK_TALEP_VAR);
    const c: DClaim = {
      id: uuid(),
      vaultId: p.vault.id,
      heirEmail: me.email,
      state: 'PARCA_BEKLIYOR',
      publicKey: String(body.publicKey),
      wrappedPrivateKey: String(body.wrappedPrivateKey),
      keyVersion: 1,
      createdAt: iso(now()),
      submissions: [],
    };
    // Demo: diğer iki güvenilir kişi (1. ve 2. parça) hemen sunar; 3. parçayı kullanıcı kendisi sunar
    for (const idx of [1, 2]) {
      const value = p.shares[idx];
      c.submissions.push({ index: idx, commitment: await commitShare(value), encryptedShare: await encryptShareForClaim(value, c.publicKey) });
      log('PARCA_SUNUMU_KABUL', p.vault.id, 'BASARILI', null, 'PORTAL');
    }
    store.claims.push(c);
    log('TALEP_OLUSTURMA', p.vault.id);
    return claimDto(c);
  }
  if ((r = is('GET', '/claims/:id'))) return claimDto(myClaim(r.id));
  if ((r = is('POST', '/claims/:id/submissions'))) {
    const c = myClaim(r.id);
    if (c.state !== 'PARCA_BEKLIYOR') fail(409, ErrorCode.TALEP_ACIK_DEGIL);
    const index = Number(body.index);
    if (index !== TRUSTEE_INDEX) fail(403, ErrorCode.PARCA_ATANMAMIS);
    if (c.submissions.some((s) => s.index === index)) {
      log('PARCA_SUNUMU_RED', c.vaultId, 'REDDEDILDI', 'PARCA_TEKRAR');
      fail(409, ErrorCode.PARCA_TEKRAR);
    }
    c.submissions.push({ index, commitment: String(body.commitment), encryptedShare: String(body.encryptedShare) });
    claimState(c);
    log('PARCA_SUNUMU_KABUL', c.vaultId);
    if (c.state === 'ERISIME_HAZIR') log('TALEP_ERISIME_HAZIR', c.vaultId, 'BASARILI', null, 'SISTEM');
    return claimDto(c);
  }
  if ((r = is('GET', '/claims/:id/package'))) {
    const c = myClaim(r.id);
    if (c.state !== 'ERISIME_HAZIR') fail(403, ErrorCode.ERISIM_KOSULLARI);
    const v = vaultById(c.vaultId);
    log('GORUNTULEME', v.id);
    return {
      claimId: c.id,
      vaultId: v.id,
      shortId: vaultShortId(v.id),
      keyVersion: 1,
      k: v.k!,
      wrappedPrivateKey: c.wrappedPrivateKey,
      nameEnc: v.nameEnc,
      submissions: c.submissions,
      assets: v.assets.map((a) => ({ id: a.id, iv: a.iv, blob: a.blob })),
    };
  }
  if ((r = is('POST', '/claims/:id/excluded'))) {
    const c = myClaim(r.id);
    const bad = new Set(body.indices as number[]);
    c.submissions = c.submissions.filter((s) => !bad.has(s.index));
    claimState(c);
    return claimDto(c);
  }

  // Yönetici
  if (is('GET', '/admin/death-certificates')) {
    requireMe(Role.YONETICI);
    return store.certs
      .map(certItem)
      .sort((a, b) => Number(b.state === 'INCELEMEDE') - Number(a.state === 'INCELEMEDE') || b.createdAt.localeCompare(a.createdAt));
  }
  const cert = (id: string) => (requireMe(Role.YONETICI), store.certs.find((c) => c.id === id) ?? fail(404, ErrorCode.BULUNAMADI));
  if ((r = is('GET', '/admin/death-certificates/:id'))) return certDetail(cert(r.id));
  if ((r = is('GET', '/admin/death-certificates/:id/document'))) {
    const c = cert(r.id);
    const doc = documents.get(c.id) ?? fail(404, ErrorCode.BULUNAMADI);
    log('BELGE_GORUNTULEME', c.vaultId);
    return new Blob([Uint8Array.from(atob(doc), (x) => x.charCodeAt(0))]);
  }
  if ((r = is('POST', '/admin/death-certificates/:id/decision'))) {
    const c = cert(r.id);
    if (c.state !== 'INCELEMEDE') fail(409, ErrorCode.DURUM_UYGUN_DEGIL);
    const v = vaultById(c.vaultId);
    if (body.decision === 'ONAYLA') {
      if (body.barcodeVerified !== true || body.identityMatched !== true) fail(422, ErrorCode.ONAY_KUTULARI_GEREKLI);
      // Sahibin yetkili mirasçısı olan bütün kasaları açılır
      for (const x of allVaults().filter((x) => x.ownerEmail === v.ownerEmail && (x.heirKey || x.heirs.some((h) => h.grant === 'AKTIF')))) {
        x.process = { id: x.process?.id ?? uuid(), openedAt: iso(now()), trigger: 'OLUM_BELGESI', state: 'BELGEYLE_ACILDI' };
        x.state = 'TALEBE_ACIK';
        log('KASA_ACILDI', x.id);
      }
      c.state = 'ONAYLANDI';
    } else {
      const reason = String(body.reason ?? '').trim();
      if (!reason) fail(422, ErrorCode.RET_NEDENI_GEREKLI);
      c.state = 'REDDEDILDI';
      c.rejectReason = reason;
    }
    c.decidedAt = iso(now());
    log(c.state === 'ONAYLANDI' ? 'BELGE_ONAY' : 'BELGE_RET', v.id);
    return certDetail(c);
  }
  if (is('GET', '/admin/audit')) {
    requireMe(Role.YONETICI);
    const q = new URLSearchParams(qs ?? '');
    const page = Math.max(1, Number(q.get('page') ?? 1));
    const items = store.audit.filter(
      (a) =>
        (!q.get('event') || a.event === q.get('event')) &&
        (!q.get('vaultId') || a.vaultId === q.get('vaultId')) &&
        (!q.get('from') || a.at >= q.get('from')!) &&
        (!q.get('to') || a.at <= q.get('to')!),
    );
    return { items: items.slice((page - 1) * 50, page * 50), page, pageSize: 50, total: items.length };
  }

  return fail(404, ErrorCode.BULUNAMADI);
}

/** api.ts tarafından demo modunda fetch yerine çağrılır */
export async function demoApi<T>(method: string, path: string, body?: unknown): Promise<T> {
  await new Promise((res) => setTimeout(res, 120)); // ağ gecikmesi hissi
  try {
    return (await route(method, path, (body ?? {}) as Body)) as T;
  } finally {
    save();
  }
}
