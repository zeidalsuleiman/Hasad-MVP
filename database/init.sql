-- =============================================================================
-- HASAD — Database initialisation script
-- =============================================================================
-- Equivalent to running all eight Alembic migrations (001–008) in a single
-- transaction.  Placed in /docker-entrypoint-initdb.d/ so PostgreSQL executes
-- it automatically on the very first container start (empty data volume).
--
-- The alembic_version row at the end tells the backend that the schema is
-- already at head, so `alembic upgrade head` becomes a safe no-op on startup.
--
-- Demo credentials (passwords hashed by the Dockerfile build stage):
--   Farmer  →  demo@hasad.app  /  Demo1234!
--   Admin   →  admin@hasad.app /  Admin1234!
-- =============================================================================

BEGIN;

-- ── Migration 001: Initial schema ─────────────────────────────────────────────

CREATE TABLE users (
    id                  UUID        NOT NULL,
    full_name           VARCHAR     NOT NULL,
    email               VARCHAR     NOT NULL,
    password_hash       VARCHAR     NOT NULL,
    role                VARCHAR     NOT NULL DEFAULT 'farmer',
    is_active           BOOLEAN     NOT NULL DEFAULT true,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT users_pkey PRIMARY KEY (id)
);
CREATE UNIQUE INDEX ix_users_email ON users (email);

-- Note: farms.user_id intentionally has no FK constraint — matches migration 001.
CREATE TABLE farms (
    id                  UUID        NOT NULL,
    user_id             UUID        NOT NULL,
    name                VARCHAR     NOT NULL,
    latitude            FLOAT       NOT NULL,
    longitude           FLOAT       NOT NULL,
    area_dunum          FLOAT,
    soil_type           VARCHAR     NOT NULL,
    irrigation_method   VARCHAR,
    notes               VARCHAR,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT farms_pkey PRIMARY KEY (id)
);
CREATE INDEX ix_farms_user_id ON farms (user_id);

-- Note: farm_crops.farm_id intentionally has no FK constraint — matches migration 001.
CREATE TABLE farm_crops (
    id                  UUID        NOT NULL,
    farm_id             UUID        NOT NULL,
    crop_type           VARCHAR     NOT NULL,
    crop_stage          VARCHAR     NOT NULL,
    planting_date       TIMESTAMPTZ,
    root_depth_m        FLOAT,
    kc_value_override   FLOAT,
    is_active           BOOLEAN     NOT NULL DEFAULT true,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT farm_crops_pkey PRIMARY KEY (id)
);
CREATE INDEX ix_farm_crops_farm_id ON farm_crops (farm_id);

-- Note: weather_logs.farm_id intentionally has no FK constraint — matches migration 001.
CREATE TABLE weather_logs (
    id                  UUID        NOT NULL,
    farm_id             UUID        NOT NULL,
    source              VARCHAR     NOT NULL,
    observed_at         TIMESTAMPTZ NOT NULL,
    temperature_c       FLOAT,
    humidity_pct        FLOAT,
    wind_speed_mps      FLOAT,
    pressure_hpa        FLOAT,
    rainfall_mm         FLOAT,
    cloud_pct           FLOAT,
    weather_description VARCHAR,
    raw_payload_json    JSON,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT weather_logs_pkey PRIMARY KEY (id)
);
CREATE INDEX ix_weather_logs_farm_id ON weather_logs (farm_id);

-- ── Migration 002: Irrigation recommendations ─────────────────────────────────

CREATE TABLE irrigation_recommendations (
    id                      UUID    NOT NULL,
    farm_id                 UUID    NOT NULL,
    weather_log_id          UUID,
    et0                     FLOAT,
    kc                      FLOAT,
    etc                     FLOAT,
    effective_rainfall_mm   FLOAT,
    net_irrigation_mm       FLOAT,
    recommendation_text     VARCHAR NOT NULL,
    assumptions_json        JSON,
    created_at              TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT irrigation_recommendations_pkey PRIMARY KEY (id),
    CONSTRAINT fk_irrigation_recommendations_farm_id
        FOREIGN KEY (farm_id)         REFERENCES farms(id)        ON DELETE CASCADE,
    CONSTRAINT fk_irrigation_recommendations_weather_log_id
        FOREIGN KEY (weather_log_id)  REFERENCES weather_logs(id) ON DELETE SET NULL
);
CREATE INDEX ix_irrigation_recommendations_farm_id        ON irrigation_recommendations (farm_id);
CREATE INDEX ix_irrigation_recommendations_weather_log_id ON irrigation_recommendations (weather_log_id);

