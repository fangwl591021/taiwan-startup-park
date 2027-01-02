-- A Chat Manager room key is not a Messaging API user ID. Only a signed
-- incoming message shared by both sources can establish this association.
CREATE TABLE IF NOT EXISTS panel_line_sources(
 operator_id TEXT NOT NULL, room_key TEXT NOT NULL, channel_id TEXT NOT NULL,
 api_user_id TEXT NOT NULL, linked_at TEXT NOT NULL,
 PRIMARY KEY(operator_id,room_key), UNIQUE(channel_id,api_user_id),
 FOREIGN KEY(operator_id,room_key) REFERENCES crm_panel_uids(operator_id,room_key) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS platform_line_thread ON platform_line_events(channel_id,user_id,event_at,provider_message_id);
CREATE INDEX IF NOT EXISTS platform_line_mid ON platform_line_events(channel_id,provider_message_id);
