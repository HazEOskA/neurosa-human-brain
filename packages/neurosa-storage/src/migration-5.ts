// Match getDocumentMemory's expression and ordering without changing ownership rules.
export const MIGRATION_5_SQL = `
CREATE INDEX idx_memory_records_document_latest
ON memory_records(json_extract(content_json, '$.documentId'), updated_at DESC);
`;
