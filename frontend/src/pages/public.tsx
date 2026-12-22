/** Sahip girişi, hesap oluşturma (UC-01), e-posta doğrulama ve aydınlatma metni. */
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { CONSENT_VERSION, PASSWORD_MIN_LENGTH, Role, normalizeEmail, type ConsentResponse, type MeResponse } from '@dm/shared';
import { deriveForAccount } from '@dm/crypto';
import { DEMO, get, post, errorText } from '../api';
import { ProfileFields, useProfile } from '../profile';
import { useSession } from '../session';
import { Field, LegalNotice, Notice, Progress, useTask } from '../ui';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function LoginPage() {
  const { setSession } = useSession();
  const nav = useNavigate();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const { busy, error, run } = useTask();

  const submit = (e: FormEvent) => {
    e.preventDefault();
    void run(async (step) => {
      step('Ana paroladan anahtar türetiliyor…', 30);
      const { authVerifier, kek } = await deriveForAccount(email, password);
      step('Giriş yapılıyor…', 80);
      const me = await post<MeResponse>('/auth/login', { email: normalizeEmail(email), authVerifier });
      if (DEMO && me.role === Role.SAHIP) {
        step('Demo verileri hazırlanıyor…', 90);
        const { ensureOwnerSeed } = await import('../demo/server');
        await ensureOwnerSeed(kek, me.email);
      }
      setSession(me, me.role === Role.SAHIP ? kek : null);
      setPassword('');
      nav(me.role === Role.YONETICI ? '/denetim' : '/kasalar');
    });
  };

  return (
    <>
      <h1>Kasa sahibi girişi</h1>
      <p className="lead">Ana parolan bu cihazdan çıkmaz; yalnız ondan türetilen doğrulayıcı gönderilir.</p>
      {DEMO && (
        <Notice kind="info" compact>
          Demo modu: herhangi bir e-posta ve parola ile girebilirsin. “admin” ile başlayan e-posta yönetici olarak girer.
        </Notice>
      )}
      <Notice kind="error" compact>
        {error}
      </Notice>
      <form onSubmit={submit}>
        <Field label="E-posta" type="email" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} />
        <Field label="Ana parola" type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
        {busy && <Progress text={busy.text} value={busy.value} />}
        <button type="submit" className="block" disabled={!!busy}>
          Giriş Yap
        </button>
      </form>
      <div className="auth-links">
        <span>
          Hesabın yok mu? <Link to="/kayit">Hesap oluştur</Link>
        </span>
        <span>
          Mirasçı veya güvenilir kişiysen <Link to="/portal">portala e-posta koduyla gir</Link>.
        </span>
      </div>
    </>
  );
}

