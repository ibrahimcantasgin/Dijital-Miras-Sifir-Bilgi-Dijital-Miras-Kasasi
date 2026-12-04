import { describe, expect, it } from 'vitest';
import { MAX_ASSET_BYTES } from '@dm/shared';
import { toPlain, validateDraft } from '../src/assets';
import { withPossessive } from '../src/tr';

describe('Türkçe iyelik eki', () => {
  it('K değerleri için doğru ek', () => {
    expect([2, 3, 4, 5, 6, 7, 8, 9, 10].map(withPossessive)).toEqual(['2’si', '3’ü', '4’ü', '5’i', '6’sı', '7’si', '8’i', '9’u', '10’u']);
  });
});

describe('varlık formu (FR-4.2.4)', () => {
  it('zorunlu alanları ister', () => {
    const e = validateDraft({ type: 'HESAP', title: '', fields: {} });
    expect(e?.title).toBeTruthy();
    expect(Object.keys(e!.fields)).toEqual(['Hizmet / adres', 'Kullanıcı adı']);
  });

  it('belge türünde dosya ister ve 1 MB sınırını şifrelemeden önce denetler', () => {
    expect(validateDraft({ type: 'BELGE', title: 'Tapu', fields: {} })?.file).toBeTruthy();
    const big = btoa('a'.repeat(MAX_ASSET_BYTES + 10));
    const e = validateDraft({ type: 'BELGE', title: 'Tapu', fields: {}, file: { name: 'b.pdf', mime: 'application/pdf', dataB64: big } });
    expect(e?.size).toMatch(/en fazla 1 MB/);
  });

  it('boş isteğe bağlı alanları atar, metni kırpar', () => {
    const p = toPlain({ type: 'HESAP', title: '  Banka ', fields: { 'Hizmet / adres': 'x', 'Kullanıcı adı': 'y', Parola: '  ', Not: '' } });
    expect(p).toEqual({ type: 'HESAP', title: 'Banka', fields: { 'Hizmet / adres': 'x', 'Kullanıcı adı': 'y' } });
    expect(validateDraft({ type: 'NOT', title: 'Not', fields: { Metin: 'merhaba' } })).toBeNull();
  });
});
