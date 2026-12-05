import { describe, expect, it } from 'vitest';
import { daysUntil, decodeHeirLabel, encodeHeirLabel, formatDay, maskEmail, shortName } from '../src/format';
import { joinTr, missingForReady } from '../src/vaults';

describe('görüntüleme yardımcıları', () => {
  it('e-postayı maskeler ve kısa ad çıkarır', () => {
    expect(maskEmail('ahmet.kara@ornek.com')).toBe('a***@ornek.com');
    expect(maskEmail('bozuk')).toBe('bozuk');
    expect(shortName('mehmet.y@ornek.com')).toBe('mehmet.y');
  });

  it('İstanbul saatine göre gün ve kalan gün', () => {
    expect(formatDay('2027-01-24T22:30:00Z')).toBe('25.01.2027');
    expect(daysUntil('2027-01-25T00:00:00Z', '2027-01-10T00:00:00Z')).toBe(15);
    expect(daysUntil('2027-01-01T00:00:00Z', '2027-01-10T00:00:00Z')).toBe(0);
  });
});

describe('mirasçı etiketi (ad + yakınlık, tek şifreli metin)', () => {
  it('yakınlık varsa JSON, yoksa düz ad', () => {
    expect(decodeHeirLabel(encodeHeirLabel({ name: ' Ayşe Yılmaz ', relation: 'Kızı' }))).toEqual({ name: 'Ayşe Yılmaz', relation: 'Kızı' });
    expect(encodeHeirLabel({ name: 'Can' })).toBe('Can');
  });
  it('eski düz kayıtları ve süslü parantezli adları bozmaz', () => {
    expect(decodeHeirLabel('Can Yılmaz')).toEqual({ name: 'Can Yılmaz' });
    expect(decodeHeirLabel('{"n": bozuk')).toEqual({ name: '{"n": bozuk' });
  });
});

describe('kasa hazırlığı (Figma 01 uyarısı)', () => {
  const base = { state: 'TASLAK' as const, assetCount: 3, activeHeirCount: 0, n: null, deliveredShareCount: 0 };
  it('eksikleri sıralar', () => {
    expect(joinTr(missingForReady(base))).toBe('en az 1 yetkili mirasçı ve parça dağıtımı');
    expect(missingForReady({ ...base, activeHeirCount: 1, n: 4, deliveredShareCount: 2 })).toEqual(['tüm parça kartlarının teslimi']);
    expect(missingForReady({ ...base, state: 'HAZIR' })).toEqual([]);
  });
});
