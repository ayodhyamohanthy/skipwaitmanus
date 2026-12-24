-- 0146: TRUST-scoring-migration (D-478 v1.1). One additive, empty table for
-- each canonical person's private two-sided quality snapshot, exactly the
-- locked blueprint in docs/plans/TRUST-two-sided-scoring.md §5: 28 columns,
-- 2 indexes (with the primary key), 1 cascading foreign key and 8 enforced
-- CHECKs. One row per person and role, written only by server aggregation
-- (TRUST-scoring-backend). No seed, backfill, lifecycle, money, grant or
-- outbox change; TRUST_SCORING_ENABLED stays false and no runtime reads the
-- table yet.
-- trust_snapshot_floor_ck keeps D-457 in storage: no score below three
-- confirmed referrals (referrer) or three decided requests (seeker). Raising
-- the floor in code needs no migration; lowering it needs a new one.
-- An existing table must match byte for byte or the file refuses through a
-- read-only JSON error before any DDL; it never ALTERs. Safe to apply twice.
-- String literals in the CHECKs carry an explicit _utf8mb4 introducer so
-- MySQL stores the same CHECK text whatever the client charset.

SET @ts_schema = JSON_ARRAY(
  JSON_OBJECT('name', 'trustScoreSnapshots', 'columns', JSON_ARRAY(
    JSON_ARRAY('id', 'int', 'NO', NULL, 'auto_increment', NULL),
    JSON_ARRAY('personId', 'int', 'NO', NULL, '', NULL),
    JSON_ARRAY('role', 'enum(''referrer'',''seeker'')', 'NO', NULL, '', 'utf8mb4_unicode_ci'),
    JSON_ARRAY('scoringVersion', 'int', 'NO', NULL, '', NULL),
    JSON_ARRAY('revision', 'int', 'NO', NULL, '', NULL),
    JSON_ARRAY('confirmedReferrals', 'int', 'NO', NULL, '', NULL),
    JSON_ARRAY('corroboratedInterviews', 'int', 'NO', NULL, '', NULL),
    JSON_ARRAY('offersOrHires', 'int', 'YES', NULL, '', NULL),
    JSON_ARRAY('acceptedClaims', 'int', 'YES', NULL, '', NULL),
    JSON_ARRAY('completedClaims', 'int', 'YES', NULL, '', NULL),
    JSON_ARRAY('lapsedClaims', 'int', 'YES', NULL, '', NULL),
    JSON_ARRAY('reviewedTotal', 'int', 'YES', NULL, '', NULL),
    JSON_ARRAY('repliedWithin3Days', 'int', 'YES', NULL, '', NULL),
    JSON_ARRAY('decidedRequests', 'int', 'YES', NULL, '', NULL),
    JSON_ARRAY('waitingRequests', 'int', 'YES', NULL, '', NULL),
    JSON_ARRAY('pitchReadinessScore', 'tinyint', 'YES', NULL, '', NULL),
    JSON_ARRAY('interviewYieldPct', 'tinyint', 'YES', NULL, '', NULL),
    JSON_ARRAY('perInterviewRatio', 'decimal(8,1)', 'YES', NULL, '', NULL),
    JSON_ARRAY('completionRatePct', 'tinyint', 'YES', NULL, '', NULL),
    JSON_ARRAY('timelyResponsePct', 'tinyint', 'YES', NULL, '', NULL),
    JSON_ARRAY('referralAcceptancePct', 'tinyint', 'YES', NULL, '', NULL),
    JSON_ARRAY('score', 'tinyint', 'YES', NULL, '', NULL),
    JSON_ARRAY('band', 'enum(''building_record'',''needs_check'',''establishing'',''strong_signal'',''standout'')', 'NO', NULL, '', 'utf8mb4_unicode_ci'),
    JSON_ARRAY('checkLowInterviewYield', 'tinyint(1)', 'NO', '0', '', NULL),
    JSON_ARRAY('checkHighClaimLapse', 'tinyint(1)', 'NO', '0', '', NULL),
    JSON_ARRAY('checkLowTimelyReply', 'tinyint(1)', 'NO', '0', '', NULL),
    JSON_ARRAY('checkWeakPitchReadiness', 'tinyint(1)', 'NO', '0', '', NULL),
    JSON_ARRAY('computedAt', 'datetime(3)', 'NO', NULL, '', NULL)
  ), 'indexes', JSON_ARRAY(
    JSON_ARRAY('PRIMARY', 0, JSON_ARRAY('id')),
    JSON_ARRAY('trust_snapshot_person_role_uq', 0, JSON_ARRAY('personId', 'role'))
  ), 'fks', JSON_ARRAY(
    JSON_ARRAY('trust_snapshot_person_fk', 1, 'personId', 'canonicalPeople', 'id')
  ), 'constraints', JSON_ARRAY(
    JSON_ARRAY('PRIMARY', 'PRIMARY KEY'),
    JSON_ARRAY('trust_snapshot_person_role_uq', 'UNIQUE'),
    JSON_ARRAY('trust_snapshot_person_fk', 'FOREIGN KEY'),
    JSON_ARRAY('trust_snapshot_version_ck', 'CHECK'),
    JSON_ARRAY('trust_snapshot_counts_ck', 'CHECK'),
    JSON_ARRAY('trust_snapshot_referrer_ck', 'CHECK'),
    JSON_ARRAY('trust_snapshot_seeker_ck', 'CHECK'),
    JSON_ARRAY('trust_snapshot_ratio_ck', 'CHECK'),
    JSON_ARRAY('trust_snapshot_score_ck', 'CHECK'),
    JSON_ARRAY('trust_snapshot_floor_ck', 'CHECK'),
    JSON_ARRAY('trust_snapshot_flags_ck', 'CHECK')
  ), 'checks', JSON_ARRAY(
    JSON_ARRAY('trust_snapshot_version_ck', '((`scoringVersion` > 0) and (`revision` > 0))'),
    JSON_ARRAY('trust_snapshot_counts_ck', '((`confirmedReferrals` >= 0) and (`corroboratedInterviews` between 0 and `confirmedReferrals`))'),
    JSON_ARRAY('trust_snapshot_referrer_ck', '((`role` <> _utf8mb4\\''referrer\\'') or ((`offersOrHires` is not null) and (`acceptedClaims` is not null) and (`completedClaims` is not null) and (`lapsedClaims` is not null) and (`reviewedTotal` is not null) and (`repliedWithin3Days` is not null) and (`offersOrHires` between 0 and `corroboratedInterviews`) and (`completedClaims` >= 0) and (`lapsedClaims` >= 0) and ((`completedClaims` + `lapsedClaims`) <= `acceptedClaims`) and (`repliedWithin3Days` between 0 and `reviewedTotal`) and (`decidedRequests` is null) and (`waitingRequests` is null) and (`pitchReadinessScore` is null) and (`referralAcceptancePct` is null) and (`checkWeakPitchReadiness` = 0)))'),
    JSON_ARRAY('trust_snapshot_seeker_ck', '((`role` <> _utf8mb4\\''seeker\\'') or ((`decidedRequests` is not null) and (`waitingRequests` is not null) and (`pitchReadinessScore` is not null) and (`confirmedReferrals` <= `decidedRequests`) and (`waitingRequests` >= 0) and (`pitchReadinessScore` between 0 and 3) and (`offersOrHires` is null) and (`acceptedClaims` is null) and (`completedClaims` is null) and (`lapsedClaims` is null) and (`reviewedTotal` is null) and (`repliedWithin3Days` is null) and (`completionRatePct` is null) and (`timelyResponsePct` is null) and (`checkHighClaimLapse` = 0) and (`checkLowTimelyReply` = 0)))'),
    JSON_ARRAY('trust_snapshot_ratio_ck', '(((`interviewYieldPct` is null) or (`interviewYieldPct` between 0 and 100)) and ((`completionRatePct` is null) or (`completionRatePct` between 0 and 100)) and ((`timelyResponsePct` is null) or (`timelyResponsePct` between 0 and 100)) and ((`referralAcceptancePct` is null) or (`referralAcceptancePct` between 0 and 100)) and ((`perInterviewRatio` is null) or ((`corroboratedInterviews` > 0) and (`perInterviewRatio` >= 1))))'),
    JSON_ARRAY('trust_snapshot_score_ck', '(((`band` = _utf8mb4\\''building_record\\'') and (`score` is null)) or ((`band` <> _utf8mb4\\''building_record\\'') and (`score` is not null) and (`score` between 0 and 100)))'),
    JSON_ARRAY('trust_snapshot_floor_ck', '((`band` = _utf8mb4\\''building_record\\'') or ((`role` = _utf8mb4\\''referrer\\'') and (`confirmedReferrals` >= 3)) or ((`role` = _utf8mb4\\''seeker\\'') and (`decidedRequests` is not null) and (`decidedRequests` >= 3)))'),
    JSON_ARRAY('trust_snapshot_flags_ck', '((`checkLowInterviewYield` in (0,1)) and (`checkHighClaimLapse` in (0,1)) and (`checkLowTimelyReply` in (0,1)) and (`checkWeakPitchReadiness` in (0,1)))')
  ))
);

