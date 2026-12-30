import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { combineShares, decryptAsset, encryptAsset, generateVaultKey, importReleasedKey, sealForRelease, sealText, splitKey, wrapKey } from '@dm/crypto';
import { createReleaseKeys } from '../src/releaseKey.js';
import { isPastOrTodayDate, isValidFullName, isValidPhone, PRIVACY_NOTICE_VERSION, privacyNotice } from '@dm/shared';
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
      const v = await o.client.post('/vaults', { nameEnc: 'AAAAAAAA', wrappedKey: 'AAAAAAAA' , releaseKey: 'A'.repeat(512)});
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
      newKeyVersion: 2, wrappedKey: 'AAAAAAAA', releaseKey: 'A'.repeat(512), nameEnc: 'AAAAAAAA', k: 2, assets,
      heirs: [{ id: v.heirIds['r1@ornek.com'], nameEnc: 'AAAAAAAA' }],
      trustees: await h.trusteeInputs(key, await splitKey(key, 2, 2), ['kalan@ornek.com', 'yeni-g@ornek.com']),
    });
    expect(r.status).toBe(200);
    expect(r.body.state).toBe('TASLAK');
    const { rows } = await h.db.query(`SELECT full_name, phone FROM trustees WHERE vault_id = $1 AND email = 'cikan@ornek.com'`, [v.id]);
    expect(rows[0]).toEqual({ full_name: null, phone: null });
  });
});

describe('Doğrudan açılış anahtarı', () => {
  it('kopya olmadan kasa oluşturulamaz ve parçalar yenilenemez; yenileyince kopya yeni anahtara ait olur', async () => {
    const o = await h.owner('acilis@ornek.com');
    const v = await h.vault(o, { heirs: ['acilis-m@ornek.com'], trustees: ['a@ornek.com', 'b@ornek.com'] });
    const { publicKey } = (await o.client.get('/release-key')).body;
    const key = await generateVaultKey();
    const base = { nameEnc: await sealText('Kasa', key), wrappedKey: await wrapKey(key, o.kek) };
    expect((await o.client.post('/vaults', base)).status).toBe(400);
    const old = (await o.client.get(`/vaults/${v.id}/assets`)).body;
    const assets = await Promise.all(old.map(async (a: any) => ({ id: a.id, ...(await encryptAsset(await decryptAsset(a, v.key), key)) })));
    const body = {
      ...base, newKeyVersion: 2, k: 2, assets, heirs: [{ id: v.heirIds['acilis-m@ornek.com'], nameEnc: await sealText('Mirasçı', key) }],
      trustees: await h.trusteeInputs(key, await splitKey(key, 2, 2), ['a@ornek.com', 'c@ornek.com']),
    };
    expect((await o.client.put(`/vaults/${v.id}/rekey`, body)).status).toBe(400);
    expect((await o.client.put(`/vaults/${v.id}/rekey`, { ...body, releaseKey: await sealForRelease(key, publicKey) })).status).toBe(200);
    const { rows } = await h.db.query(`SELECT release_key FROM vaults WHERE id = $1`, [v.id]);
    const opened = await importReleasedKey(await h.deps.releaseKeys.open(rows[0].release_key));
    expect((await decryptAsset(assets[0], opened)).title).toBe('Not');
  });

  it('DOC_ENC_KEY değişirse açılış anahtarı çözülmez ve açık bir hata verir', async () => {
    await h.deps.releaseKeys.publicKey();
    await expect(createReleaseKeys(h.db as any, Buffer.alloc(32, 7)).publicKey()).rejects.toThrow('DOC_ENC_KEY');
    // Aynı değerle yeniden açılan sunucu aynı çifti kullanır
    expect(await createReleaseKeys(h.db as any, h.deps.config.docEncKey).publicKey()).toBe(await h.deps.releaseKeys.publicKey());
  });
});

