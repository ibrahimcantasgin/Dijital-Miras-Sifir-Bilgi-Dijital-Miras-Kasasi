/**
 * Parça kartı (FR-4.4.6, FR-4.8.1). Sürüm 1.0'da sahip kartı indirip güvenilir kişiye kendisi iletir (BK-01).
 *
 * Parça kodu biçimi:  DM1-<kasaKısaKimliği>-<sürüm>-<indeks>-<parça>-<crc32>
 *   DM1        biçim sürümü
 *   kasa kısa kimliği  8 onaltılık karakter, büyük harf
 *   sürüm      anahtar sürümü (1, 2, ...)
 *   indeks     parça indeksi (1..10)
 *   parça      secrets.js-grempe parça değeri (onaltılık)
 *   crc32      önceki kısımların CRC-32'si, 8 onaltılık karakter (yazım hatası denetimi)
 */
import { crc32, utf8 } from './encoding.js';
import { CryptoError } from './errors.js';
import { shareIndex } from './shamir.js';

export interface ShareCard {
  vaultShortId: string;
  version: number;
  index: number;
  share: string;
}

const CODE_RE = /DM1-([0-9A-F]{8})-(\d{1,6})-(\d{1,2})-([0-9a-f]{10,200})-([0-9a-f]{8})/;

function checksum(body: string): string {
  return crc32(utf8(body)).toString(16).padStart(8, '0');
}

export function encodeShareCode(card: ShareCard): string {
  const body = `DM1-${card.vaultShortId.toUpperCase()}-${card.version}-${card.index}-${card.share.toLowerCase()}`;
  return `${body}-${checksum(body)}`;
}

export function encodeShareCard(card: ShareCard): string {
  return [
    'DİJİTAL MİRAS — ANAHTAR PARÇA KARTI',
    '',
    `Kasa kısa kimliği : ${card.vaultShortId.toUpperCase()}`,
    `Anahtar sürümü    : ${card.version}`,
    `Parça indeksi     : ${card.index}`,
    '',
    'Parça kodu:',
    encodeShareCode(card),
    '',
    'Bu kartı güvenli bir yerde saklayın ve kimseyle paylaşmayın.',
    'Kart tek başına kasayı açmaz; kasa açıldığında ve bir mirasçı talep oluşturduğunda size e-posta gelir.',
    'Kodu yalnızca Dijital Miras portalındaki "Parçayı Sun" ekranına girin.',
    '',
  ].join('\n');
}

/** Kart metninden veya yalnız parça kodundan ShareCard çıkarır. */
export function parseShareCard(text: string): ShareCard {
  const m = CODE_RE.exec(text.replace(/\s+/g, ''));
  if (!m) throw new CryptoError('KART_BICIMI', 'Parça kodu okunamadı.');
  const [, shortId, version, index, share, crc] = m;
  const body = `DM1-${shortId}-${version}-${index}-${share}`;
  if (checksum(body) !== crc) throw new CryptoError('KART_BICIMI', 'Parça kodunda yazım hatası var.');
  let embedded: number;
  try {
    embedded = shareIndex(share);
  } catch {
    throw new CryptoError('KART_BICIMI', 'Parça kodu okunamadı.');
  }
  if (embedded !== Number(index)) throw new CryptoError('KART_BICIMI', 'Parça indeksi tutarsız.');
  return { vaultShortId: shortId, version: Number(version), index: Number(index), share };
}
