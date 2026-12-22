/**
 * Hesap ve oturum uçları (UC-01; FR-4.1.1–4.1.5, FR-4.7.1, NFR-5.2.1–5.2.2, Dİ-6.1.6).
 */
import { Router } from 'express';
import {
  AuditEvent,
  AuditResult,
  CONSENT_VERSION,
  EmailTemplate,
  ErrorCode,
  OTP_TTL_MINUTES,
  Role,
  isPastOrTodayDate,
  isValidFullName,
  normalizeEmail,
  normalizeFullName,
  type MeResponse,
  type Queryable,
} from '@dm/shared';
import { addDays, addMinutes } from '@dm/background';
import type { AppDeps } from '../context.js';
import { ApiError, wrap } from '../errors.js';
import { withTx } from '../db.js';
import { dummyVerify, generateOtp, hashOtp, hashVerifier, randomToken, safeEqualHex, sha256Hex, verifyVerifier } from '../auth/hash.js';
import { lockedUntil, recordAttempt, tooManyRequests } from '../auth/rateLimit.js';
import { clearSessionCookie, createSession, getAuth, requireRole } from '../auth/session.js';
import { CONSENT_TEXT } from '../consent.js';

export async function buildMe(db: Queryable, auth: { role: Role; userId: string | null; email: string }): Promise<MeResponse> {
  let consentRequired = false;
  let profileRequired = false;
  if (auth.role === Role.SAHIP && auth.userId) {
    const { rows } = await db.query<{ v: number | null }>(`SELECT max(version) AS v FROM consents WHERE user_id = $1`, [auth.userId]);
    consentRequired = (rows[0].v ?? 0) < CONSENT_VERSION;
    const { rows: p } = await db.query<{ missing: boolean }>(`SELECT full_name IS NULL OR birth_date IS NULL AS missing FROM users WHERE id = $1`, [auth.userId]);
    profileRequired = p[0]?.missing ?? false;
  }
  const { rows: h } = await db.query(`SELECT 1 FROM heirs WHERE email = $1 LIMIT 1`, [auth.email]);
  const { rows: t } = await db.query(`SELECT 1 FROM trustees WHERE email = $1 LIMIT 1`, [auth.email]);
  return {
    role: auth.role,
    email: auth.email,
    userId: auth.userId,
    consentRequired,
    profileRequired,
    isHeir: auth.role === Role.PORTAL && h.length > 0,
    isTrustee: auth.role === Role.PORTAL && t.length > 0,
  };
}

/**
 * Ana paroladan türetilmiş doğrulayıcıyı denetler; kilit ve deneme kaydı dahil.
 * Kilitliyse 429 GIRIS_KILITLI fırlatır.
 */
export async function verifyOwnerSecret(deps: AppDeps, db: Queryable, userId: string, authVerifier: string): Promise<boolean> {
  const { rows } = await db.query<{ email: string; verifier_hash: string }>(`SELECT email, verifier_hash FROM users WHERE id = $1`, [
    userId,
  ]);
  if (!rows.length) return false;
  const now = deps.clock.now();
  if (await lockedUntil(db, 'PAROLA', rows[0].email, now)) throw new ApiError(429, ErrorCode.GIRIS_KILITLI);
  const ok = await verifyVerifier(authVerifier, rows[0].verifier_hash);
  await recordAttempt(db, 'PAROLA', rows[0].email, ok, now);
  return ok;
}

/** Ad soyad ve doğum tarihi (ölüm belgesiyle karşılaştırılır) */
function readProfile(body: { fullName?: unknown; birthDate?: unknown }, now: Date): { fullName: string; birthDate: string } {
  const fullName = normalizeFullName(String(body.fullName ?? ''));
  const birthDate = String(body.birthDate ?? '');
  if (!isValidFullName(fullName)) throw new ApiError(400, ErrorCode.DOGRULAMA_HATASI, 'Ad soyad yalnız harf, boşluk, nokta, kesme işareti ve tire içerebilir.');
  if (!isPastOrTodayDate(birthDate, now)) throw new ApiError(400, ErrorCode.DOGRULAMA_HATASI, 'Geçerli bir doğum tarihi girin.');
  return { fullName, birthDate };
}

