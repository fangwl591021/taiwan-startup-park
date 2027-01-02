-- Optional workflow. No original contract, payment, or customer rows changed.
CREATE TABLE IF NOT EXISTS crm_renewal_settings(
 operator_id TEXT PRIMARY KEY REFERENCES operators(id),enabled INTEGER NOT NULL DEFAULT 0 CHECK(enabled IN (0,1)),
 offsets TEXT NOT NULL DEFAULT '[60,30,15,7]' CHECK(json_valid(offsets)),internal_tasks INTEGER NOT NULL DEFAULT 0 CHECK(internal_tasks IN (0,1))
);
CREATE TABLE IF NOT EXISTS crm_renewal_tasks(
 id TEXT PRIMARY KEY,operator_id TEXT NOT NULL,business_id TEXT NOT NULL,contract_id TEXT NOT NULL,
 ends_on TEXT NOT NULL,offset_days INTEGER NOT NULL,due_on TEXT NOT NULL,
 owner_id TEXT,stage TEXT NOT NULL DEFAULT 'pending' CHECK(stage IN ('pending','contacted','interested','quoted','signing','payment','deferred','declined','completed','cancelled')),
 next_action_at TEXT,reason TEXT NOT NULL DEFAULT '',version INTEGER NOT NULL DEFAULT 1,created_at TEXT NOT NULL,updated_at TEXT NOT NULL,
 UNIQUE(operator_id,contract_id,ends_on,offset_days),UNIQUE(operator_id,id),
 FOREIGN KEY(operator_id,business_id,contract_id) REFERENCES address_contracts(operator_id,business_id,id),
 FOREIGN KEY(operator_id,owner_id) REFERENCES staff_users(operator_id,id)
);
CREATE INDEX IF NOT EXISTS crt_due ON crm_renewal_tasks(operator_id,stage,due_on);
CREATE TABLE IF NOT EXISTS crm_quotes(
 id TEXT PRIMARY KEY,operator_id TEXT NOT NULL,business_id TEXT NOT NULL,contract_id TEXT NOT NULL,
 created_by TEXT NOT NULL,status TEXT NOT NULL CHECK(status IN ('draft','submitted','approved','confirmed','cancelled')),version INTEGER NOT NULL DEFAULT 1,
 created_at TEXT NOT NULL,UNIQUE(operator_id,id),
 FOREIGN KEY(operator_id,business_id,contract_id) REFERENCES address_contracts(operator_id,business_id,id),
 FOREIGN KEY(operator_id,created_by) REFERENCES staff_users(operator_id,id)
);
CREATE TABLE IF NOT EXISTS crm_quote_versions(
 operator_id TEXT NOT NULL,quote_id TEXT NOT NULL,version INTEGER NOT NULL,amount INTEGER NOT NULL CHECK(amount>=0),service TEXT NOT NULL,actor_id TEXT NOT NULL,created_at TEXT NOT NULL,
 PRIMARY KEY(operator_id,quote_id,version),FOREIGN KEY(operator_id,quote_id) REFERENCES crm_quotes(operator_id,id),
 FOREIGN KEY(operator_id,actor_id) REFERENCES staff_users(operator_id,id)
);
CREATE TABLE IF NOT EXISTS crm_contract_documents(
 id TEXT PRIMARY KEY,operator_id TEXT NOT NULL,business_id TEXT NOT NULL,contract_id TEXT NOT NULL,kind TEXT NOT NULL CHECK(kind IN ('quote','contract','signature_proof')),
 version INTEGER NOT NULL DEFAULT 1,status TEXT NOT NULL CHECK(status IN ('pending_review','approved','rejected')),created_by TEXT NOT NULL,created_at TEXT NOT NULL,
 UNIQUE(operator_id,id),FOREIGN KEY(operator_id,business_id,contract_id) REFERENCES address_contracts(operator_id,business_id,id),
 FOREIGN KEY(operator_id,created_by) REFERENCES staff_users(operator_id,id)
);
CREATE TABLE IF NOT EXISTS crm_contract_document_versions(
 operator_id TEXT NOT NULL,document_id TEXT NOT NULL,version INTEGER NOT NULL,object_ref TEXT NOT NULL UNIQUE,sha256 TEXT NOT NULL,mime TEXT NOT NULL,
 size INTEGER NOT NULL,uploader TEXT NOT NULL,created_at TEXT NOT NULL,PRIMARY KEY(operator_id,document_id,version),
 FOREIGN KEY(operator_id,document_id) REFERENCES crm_contract_documents(operator_id,id),FOREIGN KEY(operator_id,uploader) REFERENCES staff_users(operator_id,id)
);
CREATE TABLE IF NOT EXISTS crm_signature_events(
 id TEXT PRIMARY KEY,operator_id TEXT NOT NULL,document_id TEXT NOT NULL,document_version INTEGER NOT NULL,
 actor_id TEXT NOT NULL,kind TEXT NOT NULL CHECK(kind IN ('approve','reject','manual_signature')),reference TEXT NOT NULL,created_at TEXT NOT NULL,
 FOREIGN KEY(operator_id,document_id,document_version) REFERENCES crm_contract_document_versions(operator_id,document_id,version),
 FOREIGN KEY(operator_id,actor_id) REFERENCES staff_users(operator_id,id)
);
CREATE UNIQUE INDEX IF NOT EXISTS crse_signature_once ON crm_signature_events(operator_id,document_id,document_version,kind) WHERE kind='manual_signature';
CREATE TABLE IF NOT EXISTS crm_notification_jobs(
 id TEXT PRIMARY KEY,operator_id TEXT NOT NULL,task_id TEXT NOT NULL,kind TEXT NOT NULL DEFAULT 'internal_preview',
 state TEXT NOT NULL CHECK(state IN ('draft','approved','cancelled','completed')),version INTEGER NOT NULL DEFAULT 1,
 scheduled_at TEXT NOT NULL,created_by TEXT NOT NULL,approved_by TEXT,created_at TEXT NOT NULL,
 UNIQUE(operator_id,task_id,kind),UNIQUE(operator_id,id),FOREIGN KEY(operator_id,task_id) REFERENCES crm_renewal_tasks(operator_id,id),
 FOREIGN KEY(operator_id,created_by) REFERENCES staff_users(operator_id,id)
);
CREATE TABLE IF NOT EXISTS crm_notification_attempts(
 id TEXT PRIMARY KEY,operator_id TEXT NOT NULL,job_id TEXT NOT NULL,run_id TEXT NOT NULL,result TEXT NOT NULL,created_at TEXT NOT NULL,
 UNIQUE(operator_id,job_id,run_id),FOREIGN KEY(operator_id,job_id) REFERENCES crm_notification_jobs(operator_id,id)
);
CREATE TABLE IF NOT EXISTS crm_renewal_receipts(
 operator_id TEXT NOT NULL,actor_id TEXT NOT NULL,request_key TEXT NOT NULL,fingerprint TEXT NOT NULL,result_id TEXT NOT NULL,
 PRIMARY KEY(operator_id,actor_id,request_key),FOREIGN KEY(operator_id,actor_id) REFERENCES staff_users(operator_id,id)
);
