/**
 * Aydınlatma metni engeli (KVKK md. 10): kasa sahibi, mirasçı ve güvenilir kişi güncel metin için “Okudum, anladım”
 * demeden hesap ve metin uçları dışında hiçbir uca erişemez. Engel yalnız arayüzde değil, burada da uygulanır.
 */
import type { RequestHandler } from 'express';
import { ErrorCode, PRIVACY_NOTICE_VERSION, Role, type Queryable } from '@dm/shared';
import { ApiError } from '../errors.js';
import type { AuthInfo } from './session.js';

export async function noticeRequired(db: Queryable, auth: Pick<AuthInfo, 'role' | 'userId' | 'email'>): Promise<boolean> {
  if (auth.role === Role.YONETICI) return false;
  const { rowCount } =
    auth.role === Role.SAHIP
      ? await db.query(`SELECT 1 FROM consents WHERE user_id = $1 AND version >= $2 LIMIT 1`, [auth.userId, PRIVACY_NOTICE_VERSION])
      : await db.query(`SELECT 1 FROM portal_notice_reads WHERE email = $1 AND version >= $2 LIMIT 1`, [auth.email, PRIVACY_NOTICE_VERSION]);
  return !rowCount;
}

export function requireNotice(db: Queryable): RequestHandler {
  return (req, _res, next) => {
    if (!req.auth || req.path.startsWith('/auth/') || req.path.startsWith('/dev/') || req.path === '/privacy-notice' || req.path === '/account/privacy-notice') return next();
    noticeRequired(db, req.auth).then((needed) => next(needed ? new ApiError(403, ErrorCode.AYDINLATMA_GEREKLI) : undefined), next);
  };
}
