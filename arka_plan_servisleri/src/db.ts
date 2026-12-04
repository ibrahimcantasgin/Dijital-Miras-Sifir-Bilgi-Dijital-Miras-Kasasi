import type { Queryable } from '@dm/shared';

export interface TxClient extends Queryable {
  release(): void;
}

export interface PoolLike extends Queryable {
  connect(): Promise<TxClient>;
}

export async function withTx<T>(pool: PoolLike, fn: (c: TxClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}
