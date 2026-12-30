import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { exportKeyHex, exportKeyRaw, sealForRelease } from '@dm/crypto';
import { MAX_CERT_BYTES, type AdminCertificateDetail, type LivenessStatus } from '@dm/shared';
import { createStateMachine } from '../src/stateMachine.js';
import { loadConfig } from '../src/config.js';
import { createHarness, DAY, MARKER, PDF, type Client, type Harness } from './harness.js';

let h: Harness;
let admin: Client;
beforeAll(async () => {
  h = await createHarness();
  admin = await h.admin();
});
afterAll(() => h.close());

let seq = 0;
async function ready(opts: { heirs?: number; k?: number; n?: number; legacy?: boolean } = {}) {
  const p = `s${++seq}`;
  const o = await h.owner(`${p}-sahip@ornek.com`);
  const heirs = Array.from({ length: opts.heirs ?? 1 }, (_, i) => `${p}-m${i + 1}@ornek.com`);
  const trustees = Array.from({ length: opts.n ?? 3 }, (_, i) => `${p}-g${i + 1}@ornek.com`);
  const v = await h.vault(o, { heirs, trustees, k: opts.k ?? 2, legacy: opts.legacy });
  return { o, v, heirs, trustees };
}

it('3. HAZIR kasada POST /claims 409 döner', async () => {
  const { v, heirs } = await ready();
  const r = await h.claim(await h.portal(heirs[0]), v.id);
  expect([r.status, (r.body as any).kod]).toEqual([409, 'MIRAS_SURECI_KAPALI']);
});

it('4. Başvuru kasayı açmaz; sayacı durdurur ve sahibe bir ileti gönderir', async () => {
  const { o, v, heirs } = await ready();
  const heir = await h.portal(heirs[0]);
  expect((await h.submitCertificate(heir, v.id)).status).toBe(201);
  await h.sendMail();
  expect(await h.state(v.id)).toBe('HAZIR');
  expect(h.mailsTo(o.email, /belge sunuldu/)).toHaveLength(1);
  expect((await h.claim(heir, v.id)).status).toBe(409);
  const overview = (await heir.get('/portal/vaults')).body.heir[0];
  expect(overview.certificate.state).toBe('INCELEMEDE');
  expect(overview.trustees).toEqual([]);
  const st = (await o.client.get<LivenessStatus>('/liveness/status')).body;
  expect(st.certificate!.state).toBe('INCELEMEDE');
  expect(st.pausedAt).not.toBeNull();
});

