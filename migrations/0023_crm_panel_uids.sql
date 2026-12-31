CREATE TABLE IF NOT EXISTS crm_panel_uids(
 operator_id TEXT NOT NULL,room_key TEXT NOT NULL,oa TEXT NOT NULL,line_uid TEXT NOT NULL,
 PRIMARY KEY(operator_id,oa,line_uid),UNIQUE(operator_id,room_key),
 CHECK(length(line_uid)=33 AND substr(line_uid,1,1)='U' AND substr(line_uid,2) NOT GLOB '*[^0-9a-f]*'),
 FOREIGN KEY(operator_id,room_key) REFERENCES panel_links(operator_id,room_key) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS panel_links_person ON panel_links(operator_id,person_id);
