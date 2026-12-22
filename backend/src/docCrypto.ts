/**
 * Ölüm belgesinin sunucu tarafı şifrelemesi: AES-256-GCM, anahtar .env içindeki DOC_ENC_KEY.
 * Bu belge kasa içeriği değildir ve sıfır bilgi sınırının dışındadır; yine de veritabanında düz durmaz.
 * Biçim: iv (12) || şifreli metin || etiket (16). Başvuru kimliği AAD'dir; satırlar arası taşınan belge açılmaz.
 */
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';

export function encryptDocument(key: Buffer, certificateId: string, doc: Buffer): Buffer {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', key, iv);
  c.setAAD(Buffer.from(certificateId));
  return Buffer.concat([iv, c.update(doc), c.final(), c.getAuthTag()]);
}

export function decryptDocument(key: Buffer, certificateId: string, enc: Buffer): Buffer {
  const d = createDecipheriv('aes-256-gcm', key, enc.subarray(0, 12), { authTagLength: 16 });
  d.setAAD(Buffer.from(certificateId));
  d.setAuthTag(enc.subarray(enc.length - 16));
  return Buffer.concat([d.update(enc.subarray(12, enc.length - 16)), d.final()]);
}

export const sha256 = (doc: Buffer): string => createHash('sha256').update(doc).digest('hex');

/** Tür denetimi uzantıya değil içeriğe göredir */
export const isPdf = (doc: Buffer): boolean => doc.length > 5 && doc.subarray(0, 5).toString('latin1') === '%PDF-';
