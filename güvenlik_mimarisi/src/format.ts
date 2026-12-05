/**
 * Dİ-6.1.10: zamanlar UTC saklanır, Europe/Istanbul saatiyle GG.AA.YYYY SS:DD gösterilir;
 * listeler Türkçe alfabeyle sıralanır.
 */
const parts = new Intl.DateTimeFormat('tr-TR', {
  timeZone: 'Europe/Istanbul',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

export function formatDateTr(value: Date | string | number): string {
  const d = value instanceof Date ? value : new Date(value);
  const p: Record<string, string> = {};
  for (const { type, value: v } of parts.formatToParts(d)) p[type] = v;
  return `${p.day}.${p.month}.${p.year} ${p.hour}:${p.minute}`;
}

const collator = new Intl.Collator('tr', { sensitivity: 'base' });

export function compareTr(a: string, b: string): number {
  return collator.compare(a, b);
}

export function sortTr<T>(items: T[], key: (item: T) => string): T[] {
  return [...items].sort((x, y) => compareTr(key(x), key(y)));
}

export const DAY_MS = 24 * 60 * 60 * 1000;
