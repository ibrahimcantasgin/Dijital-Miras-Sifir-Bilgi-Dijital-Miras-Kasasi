-- 003: Erişim talepleri, parça sunumları ve denetim günlüğü (sahibi: Metin ERKAN, İP3)

-- Erişim talebi: PARÇA BEKLİYOR ⇄ ERİŞİME HAZIR; iptalde İPTAL
CREATE TABLE claims (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  vault_id             uuid NOT NULL REFERENCES vaults (id) ON DELETE CASCADE,
  heir_id              uuid NOT NULL REFERENCES heirs (id) ON DELETE CASCADE,
  process_id           uuid NOT NULL REFERENCES liveness_processes (id) ON DELETE CASCADE,
  key_version          integer NOT NULL,
  k                    integer NOT NULL CHECK (k >= 2 AND k <= 10),
  public_key           bytea NOT NULL,       -- talep açık anahtarı (SPKI)
  wrapped_private_key  bytea NOT NULL,       -- talep parolasıyla sarmalanmış özel anahtar
  state                text NOT NULL DEFAULT 'PARCA_BEKLIYOR' CHECK (state IN ('PARCA_BEKLIYOR', 'ERISIME_HAZIR', 'IPTAL')),
  created_at           timestamptz NOT NULL,
  updated_at           timestamptz NOT NULL,
  first_viewed_at      timestamptz
);
-- Dİ-6.1.3 / BR-11: (süreç, mirasçı) başına tek açık talep
CREATE UNIQUE INDEX claims_one_open_uq ON claims (process_id, heir_id) WHERE state IN ('PARCA_BEKLIYOR', 'ERISIME_HAZIR');
CREATE INDEX claims_vault_idx ON claims (vault_id);

-- Parça sunumu: parça talep açık anahtarıyla şifrelidir; sunucu çözemez (FR-4.8.3)
CREATE TABLE share_submissions (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  claim_id         uuid NOT NULL REFERENCES claims (id) ON DELETE CASCADE,
  idx              integer NOT NULL CHECK (idx BETWEEN 1 AND 10),
  trustee_id       uuid NOT NULL REFERENCES trustees (id) ON DELETE CASCADE,
  commitment       text NOT NULL CHECK (commitment ~ '^[0-9a-f]{64}$'),
  encrypted_share  bytea NOT NULL,
  valid            boolean NOT NULL DEFAULT true,
  created_at       timestamptz NOT NULL,
  -- Dİ-6.1.2: (talep, parça indeksi) çifti benzersiz; BR-04 veritabanında da zorunlu
  UNIQUE (claim_id, idx)
);

-- Denetim günlüğü: içerik, parça, parola, doğrulayıcı veya OTP içermez (FR-4.10.2)
CREATE TABLE audit_log (
  id          bigserial PRIMARY KEY,
  at          timestamptz NOT NULL,
  event       text NOT NULL,
  actor_role  text NOT NULL,
  actor_id    text,
  vault_id    uuid,
  result      text NOT NULL CHECK (result IN ('BASARILI', 'BASARISIZ', 'REDDEDILDI')),
  -- Ret nedeni yalnız hata kodudur (ör. PARCA_TEKRAR); serbest metin ve kişisel veri yazılmaz
  reason      text CHECK (reason IS NULL OR reason ~ '^[A-Z_]{2,40}$')
);
CREATE INDEX audit_log_at_idx ON audit_log (at DESC, id DESC);
CREATE INDEX audit_log_event_idx ON audit_log (event);
CREATE INDEX audit_log_vault_idx ON audit_log (vault_id);

-- NFR-5.2.7: denetim kayıtları yalnızca eklenebilir. Tetikleyici, tablo sahibi dahil herkes için
-- UPDATE/DELETE/TRUNCATE'i engeller; ayrıca 004'te uygulama rolüne yalnız INSERT ve SELECT verilir.
CREATE FUNCTION audit_log_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'audit_log yalnızca eklenebilir' USING ERRCODE = '42501';
END;
$$;
CREATE TRIGGER audit_log_no_update BEFORE UPDATE OR DELETE ON audit_log
  FOR EACH ROW EXECUTE FUNCTION audit_log_append_only();
CREATE TRIGGER audit_log_no_truncate BEFORE TRUNCATE ON audit_log
  FOR EACH STATEMENT EXECUTE FUNCTION audit_log_append_only();
