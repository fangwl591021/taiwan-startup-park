CREATE TABLE IF NOT EXISTS dialogue_scan_rooms(
 seq INTEGER PRIMARY KEY AUTOINCREMENT,
 operator_id TEXT NOT NULL REFERENCES operators(id),
 room_key TEXT NOT NULL,
 cursor_hash TEXT NOT NULL,
 added INTEGER NOT NULL,
 sampled INTEGER NOT NULL,
 updated_at TEXT NOT NULL,
 UNIQUE(operator_id,room_key)
);
CREATE INDEX IF NOT EXISTS scan_samples ON dialogue_scan_rooms(operator_id,sampled,seq);
CREATE TABLE IF NOT EXISTS dialogue_scan_limits(
 operator_id TEXT PRIMARY KEY REFERENCES operators(id),
 saturated_at TEXT NOT NULL
);
