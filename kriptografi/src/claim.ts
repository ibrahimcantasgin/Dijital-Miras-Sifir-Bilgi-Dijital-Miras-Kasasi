/**
 * Talep anahtar çifti (FR-4.7.5–4.7.6, FR-4.8.3, FR-4.9.3; BK-01 önerisi RSA-OAEP 3072 / SHA-256).
 * Anahtar çifti mirasçının tarayıcısında üretilir; özel anahtar sunucuya yalnızca talep parolasıyla
 * sarmalanmış gider. Güvenilir kişi parçasını bu açık anahtarla şifreleyerek sunar.
 */
import { concat, fromB64, fromUtf8, randomBytes, toB64, utf8 } from './encoding.js';
import { deriveWrappingKey } from './kdf.js';
import { CryptoError } from './errors.js';

const RSA_PARAMS: RsaHashedKeyGenParams = {
  name: 'RSA-OAEP',
  modulusLength: 3072,
  publicExponent: new Uint8Array([1, 0, 1]),
  hash: 'SHA-256',
};

export interface ClaimKeyPair {
  publicKey: CryptoKey;
  privateKey: CryptoKey;
  /** SPKI, Base64 */
  publicKeyB64: string;
}

export async function generateClaimKeyPair(): Promise<ClaimKeyPair> {
  const pair = (await crypto.subtle.generateKey(RSA_PARAMS, true, ['encrypt', 'decrypt'])) as CryptoKeyPair;
  const spki = await crypto.subtle.exportKey('spki', pair.publicKey);
  return { publicKey: pair.publicKey, privateKey: pair.privateKey, publicKeyB64: toB64(spki) };
}

/** Base64(tuz[16] || iv[12] || AES-GCM(pkcs8)); anahtar Argon2id(talep parolası, tuz). */
export async function wrapPrivateKey(privateKey: CryptoKey, claimPassword: string): Promise<string> {
  const pkcs8 = new Uint8Array(await crypto.subtle.exportKey('pkcs8', privateKey));
  const salt = randomBytes(16);
  const iv = randomBytes(12);
  const key = await deriveWrappingKey(claimPassword, salt);
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, pkcs8));
  pkcs8.fill(0);
  return toB64(concat(salt, iv, ct));
}

export async function unwrapPrivateKey(wrapped: string, claimPassword: string): Promise<CryptoKey> {
  const bytes = fromB64(wrapped);
  const salt = bytes.subarray(0, 16);
  const iv = bytes.subarray(16, 28);
  const ct = bytes.subarray(28);
  const key = await deriveWrappingKey(claimPassword, salt);
  let pkcs8: ArrayBuffer;
  try {
    pkcs8 = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, ct);
  } catch {
    throw new CryptoError('PAROLA_HATALI', 'Talep parolası hatalı.');
  }
  return crypto.subtle.importKey('pkcs8', pkcs8, { name: 'RSA-OAEP', hash: 'SHA-256' }, false, ['decrypt']);
}

export async function importClaimPublicKey(publicKeyB64: string): Promise<CryptoKey> {
  return crypto.subtle.importKey('spki', fromB64(publicKeyB64), { name: 'RSA-OAEP', hash: 'SHA-256' }, false, [
    'encrypt',
  ]);
}

/** Parça değerini talep açık anahtarıyla şifreler (FR-4.8.3). */
export async function encryptShareForClaim(share: string, publicKey: CryptoKey | string): Promise<string> {
  const pub = typeof publicKey === 'string' ? await importClaimPublicKey(publicKey) : publicKey;
  const ct = await crypto.subtle.encrypt({ name: 'RSA-OAEP' }, pub, utf8(share));
  return toB64(ct);
}

export async function decryptShare(encryptedShare: string, privateKey: CryptoKey): Promise<string> {
  try {
    const plain = await crypto.subtle.decrypt({ name: 'RSA-OAEP' }, privateKey, fromB64(encryptedShare));
    return fromUtf8(new Uint8Array(plain));
  } catch {
    throw new CryptoError('COZME_BASARISIZ', 'Parça çözülemedi.');
  }
}
