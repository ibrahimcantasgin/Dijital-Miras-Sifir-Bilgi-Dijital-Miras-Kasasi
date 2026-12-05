-- 002: Yaşam kanıtı süreci, kademe hatırlatmaları ve e-posta kuyruğu (sahibi: Berkay KOCULU, İP5)

-- Onay süreci: SÜRÜYOR → SÜRE DOLDU | SAHİP TARAFINDAN İPTAL
CREATE TABLE liveness_processes (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  vault_id    uuid NOT NULL REFERENCES vaults (id) ON DELETE CASCADE,
  state       text NOT NULL DEFAULT 'SURUYOR' CHECK (state IN ('SURUYOR', 'SURE_DOLDU', 'SAHIP_IPTAL')),
  -- FR-4.5.2: başlangıç, ilk hatırlatmanın SMTP'ce kabul edildiği andır
  started_at  timestamptz NOT NULL,
  ends_at     timestamptz NOT NULL,
  closed_at   timestamptz,
  CHECK (ends_at > started_at)
);
-- Dİ-6.1.3: kasa başına tek açık süreç
CREATE UNIQUE INDEX liveness_one_open_uq ON liveness_processes (vault_id) WHERE state IN ('SURUYOR', 'SURE_DOLDU');

-- Dİ-6.1.3 / FR-4.5.5: (süreç, kademe) başına tek hatırlatma
CREATE TABLE reminders (
  id          bigserial PRIMARY KEY,
  process_id  uuid NOT NULL REFERENCES liveness_processes (id) ON DELETE CASCADE,
  stage       integer NOT NULL CHECK (stage IN (0, 7, 14, 21, 28)),
  created_at  timestamptz NOT NULL,
  UNIQUE (process_id, stage)
);

-- Outbox: API ve zamanlayıcı e-postayı yalnız bu tabloya yazar; gönderimi outbox işçisi yapar.
-- vars yalnız şablon değişkenlerini taşır; iletiden sonra temizlenir. İçerik, parça veya parola asla yazılmaz.
CREATE TABLE email_outbox (
  id               bigserial PRIMARY KEY,
  template         text NOT NULL,
  to_email         text NOT NULL CHECK (to_email = lower(to_email)),
  vars             jsonb NOT NULL DEFAULT '{}'::jsonb,
  ref              text,
  status           text NOT NULL DEFAULT 'BEKLIYOR' CHECK (status IN ('BEKLIYOR', 'GONDERILDI', 'BASARISIZ')),
  attempts         integer NOT NULL DEFAULT 0,
  next_attempt_at  timestamptz NOT NULL,
  accepted_at      timestamptz,
  last_code        integer,
  created_at       timestamptz NOT NULL
);
CREATE INDEX email_outbox_due_idx ON email_outbox (next_attempt_at) WHERE status = 'BEKLIYOR';
CREATE INDEX email_outbox_ref_idx ON email_outbox (ref) WHERE ref IS NOT NULL;
