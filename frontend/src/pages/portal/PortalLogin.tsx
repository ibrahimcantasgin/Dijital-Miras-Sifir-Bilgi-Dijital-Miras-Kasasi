/** Mirasçı ve güvenilir kişi girişi: e-postaya 10 dakika geçerli 6 haneli kod (FR-4.7.1). */
import { useState, type FormEvent } from 'react';
import { Navigate, useNavigate } from 'react-router-dom';
import { normalizeEmail, OTP_TTL_MINUTES, Role, type MeResponse } from '@dm/shared';
import { post } from '../../api';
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
    <div className="card" style={{ maxWidth: 520, margin: '0 auto' }}>
      <h1>Mirasçı ve güvenilir kişi portalı</h1>
      <LegalNotice />
      <Notice kind="error">{task.error}</Notice>
      {!sent ? (
        <form onSubmit={request}>
          <Field label="E-posta" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} hint="Kasa sahibinin sizi kaydettiği e-posta adresi." />
          {task.busy && <Progress text="Kod isteniyor…" />}
          <div className="actions">
            <button type="submit" disabled={!!task.busy}>
              Kod gönder
            </button>
          </div>
        </form>
      ) : (
        <form onSubmit={verify}>
          <Notice kind="info">
            Bu adres kayıtlıysa {OTP_TTL_MINUTES} dakika geçerli 6 haneli bir kod gönderildi. E-postanızı denetleyin.
          </Notice>
          <Field label="Giriş kodu" required inputMode="numeric" autoComplete="one-time-code" pattern="\d{6}" maxLength={6} value={code} onChange={(e) => setCode(e.target.value)} />
          {task.busy && <Progress text="Kod doğrulanıyor…" />}
          <div className="actions">
            <button type="button" className="secondary" onClick={() => setSent(false)}>
              Başka adres
            </button>
            <button type="submit" disabled={!!task.busy || code.trim().length !== 6}>
              Giriş yap
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
