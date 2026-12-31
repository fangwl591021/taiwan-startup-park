CREATE TABLE IF NOT EXISTS dialogue_flow_index(
 operator_id TEXT NOT NULL REFERENCES operators(id),
 source_id TEXT NOT NULL,
 input_hash TEXT NOT NULL,
 canonical_id TEXT NOT NULL,
 category TEXT NOT NULL,
 PRIMARY KEY(operator_id,source_id)
);
CREATE INDEX IF NOT EXISTS flow_input ON dialogue_flow_index(operator_id,input_hash);
CREATE INDEX IF NOT EXISTS flow_sources ON dialogue_flow_index(operator_id,canonical_id);
