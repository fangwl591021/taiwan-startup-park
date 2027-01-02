-- No new workspace is opted in. Existing owners are the authority, not a backfill.
CREATE TABLE IF NOT EXISTS crm_v2_settings (
 operator_id TEXT PRIMARY KEY REFERENCES operators(id),
 enabled INTEGER NOT NULL DEFAULT 0 CHECK(enabled IN (0,1)),
 revision INTEGER NOT NULL DEFAULT 1,
 reminder_days INTEGER CHECK(reminder_days BETWEEN 1 AND 365)
);
CREATE TABLE IF NOT EXISTS crm_teams (
 operator_id TEXT NOT NULL REFERENCES operators(id), id TEXT NOT NULL, name TEXT NOT NULL,
 created_by TEXT NOT NULL, created_at TEXT NOT NULL,
 PRIMARY KEY(operator_id,id), UNIQUE(operator_id,name),
 FOREIGN KEY(operator_id,created_by) REFERENCES staff_users(operator_id,id)
);
-- One team and one effective job per sales login. A superseded grant stays readable.
CREATE TABLE IF NOT EXISTS crm_staff_role_grants (
 operator_id TEXT NOT NULL, user_id TEXT NOT NULL, revision INTEGER NOT NULL CHECK(revision>0),
 job TEXT NOT NULL CHECK(job IN ('desk','sales','lead','suspended')), team_id TEXT,
 granted_by TEXT NOT NULL, granted_at TEXT NOT NULL,
 CHECK(job<>'lead' OR team_id IS NOT NULL),
 PRIMARY KEY(operator_id,user_id,revision),
 FOREIGN KEY(operator_id,user_id) REFERENCES staff_users(operator_id,id),
 FOREIGN KEY(operator_id,granted_by) REFERENCES staff_users(operator_id,id),
 FOREIGN KEY(operator_id,team_id) REFERENCES crm_teams(operator_id,id)
);
CREATE VIEW IF NOT EXISTS crm_current_jobs AS
 SELECT g.* FROM crm_staff_role_grants g WHERE NOT EXISTS (
 SELECT 1 FROM crm_staff_role_grants n WHERE n.operator_id=g.operator_id AND n.user_id=g.user_id AND n.revision>g.revision);
