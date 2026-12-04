-- 001: Hesap, oturum, kasa, varlık, mirasçı, yetki, güvenilir kişi ve parça tabloları (sahibi: Metin ERKAN, İP3)
-- Dİ-6.1.1: tüm ilişkiler yabancı anahtarlıdır; şifreli alanlar bytea'dır; içerik için düz metin sütunu yoktur.
-- Sunucu yalnız şifreli blobları, sarmalanmış anahtarları, parça taahhüt özetlerini ve işletim verisini tutar.

CREATE TABLE users (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email           text NOT NULL CHECK (email = lower(email) AND length(email) BETWEEN 3 AND 254),
  role            text NOT NULL CHECK (role IN ('SAHIP', 'YONETICI')),
  state           text NOT NULL DEFAULT 'DOGRULAMA_BEKLIYOR' CHECK (state IN ('DOGRULAMA_BEKLIYOR', 'ETKIN')),
  -- Tarayıcıda türetilen giriş doğrulayıcısının Argon2id özeti (PHC biçimi). Ana parola sunucuya hiç gelmez.
  verifier_hash   text NOT NULL,
  interval_days   integer NOT NULL DEFAULT 90 CHECK (interval_days IN (30, 60, 90, 180)),
  last_proof_at   timestamptz NOT NULL,
  created_at      timestamptz NOT NULL
);
CREATE UNIQUE INDEX users_email_uq ON users (email);

-- FR-4.1.4, Dİ-6.1.6: aydınlatma metni sürümü ve onay zamanı
CREATE TABLE consents (
  id           bigserial PRIMARY KEY,
  user_id      uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  version      integer NOT NULL CHECK (version >= 1),
  accepted_at  timestamptz NOT NULL,
  UNIQUE (user_id, version)
);

CREATE TABLE email_verifications (
  token_hash  text PRIMARY KEY,
  user_id     uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  expires_at  timestamptz NOT NULL,
  used_at     timestamptz
);

-- Oturumlar: sahip/yönetici (user_id dolu) veya portal (mirasçı/güvenilir kişi; yalnız e-posta)
CREATE TABLE sessions (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  role          text NOT NULL CHECK (role IN ('SAHIP', 'YONETICI', 'PORTAL')),
  user_id       uuid REFERENCES users (id) ON DELETE CASCADE,
  email         text NOT NULL CHECK (email = lower(email)),
  created_at    timestamptz NOT NULL,
  last_seen_at  timestamptz NOT NULL,
  revoked_at    timestamptz,
  CHECK ((role = 'PORTAL') = (user_id IS NULL))
);
CREATE INDEX sessions_user_idx ON sessions (user_id) WHERE revoked_at IS NULL;

-- FR-4.7.1: 10 dakika geçerli 6 haneli kod; yalnız özeti saklanır
CREATE TABLE otp_codes (
  id          bigserial PRIMARY KEY,
  email       text NOT NULL CHECK (email = lower(email)),
  code_hash   text NOT NULL,
  expires_at  timestamptz NOT NULL,
  used_at     timestamptz,
  created_at  timestamptz NOT NULL
);
CREATE INDEX otp_codes_email_idx ON otp_codes (email, created_at DESC);

-- FR-4.1.5, NFR-5.2.2: kaba kuvvet sınırı için deneme kayıtları (yalnız e-posta ve sonuç)
CREATE TABLE login_attempts (
  id       bigserial PRIMARY KEY,
  kind     text NOT NULL CHECK (kind IN ('PAROLA', 'OTP', 'OTP_ISTEK')),
  subject  text NOT NULL,
  success  boolean NOT NULL,
  at       timestamptz NOT NULL
);
CREATE INDEX login_attempts_idx ON login_attempts (kind, subject, at DESC);

