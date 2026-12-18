// Healthy 0135 metadata, matching the independent session readiness fixture.
const metadata = {
  tables: [{ TABLE_TYPE: "BASE TABLE", ENGINE: "InnoDB", TABLE_COLLATION: "utf8mb4_unicode_ci" }],
  columns: [
    { COLUMN_NAME: "sessionChainId", DATA_TYPE: "char", COLUMN_TYPE: "char(36)", IS_NULLABLE: "NO",
      COLUMN_DEFAULT: null, EXTRA: "", CHARACTER_SET_NAME: "ascii", COLLATION_NAME: "ascii_bin", ORDINAL_POSITION: 1 },
    { COLUMN_NAME: "userId", DATA_TYPE: "int", COLUMN_TYPE: "int", IS_NULLABLE: "NO",
      COLUMN_DEFAULT: null, EXTRA: "", CHARACTER_SET_NAME: null, COLLATION_NAME: null, ORDINAL_POSITION: 2 },
    { COLUMN_NAME: "revokedAt", DATA_TYPE: "datetime", COLUMN_TYPE: "datetime(3)", IS_NULLABLE: "NO",
      COLUMN_DEFAULT: null, EXTRA: "", CHARACTER_SET_NAME: null, COLLATION_NAME: null, ORDINAL_POSITION: 3 },
    { COLUMN_NAME: "reason", DATA_TYPE: "enum", COLUMN_TYPE: "enum('logout')", IS_NULLABLE: "NO",
      COLUMN_DEFAULT: null, EXTRA: "", CHARACTER_SET_NAME: "utf8mb4", COLLATION_NAME: "utf8mb4_unicode_ci", ORDINAL_POSITION: 4 },
  ],
  indexes: [
    { INDEX_NAME: "PRIMARY", SEQ_IN_INDEX: 1, COLUMN_NAME: "sessionChainId", NON_UNIQUE: 0,
      INDEX_TYPE: "BTREE", SUB_PART: null, EXPRESSION: null, COLLATION: "A", IS_VISIBLE: "YES" },
    { INDEX_NAME: "session_revocations_user_idx", SEQ_IN_INDEX: 1, COLUMN_NAME: "userId", NON_UNIQUE: 1,
      INDEX_TYPE: "BTREE", SUB_PART: null, EXPRESSION: null, COLLATION: "A", IS_VISIBLE: "YES" },
  ],
  constraints: [
    { CONSTRAINT_NAME: "PRIMARY", CONSTRAINT_TYPE: "PRIMARY KEY" },
    { CONSTRAINT_NAME: "session_revocations_reason_ck", CONSTRAINT_TYPE: "CHECK" },
    { CONSTRAINT_NAME: "session_revocations_user_ck", CONSTRAINT_TYPE: "CHECK" },
    { CONSTRAINT_NAME: "session_revocations_user_fk", CONSTRAINT_TYPE: "FOREIGN KEY" },
    { CONSTRAINT_NAME: "session_revocations_uuid_ck", CONSTRAINT_TYPE: "CHECK" },
  ],
  checks: [
    { CONSTRAINT_NAME: "session_revocations_reason_ck", ENFORCED: "YES", CHECK_CLAUSE: "(reason = 'logout')" },
    { CONSTRAINT_NAME: "session_revocations_user_ck", ENFORCED: "YES", CHECK_CLAUSE: "(userId > 0)" },
    { CONSTRAINT_NAME: "session_revocations_uuid_ck", ENFORCED: "YES",
      CHECK_CLAUSE: "REGEXP_LIKE(`sessionChainId`, _ascii'^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$', _ascii'c')" },
  ],
  foreignKeys: [
    { CURRENT_SCHEMA: "skipwait", CONSTRAINT_NAME: "session_revocations_user_fk", COLUMN_NAME: "userId",
      REFERENCED_TABLE_SCHEMA: "skipwait", REFERENCED_TABLE_NAME: "users", REFERENCED_COLUMN_NAME: "id",
      UPDATE_RULE: "RESTRICT", DELETE_RULE: "RESTRICT" },
  ],
};
type SessionRevocationRows = (typeof metadata)[keyof typeof metadata];

export function healthySessionRevocationRows(text: string): SessionRevocationRows | null {
  if (!text.trimStart().startsWith("SELECT") || !text.includes("TABLE_NAME = 'sessionRevocations'")) return null;
  if (text.includes("information_schema.TABLES")) return metadata.tables;
  if (text.includes("information_schema.COLUMNS")) return metadata.columns;
  if (text.includes("information_schema.STATISTICS")) return metadata.indexes;
  if (text.includes("information_schema.CHECK_CONSTRAINTS")) return metadata.checks;
  if (text.includes("information_schema.TABLE_CONSTRAINTS")) return metadata.constraints;
  if (text.includes("information_schema.KEY_COLUMN_USAGE")) return metadata.foreignKeys;
  return null;
}
