/**
 * SMTP iletimi (Nodemailer 6.9.13). NFR-5.2.10: yalnız TLS — STARTTLS (587) veya örtük TLS (465).
 * TLS kurulamazsa ileti gönderilmez. Yalnız yerel geliştirmede (Mailpit) SMTP_ALLOW_INSECURE=1 ile
 * TLS zorunluluğu kapatılabilir; bu ayar üretimde kullanılmaz.
 */
import nodemailer from 'nodemailer';

export interface MailMessage {
  from: string;
  to: string;
  subject: string;
  text: string;
  html: string;
}

export interface SendResult {
  /** SMTP yanıt kodu (ör. 250) */
  code: number;
}

export interface Mailer {
  send(msg: MailMessage): Promise<SendResult>;
}

/** SMTP hatası: responseCode 4xx geçici, 5xx kalıcıdır. Bağlantı/TLS hataları geçici sayılır. */
export class SmtpError extends Error {
  constructor(
    public readonly responseCode: number | null,
    message: string,
  ) {
    super(message);
    this.name = 'SmtpError';
  }
  get transient(): boolean {
    return this.responseCode === null || (this.responseCode >= 400 && this.responseCode < 500);
  }
}

export interface SmtpConfig {
  host: string;
  port: number;
  user?: string;
  pass?: string;
  allowInsecure: boolean;
}

export function smtpConfigFromEnv(env = process.env): SmtpConfig {
  return {
    host: env.SMTP_HOST ?? 'localhost',
    port: Number(env.SMTP_PORT ?? 587),
    user: env.SMTP_USER || undefined,
    pass: env.SMTP_PASS || undefined,
    allowInsecure: env.SMTP_ALLOW_INSECURE === '1',
  };
}

export function createSmtpMailer(cfg: SmtpConfig): Mailer {
  const secure = cfg.port === 465;
  const transport = nodemailer.createTransport({
    host: cfg.host,
    port: cfg.port,
    secure,
    requireTLS: !secure && !cfg.allowInsecure,
    ignoreTLS: cfg.allowInsecure && !secure,
    auth: cfg.user ? { user: cfg.user, pass: cfg.pass } : undefined,
    tls: { minVersion: 'TLSv1.2', rejectUnauthorized: !cfg.allowInsecure },
  });
  return {
    async send(msg) {
      try {
        const info = await transport.sendMail({ ...msg, textEncoding: 'base64' });
        const code = Number(String(info.response ?? '250').slice(0, 3)) || 250;
        return { code };
      } catch (err) {
        const e = err as { responseCode?: number };
        throw new SmtpError(typeof e.responseCode === 'number' ? e.responseCode : null, 'SMTP gönderimi başarısız');
      }
    },
  };
}

/** Testler için bellek içi posta kutusu. failWith ile sıradaki gönderimler belirli kodla başarısız olur. */
export interface MemoryMailer extends Mailer {
  sent: (MailMessage & { at: number })[];
  failNext(code: number | null, times?: number): void;
  clear(): void;
}

export function createMemoryMailer(): MemoryMailer {
  const sent: (MailMessage & { at: number })[] = [];
  let failures: (number | null)[] = [];
  return {
    sent,
    async send(msg) {
      if (failures.length) {
        const code = failures.shift()!;
        throw new SmtpError(code, 'SMTP gönderimi başarısız');
      }
      sent.push({ ...msg, at: Date.now() });
      return { code: 250 };
    },
    failNext(code, times = 1) {
      for (let i = 0; i < times; i++) failures.push(code);
    },
    clear() {
      sent.length = 0;
      failures = [];
    },
  };
}
