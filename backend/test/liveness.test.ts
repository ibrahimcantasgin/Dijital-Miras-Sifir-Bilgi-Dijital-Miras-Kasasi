import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import pg from 'pg';
import { runDailyScan } from '@dm/background';
import { LIVENESS_DAYS, REMINDER_DAYS, livenessDaysLeft, reminderStage, type LivenessStatus } from '@dm/shared';
import { createHarness, DAY, HOUR, MARKER, type Harness } from './harness.js';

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
  const v = await h.vault(o, { heirs: hs, trustees: gs });
  return { o, heirs: hs, trustees: gs, v, t0: h.clock.now().getTime() };
}
const at = (t0: number, days: number, plus = 0) => h.clock.set(new Date(t0 + days * DAY + plus));
const warnings = (email: string) => h.mailsTo(email, /gün kaldı/).map((m) => Number(/(\d+) gün kaldı/.exec(m.subject)![1]));
const adm = () => h.login('yonetici@ornek.com');
/** Son uyarı döneminden geçirip süreyi doldurur */
async function expire(t0: number) {
  at(t0, LIVENESS_DAYS - 1);
  await h.jobs();
  at(t0, LIVENESS_DAYS);
  await h.jobs();
}

describe('Sayaç hesabı', () => {
  it('kademe seçimi: kaçan kademeler birikmez', () => {
    expect([365, 29, 28, 22, 21, 14, 7, 6, 5, 4, 3, 2, 1, 0].map(reminderStage)).toEqual([null, null, 28, 28, 21, 14, 7, 7, 5, 4, 3, 2, 1, null]);
    expect(livenessDaysLeft(new Date(0), null, new Date(1))).toBe(LIVENESS_DAYS);
    expect(livenessDaysLeft(new Date(0), new Date(300 * DAY), new Date(900 * DAY))).toBe(65);
  });
});

it('Doğal yol: 28, 21, 14, 7 ve son 5 gün uyarı; 365. günden önce kapalı, 365. günde açık', async () => {
  const { o, v, heirs, trustees, t0 } = await ready();
  // Bir yıl boyunca saat başı değil, her gün iki kez tarama: fazladan ileti gitmemeli
  for (let d = 330; d < LIVENESS_DAYS; d++) {
    at(t0, d);
    await h.jobs();
    at(t0, d, 5 * HOUR);
    await h.jobs();
  }
  expect(warnings(o.email)).toEqual([...REMINDER_DAYS]);
  at(t0, LIVENESS_DAYS, -HOUR);
  await h.jobs();
  expect(await h.state(v.id)).toBe('HAZIR');
  expect((await h.claim(await h.portal(heirs[0]), v.id)).status).toBe(409);
  at(t0, LIVENESS_DAYS);
  for (let i = 0; i < 3; i++) await h.jobs();
  expect(await h.state(v.id)).toBe('TALEBE_ACIK');
  expect(warnings(o.email)).toHaveLength(REMINDER_DAYS.length);
  // Mirasçılar ve güvenilir kişiler birer kez uyarılır
  expect(h.mailsTo(heirs[0], /açılış aşamasında/)).toHaveLength(1);
  expect(h.mailsTo(heirs[0], /açılış aşamasında/)[0].text).toContain(trustees[1]);
  for (const t of trustees) expect(h.mailsTo(t, /girmeniz bekleniyor/)).toHaveLength(1);
  expect(h.mailsTo(o.email, /mirasçılarınıza açıldı/)).toHaveLength(1);

  // K parça toplanınca açılır; doğrudan açılış bu yolda çalışmaz
  const heir = await h.portal(heirs[0]);
  expect((await heir.get(`/portal/vaults/${v.id}/heir-package`)).body.kod).toBe('ERISIM_KOSULLARI');
  const c = await h.claim(heir, v.id);
  await h.submitCode(await h.portal(trustees[0]), v);
  expect((await heir.get(`/claims/${c.body.id}/package`)).status).toBe(403);
  await h.submitCode(await h.portal(trustees[1]), v);
  expect(await h.readContent(heir, c.body.id)).toBe(MARKER);
});

it('Sahibin her girişi sayacı 365 güne çıkarır ve yeni dönemin uyarıları yeniden işler', async () => {
  const { o, t0 } = await ready();
  at(t0, LIVENESS_DAYS - 3);
  await h.jobs();
  expect(warnings(o.email)).toEqual([3]);
  const c = await h.login(o.email);
  const st = (await c.get<LivenessStatus>('/liveness/status')).body;
  expect(st).toMatchObject({ totalDays: 365, daysLeft: 365, remindersSent: [], pausedAt: null, certificate: null });
  at(t0, LIVENESS_DAYS + 5);
  await h.jobs();
  expect(warnings(o.email)).toEqual([3]);
  at(t0, 2 * LIVENESS_DAYS - 3 - 28);
  await h.jobs();
  expect(warnings(o.email)).toEqual([3, 28]);
});

