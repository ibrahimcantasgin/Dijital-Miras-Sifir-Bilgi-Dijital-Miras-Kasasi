/**
 * DEMO MODU: tarayıcı içinde çalışan sahte API. Yalnız `npm run dev:demo` ile açılır; üretim derlemesine girmez.
 *
 * - Her e-posta/parola ile giriş kabul edilir ("admin" veya "yonetici" ile başlayan e-posta yönetici olur).
 * - Portalda her 6 haneli kod kabul edilir; kullanıcı hem mirasçı hem güvenilir kişidir.
 * - Şifreleme gerçektir: örnek veriler tarayıcıda @dm/crypto ile şifrelenir, talep/parça/çözme akışı uçtan uca çalışır.
 * - Veriler yalnız bu sekmenin sessionStorage'ında tutulur; "Demo verilerini sıfırla" ile silinir.
 */
import {
  commitShare,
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
  CONSENT_VERSION,
  ERROR_MESSAGES,
  ErrorCode,
  normalizeEmail,
  Role,
  vaultShortId,
  type AssetDto,
  type AuditItem,
  type ClaimDto,
  type HeirDto,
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
const KEY = 'dm-demo-v1';
const PORTAL_OWNER = 'mehmet.y@ornek.com';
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
  intervalDays: number;
  lastProofAt: string;
  vaults: DVault[];
  /** Portal kasası (mirası olunan kasa) ve parça değerleri: yalnız demo otomatik parça sunumu için */
  portal: { vault: DVault; shares: Record<number, string>; other: { id: string; ownerEmail: string; state: VaultDetail['state'] } } | null;
  claims: DClaim[];
  audit: AuditItem[];
  auditSeq: number;
}

function fresh(): Store {
  return { me: null, intervalDays: 90, lastProofAt: new Date().toISOString(), vaults: [], portal: null, claims: [], audit: [], auditSeq: 1 };
}

let store: Store = load();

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
  store.lastProofAt = iso(new Date(now().getTime() - 30 * DAY));
  log('KASA_OLUSTURMA', id, 'BASARILI', null, 'SAHIP');
  save();
}

/** Portal girişinde: mirası olunan örnek kasa (TALEBE AÇIK, K=3/N=5), kullanıcı mirasçı ve 3. parçanın sahibi */
async function ensurePortalSeed() {
  if (store.portal) return;
  const key = await generateVaultKey();
  const shares = await splitKey(key, 3, 5);
  const id = uuid();
  const base = now().getTime() - 120 * DAY;
  const vault: DVault = {
    id,
    ownerEmail: PORTAL_OWNER,
    nameEnc: await sealText('Mehmet Yılmaz · Aile Kasası', key),
    wrappedKey: '',
    state: 'TALEBE_ACIK',
    keyVersion: 1,
    k: 3,
    n: 5,
    createdAt: iso(new Date(base)),
    heirs: [],
    shares: await Promise.all(
      shares.map(async (s) => ({ index: s.index, keyVersion: 1, state: 'DAGITILDI' as const, trusteeEmail: `kisi${s.index}@ornek.com`, trusteeNameEnc: '', commitment: await commitShare(s) })),
    ),
    process: null,
    assets: await encryptedAssets(key, base),
  };
  store.portal = {
    vault,
    shares: Object.fromEntries(shares.map((s) => [s.index, s.value])),
    other: { id: uuid(), ownerEmail: 'hasan.er@ornek.com', state: 'HAZIR' },
  };
  save();
}

/** Demo panelinde gösterilen, bu kullanıcıya ait parça kodu */
export function demoTrusteeCode(): string | null {
  const p = store.portal;
  if (!p) return null;
  return encodeShareCode({ vaultShortId: vaultShortId(p.vault.id), version: 1, index: TRUSTEE_INDEX, share: p.shares[TRUSTEE_INDEX] });
}

export function demoRole(): MeResponse['role'] | null {
  return store.me?.role ?? null;
}