-- Reinitialize on every invocation, including reruns on the same connection.
SET @ts_environment_mismatch = IF(DATABASE() IS NULL OR @@foreign_key_checks <> 1 OR @@unique_checks <> 1, 1, 0);
SELECT COUNT(*) INTO @ts_table_mismatch
FROM JSON_TABLE(@ts_schema, '$[*]' COLUMNS (table_name VARCHAR(64) PATH '$.name')) AS e
JOIN information_schema.TABLES AS t ON t.TABLE_SCHEMA = DATABASE() AND IF(@@lower_case_table_names = 0, BINARY t.TABLE_NAME = BINARY e.table_name, BINARY LOWER(t.TABLE_NAME) = BINARY LOWER(e.table_name))
WHERE t.TABLE_TYPE <> 'BASE TABLE' OR t.ENGINE <> 'InnoDB'
  OR NOT (BINARY t.TABLE_COLLATION <=> BINARY 'utf8mb4_unicode_ci')
  OR COALESCE(t.CREATE_OPTIONS, '') <> '';

WITH expected AS (
  SELECT e.* FROM JSON_TABLE(@ts_schema, '$[*]' COLUMNS (
    table_name VARCHAR(64) PATH '$.name', NESTED PATH '$.columns[*]' COLUMNS (
      ordinal_position FOR ORDINALITY, column_name VARCHAR(64) PATH '$[0]', column_type VARCHAR(512) PATH '$[1]',
      nullable VARCHAR(3) PATH '$[2]', default_value VARCHAR(190) PATH '$[3]', extra VARCHAR(64) PATH '$[4]',
      collation_name VARCHAR(64) PATH '$[5]'
    ))) AS e JOIN information_schema.TABLES AS t ON t.TABLE_SCHEMA = DATABASE() AND IF(@@lower_case_table_names = 0, BINARY t.TABLE_NAME = BINARY e.table_name, BINARY LOWER(t.TABLE_NAME) = BINARY LOWER(e.table_name))
), actual AS (
  SELECT c.* FROM information_schema.COLUMNS AS c
  JOIN JSON_TABLE(@ts_schema, '$[*]' COLUMNS (table_name VARCHAR(64) PATH '$.name')) AS e ON c.TABLE_SCHEMA = DATABASE() AND IF(@@lower_case_table_names = 0, BINARY c.TABLE_NAME = BINARY e.table_name, BINARY LOWER(c.TABLE_NAME) = BINARY LOWER(e.table_name))
)
SELECT (SELECT COUNT(*) FROM expected AS e LEFT JOIN actual AS c
    ON IF(@@lower_case_table_names = 0, BINARY c.TABLE_NAME = BINARY e.table_name, BINARY LOWER(c.TABLE_NAME) = BINARY LOWER(e.table_name)) AND BINARY c.COLUMN_NAME = BINARY e.column_name
    WHERE c.COLUMN_NAME IS NULL OR c.ORDINAL_POSITION <> e.ordinal_position
      OR BINARY c.COLUMN_TYPE <> BINARY e.column_type OR c.IS_NULLABLE <> e.nullable
      OR NOT (BINARY c.COLUMN_DEFAULT <=> BINARY e.default_value) OR BINARY c.EXTRA <> BINARY e.extra
      OR NOT (BINARY c.COLLATION_NAME <=> BINARY e.collation_name)
      OR NOT (BINARY c.CHARACTER_SET_NAME <=> BINARY SUBSTRING_INDEX(e.collation_name, '_', 1))
      OR NOT (c.DATETIME_PRECISION <=> IF(e.column_type = 'datetime(3)', 3, NULL))
      OR NOT (BINARY c.GENERATION_EXPRESSION <=> BINARY ''))
  + (SELECT COUNT(*) FROM actual AS c LEFT JOIN expected AS e
    ON IF(@@lower_case_table_names = 0, BINARY c.TABLE_NAME = BINARY e.table_name, BINARY LOWER(c.TABLE_NAME) = BINARY LOWER(e.table_name)) AND BINARY c.COLUMN_NAME = BINARY e.column_name
    WHERE e.column_name IS NULL)