-- ── Migration 003: Disease risk assessments ───────────────────────────────────

CREATE TABLE disease_risk_assessments (
    id                      UUID    NOT NULL,
    farm_id                 UUID    NOT NULL,
    weather_log_id          UUID,
    disease_name            VARCHAR NOT NULL,
    risk_score              FLOAT   NOT NULL,
    risk_level              VARCHAR NOT NULL,
    triggered_rules_json    JSON,
    explanation_text        VARCHAR NOT NULL,
    created_at              TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT disease_risk_assessments_pkey PRIMARY KEY (id),
    CONSTRAINT fk_disease_risk_assessments_farm_id
        FOREIGN KEY (farm_id)         REFERENCES farms(id)        ON DELETE CASCADE,
    CONSTRAINT fk_disease_risk_assessments_weather_log_id
        FOREIGN KEY (weather_log_id)  REFERENCES weather_logs(id) ON DELETE SET NULL
);
CREATE INDEX ix_disease_risk_assessments_farm_id        ON disease_risk_assessments (farm_id);
CREATE INDEX ix_disease_risk_assessments_weather_log_id ON disease_risk_assessments (weather_log_id);

-- ── Migration 004: Auth hardening — extend users table ────────────────────────

ALTER TABLE users
    ADD COLUMN is_verified                       BOOLEAN      NOT NULL DEFAULT false,
    ADD COLUMN email_verified_at                 TIMESTAMPTZ,
    ADD COLUMN activation_token_hash             VARCHAR(255),
    ADD COLUMN activation_token_expires_at       TIMESTAMPTZ,
    ADD COLUMN password_reset_token_hash         VARCHAR(255),
    ADD COLUMN password_reset_token_expires_at   TIMESTAMPTZ,
    ADD COLUMN totp_secret_hash                  VARCHAR(255),
    ADD COLUMN two_factor_enabled                BOOLEAN      NOT NULL DEFAULT false,
    ADD COLUMN backup_codes_hash                 JSONB,
    ADD COLUMN backup_codes_updated_at           TIMESTAMPTZ;

-- ── Migration 005: Chat sessions and messages ─────────────────────────────────

CREATE TABLE chat_sessions (
    id          UUID            NOT NULL,
    user_id     UUID            NOT NULL,
    farm_id     UUID,
    title       VARCHAR(200),
    created_at  TIMESTAMP       NOT NULL DEFAULT now(),
    updated_at  TIMESTAMP       NOT NULL DEFAULT now(),
    CONSTRAINT chat_sessions_pkey PRIMARY KEY (id),
    CONSTRAINT chat_sessions_user_id_fkey
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
    CONSTRAINT chat_sessions_farm_id_fkey
        FOREIGN KEY (farm_id) REFERENCES farms(id) ON DELETE SET NULL
);
CREATE INDEX ix_chat_sessions_user_id ON chat_sessions (user_id);
CREATE INDEX ix_chat_sessions_farm_id ON chat_sessions (farm_id);

CREATE TABLE chat_messages (
    id              UUID        NOT NULL,
    session_id      UUID        NOT NULL,
    role            VARCHAR(20) NOT NULL,
    content         TEXT        NOT NULL,
    citations_json  JSONB,
    created_at      TIMESTAMP   NOT NULL DEFAULT now(),
    CONSTRAINT chat_messages_pkey PRIMARY KEY (id),
    CONSTRAINT chat_messages_session_id_fkey
        FOREIGN KEY (session_id) REFERENCES chat_sessions(id) ON DELETE CASCADE
);
CREATE INDEX ix_chat_messages_session_id ON chat_messages (session_id);