export function RegisterPage() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [password2, setPassword2] = useState('');
  const [consent, setConsent] = useState(false);
  const [touched, setTouched] = useState(false);
  const profile = useProfile();
  const [done, setDone] = useState(false);
  const [resent, setResent] = useState<string | null>(null);
  const { busy, error, run } = useTask();

  const errs = {
    email: !EMAIL_RE.test(email) ? 'Geçerli bir e-posta adresi gir (ör. ad@ornek.com).' : null,
    password: password.length < PASSWORD_MIN_LENGTH ? `Ana parola en az ${PASSWORD_MIN_LENGTH} karakter olmalıdır.` : null,
    password2: password2 !== password ? 'Parolalar eşleşmiyor; aynı parolayı iki kez yaz.' : null,
    consent: !consent ? 'Devam etmek için aydınlatma metnini onayla.' : null,
  };
  const valid = profile.valid && !Object.values(errs).some(Boolean);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    setTouched(true);
    if (!valid) return;
    void run(async (step) => {
      step('Ana paroladan anahtar türetiliyor…', 40);
      const { authVerifier } = await deriveForAccount(email, password);
      step('Hesap oluşturuluyor…', 80);
      await post('/auth/register', { email: normalizeEmail(email), authVerifier, ...profile.value, consentVersion: CONSENT_VERSION, consent: true });
      setPassword('');
      setPassword2('');
      setDone(true);
    });
  };

  if (done)
    return (
      <>
        <h1>E-postanı doğrula</h1>
        <Notice kind="success">
          Bu adres için hesap oluşturulabiliyorsa doğrulama bağlantısı gönderildi. Bağlantıyı açtıktan sonra giriş yapabilirsiniz.
        </Notice>
        <Notice kind="info">{resent}</Notice>
        <button
          type="button"
          className="secondary"
          onClick={async () => {
            try {
              await post('/auth/resend-verification', { email: normalizeEmail(email) });
              setResent('Doğrulama e-postası yeniden gönderildi.');
            } catch (e) {
              setResent(errorText(e));
            }
          }}
        >
          Yeniden gönder
        </button>
      </>
    );

  return (
    <>
      <h1>Hesap oluştur</h1>
      <p className="lead">Kasa sahibi hesabı. Ana parolan kasalarını açan tek anahtardır.</p>
      <LegalNotice />
      <Notice kind="error" compact>
        {error}
      </Notice>
      <form onSubmit={submit} noValidate>
        <ProfileFields p={profile} touched={touched} />
        <Field label="E-posta" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} error={touched ? errs.email : null} />
        <Field
          label="Ana parola"
          type="password"
          autoComplete="new-password"
          required
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          hint={`En az ${PASSWORD_MIN_LENGTH} karakter. Unutulursa kasa içeriği kurtarılamaz; sunucu parolanı bilmez.`}
          error={touched ? errs.password : null}
        />
        <Field label="Ana parola (tekrar)" type="password" autoComplete="new-password" required value={password2} onChange={(e) => setPassword2(e.target.value)} error={touched ? errs.password2 : null} />
        <div className={`check${touched && errs.consent ? ' field--error' : ''}`}>
          <input id="consent" type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} aria-invalid={touched && !!errs.consent} />
          <label htmlFor="consent">
            <Link to="/aydinlatma" target="_blank" rel="noopener">
              Aydınlatma metnini
            </Link>{' '}
            okudum ve kişisel verilerimin işlenmesini onaylıyorum. <span className="req">(zorunlu)</span>
          </label>
        </div>
        {touched && errs.consent && (
          <p className="field-error" role="alert">
            ✕ {errs.consent}
          </p>
        )}
        {busy && <Progress text={busy.text} value={busy.value} />}
        <button type="submit" className="block" disabled={!!busy || (touched && !valid)}>
          Hesap Oluştur
        </button>
      </form>
      <div className="auth-links">
        <span>
          Zaten hesabın var mı? <Link to="/giris">Giriş yap</Link>
        </span>
      </div>
    </>
  );
}

export function VerifyEmailPage() {
  const [params] = useSearchParams();
  const [state, setState] = useState<'bekliyor' | 'tamam' | 'hata'>('bekliyor');
  const [msg, setMsg] = useState('');
  const sentToken = useRef<string | null>(null);
  useEffect(() => {
    const token = params.get('token') ?? '';
    // Belirteç tek kullanımlıktır: aynı belirteç için isteği yalnız bir kez gönder (StrictMode efekti iki kez çalıştırır)
    if (sentToken.current === token) return;
    sentToken.current = token;
    post('/auth/verify-email', { token })
      .then(() => setState('tamam'))
      .catch((e) => {
        setMsg(errorText(e));
        setState('hata');
      });
  }, [params]);
  return (
    <>
      <h1>E-posta doğrulama</h1>
      {state === 'bekliyor' && <p role="status">Doğrulanıyor…</p>}
      {state === 'tamam' && (
        <Notice kind="success">
          E-posta adresiniz doğrulandı. <Link to="/giris">Giriş yapın</Link>.
        </Notice>
      )}
      {state === 'hata' && <Notice kind="error">{msg}</Notice>}
    </>
  );
}

export function ConsentPage() {
  const [c, setC] = useState<ConsentResponse | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    get<ConsentResponse>('/consent').then(setC, (e) => setErr(errorText(e)));
  }, []);
  return (
    <>
      <h1>Aydınlatma metni</h1>
      <Notice kind="error">{err}</Notice>
      {c && <div className="consent-text">{c.text}</div>}
    </>
  );
}
