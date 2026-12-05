/**
 * Sunucu tarafı özetleme. NFR-5.2.1: sunucuda yalnız Argon2id özeti tutulur.
 * Tarayıcı ana paroladan zaten Argon2id + HKDF ile bir doğrulayıcı türetir (FR-4.1.3); sunucu bu doğrulayıcıyı
 * ayrıca rastgele tuzlu Argon2id ile özetler. Böylece veritabanı sızsa bile doğrulayıcı doğrudan kullanılamaz.
 */
import { createHash, createHmac, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import { argon2id, argon2Verify } from 'hash-wasm';
import type { Argon2ServerParams } from '../config.js';

export async function hashVerifier(authVerifierB64: string, p: Argon2ServerParams): Promise<string> {
  return argon2id({
    password: Buffer.from(authVerifierB64, 'base64'),
    salt: randomBytes(16),
    iterations: p.iterations,
    memorySize: p.memorySize,
    parallelism: p.parallelism,
    hashLength: 32,
    outputType: 'encoded',
  });
}

export async function verifyVerifier(authVerifierB64: string, encoded: string): Promise<boolean> {
  try {
    return await argon2Verify({ password: Buffer.from(authVerifierB64, 'base64'), hash: encoded });
  } catch {
    return false;
  }
}

/** Kullanıcı yokken de aynı sürede yanıt vermek için sahte özet (hesap varlığı sızmasın) */
let dummy: string | null = null;
export async function dummyVerify(p: Argon2ServerParams): Promise<false> {
  dummy ??= await hashVerifier(Buffer.alloc(32).toString('base64'), p);
  await verifyVerifier(Buffer.alloc(32, 1).toString('base64'), dummy);
  return false;
}

/** FR-4.7.1: 6 haneli kod */
export function generateOtp(): string {
  return String(randomInt(0, 1_000_000)).padStart(6, '0');
}

/** OTP yalnız HMAC özetiyle saklanır (sunucu sırrı olmadan veritabanından kaba kuvvetle bulunamaz) */
export function hashOtp(secret: string, email: string, code: string): string {
  return createHmac('sha256', secret).update(`${email}:${code}`).digest('hex');
}

export function safeEqualHex(a: string, b: string): boolean {
  const x = Buffer.from(a, 'hex');
  const y = Buffer.from(b, 'hex');
  return x.length === y.length && timingSafeEqual(x, y);
}

export function randomToken(): string {
  return randomBytes(32).toString('base64url');
}

export function sha256Hex(s: string): string {
  return createHash('sha256').update(s).digest('hex');
}
