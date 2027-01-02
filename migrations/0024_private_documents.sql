CREATE TABLE IF NOT EXISTS private_document_pages(
 operator_id TEXT NOT NULL, room_key TEXT NOT NULL, message_key TEXT NOT NULL,page INTEGER NOT NULL,
 state TEXT NOT NULL CHECK(state IN ('pending','ready','failed')), fields TEXT NOT NULL DEFAULT '{}',
 created_by TEXT NOT NULL,created_at TEXT NOT NULL,
 PRIMARY KEY(operator_id,room_key,message_key,page),
 FOREIGN KEY(operator_id,created_by) REFERENCES staff_users(operator_id,id)
);
