-- Keep the chat source separate from the sender. Legacy events have no
-- trustworthy source ID and must not be grouped by user_id.
ALTER TABLE platform_line_events ADD COLUMN group_uid TEXT;
CREATE INDEX IF NOT EXISTS platform_group_event ON platform_line_events(channel_id,group_uid,event_at)
 WHERE group_uid IS NOT NULL;

-- Group display metadata only. No person, participant, message or marketing links.
CREATE TABLE IF NOT EXISTS panel_groups (
 operator_id TEXT NOT NULL REFERENCES operators(id), oa TEXT NOT NULL,
 room_id TEXT NOT NULL, name TEXT NOT NULL,
 PRIMARY KEY(operator_id,oa,room_id),
 CHECK(length(room_id)=33 AND substr(room_id,1,1) IN ('C','R') AND substr(room_id,2) NOT GLOB '*[^0-9a-f]*'),
 CHECK(length(name)<=100)
);
