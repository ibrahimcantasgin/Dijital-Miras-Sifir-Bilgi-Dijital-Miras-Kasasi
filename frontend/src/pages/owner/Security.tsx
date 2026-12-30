/**
 * Güvenlik (Figma 06, UC-08): iletişim telefonu ve ana parola değişikliği. Parola değişince kasa anahtarları
 * tarayıcıda yeni KEK ile yeniden sarmalanır; içerik yeniden şifrelenmez. Diğer oturumlar sunucuda kapatılır.
 */
import { useState, type FormEvent } from 'react';
import { deriveForAccount, wrapKey } from '@dm/crypto';
import { isValidPhone, PASSWORD_MIN_LENGTH, type MeResponse, type VaultSummary } from '@dm/shared';
import { get, put } from '../../api';
import { useSession } from '../../session';
import { Field, Notice, PageHeader, Progress, useTask } from '../../ui';

export function SecurityPage() {
  const { me, setKek, setSession, vaultKey } = useSession();
  const [phone, setPhone] = useState(me?.phone ?? '');
  const [phoneDone, setPhoneDone] = useState(false);
  const phoneTask = useTask();
  const phoneErr = phone.trim() && !isValidPhone(phone.trim()) ? 'Geçerli bir telefon numarası gir (ör. +90 555 000 00 00).' : null;
  const [cur, setCur] = useState('');
  const [p1, setP1] = useState('');
  const [p2, setP2] = useState('');
  const [touched, setTouched] = useState(false);
  const [pwDone, setPwDone] = useState(false);
  const task = useTask();

  const savePhone = (e: FormEvent) => {
    e.preventDefault();
    setPhoneDone(false);
    if (phoneErr) return;
    void phoneTask.run(async () => {
      setSession(await put<MeResponse>('/account/phone', { phone: phone.trim() || null }));
      setPhoneDone(true);
    });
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
      <PageHeader title="Güvenlik" subtitle="İletişim telefonun ve ana parolan." />

      <section className="card" aria-labelledby="telefon">
        <h2 id="telefon" style={{ marginBottom: '0.8rem' }}>
          Telefon (isteğe bağlı)
        </h2>
        <Notice kind="success" compact>
          {phoneDone ? (me?.phone ? 'Telefon numaran kaydedildi.' : 'Telefon numaran silindi.') : null}
        </Notice>
        <Notice kind="error" compact>
          {phoneTask.error}
        </Notice>
        <form onSubmit={savePhone} noValidate className="form-grid">
          <Field
            label="Telefon"
            type="tel"
            autoComplete="tel"
            maxLength={21}
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            error={phoneErr}
            hint="Hakkında ölüm belgesi sunulursa yönetici, belge doğru mu diye sana bu numaradan ulaşabilir."
          />
          <div className="btn-cell">
            <button type="submit" disabled={!!phoneTask.busy || !!phoneErr || phone.trim() === (me?.phone ?? '')}>
              Kaydet
            </button>
          </div>
        </form>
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
