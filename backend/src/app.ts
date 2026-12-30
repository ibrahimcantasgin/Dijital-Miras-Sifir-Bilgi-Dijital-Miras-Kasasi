/**
 * Express uygulaması: güvenlik başlıkları, OpenAPI doğrulaması (güvenlik_mimarisi/openapi.yaml), yönlendiriciler,
 * hata işleyici ve (varsa) derlenmiş web arayüzü.
 */
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express, { type Express, type RequestHandler } from 'express';
import cookieParser from 'cookie-parser';
import * as OpenApiValidator from 'express-openapi-validator';
import {
  createEnqueueEmail,
  createLivenessRouter,
  recordProofOfLife,
  type ControllableClock,
  type Mailer,
  type MemoryMailer,
  type OutboxWorkerDeps,
  type PoolLike,
  type SchedulerDeps,
} from '@dm/background';
import { ErrorCode, MAX_CERT_BYTES, Role, type Queryable } from '@dm/shared';
import type { Config } from './config.js';
import type { AppDeps } from './context.js';
import { createAudit } from './audit.js';
import { createStateMachine } from './stateMachine.js';
import { createCancelOpenClaims } from './claims.js';
import { closeVault } from './readiness.js';
import { createReleaseKeys } from './releaseKey.js';
import { requireNotice } from './auth/notice.js';
import { ApiError, errorHandler, httpError } from './errors.js';
import { getAuth, loadSession, requireRole } from './auth/session.js';
import { authRouter, verifyOwnerSecret } from './routes/auth.js';
import { vaultsRouter } from './routes/vaults.js';
import { portalRouter } from './routes/portal.js';
import { adminRouter } from './routes/admin.js';
import { adminCertificatesRouter } from './routes/adminCertificates.js';
import { devRouter } from './routes/dev.js';

export const OPENAPI_PATH = fileURLToPath(new URL('../../güvenlik_mimarisi/openapi.yaml', import.meta.url));

/** Bağımlılıkları kurar. Zamanlayıcı ayrı (dm_scheduler) havuzla çalışabilir (FR-4.5.11). */
export function buildDeps(opts: {
  config: Config;
  pool: PoolLike;
  schedulerPool?: PoolLike;
  clock: ControllableClock;
  mailer: Mailer;
}): AppDeps {
  const { config, pool, clock, mailer } = opts;
  const audit = createAudit(clock);
  const sm = createStateMachine(clock);
  const enqueueEmail = createEnqueueEmail(clock);
  const scheduler: SchedulerDeps = { pool: opts.schedulerPool ?? pool, clock, stateMachine: sm, audit, enqueueEmail };
  const outbox: OutboxWorkerDeps = {
    pool: opts.schedulerPool ?? pool,
    clock,
    mailer,
    audit,
    from: config.mailFrom,
    appUrl: config.appUrl,
  };
  const cancelOpenClaims = createCancelOpenClaims(sm, audit);
  const proof = { stateMachine: sm, audit, enqueueEmail, cancelOpenClaims, closeVault: (db: Queryable, id: string) => closeVault(db, sm, id) };
  return {
    config,
    pool,
    clock,
    audit,
    sm,
    enqueueEmail,
    scheduler,
    outbox,
    releaseKeys: createReleaseKeys(pool, config.docEncKey),
    proofOfLife: (c, owner) => recordProofOfLife(proof, c, owner, clock.now()),
  };
}

const securityHeaders =
  (cfg: Config): RequestHandler =>
  (req, res, next) => {
    // NFR-5.2.2: yalnız HTTPS (TLS 1.2+ ters vekilde sonlanır)
    if (cfg.forceHttps && req.header('x-forwarded-proto') !== 'https' && !req.secure) {
      return res.redirect(301, `https://${req.header('host')}${req.originalUrl}`);
    }
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    // hash-wasm (Argon2id) WebAssembly derlemesi için 'wasm-unsafe-eval' gerekir
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
    );
    if (cfg.cookieSecure) res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    if (req.path.startsWith('/api')) res.setHeader('Cache-Control', 'no-store');
    next();
  };

export function createApp(deps: AppDeps, opts: { devMailbox?: MemoryMailer } = {}): Express {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  app.use(securityHeaders(deps.config));
  app.use('/api', cookieParser());
  app.use('/api', loadSession(deps.pool, deps.config, deps.clock));
  app.use('/api', requireNotice(deps.pool));
  // Ölüm belgesi 5 MB PDF'tir ve Base64 ile ~6,7 MB olur. Büyük gövde yalnız bu uçta ve yalnız portal oturumuyla okunur.
  app.post(
    '/api/portal/vaults/:id/death-certificate',
    requireRole(deps.pool, deps.audit, Role.PORTAL),
    express.json({ limit: Math.ceil((MAX_CERT_BYTES * 4) / 3) + 4096 }),
  );
  // Varlık sınırı 1 MiB; base64 ve sarmalayıcı payı için 3 MB
  app.use('/api', express.json({ limit: '3mb' }));
  app.use(
    OpenApiValidator.middleware({
      apiSpec: OPENAPI_PATH,
      validateRequests: { allowUnknownQueryParameters: false },
      validateResponses: false,
      validateSecurity: false,
      ignorePaths: /^(?!\/api\/)/,
    }),
  );

  const api = express.Router();
  api.use(authRouter(deps));
  api.use(vaultsRouter(deps));
  api.use(
    createLivenessRouter({
      ...deps.scheduler,
      pool: deps.pool,
      requireOwner: requireRole(deps.pool, deps.audit, Role.SAHIP),
      verifyOwnerSecret: (db, userId, verifier) => verifyOwnerSecret(deps, db, userId, verifier),
      proofOfLife: deps.proofOfLife,
      httpError: (status, code) => httpError(status, code),
      getAuth: (req) => {
        const a = getAuth(req);
        if (!a.userId) throw new ApiError(403, ErrorCode.YETKI_YOK);
        return { userId: a.userId, email: a.email, sessionId: a.sessionId };
      },
    }),
  );
  api.use(portalRouter(deps));
  api.use(adminRouter(deps));
  api.use(adminCertificatesRouter(deps));
  if (deps.config.devTools) api.use(devRouter(deps, opts.devMailbox));
  api.use((_req, _res, next) => next(new ApiError(404, ErrorCode.BULUNAMADI)));
  app.use('/api', api);

  const dist = deps.config.webDist ? path.resolve(deps.config.webDist) : null;
  if (dist && existsSync(path.join(dist, 'index.html'))) {
    app.use(express.static(dist, { index: false, maxAge: '1h' }));
    app.get('*', (_req, res) => res.sendFile(path.join(dist, 'index.html')));
  }
  app.use(errorHandler);
  return app;
}
