-- 0160: SHARE-publication-migration (D-507, §3.1.3). Additive publication receipt table only.
-- REQUEST_SHARING_ENABLED stays off; 0134_request_sharing.sql and its exact-column check stay untouched.
-- No backfill, share text, URL, token, request, identity, money or notification writes.
-- requestSharePublications binds one share link to the company id and publication digest the
-- owner previewed. Written only in create's transaction with its link; revoke/expiry never touch it.
-- companyId has no FK to companies so a future company delete keeps its schema-defined domain
-- cascade instead of being refused; the stored id is compared with the current chain on reads.
--
-- Inspect the complete definition before any CREATE. Incompatible installs fail via invalid JSON
-- (a read-only error), never an ALTER or silent IF NOT EXISTS.

SET @share_publication_exists = (SELECT COUNT(*) FROM information_schema.TABLES
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'requestSharePublications');

SET @share_publication_valid = (
  (SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME = 'requestSharePublications' AND TABLE_TYPE = 'BASE TABLE' AND ENGINE = 'InnoDB') = 1
  AND (SELECT GROUP_CONCAT(CONCAT_WS('|', COLUMN_NAME, COLUMN_TYPE, IS_NULLABLE,
      COALESCE(COLUMN_DEFAULT, '<null>'), EXTRA,
      CASE WHEN COLUMN_NAME IN ('publicationDigest')
        THEN COALESCE(COLLATION_NAME, '') ELSE '' END)
      ORDER BY ORDINAL_POSITION SEPARATOR ';') FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'requestSharePublications')
    = BINARY 'linkId|int unsigned|NO|<null>||;companyId|int|NO|<null>||;publicationDigest|char(64)|NO|<null>||ascii_bin;createdAt|datetime(3)|NO|<null>||'
  AND (SELECT COUNT(*) FROM information_schema.TABLE_CONSTRAINTS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'requestSharePublications') = 4
  AND (SELECT GROUP_CONCAT(CONCAT(INDEX_NAME, ':', SEQ_IN_INDEX, ':', COLUMN_NAME, ':', NON_UNIQUE)
      ORDER BY INDEX_NAME, SEQ_IN_INDEX SEPARATOR ';') FROM information_schema.STATISTICS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'requestSharePublications')
    = BINARY 'PRIMARY:1:linkId:0'
  AND (SELECT COUNT(*) FROM information_schema.STATISTICS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'requestSharePublications'
      AND INDEX_TYPE = 'BTREE' AND SUB_PART IS NULL AND EXPRESSION IS NULL
      AND COLLATION = 'A' AND IS_VISIBLE = 'YES') = 1
  AND (SELECT GROUP_CONCAT(CONCAT(k.CONSTRAINT_NAME, ':', k.COLUMN_NAME, ':',
      k.REFERENCED_TABLE_NAME, ':', k.REFERENCED_COLUMN_NAME, ':', r.UPDATE_RULE, ':', r.DELETE_RULE)
      ORDER BY k.CONSTRAINT_NAME, k.ORDINAL_POSITION SEPARATOR ';')
    FROM information_schema.KEY_COLUMN_USAGE k JOIN information_schema.REFERENTIAL_CONSTRAINTS r
      ON r.CONSTRAINT_SCHEMA = k.CONSTRAINT_SCHEMA AND r.CONSTRAINT_NAME = k.CONSTRAINT_NAME
      AND r.TABLE_NAME = k.TABLE_NAME
    WHERE k.TABLE_SCHEMA = DATABASE() AND k.TABLE_NAME = 'requestSharePublications'
      AND k.REFERENCED_TABLE_SCHEMA = DATABASE())
    = BINARY 'requestSharePublications_link_fk:linkId:requestShareLinks:id:RESTRICT:RESTRICT'
  AND (SELECT GROUP_CONCAT(CONCAT(t.CONSTRAINT_NAME, ':',
      REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(c.CHECK_CLAUSE, CHAR(92), ''), '`', ''), ' ', ''), '_utf8mb4', ''), '_ascii', ''))
      ORDER BY t.CONSTRAINT_NAME SEPARATOR ';')
    FROM information_schema.TABLE_CONSTRAINTS t JOIN information_schema.CHECK_CONSTRAINTS c
      ON c.CONSTRAINT_SCHEMA = t.CONSTRAINT_SCHEMA AND c.CONSTRAINT_NAME = t.CONSTRAINT_NAME
    WHERE t.TABLE_SCHEMA = DATABASE() AND t.TABLE_NAME = 'requestSharePublications' AND t.ENFORCED = 'YES')
    = BINARY 'requestSharePublications_digest_ck:(char_length(publicationDigest)=64);requestSharePublications_ids_ck:(companyId>0)'
);

-- COALESCE treats absent/partial metadata as incompatible, never as permission.
SET @share_publication_ddl = IF(@share_publication_exists = 0 OR COALESCE(@share_publication_valid, 0) = 1,
  'SELECT 1', 'SELECT JSON_EXTRACT(''requestSharePublications incompatible with SHARE-publication-migration'', ''$'')');
PREPARE share_publication_stmt FROM @share_publication_ddl; EXECUTE share_publication_stmt; DEALLOCATE PREPARE share_publication_stmt;

CREATE TABLE IF NOT EXISTS requestSharePublications (
  linkId INT UNSIGNED NOT NULL,
  companyId INT NOT NULL,
  publicationDigest CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  createdAt DATETIME(3) NOT NULL,
  PRIMARY KEY (linkId),
  CONSTRAINT requestSharePublications_link_fk FOREIGN KEY (linkId)
    REFERENCES requestShareLinks (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT requestSharePublications_ids_ck CHECK (companyId > 0),
  CONSTRAINT requestSharePublications_digest_ck CHECK (CHAR_LENGTH(publicationDigest) = 64)
) ENGINE=InnoDB;
