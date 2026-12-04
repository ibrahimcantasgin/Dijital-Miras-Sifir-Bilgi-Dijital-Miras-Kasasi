/** Yaşam kanıtı: son tarih, kademe çizelgesi ve onay (UC-07, Şekil 3.4). Onay ana parolayla verilir. */
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { deriveForAccount } from '@dm/crypto';
import { formatDateTr, PROCESS_DAYS, STAGE_DAYS, type LivenessStatus } from '@dm/shared';
import { get, post, errorText } from '../../api';
import { useSession } from '../../session';
import { Field, Notice, Progress, StateBadge, useTask } from '../../ui';

const DAY = 24 * 3600 * 1000;

export function LivenessPage() {
  const { me } = useSession();
  const [st, setSt] = useState<LivenessStatus | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [password, setPassword] = useState('');
  const [done, setDone] = useState<string | null>(null);
  const task = useTask();

  const load = useCallback(async () => {
    try {
      setSt(await get<LivenessStatus>('/liveness/status'));
    } catch (e) {
      setErr(errorText(e));
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  const confirm = (e: FormEvent) => {
    e.preventDefault();
    setDone(null);
    void task.run(async (step) => {
      step('Ana parola doğrulanıyor…', 50);
      const { authVerifier } = await deriveForAccount(me!.email, password);
      const s = await post<LivenessStatus>('/liveness/confirm', { authVerifier });
      setPassword('');
      setSt(s);
      setDone('Yaşam kanıtınız kaydedildi. Açık süreçler durduruldu ve bekleyen talepler iptal edildi.');
    });
  };

  if (err) return <Notice kind="error">{err}</Notice>;
  if (!st) return <p role="status">Yükleniyor…</p>;
  const now = new Date(st.now).getTime();
  const deadline = new Date(st.deadline).getTime();
  const daysLeft = Math.ceil((deadline - now) / DAY);
  const open = st.vaults.filter((v) => v.process);

  return (
    <>
      <h1>Yaşam kanıtı</h1>
      <Notice kind="success">{done}</Notice>
      {open.length > 0 && (
        <Notice kind="warning">
          {open.length} kasa için onay süreci açık. {PROCESS_DAYS} gün içinde onay vermezseniz kasa mirasçı talebine açılır.
        </Notice>
      )}
      <div className="card">
        <p>
          Son yaşam kanıtı: <strong>{formatDateTr(new Date(st.lastProofAt))}</strong>
          <br />
          Aralık: <strong>{st.intervalDays} gün</strong> · Sonraki son tarih: <strong>{formatDateTr(new Date(st.deadline))}</strong>{' '}
          {daysLeft >= 0 ? `(${daysLeft} gün kaldı)` : '(geçti)'}
        </p>
        <form onSubmit={confirm}>
          <Field label="Ana parola" type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
          {task.busy && <Progress text={task.busy.text} value={task.busy.value} />}
          <Notice kind="error">{task.error}</Notice>
          <div className="actions">
            <button type="submit" disabled={!!task.busy || !password}>
              Hayattayım, onayla
            </button>
          </div>
        </form>
      </div>
      <h2>Kasalar</h2>
      {st.vaults.map((v) => (
        <div className="card" key={v.vaultId}>
          <div className="row">
            <strong className="mono">{v.shortId}</strong>
            <StateBadge state={v.state} />
            {v.process && <StateBadge state={v.process.state} />}
          </div>
          {v.process ? (
            <>
              <p className="small">
                Süreç başlangıcı {formatDateTr(new Date(v.process.startedAt))}; bitiş {formatDateTr(new Date(v.process.endsAt))}.
              </p>
              <ol className="timeline" aria-label="Hatırlatma kademeleri">
                {STAGE_DAYS.map((d) => {
                  const sent = v.process!.stagesSent.includes(d);
                  return (
                    <li key={d} className={sent ? 'done' : ''}>
                      {d}. gün: {sent ? '✓ gönderildi' : 'bekliyor'}
                    </li>
                  );
                })}
                <li className={v.process.state === 'SURE_DOLDU' ? 'done' : ''}>{PROCESS_DAYS}. gün: talebe açılır</li>
              </ol>
            </>
          ) : (
            <p className="small muted">Açık süreç yok.</p>
          )}
        </div>
      ))}
    </>
  );
}