/** Sahibin tüm kasalarında onay sürecini 15. güne getirir (Figma 05 görünümü) */
export function demoStartProcess() {
  const t = now().getTime();
  for (const v of ownerVaults()) {
    v.process = { id: uuid(), state: 'SURUYOR', startedAt: iso(new Date(t - 15 * DAY)), endsAt: iso(new Date(t + 15 * DAY)), stagesSent: [0, 7, 14] };
    v.state = 'ONAY_SURECINDE';
    log('SUREC_BASLAMA', v.id, 'BASARILI', null, 'SISTEM');
  }
  store.lastProofAt = iso(new Date(t - (store.intervalDays + 15) * DAY));
  save();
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
function unlocked(v: DVault) {
  if (v.state === 'ONAY_SURECINDE' || v.state === 'TALEBE_ACIK') fail(409, ErrorCode.KASA_KILITLI);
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
    createdAt: v.createdAt,
  };
}
const detail = (v: DVault): VaultDetail => ({ ...summary(v), heirs: v.heirs, shares: v.shares, process: v.process });

function liveness(): LivenessStatus {
  const deadline = new Date(new Date(store.lastProofAt).getTime() + store.intervalDays * DAY);
  return {
    intervalDays: store.intervalDays,
    lastProofAt: store.lastProofAt,
    deadline: iso(deadline),
    now: iso(now()),
    vaults: ownerVaults().map((v) => ({ vaultId: v.id, shortId: vaultShortId(v.id), state: v.state, process: v.process })),
  };
}

