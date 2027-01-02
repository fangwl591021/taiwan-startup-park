CREATE TABLE IF NOT EXISTS crm_thread_next_steps (
 operator_id TEXT NOT NULL, thread_id TEXT NOT NULL, next_action TEXT NOT NULL,
 PRIMARY KEY(operator_id,thread_id),
 FOREIGN KEY(operator_id,thread_id) REFERENCES crm_inbox_threads(operator_id,id)
);
