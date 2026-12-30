/**
 * Sunucu içi modüller arası arayüzler (Yazılım Geliştirme Planı §4).
 * backend (Metin) ve arka_plan_servisleri (Berkay) yalnız bu arayüzler üzerinden konuşur.
 *  - audit():                 Metin yazar, herkes çağırır. İçerik, parça veya kod almaz (FR-4.10.2).
 *  - enqueueEmail():          Berkay yazar. Satırı email_outbox'a ekler; API SMTP'yi tanımaz.
 *  - stateMachine.transition: Metin yazar. Geçişler satır kilitli tek işlemde buradan geçer (Dİ-6.1.4).
 *  - clock.now():             Berkay yazar. Testlerde ileri sarılabilen saat.
 */
import type { AuditEvent, AuditResult, EmailTemplate } from './events.js';
import type { ProcessTrigger } from './states.js';

/** pg.Pool ve pg.PoolClient ile uyumlu en küçük sorgu arayüzü */
export interface Queryable {
  query<R = any>(text: string, params?: unknown[]): Promise<{ rows: R[]; rowCount: number | null }>;
}

export type StateEntity = 'vault' | 'process' | 'grant' | 'share' | 'claim' | 'certificate';

export interface TransitionOptions {
  /** Kasa yalnız bir açılış yolu belirtilerek açılır; TASLAK kasayı yalnız ölüm belgesi onayı açabilir */
  via?: ProcessTrigger;
}

export interface StateMachinePort {
  /** Satırı FOR UPDATE ile kilitler, geçişin izinli olduğunu denetler ve uygular. İzinsizse hata fırlatır. */
  transition(db: Queryable, entity: StateEntity, id: string, to: string, opts?: TransitionOptions): Promise<{ from: string; to: string }>;
}

export interface AuditEntry {
  event: AuditEvent;
  actorRole: string;
  actorId?: string | null;
  vaultId?: string | null;
  result: AuditResult;
  /** Ret nedeni: yalnız hata kodu (FR-4.10.4 "kabul/ret nedeni") */
  reason?: string | null;
}

export interface AuditPort {
  audit(db: Queryable, entry: AuditEntry): Promise<void>;
}

export interface Clock {
  now(): Date;
}

export type EmailVars = Record<string, string | number | null>;

export interface EnqueueEmailPort {
  enqueueEmail(db: Queryable, template: EmailTemplate, to: string, vars: EmailVars, opts?: { ref?: string }): Promise<number>;
}