it('5. Onay: kasa yetkili mirasçılara doğrudan açılır, güvenilir kişiler devre dışı kalır', async () => {
  const { o, v, heirs, trustees } = await ready({ heirs: 2 });
  const heir = await h.portal(heirs[0]);
  // Onaydan önce anahtar verilmez
  expect((await heir.get(`/portal/vaults/${v.id}/heir-package`)).status).toBe(403);
  await h.submitCertificate(heir, v.id);
  expect((await heir.get(`/portal/vaults/${v.id}/heir-package`)).status).toBe(403);
  const id = await h.pendingId(v.id);
  const noBoxes = await admin.post(`/admin/death-certificates/${id}/decision`, { decision: 'ONAYLA', barcodeVerified: true });
  expect(noBoxes.body.kod).toBe('ONAY_KUTULARI_GEREKLI');
  const d = await h.approve(admin, v.id);
  expect(d.status).toBe(200);
  expect(d.body).toMatchObject({
    state: 'ONAYLANDI', ownerFullName: 'Mehmet Yılmaz', ownerBirthDate: '1950-03-04', deathDate: '2026-05-20',
    applicantName: 'Ayşe Yılmaz', applicantPhone: '+90 555 111 22 33',
    vaults: [{ state: 'TALEBE_ACIK', activeHeirs: 2, releaseReady: true }],
  });
  await h.sendMail();
  for (const e of heirs) expect(h.mailsTo(e, /ölüm belgesi onaylandı/)).toHaveLength(1);
  // Güvenilir kişilere hiçbir çağrı gitmez ve portalda yapacakları iş görünmez
  for (const t of trustees) expect(h.mailsTo(t, /parçanız/i)).toHaveLength(0);
  expect((await (await h.portal(trustees[0])).get('/portal/vaults')).body.trustee).toEqual([]);
  const view = (await heir.get('/portal/vaults')).body.heir[0];
  expect(view).toMatchObject({ openedBy: 'OLUM_BELGESI', releaseReady: true, trustees: [] });
  // Başvuruyu yapmayan mirasçı da açar; kod, kart veya talep parolası istenmez
  for (const e of heirs) expect(await h.readDirect(await h.portal(e), v.id)).toEqual([MARKER]);
  await h.sendMail();
  expect(h.mailsTo(o.email, /görüntülendi/)).toHaveLength(1);
  // Güvenilir kişi yolu gereksizdir ve kapalıdır; güvenilir kişi ve yönetici anahtarı alamaz; karar tekrarlanamaz
  expect((await h.claim(heir, v.id)).body).toMatchObject({ kod: 'DOGRUDAN_ACILIR' });
  expect((await (await h.portal(trustees[0])).get(`/portal/vaults/${v.id}/heir-package`)).status).toBe(403);
  expect((await admin.get(`/portal/vaults/${v.id}/heir-package`)).status).toBe(403);
  expect((await admin.post(`/admin/death-certificates/${id}/decision`, { decision: 'REDDET', reason: 'geç' })).status).toBe(409);
  expect((await h.submitCertificate(heir, v.id)).body.kod).toBe('BELGE_SURECI_KAPALI');
});

it('Onay sahibin bütün kasalarını açar: TASLAK kasa dahil, mirasçısız kasa hariç; mirasçı yalnız yetkili olduğunu görür', async () => {
  const o = await h.owner('cok-kasa@ornek.com');
  const [a, b] = ['kasa-m1@ornek.com', 'kasa-m2@ornek.com'];
  const v1 = await h.vault(o, { heirs: [a], trustees: ['k1@ornek.com', 'k2@ornek.com'] });
  const v2 = await h.vault(o, { heirs: [a, b], trustees: [] });
  const v3 = await h.vault(o, { heirs: [], trustees: ['k1@ornek.com', 'k2@ornek.com'] });
  const [ma, mb] = [await h.portal(a), await h.portal(b)];
  // TASLAK kasadan da başvurulabilir; ikinci mirasçı aynı anda ikinci başvuru yapamaz
  expect((await h.submitCertificate(mb, v2.id)).status).toBe(201);
  expect((await h.submitCertificate(ma, v1.id)).body.kod).toBe('BASVURU_MEVCUT');
  expect((await ma.get('/portal/vaults')).body.heir.map((x: any) => x.certificatePending)).toEqual([true, true]);
  await h.approve(admin, v2.id);
  await h.sendMail();
  expect([await h.state(v1.id), await h.state(v2.id), await h.state(v3.id)]).toEqual(['TALEBE_ACIK', 'TALEBE_ACIK', 'TASLAK']);
  expect(h.mailsTo(a, /ölüm belgesi onaylandı/)).toHaveLength(1);
  expect(await h.readDirect(ma, v1.id)).toEqual([MARKER]);
  expect(await h.readDirect(ma, v2.id)).toEqual([MARKER]);
  expect(await h.readDirect(mb, v2.id)).toEqual([MARKER]);
  expect((await mb.get(`/portal/vaults/${v1.id}/heir-package`)).status).toBe(403);
  // Sahip hayattaysa: açılan kasalar eski durumuna döner
  expect((await h.confirmAlive(o)).status).toBe(200);
  expect([await h.state(v1.id), await h.state(v2.id)]).toEqual(['HAZIR', 'TASLAK']);
  expect((await ma.get(`/portal/vaults/${v1.id}/heir-package`)).status).toBe(403);
});