it('Hatalı parola ve portal girişi sayacı değiştirmez', async () => {
  const { o, heirs, t0 } = await ready();
  at(t0, 100);
  const proof = async () => (await h.db.query(`SELECT last_proof_at, proof_cycle FROM users WHERE email = $1`, [o.email])).rows[0];
  const before = await proof();
  expect((await h.client(o.email).post('/auth/login', { email: o.email, authVerifier: 'A'.repeat(44) })).status).toBe(401);
  await h.portal(heirs[0]);
  expect(await proof()).toEqual(before);
});

it('Gönderilmeyi bekleyen uyarı, sahip giriş yaparsa gitmez', async () => {
  const { o, t0 } = await ready();
  at(t0, LIVENESS_DAYS - 7);
  await runDailyScan(h.deps.scheduler);
  await h.login(o.email);
  await h.sendMail();
  expect(warnings(o.email)).toEqual([]);
});

it('Sunucu uzun süre kapalı kaldıysa: önce son uyarı, kasa en erken 24 saat sonra açılır', async () => {
  const { o, v, t0 } = await ready();
  at(t0, LIVENESS_DAYS + 40);
  await h.jobs();
  expect(await h.state(v.id)).toBe('HAZIR');
  expect(warnings(o.email)).toEqual([1]);
  at(t0, LIVENESS_DAYS + 40, 23 * HOUR);
  await h.jobs();
  expect(await h.state(v.id)).toBe('HAZIR');
  at(t0, LIVENESS_DAYS + 41);
  await h.jobs();
  expect(await h.state(v.id)).toBe('TALEBE_ACIK');
  expect(warnings(o.email)).toEqual([1]);
});

it('Birden çok kasası olan sahibe tek uyarı gider; süre dolunca hepsi açılır, TASLAK kasa açılmaz', async () => {
  const { o, v, t0 } = await ready();
  const v2 = await h.vault(o, { heirs: ['cok-m@ornek.com'], trustees: ['cok-g1@ornek.com', 'cok-g2@ornek.com'] });
  const draft = await h.vault(o, { heirs: ['cok-m@ornek.com'], trustees: [] });
  at(t0, LIVENESS_DAYS - 14);
  await h.jobs();
  expect(warnings(o.email)).toEqual([14]);
  await expire(t0);
  expect([await h.state(v.id), await h.state(v2.id), await h.state(draft.id)]).toEqual(['TALEBE_ACIK', 'TALEBE_ACIK', 'TASLAK']);
  expect(h.mailsTo(o.email, /mirasçılarınıza açıldı/)).toHaveLength(1);
});

it('Ölüm belgesi sunulunca sayaç durur; ret edilirse kaldığı günden sürer', async () => {
  const { o, v, heirs, t0 } = await ready();
  at(t0, LIVENESS_DAYS - 10);
  await h.jobs();
  expect(warnings(o.email)).toEqual([10]);
  await h.submitCertificate(await h.portal(heirs[0]), v.id);
  // 60 gün inceleme: normalde süre çoktan dolardı
  at(t0, LIVENESS_DAYS + 50);
  await h.jobs();
  expect(await h.state(v.id)).toBe('HAZIR');
  expect(warnings(o.email)).toEqual([10]);
  await (await adm()).post(`/admin/death-certificates/${await h.pendingId(v.id)}/decision`, { decision: 'REDDET', reason: 'Barkod bulunamadı' });
  const { rows } = await h.db.query(`SELECT last_proof_at, counter_paused_at FROM users WHERE email = $1`, [o.email]);
  expect(rows[0].counter_paused_at).toBeNull();
  expect(livenessDaysLeft(rows[0].last_proof_at, null, h.clock.now())).toBe(10);
  at(t0, LIVENESS_DAYS + 53);
  await h.jobs();
  expect(warnings(o.email)).toEqual([10, 7]);
  at(t0, LIVENESS_DAYS + 59);
  await h.jobs();
  expect(await h.state(v.id)).toBe('HAZIR');
  at(t0, LIVENESS_DAYS + 60);
  await h.jobs();
  expect(await h.state(v.id)).toBe('TALEBE_ACIK');
});