INTO @ts_column_mismatch;

WITH expected AS (
  SELECT e.* FROM JSON_TABLE(@ts_schema, '$[*]' COLUMNS (
    table_name VARCHAR(64) PATH '$.name', NESTED PATH '$.indexes[*]' COLUMNS (
      index_name VARCHAR(64) PATH '$[0]', non_unique INT PATH '$[1]',
      NESTED PATH '$[2][*]' COLUMNS (seq_in_index FOR ORDINALITY, column_name VARCHAR(64) PATH '$')
    ))) AS e JOIN information_schema.TABLES AS t ON t.TABLE_SCHEMA = DATABASE() AND IF(@@lower_case_table_names = 0, BINARY t.TABLE_NAME = BINARY e.table_name, BINARY LOWER(t.TABLE_NAME) = BINARY LOWER(e.table_name))
), actual AS (
  SELECT s.* FROM information_schema.STATISTICS AS s
  JOIN JSON_TABLE(@ts_schema, '$[*]' COLUMNS (table_name VARCHAR(64) PATH '$.name')) AS e ON s.TABLE_SCHEMA = DATABASE() AND IF(@@lower_case_table_names = 0, BINARY s.TABLE_NAME = BINARY e.table_name, BINARY LOWER(s.TABLE_NAME) = BINARY LOWER(e.table_name))
)
SELECT (SELECT COUNT(*) FROM expected AS e LEFT JOIN actual AS s
    ON IF(@@lower_case_table_names = 0, BINARY s.TABLE_NAME = BINARY e.table_name, BINARY LOWER(s.TABLE_NAME) = BINARY LOWER(e.table_name)) AND BINARY s.INDEX_NAME = BINARY e.index_name AND s.SEQ_IN_INDEX = e.seq_in_index
    WHERE s.INDEX_NAME IS NULL OR NOT (BINARY s.COLUMN_NAME <=> BINARY e.column_name)
      OR s.NON_UNIQUE <> e.non_unique OR s.INDEX_TYPE <> 'BTREE' OR NOT (s.COLLATION <=> 'A')
      OR s.SUB_PART IS NOT NULL OR s.IS_VISIBLE <> 'YES' OR s.EXPRESSION IS NOT NULL)
  + (SELECT COUNT(*) FROM actual AS s LEFT JOIN expected AS e
    ON IF(@@lower_case_table_names = 0, BINARY s.TABLE_NAME = BINARY e.table_name, BINARY LOWER(s.TABLE_NAME) = BINARY LOWER(e.table_name)) AND BINARY s.INDEX_NAME = BINARY e.index_name AND s.SEQ_IN_INDEX = e.seq_in_index
    WHERE e.index_name IS NULL)
