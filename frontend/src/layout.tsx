/** Uygulama iskeleti: Figma'daki koyu yeşil yan menü (AK-01 rol menüsü) ve kimlik doğrulama yerleşimi. */
import type { ComponentType, ReactNode } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { LIVENESS_DAYS, Role } from '@dm/shared';
import { useSession } from './session';
import { initial, shortName } from './format';
import {
  IconCheck,
  IconDiamond,
  IconHeart,
  IconHeir,
  IconHelp,
  IconKey,
  IconList,
  IconLogout,
  IconShield,
  IconTarget,
  IconVault,
} from './icons';

interface Item {
  to: string;
  label: string;
  icon: ComponentType<{ className?: string }>;
  /** Bu önekle başlayan yollar da bu menü öğesini etkin yapar */
  match?: string[];
}

export function menuFor(role: Role | undefined, isHeir: boolean, isTrustee: boolean): Item[] {
  if (role === Role.SAHIP)
    return [
      { to: '/kasalar', label: 'Kasalarım', icon: IconVault },
      { to: '/mirascilar', label: 'Mirasçılar', icon: IconHeir },
      { to: '/guvenilir-kisiler', label: 'Güvenilir Kişiler', icon: IconTarget },
      { to: '/yasam-kaniti', label: 'Yaşam Kanıtı', icon: IconHeart },
      { to: '/guvenlik', label: 'Güvenlik', icon: IconKey },
    ];
  if (role === Role.YONETICI)
    return [
      { to: '/belge-basvurulari', label: 'Belge Başvuruları', icon: IconShield },
      { to: '/denetim', label: 'Denetim Günlüğü', icon: IconList },
    ];
  if (role === Role.PORTAL) {
    const items: Item[] = [];
    if (isHeir)
      items.push(
        { to: '/portal/kasalar', label: 'Kasalarım', icon: IconVault },
        { to: '/portal/talepler', label: 'Taleplerim', icon: IconList, match: ['/portal/talep/'] },
      );
    if (isTrustee) items.push({ to: '/portal/acik-talepler', label: 'Açık Talepler', icon: IconList });
    items.push({ to: '/portal/yardim', label: 'Yardım', icon: IconHelp });
    return items;
  }
  return [];
}

export function roleLabel(role: Role | undefined, isHeir: boolean, isTrustee: boolean): string {
  if (role === Role.SAHIP) return 'Kasa Sahibi';
  if (role === Role.YONETICI) return 'Sistem Yöneticisi';
  if (isHeir && isTrustee) return 'Mirasçı · Güvenilir Kişi';
  if (isHeir) return 'Mirasçı';
  if (isTrustee) return 'Güvenilir Kişi';
  return 'Portal';
}

function isActive(pathname: string, item: Item): boolean {
  if (pathname === item.to || pathname.startsWith(`${item.to}/`)) return true;
  return !!item.match?.some((m) => pathname.startsWith(m));
}

export function Brand() {
  return (
    <Link className="brand" to="/">
      <span className="brand-mark">
        <IconDiamond />
      </span>
      Dijital Miras
    </Link>
  );
}

function Sidebar() {
  const { me, logout } = useSession();
  const nav = useNavigate();
  const { pathname } = useLocation();
  if (!me) return null;
  const items = menuFor(me.role, me.isHeir, me.isTrustee);
  const name = shortName(me.email);
  return (
    <aside className="sidebar">
      <Brand />
      <nav className="nav" aria-label="Ana menü">
        {items.map((i) => {
          const active = isActive(pathname, i);
          return (
            <Link key={i.to} to={i.to} className={active ? 'active' : ''} aria-current={active ? 'page' : undefined}>
              <i.icon />
              {i.label}
            </Link>
          );
        })}
      </nav>
      <div className="sidebar-foot">
        <span className="avatar" aria-hidden="true">
          {initial(name)}
        </span>
        <div className="who">
          <strong title={me.email}>{name}</strong>
          <span>{roleLabel(me.role, me.isHeir, me.isTrustee)}</span>
        </div>
        <button
          type="button"
          className="icon-btn"
          title="Çıkış"
          onClick={async () => {
            const portal = me.role === Role.PORTAL;
            await logout();
            nav(portal ? '/portal' : '/giris');
          }}
        >
          <IconLogout />
          <span className="sr-only">Çıkış</span>
        </button>
      </div>
    </aside>
  );
}

export function AppShell({ children }: { children: ReactNode }) {
  return (
    <div className="shell">
      <Sidebar />
      <main id="icerik" className="content">
        <div className="content-inner">{children}</div>
      </main>
    </div>
  );
}

const POINTS = [
  'Varlıkların tarayıcında AES-256-GCM ile şifrelenir; ana parolan sunucuya gitmez.',
  'Ölüm belgesi doğrulanırsa bütün kasaların yetkili mirasçılarına doğrudan açılır.',
  `${LIVENESS_DAYS} gün hiç giriş yapmazsan güvenilir kişilerin anahtar parçalarını birleştirir. Her girişin sayacı baştan başlatır.`,
];

/** Giriş, kayıt ve portal girişi: solda tanıtım paneli, sağda form */
export function AuthLayout({ children }: { children: ReactNode }) {
  return (
    <div className="auth">
      <aside className="auth-side">
        <Brand />
        <div>
          <h2>Dijital varlıkların, sıfır bilgiyle güvende.</h2>
          <ul>
            {POINTS.map((p) => (
              <li key={p}>
                <IconCheck />
                <span>{p}</span>
              </li>
            ))}
          </ul>
        </div>
        <p className="small">Dijital Miras bir vasiyetname yerine geçmez, resmi ölüm tespiti yapmaz ve mirasçılık belgesi düzenlemez.</p>
      </aside>
      <main id="icerik" className="auth-main">
        <div className="auth-card">{children}</div>
      </main>
    </div>
  );
}