CREATE INDEX IF NOT EXISTS crm_team_idx ON crm_staff_role_grants(operator_id,team_id,user_id,revision);
-- Typed owner history, with exactly one target. The business record remains canonical.
CREATE TABLE IF NOT EXISTS crm_customer_assignments (
 operator_id TEXT NOT NULL, id TEXT NOT NULL, person_id TEXT, opportunity_id TEXT, tenant_id TEXT,
 previous_id TEXT, owner_id TEXT NOT NULL, reason TEXT NOT NULL, actor_id TEXT NOT NULL,
 started_at TEXT NOT NULL, ended_at TEXT, version INTEGER NOT NULL,
 PRIMARY KEY(operator_id,id),
 CHECK((person_id IS NOT NULL)+(opportunity_id IS NOT NULL)+(tenant_id IS NOT NULL)=1),
 FOREIGN KEY(operator_id,person_id) REFERENCES crm_people(operator_id,id),
 FOREIGN KEY(operator_id,opportunity_id) REFERENCES opportunities(operator_id,id),
 FOREIGN KEY(operator_id,tenant_id) REFERENCES businesses(operator_id,id),
 FOREIGN KEY(operator_id,previous_id) REFERENCES staff_users(operator_id,id),
 FOREIGN KEY(operator_id,owner_id) REFERENCES staff_users(operator_id,id),
 FOREIGN KEY(operator_id,actor_id) REFERENCES staff_users(operator_id,id)
);
CREATE UNIQUE INDEX IF NOT EXISTS crm_primary_person ON crm_customer_assignments(operator_id,person_id) WHERE ended_at IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS crm_primary_case ON crm_customer_assignments(operator_id,opportunity_id) WHERE ended_at IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS crm_primary_service ON crm_customer_assignments(operator_id,tenant_id) WHERE ended_at IS NULL;
CREATE TABLE IF NOT EXISTS crm_assignment_requests (
 operator_id TEXT NOT NULL, id TEXT NOT NULL, person_id TEXT, opportunity_id TEXT, tenant_id TEXT,
 previous_id TEXT NOT NULL, owner_id TEXT NOT NULL, reason TEXT NOT NULL, requested_by TEXT NOT NULL, requested_at TEXT NOT NULL,
 resource_version INTEGER NOT NULL, version INTEGER NOT NULL DEFAULT 1,
 status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved','rejected','cancelled')),
 decided_by TEXT, decided_at TEXT, decision_reason TEXT,
 PRIMARY KEY(operator_id,id),
 CHECK((person_id IS NOT NULL)+(opportunity_id IS NOT NULL)+(tenant_id IS NOT NULL)=1 AND previous_id<>owner_id),
 FOREIGN KEY(operator_id,person_id) REFERENCES crm_people(operator_id,id),
 FOREIGN KEY(operator_id,opportunity_id) REFERENCES opportunities(operator_id,id),
 FOREIGN KEY(operator_id,tenant_id) REFERENCES businesses(operator_id,id),
 FOREIGN KEY(operator_id,previous_id) REFERENCES staff_users(operator_id,id),
 FOREIGN KEY(operator_id,owner_id) REFERENCES staff_users(operator_id,id),
 FOREIGN KEY(operator_id,requested_by) REFERENCES staff_users(operator_id,id),
 FOREIGN KEY(operator_id,decided_by) REFERENCES staff_users(operator_id,id)
);
CREATE INDEX IF NOT EXISTS crm_pending_requests ON crm_assignment_requests(operator_id,status,requested_at);
CREATE UNIQUE INDEX IF NOT EXISTS crm_pending_person ON crm_assignment_requests(operator_id,person_id) WHERE status='pending';
CREATE UNIQUE INDEX IF NOT EXISTS crm_pending_case ON crm_assignment_requests(operator_id,opportunity_id) WHERE status='pending';
CREATE UNIQUE INDEX IF NOT EXISTS crm_pending_service ON crm_assignment_requests(operator_id,tenant_id) WHERE status='pending';
-- Receipts contain no form data. Each accepted operation has its own immutable reference.
CREATE TABLE IF NOT EXISTS crm_v2_receipts (
 operator_id TEXT NOT NULL, actor_id TEXT NOT NULL, request_key TEXT NOT NULL,
 operation TEXT NOT NULL, fingerprint TEXT NOT NULL, resource_id TEXT NOT NULL,
 created_at TEXT NOT NULL, PRIMARY KEY(operator_id,actor_id,request_key),
 FOREIGN KEY(operator_id,actor_id) REFERENCES staff_users(operator_id,id)
);
CREATE TABLE IF NOT EXISTS crm_v2_reveals (
 operator_id TEXT NOT NULL, id TEXT NOT NULL, actor_id TEXT NOT NULL, person_id TEXT NOT NULL,
 reason TEXT NOT NULL, created_at TEXT NOT NULL, expires_at TEXT NOT NULL,
 PRIMARY KEY(operator_id,id),
 FOREIGN KEY(operator_id,actor_id) REFERENCES staff_users(operator_id,id),
 FOREIGN KEY(operator_id,person_id) REFERENCES crm_people(operator_id,id)
);
CREATE INDEX IF NOT EXISTS crm_v2_reveals_actor ON crm_v2_reveals(operator_id,actor_id,person_id,expires_at);
CREATE INDEX IF NOT EXISTS crm_case_person_scope ON crm_case_requests(operator_id,person_id,opportunity_id);
CREATE INDEX IF NOT EXISTS crm_unassigned_people ON crm_people(operator_id,status,business_id,assigned_id,created_at,id);
-- Invalidate in-flight authorizations on membership, employment and owner changes.
CREATE TRIGGER IF NOT EXISTS crm_job_changed AFTER INSERT ON crm_staff_role_grants BEGIN
 UPDATE crm_v2_settings SET revision=revision+1 WHERE operator_id=NEW.operator_id;
 DELETE FROM sessions WHERE user_id=NEW.user_id;
 DELETE FROM employee_sessions WHERE user_id=NEW.user_id;
END;
CREATE TRIGGER IF NOT EXISTS crm_staff_changed AFTER UPDATE OF active,role ON staff_users BEGIN
 UPDATE crm_v2_settings SET revision=revision+1 WHERE operator_id=NEW.operator_id AND enabled=1;
END;
CREATE TRIGGER IF NOT EXISTS crm_owner_changed AFTER INSERT ON crm_customer_assignments BEGIN
 UPDATE crm_v2_settings SET revision=revision+1 WHERE operator_id=NEW.operator_id;
END;