-- ── Migration 006: Penman-Monteith weather fields ─────────────────────────────

ALTER TABLE weather_logs
    ADD COLUMN temp_max_c   FLOAT,
    ADD COLUMN temp_min_c   FLOAT,
    ADD COLUMN dew_point_c  FLOAT;

-- ── Migration 007: Irrigation actuator flag ───────────────────────────────────

ALTER TABLE farms
    ADD COLUMN irrigation_status BOOLEAN NOT NULL DEFAULT false;

-- ── Migration 008: Placeholder (no schema changes) ────────────────────────────
-- (intentional no-op)

-- ── Alembic version marker ────────────────────────────────────────────────────
-- Without this, `alembic upgrade head` would re-attempt all migrations and
-- fail with "relation already exists" errors.

CREATE TABLE alembic_version (
    version_num VARCHAR(32) NOT NULL,
    CONSTRAINT alembic_version_pkc PRIMARY KEY (version_num)
);
INSERT INTO alembic_version (version_num) VALUES ('008');

-- ── Demo data ─────────────────────────────────────────────────────────────────
-- Passwords are bcrypt-hashed at image build time by the Dockerfile.
-- The placeholder strings below are replaced with real hashes during `docker build`.

INSERT INTO users (
    id, full_name, email, password_hash, role,
    is_active, is_verified, two_factor_enabled,
    created_at, updated_at
) VALUES (
    'a0000000-0000-0000-0000-000000000001',
    'Demo Farmer',
    'demo@hasad.app',
    '__FARMER_PASSWORD_HASH__',
    'farmer',
    true, true, false,
    now(), now()
);

INSERT INTO users (
    id, full_name, email, password_hash, role,
    is_active, is_verified, two_factor_enabled,
    created_at, updated_at
) VALUES (
    'a0000000-0000-0000-0000-000000000002',
    'HASAD Admin',
    'admin@hasad.app',
    '__ADMIN_PASSWORD_HASH__',
    'admin',
    true, true, false,
    now(), now()
);

-- Farm 1 — Jordan Valley, drip irrigation, tomato in flowering stage
INSERT INTO farms (
    id, user_id, name, latitude, longitude,
    area_dunum, soil_type, irrigation_method,
    irrigation_status, notes, created_at, updated_at
) VALUES (
    'b0000000-0000-0000-0000-000000000001',
    'a0000000-0000-0000-0000-000000000001',
    'Al-Aghwar Farm', 31.8950, 35.5530,
    25.0, 'Clay Loam', 'Drip',
    false, 'Demo farm in the Jordan Valley',
    now(), now()
);

INSERT INTO farm_crops (
    id, farm_id, crop_type, crop_stage,
    is_active, created_at, updated_at
) VALUES (
    'c0000000-0000-0000-0000-000000000001',
    'b0000000-0000-0000-0000-000000000001',
    'TOMATO', 'FLOWERING',
    true, now(), now()
);

-- Farm 2 — Mafraq governorate, sprinkler irrigation, olive grove
INSERT INTO farms (
    id, user_id, name, latitude, longitude,
    area_dunum, soil_type, irrigation_method,
    irrigation_status, notes, created_at, updated_at
) VALUES (
    'b0000000-0000-0000-0000-000000000002',
    'a0000000-0000-0000-0000-000000000001',
    'Mafraq Olive Grove', 32.3427, 36.2118,
    50.0, 'Sandy Loam', 'Sprinkler',
    false, 'Demo olive farm in Mafraq governorate',
    now(), now()
);

INSERT INTO farm_crops (
    id, farm_id, crop_type, crop_stage,
    is_active, created_at, updated_at
) VALUES (
    'c0000000-0000-0000-0000-000000000002',
    'b0000000-0000-0000-0000-000000000002',
    'OLIVE', 'FRUIT_DEVELOPMENT',
    true, now(), now()
);

COMMIT;
