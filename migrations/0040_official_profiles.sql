-- Private per-customer snapshots from the OA Manager personal chat profile.
CREATE TABLE IF NOT EXISTS crm_oa_profiles (
 operator_id TEXT NOT NULL, oa TEXT NOT NULL, line_uid TEXT NOT NULL, person_id TEXT NOT NULL,
 tags TEXT NOT NULL, line_owner TEXT NOT NULL, revision TEXT NOT NULL, observed_at INTEGER NOT NULL,
 synced_at TEXT NOT NULL, synced_by TEXT NOT NULL,
 PRIMARY KEY(operator_id,oa,line_uid),
 FOREIGN KEY(operator_id,person_id) REFERENCES crm_people(operator_id,id),
 FOREIGN KEY(operator_id,synced_by) REFERENCES staff_users(operator_id,id)
);
CREATE INDEX IF NOT EXISTS crm_oa_profile_person ON crm_oa_profiles(operator_id,person_id);
CREATE TABLE IF NOT EXISTS crm_oa_profile_notes (
 operator_id TEXT NOT NULL, oa TEXT NOT NULL, line_uid TEXT NOT NULL, pos INTEGER NOT NULL,
 source_id TEXT NOT NULL, author TEXT NOT NULL, written_at TEXT NOT NULL, body TEXT NOT NULL, purchase TEXT NOT NULL,
 PRIMARY KEY(operator_id,oa,line_uid,pos),
 FOREIGN KEY(operator_id,oa,line_uid) REFERENCES crm_oa_profiles(operator_id,oa,line_uid) ON DELETE CASCADE
);
