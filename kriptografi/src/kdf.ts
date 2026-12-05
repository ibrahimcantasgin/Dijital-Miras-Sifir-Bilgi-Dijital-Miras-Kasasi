/**
 * Ana paroladan anahtar türetme (FR-4.1.3, BK-04).
 *
 * Argon2id (RFC 9106, sürüm 1.3; hash-wasm) ile 32 baytlık ana malzeme türetilir, ardından
 * Web Crypto HKDF-SHA-256 ile iki bağımsız değer elde edilir:
 *  - authVerifier: sunucuya giden giriş doğrulayıcısı. Sunucu bunu ayrıca Argon2id ile özetler.
 *  - kek: kasa anahtarlarını sarmalayan AES-256-GCM anahtarı. Dışa aktarılamaz, tarayıcıdan çıkmaz.
 * Ana parolanın kendisi hiçbir zaman ağa çıkmaz.
 */
import { argon2id } from 'hash-wasm';
import { normalizeEmail } from '@dm/shared';
import { toB64, utf8 } from './encoding.js';

export interface KdfParams {
  /** Argon2id geçiş sayısı (t) */
  iterations: number;
  /** Bellek, KiB (m) */
  memorySize: number;
  /** Paralellik (p) */
  parallelism: number;
}

/**
 * BK-04 önerisi: OWASP'ın Argon2id için verdiği m=64 MiB, t=3, p=1 ayarı.
 * Referans istemcide türetme ≤ 2 sn hedefi `npm run perf -w @dm/crypto` ile ölçülür.
 * Parametreler istemci tarafında ayarlanabilir tutulur (plan: "Argon2id tarayıcıda yavaş" riski).
 */
export const DEFAULT_KDF_PARAMS: KdfParams = { iterations: 3, memorySize: 64 * 1024, parallelism: 1 };

let params: KdfParams = { ...DEFAULT_KDF_PARAMS };

export function setKdfParams(p: Partial<KdfParams>): void {
  params = { ...params, ...p };
}

export function getKdfParams(): KdfParams {
  return { ...params };
}

export async function argon2Raw(password: string, salt: Uint8Array, p: KdfParams = params): Promise<Uint8Array> {
  return argon2id({
    password: utf8(password),
    salt,
    iterations: p.iterations,
    memorySize: p.memorySize,
    parallelism: p.parallelism,
    hashLength: 32,
    outputType: 'binary',
  });
}

/**
 * Kullanıcıya özgü tuz: SHA-256("dijital-miras/v1/" + e-posta) değerinin ilk 16 baytı.
 * Tuzun e-postadan türetilmesi, girişten önce sunucuya "tuz nedir" sorusu sorulmasını
 * (ve bununla hesap varlığının sızmasını) engeller.
 */
export async function saltForEmail(email: string): Promise<Uint8Array> {
  const digest = await crypto.subtle.digest('SHA-256', utf8('dijital-miras/v1/' + normalizeEmail(email)));
  return new Uint8Array(digest).slice(0, 16);
}

export interface DerivedKeys {
  /** Base64, 32 bayt */
  authVerifier: string;
  kek: CryptoKey;
}

export async function deriveFromPassword(password: string, salt: Uint8Array): Promise<DerivedKeys> {
  const master = await argon2Raw(password, salt);
  const hkdfKey = await crypto.subtle.importKey('raw', master, 'HKDF', false, ['deriveBits', 'deriveKey']);
  master.fill(0);
  const authBits = await crypto.subtle.deriveBits(
    { name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(0), info: utf8('dm-auth-v1') },
    hkdfKey,
    256,
  );
  const kek = await crypto.subtle.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(0), info: utf8('dm-kek-v1') },
    hkdfKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
  return { authVerifier: toB64(authBits), kek };
}

/** Kolaylık: e-posta + ana paroladan anahtarlar. */
export async function deriveForAccount(email: string, password: string): Promise<DerivedKeys> {
  return deriveFromPassword(password, await saltForEmail(email));
}

/** Talep parolasından AES-256-GCM sarmalama anahtarı (rastgele tuzla). */
export async function deriveWrappingKey(password: string, salt: Uint8Array): Promise<CryptoKey> {
  const raw = await argon2Raw(password, salt);
  const key = await crypto.subtle.importKey('raw', raw, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
  raw.fill(0);
  return key;
}