it('Sahip girişi incelenen başvuruyu iptal eder ve sayacı baştan başlatır', async () => {
  const { o, v, heirs, trustees, t0 } = await ready();
  at(t0, 200);
  await h.submitCertificate(await h.portal(heirs[0]), v.id);
  const c = await h.login(o.email);
  await h.sendMail();
  expect((await c.get<LivenessStatus>('/liveness/status')).body).toMatchObject({ daysLeft: 365, pausedAt: null, certificate: null });
  expect((await h.db.query(`SELECT state FROM death_certificates WHERE vault_id = $1`, [v.id])).rows[0].state).toBe('IPTAL');
  expect(h.mailsTo(heirs[0], /süreç durduruldu/)).toHaveLength(1);
  expect(h.mailsTo(trustees[0], /süreç durduruldu/)).toHaveLength(0);
});

it('Süre dolmuş kasada sahip girişi süreci, talebi ve parçaları temizler; ilgililere birer ileti gider', async () => {
  const { o, v, heirs, trustees, t0 } = await ready(2);
  await expire(t0);
  await h.claim(await h.portal(heirs[0]), v.id);
  await h.submitCode(await h.portal(trustees[0]), v);
  expect((await h.confirmAlive(o)).status).toBe(200);
  await h.sendMail();
  expect(await h.state(v.id)).toBe('HAZIR');
  const q = async (sql: string) => (await h.db.query(sql, [v.id])).rows.map((r) => r.state);
  expect(await q(`SELECT state FROM liveness_processes WHERE vault_id = $1`)).toEqual(['SAHIP_IPTAL']);
  expect(await q(`SELECT state FROM claims WHERE vault_id = $1`)).toEqual(['IPTAL']);
  expect((await h.db.query(`SELECT 1 FROM share_submissions s JOIN claims c ON c.id = s.claim_id WHERE c.vault_id = $1`, [v.id])).rowCount).toBe(0);
  for (const e of [...heirs, ...trustees]) expect(h.mailsTo(e, /süreç durduruldu/), e).toHaveLength(1);
});

it('Belge onayı, sahip girişi ve sayaç taraması aynı anda: sonuç tutarlı', async () => {
  const outcomes = new Set<string>();
  for (let i = 0; i < 10; i++) {
    const { o, v, heirs, t0 } = await ready();
    at(t0, LIVENESS_DAYS - 1);
    await h.jobs();
    await h.submitCertificate(await h.portal(heirs[0]), v.id);
    at(t0, LIVENESS_DAYS);
    const a = await adm();
    const alive = () => h.confirmAlive(o);
    const decide = () => h.approve(a, v.id);
    const first = i % 4 < 2 ? [alive(), decide()] : [decide(), alive()];
    const [r] = await Promise.all([Promise.all(first), runDailyScan(h.deps.scheduler)]);
    for (const x of r) expect(x.status).toBeLessThan(500);
    // Sahip girişi ne zaman uygulanırsa uygulansın kasa kapalı ve temiz kalır
    expect(await h.state(v.id)).toBe('HAZIR');
    const { rows } = await h.db.query(
      `SELECT (SELECT count(*) FROM liveness_processes WHERE vault_id = $1 AND state <> 'SAHIP_IPTAL')::int AS p,
              (SELECT state FROM death_certificates WHERE vault_id = $1) AS d,
              (SELECT counter_paused_at IS NULL FROM users WHERE email = $2) AS running`,
      [v.id, o.email],
    );
    expect(rows[0]).toEqual({ p: 0, d: 'IPTAL', running: true });
    outcomes.add(r.map((x) => x.status).sort().join());
  }
  expect(outcomes.size).toBeGreaterThan(0);
});

it('Zamanlayıcı rolü varlıkları, parça sunumlarını, anahtar kopyalarını, telefonları ve belge içeriğini okuyamaz', async () => {
  const name = (await h.db.query<{ d: string }>('SELECT current_database() AS d')).rows[0].d;
  const u = new URL(process.env.TEST_DATABASE_URL ?? 'postgres://postgres:postgres@localhost:5432/postgres');
  u.pathname = `/${name}`;
  u.username = 'dm_test_scheduler';
  u.password = 'dm_test';
  const c = new pg.Client({ connectionString: u.toString() });
  await c.connect();
  for (const sql of [
    'SELECT blob FROM assets', 'SELECT encrypted_share FROM share_submissions', 'SELECT doc_enc FROM death_certificates',
    'SELECT barcode FROM death_certificates', 'SELECT applicant_phone FROM death_certificates', 'SELECT commitment FROM shares',
    'SELECT full_name FROM users', 'SELECT phone FROM users', 'SELECT release_key FROM vaults', 'SELECT private_key_enc FROM release_key',
    'SELECT email FROM portal_notice_reads', 'UPDATE trustees SET phone = NULL', 'UPDATE users SET last_proof_at = now()',
  ]) {
    await expect(c.query(sql), sql).rejects.toMatchObject({ code: '42501' });
  }
  await c.query('SELECT email, full_name, phone FROM trustees');
  await c.end();
});
