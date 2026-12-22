import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { combineShares, decryptAsset, encryptAsset, generateVaultKey, sealText, splitKey } from '@dm/crypto';
import { isPastOrTodayDate, isValidFullName, isValidPhone } from '@dm/shared';
import { createHarness, type Harness } from './harness.js';

let h: Harness;
beforeAll(async () => {
  h = await createHarness();
});
afterAll(() => h.close());

describe('1. K/N sınırları', () => {
  it('K−1 parça çözmez, K parça çözer', async () => {
    const key = await generateVaultKey();
    const enc = await encryptAsset({ type: 'NOT', title: 'a', fields: { x: 'y' } }, key);
    const shares = await splitKey(key, 3, 5);
    await expect(decryptAsset(enc, await combineShares(shares.slice(0, 2)))).rejects.toThrow();
    expect((await decryptAsset(enc, await combineShares([shares[4], shares[0], shares[2]]))).fields.x).toBe('y');
  });

  it('(1,3), (4,3), (3,11) ret; (2,2), (3,5) kabul', async () => {
    const o = await h.owner('kn@ornek.com');
    const attempt = async (k: number, n: number) => {
      const v = await o.client.post('/vaults', { nameEnc: 'AAAAAAAA', wrappedKey: 'AAAAAAAA' });
      const trustees = Array.from({ length: n }, (_, i) => ({
        index: Math.min(i + 1, 10), email: `t${i}@ornek.com`, fullName: 'Ad Soyad', nameEnc: 'AAAAAAAA', commitment: 'a'.repeat(64),
      }));
      const viaShares = (await o.client.post(`/vaults/${v.body.id}/shares`, { keyVersion: 1, k, trustees })).status;
      const viaThreshold = (await o.client.put(`/vaults/${v.body.id}/threshold`, { k, n })).status;
      return [viaShares, viaThreshold];
    };
    for (const [k, n] of [[1, 3], [4, 3], [3, 11]]) expect(await attempt(k, n), `${k}/${n}`).toEqual([400, 400]);
    for (const [k, n] of [[2, 2], [3, 5]]) expect(await attempt(k, n), `${k}/${n}`).toEqual([201, 200]);
  });
});

