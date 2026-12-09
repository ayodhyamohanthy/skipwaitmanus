// RSEARCH-migration's immutable SQL source. No runtime import or activation.
const ascii = size => `VARCHAR(${size + 1}) CHARACTER SET ascii COLLATE ascii_bin`;
const uuid = column => `CHAR_LENGTH(${column}) = 36 AND REGEXP_LIKE(${column}, '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}$', 'c')`;
const digest = column => `CHAR_LENGTH(${column}) = 64 AND REGEXP_LIKE(${column}, '^[a-f0-9]{64}$', 'c')`;
const fk = (name, columns, table, target = "id") => `CONSTRAINT ${name} FOREIGN KEY (${columns}) REFERENCES ${table} (${target}) ON DELETE RESTRICT ON UPDATE RESTRICT`;
const ck = (name, body) => `CONSTRAINT ${name} CHECK (${body}) ENFORCED`;
const fact = max => ({ type: "string", minLength: 1, maxLength: max });
const nullable = schema => ({ anyOf: [schema, { type: "null" }] });
const object = properties => ({ type: "object", additionalProperties: false, required: Object.keys(properties), properties });
const list = (maxItems, size) => ({ type: "array", maxItems, uniqueItems: true, items: fact(size) });
const profile = object({
  role: fact(300), jobFunction: nullable({ enum: ["Engineering", "Product", "Design", "Data", "Marketing", "Operations", "Sales", "Finance", "HR", "Other"] }),
  levelBand: nullable({ enum: ["early", "mid", "senior", "executive"] }),
  yearsExperience: nullable({ type: "number", minimum: 0, maximum: 80 }), skills: list(30, 80),
  location: nullable({ oneOf: [object({ kind: { enum: ["remote"] } }), object({ kind: { enum: ["place"] }, label: fact(120) })] }),
  openTo: list(10, 300), pitch: nullable(fact(600)), noticePeriodDays: nullable({ type: "integer", minimum: 0, maximum: 365 }),
});
const job = { oneOf: [object({ kind: { enum: ["catalog"] }, catalogJobId: { type: "integer", minimum: 1, maximum: 2147483647 } }), object({ kind: { enum: ["link"] }, url: { ...fact(2048), pattern: "^https://" } })] };
const schemaLiteral = value => JSON.stringify(value).replaceAll("'", "''");
const table = (name, columns, keys) => ({ name, ddl: `CREATE TABLE IF NOT EXISTS ${name} (\n  ${[...columns, ...keys].join(",\n  ")}\n) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;` });

export const REFERRER_SEARCH_MIGRATION = "0143_referrer_candidate_search.sql";
export const REFERRER_SEARCH_TABLES = [
  table("referrerSearchConsents", [
    "id INT NOT NULL AUTO_INCREMENT", "canonicalPersonId INT NOT NULL", "actorUserId INT NOT NULL",
    `operationId ${ascii(36)} NOT NULL`, `payloadDigest ${ascii(64)} NOT NULL`,
    "policyVersion VARCHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL", "consent TINYINT UNSIGNED NOT NULL",
    "profileJson JSON NULL", "createdAt DATETIME(3) NOT NULL",
  ], [
    "PRIMARY KEY (id)", "UNIQUE KEY rsearch_consent_owner_uq (id,canonicalPersonId)",
    "UNIQUE KEY rsearch_consent_operation_uq (canonicalPersonId,operationId)", "KEY rsearch_consent_person_idx (canonicalPersonId,id)", "KEY rsearch_consent_actor_idx (actorUserId)",
    fk("rsearch_consent_person_fk", "canonicalPersonId", "canonicalPeople"), fk("rsearch_consent_actor_fk", "actorUserId", "users"),
    ck("rsearch_consent_values_ck", "canonicalPersonId > 0 AND actorUserId > 0 AND consent IN (0,1) AND policyVersion = 'referrer-search-v1'"),
    ck("rsearch_consent_operation_ck", uuid("operationId")), ck("rsearch_consent_digest_ck", digest("payloadDigest")),
    ck("rsearch_consent_profile_ck", `(consent = 0 AND profileJson IS NULL) OR (consent = 1 AND profileJson IS NOT NULL AND JSON_SCHEMA_VALID('${schemaLiteral(profile)}', profileJson))`),
  ]),
  table("referrerSearchExclusions", ["consentId INT NOT NULL", "companyId INT NOT NULL"], [
    "PRIMARY KEY (consentId,companyId)", "KEY rsearch_exclusion_company_idx (companyId)",
    fk("rsearch_exclusion_consent_fk", "consentId", "referrerSearchConsents"), fk("rsearch_exclusion_company_fk", "companyId", "companies"),
  ]),
  table("referrerSearchCardGrants", [
    `cardRef ${ascii(36)} NOT NULL`, "consentId INT NOT NULL", "seekerPersonId INT NOT NULL", "referrerPersonId INT NOT NULL", "companyId INT NOT NULL", "createdAt DATETIME(3) NOT NULL", "expiresAt DATETIME(3) NOT NULL",
  ], [
    "PRIMARY KEY (cardRef)", "UNIQUE KEY rsearch_card_binding_uq (cardRef,seekerPersonId,referrerPersonId,companyId)",
    "KEY rsearch_card_consent_idx (consentId,seekerPersonId)", "KEY rsearch_card_referrer_idx (referrerPersonId,expiresAt)", "KEY rsearch_card_company_idx (companyId)",
    fk("rsearch_card_consent_fk", "consentId,seekerPersonId", "referrerSearchConsents", "id,canonicalPersonId"), fk("rsearch_card_referrer_fk", "referrerPersonId", "canonicalPeople"), fk("rsearch_card_company_fk", "companyId", "companies"),
    ck("rsearch_card_ref_ck", uuid("cardRef")), ck("rsearch_card_pair_ck", "seekerPersonId > 0 AND referrerPersonId > 0 AND seekerPersonId <> referrerPersonId AND companyId > 0"),
    ck("rsearch_card_time_ck", "expiresAt > createdAt AND expiresAt <= createdAt + INTERVAL 1 HOUR"),
  ]),
  table("referrerSearchDailyCounts", ["referrerPersonId INT NOT NULL", "dayUtc DATE NOT NULL", "sentCount TINYINT UNSIGNED NOT NULL"], [
    "PRIMARY KEY (referrerPersonId,dayUtc)", fk("rsearch_daily_person_fk", "referrerPersonId", "canonicalPeople"), ck("rsearch_daily_count_ck", "sentCount <= 5 AND referrerPersonId > 0"),
  ]),
];