INTO @ts_index_mismatch;

WITH expected AS (
  SELECT e.* FROM JSON_TABLE(@ts_schema, '$[*]' COLUMNS (
    table_name VARCHAR(64) PATH '$.name', NESTED PATH '$.fks[*]' COLUMNS (
      constraint_name VARCHAR(64) PATH '$[0]', ordinal_position INT PATH '$[1]', column_name VARCHAR(64) PATH '$[2]',
      referenced_table VARCHAR(64) PATH '$[3]', referenced_column VARCHAR(64) PATH '$[4]'
    ))) AS e JOIN information_schema.TABLES AS t ON t.TABLE_SCHEMA = DATABASE() AND IF(@@lower_case_table_names = 0, BINARY t.TABLE_NAME = BINARY e.table_name, BINARY LOWER(t.TABLE_NAME) = BINARY LOWER(e.table_name))
  WHERE e.constraint_name IS NOT NULL
), actual AS (
  SELECT k.*, r.UPDATE_RULE, r.DELETE_RULE, r.MATCH_OPTION, r.UNIQUE_CONSTRAINT_SCHEMA, r.UNIQUE_CONSTRAINT_NAME
  FROM information_schema.KEY_COLUMN_USAGE AS k
  JOIN information_schema.REFERENTIAL_CONSTRAINTS AS r ON r.CONSTRAINT_SCHEMA = k.CONSTRAINT_SCHEMA
    AND r.TABLE_NAME = k.TABLE_NAME AND r.CONSTRAINT_NAME = k.CONSTRAINT_NAME
  JOIN JSON_TABLE(@ts_schema, '$[*]' COLUMNS (table_name VARCHAR(64) PATH '$.name')) AS e ON k.TABLE_SCHEMA = DATABASE() AND IF(@@lower_case_table_names = 0, BINARY k.TABLE_NAME = BINARY e.table_name, BINARY LOWER(k.TABLE_NAME) = BINARY LOWER(e.table_name))
)
SELECT (SELECT COUNT(*) FROM expected AS e LEFT JOIN actual AS k
    ON IF(@@lower_case_table_names = 0, BINARY k.TABLE_NAME = BINARY e.table_name, BINARY LOWER(k.TABLE_NAME) = BINARY LOWER(e.table_name)) AND BINARY k.CONSTRAINT_NAME = BINARY e.constraint_name AND k.ORDINAL_POSITION = e.ordinal_position
    WHERE k.CONSTRAINT_NAME IS NULL OR BINARY k.COLUMN_NAME <> BINARY e.column_name
      OR NOT (IF(@@lower_case_table_names = 0, BINARY k.REFERENCED_TABLE_NAME = BINARY e.referenced_table, BINARY LOWER(k.REFERENCED_TABLE_NAME) = BINARY LOWER(e.referenced_table)))
      OR BINARY k.REFERENCED_COLUMN_NAME <> BINARY e.referenced_column
      OR BINARY k.REFERENCED_TABLE_SCHEMA <> BINARY DATABASE()
      OR BINARY k.UNIQUE_CONSTRAINT_SCHEMA <> BINARY DATABASE()
      OR BINARY k.UNIQUE_CONSTRAINT_NAME <> BINARY 'PRIMARY'
      OR k.POSITION_IN_UNIQUE_CONSTRAINT <> e.ordinal_position
      OR k.UPDATE_RULE <> 'NO ACTION' OR k.DELETE_RULE <> 'CASCADE' OR k.MATCH_OPTION <> 'NONE')
  + (SELECT COUNT(*) FROM actual AS k LEFT JOIN expected AS e
    ON IF(@@lower_case_table_names = 0, BINARY k.TABLE_NAME = BINARY e.table_name, BINARY LOWER(k.TABLE_NAME) = BINARY LOWER(e.table_name)) AND BINARY k.CONSTRAINT_NAME = BINARY e.constraint_name AND k.ORDINAL_POSITION = e.ordinal_position
    WHERE e.constraint_name IS NULL)
