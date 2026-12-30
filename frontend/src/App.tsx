/** Yönlendirme ve rol bazlı yerleşim (AK-01). Oturumlu sayfalar yan menülü iskelette, giriş sayfaları ayrı yerleşimde. */
import { lazy, Suspense, useEffect, useState, type ReactNode } from 'react';
import { Link, Navigate, Route, Routes } from 'react-router-dom';
import { Role } from '@dm/shared';
import { checkSupport } from '@dm/crypto';
import { DEMO } from './api';
import { useSession } from './session';
import { Loading, Notice } from './ui';
import { AppShell, AuthLayout } from './layout';
import { LoginPage, RegisterPage, VerifyEmailPage } from './pages/public';
import { NoticeGate, NoticePage } from './pages/PrivacyNotice';
import { UnlockPage } from './pages/owner/Unlock';
import { VaultsPage } from './pages/owner/Vaults';
import { VaultDetailPage } from './pages/owner/VaultDetail';
import { AddAssetPage } from './pages/owner/AddAsset';
import { HeirsPage } from './pages/owner/Heirs';
import { TrusteesPage } from './pages/owner/Trustees';
import { LivenessPage } from './pages/owner/Liveness';
import { SecurityPage } from './pages/owner/Security';
import { PortalLoginPage } from './pages/portal/PortalLogin';
import { HeirVaultsPage, HeirClaimsPage, HelpPage } from './pages/portal/Heir';
import { ClaimStatusPage } from './pages/portal/ClaimStatus';
import { ClaimViewPage } from './pages/portal/ClaimView';
import { VaultOpenPage } from './pages/portal/VaultOpen';
import { TrusteeClaimsPage } from './pages/portal/Trustee';
import { AuditPage } from './pages/admin/Audit';
import { CertificateDecisionPage, CertificatesPage } from './pages/admin/Certificates';

// Demo paneli yalnız `npm run dev:demo` ile yüklenir; üretim derlemesinde bu dal hiç yer almaz
const DemoBar = DEMO ? lazy(() => import('./demo/DemoBar')) : null;

/** Sahip sayfaları: oturum, okunmuş güncel aydınlatma metni ve bellekte KEK gerekir */
function OwnerOnly({ children }: { children: ReactNode }) {
  const { me, kek } = useSession();
  if (!me) return <Navigate to="/giris" replace />;
  if (me.role !== Role.SAHIP) return <Navigate to="/" replace />;
  if (me.noticeRequired) return <NoticeGate />;
  if (!kek)
    return (
      <AuthLayout>
        <UnlockPage />
      </AuthLayout>
    );
  return <AppShell>{children}</AppShell>;
}

function RoleOnly({ role, children, login }: { role: Role; children: ReactNode; login: string }) {
  const { me } = useSession();
  if (!me) return <Navigate to={login} replace />;
  if (me.role !== role) return <Navigate to="/" replace />;
  if (me.noticeRequired) return <NoticeGate />;
  return <AppShell>{children}</AppShell>;
}

function Home() {
  const { me } = useSession();
  if (!me) return <Navigate to="/giris" replace />;
  if (me.role === Role.SAHIP) return <Navigate to="/kasalar" replace />;
  if (me.role === Role.YONETICI) return <Navigate to="/denetim" replace />;
  return <Navigate to={me.isHeir ? '/portal/kasalar' : me.isTrustee ? '/portal/acik-talepler' : '/portal/yardim'} replace />;
}

/** Yardım sayfası oturumsuz da açılır (e-postadaki bağlantı) */
function HelpRoute() {
  const { me } = useSession();
  return me && !me.noticeRequired ? (
    <AppShell>
      <HelpPage />
    </AppShell>
  ) : (
    <AuthLayout>
      <HelpPage />
    </AuthLayout>
  );
}

const owner = (el: ReactNode) => <OwnerOnly>{el}</OwnerOnly>;
const portal = (el: ReactNode) => (
  <RoleOnly role={Role.PORTAL} login="/portal">
    {el}
  </RoleOnly>
);
const admin = (el: ReactNode) => (
  <RoleOnly role={Role.YONETICI} login="/giris">
    {el}
  </RoleOnly>
);
const auth = (el: ReactNode) => <AuthLayout>{el}</AuthLayout>;

