/**
 * Yaşam kanıtı (Figma 05, UC-07): 365 günlük sayaç, uyarı takvimi ve "Hayattayım" onayı. Sahibin her girişi sayacı baştan
 * başlatır. Sayfa açıkken bir ölüm belgesi sunulursa onay ana parolayla buradan verilir.
 */
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { deriveForAccount } from '@dm/crypto';
import { REMINDER_DAYS, type LivenessStatus, type LivenessVaultStatus } from '@dm/shared';
import { get, post, errorText } from '../../api';
import { formatDay } from '../../format';
import { useSession } from '../../session';
import { Badge, Field, Loading, Notice, PageHeader, Progress, StateBadge, useTask } from '../../ui';
import { IconCheck } from '../../icons';
import { useVaults } from '../../vaults';

function Reminders({ sent }: { sent: number[] }) {
  return (
    <ol className="stages" aria-label="Uyarı takvimi">
      {REMINDER_DAYS.map((d) => {
        const done = sent.includes(d);
        return (
          <li key={d} className={done ? 'done' : ''}>
            <span className="dot" aria-hidden="true" />
            <span>
              {d} gün<span className="sr-only">{done ? ' kala: uyarı gönderildi' : ' kala: bekliyor'}</span>
            </span>
          </li>
        );
      })}
    </ol>
  );
}

export function LivenessPage() {
  const { me } = useSession();
  const { vaults } = useVaults();
  const [st, setSt] = useState<LivenessStatus | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [password, setPassword] = useState('');
  const [done, setDone] = useState(false);
  const [touched, setTouched] = useState(false);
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
    setDone(false);
    setTouched(true);
    if (!password) return;
    void task.run(async (step) => {
      step('Ana paroladan anahtar türetiliyor…', 40);
      const { authVerifier } = await deriveForAccount(me!.email, password);
      step('Yaşam kanıtı kaydediliyor…', 80);
      setSt(await post<LivenessStatus>('/liveness/confirm', { authVerifier }));
      setPassword('');
      setTouched(false);
      setDone(true);
    });
  };

  if (err) return <Notice kind="error">{err}</Notice>;
  if (!st) return <Loading />;

  const nameOf = (v: LivenessVaultStatus) => vaults?.find((x) => x.id === v.vaultId)?.name ?? `Kasa ${v.shortId}`;
  const open = st.vaults.filter((v) => v.process);
  const tracked = st.vaults.some((v) => v.state === 'HAZIR');
  const paused = !!st.pausedAt;
  const warn = st.daysLeft <= REMINDER_DAYS[0];

  return (
    <>
      <PageHeader
        title="Yaşam Kanıtı"
        subtitle={`Sisteme her girişin sayacı ${st.totalDays} güne çıkarır. Son giriş: ${formatDay(st.lastProofAt)}.`}
        side={open.length ? <StateBadge state="TALEBE_ACIK" /> : paused ? <Badge tone="danger">SAYAÇ DURDU</Badge> : null}
      />

      {st.certificate && (
        <Notice kind="error" title={st.certificate.state === 'ONAYLANDI' ? 'Kasaların ölüm belgesiyle açıldı' : 'Vefat ettiğine dair belge sunuldu'}>
          <p style={{ margin: '0.3rem 0 0' }}>
            {st.certificate.state === 'ONAYLANDI'
              ? 'Hakkında sunulan belge onaylandı ve kasaların mirasçılarına açıldı.'
              : `${formatDay(st.certificate.createdAt)} tarihinde hakkında ölüm belgesi sunuldu ve inceleniyor. Onaylanırsa bütün kasaların beklemeden açılır.`}{' '}
            Bu doğru değilse aşağıdan hemen “Hayattayım” onayı ver.
          </p>
        </Notice>
      )}

      <section className="card" aria-labelledby="geri-sayim" style={{ paddingTop: '1.6rem' }}>
        {open.length > 0 && !st.certificate && (
          <Notice kind="warning" title="Süre doldu">
            Mirasçılarına ve güvenilir kişilerine haber verildi; anahtar parçaları toplanıyor. Hayattaysan aşağıdan onay ver.
          </Notice>
        )}
        <div className={`big-count ${warn || paused ? 'warn' : 'ok'}`} id="geri-sayim">
          <strong>{st.daysLeft}</strong>
          <span>gün kaldı</span>
        </div>
        <p className="muted" style={{ margin: 0, fontSize: '1.05rem' }}>
          {paused
            ? `Sayaç ${formatDay(st.pausedAt!)} tarihinde durdu; belge reddedilirse bu günden devam eder.`
            : tracked
              ? `${formatDay(st.deadline)} tarihine kadar hiç giriş yapmazsan mirasçıların ve güvenilir kişilerin uyarılır, yeterli parça toplanınca kasaların açılır.`
              : open.length
                ? 'Onay verdiğinde sayaç baştan başlar ve kasaların yeniden kapanır.'
                : 'HAZIR durumda kasan olmadığı için süre dolsa da bu yolla kasa açılmaz ve uyarı e-postası gitmez.'}
        </p>
        <Reminders sent={st.remindersSent} />
        <p className="muted small" style={{ margin: 0 }}>
          Süre dolmadan 28, 21, 14 ve 7 gün önce, son 5 günde ise her gün uyarı e-postası alırsın.
        </p>
        {open.length > 0 && (
          <ul className="list" style={{ marginTop: '1.4rem', borderTop: '1px solid var(--line)' }}>
            {open.map((v) => (
              <li className="list-row" key={v.vaultId}>
                <div className="main">
                  <div className="title">{nameOf(v)}</div>
                  <div className="sub">
                    {formatDay(v.process!.openedAt)} tarihinde {v.process!.trigger === 'OLUM_BELGESI' ? 'ölüm belgesiyle' : 'süre dolduğu için'} açıldı
                  </div>
                </div>
                <div className="side">
                  <StateBadge state={v.state} />
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="card" aria-labelledby="hayattayim">
        <h2 id="hayattayim" style={{ marginBottom: '0.8rem' }}>
          Hayattayım
        </h2>
        <div className="form-grid" style={{ alignItems: 'start', gap: '0 3.5rem' }}>
          <form id="hayattayim-form" onSubmit={confirm} noValidate>
            <Notice kind="error" compact>
              {task.error}
            </Notice>
            <Field
              label="Ana parola"
              type="password"
              autoComplete="current-password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              error={touched && !password ? 'Onay için ana parolanı gir.' : null}
            />
            {task.busy && <Progress text={task.busy.text} value={task.busy.value} />}
            <button type="submit" className="block" disabled={!!task.busy}>
              {open.length || st.certificate ? 'Hayattayım, Süreci Durdur' : 'Hayattayım, Onayla'}
            </button>
          </form>
          {done ? (
            <div className="result-panel" role="status" style={{ marginTop: '0.5rem' }}>
              <strong>
                <IconCheck className="" />
                Onaylandı
              </strong>
              <p>Sayaç {st.totalDays} günden yeniden başladı.</p>
              <p className="muted">Yeni son tarih: {formatDay(st.deadline)}</p>
            </div>
          ) : (
            <div className="result-panel neutral" style={{ marginTop: '0.5rem' }}>
              <p className="muted">
                Giriş yapmak zaten yeterlidir. Bu düğme, oturumun açıkken hakkında bir belge sunulursa kullanılır: başvuru ve talepler iptal edilir, sunulmuş parçalar silinir ve
                kasalar kapanır.
              </p>
            </div>
          )}
        </div>
      </section>
    </>
  );
}