it('Anahtar kopyası olmayan eski kasa: doğrudan açılamaz, talep açınca güvenilir kişiler o zaman çağrılır', async () => {
  const { v, heirs, trustees } = await ready({ legacy: true });
  const heir = await h.portal(heirs[0]);
  await h.submitCertificate(heir, v.id);
  await h.approve(admin, v.id);
  expect((await heir.get(`/portal/vaults/${v.id}/heir-package`)).body.kod).toBe('ACILIS_ANAHTARI_YOK');
  await h.sendMail();
  expect(h.mailsTo(trustees[0], /sunmanız isteniyor/)).toHaveLength(0);
  const c = await h.claim(heir, v.id);
  expect(c.status).toBe(201);
  await h.sendMail();
  expect(h.mailsTo(trustees[0], /sunmanız isteniyor/)).toHaveLength(1);
  expect((await heir.get('/portal/vaults')).body.heir[0].trustees).toHaveLength(3);
  for (const t of trustees.slice(0, 2)) await h.submitCode(await h.portal(t), v);
  expect(await h.readContent(heir, c.body.id)).toBe(MARKER);
});

it('Eski kasa: sahip girince eklenen kopya ile doğrudan açılır; kopya ve parça yoksa kasa açılamaz', async () => {
  const o = await h.owner('eski-kasa@ornek.com');
  const e = 'eski-kasa-m@ornek.com';
  const v1 = await h.vault(o, { heirs: [e], trustees: [], legacy: true });
  const v2 = await h.vault(o, { heirs: [e], trustees: [], legacy: true });
  const releaseKey = await sealForRelease(v1.key, (await o.client.get('/release-key')).body.publicKey);
  expect((await o.client.put(`/vaults/${v1.id}/release-key`, { keyVersion: 2, releaseKey })).body.kod).toBe('SURUM_UYUSMAZ');
  const other = await h.owner('eski-baska@ornek.com');
  expect((await other.client.put(`/vaults/${v1.id}/release-key`, { keyVersion: 1, releaseKey })).status).toBe(403);
  expect((await o.client.put(`/vaults/${v1.id}/release-key`, { keyVersion: 1, releaseKey })).status).toBe(200);
  expect((await o.client.get('/vaults')).body.map((x: any) => x.releaseReady)).toEqual([true, false]);
  const m = await h.portal(e);
  await h.submitCertificate(m, v1.id);
  await h.approve(admin, v1.id);
  expect(await h.readDirect(m, v1.id)).toEqual([MARKER]);
  expect((await m.get(`/portal/vaults/${v2.id}/heir-package`)).body.kod).toBe('ACILIS_ANAHTARI_YOK');
  expect((await h.claim(m, v2.id)).body).toMatchObject({ kod: 'YEDEK_YOL_YOK' });
});

it('Süre dolduktan sonra da belge sunulabilir; onayla mirasçı güvenilir kişileri beklemeden açar', async () => {
  const { v, heirs } = await ready();
  const t0 = h.clock.now().getTime();
  h.clock.set(new Date(t0 + 364 * DAY));
  await h.jobs();
  h.clock.set(new Date(t0 + 365 * DAY));
  await h.jobs();
  expect(await h.state(v.id)).toBe('TALEBE_ACIK');
  const heir = await h.portal(heirs[0]);
  expect((await heir.get(`/portal/vaults/${v.id}/heir-package`)).status).toBe(403);
  expect((await h.submitCertificate(heir, v.id)).status).toBe(201);
  admin = await h.login('yonetici@ornek.com');
  expect((await h.approve(admin, v.id)).status).toBe(200);
  const { rows } = await h.db.query(`SELECT state, trigger FROM liveness_processes WHERE vault_id = $1`, [v.id]);
  expect(rows).toEqual([{ state: 'BELGEYLE_ACILDI', trigger: 'OLUM_BELGESI' }]);
  expect(await h.readDirect(heir, v.id)).toEqual([MARKER]);
});

