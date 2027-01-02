CREATE TABLE IF NOT EXISTS crm_campaigns(
 id TEXT PRIMARY KEY,operator_id TEXT NOT NULL REFERENCES operators(id),oa TEXT NOT NULL,
 creator TEXT NOT NULL,title TEXT NOT NULL,body TEXT NOT NULL,recipients TEXT NOT NULL,
 state TEXT NOT NULL CHECK(state IN ('draft','approved','sending','accepted','failed','unknown')),
 created_at TEXT NOT NULL,updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS crm_campaign_list ON crm_campaigns(operator_id,oa,updated_at);
CREATE TABLE IF NOT EXISTS crm_marketing_preferences(
 operator_id TEXT NOT NULL,person_id TEXT NOT NULL,line_uid TEXT NOT NULL,allowed INTEGER NOT NULL CHECK(allowed IN(0,1)),
 evidence TEXT NOT NULL,actor TEXT NOT NULL,updated_at TEXT NOT NULL,
 PRIMARY KEY(operator_id,person_id,line_uid),
 FOREIGN KEY(operator_id,person_id) REFERENCES crm_people(operator_id,id)
);
