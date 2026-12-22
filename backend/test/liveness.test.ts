import { afterAll, beforeAll, expect, it } from 'vitest';
import pg from 'pg';
import { runDailyScan } from '@dm/background';
import { createHarness, DAY, HOUR, type Harness } from './harness.js';

let h: Harness;
beforeAll(async () => {
  h = await createHarness();
  await h.admin();
});
afterAll(() => h.close());

let seq = 0;
async function ready(heirs = 1) {
  const p = `y${++seq}`;
  const o = await h.owner(`${p}-sahip@ornek.com`);
  const hs = Array.from({ length: heirs }, (_, i) => `${p}-m${i + 1}@ornek.com`);
  const gs = [`${p}-g1@ornek.com`, `${p}-g2@ornek.com`];
  return { o, heirs: hs, trustees: gs, v: await h.vault(o, { heirs: hs, trustees: gs }) };
}
/** Aralığı aşar ve 30 günlük süreci başlatır; süreç başlangıcını döndürür */
async function startProcess(vaultId: string): Promise<number> {
  h.clock.advance(91 * DAY);
  await h.jobs();
  expect(await h.state(vaultId)).toBe('ONAY_SURECINDE');
  return h.clock.now().getTime();
}

it('8. Doğal yol: 29 gün 23 saatte kapalı, 30. günde açık; beş hatırlatma; tekrar yok', async () => {
  const { o, v, heirs, trustees } = await ready();
  const t0 = await startProcess(v.id);
  for (const d of [1, 7, 14, 21, 28]) {
    h.clock.set(new Date(t0 + d * DAY));
    for (let i = 0; i < 3; i++) await h.jobs();
  }
  h.clock.set(new Date(t0 + 29 * DAY + 23 * HOUR));
  await h.jobs();
  expect(await h.state(v.id)).toBe('ONAY_SURECINDE');
  expect(h.mailsTo(o.email, /yaşam kanıt/i)).toHaveLength(5);
  h.clock.set(new Date(t0 + 30 * DAY));
  for (let i = 0; i < 3; i++) await h.jobs();
  expect(await h.state(v.id)).toBe('TALEBE_ACIK');
  expect(h.mailsTo(o.email, /yaşam kanıt/i)).toHaveLength(5);
  expect(h.mailsTo(heirs[0], /açılış aşamasında/)).toHaveLength(1);
  expect(h.mailsTo(heirs[0], /açılış aşamasında/)[0].text).toContain(trustees[1]);
  for (const t of trustees) expect(h.mailsTo(t, /girmeniz bekleniyor/)).toHaveLength(1);
  expect((await h.claim(await h.portal(heirs[0]), v.id)).status).toBe(201);
});

it('İnceleme sürerken 30 gün dolarsa kasa doğal yoldan açılır, başvuru iptal olur', async () => {
  const { v, heirs } = await ready();
  const t0 = await startProcess(v.id);
  await h.submitCertificate(await h.portal(heirs[0]), v.id);
  h.clock.set(new Date(t0 + 30 * DAY));
  await h.jobs();
  expect(await h.state(v.id)).toBe('TALEBE_ACIK');
  const { rows } = await h.db.query(`SELECT state, purge_at IS NOT NULL AS p FROM death_certificates WHERE vault_id = $1`, [v.id]);
  expect(rows).toEqual([{ state: 'IPTAL', p: true }]);
});

it('Süreç açıkken onaylanan belge mevcut süreci kullanır ve beklemeden açar', async () => {
  const { v, heirs } = await ready();
  await startProcess(v.id);
  await h.submitCertificate(await h.portal(heirs[0]), v.id);
  expect((await h.approve(await h.login('yonetici@ornek.com'), v.id)).status).toBe(200);
  const { rows } = await h.db.query(`SELECT state, trigger FROM liveness_processes WHERE vault_id = $1`, [v.id]);
  expect(rows).toEqual([{ state: 'BELGEYLE_ACILDI', trigger: 'OLUM_BELGESI' }]);
  h.clock.advance(31 * DAY);
  await h.jobs();
  expect(h.mailsTo(heirs[0], /açılış aşamasında/)).toHaveLength(1);
});

