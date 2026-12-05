/**
 * Güvenlik (Figma 06, UC-08): yaşam kanıtı aralığı ve ana parola değişikliği. Parola değişince kasa anahtarları
 * tarayıcıda yeni KEK ile yeniden sarmalanır; içerik yeniden şifrelenmez. Diğer oturumlar sunucuda kapatılır.
 */
import { useEffect, useState, type FormEvent } from 'react';
import { deriveForAccount, wrapKey } from '@dm/crypto';
import { INTERVAL_OPTIONS, PASSWORD_MIN_LENGTH, type LivenessStatus, type VaultSummary } from '@dm/shared';
import { get, put, errorText } from '../../api';
import { useSession } from '../../session';
import { Field, Loading, Notice, PageHeader, Progress, useTask } from '../../ui';

export function SecurityPage() {
  const { me, setKek, vaultKey } = useSession();
  const [st, setSt] = useState<LivenessStatus | null>(null);
  const [interval, setIntervalDays] = useState<number | null>(null);
  const [intervalMsg, setIntervalMsg] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);
  const [savingInterval, setSavingInterval] = useState(false);
  const [cur, setCur] = useState('');
  const [p1, setP1] = useState('');
  const [p2, setP2] = useState('');
  const [touched, setTouched] = useState(false);
  const [pwDone, setPwDone] = useState(false);
  const task = useTask();

  useEffect(() => {
    get<LivenessStatus>('/liveness/status').then(
      (s) => {
        setSt(s);
        setIntervalDays(s.intervalDays);
      },
      (e) => setIntervalMsg({ kind: 'error', text: errorText(e) }),
    );
  }, []);

  const processOpen = !!st?.vaults.some((v) => v.process && v.process.state !== 'SAHIP_IPTAL');

  const chooseInterval = async (d: number) => {
    if (d === interval || processOpen) return;
    const prev = interval;
    setIntervalDays(d);
    setSavingInterval(true);
    setIntervalMsg(null);
    try {
      await put('/settings/interval', { intervalDays: d });
      setIntervalMsg({ kind: 'success', text: `Yaşam kanıtı aralığı ${d} gün olarak kaydedildi.` });
    } catch (err) {
      setIntervalDays(prev);
      setIntervalMsg({ kind: 'error', text: errorText(err) });
    } finally {
      setSavingInterval(false);
    }
  };

  const pErr = {
    cur: !cur ? 'Mevcut parolanı gir.' : null,
    p1: p1.length < PASSWORD_MIN_LENGTH ? `Yeni parola en az ${PASSWORD_MIN_LENGTH} karakter olmalı.` : p1 === cur ? 'Yeni parola mevcut paroladan farklı olmalı.' : null,
    p2: p2 !== p1 ? 'Parolalar eşleşmiyor.' : null,
  };

  const changePassword = (e: FormEvent) => {
    e.preventDefault();
    setTouched(true);
    setPwDone(false);
    if (pErr.cur || pErr.p1 || pErr.p2) return;
    void task.run(async (step) => {
      step('Mevcut paroladan anahtar türetiliyor…', 15);
      const old = await deriveForAccount(me!.email, cur);
      step('Yeni paroladan anahtar türetiliyor…', 40);
      const next = await deriveForAccount(me!.email, p1);
      step('Kasa anahtarları yeniden sarmalanıyor…', 70);
      const vaults = await get<VaultSummary[]>('/vaults');
      const vaultKeys = await Promise.all(vaults.map(async (v) => ({ vaultId: v.id, wrappedKey: await wrapKey(await vaultKey(v), next.kek) })));
      step('Kaydediliyor…', 90);
      await put('/account/password', { currentAuthVerifier: old.authVerifier, newAuthVerifier: next.authVerifier, vaultKeys });
      setKek(next.kek);
      setCur('');
      setP1('');
      setP2('');
      setTouched(false);
      setPwDone(true);
    });
  };

  return (
    <>
      <PageHeader title="Güvenlik" subtitle="Yaşam kanıtı aralığı ve ana parola." />

      <section className="card" aria-labelledby="aralik">
        <h2 id="aralik" style={{ marginBottom: '1.4rem' }}>
          Yaşam kanıtı aralığı
        </h2>
        {interval === null ? (
          intervalMsg ? (
            <Notice kind="error" compact>
              {intervalMsg.text}
            </Notice>
          ) : (
            <Loading />
          )
        ) : (
          <>
            <div className="segments" role="radiogroup" aria-labelledby="aralik" aria-describedby="aralik-durum">
              {INTERVAL_OPTIONS.map((d) => (
                <button
                  key={d}
                  type="button"
                  role="radio"
                  className="segment"
                  aria-checked={interval === d}
                  disabled={savingInterval || (processOpen && interval !== d)}
                  onClick={() => void chooseInterval(d)}
                >
                  {d} gün
                </button>
              ))}
            </div>
            <div id="aralik-durum" style={{ marginTop: '1.4rem' }}>
              {processOpen ? (
                <p className="field-error" role="alert" style={{ margin: 0 }}>
                  ! Onay süreci açıkken aralık değiştirilemez.
                </p>
              ) : intervalMsg ? (
                <p className={intervalMsg.kind === 'error' ? 'field-error' : 'muted'} role={intervalMsg.kind === 'error' ? 'alert' : 'status'} style={{ margin: 0 }}>
                  {intervalMsg.kind === 'error' ? `✕ ${intervalMsg.text}` : `✓ ${intervalMsg.text}`}
                </p>
              ) : (
                <p className="muted small" style={{ margin: 0 }}>
                  Seçtiğin süre boyunca onay vermezsen hatırlatma e-postaları başlar.
                </p>
              )}
            </div>
          </>
        )}
      </section>

      <section className="card" aria-labelledby="parola">
        <h2 id="parola" style={{ marginBottom: '0.8rem' }}>
          Ana parolayı değiştir
        </h2>
        <Notice kind="success" compact>
          {pwDone ? 'Ana parolan değiştirildi. Diğer cihazlardaki oturumlar kapatıldı.' : null}
        </Notice>
        <Notice kind="error" compact>
          {task.error}
        </Notice>
        <form onSubmit={changePassword} noValidate>
          <div className="form-grid">
            <Field
              label="Mevcut parola"
              type="password"
              autoComplete="current-password"
              required
              value={cur}
              onChange={(e) => setCur(e.target.value)}
              error={touched ? pErr.cur : null}
            />
            <div aria-hidden="true" />
            <Field
              label={`Yeni parola (en az ${PASSWORD_MIN_LENGTH})`}
              type="password"
              autoComplete="new-password"
              required
              value={p1}
              onChange={(e) => setP1(e.target.value)}
              error={touched ? pErr.p1 : null}
            />
            <Field
              label="Yeni parola (tekrar)"
              type="password"
              autoComplete="new-password"
              required
              value={p2}
              onChange={(e) => setP2(e.target.value)}
              error={touched ? pErr.p2 : null}
            />
          </div>
          <p className="warn-text" style={{ margin: '0.2rem 0 1.2rem' }}>
            Ana parolayı unutursan kasa içeriği kurtarılamaz.
          </p>
          {task.busy && <Progress text={task.busy.text} value={task.busy.value} />}
          <div className="actions">
            <button type="submit" disabled={!!task.busy}>
              Parolayı Değiştir
            </button>
            <span className="muted small">Parola değişince diğer cihazlardaki oturumlar otomatik kapatılır.</span>
          </div>
        </form>
      </section>
    </>
  );
}
