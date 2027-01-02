CREATE TABLE IF NOT EXISTS employee_credentials(
 user_id TEXT PRIMARY KEY REFERENCES staff_users(id), username TEXT NOT NULL UNIQUE,
 salt TEXT NOT NULL, verifier TEXT NOT NULL, revision TEXT NOT NULL, changed_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS employee_sessions(
 token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES employee_credentials(user_id),
 revision TEXT NOT NULL, expires_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS employee_session_expiry ON employee_sessions(expires_at);
CREATE TABLE IF NOT EXISTS employee_login_limits(
 bucket TEXT PRIMARY KEY, expires_at INTEGER NOT NULL, attempts INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS employee_limit_expiry ON employee_login_limits(expires_at);
