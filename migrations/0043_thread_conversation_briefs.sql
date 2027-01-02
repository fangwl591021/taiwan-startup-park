CREATE TABLE crm_thread_conversation_briefs (
 operator_id TEXT NOT NULL,
 thread_id TEXT NOT NULL,
 fingerprint TEXT NOT NULL,
 summary TEXT NOT NULL,
 observed_at INTEGER NOT NULL,
 PRIMARY KEY(operator_id,thread_id),
 FOREIGN KEY(operator_id,thread_id) REFERENCES crm_inbox_threads(operator_id,id)
);
