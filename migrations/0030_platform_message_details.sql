-- Only typed, bounded display fields. Never keep attachment bytes, URLs or reply tokens.
ALTER TABLE platform_line_events ADD COLUMN message_detail TEXT;
CREATE INDEX platform_message_lookup ON platform_line_events(channel_id,provider_message_id) WHERE kind='message';
