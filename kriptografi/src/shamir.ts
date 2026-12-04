/**
 * Shamir'in Gizli Paylaşım Şeması (FR-4.4.2–4.4.5, FR-4.9.4–4.9.5).
 * Uygulama: secrets.js-grempe 2.0 (GF(2^8)). Rastgelelik Web Crypto getRandomValues'tan gelir.
 */
import secrets from 'secrets.js-grempe';
import { isValidThreshold } from '@dm/shared';
import { exportKeyHex, importKeyHex } from './vault.js';
import { toHex, utf8 } from './encoding.js';
import { CryptoError } from './errors.js';

/** Parça: indeks (1..N) ve secrets.js biçimindeki onaltılık değer. */
export interface Share {
  index: number;
  value: string;
}

// secrets.js'in kendi RNG seçimine bırakmadan, her ortamda Web Crypto CSPRNG kullanılır.
// Paketin kendi .d.ts dosyası yalnız hazır RNG adlarını tanımlar; çalışma anında fonksiyon da kabul edilir.
(secrets.setRNG as unknown as (rng: (bits: number) => string) => boolean)((bits: number) => {
  const bytes = new Uint8Array(Math.ceil(bits / 8));
  globalThis.crypto.getRandomValues(bytes);
  let s = '';
  for (const b of bytes) s += b.toString(2).padStart(8, '0');
  return s.slice(0, bits);
});

export function shareIndex(value: string): number {
  return secrets.extractShareComponents(value).id;
}

/** Kasa anahtarını, herhangi K parçası anahtarı verecek biçimde N parçaya böler. */
export async function splitKey(key: CryptoKey, k: number, n: number): Promise<Share[]> {
  if (!isValidThreshold(k, n)) throw new CryptoError('ESIK_GECERSIZ', 'Eşik 2 ≤ K ≤ N ≤ 10 olmalıdır.');
  const hex = await exportKeyHex(key);
  const values: string[] = secrets.share(hex, n, k);
  return values.map((value) => ({ index: shareIndex(value), value }));
}

/**
 * Parçalardan anahtarı yeniden oluşturur. K'dan az parça verilirse Shamir yapısı gereği
 * farklı (yanlış) bir anahtar çıkar; bu anahtarla GCM doğrulaması başarısız olur (FR-4.4.3).
 */
export async function combineShares(shares: (Share | string)[]): Promise<CryptoKey> {
  const values = shares.map((s) => (typeof s === 'string' ? s : s.value));
  if (values.length < 2) throw new CryptoError('PARCA_YETERSIZ', 'En az iki parça gerekir.');
  const hex: string = secrets.combine(values);
  // secrets.js baştaki sıfırları atabilir; anahtar 32 bayt olmalı
  return importKeyHex(hex.padStart(64, '0').slice(-64));
}

/** FR-4.4.5: parçanın SHA-256 taahhüt özeti (küçük harf onaltılık). */
export async function commitShare(share: Share | string): Promise<string> {
  const value = typeof share === 'string' ? share : share.value;
  return toHex(await crypto.subtle.digest('SHA-256', utf8(value)));
}