INTO @ts_fk_mismatch;

WITH expected AS (
  SELECT e.* FROM JSON_TABLE(@ts_schema, '$[*]' COLUMNS (
    table_name VARCHAR(64) PATH '$.name', NESTED PATH '$.constraints[*]' COLUMNS (
      constraint_name VARCHAR(64) PATH '$[0]', constraint_type VARCHAR(64) PATH '$[1]'
    ))) AS e JOIN information_schema.TABLES AS t ON t.TABLE_SCHEMA = DATABASE() AND IF(@@lower_case_table_names = 0, BINARY t.TABLE_NAME = BINARY e.table_name, BINARY LOWER(t.TABLE_NAME) = BINARY LOWER(e.table_name))
), actual AS (
  SELECT c.* FROM information_schema.TABLE_CONSTRAINTS AS c
  JOIN JSON_TABLE(@ts_schema, '$[*]' COLUMNS (table_name VARCHAR(64) PATH '$.name')) AS e ON c.TABLE_SCHEMA = DATABASE() AND IF(@@lower_case_table_names = 0, BINARY c.TABLE_NAME = BINARY e.table_name, BINARY LOWER(c.TABLE_NAME) = BINARY LOWER(e.table_name))
)
SELECT (SELECT COUNT(*) FROM expected AS e LEFT JOIN actual AS c
    ON IF(@@lower_case_table_names = 0, BINARY c.TABLE_NAME = BINARY e.table_name, BINARY LOWER(c.TABLE_NAME) = BINARY LOWER(e.table_name)) AND BINARY c.CONSTRAINT_NAME = BINARY e.constraint_name
    WHERE c.CONSTRAINT_NAME IS NULL OR BINARY c.CONSTRAINT_TYPE <> BINARY e.constraint_type OR c.ENFORCED <> 'YES')
  + (SELECT COUNT(*) FROM actual AS c LEFT JOIN expected AS e
    ON IF(@@lower_case_table_names = 0, BINARY c.TABLE_NAME = BINARY e.table_name, BINARY LOWER(c.TABLE_NAME) = BINARY LOWER(e.table_name)) AND BINARY c.CONSTRAINT_NAME = BINARY e.constraint_name
    WHERE e.constraint_name IS NULL)