it('6. Ret kasayı değiştirmez, neden iletilir ve kaçışlanır, yeniden başvurulabilir', async () => {
  const { v, heirs } = await ready();
  const heir = await h.portal(heirs[0]);
  await h.submitCertificate(heir, v.id);
  const url = `/admin/death-certificates/${await h.pendingId(v.id)}/decision`;
  expect((await admin.post(url, { decision: 'REDDET', reason: '  ' })).body.kod).toBe('RET_NEDENI_GEREKLI');
  expect((await admin.post(url, { decision: 'REDDET', reason: 'Barkod <b>yok</b> [tıkla](https://kotu.example)' })).status).toBe(200);
  await h.sendMail();
  expect(await h.state(v.id)).toBe('HAZIR');
  const [m] = h.mailsTo(heirs[0], /reddedildi/);
  expect(m.text).toContain('Barkod <b>yok</b>');
  expect(m.html).toContain('&lt;b&gt;yok&lt;/b&gt;');
  expect(m.html).not.toContain('href="https://kotu.example"');
  expect((await h.submitCertificate(heir, v.id)).status).toBe(201);
});

it('7. Geçersiz başvuru ve kararlar reddedilir', async () => {
  const { o, v, heirs } = await ready({ heirs: 2 });
  const [m1, m2] = [await h.portal(heirs[0]), await h.portal(heirs[1])];
  await o.client.del(`/vaults/${v.id}/heirs/${v.heirIds[heirs[1]]}/grant`);
  expect((await h.submitCertificate(m2, v.id)).status).toBe(403);
  expect((await h.submitCertificate(m1, v.id, { document: Buffer.from('MZ sahte.pdf').toString('base64') })).body.kod).toBe('BELGE_GECERSIZ');
  expect((await h.submitCertificate(m1, v.id, { barcode: undefined })).status).toBe(422);
  expect((await h.submitCertificate(m1, v.id, { confirmed: false })).status).toBe(422);
  expect((await h.submitCertificate(m1, v.id, { deathDate: '2099-06-02' })).status).toBe(422);
  expect((await h.submitCertificate(m1, v.id, { applicantPhone: 'telefonum yok' })).status).toBe(422);
  expect((await h.submitCertificate(m1, v.id, { applicantName: undefined })).status).toBe(422);
  const sized = (n: number) => Buffer.concat([PDF, Buffer.alloc(n - PDF.length)]).toString('base64');
  const big = await h.submitCertificate(m1, v.id, { document: sized(MAX_CERT_BYTES + 1) });
  expect([big.status, big.body.kod]).toEqual([413, 'BELGE_BOYUT_ASIMI']);
  const huge = await h.submitCertificate(m1, v.id, { document: sized(MAX_CERT_BYTES + 100_000) });
  expect([huge.status, huge.body.kod]).toEqual([413, 'BELGE_BOYUT_ASIMI']);
  expect((await h.submitCertificate(m1, v.id, { document: sized(MAX_CERT_BYTES) })).status).toBe(201);
  expect((await h.submitCertificate(m1, v.id)).body.kod).toBe('BASVURU_MEVCUT');
  const id = await h.pendingId(v.id);
  for (const c of [o.client, m1]) {
    expect((await c.post(`/admin/death-certificates/${id}/decision`, { decision: 'ONAYLA', barcodeVerified: true, identityMatched: true })).status).toBe(403);
    expect((await c.get(`/admin/death-certificates/${id}/document`)).status).toBe(403);
    expect((await c.get('/admin/death-certificates')).status).toBe(403);
  }
  // Genel JSON sınırı büyümedi
  const other = await o.client.post('/vaults', { nameEnc: 'A'.repeat(4 * 1024 * 1024), wrappedKey: 'AAAA' });
  expect([other.status, other.body.kod]).toEqual([413, 'BOYUT_ASIMI']);
});

