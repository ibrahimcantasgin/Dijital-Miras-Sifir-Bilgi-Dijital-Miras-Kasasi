import type { ControllableClock, EnqueueEmail, OutboxWorkerDeps, PoolLike, SchedulerDeps } from '@dm/background';
import type { StateMachinePort } from '@dm/shared';
import type { Audit } from './audit.js';
import type { Config } from './config.js';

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
}