INTO @ts_constraint_mismatch;

-- Compare MySQL 8 canonical CHECK text byte for byte. Literals, identifier
-- case, operators and grouping remain meaningful; never regex-normalize SQL.
-- A server-version representation difference refuses for explicit review.
WITH expected AS (
  SELECT e.* FROM JSON_TABLE(@ts_schema, '$[*]' COLUMNS (
    table_name VARCHAR(64) PATH '$.name', NESTED PATH '$.checks[*]' COLUMNS (
      constraint_name VARCHAR(64) PATH '$[0]', expression_text VARCHAR(8192) PATH '$[1]'
    ))) AS e JOIN information_schema.TABLES AS t ON t.TABLE_SCHEMA = DATABASE() AND IF(@@lower_case_table_names = 0, BINARY t.TABLE_NAME = BINARY e.table_name, BINARY LOWER(t.TABLE_NAME) = BINARY LOWER(e.table_name))
)
SELECT COUNT(*) INTO @ts_check_definition_mismatch
FROM expected AS e LEFT JOIN information_schema.CHECK_CONSTRAINTS AS c
  ON c.CONSTRAINT_SCHEMA = DATABASE() AND BINARY c.CONSTRAINT_NAME = BINARY e.constraint_name
WHERE c.CONSTRAINT_NAME IS NULL OR BINARY c.CHECK_CLAUSE <> BINARY e.expression_text;