it('Açılmış kasada sahip mirasçıyı ve anahtar kopyasını değiştiremez', async () => {
  const { o, v, heirs } = await ready({ heirs: 2 });
  await h.submitCertificate(await h.portal(heirs[0]), v.id);
  await h.approve(admin, v.id);
  const url = `/vaults/${v.id}/heirs/${v.heirIds[heirs[1]]}`;
  expect((await o.client.put(url, { email: 'z@ornek.com', nameEnc: 'AAAAAAAA' })).status).toBe(409);
  expect((await o.client.del(url)).status).toBe(409);
  expect((await o.client.del(`${url}/grant`)).status).toBe(409);
  expect((await o.client.put(`/vaults/${v.id}/release-key`, { keyVersion: 1, releaseKey: 'A'.repeat(512) })).status).toBe(409);
});

it('Kasa açılış yolu belirtilmeden, TASLAK kasa ise süre dolmasıyla açılamaz', async () => {
  const { v } = await ready();
  const sm = createStateMachine(h.clock);
  await expect(sm.transition(h.db as any, 'vault', v.id, 'TALEBE_ACIK')).rejects.toThrow();
  await h.db.query(`UPDATE vaults SET state = 'TASLAK' WHERE id = $1`, [v.id]);
  await expect(sm.transition(h.db as any, 'vault', v.id, 'TALEBE_ACIK', { via: 'DOGAL_DONGU' })).rejects.toThrow();
  expect(await h.state(v.id)).toBe('TASLAK');
});

it('Yetki geri alınınca, mirasçı silinince veya e-postası değişince başvuru düşer', async () => {
  const { o, v, heirs } = await ready({ heirs: 1 });
  const heir = await h.portal(heirs[0]);
  const url = `/vaults/${v.id}/heirs/${v.heirIds[heirs[0]]}`;
  const states = async () => (await h.db.query(`SELECT state FROM death_certificates WHERE vault_id = $1 ORDER BY created_at, state`, [v.id])).rows.map((r) => r.state);
  await h.submitCertificate(heir, v.id);
  await o.client.del(`${url}/grant`);
  expect(await states()).toEqual(['IPTAL']);
  // Başvuru düşünce sayaç yeniden işler
  expect((await o.client.get<LivenessStatus>('/liveness/status')).body.pausedAt).toBeNull();
  await o.client.put(`${url}/grant`);
  await h.submitCertificate(heir, v.id);
  await o.client.put(url, { email: 'degisen@ornek.com', nameEnc: 'AAAAAAAA' });
  expect(await states()).toEqual(['IPTAL', 'IPTAL']);
  await h.submitCertificate(await h.portal('degisen@ornek.com'), v.id);
  await o.client.del(url);
  expect(await states()).toEqual(['IPTAL', 'IPTAL', 'IPTAL']);
});

it('11. Mirasçı aynı zamanda güvenilir kişiyse iki akış da çalışır; tek parça kasayı açmaz', async () => {
  const o = await h.owner('cift-sahip@ornek.com');
  const both = 'cift@ornek.com';
  const v = await h.vault(o, { heirs: [both], trustees: [both, 'cift-g2@ornek.com'], legacy: true });
  const p = await h.portal(both);
  expect((await p.get('/auth/me')).body).toMatchObject({ isHeir: true, isTrustee: true });
  await h.submitCertificate(p, v.id);
  await h.approve(admin, v.id);
  await h.sendMail();
  expect(h.mailsTo(both, /ölüm belgesi onaylandı/)).toHaveLength(1);
  const c = await h.claim(p, v.id);
  const [r1] = await h.submitCode(p, v);
  expect(r1.body).toMatchObject({ state: 'PARCA_BEKLIYOR', count: 1 });
  expect((await p.get(`/claims/${c.body.id}/package`)).status).toBe(403);
  await h.submitCode(await h.portal('cift-g2@ornek.com'), v);
  expect(await h.readContent(p, c.body.id)).toBe(MARKER);
});