describe('2. Hazır olma koşulu ve mirasçı yönetimi', () => {
  it('teslim beyanı eksikken TASLAK, tamamlanınca HAZIR, son yetkili mirasçı silinince TASLAK', async () => {
    const o = await h.owner('hazir@ornek.com');
    const v = await h.vault(o, { heirs: ['m1@ornek.com'], trustees: ['a@ornek.com', 'b@ornek.com'], deliver: false });
    const url = (i: number) => `/vaults/${v.id}/shares/${i}/delivered`;
    for (const body of [undefined, {}, { handedOver: false }]) {
      const r = await o.client.post(url(1), body);
      expect([r.status, r.body.kod]).toEqual([422, 'TESLIM_BEYANI_GEREKLI']);
    }
    await o.client.post(url(1), { handedOver: true });
    expect(await h.state(v.id)).toBe('TASLAK');
    await o.client.post(url(2), { handedOver: true });
    expect(await h.state(v.id)).toBe('HAZIR');
    expect((await o.client.del(`/vaults/${v.id}/heirs/${v.heirIds['m1@ornek.com']}`)).status).toBe(200);
    expect(await h.state(v.id)).toBe('TASLAK');
  });

  it('mirasçı düzenlenir; yetki korunur, yeni adrese bilgi gider; başka sahip 403 alır', async () => {
    const o = await h.owner('duzen@ornek.com');
    const v = await h.vault(o, { heirs: ['eski@ornek.com', 'diger@ornek.com'], trustees: ['a@ornek.com', 'b@ornek.com'] });
    const url = `/vaults/${v.id}/heirs/${v.heirIds['eski@ornek.com']}`;
    const nameEnc = await sealText('Yeni Ad', v.key);
    const r = await o.client.put(url, { email: 'Yeni@ornek.com', nameEnc });
    expect(r.body).toMatchObject({ email: 'yeni@ornek.com', grant: 'AKTIF' });
    await h.sendMail();
    expect(h.mailsTo('yeni@ornek.com', /mirasçı olarak/)).toHaveLength(1);
    expect((await o.client.put(url, { email: 'diger@ornek.com', nameEnc })).body.kod).toBe('MIRASCI_MEVCUT');
    const other = await h.owner('baska@ornek.com');
    expect((await other.client.put(url, { email: 'x@ornek.com', nameEnc })).status).toBe(403);
    expect((await other.client.del(url)).status).toBe(403);
  });

  it('parçalar yenilenince listeden çıkan kişinin düz adı ve telefonu silinir', async () => {
    const o = await h.owner('rekey@ornek.com');
    const v = await h.vault(o, { heirs: ['r1@ornek.com'], trustees: ['cikan@ornek.com', 'kalan@ornek.com'] });
    const key = await generateVaultKey();
    const assets = (await o.client.get(`/vaults/${v.id}/assets`)).body.map((a: any) => ({ id: a.id, iv: a.iv, blob: a.blob }));
    const r = await o.client.put(`/vaults/${v.id}/rekey`, {
      newKeyVersion: 2, wrappedKey: 'AAAAAAAA', nameEnc: 'AAAAAAAA', k: 2, assets,
      heirs: [{ id: v.heirIds['r1@ornek.com'], nameEnc: 'AAAAAAAA' }],
      trustees: await h.trusteeInputs(key, await splitKey(key, 2, 2), ['kalan@ornek.com', 'yeni-g@ornek.com']),
    });
    expect(r.status).toBe(200);
    expect(r.body.state).toBe('TASLAK');
    const { rows } = await h.db.query(`SELECT full_name, phone FROM trustees WHERE vault_id = $1 AND email = 'cikan@ornek.com'`, [v.id]);
    expect(rows[0]).toEqual({ full_name: null, phone: null });
  });
});

describe('Kayıt bilgileri', () => {
  it('ad soyad ve doğum tarihi zorunludur ve denetlenir', async () => {
    const c = h.client('x@ornek.com');
    const base = { email: 'x@ornek.com', authVerifier: 'A'.repeat(44), consent: true, consentVersion: 2 };
    expect((await c.post('/auth/register', base)).status).toBe(400);
    expect((await c.post('/auth/register', { ...base, fullName: 'Ad Soyad', birthDate: '2099-01-01' })).status).toBe(400);
    expect((await c.post('/auth/register', { ...base, fullName: '[Tıkla](https://kotu.example)', birthDate: '1990-01-01' })).status).toBe(400);
    expect(isValidFullName('Ayşe Nur O’Çağlar-Öz')).toBe(true);
    expect(isValidPhone('0 (555) 000 00 00')).toBe(true);
    expect(isPastOrTodayDate('2026-02-30', new Date('2026-06-01'))).toBe(false);
  });

  it('eski sahip aydınlatma onayında eksik bilgisini tamamlar', async () => {
    const o = await h.owner('eski-sahip@ornek.com');
    await h.db.query(`UPDATE users SET full_name = NULL, birth_date = NULL WHERE email = $1`, [o.email]);
    await h.db.query(`UPDATE consents SET version = 1 WHERE user_id = (SELECT id FROM users WHERE email = $1)`, [o.email]);
    expect((await o.client.get('/auth/me')).body).toMatchObject({ consentRequired: true, profileRequired: true });
    expect((await o.client.post('/account/consent', { version: 2 })).status).toBe(400);
    expect((await o.client.post('/account/consent', { version: 2, fullName: 'Selin Kaya', birthDate: '1980-01-02' })).status).toBe(200);
    expect((await o.client.get('/auth/me')).body).toMatchObject({ consentRequired: false, profileRequired: false });
  });
});
