/**
 * Hata yanıtları: HTTP kodu + {"kod","mesaj","olayNo"} (Tablo 3.2).
 * NFR-5.2.11: yanıtlarda ve günlüklerde yığın izi, içerik veya kişisel veri bulunmaz.
 * Günlüğe yalnız olay numarası, hata kodu, yöntem ve yol yazılır.
 */
import { randomBytes } from 'node:crypto';
import type { ErrorRequestHandler, NextFunction, Request, RequestHandler, Response } from 'express';
import { ERROR_MESSAGES, ErrorCode, type ErrorBody } from '@dm/shared';

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: ErrorCode,
    message?: string,
  ) {
    super(message ?? ERROR_MESSAGES[code]);
    this.name = 'ApiError';
  }
}

export const httpError = (status: number, code: ErrorCode, message?: string) => new ApiError(status, code, message);

export function newEventNo(): string {
  return randomBytes(6).toString('hex').toUpperCase();
}

export function log(level: 'bilgi' | 'uyari' | 'hata', msg: string, fields: Record<string, string | number> = {}) {
  const line = JSON.stringify({ zaman: new Date().toISOString(), seviye: level, mesaj: msg, ...fields });
  if (level === 'hata') console.error(line);
  else if (process.env.DM_QUIET !== '1') console.log(line);
}

/** async yönlendirici gövdelerini hata işleyiciye bağlar */
export const wrap =
  (fn: (req: Request, res: Response) => Promise<unknown>): RequestHandler =>
  (req: Request, res: Response, next: NextFunction) => {
    fn(req, res).catch(next);
  };

/** Yoldaki UUID'leri gizleyerek günlüğe yazar */
function safePath(path: string): string {
  return path.replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, ':id');
}

const CERT_PATH = /\/death-certificates?(\/|$)/;

export const errorHandler: ErrorRequestHandler = (err, req, res, _next) => {
  const olayNo = newEventNo();
  let status = 500;
  let code: ErrorCode = ErrorCode.SUNUCU_HATASI;
  let mesaj: string | undefined;

  if (err instanceof ApiError) {
    status = err.status;
    code = err.code;
    mesaj = err.message;
  } else if (err && typeof err === 'object' && 'status' in err && typeof err.status === 'number') {
    // express-openapi-validator ve body-parser hataları
    status = err.status;
    if (status === 413 || err.type === 'entity.too.large') {
      status = 413;
      code = CERT_PATH.test(req.path) ? ErrorCode.BELGE_BOYUT_ASIMI : ErrorCode.BOYUT_ASIMI;
    } else if (status === 404 || status === 405) {
      status = 404;
      code = ErrorCode.BULUNAMADI;
    } else if (status === 401) {
      code = ErrorCode.OTURUM_GEREKLI;
    } else if (status >= 400 && status < 500) {
      // Ölüm belgesi uçlarında eksik veya geçersiz alan 422 döner
      status = CERT_PATH.test(req.path) ? 422 : 400;
      code = ErrorCode.DOGRULAMA_HATASI;
    } else {
      status = 500;
    }
  }

  if (status >= 500) {
    const name = err instanceof Error ? err.name : 'Hata';
    const pgCode = err && typeof err === 'object' && 'code' in err ? String(err.code) : '';
    log('hata', 'işlenmeyen hata', { olayNo, ad: name, pgKod: pgCode, yol: safePath(req.path), yontem: req.method });
    // Yalnız yerel hata ayıklama için; üretimde ayarlanmaz
    if (process.env.DM_DEBUG_ERRORS === '1' && process.env.NODE_ENV !== 'production') console.error(err);
  } else {
    log('uyari', 'istek reddedildi', { olayNo, kod: code, durum: status, yol: safePath(req.path), yontem: req.method });
  }

  const body: ErrorBody = { kod: code, mesaj: mesaj ?? ERROR_MESSAGES[code], olayNo };
  res.status(status).json(body);
};
