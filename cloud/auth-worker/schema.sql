-- Copyright (c) 2026 LFen (https://lfen.ink) — lg-monitor

CREATE TABLE IF NOT EXISTS users (
  id             TEXT PRIMARY KEY NOT NULL,
  email          TEXT NOT NULL UNIQUE,
  password_hash  TEXT,
  password_salt  TEXT,
  created_at     INTEGER NOT NULL,
  updated_at     INTEGER NOT NULL
);

-- 每个邮箱只保留最新一封，避免用过新验证码后旧码重新生效。
CREATE TABLE IF NOT EXISTS otp_codes (
  email         TEXT PRIMARY KEY NOT NULL,
  purpose       TEXT NOT NULL CHECK (purpose IN ('register', 'login', 'reset')),
  code_hash     TEXT NOT NULL,
  salt          TEXT NOT NULL,
  attempts      INTEGER NOT NULL DEFAULT 0,
  expires_at    INTEGER NOT NULL,
  used_at       INTEGER,
  created_at    INTEGER NOT NULL,
  sent_count    INTEGER NOT NULL,
  window_end    INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY NOT NULL,
  user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  remember   INTEGER NOT NULL CHECK (remember IN (0, 1)),
  last_seen  INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions (user_id);
CREATE INDEX IF NOT EXISTS idx_sessions_expiry ON sessions (expires_at);

CREATE TABLE IF NOT EXISTS rate_limits (
  bucket     TEXT PRIMARY KEY NOT NULL,
  count      INTEGER NOT NULL,
  window_end INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_limits_expiry ON rate_limits (window_end);

CREATE TABLE IF NOT EXISTS license_keys (
  id           TEXT PRIMARY KEY NOT NULL,
  key_hash     TEXT NOT NULL UNIQUE,
  tail         TEXT NOT NULL,
  label        TEXT NOT NULL,
  days         INTEGER NOT NULL CHECK (days >= 0),
  max_devices  INTEGER NOT NULL CHECK (max_devices IN (0, 1, 2, 3, 5, 10)),
  user_id      TEXT REFERENCES users(id),
  created_at   INTEGER NOT NULL,
  activated_at INTEGER NOT NULL DEFAULT 0,
  expires_at   INTEGER NOT NULL DEFAULT 0,
  revoked_at   INTEGER NOT NULL DEFAULT 0,
  code         TEXT NOT NULL DEFAULT ''
);

CREATE INDEX IF NOT EXISTS idx_license_keys_user ON license_keys (user_id);

-- 绑定记录随密钥保留；同一账号在同一台设备上只认最后一次成功的激活。
CREATE TABLE IF NOT EXISTS license_devices (
  user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  device_id  TEXT NOT NULL,
  key_id     TEXT REFERENCES license_keys(id),
  pending    INTEGER NOT NULL DEFAULT 0 CHECK (pending IN (0, 1)),
  name       TEXT NOT NULL,
  os         TEXT NOT NULL CHECK (os IN ('windows', 'android')),
  version    TEXT NOT NULL,
  first_seen INTEGER NOT NULL,
  last_seen  INTEGER NOT NULL,
  PRIMARY KEY (user_id, device_id)
);

CREATE INDEX IF NOT EXISTS idx_license_devices_key ON license_devices (key_id, pending);

-- 换码和移除设备不能清掉已经上报的统计，也不能因换码重复累计。
CREATE TABLE IF NOT EXISTS license_usage (
  user_id   TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  device_id TEXT NOT NULL,
  day       TEXT NOT NULL,
  seconds   INTEGER NOT NULL CHECK (seconds BETWEEN 0 AND 86400),
  charts    INTEGER NOT NULL CHECK (charts >= 0),
  api_calls INTEGER NOT NULL CHECK (api_calls >= 0),
  PRIMARY KEY (user_id, device_id, day)
);

CREATE INDEX IF NOT EXISTS idx_license_usage_day ON license_usage (day);

CREATE TABLE IF NOT EXISTS api_keys (
  id         TEXT PRIMARY KEY NOT NULL,
  user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  key_hash   TEXT NOT NULL UNIQUE,
  name       TEXT NOT NULL,
  tail       TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  last_used  INTEGER NOT NULL DEFAULT 0,
  calls      INTEGER NOT NULL DEFAULT 0 CHECK (calls >= 0)
);

CREATE INDEX IF NOT EXISTS idx_api_keys_user ON api_keys (user_id);
