-- Additive, disabled until operator configuration is approved. No customer backfill on migration.
CREATE TABLE IF NOT EXISTS crm_inbox_settings (
 operator_id TEXT PRIMARY KEY REFERENCES operators(id), enabled INTEGER NOT NULL DEFAULT 0 CHECK(enabled IN (0,1)),
 sends_enabled INTEGER NOT NULL DEFAULT 0 CHECK(sends_enabled IN (0,1)),
 business_days TEXT NOT NULL DEFAULT '1,2,3,4,5', open_minute INTEGER NOT NULL DEFAULT 540 CHECK(open_minute BETWEEN 0 AND 1439),
 close_minute INTEGER NOT NULL DEFAULT 1080 CHECK(close_minute BETWEEN 1 AND 1440 AND close_minute>open_minute),
 sla_minutes INTEGER NOT NULL DEFAULT 60 CHECK(sla_minutes BETWEEN 1 AND 14400)
);
CREATE TABLE IF NOT EXISTS crm_inbox_threads (
 id TEXT PRIMARY KEY, operator_id TEXT NOT NULL REFERENCES operators(id), source TEXT NOT NULL CHECK(source IN ('operator','platform')),
 connection_id TEXT NOT NULL, channel_id TEXT NOT NULL, provider_id TEXT NOT NULL, destination TEXT NOT NULL, user_id TEXT NOT NULL,
 status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open','waiting','resolved')),
 owner_id TEXT, team_id TEXT, version INTEGER NOT NULL DEFAULT 1,
 lock_owner TEXT, lock_until INTEGER NOT NULL DEFAULT 0, lock_version INTEGER NOT NULL DEFAULT 0,
 last_customer_at INTEGER NOT NULL, last_customer_id TEXT NOT NULL, last_reply_at INTEGER, sla_due INTEGER NOT NULL,
 tags TEXT NOT NULL DEFAULT '[]', followup_at TEXT, created_at TEXT NOT NULL,
 UNIQUE(operator_id,source,connection_id,channel_id,provider_id,destination,user_id), UNIQUE(operator_id,id),
 FOREIGN KEY(operator_id,owner_id) REFERENCES staff_users(operator_id,id),
 FOREIGN KEY(operator_id,lock_owner) REFERENCES staff_users(operator_id,id),
 FOREIGN KEY(operator_id,team_id) REFERENCES crm_teams(operator_id,id)
);
CREATE INDEX IF NOT EXISTS cit_page ON crm_inbox_threads(operator_id,last_customer_at DESC,id DESC);
CREATE INDEX IF NOT EXISTS cit_owner ON crm_inbox_threads(operator_id,owner_id,status,last_customer_at DESC);
CREATE TABLE IF NOT EXISTS crm_thread_assignments (
 id TEXT PRIMARY KEY,operator_id TEXT NOT NULL,thread_id TEXT NOT NULL,from_id TEXT,to_id TEXT NOT NULL,
 requested_by TEXT NOT NULL,decided_by TEXT,reason TEXT NOT NULL,created_at TEXT NOT NULL,decided_at TEXT,
 status TEXT NOT NULL CHECK(status IN ('pending','approved','rejected','cancelled')),thread_version INTEGER NOT NULL,
 FOREIGN KEY(operator_id,thread_id) REFERENCES crm_inbox_threads(operator_id,id),
 FOREIGN KEY(operator_id,to_id) REFERENCES staff_users(operator_id,id),
 FOREIGN KEY(operator_id,requested_by) REFERENCES staff_users(operator_id,id)
);
CREATE UNIQUE INDEX IF NOT EXISTS cia_pending ON crm_thread_assignments(thread_id) WHERE status='pending';
CREATE TABLE IF NOT EXISTS crm_thread_reads (
 operator_id TEXT NOT NULL,thread_id TEXT NOT NULL,staff_id TEXT NOT NULL,read_at INTEGER NOT NULL,read_id TEXT NOT NULL,
 PRIMARY KEY(operator_id,thread_id,staff_id), FOREIGN KEY(operator_id,thread_id) REFERENCES crm_inbox_threads(operator_id,id),
 FOREIGN KEY(operator_id,staff_id) REFERENCES staff_users(operator_id,id)
);
CREATE TABLE IF NOT EXISTS crm_thread_notes (
 id TEXT PRIMARY KEY,operator_id TEXT NOT NULL,thread_id TEXT NOT NULL,actor_id TEXT NOT NULL,body TEXT NOT NULL,created_at TEXT NOT NULL,
 FOREIGN KEY(operator_id,thread_id) REFERENCES crm_inbox_threads(operator_id,id),
 FOREIGN KEY(operator_id,actor_id) REFERENCES staff_users(operator_id,id)
);
CREATE TABLE IF NOT EXISTS crm_inbox_receipts (
 operator_id TEXT NOT NULL,actor_id TEXT NOT NULL,request_key TEXT NOT NULL,thread_id TEXT NOT NULL,fingerprint TEXT NOT NULL,result_id TEXT NOT NULL,
 PRIMARY KEY(operator_id,actor_id,request_key),FOREIGN KEY(operator_id,thread_id) REFERENCES crm_inbox_threads(operator_id,id),
 FOREIGN KEY(operator_id,actor_id) REFERENCES staff_users(operator_id,id)
);
-- The existing line_outbox requires a message linked to an opportunity. Use an
-- equivalent companion queue for pre-case and platform threads, sharing transport and retry semantics.
CREATE TABLE IF NOT EXISTS crm_inbox_outbox (
 id TEXT PRIMARY KEY,operator_id TEXT NOT NULL,thread_id TEXT NOT NULL,actor_id TEXT NOT NULL,
 body TEXT NOT NULL,recipient TEXT NOT NULL,retry_key TEXT NOT NULL UNIQUE,
 state TEXT NOT NULL DEFAULT 'queued' CHECK(state IN ('queued','sending','retry','unknown','accepted','failed','blocked','needs_review')),
 attempts INTEGER NOT NULL DEFAULT 0,next_attempt_at INTEGER NOT NULL DEFAULT 0,first_attempt_at INTEGER,
 lease_token TEXT,lease_until INTEGER,provider_request_id TEXT,last_error TEXT,
 created_at TEXT NOT NULL,accepted_at INTEGER,lock_version INTEGER NOT NULL,customer_at INTEGER NOT NULL,customer_event TEXT NOT NULL,
 FOREIGN KEY(operator_id,thread_id) REFERENCES crm_inbox_threads(operator_id,id),
 FOREIGN KEY(operator_id,actor_id) REFERENCES staff_users(operator_id,id)
);
CREATE INDEX IF NOT EXISTS cio_due ON crm_inbox_outbox(state,next_attempt_at,lease_until);
CREATE INDEX IF NOT EXISTS cio_thread ON crm_inbox_outbox(thread_id,created_at DESC,id DESC);
CREATE TABLE IF NOT EXISTS crm_sla_tasks (
 operator_id TEXT NOT NULL,thread_id TEXT NOT NULL,customer_event TEXT NOT NULL,due_at INTEGER NOT NULL,created_at TEXT NOT NULL,
 PRIMARY KEY(operator_id,thread_id,customer_event), FOREIGN KEY(operator_id,thread_id) REFERENCES crm_inbox_threads(operator_id,id)
);
-- Immutable channel/recipient identity, no auto-association across channels.
CREATE TRIGGER IF NOT EXISTS cit_identity_immutable BEFORE UPDATE OF operator_id,source,connection_id,channel_id,provider_id,destination,user_id ON crm_inbox_threads
 BEGIN SELECT RAISE(ABORT,'inbox identity immutable'); END;
CREATE INDEX IF NOT EXISTS cit_operator_events ON line_events(operator_id,connection_id,user_id,event_at,event_id);
CREATE INDEX IF NOT EXISTS cit_platform_events ON platform_line_events(channel_id,user_id,event_at,event_id);
