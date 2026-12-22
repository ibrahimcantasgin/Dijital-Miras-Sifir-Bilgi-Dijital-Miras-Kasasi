/** Görüntüleme yardımcıları: tarih, e-posta maskeleme, kişi etiketi. Tümü saf fonksiyonlardır (test edilir). */
import { DAY_MS } from '@dm/shared';

const dayFmt = new Intl.DateTimeFormat('tr-TR', { timeZone: 'Europe/Istanbul', year: 'numeric', month: '2-digit', day: '2-digit' });

/** GG.AA.YYYY (Europe/Istanbul) */
export function formatDay(value: Date | string | number): string {
  return dayFmt.format(value instanceof Date ? value : new Date(value));
}

/** YYYY-AA-GG takvim gününü GG.AA.YYYY yazar (saat dilimi dönüşümü yok) */
export function formatDateOnly(d: string): string {
  return d.split('-').reverse().join('.');
}

/** Kalan tam gün (yukarı yuvarlanır; geçmişse 0) */
export function daysUntil(target: Date | string, now: Date | string): number {
  const diff = new Date(target).getTime() - new Date(now).getTime();
  return Math.max(0, Math.ceil(diff / DAY_MS));
}

/** "ahmet.kara@ornek.com" → "a***@ornek.com" (Figma: güvenilir kişi listesi) */
export function maskEmail(email: string): string {
  const at = email.indexOf('@');
  if (at < 1) return email;
  return `${email[0]}***${email.slice(at)}`;
}

/** Yan menü alt bilgisindeki kısa ad: "mehmet.y@ornek.com" → "mehmet.y" */
export function shortName(email: string): string {
  const at = email.indexOf('@');
  return at > 0 ? email.slice(0, at) : email;
}

export function initial(text: string): string {
  return (text.trim()[0] ?? '?').toLocaleUpperCase('tr-TR');
}

/**
 * Mirasçı yakınlığı sunucuya ayrı alan olarak gitmez: ad ile birlikte kasa anahtarıyla şifrelenen metne gömülür
 * (sıfır bilgi korunur, API değişmez). Eski kayıtlar düz ad olarak okunur.
 */
export interface HeirLabel {
  name: string;
  relation?: string;
}

export function encodeHeirLabel(l: HeirLabel): string {
  const name = l.name.trim();
  const relation = l.relation?.trim();
  return relation ? JSON.stringify({ n: name, r: relation }) : name;
}

export function decodeHeirLabel(text: string): HeirLabel {
  if (text.startsWith('{"n":')) {
    try {
      const o = JSON.parse(text) as { n?: unknown; r?: unknown };
      if (typeof o.n === 'string') return { name: o.n, relation: typeof o.r === 'string' ? o.r : undefined };
    } catch {
      /* düz ad */
    }
  }
  return { name: text };
}

export const RELATIONS = ['Eşi', 'Kızı', 'Oğlu', 'Annesi', 'Babası', 'Kardeşi', 'Torunu', 'Diğer yakını'];