it('12–13. Eski kasada yedek yol: tek kod iki talebe sayılır; "kasa açıldı" herkese gider; güvenilir kişi ve yönetici paketi alamaz', async () => {
  const { v, heirs, trustees } = await ready({ heirs: 3, legacy: true });
  const m = await Promise.all(heirs.map((e) => h.portal(e)));
  await h.submitCertificate(m[0], v.id);
  await h.approve(admin, v.id);
  const claims = [await h.claim(m[0], v.id), await h.claim(m[1], v.id)];
  const g = [await h.portal(trustees[0]), await h.portal(trustees[1])];
  expect((await h.submitCode(g[0], v)).map((r) => [r.status, r.body.count])).toEqual([[201, 1], [201, 1]]);
  expect((await h.submitCode(g[1], v)).map((r) => r.body.state)).toEqual(['ERISIME_HAZIR', 'ERISIME_HAZIR']);
  await h.sendMail();
  for (const e of heirs) expect(h.mailsTo(e, /kasa açıldı/)).toHaveLength(1);
  expect(h.mailsTo(heirs[2], /kasa açıldı/)[0].text).toContain('önce kendi erişim talebinizi');
  // İkinci hazır olan talebin sahibi ayrıca haberdar edilir (sabit saatte iki talebin sırası belirsizdir)
  expect(h.mailsTo(heirs[0], /erişime hazır/).length + h.mailsTo(heirs[1], /erişime hazır/).length).toBe(1);
  for (let i = 0; i < 2; i++) expect(await h.readContent(m[i], claims[i].body.id)).toBe(MARKER);
  for (const c of [g[0], admin, m[2]]) expect((await c.get(`/claims/${claims[0].body.id}/package`)).status).toBe(403);
  expect((await admin.get(`/vaults/${v.id}`)).status).toBe(403);
  expect((await admin.get('/portal/vaults')).status).toBe(403);
});

it('14. Veritabanı, kuyruk ve denetimde işaret metni, parça değeri, kasa anahtarı ve düz PDF yok; belge yalnız indirilir', async () => {
  const { v, heirs, trustees } = await ready({ legacy: true });
  // Doğrudan açılan kasa da taranır
  const direct = await ready();
  const dm = await h.portal(direct.heirs[0]);
  await h.submitCertificate(dm, direct.v.id);
  await h.approve(admin, direct.v.id);
  expect(await h.readDirect(dm, direct.v.id)).toEqual([MARKER]);
  const heir = await h.portal(heirs[0]);
  await h.submitCertificate(heir, v.id);
  const doc = await admin.get(`/admin/death-certificates/${await h.pendingId(v.id)}/document`);
  expect(PDF.equals(doc.body)).toBe(true);
  expect(doc.headers.get('cache-control')).toBe('no-store');
  expect(doc.headers.get('content-disposition')).toMatch(/^attachment/);
  expect((await h.db.query(`SELECT 1 FROM audit_log WHERE event = 'BELGE_GORUNTULEME' AND vault_id = $1`, [v.id])).rowCount).toBe(1);
  await h.approve(admin, v.id);
  await h.claim(heir, v.id);
  await h.submitCode(await h.portal(trustees[0]), v);
  await h.sendMail();

  const { rows: tables } = await h.db.query<{ t: string }>(`SELECT tablename AS t FROM pg_tables WHERE schemaname = 'public'`);
  expect(tables.length).toBeGreaterThan(15);
  const needles = [MARKER, 'PDF-ISARET-55aa', ...v.shares.map((s) => s.value)];
  for (const k of [v.key, direct.v.key]) needles.push(await exportKeyHex(k), Buffer.from(await exportKeyRaw(k)).toString('base64'));
  for (const { t } of tables) {
    // row::text bytea alanları onaltılık yazar; hem düz hem onaltılık aranır
    const { rows } = await h.db.query<{ r: string }>(`SELECT x::text AS r FROM ${t} x`);
    const dump = rows.map((r) => r.r).join('\n').toLowerCase();
    for (const n of needles) {
      expect(dump.includes(n.toLowerCase()), `${t}: ${n}`).toBe(false);
      expect(dump.includes(Buffer.from(n).toString('hex')), `${t} hex: ${n}`).toBe(false);
      expect(dump.includes(Buffer.from(n).toString('base64').slice(0, 16).toLowerCase()), `${t} b64: ${n}`).toBe(false);
    }
  }
  for (const m of h.mailer.sent) for (const n of needles) expect(m.text.includes(n)).toBe(false);
  const { rows: audit } = await h.db.query<{ r: string }>(`SELECT x::text AS r FROM audit_log x`);
  expect(audit.some((a) => a.r.includes('@') || a.r.includes('Mehmet') || a.r.includes('Ayşe') || a.r.includes('555 111'))).toBe(false);
  // Gönderilen iletide güvenilir kişi bilgisi kuyrukta kalmaz
  const { rows: q } = await h.db.query(`SELECT 1 FROM email_outbox WHERE status = 'GONDERILDI' AND vars::text LIKE '%Güvenilir%'`);
  expect(q).toHaveLength(0);
});