-- Additional table-level behavior is not part of the frozen storage contract.
SELECT COUNT(*) INTO @ts_trigger_mismatch
FROM information_schema.TRIGGERS AS t
JOIN JSON_TABLE(@ts_schema, '$[*]' COLUMNS (table_name VARCHAR(64) PATH '$.name')) AS e
  ON t.EVENT_OBJECT_SCHEMA = DATABASE() AND IF(@@lower_case_table_names = 0,
    BINARY t.EVENT_OBJECT_TABLE = BINARY e.table_name,
    BINARY LOWER(t.EVENT_OBJECT_TABLE) = BINARY LOWER(e.table_name));

SELECT COUNT(*) INTO @ts_partition_mismatch
FROM information_schema.PARTITIONS AS p
JOIN JSON_TABLE(@ts_schema, '$[*]' COLUMNS (table_name VARCHAR(64) PATH '$.name')) AS e
  ON p.TABLE_SCHEMA = DATABASE() AND IF(@@lower_case_table_names = 0,
    BINARY p.TABLE_NAME = BINARY e.table_name, BINARY LOWER(p.TABLE_NAME) = BINARY LOWER(e.table_name))
WHERE p.PARTITION_NAME IS NOT NULL OR p.SUBPARTITION_NAME IS NOT NULL;

-- Refuse every existing-target incompatibility before the CREATE.
SET @ts_ddl = IF(COALESCE(@ts_environment_mismatch + @ts_table_mismatch + @ts_column_mismatch
  + @ts_index_mismatch + @ts_fk_mismatch + @ts_constraint_mismatch + @ts_check_definition_mismatch
  + @ts_trigger_mismatch + @ts_partition_mismatch, 1) = 0,
  'SELECT 1', 'SELECT JSON_EXTRACT(''trustScoreSnapshots schema incompatible with TRUST-scoring-migration 0146'', ''$'')');
PREPARE ts_stmt FROM @ts_ddl;
EXECUTE ts_stmt;
DEALLOCATE PREPARE ts_stmt;

