/**
 * Oturum yönetimi (NFR-5.2.1): JWT 9.0.2 ile imzalı oturum kimliği HttpOnly, Secure, SameSite=Strict çerezde.
 * Oturum satırı veritabanında tutulur; böylece çıkış, parola değişikliğinde diğer oturumları kapatma ve
 * hareketsizlik süresi (sahip/yönetici 30 dk, portal 15 dk) sunucu saatine göre uygulanır.
 */
import jwt from 'jsonwebtoken';
import type { Request, RequestHandler, Response } from 'express';
import { AuditEvent, AuditResult, ErrorCode, Role, SESSION_IDLE_MINUTES, type Clock, type Queryable } from '@dm/shared';
import { ApiError } from '../errors.js';
import type { Audit } from '../audit.js';
import type { Config } from '../config.js';

export const COOKIE_NAME = 'dm_oturum';

export interface AuthInfo {
  sessionId: string;
  role: Role;
  userId: string | null;
  email: string;
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      auth?: AuthInfo;
    }
  }
}

export function getAuth(req: Request): AuthInfo {
  if (!req.auth) throw new ApiError(401, ErrorCode.OTURUM_GEREKLI);
  return req.auth;
}

export async function createSession(
  db: Queryable,
  cfg: Config,
  clock: Clock,
  res: Response,
  s: { role: Role; userId: string | null; email: string },
): Promise<string> {
  const now = clock.now();
  const { rows } = await db.query<{ id: string }>(
    `INSERT INTO sessions (role, user_id, email, created_at, last_seen_at) VALUES ($1, $2, $3, $4, $4) RETURNING id`,
    [s.role, s.userId, s.email, now],
  );
  const sid = rows[0].id;
  const token = jwt.sign({ sid }, cfg.jwtSecret, { algorithm: 'HS256', expiresIn: '12h' });
  res.cookie(COOKIE_NAME, token, {
    httpOnly: true,
    secure: cfg.cookieSecure,
    sameSite: 'strict',
    path: '/',
  });
  return sid;
}

export function clearSessionCookie(cfg: Config, res: Response) {
  res.clearCookie(COOKIE_NAME, { httpOnly: true, secure: cfg.cookieSecure, sameSite: 'strict', path: '/' });
}

/** Çerez varsa oturumu yükler; hareketsizlik süresi dolmuşsa oturumu kapatır. Çerez yoksa sessizce geçer. */
export function loadSession(db: Queryable, cfg: Config, clock: Clock): RequestHandler {
  return (req, _res, next) => {
    const token = req.cookies?.[COOKIE_NAME];
    if (!token) return next();
    let sid: string;
    try {
      sid = (jwt.verify(token, cfg.jwtSecret, { algorithms: ['HS256'] }) as { sid: string }).sid;
    } catch {
      return next();
    }
    (async () => {
      const { rows } = await db.query<{ id: string; role: Role; user_id: string | null; email: string; last_seen_at: Date }>(
        `SELECT id, role, user_id, email, last_seen_at FROM sessions WHERE id = $1 AND revoked_at IS NULL`,
        [sid],
      );
      if (!rows.length) return;
      const s = rows[0];
      const now = clock.now();
      const idleMs = SESSION_IDLE_MINUTES[s.role] * 60 * 1000;
      if (now.getTime() - new Date(s.last_seen_at).getTime() > idleMs) {
        await db.query(`UPDATE sessions SET revoked_at = $2 WHERE id = $1`, [s.id, now]);
        return;
      }
      await db.query(`UPDATE sessions SET last_seen_at = $2 WHERE id = $1`, [s.id, now]);
      req.auth = { sessionId: s.id, role: s.role, userId: s.user_id, email: s.email };
    })()
      .then(() => next())
      .catch(next);
  };
}

/**
 * Rol denetimi (NFR-5.2.3, FR-4.10.1, FR-4.10.3): oturum yoksa 401; rol uymuyorsa 403 ve
 * "yetkisiz erişim denemesi" denetim kaydı.
 */
export function requireRole(db: Queryable, audit: Audit, ...roles: Role[]): RequestHandler {
  return (req, _res, next) => {
    if (!req.auth) return next(new ApiError(401, ErrorCode.OTURUM_GEREKLI));
    if (roles.includes(req.auth.role)) return next();
    audit(db, {
      event: AuditEvent.YETKISIZ_ERISIM,
      actorRole: req.auth.role,
      actorId: req.auth.userId,
      result: AuditResult.REDDEDILDI,
      reason: ErrorCode.YETKI_YOK,
    })
      .then(() => next(new ApiError(403, ErrorCode.YETKI_YOK)))
      .catch(next);
  };
}