it('15. Karardan 30 gün sonra belge içeriği silinir, özet ve karar kalır', async () => {
  const { v, heirs } = await ready();
  await h.submitCertificate(await h.portal(heirs[0]), v.id);
  const id = await h.pendingId(v.id);
  await admin.post(`/admin/death-certificates/${id}/decision`, { decision: 'REDDET', reason: 'Okunmuyor' });
  const row = async () => (await h.db.query(`SELECT doc_enc IS NULL AS gone, applicant_name IS NULL AND applicant_phone IS NULL AS contact_gone, length(doc_sha256) AS sha, state, reject_reason FROM death_certificates WHERE id = $1`, [id])).rows[0];
  const start = h.clock.now().getTime();
  h.clock.set(new Date(start + 30 * DAY - 1000));
  await h.jobs();
  expect((await row()).gone).toBe(false);
  h.clock.set(new Date(start + 30 * DAY));
  await h.jobs();
  expect(await row()).toEqual({ gone: true, contact_gone: true, sha: 64, state: 'REDDEDILDI', reject_reason: 'Okunmuyor' });
  const adm = await h.login('yonetici@ornek.com');
  expect((await adm.get(`/admin/death-certificates/${id}`)).body.documentAvailable).toBe(false);
  expect((await adm.get(`/admin/death-certificates/${id}/document`)).status).toBe(404);
});

it('Geçici ayar açıkken PDF dışındaki belge de kabul edilir ve onaylanınca kasa açılır; üretimde ayar kapalıdır', async () => {
  admin = await h.login('yonetici@ornek.com'); // önceki testler saati ileri aldı
  const { v, heirs } = await ready();
  const heir = await h.portal(heirs[0]);
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(40, 7)]);
  h.deps.config.acceptAnyCertFile = true;
  try {
    expect((await h.submitCertificate(heir, v.id, { document: png.toString('base64') })).status).toBe(201);
  } finally {
    h.deps.config.acceptAnyCertFile = false;
  }
  expect((await h.readDirect(heir, v.id).catch(() => 'kapalı'))).not.toEqual([MARKER]);
  const doc = await admin.get(`/admin/death-certificates/${await h.pendingId(v.id)}/document`);
  expect(doc.status).toBe(200);
  expect(png.equals(doc.body)).toBe(true);
  expect(doc.headers.get('content-type')).toBe('application/octet-stream');
  expect(doc.headers.get('content-disposition')).toMatch(/^attachment; filename=".+\.png"$/);
  await h.approve(admin, v.id);
  expect(await h.readDirect(heir, v.id)).toEqual([MARKER]);
  expect(loadConfig({ NODE_ENV: 'production', DATABASE_URL: 'x', JWT_SECRET: 'x', OTP_SECRET: 'x', DOC_ENC_KEY: Buffer.alloc(32).toString('base64') }).acceptAnyCertFile).toBe(false);
});
