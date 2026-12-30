/**
 * KVKK aydınlatma metni: herkese açık sayfa ve giriş engeli. Kasa sahibi, mirasçı ve güvenilir kişi güncel metin için
 * “Okudum, anladım” kutusunu işaretlemeden sisteme giremez; engel sunucuda da uygulanır (backend/src/auth/notice.ts).
 * 2026/347 sayılı ilke kararı gereği kutu açık rıza değildir ve “onaylıyorum / kabul ediyorum” denmez.
 */
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { type MeResponse, type PrivacyNotice } from '@dm/shared';
import { errorText, get, post } from '../api';
import { ProfileFields, useProfile } from '../profile';
import { useSession } from '../session';
import { Check, Loading, Notice, useTask } from '../ui';
import { Brand } from '../layout';

export function NoticeCheck({ checked, onChange, link, error }: { checked: boolean; onChange(v: boolean): void; link?: boolean; error?: string | null }) {
  return (
    <Check
      checked={checked}
      onChange={onChange}
      error={error}
      label={
        <>
          {link ? (
            <Link to="/aydinlatma" target="_blank" rel="noopener">
              Aydınlatma metnini
            </Link>
          ) : (
            'Aydınlatma metnini'
          )}{' '}
          okudum, anladım. <span className="req">(zorunlu)</span>
        </>
      }
    />
  );
}

function useNotice() {
  const [notice, setNotice] = useState<PrivacyNotice | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    get<PrivacyNotice>('/privacy-notice').then(setNotice, (e) => setError(errorText(e)));
  }, []);
  return { notice, error };
}

function NoticeText({ n }: { n: PrivacyNotice }) {
  return (
    <div className="notice-doc">
      {n.sections.map((s) => (
        <section key={s.heading}>
          <h2>{s.heading}</h2>
          {s.rows && (
            <dl className="notice-rows">
              {s.rows.map((r) => (
                <div key={r.who + r.data}>
                  <dt>{r.who}</dt>
                  <dd>
                    <strong>{r.data}</strong>
                    <span>{r.purpose}</span>
                    <span className="muted">Hukuki sebep: {r.basis}</span>
                  </dd>
                </div>
              ))}
            </dl>
          )}
          {s.paragraphs?.map((p) => <p key={p}>{p}</p>)}
          {s.items && (
            <ul>
              {s.items.map((i) => (
                <li key={i}>{i}</li>
              ))}
            </ul>
          )}
        </section>
      ))}
    </div>
  );
}

const NoticeHead = ({ n }: { n: PrivacyNotice }) => (
  <header>
    <Brand />
    <h1>{n.title}</h1>
    <p className="muted">Sürüm {n.version}</p>
  </header>
);

/** Oturumsuz da açılır (kayıt formu ve e-postalardaki bağlantı); yazdırılabilir */
export function NoticePage() {
  const { notice, error } = useNotice();
  return (
    <main id="icerik" className="notice-page">
      <Notice kind="error">{error}</Notice>
      {!notice && !error && <Loading />}
      {notice && (
        <>
          <NoticeHead n={notice} />
          <div className="actions no-print">
            <button type="button" className="secondary" onClick={() => window.print()}>
              Yazdır veya PDF kaydet
            </button>
          </div>
          <NoticeText n={notice} />
        </>
      )}
    </main>
  );
}

/** Oturum açıldı ama güncel metin okunmadı: başka hiçbir sayfa gösterilmez */
export function NoticeGate() {
  const { me, setSession, logout } = useSession();
  const { notice, error } = useNotice();
  const profile = useProfile();
  const [read, setRead] = useState(false);
  const [touched, setTouched] = useState(false);
  const task = useTask();
  const needProfile = !!me?.profileRequired;

  const proceed = () => {
    setTouched(true);
    if (!read || !notice || (needProfile && !profile.valid)) return;
    void task.run(async () => {
      await post('/account/privacy-notice', { version: notice.version, read: true, ...(needProfile ? profile.value : {}) });
      setSession(await get<MeResponse>('/auth/me'));
    });
  };

  return (
    <main id="icerik" className="notice-page">
      <Notice kind="error">{error ?? task.error}</Notice>
      {!notice && !error && <Loading />}
      {notice && (
        <>
          <NoticeHead n={notice} />
          <p className="lead">Devam etmeden önce metni oku. Sayfanın sonundaki kutuyu işaretlemeden sisteme girilemez.</p>
          <NoticeText n={notice} />
          <div className="card notice-confirm">
            {needProfile && (
              <>
                <p>Hesabında ad soyad ve doğum tarihi eksik. Devam etmek için tamamla.</p>
                <ProfileFields p={profile} touched={touched} />
              </>
            )}
            <NoticeCheck checked={read} onChange={setRead} />
            <div className="actions">
              <button type="button" disabled={!read || !!task.busy} onClick={proceed}>
                Devam et
              </button>
              <button type="button" className="secondary" onClick={() => void logout()} disabled={!!task.busy}>
                Çıkış yap
              </button>
            </div>
          </div>
        </>
      )}
    </main>
  );
}