CREATE TABLE IF NOT EXISTS trustScoreSnapshots (
  id INT NOT NULL AUTO_INCREMENT,
  personId INT NOT NULL,
  role ENUM('referrer','seeker') NOT NULL,
  scoringVersion INT NOT NULL,
  revision INT NOT NULL,
  confirmedReferrals INT NOT NULL,
  corroboratedInterviews INT NOT NULL,
  offersOrHires INT NULL,
  acceptedClaims INT NULL,
  completedClaims INT NULL,
  lapsedClaims INT NULL,
  reviewedTotal INT NULL,
  repliedWithin3Days INT NULL,
  decidedRequests INT NULL,
  waitingRequests INT NULL,
  pitchReadinessScore TINYINT NULL,
  interviewYieldPct TINYINT NULL,
  perInterviewRatio DECIMAL(8,1) NULL,
  completionRatePct TINYINT NULL,
  timelyResponsePct TINYINT NULL,
  referralAcceptancePct TINYINT NULL,
  score TINYINT NULL,
  band ENUM('building_record','needs_check','establishing','strong_signal','standout') NOT NULL,
  checkLowInterviewYield TINYINT(1) NOT NULL DEFAULT 0,
  checkHighClaimLapse TINYINT(1) NOT NULL DEFAULT 0,
  checkLowTimelyReply TINYINT(1) NOT NULL DEFAULT 0,
  checkWeakPitchReadiness TINYINT(1) NOT NULL DEFAULT 0,
  computedAt DATETIME(3) NOT NULL,
  PRIMARY KEY (id),
  UNIQUE KEY trust_snapshot_person_role_uq (personId, role),
  CONSTRAINT trust_snapshot_person_fk FOREIGN KEY (personId)
    REFERENCES canonicalPeople (id) ON DELETE CASCADE,
  CONSTRAINT trust_snapshot_version_ck CHECK (scoringVersion > 0 AND revision > 0) ENFORCED,
  CONSTRAINT trust_snapshot_counts_ck CHECK (
    confirmedReferrals >= 0 AND corroboratedInterviews BETWEEN 0 AND confirmedReferrals
  ) ENFORCED,
  CONSTRAINT trust_snapshot_referrer_ck CHECK (
    role <> _utf8mb4'referrer' OR (
      offersOrHires IS NOT NULL AND acceptedClaims IS NOT NULL AND completedClaims IS NOT NULL
      AND lapsedClaims IS NOT NULL AND reviewedTotal IS NOT NULL AND repliedWithin3Days IS NOT NULL
      AND offersOrHires BETWEEN 0 AND corroboratedInterviews
      AND completedClaims >= 0 AND lapsedClaims >= 0 AND completedClaims + lapsedClaims <= acceptedClaims
      AND repliedWithin3Days BETWEEN 0 AND reviewedTotal
      AND decidedRequests IS NULL AND waitingRequests IS NULL AND pitchReadinessScore IS NULL
      AND referralAcceptancePct IS NULL AND checkWeakPitchReadiness = 0
    )
  ) ENFORCED,
  CONSTRAINT trust_snapshot_seeker_ck CHECK (
    role <> _utf8mb4'seeker' OR (
      decidedRequests IS NOT NULL AND waitingRequests IS NOT NULL AND pitchReadinessScore IS NOT NULL
      AND confirmedReferrals <= decidedRequests AND waitingRequests >= 0
      AND pitchReadinessScore BETWEEN 0 AND 3
      AND offersOrHires IS NULL AND acceptedClaims IS NULL AND completedClaims IS NULL AND lapsedClaims IS NULL
      AND reviewedTotal IS NULL AND repliedWithin3Days IS NULL AND completionRatePct IS NULL AND timelyResponsePct IS NULL
      AND checkHighClaimLapse = 0 AND checkLowTimelyReply = 0
    )
  ) ENFORCED,
  CONSTRAINT trust_snapshot_ratio_ck CHECK (
    (interviewYieldPct IS NULL OR interviewYieldPct BETWEEN 0 AND 100)
    AND (completionRatePct IS NULL OR completionRatePct BETWEEN 0 AND 100)
    AND (timelyResponsePct IS NULL OR timelyResponsePct BETWEEN 0 AND 100)
    AND (referralAcceptancePct IS NULL OR referralAcceptancePct BETWEEN 0 AND 100)
    AND (perInterviewRatio IS NULL OR (corroboratedInterviews > 0 AND perInterviewRatio >= 1))
  ) ENFORCED,
  CONSTRAINT trust_snapshot_score_ck CHECK (
    (band = _utf8mb4'building_record' AND score IS NULL)
    OR (band <> _utf8mb4'building_record' AND score IS NOT NULL AND score BETWEEN 0 AND 100)
  ) ENFORCED,
  CONSTRAINT trust_snapshot_floor_ck CHECK (
    band = _utf8mb4'building_record'
    OR (role = _utf8mb4'referrer' AND confirmedReferrals >= 3)
    OR (role = _utf8mb4'seeker' AND decidedRequests IS NOT NULL AND decidedRequests >= 3)
  ) ENFORCED,
  CONSTRAINT trust_snapshot_flags_ck CHECK (
    checkLowInterviewYield IN (0,1) AND checkHighClaimLapse IN (0,1)
    AND checkLowTimelyReply IN (0,1) AND checkWeakPitchReadiness IN (0,1)
  ) ENFORCED
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
