-- The link never contains a tenant identifier or a CRM contact.
CREATE TABLE intake_links (
 token_hash TEXT PRIMARY KEY, operator_id TEXT NOT NULL, opportunity_id TEXT NOT NULL,
 issued_by TEXT NOT NULL, case_version INTEGER NOT NULL, channel TEXT NOT NULL, campaign TEXT NOT NULL,
 created_at TEXT NOT NULL, expires_at TEXT NOT NULL,
 UNIQUE(operator_id,opportunity_id),
 FOREIGN KEY(operator_id,opportunity_id) REFERENCES opportunities(operator_id,id),
 FOREIGN KEY(operator_id,issued_by) REFERENCES staff_users(operator_id,id)
);
CREATE TABLE visitor_surveys (
 id TEXT PRIMARY KEY, operator_id TEXT NOT NULL, opportunity_id TEXT NOT NULL, recorded_by TEXT NOT NULL,
 original TEXT NOT NULL, link_channel TEXT NOT NULL, campaign TEXT NOT NULL,
 industry TEXT NOT NULL, region TEXT NOT NULL, desired TEXT NOT NULL, channel TEXT NOT NULL,
 contacted INTEGER NOT NULL DEFAULT 0, quoted INTEGER NOT NULL DEFAULT 0, comment TEXT NOT NULL DEFAULT '',
 version INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
 UNIQUE(operator_id,id), UNIQUE(operator_id,opportunity_id),
 FOREIGN KEY(operator_id,opportunity_id) REFERENCES opportunities(operator_id,id),
 FOREIGN KEY(operator_id,recorded_by) REFERENCES staff_users(operator_id,id)
);
CREATE INDEX visitor_page ON visitor_surveys(operator_id,created_at DESC,id DESC);
CREATE TABLE visitor_changes (
 id TEXT PRIMARY KEY, operator_id TEXT NOT NULL, survey_id TEXT NOT NULL,
 actor_id TEXT NOT NULL, old_channel TEXT NOT NULL, new_channel TEXT NOT NULL,
 reason TEXT NOT NULL, created_at TEXT NOT NULL,
 FOREIGN KEY(operator_id,survey_id) REFERENCES visitor_surveys(operator_id,id),
 FOREIGN KEY(operator_id,actor_id) REFERENCES staff_users(operator_id,id)
);
CREATE INDEX visitor_change_time ON visitor_changes(operator_id,survey_id,created_at DESC);
CREATE TABLE visitor_spend (
 operator_id TEXT NOT NULL, day TEXT NOT NULL, channel TEXT NOT NULL, amount INTEGER NOT NULL CHECK(amount>=0),
 actor_id TEXT NOT NULL, updated_at TEXT NOT NULL, PRIMARY KEY(operator_id,day,channel),
 FOREIGN KEY(operator_id,actor_id) REFERENCES staff_users(operator_id,id)
);
CREATE TABLE review_preferences (
 operator_id TEXT PRIMARY KEY REFERENCES operators(id), official TEXT NOT NULL, exclusions TEXT NOT NULL,
 stale_days INTEGER NOT NULL CHECK(stale_days BETWEEN 1 AND 90), actor_id TEXT NOT NULL,
 version INTEGER NOT NULL DEFAULT 1, updated_at TEXT NOT NULL,
 FOREIGN KEY(operator_id,actor_id) REFERENCES staff_users(operator_id,id)
);
CREATE TABLE review_flags (
 id TEXT PRIMARY KEY, operator_id TEXT NOT NULL, category TEXT NOT NULL,
 source_key TEXT NOT NULL, opportunity_id TEXT, actor_id TEXT, message_id TEXT REFERENCES messages(id),
 reason TEXT NOT NULL, detected_by TEXT NOT NULL, occurred_at TEXT NOT NULL, created_at TEXT NOT NULL,
 status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','tracking','confirmed','false_positive','closed')),
 version INTEGER NOT NULL DEFAULT 1, UNIQUE(operator_id,id), UNIQUE(operator_id,category,source_key),
 FOREIGN KEY(operator_id,opportunity_id) REFERENCES opportunities(operator_id,id),
 FOREIGN KEY(operator_id,actor_id) REFERENCES staff_users(operator_id,id)
);
CREATE INDEX review_page ON review_flags(operator_id,created_at DESC,id DESC);
CREATE TABLE review_history (
 id TEXT PRIMARY KEY, operator_id TEXT NOT NULL, flag_id TEXT NOT NULL,
 actor_id TEXT NOT NULL, status TEXT NOT NULL, note TEXT NOT NULL, created_at TEXT NOT NULL,
 FOREIGN KEY(operator_id,flag_id) REFERENCES review_flags(operator_id,id),
 FOREIGN KEY(operator_id,actor_id) REFERENCES staff_users(operator_id,id)
);
CREATE INDEX review_history_flag ON review_history(operator_id,flag_id,created_at DESC);
CREATE TABLE review_ai_checks (
 operator_id TEXT NOT NULL REFERENCES operators(id), message_id TEXT NOT NULL REFERENCES messages(id),
 checked_at TEXT NOT NULL, PRIMARY KEY(operator_id,message_id)
);
CREATE INDEX review_scan ON messages(operator_id,direction,source,created_at DESC,id DESC);
