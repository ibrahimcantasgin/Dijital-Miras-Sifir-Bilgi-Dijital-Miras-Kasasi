import { describe, expect, it } from 'vitest';
import { EmailTemplate } from '@dm/shared';
import { addDays, createClock, createMemoryMailer, renderEmail, SmtpError, SENSITIVE_VARS, DAY_MS } from '../src/index.js';

const ctx = { appUrl: 'https://dijitalmiras.example/' };
const vars = {
  token: 'tek-kullanimlik-belirtec',
  code: '123456',
  ownerEmail: 'sahip@ornek.com',
  vaultShortId: 'A1B2C3D4',
  stage: 7,
  daysLeft: 23,
  at: '05.01.2026 12:00',
};

describe('e-posta şablonları (Dİ-6.1.8, Dİ-6.1.9)', () => {
  it('her şablon Türkçe konu, düz metin ve HTML üretir; yasal uyarı içerir', () => {
    for (const t of Object.values(EmailTemplate)) {
      const m = renderEmail(t, vars, ctx);
      expect(m.subject.length, t).toBeGreaterThan(5);
      expect(m.text).toContain('vasiyetname yerine geçmez');
      expect(m.html).toMatch(/^<!doctype html><html lang="tr">/);
      expect(m.text).not.toContain('undefined');
    }
  });

  it('doğrulama bağlantısı ve OTP kodu yalnız kendi şablonlarında yer alır', () => {
    expect(renderEmail(EmailTemplate.EPOSTA_DOGRULAMA, vars, ctx).text).toContain(vars.token);
    expect(renderEmail(EmailTemplate.OTP_KODU, vars, ctx).text).toContain(vars.code);
    for (const t of Object.values(EmailTemplate)) {
      if (t === EmailTemplate.EPOSTA_DOGRULAMA || t === EmailTemplate.OTP_KODU) continue;
      const m = renderEmail(t, vars, ctx);
      expect(m.text, t).not.toContain(vars.token);
      expect(m.text, t).not.toContain(vars.code);
    }
    expect(SENSITIVE_VARS).toEqual(expect.arrayContaining(['code', 'token']));
  });

  it('mirasçı bilgilendirmesi kimin kaydettiğini ve aydınlatma bağlantısını içerir (FR-4.3.3)', () => {
    const m = renderEmail(EmailTemplate.MIRASCI_BILGILENDIRME, vars, ctx);
    expect(m.text).toContain('sahip@ornek.com');
    expect(m.text).toContain('https://dijitalmiras.example/aydinlatma');
  });

  it('HTML çıktısında değişkenler kaçışlanır', () => {
    const m = renderEmail(EmailTemplate.MIRASCI_BILGILENDIRME, { ...vars, ownerEmail: '<script>x</script>@ornek.com' }, ctx);
    expect(m.html).not.toContain('<script>');
    expect(m.html).toContain('&lt;script&gt;');
  });
});

describe('saat', () => {
  it('ileri sarılabilir ve sıfırlanabilir', () => {
    const c = createClock();
    c.set(new Date('2026-01-01T00:00:00Z'));
    c.advance(DAY_MS);
    expect(c.now().toISOString()).toBe('2026-01-02T00:00:00.000Z');
    expect(addDays(c.now(), 30).toISOString()).toBe('2026-02-01T00:00:00.000Z');
    c.reset();
    expect(Math.abs(c.now().getTime() - Date.now())).toBeLessThan(1000);
  });
});

describe('bellek içi posta kutusu', () => {
  it('belirlenen kodla başarısız olur; 4xx geçicidir, 5xx kalıcıdır', async () => {
    const m = createMemoryMailer();
    m.failNext(451);
    m.failNext(550);
    const msg = { from: 'a@b.c', to: 'x@y.z', subject: 's', text: 't', html: 'h' };
    const e1 = await m.send(msg).catch((e) => e);
    expect(e1).toBeInstanceOf(SmtpError);
    expect(e1.transient).toBe(true);
    const e2 = await m.send(msg).catch((e) => e);
    expect(e2.transient).toBe(false);
    await expect(m.send(msg)).resolves.toEqual({ code: 250 });
    expect(m.sent).toHaveLength(1);
  });
});