it('9. Sahip onayı süreci, talepleri, parçaları ve başvuruyu temizler', async () => {
  const { o, v, heirs, trustees } = await ready(2);
  const heir = await h.portal(heirs[0]);
  await h.submitCertificate(heir, v.id);
  await h.approve(await h.login('yonetici@ornek.com'), v.id);
  await h.claim(heir, v.id);
  await h.submitCode(await h.portal(trustees[0]), v);
  expect((await h.db.query(`SELECT 1 FROM share_submissions`)).rowCount).toBeGreaterThan(0);
  expect((await h.confirmAlive(o)).status).toBe(200);
  await h.sendMail();
  expect(await h.state(v.id)).toBe('HAZIR');
  const q = async (sql: string) => (await h.db.query(sql, [v.id])).rows.map((r) => r.state);
  expect(await q(`SELECT state FROM liveness_processes WHERE vault_id = $1`)).toEqual(['SAHIP_IPTAL']);
  expect(await q(`SELECT state FROM claims WHERE vault_id = $1`)).toEqual(['IPTAL']);
  expect(await q(`SELECT state FROM death_certificates WHERE vault_id = $1`)).toEqual(['IPTAL']);
  expect((await h.db.query(`SELECT 1 FROM share_submissions s JOIN claims c ON c.id = s.claim_id WHERE c.vault_id = $1`, [v.id])).rowCount).toBe(0);
  for (const e of [...heirs, ...trustees]) expect(h.mailsTo(e, /süreç durduruldu/), e).toHaveLength(1);
});

it('Süreç yokken incelenen başvuru da sahip onayıyla iptal olur', async () => {
  const { o, v, heirs, trustees } = await ready();
  await h.submitCertificate(await h.portal(heirs[0]), v.id);
  await h.confirmAlive(o);
  await h.sendMail();
  expect(await h.state(v.id)).toBe('HAZIR');
  expect((await h.db.query(`SELECT state FROM death_certificates WHERE vault_id = $1`, [v.id])).rows[0].state).toBe('IPTAL');
  expect(h.mailsTo(heirs[0], /süreç durduruldu/)).toHaveLength(1);
  expect(h.mailsTo(trustees[0], /süreç durduruldu/)).toHaveLength(0);
});

it('Onaylanmış başvuru yeniden kullanılmaz: iptalden sonra yeni başvuru ve açılış çalışır', async () => {
  const { o, v, heirs } = await ready();
  const heir = await h.portal(heirs[0]);
  const adm = await h.login('yonetici@ornek.com');
  await h.submitCertificate(heir, v.id);
  await h.approve(adm, v.id);
  await h.confirmAlive(o);
  await h.submitCertificate(heir, v.id);
  expect((await h.approve(adm, v.id)).status).toBe(200);
  expect(await h.state(v.id)).toBe('TALEBE_ACIK');
  expect((await h.claim(heir, v.id)).status).toBe(201);
});

it('10. Belge onayı, sahip onayı ve 30. gün taraması aynı anda: sonuç tutarlı', async () => {
  const outcomes = new Set<string>();
  for (let i = 0; i < 8; i++) {
    const { o, v, heirs } = await ready();
    const withScan = i % 2 === 0;
    const t0 = withScan ? await startProcess(v.id) : h.clock.now().getTime();
    await h.submitCertificate(await h.portal(heirs[0]), v.id);
    if (withScan) h.clock.set(new Date(t0 + 30 * DAY));
    const adm = await h.login('yonetici@ornek.com');
    const alive = () => h.confirmAlive(o);
    const decide = () => h.approve(adm, v.id);
    const first = i % 4 < 2 ? [alive(), decide()] : [decide(), alive()];
    const [a] = await Promise.all([Promise.all(first), withScan ? runDailyScan(h.deps.scheduler) : null]);
    for (const r of a) expect(r.status).toBeLessThan(500);
    // Sahip onayı ne zaman uygulanırsa uygulansın kasa kapalı ve temiz kalır
    expect(await h.state(v.id)).toBe('HAZIR');
    const { rows } = await h.db.query(
      `SELECT (SELECT count(*) FROM liveness_processes WHERE vault_id = $1 AND state <> 'SAHIP_IPTAL')::int AS p,
              (SELECT state FROM death_certificates WHERE vault_id = $1) AS d`,
      [v.id],
    );
    expect(rows[0]).toEqual({ p: 0, d: 'IPTAL' });
    outcomes.add(a.map((r) => r.status).sort().join());
  }
  expect(outcomes.size).toBeGreaterThan(0);
});

it('Zamanlayıcı rolü varlıkları, parça sunumlarını ve belge içeriğini okuyamaz', async () => {
  const name = (await h.db.query<{ d: string }>('SELECT current_database() AS d')).rows[0].d;
  const u = new URL(process.env.TEST_DATABASE_URL ?? 'postgres://postgres:postgres@localhost:5432/postgres');
  u.pathname = `/${name}`;
  u.username = 'dm_test_scheduler';
  u.password = 'dm_test';
  const c = new pg.Client({ connectionString: u.toString() });
  await c.connect();
  for (const sql of [
    'SELECT blob FROM assets', 'SELECT encrypted_share FROM share_submissions', 'SELECT doc_enc FROM death_certificates',
    'SELECT barcode FROM death_certificates', 'SELECT commitment FROM shares', 'SELECT full_name FROM users', 'UPDATE trustees SET phone = NULL',
  ]) {
    await expect(c.query(sql), sql).rejects.toMatchObject({ code: '42501' });
  }
  await c.query('SELECT email, full_name, phone FROM trustees');
  await c.end();
});
