/** Yönlendirme ve rol menüsü (AK-01). */
import { useEffect, useState, type ReactNode } from 'react';
import { Link, Navigate, NavLink, Route, Routes, useNavigate } from 'react-router-dom';
import { Role } from '@dm/shared';
import { checkSupport } from '@dm/crypto';
import { useSession } from './session';
import { Notice } from './ui';
import { ConsentPage, LoginPage, RegisterPage, VerifyEmailPage } from './pages/public';
import { ConsentRenew, UnlockPage } from './pages/owner/Unlock';
import { VaultsPage } from './pages/owner/Vaults';
import { VaultDetailPage } from './pages/owner/VaultDetail';
import { HeirsPage } from './pages/owner/Heirs';
import { TrusteesPage } from './pages/owner/Trustees';
import { LivenessPage } from './pages/owner/Liveness';
import { SecurityPage } from './pages/owner/Security';
import { PortalLoginPage } from './pages/portal/PortalLogin';
import { HeirVaultsPage, HeirClaimsPage, HelpPage } from './pages/portal/Heir';
import { ClaimViewPage } from './pages/portal/ClaimView';
import { TrusteeClaimsPage } from './pages/portal/Trustee';
import { AuditPage } from './pages/admin/Audit';

function menu(role: Role | undefined, isHeir: boolean, isTrustee: boolean): { to: string; label: string }[] {
  if (role === Role.SAHIP)
    return [
      { to: '/kasalar', label: 'Kasalarım' },
      { to: '/mirascilar', label: 'Mirasçılar' },
      { to: '/guvenilir-kisiler', label: 'Güvenilir Kişiler' },
      { to: '/yasam-kaniti', label: 'Yaşam Kanıtı' },
      { to: '/guvenlik', label: 'Güvenlik' },
    ];
  if (role === Role.YONETICI) return [{ to: '/denetim', label: 'Denetim Günlüğü' }];
  if (role === Role.PORTAL) {
    const items: { to: string; label: string }[] = [];
    if (isHeir) items.push({ to: '/portal/kasalar', label: 'Kasalarım' }, { to: '/portal/talepler', label: 'Taleplerim' });
    if (isTrustee) items.push({ to: '/portal/acik-talepler', label: 'Açık talepler' });
    items.push({ to: '/portal/yardim', label: 'Yardım' });
    return items;
  }
  return [];
}

function TopBar() {
  const { me, logout } = useSession();
  const nav = useNavigate();
  const items = menu(me?.role, !!me?.isHeir, !!me?.isTrustee);
  return (
    <header className="topbar">
      <Link className="brand" to="/">
        Dijital Miras
      </Link>
      {items.length > 0 && (
        <nav aria-label="Ana menü">
          {items.map((i) => (
            <NavLink key={i.to} to={i.to} className={({ isActive }) => (isActive ? 'active' : '')}>
              {i.label}
            </NavLink>
          ))}
        </nav>
      )}
      {me ? (
        <div className="row">
          <span className="who">{me.email}</span>
          <button
            type="button"
            onClick={async () => {
              const portal = me.role === Role.PORTAL;
              await logout();
              nav(portal ? '/portal' : '/giris');
            }}
          >
            Çıkış
          </button>
        </div>
      ) : (
        <nav aria-label="Giriş">
          <NavLink to="/giris">Sahip girişi</NavLink>
          <NavLink to="/portal">Mirasçı / güvenilir kişi</NavLink>
        </nav>
      )}
    </header>
  );
}

/** Sahip sayfaları: oturum, güncel aydınlatma onayı ve bellekte KEK gerekir */
function OwnerOnly({ children }: { children: ReactNode }) {
  const { me, kek } = useSession();
  if (!me) return <Navigate to="/giris" replace />;
  if (me.role !== Role.SAHIP) return <Navigate to="/" replace />;
  if (me.consentRequired) return <ConsentRenew />;
  if (!kek) return <UnlockPage />;
  return <>{children}</>;
}

