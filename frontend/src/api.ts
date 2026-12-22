/**
 * API istemcisi. Oturum HttpOnly çerezdedir (JS okuyamaz). Sunucuya yalnız şifreli bloblar, sarmalanmış anahtarlar,
 * taahhüt özetleri ve türetilmiş doğrulayıcılar gider.
 */
import { ERROR_MESSAGES, ErrorCode, type ErrorBody } from '@dm/shared';

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly eventNo?: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

type Method = 'GET' | 'POST' | 'PUT' | 'DELETE';

/** Demo modu (`npm run dev:demo`): istekler tarayıcıdaki sahte sunucuya gider. Üretim derlemesinde sabit false'tur. */
export const DEMO = import.meta.env.VITE_DEMO === '1';

/** Oturum düştüğünde uygulamaya haber verilir */
let onUnauthorized: (() => void) | null = null;
export function setUnauthorizedHandler(fn: () => void) {
  onUnauthorized = fn;
}

export async function api<T>(method: Method, path: string, body?: unknown, headers: Record<string, string> = {}): Promise<T> {
  if (DEMO) {
    const { demoApi } = await import('./demo/server');
    try {
      return await demoApi<T>(method, path, body);
    } catch (e) {
      if (e instanceof ApiError && e.status === 401 && e.code === ErrorCode.OTURUM_GEREKLI) onUnauthorized?.();
      throw e;
    }
  }
  let res: Response;
  try {
    res = await fetch(`/api${path}`, {
      method,
      credentials: 'same-origin',
      headers: { ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...headers },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new ApiError(0, 'AG_HATASI', 'Sunucuya ulaşılamadı. İnternet bağlantınızı denetleyip yeniden deneyin.');
  }
  if (res.ok) return (await res.json()) as T;
  let err: Partial<ErrorBody> = {};
  try {
    err = (await res.json()) as ErrorBody;
  } catch {
    /* gövde yok */
  }
  if (res.status === 401 && err.kod === ErrorCode.OTURUM_GEREKLI) onUnauthorized?.();
  const code = err.kod ?? ErrorCode.SUNUCU_HATASI;
  throw new ApiError(res.status, code, err.mesaj ?? ERROR_MESSAGES[code as ErrorCode] ?? 'Beklenmeyen bir hata oluştu.', err.olayNo);
}

/** İkili yanıt indirir (yönetici: ölüm belgesi) */
export async function getBlob(path: string): Promise<Blob> {
  if (DEMO) return api<Blob>('GET', path);
  const res = await fetch(`/api${path}`, { credentials: 'same-origin' }).catch(() => {
    throw new ApiError(0, 'AG_HATASI', 'Sunucuya ulaşılamadı. İnternet bağlantınızı denetleyip yeniden deneyin.');
  });
  if (res.ok) return res.blob();
  const err = (await res.json().catch(() => ({}))) as Partial<ErrorBody>;
  if (res.status === 401 && err.kod === ErrorCode.OTURUM_GEREKLI) onUnauthorized?.();
  const code = err.kod ?? ErrorCode.SUNUCU_HATASI;
  throw new ApiError(res.status, code, err.mesaj ?? ERROR_MESSAGES[code], err.olayNo);
}

export const get = <T>(p: string) => api<T>('GET', p);
export const post = <T>(p: string, b?: unknown, h?: Record<string, string>) => api<T>('POST', p, b ?? {}, h);
export const put = <T>(p: string, b?: unknown) => api<T>('PUT', p, b ?? {});
export const del = <T>(p: string) => api<T>('DELETE', p);

/** Kullanıcıya gösterilecek Türkçe mesaj; teknik ayrıntı içermez (AK-04) */
export function errorText(e: unknown): string {
  if (e instanceof ApiError) return e.eventNo ? `${e.message} (Olay no: ${e.eventNo})` : e.message;
  if (e && typeof e === 'object' && 'name' in e && (e as Error).name === 'CryptoError') return (e as Error).message;
  return 'Beklenmeyen bir hata oluştu. Sayfayı yenileyip yeniden deneyin.';
}
