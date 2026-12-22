/**
 * Sayfa yenilenince KEK bellekten silinir; sunucu oturumu sürse de kasaları açmak için ana parola yeniden istenir.
 * Ayrıca aydınlatma metni sürümü değiştiyse yeniden onay alınır (Dİ-6.1.6).
 */
import { useEffect, useState, type FormEvent } from 'react';
import { CONSENT_VERSION, type ConsentResponse, type MeResponse } from '@dm/shared';
import { deriveForAccount } from '@dm/crypto';
import { DEMO, get, post, errorText } from '../../api';
import { ProfileFields, useProfile } from '../../profile';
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

export function ConsentRenew() {
  const { me, setSession } = useSession();
  const profile = useProfile();
  const [touched, setTouched] = useState(false);
  const needProfile = !!me?.profileRequired;
  const [c, setC] = useState<ConsentResponse | null>(null);
  const [ok, setOk] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    get<ConsentResponse>('/consent').then(setC, (e) => setErr(errorText(e)));
  }, []);
  return (
    <>
      <h1>Aydınlatma metni güncellendi</h1>
      <p className="lead">Devam etmeden önce güncel aydınlatma metnini okuyup onayla.</p>
      <Notice kind="error" compact>
        {err}
      </Notice>
      {c && <div className="consent-text">{c.text}</div>}
      {needProfile && (
        <div style={{ marginTop: '1.4rem' }}>
          <p>Hesabında ad soyad ve doğum tarihi eksik. Devam etmek için tamamla.</p>
          <ProfileFields p={profile} touched={touched} />
        </div>
      )}
      <div className="check" style={{ marginTop: '1rem' }}>
        <input id="c2" type="checkbox" checked={ok} onChange={(e) => setOk(e.target.checked)} />
        <label htmlFor="c2">
          Okudum ve onaylıyorum. <span className="req">(zorunlu)</span>
        </label>
      </div>
      <div className="actions">
        <button
          type="button"
          disabled={!ok}
          onClick={async () => {
            setTouched(true);
            if (needProfile && !profile.valid) return;
            try {
              await post('/account/consent', { version: c?.version ?? CONSENT_VERSION, ...(needProfile ? profile.value : {}) });
              setSession(await get<MeResponse>('/auth/me'));
            } catch (e) {
              setErr(errorText(e));
            }
          }}
        >
          Onayla ve devam et
        </button>
      </div>
    </>
  );
}
