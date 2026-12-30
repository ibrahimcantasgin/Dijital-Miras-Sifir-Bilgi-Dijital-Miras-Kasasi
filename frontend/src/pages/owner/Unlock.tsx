/**
 * Sayfa yenilenince KEK bellekten silinir; sunucu oturumu sürse de kasaları açmak için ana parola yeniden istenir.
 * Bu doğrulama da giriş sayılır ve yaşam sayacını baştan başlatır.
 */
import { useState, type FormEvent } from 'react';
import { deriveForAccount } from '@dm/crypto';
import { DEMO, post } from '../../api';
import { useSession } from '../../session';
import { Field, Notice, Progress, useTask } from '../../ui';

export function UnlockPage() {
  const { me, setKek, logout } = useSession();
  const [password, setPassword] = useState('');
  const { busy, error, run } = useTask();
  const submit = (e: FormEvent) => {
    e.preventDefault();
    void run(async (step) => {
      step('Ana paroladan anahtar türetiliyor…', 40);
      const { authVerifier, kek } = await deriveForAccount(me!.email, password);
      step('Doğrulanıyor…', 80);
      await post('/auth/reauth', { authVerifier });
      if (DEMO) {
        const { ensureOwnerSeed } = await import('../../demo/server');
        await ensureOwnerSeed(kek, me!.email);
      }
      setPassword('');
      setKek(kek);
    });
  };
  return (
    <>
      <h1>Kasalarının kilidini aç</h1>
      <p className="lead">
        Güvenliğin için şifreleme anahtarları yalnız bu sekmenin belleğinde tutulur. Devam etmek için ana parolanı gir ({me?.email}).
      </p>
      <Notice kind="error" compact>
        {error}
      </Notice>
      <form onSubmit={submit}>
        <Field label="Ana parola" type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
        {busy && <Progress text={busy.text} value={busy.value} />}
        <button type="submit" className="block" disabled={!!busy || !password}>
          Kilidi Aç
        </button>
      </form>
      <div className="auth-links">
        <button type="button" className="link" onClick={() => void logout()}>
          Farklı hesapla giriş yap
        </button>
      </div>
    </>
  );
}
