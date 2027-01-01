CREATE TABLE IF NOT EXISTS crm_line_signals(
 operator_id TEXT NOT NULL,person_id TEXT NOT NULL,room_key TEXT NOT NULL,
 kind TEXT NOT NULL CHECK(kind IN ('company','phone','need','area','source','followup','industry','region','desired','purpose','timing','budget','source_detail','positive','negative','risk')),
 value TEXT NOT NULL,source_hash TEXT NOT NULL,label_time TEXT NOT NULL,created_at TEXT NOT NULL,
 PRIMARY KEY(operator_id,person_id,room_key,kind,value),
 FOREIGN KEY(operator_id,person_id) REFERENCES crm_people(operator_id,id)
);
