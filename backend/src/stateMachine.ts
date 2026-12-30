/**
 * stateMachine.transition(): kasa, süreç, yetki, parça, talep ve belge başvurusu durum geçişlerinin TEK geçiş noktası (Tablo 4.1).
 * Satırı FOR UPDATE ile kilitler ve çağıranın işlemi içinde uygular (Dİ-6.1.4): süre dolması ile sahibin
 * onayı aynı anda gelirse ikincisi güncel durumu görür ve izinsiz geçiş reddedilir.
 * Zamanlayıcı dahil hiçbir modül durum sütununu doğrudan güncellemez.
 */
import { ErrorCode, ProcessTrigger, type Clock, type Queryable, type StateEntity, type StateMachinePort, type TransitionOptions } from '@dm/shared';
import { ApiError } from './errors.js';

interface EntityMeta {
  table: string;
  key: string;
  hasUpdatedAt: boolean;
}

const META: Record<StateEntity, EntityMeta> = {
  vault: { table: 'vaults', key: 'id', hasUpdatedAt: true },
  process: { table: 'liveness_processes', key: 'id', hasUpdatedAt: false },
  grant: { table: 'grants', key: 'heir_id', hasUpdatedAt: true },
  share: { table: 'shares', key: 'id', hasUpdatedAt: false },
  claim: { table: 'claims', key: 'id', hasUpdatedAt: true },
  certificate: { table: 'death_certificates', key: 'id', hasUpdatedAt: false },
};

/** İzinli geçişler (Tablo 4.1) */
export const TRANSITIONS: Record<StateEntity, Record<string, string[]>> = {
  vault: {
    // TALEBE_ACIK: TASLAK kasada yalnız ölüm belgesi onayından (aşağıdaki via denetimi)
    TASLAK: ['HAZIR', 'TALEBE_ACIK'],
    HAZIR: ['TASLAK', 'TALEBE_ACIK'],
    TALEBE_ACIK: ['HAZIR', 'TASLAK'],
  },
  process: {
    // Süre dolduktan sonra ölüm belgesi de onaylanabilir: mirasçı artık doğrudan açar
    SURE_DOLDU: ['BELGEYLE_ACILDI', 'SAHIP_IPTAL'],
    BELGEYLE_ACILDI: ['SAHIP_IPTAL'],
  },
  grant: {
    YOK: ['AKTIF'],
    AKTIF: ['GERI_ALINDI'],
    GERI_ALINDI: ['AKTIF'],
  },
  share: {
    DAGITIM_BEKLIYOR: ['DAGITILDI', 'GECERSIZ'],
    DAGITILDI: ['GECERSIZ'],
  },
  claim: {
    PARCA_BEKLIYOR: ['ERISIME_HAZIR', 'IPTAL'],
    ERISIME_HAZIR: ['PARCA_BEKLIYOR', 'IPTAL'],
  },
  certificate: {
    INCELEMEDE: ['ONAYLANDI', 'REDDEDILDI', 'IPTAL'],
    // Sahip hayatta olduğunu kanıtladı
    ONAYLANDI: ['IPTAL'],
  },
};

export class TransitionError extends ApiError {
  constructor(
    public readonly entity: StateEntity,
    public readonly from: string | null,
    public readonly to: string,
  ) {
    super(409, ErrorCode.DURUM_UYGUN_DEGIL);
    this.name = 'TransitionError';
  }
}

export function createStateMachine(clock: Clock): StateMachinePort {
  return {
    async transition(db: Queryable, entity: StateEntity, id: string, to: string, opts: TransitionOptions = {}) {
      const m = META[entity];
      const { rows } = await db.query<{ state: string }>(`SELECT state FROM ${m.table} WHERE ${m.key} = $1 FOR UPDATE`, [id]);
      if (!rows.length) throw new TransitionError(entity, null, to);
      const from = rows[0].state;
      if (!(TRANSITIONS[entity][from] ?? []).includes(to)) throw new TransitionError(entity, from, to);
      if (entity === 'vault' && to === 'TALEBE_ACIK') {
        const allowed = opts.via === ProcessTrigger.OLUM_BELGESI || (opts.via === ProcessTrigger.DOGAL_DONGU && from === 'HAZIR');
        if (!allowed) throw new TransitionError(entity, from, to);
      }
      if (m.hasUpdatedAt) {
        await db.query(`UPDATE ${m.table} SET state = $2, updated_at = $3 WHERE ${m.key} = $1`, [id, to, clock.now()]);
      } else {
        await db.query(`UPDATE ${m.table} SET state = $2 WHERE ${m.key} = $1`, [id, to]);
      }
      return { from, to };
    },
  };
}