function RoleOnly({ role, children, login }: { role: Role; children: ReactNode; login: string }) {
  const { me } = useSession();
  if (!me) return <Navigate to={login} replace />;
  if (me.role !== role) return <Navigate to="/" replace />;
  return <>{children}</>;
}

function Home() {
  const { me } = useSession();
  if (!me) return <Navigate to="/giris" replace />;
  if (me.role === Role.SAHIP) return <Navigate to="/kasalar" replace />;
  if (me.role === Role.YONETICI) return <Navigate to="/denetim" replace />;
  return <Navigate to={me.isHeir ? '/portal/kasalar' : me.isTrustee ? '/portal/acik-talepler' : '/portal/yardim'} replace />;
}

export function App() {
  const { loading, expired } = useSession();
  const [supported, setSupported] = useState(true);
  useEffect(() => setSupported(checkSupport()), []);
  return (
    <>
      <a href="#icerik" className="sr-only-focusable">
        İçeriğe geç
      </a>
      <TopBar />
      <main id="icerik">
        {!supported && (
          // FR-4.2.6: Web Crypto yoksa şifreleme işlemleri başlatılmaz; sunucu tarafı şifrelemeye geçilmez
          <Notice kind="error">
            Tarayıcınız gerekli şifreleme özelliklerini desteklemiyor. Chrome, Edge, Firefox 120 veya Safari 17 ve üzeri bir tarayıcı kullanın.
          </Notice>
        )}
        {expired && <Notice kind="warning">Oturumunuz hareketsizlik nedeniyle kapandı. Lütfen yeniden giriş yapın.</Notice>}
        {loading ? (
          <p role="status">Yükleniyor…</p>
        ) : (
          <Routes>
            <Route path="/" element={<Home />} />
            <Route path="/giris" element={<LoginPage />} />
            <Route path="/kayit" element={<RegisterPage />} />
            <Route path="/dogrula" element={<VerifyEmailPage />} />
            <Route path="/aydinlatma" element={<ConsentPage />} />
            <Route path="/kasalar" element={<OwnerOnly><VaultsPage /></OwnerOnly>} />
            <Route path="/kasalar/:id" element={<OwnerOnly><VaultDetailPage /></OwnerOnly>} />
            <Route path="/mirascilar" element={<OwnerOnly><HeirsPage /></OwnerOnly>} />
            <Route path="/guvenilir-kisiler" element={<OwnerOnly><TrusteesPage /></OwnerOnly>} />
            <Route path="/yasam-kaniti" element={<OwnerOnly><LivenessPage /></OwnerOnly>} />
            <Route path="/guvenlik" element={<OwnerOnly><SecurityPage /></OwnerOnly>} />
            <Route path="/portal" element={<PortalLoginPage />} />
            <Route path="/portal/kasalar" element={<RoleOnly role={Role.PORTAL} login="/portal"><HeirVaultsPage /></RoleOnly>} />
            <Route path="/portal/talepler" element={<RoleOnly role={Role.PORTAL} login="/portal"><HeirClaimsPage /></RoleOnly>} />
            <Route path="/portal/talep/:id" element={<RoleOnly role={Role.PORTAL} login="/portal"><ClaimViewPage /></RoleOnly>} />
            <Route path="/portal/acik-talepler" element={<RoleOnly role={Role.PORTAL} login="/portal"><TrusteeClaimsPage /></RoleOnly>} />
            <Route path="/portal/yardim" element={<HelpPage />} />
            <Route path="/denetim" element={<RoleOnly role={Role.YONETICI} login="/giris"><AuditPage /></RoleOnly>} />
            <Route
              path="*"
              element={
                <div className="card">
                  <h1>Sayfa bulunamadı</h1>
                  <Link to="/">Ana sayfaya dön</Link>
                </div>
              }
            />
          </Routes>
        )}
      </main>
    </>
  );
}
