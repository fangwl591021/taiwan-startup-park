CREATE TABLE IF NOT EXISTS dialogue_cases(
 id TEXT PRIMARY KEY,operator_id TEXT NOT NULL,room_key TEXT NOT NULL,
 question TEXT NOT NULL,answer TEXT NOT NULL,speaker TEXT NOT NULL,label_time TEXT NOT NULL,
 submitted_by TEXT NOT NULL,created_at TEXT NOT NULL,approved_by TEXT,
 FOREIGN KEY(operator_id,submitted_by) REFERENCES staff_users(operator_id,id),
 FOREIGN KEY(operator_id,approved_by) REFERENCES staff_users(operator_id,id)
);
CREATE INDEX IF NOT EXISTS dialogue_scope ON dialogue_cases(operator_id,created_at DESC);
CREATE TABLE IF NOT EXISTS oa_roster(
 operator_id TEXT NOT NULL,label TEXT NOT NULL,level TEXT NOT NULL CHECK(level IN('admin','operator','restricted')),
 PRIMARY KEY(operator_id,label),FOREIGN KEY(operator_id) REFERENCES operators(id)
);
