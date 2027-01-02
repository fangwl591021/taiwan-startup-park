CREATE TABLE crm_person_followups (
 operator_id TEXT NOT NULL, person_id TEXT NOT NULL, followup_day TEXT NOT NULL, next_action TEXT NOT NULL,
 PRIMARY KEY(operator_id,person_id),
 FOREIGN KEY(operator_id,person_id) REFERENCES crm_people(operator_id,id)
);
