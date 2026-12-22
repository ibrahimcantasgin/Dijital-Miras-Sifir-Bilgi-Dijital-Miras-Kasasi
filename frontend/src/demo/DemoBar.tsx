/** Demo modu paneli: sağ altta durur; demo sahnelerini hazırlar ve parça kodunu gösterir. Yalnız demo derlemesinde yüklenir. */
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Role } from '@dm/shared';
import { useSession } from '../session';
import { demoStartProcess, demoSubmitCertificate, demoTrusteeCodes, resetDemo } from './server';

export const DEMO_REFRESH = 'dm-demo-refresh';

export default function DemoBar() {
  const { me } = useSession();
  const nav = useNavigate();
  // Varsayılan olarak kapalı küçük bir etiket: sayfadaki düğmelerin önünü kapatmaz
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const codes = me?.role === Role.PORTAL ? demoTrusteeCodes() : [];

  const refresh = (to: string) => {
    setOpen(false);
    nav(to);
    window.dispatchEvent(new Event(DEMO_REFRESH));
  };

  return (
    <aside className={`demo-bar${open ? ' open' : ''}`} aria-label="Demo modu">
      <div className="demo-head">
        <strong>DEMO MODU</strong>
        <button type="button" className="link" onClick={() => setOpen(!open)} aria-expanded={open}>
          {open ? 'Gizle' : 'Demo araçları'}
        </button>
      </div>
      {open && (
        <div className="demo-body">
          <p>Sunucu yok; veriler yalnız bu sekmede tutulur. Şifreleme gerçektir.</p>
          {me?.role === Role.SAHIP && (
            <button type="button" className="secondary" onClick={() => (demoStartProcess(), refresh('/yasam-kaniti'))}>
              Onay sürecini başlat (15 gün kaldı)
            </button>
          )}
          {me?.role === Role.SAHIP && (
            <button
              type="button"
              className="secondary"
              onClick={() => (demoSubmitCertificate() ? refresh('/yasam-kaniti') : setMsg('Önce kasayı HAZIR yap; incelenen bir başvuru varken yenisi açılamaz.'))}
            >
              Ölüm belgesi sunulmuş gibi göster
            </button>
          )}
          {msg && <p role="status">{msg}</p>}
          {me?.role === Role.YONETICI && <p>Başvuru görmek için önce portala girip HAZIR kasaya bir PDF sun, sonra “admin” ile giriş yap.</p>}
          {me?.role === Role.PORTAL && codes.length > 0 && <p>Güvenilir kişi olarak parça kodların (önce “Kasalarım”dan talep oluştur, sonra “Açık Talepler”de kullan):</p>}
          {codes.map((c) => (
            <div key={c.code}>
              <p className="small">{c.ownerEmail}</p>
              <code className="demo-code">{c.code}</code>
              <button
                type="button"
                className="secondary"
                onClick={async () => {
                  await navigator.clipboard.writeText(c.code);
                  setCopied(c.code);
                  setTimeout(() => {
                    setCopied(null);
                    setOpen(false);
                  }, 1200);
                }}
              >
                {copied === c.code ? 'Kopyalandı ✓' : 'Kodu kopyala'}
              </button>
            </div>
          ))}
          <button
            type="button"
            className="link danger-link"
            onClick={() => {
              resetDemo();
              window.location.assign('/');
            }}
          >
            Demo verilerini sıfırla
          </button>
        </div>
      )}
    </aside>
  );
}
