CREATE TABLE IF NOT EXISTS change_groups (
 group_id TEXT PRIMARY KEY, operator_id TEXT NOT NULL, enabled_at TEXT NOT NULL,
 FOREIGN KEY(operator_id,group_id) REFERENCES monitor_groups(operator_id,id)
);
CREATE TABLE IF NOT EXISTS change_requests (
 id TEXT PRIMARY KEY, operator_id TEXT NOT NULL REFERENCES operators(id),
 message_id TEXT UNIQUE REFERENCES monitor_group_messages(id), manual TEXT,
 state TEXT NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','approved','declined','done','withdrawn')),
 note TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL, version INTEGER NOT NULL DEFAULT 1
);
CREATE INDEX IF NOT EXISTS changes_scope ON change_requests(operator_id,created_at DESC);
CREATE TRIGGER IF NOT EXISTS change_group_stop AFTER UPDATE ON monitor_groups WHEN NEW.enabled=0 OR NEW.departed=1
BEGIN
 DELETE FROM change_groups WHERE group_id=NEW.id AND operator_id=NEW.operator_id;
END;
CREATE TRIGGER IF NOT EXISTS change_group_intake AFTER INSERT ON monitor_group_messages
WHEN NEW.removed=0 AND trim(NEW.body) LIKE '#調整 %' AND length(trim(substr(trim(NEW.body),5)))>0
BEGIN
 INSERT OR IGNORE INTO change_requests(id,operator_id,message_id,created_at)
 SELECT NEW.id,NEW.operator_id,NEW.id,NEW.created_at FROM change_groups
 WHERE operator_id=NEW.operator_id AND group_id=NEW.group_id AND enabled_at<=NEW.created_at;
END;
CREATE TRIGGER IF NOT EXISTS change_group_unsend AFTER UPDATE OF removed ON monitor_group_messages WHEN NEW.removed=1
BEGIN
 UPDATE change_requests SET state='withdrawn',version=version+1 WHERE message_id=NEW.id AND operator_id=NEW.operator_id;
END;
