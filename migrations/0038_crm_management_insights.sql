-- No metrics or AI calls until explicitly enabled by operator configuration.
CREATE TABLE IF NOT EXISTS crm_insight_settings(
 operator_id TEXT PRIMARY KEY REFERENCES operators(id),enabled INTEGER NOT NULL DEFAULT 0 CHECK(enabled IN (0,1)),
 ai_enabled INTEGER NOT NULL DEFAULT 0 CHECK(ai_enabled IN (0,1))
);
CREATE TABLE IF NOT EXISTS crm_insight_drafts(
 id TEXT PRIMARY KEY,operator_id TEXT NOT NULL,actor_id TEXT NOT NULL,team_id TEXT,scope TEXT NOT NULL,
 start_day TEXT NOT NULL,end_day TEXT NOT NULL,model TEXT NOT NULL,metric_digest TEXT NOT NULL,
 summary TEXT NOT NULL,action TEXT NOT NULL,missing TEXT NOT NULL,
 status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved','dismissed')),approved_by TEXT,
 created_at TEXT NOT NULL,reviewed_at TEXT,
 FOREIGN KEY(operator_id,actor_id) REFERENCES staff_users(operator_id,id)
);
CREATE INDEX IF NOT EXISTS cid_scope ON crm_insight_drafts(operator_id,actor_id,created_at DESC);
