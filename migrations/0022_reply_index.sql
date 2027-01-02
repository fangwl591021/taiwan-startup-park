CREATE TABLE IF NOT EXISTS dialogue_replies(
 operator_id TEXT NOT NULL,room_key TEXT NOT NULL,message_key TEXT NOT NULL,
 speaker TEXT NOT NULL,label_time TEXT NOT NULL,recorded_at TEXT NOT NULL,
 PRIMARY KEY(operator_id,room_key,message_key),
 FOREIGN KEY(operator_id) REFERENCES operators(id)
);
CREATE INDEX IF NOT EXISTS dialogue_reply_totals ON dialogue_replies(operator_id,speaker);
