/**
 * FR-4.2.6: Web Crypto'da AES-GCM, RSA-OAEP ve SHA-256 yoksa kasa, varlık, parça ve görüntüleme
 * işlemleri başlatılmaz. Sunucu tarafı şifrelemeye asla geçilmez.
 */

/** Eşzamanlı ön denetim: crypto.subtle ve getRandomValues var mı. */
export function checkSupport(): boolean {
  const c = (globalThis as { crypto?: Crypto }).crypto;
  return !!(
    c &&
    typeof c.getRandomValues === 'function' &&
    c.subtle &&
    typeof c.subtle.encrypt === 'function' &&
    typeof c.subtle.digest === 'function' &&
    typeof c.subtle.generateKey === 'function'
  );
}

/** Asıl denetim: üç algoritma gerçekten çalışıyor mu. */
export async function probeSupport(): Promise<boolean> {
  if (!checkSupport()) return false;
  try {
    const s = crypto.subtle;
    await s.digest('SHA-256', new Uint8Array([1]));
    const aes = await s.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const ct = await s.encrypt({ name: 'AES-GCM', iv }, aes, new Uint8Array([1, 2, 3]));
    await s.decrypt({ name: 'AES-GCM', iv }, aes, ct);
    const rsa = (await s.generateKey(
      { name: 'RSA-OAEP', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' },
      false,
      ['encrypt', 'decrypt'],
    )) as CryptoKeyPair;
    const rct = await s.encrypt({ name: 'RSA-OAEP' }, rsa.publicKey, new Uint8Array([1]));
    await s.decrypt({ name: 'RSA-OAEP' }, rsa.privateKey, rct);
    return true;
  } catch {
    return false;
  }
}
