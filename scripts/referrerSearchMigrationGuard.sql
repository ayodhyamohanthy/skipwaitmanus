-- All present targets are checked before the first CREATE. Empty or compatible
-- partial installations are accepted; disabled integrity checks refuse.
WITH expected AS (
  SELECT e.* FROM JSON_TABLE(@rs_schema, '$[*]' COLUMNS (
    table_name VARCHAR(64) PATH '$.table', kind VARCHAR(16) PATH '$.kind',
    record_key VARCHAR(160) PATH '$.key', payload JSON PATH '$.payload'
  )) e JOIN information_schema.TABLES t ON t.TABLE_SCHEMA=DATABASE()
    AND IF(@@lower_case_table_names=0, BINARY t.TABLE_NAME=BINARY e.table_name,
      BINARY LOWER(t.TABLE_NAME)=BINARY LOWER(e.table_name))
), target AS (
  SELECT e.table_name FROM JSON_TABLE(@rs_names, '$[*]' COLUMNS (table_name VARCHAR(64) PATH '$')) e
), actual AS (
  SELECT t.TABLE_NAME AS table_name, 'table' AS kind, '' AS record_key,
    JSON_ARRAY(t.TABLE_TYPE,t.ENGINE,t.TABLE_COLLATION,t.CREATE_OPTIONS) AS payload
  FROM information_schema.TABLES t WHERE t.TABLE_SCHEMA=DATABASE()
  UNION ALL
  SELECT c.TABLE_NAME,'column',c.COLUMN_NAME,
    JSON_ARRAY(c.ORDINAL_POSITION,c.COLUMN_TYPE,c.IS_NULLABLE,c.COLUMN_DEFAULT,c.EXTRA,
      c.CHARACTER_SET_NAME,c.COLLATION_NAME,c.DATETIME_PRECISION,c.GENERATION_EXPRESSION)
  FROM information_schema.COLUMNS c WHERE c.TABLE_SCHEMA=DATABASE()
  UNION ALL
  SELECT s.TABLE_NAME,'index',CONCAT(s.INDEX_NAME,':',s.SEQ_IN_INDEX),
    JSON_ARRAY(s.COLUMN_NAME,s.NON_UNIQUE,s.INDEX_TYPE,s.SUB_PART,s.COLLATION,s.IS_VISIBLE,s.EXPRESSION)
  FROM information_schema.STATISTICS s WHERE s.TABLE_SCHEMA=DATABASE()
  UNION ALL
  SELECT k.TABLE_NAME,'fk',CONCAT(k.CONSTRAINT_NAME,':',k.ORDINAL_POSITION),
    JSON_ARRAY(k.COLUMN_NAME,k.REFERENCED_TABLE_NAME,k.REFERENCED_COLUMN_NAME,
      IF(k.REFERENCED_TABLE_SCHEMA=DATABASE(),1,0),k.POSITION_IN_UNIQUE_CONSTRAINT,
      r.UPDATE_RULE,r.DELETE_RULE,r.MATCH_OPTION,
      IF(r.UNIQUE_CONSTRAINT_SCHEMA=DATABASE(),1,0),r.UNIQUE_CONSTRAINT_NAME)
  FROM information_schema.KEY_COLUMN_USAGE k JOIN information_schema.REFERENTIAL_CONSTRAINTS r
    ON r.CONSTRAINT_SCHEMA=k.CONSTRAINT_SCHEMA AND r.TABLE_NAME=k.TABLE_NAME AND r.CONSTRAINT_NAME=k.CONSTRAINT_NAME
  WHERE k.TABLE_SCHEMA=DATABASE()
  UNION ALL
  SELECT c.TABLE_NAME,'constraint',c.CONSTRAINT_NAME,JSON_ARRAY(c.CONSTRAINT_TYPE,c.ENFORCED)
  FROM information_schema.TABLE_CONSTRAINTS c WHERE c.TABLE_SCHEMA=DATABASE()
  UNION ALL
  SELECT t.TABLE_NAME,'check',c.CONSTRAINT_NAME,JSON_ARRAY(c.CHECK_CLAUSE)
  FROM information_schema.CHECK_CONSTRAINTS c JOIN information_schema.TABLE_CONSTRAINTS t
    ON t.CONSTRAINT_SCHEMA=c.CONSTRAINT_SCHEMA AND t.CONSTRAINT_NAME=c.CONSTRAINT_NAME
  WHERE t.TABLE_SCHEMA=DATABASE()
  UNION ALL
  SELECT t.EVENT_OBJECT_TABLE,'trigger',t.TRIGGER_NAME,JSON_ARRAY(t.ACTION_STATEMENT)
  FROM information_schema.TRIGGERS t WHERE t.EVENT_OBJECT_SCHEMA=DATABASE()
  UNION ALL
  SELECT p.TABLE_NAME,'partition',CONCAT(COALESCE(p.PARTITION_NAME,''),':',COALESCE(p.SUBPARTITION_NAME,'')),JSON_ARRAY(p.PARTITION_METHOD,p.PARTITION_EXPRESSION)
  FROM information_schema.PARTITIONS p WHERE p.TABLE_SCHEMA=DATABASE()
    AND (p.PARTITION_NAME IS NOT NULL OR p.SUBPARTITION_NAME IS NOT NULL)
), scoped AS (
  SELECT a.* FROM actual a JOIN target t ON IF(@@lower_case_table_names=0,
    BINARY a.table_name=BINARY t.table_name,BINARY LOWER(a.table_name)=BINARY LOWER(t.table_name))
)
SELECT (SELECT COUNT(*) FROM expected e LEFT JOIN scoped a
    ON IF(@@lower_case_table_names=0,BINARY a.table_name=BINARY e.table_name,BINARY LOWER(a.table_name)=BINARY LOWER(e.table_name))
    AND BINARY a.kind=BINARY e.kind AND BINARY a.record_key=BINARY e.record_key
    WHERE a.record_key IS NULL OR NOT (a.payload <=> e.payload))
  + (SELECT COUNT(*) FROM scoped a LEFT JOIN expected e
    ON IF(@@lower_case_table_names=0,BINARY a.table_name=BINARY e.table_name,BINARY LOWER(a.table_name)=BINARY LOWER(e.table_name))
    AND BINARY a.kind=BINARY e.kind AND BINARY a.record_key=BINARY e.record_key
    WHERE e.record_key IS NULL)
INTO @rs_mismatch;
SET @rs_ddl=IF(DATABASE() IS NOT NULL AND @@foreign_key_checks=1 AND @@unique_checks=1 AND COALESCE(@rs_mismatch,1)=0,
  'SELECT 1','SELECT JSON_EXTRACT(''referrerSearch schema incompatible with migration 0143'',''$'')');
PREPARE rs_stmt FROM @rs_ddl;
EXECUTE rs_stmt;
DEALLOCATE PREPARE rs_stmt;
