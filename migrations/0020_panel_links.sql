CREATE TABLE IF NOT EXISTS panel_links(
 operator_id TEXT NOT NULL, room_key TEXT NOT NULL, person_id TEXT NOT NULL, created_by TEXT NOT NULL, created_at TEXT NOT NULL,
 PRIMARY KEY(operator_id,room_key),
 FOREIGN KEY(operator_id,person_id) REFERENCES crm_people(operator_id,id),
 FOREIGN KEY(operator_id,created_by) REFERENCES staff_users(operator_id,id)
);
