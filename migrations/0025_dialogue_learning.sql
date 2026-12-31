CREATE TABLE IF NOT EXISTS dialogue_learning (
 operator_id TEXT NOT NULL REFERENCES operators(id),
 case_id TEXT NOT NULL,
 state TEXT NOT NULL CHECK(state IN ('pending','ready','failed','skip')),
 created_at TEXT NOT NULL,
 PRIMARY KEY(operator_id,case_id)
);
