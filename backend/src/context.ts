import type { ControllableClock, EnqueueEmail, OutboxWorkerDeps, PoolLike, SchedulerDeps } from '@dm/background';
import type { Queryable, StateMachinePort } from '@dm/shared';
import type { Audit } from './audit.js';
import type { Config } from './config.js';
import type { ReleaseKeys } from './releaseKey.js';

/** Yönlendiricilere enjekte edilen bağımlılıklar */
export interface AppDeps {
  config: Config;
  pool: PoolLike;
  clock: ControllableClock;
  audit: Audit;
  sm: StateMachinePort;
  enqueueEmail: EnqueueEmail;
  scheduler: SchedulerDeps;
  outbox: OutboxWorkerDeps;
  releaseKeys: ReleaseKeys;
  /** Sahip ana parolasıyla doğrulandı: sayaç 365 günden başlar, varsa başvuru ve açılış iptal edilir */
  proofOfLife(c: Queryable, owner: { userId: string; email: string }): Promise<void>;
}
