/** Mirasçı ve güvenilir kişi girişi: e-postaya 10 dakika geçerli 6 haneli kod (FR-4.7.1). */
import { useState, type FormEvent } from 'react';
import { Link, Navigate, useNavigate } from 'react-router-dom';
import { normalizeEmail, OTP_TTL_MINUTES, Role, type MeResponse } from '@dm/shared';
import { DEMO, post } from '../../api';
import { useSession } from '../../session';
import { Field, LegalNotice, Notice, Progress, useTask } from '../../ui';

export function PortalLoginPage() {
  const { me, setSession } = useSession();
  const nav = useNavigate();
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [sent, setSent] = useState(false);
  const task = useTask();

  if (me?.role === Role.PORTAL) return <Navigate to="/" replace />;

  const request = (e: FormEvent) => {
    e.preventDefault();
    void task.run(async () => {
      await post('/auth/otp/request', { email: normalizeEmail(email) });
      setSent(true);
    });
  };
  const verify = (e: FormEvent) => {
    e.preventDefault();
    void task.run(async () => {
      const m = await post<MeResponse>('/auth/otp/verify', { email: normalizeEmail(email), code: code.trim() });
      setSession(m, null);
      nav(m.isHeir ? '/portal/kasalar' : m.isTrustee ? '/portal/acik-talepler' : '/portal/yardim');
    });
  };

  return (
    <>
      <h1>Mirasçı ve güvenilir kişi portalı</h1>
      <p className="lead">Kasa sahibinin seni kaydettiği e-posta adresine tek kullanımlık bir giriş kodu göndereceğiz.</p>
      <LegalNotice />
      {DEMO && (
        <Notice kind="info" compact>
          Demo modu: herhangi bir e-posta ve herhangi 6 haneli kod (ör. 123456) ile girebilirsin. Hem mirasçı hem güvenilir kişi olarak girersin.
        </Notice>
      )}
      <Notice kind="error" compact>
        {task.error}
      </Notice>
      {!sent ? (
        <form onSubmit={request}>
          <Field label="E-posta" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
          {task.busy && <Progress text="Kod isteniyor…" />}
          <button type="submit" className="block" disabled={!!task.busy || !email}>
            Kod Gönder
          </button>
        </form>
      ) : (
        <form onSubmit={verify}>
          <Notice kind="info" compact>
            Bu adres kayıtlıysa {OTP_TTL_MINUTES} dakika geçerli 6 haneli bir kod gönderildi. E-postanı denetle.
          </Notice>
          <Field
            label="Giriş kodu"
            required
            inputMode="numeric"
            autoComplete="one-time-code"
            pattern="\d{6}"
            maxLength={6}
            value={code}
            onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
            style={{ letterSpacing: '0.4em', fontSize: '1.3rem' }}
          />
          {task.busy && <Progress text="Kod doğrulanıyor…" />}
          <div className="actions">
            <button type="submit" disabled={!!task.busy || code.trim().length !== 6}>
              Giriş Yap
            </button>
            <button type="button" className="secondary" onClick={() => setSent(false)}>
              Başka adres
            </button>
          </div>
        </form>
      )}
      <div className="auth-links">
        <span>
          Kasa sahibi misin? <Link to="/giris">Parolayla giriş yap</Link>
        </span>
        <span>
          <Link to="/portal/yardim">Portal nasıl çalışır?</Link>
        </span>
      </div>
    </>
  );
}
