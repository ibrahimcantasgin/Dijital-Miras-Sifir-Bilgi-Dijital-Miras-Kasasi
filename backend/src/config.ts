/** Ortam değişkenlerinden yapılandırma. Gizli değerler koda yazılmaz; backend/.env dosyasına bakın. */
import { ACCEPT_ANY_CERT_FILE } from '@dm/shared';

export interface Argon2ServerParams {
  iterations: number;
  memorySize: number;
  parallelism: number;
}

export interface Config {
  /** Geçici: ölüm belgesi olarak her tür dosya kabul edilir (ACCEPT_ANY_CERT_FILE); üretimde hep kapalıdır */
  acceptAnyCertFile: boolean;
  port: number;
  databaseUrl: string;
  /** FR-4.5.11: zamanlayıcı ayrı (dm_scheduler) kullanıcıyla bağlanabilir; boşsa databaseUrl kullanılır */
  schedulerDatabaseUrl: string;
  jwtSecret: string;
  /** OTP kodlarının HMAC özeti için sunucu sırrı */
  otpSecret: string;
  /** Ölüm belgelerinin AES-256-GCM anahtarı (32 bayt) */
  docEncKey: Buffer;
  cookieSecure: boolean;
  forceHttps: boolean;
  appUrl: string;
  mailFrom: string;
  /** KVKK başvuruları için aydınlatma metninde yazan adres; boşsa MAIL_FROM içindeki adres */
  privacyContact: string;
  /** Yalnız geliştirme/pilot gösterimi: saati ileri sarma ve işleri elle çalıştırma uçları */
  devTools: boolean;
  scanCron: string;
  outboxCron: string;
  startJobs: boolean;
  /** Sunucuda giriş doğrulayıcısının Argon2id özeti için parametreler (NFR-5.2.1) */
  argon2: Argon2ServerParams;
  /** Derlenmiş web arayüzü klasörü; varsa API aynı süreçte sunar */
  webDist: string | null;
}

function required(env: NodeJS.ProcessEnv, key: string, devDefault: string): string {
  const v = env[key];
  if (v) return v;
  if (env.NODE_ENV === 'production') throw new Error(`${key} ortam değişkeni zorunludur`);
  return devDefault;
}

/** DOC_ENC_KEY: Base64 kodlu tam 32 bayt. Geliştirmede sabit bir anahtar kullanılır; üretimde zorunludur. */
function docKey(env: NodeJS.ProcessEnv): Buffer {
  const key = Buffer.from(required(env, 'DOC_ENC_KEY', Buffer.alloc(32, 'gelistirme-belge-anahtari').toString('base64')), 'base64');
  if (key.length !== 32) throw new Error('DOC_ENC_KEY Base64 kodlu 32 bayt olmalıdır (openssl rand -base64 32)');
  return key;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const mailFrom = env.MAIL_FROM ?? 'Dijital Miras <bildirim@dijitalmiras.local>';
  const databaseUrl = required(env, 'DATABASE_URL', 'postgres://postgres:postgres@localhost:5432/dijital_miras');
  return {
    acceptAnyCertFile: ACCEPT_ANY_CERT_FILE && env.NODE_ENV !== 'production',
    port: Number(env.PORT ?? 3000),
    databaseUrl,
    schedulerDatabaseUrl: env.SCHEDULER_DATABASE_URL || databaseUrl,
    jwtSecret: required(env, 'JWT_SECRET', 'gelistirme-jwt-sirri-uretimde-degistirin'),
    otpSecret: required(env, 'OTP_SECRET', 'gelistirme-otp-sirri-uretimde-degistirin'),
    docEncKey: docKey(env),
    cookieSecure: env.COOKIE_SECURE ? env.COOKIE_SECURE === '1' : env.NODE_ENV === 'production',
    forceHttps: env.FORCE_HTTPS === '1',
    appUrl: env.APP_URL ?? 'http://localhost:5173',
    mailFrom,
    privacyContact: env.PRIVACY_CONTACT_EMAIL || (/<([^<>]+)>/.exec(mailFrom)?.[1] ?? mailFrom),
    devTools: env.DM_DEV_TOOLS === '1' && env.NODE_ENV !== 'production',
    scanCron: env.SCAN_CRON ?? '0 * * * *',
    outboxCron: env.OUTBOX_CRON ?? '*/15 * * * * *',
    startJobs: env.START_JOBS !== '0',
    argon2:
      env.DM_SERVER_ARGON2 === 'fast'
        ? { iterations: 1, memorySize: 1024, parallelism: 1 }
        : { iterations: 2, memorySize: 19 * 1024, parallelism: 1 },
    webDist: env.WEB_DIST ?? null,
  };
}
