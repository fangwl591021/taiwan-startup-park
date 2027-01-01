-- No opt-in, no historical reconstruction. anonymous_access is a separate perimeter opt-in.
CREATE TABLE IF NOT EXISTS crm_audit_settings (
 operator_id TEXT PRIMARY KEY REFERENCES operators(id),
 enabled INTEGER NOT NULL DEFAULT 0 CHECK(enabled IN (0,1)),
 anonymous_access INTEGER NOT NULL DEFAULT 0 CHECK(anonymous_access IN (0,1)),
 search_salt TEXT NOT NULL DEFAULT (lower(hex(randomblob(32))))
);
CREATE TABLE IF NOT EXISTS crm_audit_events (
 event_id TEXT PRIMARY KEY NOT NULL, operator_id TEXT REFERENCES operators(id),
 actor_type TEXT NOT NULL CHECK(actor_type IN ('staff','anonymous','service')),
 actor_id TEXT, actor_role_snapshot TEXT, team_id TEXT,
 category TEXT NOT NULL CHECK(category IN ('ACCESS','READ','WRITE','EXPORT','SECURITY','SYSTEM')),
 action TEXT NOT NULL, resource_type TEXT NOT NULL, resource_id TEXT, customer_id TEXT,
 request_id TEXT NOT NULL, session_id_hash TEXT, occurred_at_utc TEXT NOT NULL,
 result TEXT NOT NULL CHECK(result IN ('success','denied','failed','conflict','replay','pending')),
 reason_code TEXT NOT NULL, source TEXT NOT NULL CHECK(source IN ('web','panel','worker')),
 scope TEXT NOT NULL, operation TEXT NOT NULL, conditions TEXT, query_hash TEXT, count INTEGER,
 diff TEXT CHECK(diff IS NULL OR json_valid(diff)), run_id TEXT, retry INTEGER,
 schema_version INTEGER NOT NULL DEFAULT 1,
 CHECK((actor_type='anonymous' AND actor_id IS NULL) OR (actor_type<>'anonymous' AND actor_id IS NOT NULL AND operator_id IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS cae_time ON crm_audit_events(operator_id,occurred_at_utc DESC,event_id DESC);
CREATE INDEX IF NOT EXISTS cae_user ON crm_audit_events(operator_id,actor_id,occurred_at_utc DESC,event_id DESC);
CREATE INDEX IF NOT EXISTS cae_team ON crm_audit_events(operator_id,team_id,occurred_at_utc DESC,event_id DESC);
CREATE INDEX IF NOT EXISTS cae_resource ON crm_audit_events(operator_id,resource_id,occurred_at_utc DESC,event_id DESC);
CREATE INDEX IF NOT EXISTS cae_customer ON crm_audit_events(operator_id,customer_id,occurred_at_utc DESC,event_id DESC);
CREATE INDEX IF NOT EXISTS cae_action ON crm_audit_events(operator_id,action,occurred_at_utc DESC,event_id DESC);
CREATE INDEX IF NOT EXISTS cae_result ON crm_audit_events(operator_id,result,occurred_at_utc DESC,event_id DESC);

CREATE TABLE IF NOT EXISTS crm_audit_checks (
 operator_id TEXT PRIMARY KEY REFERENCES operators(id), expected INTEGER NOT NULL DEFAULT 0,
 checked_at TEXT, verified INTEGER CHECK(verified IN (0,1))
);
CREATE TABLE IF NOT EXISTS crm_audit_outbox (
 event_id TEXT PRIMARY KEY NOT NULL, operator_id TEXT REFERENCES operators(id),
 payload TEXT NOT NULL CHECK(json_valid(payload)), failed_at TEXT NOT NULL, attempts INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS cao_pending ON crm_audit_outbox(failed_at,event_id);
CREATE TRIGGER IF NOT EXISTS cae_no_replace BEFORE INSERT ON crm_audit_events
 WHEN EXISTS(SELECT 1 FROM crm_audit_events WHERE event_id=NEW.event_id)
 BEGIN SELECT RAISE(ABORT,'audit event already recorded'); END;
CREATE TRIGGER IF NOT EXISTS cae_no_change BEFORE UPDATE ON crm_audit_events
 BEGIN SELECT RAISE(ABORT,'audit events are append only'); END;
CREATE TRIGGER IF NOT EXISTS cae_no_erase BEFORE DELETE ON crm_audit_events
 BEGIN SELECT RAISE(ABORT,'audit events are append only'); END;
CREATE TRIGGER IF NOT EXISTS cae_count AFTER INSERT ON crm_audit_events WHEN NEW.operator_id IS NOT NULL
 BEGIN
 INSERT INTO crm_audit_checks(operator_id,expected) VALUES(NEW.operator_id,1)
 ON CONFLICT(operator_id) DO UPDATE SET expected=expected+1;
 END;
