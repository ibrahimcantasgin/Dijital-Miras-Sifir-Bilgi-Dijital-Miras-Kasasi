import pg from 'pg';
import { withTx, type PoolLike, type TxClient } from '@dm/background';

// bigint (count) değerlerini sayı olarak oku
pg.types.setTypeParser(20, (v) => Number(v));

export type { PoolLike, TxClient };
export { withTx };

export function createPool(connectionString: string, max = 10): pg.Pool {
  const pool = new pg.Pool({ connectionString, max });
  // Boşta bağlantı hatası süreci düşürmesin; ayrıntı günlüğe yazılmaz
  pool.on('error', () => undefined);
  return pool;
}

export function asPoolLike(pool: pg.Pool): PoolLike {
  return pool as unknown as PoolLike;
}

export const b64 = (buf: Buffer | Uint8Array | null): string => (buf ? Buffer.from(buf).toString('base64') : '');
export const fromB64 = (s: string): Buffer => Buffer.from(s, 'base64');

/** PostgreSQL benzersizlik ihlali */
export function isUniqueViolation(err: unknown): boolean {
  return !!err && typeof err === 'object' && 'code' in err && (err as { code: string }).code === '23505';
}
