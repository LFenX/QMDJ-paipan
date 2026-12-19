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
