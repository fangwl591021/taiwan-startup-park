-- OA service signatures carry no CRM account, ownership or login grants.
CREATE TABLE IF NOT EXISTS crm_service_signatures (
 operator_id TEXT NOT NULL,label TEXT NOT NULL,
 PRIMARY KEY(operator_id,label),
 FOREIGN KEY(operator_id,label) REFERENCES oa_roster(operator_id,label) ON DELETE CASCADE
);
INSERT OR IGNORE INTO crm_service_signatures(operator_id,label)
 SELECT t.operator_id,t.label FROM oa_roster t WHERE t.operator_id='tsp-primary-operator' AND EXISTS (
  SELECT 1 FROM dialogue_replies r WHERE r.operator_id=t.operator_id AND r.speaker=t.label
 );
CREATE TRIGGER IF NOT EXISTS crm_capture_reply_signature AFTER INSERT ON dialogue_replies
BEGIN
 INSERT OR IGNORE INTO crm_service_signatures(operator_id,label)
 SELECT operator_id,label FROM oa_roster WHERE operator_id=NEW.operator_id AND label=NEW.speaker;
END;
CREATE TRIGGER IF NOT EXISTS crm_capture_roster_signature AFTER INSERT ON oa_roster
BEGIN
 INSERT OR IGNORE INTO crm_service_signatures(operator_id,label)
 SELECT NEW.operator_id,NEW.label WHERE EXISTS (
  SELECT 1 FROM dialogue_replies WHERE operator_id=NEW.operator_id AND speaker=NEW.label
 );
END;