CREATE TABLE vaults (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id     uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  name_enc     bytea NOT NULL,                -- kasa adı, kasa anahtarıyla şifreli
  wrapped_key  bytea NOT NULL,                -- kasa anahtarı, sahibin KEK'iyle sarmalanmış
  state        text NOT NULL DEFAULT 'TASLAK' CHECK (state IN ('TASLAK', 'HAZIR', 'ONAY_SURECINDE', 'TALEBE_ACIK')),
  key_version  integer NOT NULL DEFAULT 1 CHECK (key_version >= 1),
  k            integer,
  n            integer,
  created_at   timestamptz NOT NULL,
  updated_at   timestamptz NOT NULL,
  -- Dİ-6.1.3 / BR-03: 2 ≤ K ≤ N ≤ 10
  CONSTRAINT vaults_threshold_chk CHECK ((k IS NULL AND n IS NULL) OR (k >= 2 AND k <= n AND n <= 10))
);
CREATE INDEX vaults_owner_idx ON vaults (owner_id);
CREATE INDEX vaults_state_idx ON vaults (state);

CREATE TABLE assets (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  vault_id         uuid NOT NULL REFERENCES vaults (id) ON DELETE CASCADE,
  iv               bytea NOT NULL CHECK (length(iv) = 12),
  blob             bytea NOT NULL,             -- AES-256-GCM şifreli varlık (tür, başlık, alanlar)
  key_version      integer NOT NULL,
  idempotency_key  text NOT NULL,
  created_at       timestamptz NOT NULL,
  -- FR-4.2.5: aynı istek anahtarıyla en fazla bir kayıt
  UNIQUE (vault_id, idempotency_key)
);

CREATE TABLE heirs (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  vault_id    uuid NOT NULL REFERENCES vaults (id) ON DELETE CASCADE,
  email       text NOT NULL CHECK (email = lower(email)),
  name_enc    bytea NOT NULL,
  created_at  timestamptz NOT NULL,
  -- FR-4.3.2: aynı kasada aynı e-postayla ikinci mirasçı yok
  UNIQUE (vault_id, email),
  UNIQUE (id, vault_id)
);
CREATE INDEX heirs_email_idx ON heirs (email);

-- Kasa erişim yetkisi: YOK → AKTİF → GERİ ALINDI (BR-02: kasa bazında)
CREATE TABLE grants (
  heir_id     uuid PRIMARY KEY,
  vault_id    uuid NOT NULL REFERENCES vaults (id) ON DELETE CASCADE,
  state       text NOT NULL DEFAULT 'YOK' CHECK (state IN ('YOK', 'AKTIF', 'GERI_ALINDI')),
  updated_at  timestamptz NOT NULL,
  FOREIGN KEY (heir_id, vault_id) REFERENCES heirs (id, vault_id) ON DELETE CASCADE
);

CREATE TABLE trustees (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  vault_id    uuid NOT NULL REFERENCES vaults (id) ON DELETE CASCADE,
  email       text NOT NULL CHECK (email = lower(email)),
  name_enc    bytea NOT NULL,
  created_at  timestamptz NOT NULL,
  UNIQUE (vault_id, email),
  UNIQUE (id, vault_id)
);
CREATE INDEX trustees_email_idx ON trustees (email);

-- Parça kaydı: yalnız SHA-256 taahhüt özeti tutulur; parça değeri sunucuda yoktur (FR-4.4.4, NFR-5.2.4)
CREATE TABLE shares (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  vault_id      uuid NOT NULL REFERENCES vaults (id) ON DELETE CASCADE,
  key_version   integer NOT NULL CHECK (key_version >= 1),
  idx           integer NOT NULL CHECK (idx BETWEEN 1 AND 10),
  trustee_id    uuid NOT NULL,
  commitment    text NOT NULL CHECK (commitment ~ '^[0-9a-f]{64}$'),
  state         text NOT NULL DEFAULT 'DAGITIM_BEKLIYOR' CHECK (state IN ('DAGITIM_BEKLIYOR', 'DAGITILDI', 'GECERSIZ')),
  created_at    timestamptz NOT NULL,
  delivered_at  timestamptz,
  UNIQUE (vault_id, key_version, idx),
  FOREIGN KEY (trustee_id, vault_id) REFERENCES trustees (id, vault_id) ON DELETE CASCADE
);