export function App() {
  const { loading, expired } = useSession();
  const [supported, setSupported] = useState(true);
  // Demo panelindeki bir eylem sayfaların verisini yeniden yükletmek için rotaları yeniden kurar
  const [demoKey, setDemoKey] = useState(0);
  useEffect(() => setSupported(checkSupport()), []);
  useEffect(() => {
    if (!DEMO) return;
    const h = () => setDemoKey((k) => k + 1);
    window.addEventListener('dm-demo-refresh', h);
    return () => window.removeEventListener('dm-demo-refresh', h);
  }, []);
  return (
    <>
      <a href="#icerik" className="sr-only-focusable">
        İçeriğe geç
      </a>
      {(!supported || expired) && (
        <div style={{ padding: '1rem 1rem 0' }}>
          {!supported && (
            // FR-4.2.6: Web Crypto yoksa şifreleme işlemleri başlatılmaz; sunucu tarafı şifrelemeye geçilmez
            <Notice kind="error" compact>
              Tarayıcın gerekli şifreleme özelliklerini desteklemiyor. Chrome, Edge, Firefox 120 veya Safari 17 ve üzeri bir tarayıcı kullan.
            </Notice>
          )}
          {expired && (
            <Notice kind="warning" compact>
              Oturumun hareketsizlik nedeniyle kapandı. Lütfen yeniden giriş yap.
            </Notice>
          )}
        </div>
      )}
      {loading ? (
        <AuthLayout>
          <Loading />
        </AuthLayout>
      ) : (
        <Routes key={demoKey}>
          <Route path="/" element={<Home />} />
          <Route path="/giris" element={auth(<LoginPage />)} />
          <Route path="/kayit" element={auth(<RegisterPage />)} />
          <Route path="/dogrula" element={auth(<VerifyEmailPage />)} />
          <Route path="/aydinlatma" element={<NoticePage />} />
          <Route path="/kasalar" element={owner(<VaultsPage />)} />
          <Route path="/kasalar/:id" element={owner(<VaultDetailPage />)} />
          <Route path="/kasalar/:id/varlik-ekle" element={owner(<AddAssetPage />)} />
          <Route path="/mirascilar" element={owner(<HeirsPage />)} />
          <Route path="/guvenilir-kisiler" element={owner(<TrusteesPage />)} />
          <Route path="/yasam-kaniti" element={owner(<LivenessPage />)} />
          <Route path="/guvenlik" element={owner(<SecurityPage />)} />
          <Route path="/portal" element={auth(<PortalLoginPage />)} />
          <Route path="/portal/kasalar" element={portal(<HeirVaultsPage />)} />
          <Route path="/portal/kasa/:id" element={portal(<VaultOpenPage />)} />
          <Route path="/portal/talepler" element={portal(<HeirClaimsPage />)} />
          <Route path="/portal/talep/:id" element={portal(<ClaimStatusPage />)} />
          <Route path="/portal/talep/:id/icerik" element={portal(<ClaimViewPage />)} />
          <Route path="/portal/acik-talepler" element={portal(<TrusteeClaimsPage />)} />
          <Route path="/portal/yardim" element={<HelpRoute />} />
          <Route path="/denetim" element={admin(<AuditPage />)} />
          <Route path="/belge-basvurulari" element={admin(<CertificatesPage />)} />
          <Route path="/belge-basvurulari/:id" element={admin(<CertificateDecisionPage />)} />
          <Route
            path="*"
            element={auth(
              <>
                <h1>Sayfa bulunamadı</h1>
                <p className="lead">
                  <Link to="/">Ana sayfaya dön</Link>
                </p>
              </>,
            )}
          />
        </Routes>
      )}
      {DemoBar && (
        <Suspense fallback={null}>
          <DemoBar />
        </Suspense>
      )}
    </>
  );
}