function claimDto(c: DClaim): ClaimDto {
  const v = store.portal!.vault;
  return { id: c.id, vaultId: c.vaultId, shortId: vaultShortId(v.id), state: c.state, count: c.submissions.length, k: v.k!, keyVersion: c.keyVersion, createdAt: c.createdAt };
}
function myClaim(id: string): DClaim {
  requireMe(Role.PORTAL);
  // Demo kullanıcısı hem mirasçı hem güvenilir kişidir; kendi talebine parça sunabilir
  return store.claims.find((x) => x.id === id) ?? fail(404, ErrorCode.BULUNAMADI);
}
function claimState(c: DClaim) {
  if (c.state === 'IPTAL') return;
  c.state = c.submissions.length >= store.portal!.vault.k! ? 'ERISIME_HAZIR' : 'PARCA_BEKLIYOR';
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
  const vid = store.portal?.vault.id ?? uuid();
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

const CONSENT_TEXT = `DİJİTAL MİRAS — AYDINLATMA METNİ (Sürüm ${CONSENT_VERSION}) — DEMO

Bu bir demo kopyasıdır. Gerçek aydınlatma metni sunucu çalışırken /api/consent adresinden gelir.

Kasa içeriğin tarayıcında şifrelenir; sunucu yalnız şifreli veriyi, e-posta adresini ve durum bilgilerini görür.`;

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
  if (is('GET', '/consent')) return { version: CONSENT_VERSION, text: CONSENT_TEXT };
  if (is('POST', '/auth/register') || is('POST', '/auth/verify-email') || is('POST', '/auth/resend-verification') || is('POST', '/auth/otp/request'))
    return { ok: true };
  if (is('POST', '/auth/login')) {
    const email = normalizeEmail(String(body.email ?? 'demo@ornek.com'));
    const admin = /^(admin|yonetici)/.test(email);
    store.me = { role: admin ? Role.YONETICI : Role.SAHIP, email, userId: uuid(), consentRequired: false, isHeir: false, isTrustee: false };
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
    store.me = { role: Role.PORTAL, email: normalizeEmail(String(body.email ?? 'ayse.y@ornek.com')), userId: null, consentRequired: false, isHeir: true, isTrustee: true };
    log('OTP_GIRIS_BASARILI', null);
    return store.me;
  }
  if (is('GET', '/auth/me')) return requireMe();
  if (is('POST', '/auth/logout')) {
    if (store.me) log('CIKIS', null);
    store.me = null;
    return { ok: true };
  }
  if (is('POST', '/auth/reauth')) return (requireMe(Role.SAHIP), { ok: true });
  if (is('POST', '/account/consent')) return { ok: true };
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
  if ((r = method === 'PUT' || method === 'DELETE' ? m('/vaults/:id/heirs/:hid/grant') : null)) {
    const v = vaultOf(r.id);
    unlocked(v);
    const h = v.heirs.find((x) => x.id === r!.hid) ?? fail(404, ErrorCode.BULUNAMADI);
    h.grant = method === 'PUT' ? 'AKTIF' : 'GERI_ALINDI';
    refreshReadiness(v);
    log('YETKI_DEGISIKLIGI', v.id);
    return h;
  }
  if ((r = is('POST', '/vaults/:id/shares'))) {
    const v = vaultOf(r.id);
    unlocked(v);
    const trustees = body.trustees as { index: number; email: string; nameEnc: string; commitment: string }[];
    v.k = Number(body.k);
    v.n = trustees.length;
    v.shares = trustees.map((t) => ({ index: t.index, keyVersion: v.keyVersion, state: 'DAGITIM_BEKLIYOR', trusteeEmail: t.email, trusteeNameEnc: t.nameEnc, commitment: t.commitment }));
    refreshReadiness(v);
    log('PARCA_DAGITIMI', v.id);
    return detail(v);
  }
  if ((r = is('POST', '/vaults/:id/shares/:idx/delivered'))) {
    const v = vaultOf(r.id);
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
    const trustees = body.trustees as { index: number; email: string; nameEnc: string; commitment: string }[];
    v.k = Number(body.k);
    v.n = trustees.length;
    v.shares.push(...trustees.map((t) => ({ index: t.index, keyVersion: v.keyVersion, state: 'DAGITIM_BEKLIYOR' as const, trusteeEmail: t.email, trusteeNameEnc: t.nameEnc, commitment: t.commitment })));
    v.state = 'TASLAK';
    refreshReadiness(v);
    log('ANAHTAR_YENILEME', v.id);
    return detail(v);
  }

  // Yaşam kanıtı ve ayarlar
  if (is('GET', '/liveness/status')) return (requireMe(Role.SAHIP), liveness());
  if (is('POST', '/liveness/confirm')) {
    requireMe(Role.SAHIP);
    store.lastProofAt = iso(now());
    for (const v of ownerVaults()) {
      if (v.process) {
        v.process = null;
        log('SUREC_IPTAL', v.id);
      }
      if (v.state === 'ONAY_SURECINDE' || v.state === 'TALEBE_ACIK') v.state = 'HAZIR';
      refreshReadiness(v);
    }
    log('YASAM_KANITI', null);
    return liveness();
  }
  if (is('PUT', '/settings/interval')) {
    requireMe(Role.SAHIP);
    if (ownerVaults().some((v) => v.process)) fail(409, ErrorCode.SUREC_ACIK);
    store.intervalDays = Number(body.intervalDays);
    log('ARALIK_DEGISIKLIGI', null);
    return { ok: true };
  }

  // Portal
  if (is('GET', '/portal/vaults')) {
    const me = requireMe(Role.PORTAL);
    const p = store.portal!;
    const mine = store.claims.filter((c) => c.heirEmail === me.email && c.state !== 'IPTAL').at(-1);
    return {
      heir: [
        {
          vaultId: p.vault.id,
          shortId: vaultShortId(p.vault.id),
          ownerEmail: p.vault.ownerEmail,
          vaultState: p.vault.state,
          grant: 'AKTIF',
          claim: mine ? { id: mine.id, state: mine.state, count: mine.submissions.length, k: p.vault.k! } : null,
        },
        { vaultId: p.other.id, shortId: vaultShortId(p.other.id), ownerEmail: p.other.ownerEmail, vaultState: p.other.state, grant: 'YOK', claim: null },
      ],
      trustee: store.claims
        .filter((c) => c.state !== 'IPTAL')
        .map((c) => ({
          claimId: c.id,
          vaultId: p.vault.id,
          shortId: vaultShortId(p.vault.id),
          ownerEmail: p.vault.ownerEmail,
          keyVersion: 1,
          k: p.vault.k!,
          count: c.submissions.length,
          state: c.state,
          indices: [TRUSTEE_INDEX],
          submittedIndices: c.submissions.map((s) => s.index),
          publicKey: c.publicKey,
        })),
    };
  }
  if (is('POST', '/claims')) {
    const me = requireMe(Role.PORTAL);
    const p = store.portal!;
    if (body.vaultId !== p.vault.id) fail(403, ErrorCode.YETKI_YOK);
    if (p.vault.state !== 'TALEBE_ACIK') fail(409, ErrorCode.MIRAS_SURECI_KAPALI);
    if (store.claims.some((c) => c.heirEmail === me.email && c.state !== 'IPTAL')) fail(409, ErrorCode.ACIK_TALEP_VAR);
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
    const v = store.portal!.vault;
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