REFERRER_SEARCH_TABLES.push(table("referrerSearchInterests", [
  `interestRef ${ascii(36)} NOT NULL`, `cardRef ${ascii(36)} NOT NULL`, "seekerPersonId INT NOT NULL", "referrerPersonId INT NOT NULL", "companyId INT NOT NULL",
  `operationId ${ascii(36)} NOT NULL`, `payloadDigest ${ascii(64)} NOT NULL`, "jobJson JSON NOT NULL", "role VARCHAR(300) NOT NULL", "note VARCHAR(300) NOT NULL",
  "state ENUM('sent','accepted','declined','expired','withdrawn') CHARACTER SET ascii COLLATE ascii_bin NOT NULL",
  "createdAt DATETIME(3) NOT NULL", "expiresAt DATETIME(3) NOT NULL", "closedAt DATETIME(3) NULL", "referralRequestId INT NULL",
  `decisionOperationId ${ascii(36)} NULL`, `decisionDigest ${ascii(64)} NULL`, `withdrawOperationId ${ascii(36)} NULL`, `withdrawDigest ${ascii(64)} NULL`,
  "liveSeekerPersonId INT GENERATED ALWAYS AS (CASE WHEN state = 'sent' THEN seekerPersonId ELSE NULL END) STORED",
], [
  "PRIMARY KEY (interestRef)", "UNIQUE KEY rsearch_interest_operation_uq (referrerPersonId,operationId)", "UNIQUE KEY rsearch_interest_live_pair_uq (referrerPersonId,liveSeekerPersonId)", "UNIQUE KEY rsearch_interest_request_uq (referralRequestId)",
  "KEY rsearch_interest_card_idx (cardRef,seekerPersonId,referrerPersonId,companyId)", "KEY rsearch_interest_seeker_idx (seekerPersonId,state,createdAt)", "KEY rsearch_interest_company_idx (companyId)", "KEY rsearch_interest_quiet_idx (referrerPersonId,seekerPersonId,state,closedAt)", "KEY rsearch_interest_expiry_idx (state,expiresAt)",
  fk("rsearch_interest_card_fk", "cardRef,seekerPersonId,referrerPersonId,companyId", "referrerSearchCardGrants", "cardRef,seekerPersonId,referrerPersonId,companyId"), fk("rsearch_interest_seeker_fk", "seekerPersonId", "canonicalPeople"), fk("rsearch_interest_referrer_fk", "referrerPersonId", "canonicalPeople"), fk("rsearch_interest_company_fk", "companyId", "companies"), fk("rsearch_interest_request_fk", "referralRequestId", "referralRequests"),
  ck("rsearch_interest_refs_ck", `${uuid("interestRef")} AND ${uuid("cardRef")} AND ${uuid("operationId")}`), ck("rsearch_interest_digest_ck", digest("payloadDigest")),
  ck("rsearch_interest_job_ck", `JSON_SCHEMA_VALID('${schemaLiteral(job)}',jobJson)`),
  ck("rsearch_interest_text_ck", "CHAR_LENGTH(TRIM(role)) > 0 AND CHAR_LENGTH(TRIM(note)) > 0"),
  ck("rsearch_interest_state_ck", "(state = 'sent' AND closedAt IS NULL AND referralRequestId IS NULL) OR (state = 'accepted' AND closedAt IS NOT NULL AND referralRequestId IS NOT NULL) OR (state IN ('declined','expired','withdrawn') AND closedAt IS NOT NULL AND referralRequestId IS NULL)"),
  ck("rsearch_interest_time_ck", "expiresAt = createdAt + INTERVAL 7 DAY AND (closedAt IS NULL OR (closedAt >= createdAt AND ((state = 'expired' AND closedAt >= expiresAt) OR (state <> 'expired' AND closedAt < expiresAt))))"),
  ck("rsearch_interest_decision_ck", `(state IN ('accepted','declined') AND decisionOperationId IS NOT NULL AND decisionDigest IS NOT NULL AND ${uuid("decisionOperationId")} AND ${digest("decisionDigest")}) OR (state NOT IN ('accepted','declined') AND decisionOperationId IS NULL AND decisionDigest IS NULL)`),
  ck("rsearch_interest_withdraw_ck", `(state = 'withdrawn' AND withdrawOperationId IS NOT NULL AND withdrawDigest IS NOT NULL AND ${uuid("withdrawOperationId")} AND ${digest("withdrawDigest")}) OR (state <> 'withdrawn' AND withdrawOperationId IS NULL AND withdrawDigest IS NULL)`),
]));
