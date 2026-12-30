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

/** Yüklenen belgenin uzantısı. Dosya adına değil içeriğe bakılır; tanınmayan içerik "bin" olur. */
export function fileExtension(bytes: Uint8Array): string {
  const head = Array.from(bytes.subarray(0, 12), (b) => String.fromCharCode(b)).join('');
  if (head.startsWith('%PDF-')) return 'pdf';
  if (head.startsWith('\xff\xd8\xff')) return 'jpg';
  if (head.startsWith('\x89PNG')) return 'png';
  if (head.startsWith('GIF8')) return 'gif';
  if (head.startsWith('RIFF') && head.endsWith('WEBP')) return 'webp';
  if (/^ftyp(heic|heix|mif1)/.test(head.slice(4))) return 'heic';
  if (head.startsWith('\xd0\xcf\x11\xe0')) return 'doc';
  if (head.startsWith('PK\x03\x04')) {
    // Office dosyaları ZIP'tir; içindeki klasör adları türü belli eder
    const names = new TextDecoder('latin1').decode(bytes);
    return names.includes('word/') ? 'docx' : names.includes('xl/') ? 'xlsx' : names.includes('ppt/') ? 'pptx' : 'zip';
  }
  try {
    return bytes.includes(0) ? 'bin' : (new TextDecoder('utf-8', { fatal: true }).decode(bytes), 'txt');
  } catch {
    return 'bin';
  }
}