describe('KVKK aydınlatma metni', () => {
  it('metin açık rıza istemez; zorunlu unsurları içerir', async () => {
    const c = h.client('kimse@ornek.com');
    const { body } = await c.get('/privacy-notice');
    expect(body).toEqual(privacyNotice(h.deps.config.privacyContact));
    const text = JSON.stringify(body);
    for (const w of ['Veri sorumlusu', 'md. 5/2-c', 'md. 5/2-f', '11. maddesi', 'yurt dışına', '20. maddesinin']) expect(text, w).toContain(w);
    for (const w of ['rızanız', 'kabul ediyorum', 'onaylıyorum']) expect(text.toLowerCase(), w).not.toContain(w);
  });

  it('kayıt metin okunmadan yapılamaz', async () => {
    const c = h.client('okumayan@ornek.com');
    const base = { email: c.email, authVerifier: 'A'.repeat(44), fullName: 'Ad Soyad', birthDate: '1990-01-01' };
    expect((await c.post('/auth/register', { ...base, noticeRead: false, noticeVersion: PRIVACY_NOTICE_VERSION })).status).toBe(400);
    expect((await c.post('/auth/register', { ...base, noticeRead: true, noticeVersion: PRIVACY_NOTICE_VERSION - 1 })).body.kod).toBe('AYDINLATMA_GEREKLI');
  });

  it('sahip, mirasçı ve güvenilir kişi “Okudum, anladım” demeden hiçbir uca erişemez', async () => {
    const o = await h.owner('metin-sahip@ornek.com');
    const v = await h.vault(o, { heirs: ['metin-m@ornek.com'], trustees: ['metin-g@ornek.com', 'metin-g2@ornek.com'] });
    await h.db.query(`UPDATE consents SET version = 2 WHERE user_id = (SELECT id FROM users WHERE email = $1)`, [o.email]);
    const owner = await h.login(o.email);
    const people = [owner, await h.portal('metin-m@ornek.com', false), await h.portal('metin-g@ornek.com', false)];
    for (const p of people) {
      expect((await p.get('/auth/me')).body.noticeRequired, p.email).toBe(true);
      const paths = p === owner ? ['/vaults', `/vaults/${v.id}`, '/liveness/status'] : ['/portal/vaults'];
      for (const path of paths) expect([(await p.get(path)).status, (await p.get(path)).body.kod], path).toEqual([403, 'AYDINLATMA_GEREKLI']);
    }
    expect((await h.submitCertificate(people[1], v.id)).body.kod).toBe('AYDINLATMA_GEREKLI');
    for (const p of people) {
      expect((await p.post('/account/privacy-notice', { version: PRIVACY_NOTICE_VERSION })).status).toBe(400);
      expect((await p.post('/account/privacy-notice', { version: 1, read: true })).status).toBe(400);
      expect((await p.get('/auth/me')).body.noticeRequired).toBe(true);
      expect((await p.post('/account/privacy-notice', { version: PRIVACY_NOTICE_VERSION, read: true })).status).toBe(200);
      expect((await p.get(p === owner ? '/vaults' : '/portal/vaults')).status, p.email).toBe(200);
    }
    // Sonraki girişte yeniden sorulmaz
    expect((await (await h.portal('metin-m@ornek.com', false)).get('/auth/me')).body.noticeRequired).toBe(false);
  });
});

describe('Kayıt bilgileri', () => {
  it('ad soyad ve doğum tarihi zorunludur ve denetlenir', async () => {
    const c = h.client('x@ornek.com');
    const base = { email: 'x@ornek.com', authVerifier: 'A'.repeat(44), noticeRead: true, noticeVersion: PRIVACY_NOTICE_VERSION };
    expect((await c.post('/auth/register', base)).status).toBe(400);
    expect((await c.post('/auth/register', { ...base, fullName: 'Ad Soyad', birthDate: '2099-01-01' })).status).toBe(400);
    expect((await c.post('/auth/register', { ...base, fullName: 'Ad Soyad', birthDate: '1990-01-01', phone: 'abc' })).status).toBe(400);
    expect((await c.post('/auth/register', { ...base, fullName: '[Tıkla](https://kotu.example)', birthDate: '1990-01-01' })).status).toBe(400);
    expect(isValidFullName('Ayşe Nur O’Çağlar-Öz')).toBe(true);
    expect(isValidPhone('0 (555) 000 00 00')).toBe(true);
    expect(isPastOrTodayDate('2026-02-30', new Date('2026-06-01'))).toBe(false);
  });

  it('eski sahip aydınlatma ekranında eksik bilgisini tamamlar', async () => {
    const o = await h.owner('eski-sahip@ornek.com');
    await h.db.query(`UPDATE users SET full_name = NULL, birth_date = NULL WHERE email = $1`, [o.email]);
    await h.db.query(`UPDATE consents SET version = 1 WHERE user_id = (SELECT id FROM users WHERE email = $1)`, [o.email]);
    expect((await o.client.get('/auth/me')).body).toMatchObject({ noticeRequired: true, profileRequired: true });
    expect((await o.client.post('/account/privacy-notice', { version: PRIVACY_NOTICE_VERSION, read: true })).status).toBe(400);
    expect((await o.client.post('/account/privacy-notice', { version: PRIVACY_NOTICE_VERSION, read: true, fullName: 'Selin Kaya', birthDate: '1980-01-02' })).status).toBe(200);
    expect((await o.client.get('/auth/me')).body).toMatchObject({ noticeRequired: false, profileRequired: false });
  });

  it('sahip telefonunu ekler ve siler', async () => {
    const o = await h.owner('telefon@ornek.com');
    expect((await o.client.put('/account/phone', { phone: 'yok' })).status).toBe(400);
    expect((await o.client.put('/account/phone', { phone: '+90 555 000 00 09' })).body.phone).toBe('+90 555 000 00 09');
    expect((await o.client.put('/account/phone', { phone: null })).body.phone).toBeNull();
  });
});
