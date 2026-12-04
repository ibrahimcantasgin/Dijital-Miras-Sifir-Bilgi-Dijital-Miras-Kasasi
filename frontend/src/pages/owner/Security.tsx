/**
 * Güvenlik ayarları (UC-08): yaşam kanıtı aralığı ve ana parola değişikliği. Parola değişince kasa anahtarları
 * tarayıcıda yeni KEK ile yeniden sarmalanır; içerik yeniden şifrelenmez.
 */
import { useEffect, useState, type FormEvent } from 'react';
import { deriveForAccount, wrapKey } from '@dm/crypto';
import { INTERVAL_OPTIONS, PASSWORD_MIN_LENGTH, type LivenessStatus, type VaultSummary } from '@dm/shared';
import { get, put, errorText } from '../../api';
import { useSession } from '../../session';
import { Field, Notice, Progress, Select, useTask } from '../../ui';

export function SecurityPage() {
  const { me, setKek, vaultKey } = useSession();
  const [interval, setIntervalDays] = useState<number | null>(null);
  const [intervalMsg, setIntervalMsg] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);
  const [cur, setCur] = useState('');
  const [p1, setP1] = useState('');
  const [p2, setP2] = useState('');
  const [touched, setTouched] = useState(false);
  const [pwDone, setPwDone] = useState(false);
  const task = useTask();

  useEffect(() => {
    get<LivenessStatus>('/liveness/status').then(
      (s) => setIntervalDays(s.intervalDays),
      (e) => setIntervalMsg({ kind: 'error', text: errorText(e) }),
    );
  }, []);

  const saveInterval = async (e: FormEvent) => {
    e.preventDefault();
    try {
      await put('/settings/interval', { intervalDays: interval });
      setIntervalMsg({ kind: 'success', text: `Yaşam kanıtı aralığı ${interval} gün olarak kaydedildi.` });
    } catch (err) {
      setIntervalMsg({ kind: 'error', text: errorText(err) });
    }
  };

  const pErr = {
    p1: p1.length < PASSWORD_MIN_LENGTH ? `Yeni parola en az ${PASSWORD_MIN_LENGTH} karakter olmalıdır.` : p1 === cur ? 'Yeni parola mevcut paroladan farklı olmalıdır.' : null,
    p2: p2 !== p1 ? 'Parolalar eşleşmiyor.' : null,
  };

  const changePassword = (e: FormEvent) => {
    e.preventDefault();
    setTouched(true);
    setPwDone(false);
    if (pErr.p1 || pErr.p2) return;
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
      <h1>Güvenlik</h1>
      <div className="card">
        <h2>Yaşam kanıtı aralığı</h2>
        {intervalMsg && <Notice kind={intervalMsg.kind}>{intervalMsg.text}</Notice>}
        {interval !== null && (
          <form onSubmit={saveInterval}>
            <Select
              label="Aralık"
              required
              value={String(interval)}
              onChange={(e) => setIntervalDays(Number(e.target.value))}
              options={INTERVAL_OPTIONS.map((d) => ({ value: String(d), label: `${d} gün` }))}
            />
            <p className="small muted">Onay süreci açıkken aralık değiştirilemez.</p>
            <div className="actions">
              <button type="submit">Kaydet</button>
            </div>
          </form>
        )}
      </div>
      <div className="card">
        <h2>Ana parolayı değiştir</h2>
        <Notice kind="success">{pwDone ? 'Ana parolanız değiştirildi. Diğer cihazlardaki oturumlar kapatıldı.' : null}</Notice>
        <Notice kind="error">{task.error}</Notice>
        <form onSubmit={changePassword} noValidate>
          <Field label="Mevcut ana parola" type="password" autoComplete="current-password" required value={cur} onChange={(e) => setCur(e.target.value)} />
          <Field label="Yeni ana parola" type="password" autoComplete="new-password" required value={p1} onChange={(e) => setP1(e.target.value)} error={touched ? pErr.p1 : null} />
          <Field label="Yeni ana parola (tekrar)" type="password" autoComplete="new-password" required value={p2} onChange={(e) => setP2(e.target.value)} error={touched ? pErr.p2 : null} />
          {task.busy && <Progress text={task.busy.text} value={task.busy.value} />}
          <div className="actions">
            <button type="submit" disabled={!!task.busy}>
              Parolayı değiştir
            </button>
          </div>
        </form>
      </div>
    </>
  );
}
