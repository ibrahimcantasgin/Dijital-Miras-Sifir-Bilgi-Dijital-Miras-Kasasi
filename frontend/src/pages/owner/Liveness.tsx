/**
 * Yaşam kanıtı (Figma 05, UC-07, Şekil 3.4): geri sayım, hatırlatma kademeleri ve "Hayattayım" onayı.
 * Onay ana parolayla verilir; açık süreçleri durdurur ve bekleyen talepleri iptal eder.
 */
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { deriveForAccount } from '@dm/crypto';
import { PROCESS_DAYS, STAGE_DAYS, type LivenessStatus, type LivenessVaultStatus } from '@dm/shared';
import { get, post, errorText } from '../../api';
import { daysUntil, formatDay } from '../../format';
import { useSession } from '../../session';
import { Field, Loading, Notice, PageHeader, Progress, StateBadge, useTask } from '../../ui';
import { IconCheck } from '../../icons';
import { useVaults } from '../../vaults';

function Stages({ sent }: { sent: number[] }) {
  return (
    <ol className="stages" aria-label="Hatırlatma kademeleri">
      {STAGE_DAYS.map((d) => {
        const done = sent.includes(d);
        return (
          <li key={d} className={done ? 'done' : ''}>
            <span className="dot" aria-hidden="true" />
            <span>
              {d}. gün<span className="sr-only">{done ? ': hatırlatma gönderildi' : ': bekliyor'}</span>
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
  const [done, setDone] = useState<{ deadline: string } | null>(null);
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
    setDone(null);
    setTouched(true);
    if (!password) return;
    void task.run(async (step) => {
      step('Ana paroladan anahtar türetiliyor…', 40);
      const { authVerifier } = await deriveForAccount(me!.email, password);
      step('Yaşam kanıtı kaydediliyor…', 80);
      const s = await post<LivenessStatus>('/liveness/confirm', { authVerifier });
      setPassword('');
      setTouched(false);
      setSt(s);
      setDone({ deadline: s.deadline });
    });
  };

  if (err) return <Notice kind="error">{err}</Notice>;
  if (!st) return <Loading />;

  const nameOf = (v: LivenessVaultStatus) => vaults?.find((x) => x.id === v.vaultId)?.name ?? `Kasa ${v.shortId}`;
  const open = st.vaults.filter((v) => v.process && v.process.state !== 'SAHIP_IPTAL').sort((a, b) => a.process!.endsAt.localeCompare(b.process!.endsAt));
  const focus = open[0];
  const certs = st.vaults.filter((v) => v.certificate);
  const byDocument = focus?.process?.trigger === 'OLUM_BELGESI';
  const anyTalep = st.vaults.some((v) => v.state === 'TALEBE_ACIK');
  const headState = anyTalep ? 'TALEBE_ACIK' : focus ? 'ONAY_SURECINDE' : st.vaults.length && st.vaults.every((v) => v.state === 'HAZIR') ? 'HAZIR' : null;

  return (
    <>
      <PageHeader
        title="Yaşam Kanıtı"
        subtitle={`Her ${st.intervalDays} günde bir hayatta olduğunu onayla. Son onay: ${formatDay(st.lastProofAt)}.`}
        side={headState && <StateBadge state={headState} />}
      />

      {certs.map((v) => (
        <Notice kind="error" key={v.vaultId} title={v.certificate!.state === 'ONAYLANDI' ? 'Kasan ölüm belgesiyle açıldı' : 'Vefat ettiğine dair belge sunuldu'}>
          <p style={{ margin: '0.3rem 0 0.9rem' }}>
            {v.certificate!.state === 'ONAYLANDI'
              ? `${nameOf(v)} için sunulan belge onaylandı ve kasa mirasçı talebine açıldı.`
              : `${nameOf(v)} için ${formatDay(v.certificate!.createdAt)} tarihinde ölüm belgesi sunuldu ve inceleniyor. Onaylanırsa kasa 30 gün beklenmeden açılır.`}{' '}
            Bu doğru değilse hemen yaşam kanıtı ver.
          </p>
          <button
            type="button"
            className="danger"
            onClick={() => {
              const input = document.querySelector<HTMLInputElement>('#hayattayim-form input');
              input?.scrollIntoView({ block: 'center' });
              input?.focus();
            }}
          >
            Hayattayım
          </button>
        </Notice>
      ))}

      <section className="card" aria-labelledby="geri-sayim" style={{ paddingTop: '1.6rem' }}>
        {focus && byDocument ? (
          <>
            <h2 id="geri-sayim">Kasa talebe açık</h2>
            <p className="muted" style={{ margin: 0, fontSize: '1.05rem' }}>
              {nameOf(focus)} ölüm belgesinin onaylanmasıyla {formatDay(focus.process!.startedAt)} tarihinde açıldı; bekleme süresi yoktur. Hayattaysan aşağıdan onay vererek
              süreci ve tüm talepleri durdurabilirsin.
            </p>
          </>
        ) : focus ? (
          <>
            <div className="big-count warn" id="geri-sayim">
              <strong>{daysUntil(focus.process!.endsAt, st.now)}</strong>
              <span>gün kaldı</span>
            </div>
            <p className="muted" style={{ margin: 0, fontSize: '1.05rem' }}>
              {focus.state === 'TALEBE_ACIK'
                ? `${nameOf(focus)} mirasçı talebine açıldı. Hayattaysan aşağıdan onay vererek süreci ve tüm talepleri durdurabilirsin.`
                : `Onay vermezsen ${formatDay(focus.process!.endsAt)}'de ${open.length > 1 ? `${nameOf(focus)}` : 'kasa'} mirasçılara açılır.`}
            </p>
            <Stages sent={focus.process!.stagesSent} />
            <p className="muted small" style={{ margin: 0 }}>
              Hatırlatma e-postaları: {focus.process!.stagesSent.length} gönderildi, {STAGE_DAYS.length - focus.process!.stagesSent.length} bekliyor ·{' '}
              {PROCESS_DAYS}. günün sonunda kasa talebe açılır.
            </p>
            {open.length > 1 && (
              <ul className="list" style={{ marginTop: '1.4rem', borderTop: '1px solid var(--line)' }}>
                {open.map((v) => (
                  <li className="list-row" key={v.vaultId}>
                    <div className="main">
                      <div className="title">{nameOf(v)}</div>
                      <div className="sub">
                        Bitiş {formatDay(v.process!.endsAt)} · {v.process!.stagesSent.length}/{STAGE_DAYS.length} hatırlatma
                      </div>
                    </div>
                    <div className="side">
                      <StateBadge state={v.state} />
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </>
        ) : (
          <>
            <div className="big-count ok" id="geri-sayim">
              <strong>{daysUntil(st.deadline, st.now)}</strong>
              <span>gün kaldı</span>
            </div>
            <p className="muted" style={{ margin: 0, fontSize: '1.05rem' }}>
              Sonraki son tarih {formatDay(st.deadline)}. Bu tarihe kadar onay vermezsen ilk hatırlatma gider ve {PROCESS_DAYS} günlük onay süreci başlar.
            </p>
            <Stages sent={[]} />
            <p className="muted small" style={{ margin: 0 }}>
              Açık onay süreci yok. Aralığı Güvenlik sayfasından değiştirebilirsin.
            </p>
          </>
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
              {focus || certs.length ? 'Hayattayım, Süreci Durdur' : 'Hayattayım, Onayla'}
            </button>
          </form>
          {done ? (
            <div className="result-panel" role="status" style={{ marginTop: '0.5rem' }}>
              <strong>
                <IconCheck className="" />
                Onaylandı
              </strong>
              <p>{st.vaults.some((v) => v.state === 'HAZIR') ? 'Kasa yeniden HAZIR durumda.' : 'Yaşam kanıtın kaydedildi.'}</p>
              <p className="muted">Sonraki son tarih: {formatDay(done.deadline)}</p>
            </div>
          ) : (
            <div className="result-panel neutral" style={{ marginTop: '0.5rem' }}>
              <p className="muted">
                Onay verdiğinde açık onay süreçleri durur; ölüm belgesi başvuruları ve mirasçı talepleri iptal edilir, sunulmuş parçalar silinir ve son tarih {st.intervalDays} gün ileri alınır.
              </p>
            </div>
          )}
        </div>
      </section>
    </>
  );
}
