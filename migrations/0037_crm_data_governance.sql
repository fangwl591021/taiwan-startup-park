CREATE TABLE IF NOT EXISTS crm_security_rules(
 operator_id TEXT PRIMARY KEY REFERENCES operators(id),enabled INTEGER NOT NULL DEFAULT 0 CHECK(enabled IN(0,1)),
 export_enabled INTEGER NOT NULL DEFAULT 0 CHECK(export_enabled IN(0,1)),
 read_threshold INTEGER NOT NULL DEFAULT 100 CHECK(read_threshold BETWEEN 5 AND 10000),
 denied_threshold INTEGER NOT NULL DEFAULT 5 CHECK(denied_threshold BETWEEN 2 AND 10000),
 download_threshold INTEGER NOT NULL DEFAULT 20 CHECK(download_threshold BETWEEN 2 AND 10000),
 off_hours_threshold INTEGER NOT NULL DEFAULT 30 CHECK(off_hours_threshold BETWEEN 2 AND 10000),
 transfer_threshold INTEGER NOT NULL DEFAULT 10 CHECK(transfer_threshold BETWEEN 2 AND 10000)
);
CREATE TABLE IF NOT EXISTS crm_export_requests(
 id TEXT PRIMARY KEY,operator_id TEXT NOT NULL,requested_by TEXT NOT NULL,approved_by TEXT,
 scope_ids TEXT NOT NULL CHECK(json_valid(scope_ids)),reason TEXT NOT NULL,created_at TEXT NOT NULL,
 status TEXT NOT NULL CHECK(status IN ('pending','approved','denied','generated','downloaded','revoked')),
 version INTEGER NOT NULL DEFAULT 1,expires_at TEXT,content_hash TEXT,record_count INTEGER,
 UNIQUE(operator_id,id),FOREIGN KEY(operator_id,requested_by) REFERENCES staff_users(operator_id,id),FOREIGN KEY(operator_id,approved_by) REFERENCES staff_users(operator_id,id)
);
CREATE TABLE IF NOT EXISTS crm_export_artifacts(
 operator_id TEXT NOT NULL,request_id TEXT NOT NULL,sha256 TEXT NOT NULL,record_count INTEGER NOT NULL,created_at TEXT NOT NULL,used_at TEXT,
 PRIMARY KEY(operator_id,request_id),FOREIGN KEY(operator_id,request_id) REFERENCES crm_export_requests(operator_id,id)
);
CREATE TABLE IF NOT EXISTS crm_security_alerts(
 id TEXT PRIMARY KEY,operator_id TEXT NOT NULL,actor_id TEXT,team_id TEXT,kind TEXT NOT NULL,window_start TEXT NOT NULL,
 window_end TEXT NOT NULL,source_ref TEXT NOT NULL,quantity INTEGER NOT NULL,status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','tracking','confirmed','false_positive','closed')),
 version INTEGER NOT NULL DEFAULT 1,created_at TEXT NOT NULL,
 UNIQUE(operator_id,kind,source_ref),UNIQUE(operator_id,id)
);
CREATE INDEX IF NOT EXISTS csa_status ON crm_security_alerts(operator_id,status,created_at DESC);
CREATE TABLE IF NOT EXISTS crm_security_reviews(
 id TEXT PRIMARY KEY,operator_id TEXT NOT NULL,alert_id TEXT NOT NULL,reviewer_id TEXT NOT NULL,status TEXT NOT NULL,reason TEXT NOT NULL,created_at TEXT NOT NULL,
 FOREIGN KEY(operator_id,alert_id) REFERENCES crm_security_alerts(operator_id,id),FOREIGN KEY(operator_id,reviewer_id) REFERENCES staff_users(operator_id,id)
);
CREATE TABLE IF NOT EXISTS crm_retention_requests(
 id TEXT PRIMARY KEY,operator_id TEXT NOT NULL,person_id TEXT NOT NULL,requested_by TEXT NOT NULL,
 reason TEXT NOT NULL,status TEXT NOT NULL CHECK(status IN ('pending','approved','denied','cancelled')),decided_by TEXT,created_at TEXT NOT NULL,
 FOREIGN KEY(operator_id,person_id) REFERENCES crm_people(operator_id,id),FOREIGN KEY(operator_id,requested_by) REFERENCES staff_users(operator_id,id)
);
CREATE TABLE IF NOT EXISTS crm_staff_handover_tasks(
 id TEXT PRIMARY KEY,operator_id TEXT NOT NULL,user_id TEXT NOT NULL,created_by TEXT NOT NULL,created_at TEXT NOT NULL,
 status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','completed')),summary TEXT NOT NULL CHECK(json_valid(summary)),
 FOREIGN KEY(operator_id,user_id) REFERENCES staff_users(operator_id,id),FOREIGN KEY(operator_id,created_by) REFERENCES staff_users(operator_id,id)
);
CREATE TABLE IF NOT EXISTS crm_security_receipts(
 operator_id TEXT NOT NULL,actor_id TEXT NOT NULL,request_key TEXT NOT NULL,fingerprint TEXT NOT NULL,result_id TEXT NOT NULL,
 PRIMARY KEY(operator_id,actor_id,request_key),FOREIGN KEY(operator_id,actor_id) REFERENCES staff_users(operator_id,id)
);