export function authRouter(deps: AppDeps): Router {
  const r = Router();
  const { pool, clock, audit, config } = deps;

  r.get('/consent', (_req, res) => {
    res.json({ version: CONSENT_VERSION, text: CONSENT_TEXT });
  });

  // UC-01: Hesap Oluştur. Ana parola sunucuya gelmez; yalnız türetilmiş doğrulayıcı gelir (FR-4.1.3).
  r.post(
    '/auth/register',
    wrap(async (req, res) => {
      const { authVerifier, consentVersion, consent } = req.body;
      // FR-4.1.1 tarayıcıda zaten engellenir; sunucu da rızasız kaydı reddeder
      if (consent !== true || consentVersion !== CONSENT_VERSION) throw new ApiError(400, ErrorCode.RIZA_GEREKLI);
      const email = normalizeEmail(req.body.email);
      const profile = readProfile(req.body, clock.now());
      const verifierHash = await hashVerifier(authVerifier, config.argon2);
      await withTx(pool, async (c) => {
        const now = clock.now();
        const ins = await c.query<{ id: string }>(
          `INSERT INTO users (email, role, state, verifier_hash, last_proof_at, created_at, full_name, birth_date)
           VALUES ($1, 'SAHIP', 'DOGRULAMA_BEKLIYOR', $2, $3, $3, $4, $5)
           ON CONFLICT (email) DO NOTHING RETURNING id`,
          [email, verifierHash, now, profile.fullName, profile.birthDate],
        );
        // UC-01 A2: e-posta kayıtlıysa yeni hesap oluşmaz, yanıt aynıdır (hesap varlığı sızdırılmaz)
        if (!ins.rowCount) return;
        const userId = ins.rows[0].id;
        await c.query(`INSERT INTO consents (user_id, version, accepted_at) VALUES ($1, $2, $3)`, [userId, CONSENT_VERSION, now]);
        const token = randomToken();
        await c.query(`INSERT INTO email_verifications (token_hash, user_id, expires_at) VALUES ($1, $2, $3)`, [
          sha256Hex(token),
          userId,
          addDays(now, 1),
        ]);
        await deps.enqueueEmail(c, EmailTemplate.EPOSTA_DOGRULAMA, email, { token });
        await audit(c, { event: AuditEvent.KAYIT, actorRole: Role.SAHIP, actorId: userId, result: AuditResult.BASARILI });
      });
      res.status(201).json({ ok: true });
    }),
  );

  r.post(
    '/auth/verify-email',
    wrap(async (req, res) => {
      await withTx(pool, async (c) => {
        const now = clock.now();
        const { rows } = await c.query<{ user_id: string }>(
          `UPDATE email_verifications SET used_at = $2
           WHERE token_hash = $1 AND used_at IS NULL AND expires_at > $2 RETURNING user_id`,
          [sha256Hex(String(req.body.token)), now],
        );
        if (!rows.length) throw new ApiError(400, ErrorCode.DOGRULAMA_HATASI, 'Doğrulama bağlantısı geçersiz ya da süresi dolmuş. Yeni bağlantı isteyin.');
        await c.query(`UPDATE users SET state = 'ETKIN' WHERE id = $1`, [rows[0].user_id]);
        await audit(c, { event: AuditEvent.EPOSTA_DOGRULAMA, actorRole: Role.SAHIP, actorId: rows[0].user_id, result: AuditResult.BASARILI });
      });
      res.json({ ok: true });
    }),
  );

  // UC-01 A3: SMTP iletiyi kabul etmediyse "Yeniden gönder"
  r.post(
    '/auth/resend-verification',
    wrap(async (req, res) => {
      const email = normalizeEmail(req.body.email);
      const now = clock.now();
      if (await tooManyRequests(pool, 'OTP_ISTEK', 'dogrulama:' + email, now)) return void res.json({ ok: true });
      await withTx(pool, async (c) => {
        await recordAttempt(c, 'OTP_ISTEK', 'dogrulama:' + email, true, now);
        const { rows } = await c.query<{ id: string }>(`SELECT id FROM users WHERE email = $1 AND state = 'DOGRULAMA_BEKLIYOR'`, [email]);
        if (!rows.length) return;
        const token = randomToken();
        await c.query(`INSERT INTO email_verifications (token_hash, user_id, expires_at) VALUES ($1, $2, $3)`, [
          sha256Hex(token),
          rows[0].id,
          addDays(now, 1),
        ]);
        await deps.enqueueEmail(c, EmailTemplate.EPOSTA_DOGRULAMA, email, { token });
      });
      res.json({ ok: true });
    }),
  );

  // Sahip ve yönetici girişi (FR-4.1.3, FR-4.1.5)
  r.post(
    '/auth/login',
    wrap(async (req, res) => {
      const email = normalizeEmail(req.body.email);
      const now = clock.now();
      if (await lockedUntil(pool, 'PAROLA', email, now)) {
        await audit(pool, { event: AuditEvent.GIRIS_BASARISIZ, actorRole: 'ANONIM', result: AuditResult.REDDEDILDI, reason: ErrorCode.GIRIS_KILITLI });
        throw new ApiError(429, ErrorCode.GIRIS_KILITLI);
      }
      const { rows } = await pool.query<{ id: string; role: Role; state: string; verifier_hash: string }>(
        `SELECT id, role, state, verifier_hash FROM users WHERE email = $1`,
        [email],
      );
      const user = rows[0];
      const ok = user ? await verifyVerifier(req.body.authVerifier, user.verifier_hash) : await dummyVerify(config.argon2);
      await recordAttempt(pool, 'PAROLA', email, ok, now);
      if (!ok) {
        await audit(pool, {
          event: AuditEvent.GIRIS_BASARISIZ,
          actorRole: user?.role ?? 'ANONIM',
          actorId: user?.id ?? null,
          result: AuditResult.BASARISIZ,
          reason: ErrorCode.GIRIS_HATALI,
        });
        throw new ApiError(401, ErrorCode.GIRIS_HATALI);
      }
      if (user.state !== 'ETKIN') throw new ApiError(403, ErrorCode.EPOSTA_DOGRULANMAMIS);
      await createSession(pool, config, clock, res, { role: user.role, userId: user.id, email });
      await audit(pool, { event: AuditEvent.GIRIS_BASARILI, actorRole: user.role, actorId: user.id, result: AuditResult.BASARILI });
      res.json(await buildMe(pool, { role: user.role, userId: user.id, email }));
    }),
  );

  r.post(
    '/auth/logout',
    wrap(async (req, res) => {
      if (req.auth) {
        await pool.query(`UPDATE sessions SET revoked_at = $2 WHERE id = $1`, [req.auth.sessionId, clock.now()]);
        await audit(pool, { event: AuditEvent.CIKIS, actorRole: req.auth.role, actorId: req.auth.userId, result: AuditResult.BASARILI });
      }
      clearSessionCookie(config, res);
      res.json({ ok: true });
    }),
  );

  r.post(
    '/auth/reauth',
    requireRole(pool, audit, Role.SAHIP, Role.YONETICI),
    wrap(async (req, res) => {
      const auth = getAuth(req);
      if (!(await verifyOwnerSecret(deps, pool, auth.userId!, req.body.authVerifier))) throw new ApiError(401, ErrorCode.GIRIS_HATALI);
      res.json({ ok: true });
    }),
  );

  r.get(
    '/auth/me',
    wrap(async (req, res) => {
      res.json(await buildMe(pool, getAuth(req)));
    }),
  );

  // FR-4.7.1: kayıtlı mirasçı veya güvenilir kişi adresine 10 dakika geçerli 6 haneli kod
  r.post(
    '/auth/otp/request',
    wrap(async (req, res) => {
      const email = normalizeEmail(req.body.email);
      const now = clock.now();
      // Yanıt her durumda aynıdır; adresin kayıtlı olup olmadığı sızdırılmaz
      if (await tooManyRequests(pool, 'OTP_ISTEK', email, now)) throw new ApiError(429, ErrorCode.GIRIS_KILITLI);
      await withTx(pool, async (c) => {
        await recordAttempt(c, 'OTP_ISTEK', email, true, now);
        const { rows } = await c.query(
          `SELECT 1 FROM heirs WHERE email = $1 UNION SELECT 1 FROM trustees WHERE email = $1 LIMIT 1`,
          [email],
        );
        if (!rows.length) return;
        const code = generateOtp();
        await c.query(`INSERT INTO otp_codes (email, code_hash, expires_at, created_at) VALUES ($1, $2, $3, $4)`, [
          email,
          hashOtp(config.otpSecret, email, code),
          addMinutes(now, OTP_TTL_MINUTES),
          now,
        ]);
        await deps.enqueueEmail(c, EmailTemplate.OTP_KODU, email, { code });
      });
      res.json({ ok: true });
    }),
  );

  r.post(
    '/auth/otp/verify',
    wrap(async (req, res) => {
      const email = normalizeEmail(req.body.email);
      const now = clock.now();
      if (await lockedUntil(pool, 'OTP', email, now)) throw new ApiError(429, ErrorCode.GIRIS_KILITLI);
      const ok = await withTx(pool, async (c) => {
        const { rows } = await c.query<{ id: string; code_hash: string }>(
          `SELECT id, code_hash FROM otp_codes WHERE email = $1 AND used_at IS NULL AND expires_at > $2
           ORDER BY created_at DESC LIMIT 1 FOR UPDATE`,
          [email, now],
        );
        const match = rows.length > 0 && safeEqualHex(rows[0].code_hash, hashOtp(config.otpSecret, email, String(req.body.code)));
        if (match) await c.query(`UPDATE otp_codes SET used_at = $2 WHERE id = $1`, [rows[0].id, now]);
        return match;
      });
      await recordAttempt(pool, 'OTP', email, ok, now);
      if (!ok) {
        await audit(pool, { event: AuditEvent.OTP_GIRIS_BASARISIZ, actorRole: Role.PORTAL, result: AuditResult.BASARISIZ, reason: ErrorCode.OTP_GECERSIZ });
        throw new ApiError(401, ErrorCode.OTP_GECERSIZ);
      }
      await createSession(pool, config, clock, res, { role: Role.PORTAL, userId: null, email });
      await audit(pool, { event: AuditEvent.OTP_GIRIS_BASARILI, actorRole: Role.PORTAL, result: AuditResult.BASARILI });
      res.json(await buildMe(pool, { role: Role.PORTAL, userId: null, email }));
    }),
  );

  // Dİ-6.1.6: yeni aydınlatma metni sürümünün onayı
  r.post(
    '/account/consent',
    requireRole(pool, audit, Role.SAHIP),
    wrap(async (req, res) => {
      const auth = getAuth(req);
      if (req.body.version !== CONSENT_VERSION) throw new ApiError(400, ErrorCode.RIZA_GEREKLI);
      await withTx(pool, async (c) => {
        // Eski hesapta ad soyad veya doğum tarihi yoksa bu onayda tamamlanır; dolu kayıt buradan değiştirilemez
        const { rows } = await c.query<{ missing: boolean }>(
          `SELECT full_name IS NULL OR birth_date IS NULL AS missing FROM users WHERE id = $1 FOR UPDATE`,
          [auth.userId],
        );
        if (rows[0].missing) {
          const p = readProfile(req.body, clock.now());
          await c.query(`UPDATE users SET full_name = $2, birth_date = $3 WHERE id = $1`, [auth.userId, p.fullName, p.birthDate]);
        }
        await c.query(
          `INSERT INTO consents (user_id, version, accepted_at) VALUES ($1, $2, $3) ON CONFLICT (user_id, version) DO NOTHING`,
          [auth.userId, CONSENT_VERSION, clock.now()],
        );
      });
      res.json({ ok: true });
    }),
  );

  // UC-08: ana parola değişikliği. Kasa anahtarları tarayıcıda yeniden sarmalanmış gelir ve tek işlemde kaydedilir.
  r.put(
    '/account/password',
    requireRole(pool, audit, Role.SAHIP),
    wrap(async (req, res) => {
      const auth = getAuth(req);
      const { currentAuthVerifier, newAuthVerifier, vaultKeys } = req.body as {
        currentAuthVerifier: string;
        newAuthVerifier: string;
        vaultKeys: { vaultId: string; wrappedKey: string }[];
      };
      // FR-4.6.3: mevcut parola doğrulanmadan değişiklik yok
      if (!(await verifyOwnerSecret(deps, pool, auth.userId!, currentAuthVerifier))) throw new ApiError(401, ErrorCode.GIRIS_HATALI);
      const newHash = await hashVerifier(newAuthVerifier, config.argon2);
      await withTx(pool, async (c) => {
        const { rows } = await c.query<{ id: string }>(`SELECT id FROM vaults WHERE owner_id = $1 FOR UPDATE`, [auth.userId]);
        const mine = new Set(rows.map((r) => r.id));
        const given = new Set(vaultKeys.map((k) => k.vaultId));
        if (mine.size !== given.size || [...mine].some((id) => !given.has(id))) {
          throw new ApiError(400, ErrorCode.DOGRULAMA_HATASI, 'Tüm kasaların anahtarları yeniden sarmalanmalıdır. Sayfayı yenileyip tekrar deneyin.');
        }
        // FR-4.6.5: yeni doğrulayıcı özeti ve sarmalanmış anahtarlar tek işlemde
        await c.query(`UPDATE users SET verifier_hash = $2 WHERE id = $1`, [auth.userId, newHash]);
        for (const k of vaultKeys) {
          await c.query(`UPDATE vaults SET wrapped_key = $2, updated_at = $3 WHERE id = $1`, [k.vaultId, Buffer.from(k.wrappedKey, 'base64'), clock.now()]);
        }
        // Diğer oturumlar kapatılır
        await c.query(`UPDATE sessions SET revoked_at = $3 WHERE user_id = $1 AND id <> $2 AND revoked_at IS NULL`, [
          auth.userId,
          auth.sessionId,
          clock.now(),
        ]);
        await audit(c, { event: AuditEvent.PAROLA_DEGISIKLIGI, actorRole: Role.SAHIP, actorId: auth.userId, result: AuditResult.BASARILI });
      });
      res.json({ ok: true });
    }),
  );

  return r;
}
