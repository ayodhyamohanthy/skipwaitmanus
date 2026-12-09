-- 0143: RSEARCH-migration, D-460/D-475. Five empty additive tables.
-- Generated from scripts/referrerSearchMigration.mjs and its exact metadata guard.
-- No seed/backfill, identity, business, money, notification or switch changes.
-- Application-sampled UTC DATETIME(3). Rollback retains receipts; feature stays off.
-- Regenerate with local MySQL before first publication; applied SQL is immutable.

SET @rs_names = CAST('["referrerSearchConsents","referrerSearchExclusions","referrerSearchCardGrants","referrerSearchDailyCounts","referrerSearchInterests"]' AS JSON);
SET @rs_schema = JSON_ARRAY(
  CAST('{"table":"referrerSearchCardGrants","kind":"check","key":"rsearch_card_pair_ck","payload":["((`seekerPersonId` > 0) and (`referrerPersonId` > 0) and (`seekerPersonId` <> `referrerPersonId`) and (`companyId` > 0))"]}' AS JSON),
  CAST('{"table":"referrerSearchCardGrants","kind":"check","key":"rsearch_card_ref_ck","payload":["((char_length(`cardRef`) = 36) and regexp_like(`cardRef`,_utf8mb4\\\\''^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}$\\\\'',_utf8mb4\\\\''c\\\\''))"]}' AS JSON),
  CAST('{"table":"referrerSearchCardGrants","kind":"check","key":"rsearch_card_time_ck","payload":["((`expiresAt` > `createdAt`) and (`expiresAt` <= (`createdAt` + interval 1 hour)))"]}' AS JSON),
  CAST('{"table":"referrerSearchCardGrants","kind":"column","key":"cardRef","payload":[1,"varchar(37)","NO",null,"","ascii","ascii_bin",null,""]}' AS JSON),
  CAST('{"table":"referrerSearchCardGrants","kind":"column","key":"companyId","payload":[5,"int","NO",null,"",null,null,null,""]}' AS JSON),
  CAST('{"table":"referrerSearchCardGrants","kind":"column","key":"consentId","payload":[2,"int","NO",null,"",null,null,null,""]}' AS JSON),
  CAST('{"table":"referrerSearchCardGrants","kind":"column","key":"createdAt","payload":[6,"datetime(3)","NO",null,"",null,null,3,""]}' AS JSON),
  CAST('{"table":"referrerSearchCardGrants","kind":"column","key":"expiresAt","payload":[7,"datetime(3)","NO",null,"",null,null,3,""]}' AS JSON),
  CAST('{"table":"referrerSearchCardGrants","kind":"column","key":"referrerPersonId","payload":[4,"int","NO",null,"",null,null,null,""]}' AS JSON),
  CAST('{"table":"referrerSearchCardGrants","kind":"column","key":"seekerPersonId","payload":[3,"int","NO",null,"",null,null,null,""]}' AS JSON),
  CAST('{"table":"referrerSearchCardGrants","kind":"constraint","key":"PRIMARY","payload":["PRIMARY KEY","YES"]}' AS JSON),
  CAST('{"table":"referrerSearchCardGrants","kind":"constraint","key":"rsearch_card_binding_uq","payload":["UNIQUE","YES"]}' AS JSON),
  CAST('{"table":"referrerSearchCardGrants","kind":"constraint","key":"rsearch_card_company_fk","payload":["FOREIGN KEY","YES"]}' AS JSON),
  CAST('{"table":"referrerSearchCardGrants","kind":"constraint","key":"rsearch_card_consent_fk","payload":["FOREIGN KEY","YES"]}' AS JSON),
  CAST('{"table":"referrerSearchCardGrants","kind":"constraint","key":"rsearch_card_pair_ck","payload":["CHECK","YES"]}' AS JSON),
  CAST('{"table":"referrerSearchCardGrants","kind":"constraint","key":"rsearch_card_ref_ck","payload":["CHECK","YES"]}' AS JSON),
  CAST('{"table":"referrerSearchCardGrants","kind":"constraint","key":"rsearch_card_referrer_fk","payload":["FOREIGN KEY","YES"]}' AS JSON),
  CAST('{"table":"referrerSearchCardGrants","kind":"constraint","key":"rsearch_card_time_ck","payload":["CHECK","YES"]}' AS JSON),
  CAST('{"table":"referrerSearchCardGrants","kind":"fk","key":"rsearch_card_company_fk:1","payload":["companyId","companies","id",1,1,"RESTRICT","RESTRICT","NONE",1,"PRIMARY"]}' AS JSON),
  CAST('{"table":"referrerSearchCardGrants","kind":"fk","key":"rsearch_card_consent_fk:1","payload":["consentId","referrerSearchConsents","id",1,1,"RESTRICT","RESTRICT","NONE",1,"rsearch_consent_owner_uq"]}' AS JSON),
  CAST('{"table":"referrerSearchCardGrants","kind":"fk","key":"rsearch_card_consent_fk:2","payload":["seekerPersonId","referrerSearchConsents","canonicalPersonId",1,2,"RESTRICT","RESTRICT","NONE",1,"rsearch_consent_owner_uq"]}' AS JSON),
  CAST('{"table":"referrerSearchCardGrants","kind":"fk","key":"rsearch_card_referrer_fk:1","payload":["referrerPersonId","canonicalPeople","id",1,1,"RESTRICT","RESTRICT","NONE",1,"PRIMARY"]}' AS JSON),
  CAST('{"table":"referrerSearchCardGrants","kind":"index","key":"PRIMARY:1","payload":["cardRef",0,"BTREE",null,"A","YES",null]}' AS JSON),
  CAST('{"table":"referrerSearchCardGrants","kind":"index","key":"rsearch_card_binding_uq:1","payload":["cardRef",0,"BTREE",null,"A","YES",null]}' AS JSON),
  CAST('{"table":"referrerSearchCardGrants","kind":"index","key":"rsearch_card_binding_uq:2","payload":["seekerPersonId",0,"BTREE",null,"A","YES",null]}' AS JSON),
  CAST('{"table":"referrerSearchCardGrants","kind":"index","key":"rsearch_card_binding_uq:3","payload":["referrerPersonId",0,"BTREE",null,"A","YES",null]}' AS JSON),
  CAST('{"table":"referrerSearchCardGrants","kind":"index","key":"rsearch_card_binding_uq:4","payload":["companyId",0,"BTREE",null,"A","YES",null]}' AS JSON),
  CAST('{"table":"referrerSearchCardGrants","kind":"index","key":"rsearch_card_company_idx:1","payload":["companyId",1,"BTREE",null,"A","YES",null]}' AS JSON),
  CAST('{"table":"referrerSearchCardGrants","kind":"index","key":"rsearch_card_consent_idx:1","payload":["consentId",1,"BTREE",null,"A","YES",null]}' AS JSON),
  CAST('{"table":"referrerSearchCardGrants","kind":"index","key":"rsearch_card_consent_idx:2","payload":["seekerPersonId",1,"BTREE",null,"A","YES",null]}' AS JSON),
  CAST('{"table":"referrerSearchCardGrants","kind":"index","key":"rsearch_card_referrer_idx:1","payload":["referrerPersonId",1,"BTREE",null,"A","YES",null]}' AS JSON),
  CAST('{"table":"referrerSearchCardGrants","kind":"index","key":"rsearch_card_referrer_idx:2","payload":["expiresAt",1,"BTREE",null,"A","YES",null]}' AS JSON),
  CAST('{"table":"referrerSearchCardGrants","kind":"table","key":"","payload":["BASE TABLE","InnoDB","utf8mb4_bin",""]}' AS JSON),
  CAST('{"table":"referrerSearchConsents","kind":"check","key":"rsearch_consent_digest_ck","payload":["((char_length(`payloadDigest`) = 64) and regexp_like(`payloadDigest`,_utf8mb4\\\\''^[a-f0-9]{64}$\\\\'',_utf8mb4\\\\''c\\\\''))"]}' AS JSON),
  CAST('{"table":"referrerSearchConsents","kind":"check","key":"rsearch_consent_operation_ck","payload":["((char_length(`operationId`) = 36) and regexp_like(`operationId`,_utf8mb4\\\\''^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}$\\\\'',_utf8mb4\\\\''c\\\\''))"]}' AS JSON),
  CAST('{"table":"referrerSearchConsents","kind":"check","key":"rsearch_consent_profile_ck","payload":["(((`consent` = 0) and (`profileJson` is null)) or ((`consent` = 1) and (`profileJson` is not null) and json_schema_valid(_utf8mb4\\\\''{\\"type\\":\\"object\\",\\"additionalProperties\\":false,\\"required\\":[\\"role\\",\\"jobFunction\\",\\"levelBand\\",\\"yearsExperience\\",\\"skills\\",\\"location\\",\\"openTo\\",\\"pitch\\",\\"noticePeriodDays\\"],\\"properties\\":{\\"role\\":{\\"type\\":\\"string\\",\\"minLength\\":1,\\"maxLength\\":300},\\"jobFunction\\":{\\"anyOf\\":[{\\"enum\\":[\\"Engineering\\",\\"Product\\",\\"Design\\",\\"Data\\",\\"Marketing\\",\\"Operations\\",\\"Sales\\",\\"Finance\\",\\"HR\\",\\"Other\\"]},{\\"type\\":\\"null\\"}]},\\"levelBand\\":{\\"anyOf\\":[{\\"enum\\":[\\"early\\",\\"mid\\",\\"senior\\",\\"executive\\"]},{\\"type\\":\\"null\\"}]},\\"yearsExperience\\":{\\"anyOf\\":[{\\"type\\":\\"number\\",\\"minimum\\":0,\\"maximum\\":80},{\\"type\\":\\"null\\"}]},\\"skills\\":{\\"type\\":\\"array\\",\\"maxItems\\":30,\\"uniqueItems\\":true,\\"items\\":{\\"type\\":\\"string\\",\\"minLength\\":1,\\"maxLength\\":80}},\\"location\\":{\\"anyOf\\":[{\\"oneOf\\":[{\\"type\\":\\"object\\",\\"additionalProperties\\":false,\\"required\\":[\\"kind\\"],\\"properties\\":{\\"kind\\":{\\"enum\\":[\\"remote\\"]}}},{\\"type\\":\\"object\\",\\"additionalProperties\\":false,\\"required\\":[\\"kind\\",\\"label\\"],\\"properties\\":{\\"kind\\":{\\"enum\\":[\\"place\\"]},\\"label\\":{\\"type\\":\\"string\\",\\"minLength\\":1,\\"maxLength\\":120}}}]},{\\"type\\":\\"null\\"}]},\\"openTo\\":{\\"type\\":\\"array\\",\\"maxItems\\":10,\\"uniqueItems\\":true,\\"items\\":{\\"type\\":\\"string\\",\\"minLength\\":1,\\"maxLength\\":300}},\\"pitch\\":{\\"anyOf\\":[{\\"type\\":\\"string\\",\\"minLength\\":1,\\"maxLength\\":600},{\\"type\\":\\"null\\"}]},\\"noticePeriodDays\\":{\\"anyOf\\":[{\\"type\\":\\"integer\\",\\"minimum\\":0,\\"maximum\\":365},{\\"type\\":\\"null\\"}]}}}\\\\'',`profileJson`)))"]}' AS JSON),
  CAST('{"table":"referrerSearchConsents","kind":"check","key":"rsearch_consent_values_ck","payload":["((`canonicalPersonId` > 0) and (`actorUserId` > 0) and (`consent` in (0,1)) and (`policyVersion` = _utf8mb4\\\\''referrer-search-v1\\\\''))"]}' AS JSON),
  CAST('{"table":"referrerSearchConsents","kind":"column","key":"actorUserId","payload":[3,"int","NO",null,"",null,null,null,""]}' AS JSON),
  CAST('{"table":"referrerSearchConsents","kind":"column","key":"canonicalPersonId","payload":[2,"int","NO",null,"",null,null,null,""]}' AS JSON),
  CAST('{"table":"referrerSearchConsents","kind":"column","key":"consent","payload":[7,"tinyint unsigned","NO",null,"",null,null,null,""]}' AS JSON),
  CAST('{"table":"referrerSearchConsents","kind":"column","key":"createdAt","payload":[9,"datetime(3)","NO",null,"",null,null,3,""]}' AS JSON),
  CAST('{"table":"referrerSearchConsents","kind":"column","key":"id","payload":[1,"int","NO",null,"auto_increment",null,null,null,""]}' AS JSON),
  CAST('{"table":"referrerSearchConsents","kind":"column","key":"operationId","payload":[4,"varchar(37)","NO",null,"","ascii","ascii_bin",null,""]}' AS JSON),
  CAST('{"table":"referrerSearchConsents","kind":"column","key":"payloadDigest","payload":[5,"varchar(65)","NO",null,"","ascii","ascii_bin",null,""]}' AS JSON),
  CAST('{"table":"referrerSearchConsents","kind":"column","key":"policyVersion","payload":[6,"varchar(32)","NO",null,"","ascii","ascii_bin",null,""]}' AS JSON),
  CAST('{"table":"referrerSearchConsents","kind":"column","key":"profileJson","payload":[8,"json","YES",null,"",null,null,null,""]}' AS JSON),
  CAST('{"table":"referrerSearchConsents","kind":"constraint","key":"PRIMARY","payload":["PRIMARY KEY","YES"]}' AS JSON),
  CAST('{"table":"referrerSearchConsents","kind":"constraint","key":"rsearch_consent_actor_fk","payload":["FOREIGN KEY","YES"]}' AS JSON),
  CAST('{"table":"referrerSearchConsents","kind":"constraint","key":"rsearch_consent_digest_ck","payload":["CHECK","YES"]}' AS JSON),
  CAST('{"table":"referrerSearchConsents","kind":"constraint","key":"rsearch_consent_operation_ck","payload":["CHECK","YES"]}' AS JSON),
  CAST('{"table":"referrerSearchConsents","kind":"constraint","key":"rsearch_consent_operation_uq","payload":["UNIQUE","YES"]}' AS JSON),
  CAST('{"table":"referrerSearchConsents","kind":"constraint","key":"rsearch_consent_owner_uq","payload":["UNIQUE","YES"]}' AS JSON),
  CAST('{"table":"referrerSearchConsents","kind":"constraint","key":"rsearch_consent_person_fk","payload":["FOREIGN KEY","YES"]}' AS JSON),
  CAST('{"table":"referrerSearchConsents","kind":"constraint","key":"rsearch_consent_profile_ck","payload":["CHECK","YES"]}' AS JSON),
  CAST('{"table":"referrerSearchConsents","kind":"constraint","key":"rsearch_consent_values_ck","payload":["CHECK","YES"]}' AS JSON),
  CAST('{"table":"referrerSearchConsents","kind":"fk","key":"rsearch_consent_actor_fk:1","payload":["actorUserId","users","id",1,1,"RESTRICT","RESTRICT","NONE",1,"PRIMARY"]}' AS JSON),
  CAST('{"table":"referrerSearchConsents","kind":"fk","key":"rsearch_consent_person_fk:1","payload":["canonicalPersonId","canonicalPeople","id",1,1,"RESTRICT","RESTRICT","NONE",1,"PRIMARY"]}' AS JSON),
  CAST('{"table":"referrerSearchConsents","kind":"index","key":"PRIMARY:1","payload":["id",0,"BTREE",null,"A","YES",null]}' AS JSON),
  CAST('{"table":"referrerSearchConsents","kind":"index","key":"rsearch_consent_actor_idx:1","payload":["actorUserId",1,"BTREE",null,"A","YES",null]}' AS JSON),
  CAST('{"table":"referrerSearchConsents","kind":"index","key":"rsearch_consent_operation_uq:1","payload":["canonicalPersonId",0,"BTREE",null,"A","YES",null]}' AS JSON),
  CAST('{"table":"referrerSearchConsents","kind":"index","key":"rsearch_consent_operation_uq:2","payload":["operationId",0,"BTREE",null,"A","YES",null]}' AS JSON),
  CAST('{"table":"referrerSearchConsents","kind":"index","key":"rsearch_consent_owner_uq:1","payload":["id",0,"BTREE",null,"A","YES",null]}' AS JSON),
  CAST('{"table":"referrerSearchConsents","kind":"index","key":"rsearch_consent_owner_uq:2","payload":["canonicalPersonId",0,"BTREE",null,"A","YES",null]}' AS JSON),
  CAST('{"table":"referrerSearchConsents","kind":"index","key":"rsearch_consent_person_idx:1","payload":["canonicalPersonId",1,"BTREE",null,"A","YES",null]}' AS JSON),
  CAST('{"table":"referrerSearchConsents","kind":"index","key":"rsearch_consent_person_idx:2","payload":["id",1,"BTREE",null,"A","YES",null]}' AS JSON),
  CAST('{"table":"referrerSearchConsents","kind":"table","key":"","payload":["BASE TABLE","InnoDB","utf8mb4_bin",""]}' AS JSON),
  CAST('{"table":"referrerSearchDailyCounts","kind":"check","key":"rsearch_daily_count_ck","payload":["((`sentCount` <= 5) and (`referrerPersonId` > 0))"]}' AS JSON),
  CAST('{"table":"referrerSearchDailyCounts","kind":"column","key":"dayUtc","payload":[2,"date","NO",null,"",null,null,null,""]}' AS JSON),
  CAST('{"table":"referrerSearchDailyCounts","kind":"column","key":"referrerPersonId","payload":[1,"int","NO",null,"",null,null,null,""]}' AS JSON),
  CAST('{"table":"referrerSearchDailyCounts","kind":"column","key":"sentCount","payload":[3,"tinyint unsigned","NO",null,"",null,null,null,""]}' AS JSON),
  CAST('{"table":"referrerSearchDailyCounts","kind":"constraint","key":"PRIMARY","payload":["PRIMARY KEY","YES"]}' AS JSON),
  CAST('{"table":"referrerSearchDailyCounts","kind":"constraint","key":"rsearch_daily_count_ck","payload":["CHECK","YES"]}' AS JSON),
  CAST('{"table":"referrerSearchDailyCounts","kind":"constraint","key":"rsearch_daily_person_fk","payload":["FOREIGN KEY","YES"]}' AS JSON),
  CAST('{"table":"referrerSearchDailyCounts","kind":"fk","key":"rsearch_daily_person_fk:1","payload":["referrerPersonId","canonicalPeople","id",1,1,"RESTRICT","RESTRICT","NONE",1,"PRIMARY"]}' AS JSON),
  CAST('{"table":"referrerSearchDailyCounts","kind":"index","key":"PRIMARY:1","payload":["referrerPersonId",0,"BTREE",null,"A","YES",null]}' AS JSON),
  CAST('{"table":"referrerSearchDailyCounts","kind":"index","key":"PRIMARY:2","payload":["dayUtc",0,"BTREE",null,"A","YES",null]}' AS JSON),
  CAST('{"table":"referrerSearchDailyCounts","kind":"table","key":"","payload":["BASE TABLE","InnoDB","utf8mb4_bin",""]}' AS JSON),
  CAST('{"table":"referrerSearchExclusions","kind":"column","key":"companyId","payload":[2,"int","NO",null,"",null,null,null,""]}' AS JSON),
  CAST('{"table":"referrerSearchExclusions","kind":"column","key":"consentId","payload":[1,"int","NO",null,"",null,null,null,""]}' AS JSON),
  CAST('{"table":"referrerSearchExclusions","kind":"constraint","key":"PRIMARY","payload":["PRIMARY KEY","YES"]}' AS JSON),
  CAST('{"table":"referrerSearchExclusions","kind":"constraint","key":"rsearch_exclusion_company_fk","payload":["FOREIGN KEY","YES"]}' AS JSON),
  CAST('{"table":"referrerSearchExclusions","kind":"constraint","key":"rsearch_exclusion_consent_fk","payload":["FOREIGN KEY","YES"]}' AS JSON),
  CAST('{"table":"referrerSearchExclusions","kind":"fk","key":"rsearch_exclusion_company_fk:1","payload":["companyId","companies","id",1,1,"RESTRICT","RESTRICT","NONE",1,"PRIMARY"]}' AS JSON),
  CAST('{"table":"referrerSearchExclusions","kind":"fk","key":"rsearch_exclusion_consent_fk:1","payload":["consentId","referrerSearchConsents","id",1,1,"RESTRICT","RESTRICT","NONE",1,"PRIMARY"]}' AS JSON),
  CAST('{"table":"referrerSearchExclusions","kind":"index","key":"PRIMARY:1","payload":["consentId",0,"BTREE",null,"A","YES",null]}' AS JSON),
  CAST('{"table":"referrerSearchExclusions","kind":"index","key":"PRIMARY:2","payload":["companyId",0,"BTREE",null,"A","YES",null]}' AS JSON),
  CAST('{"table":"referrerSearchExclusions","kind":"index","key":"rsearch_exclusion_company_idx:1","payload":["companyId",1,"BTREE",null,"A","YES",null]}' AS JSON),
  CAST('{"table":"referrerSearchExclusions","kind":"table","key":"","payload":["BASE TABLE","InnoDB","utf8mb4_bin",""]}' AS JSON),
  CAST('{"table":"referrerSearchInterests","kind":"check","key":"rsearch_interest_decision_ck","payload":["(((`state` in (_utf8mb4\\\\''accepted\\\\'',_utf8mb4\\\\''declined\\\\'')) and (`decisionOperationId` is not null) and (`decisionDigest` is not null) and (char_length(`decisionOperationId`) = 36) and regexp_like(`decisionOperationId`,_utf8mb4\\\\''^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}$\\\\'',_utf8mb4\\\\''c\\\\'') and (char_length(`decisionDigest`) = 64) and regexp_like(`decisionDigest`,_utf8mb4\\\\''^[a-f0-9]{64}$\\\\'',_utf8mb4\\\\''c\\\\'')) or ((`state` not in (_utf8mb4\\\\''accepted\\\\'',_utf8mb4\\\\''declined\\\\'')) and (`decisionOperationId` is null) and (`decisionDigest` is null)))"]}' AS JSON),
  CAST('{"table":"referrerSearchInterests","kind":"check","key":"rsearch_interest_digest_ck","payload":["((char_length(`payloadDigest`) = 64) and regexp_like(`payloadDigest`,_utf8mb4\\\\''^[a-f0-9]{64}$\\\\'',_utf8mb4\\\\''c\\\\''))"]}' AS JSON),
  CAST('{"table":"referrerSearchInterests","kind":"check","key":"rsearch_interest_job_ck","payload":["json_schema_valid(_utf8mb4\\\\''{\\"oneOf\\":[{\\"type\\":\\"object\\",\\"additionalProperties\\":false,\\"required\\":[\\"kind\\",\\"catalogJobId\\"],\\"properties\\":{\\"kind\\":{\\"enum\\":[\\"catalog\\"]},\\"catalogJobId\\":{\\"type\\":\\"integer\\",\\"minimum\\":1,\\"maximum\\":2147483647}}},{\\"type\\":\\"object\\",\\"additionalProperties\\":false,\\"required\\":[\\"kind\\",\\"url\\"],\\"properties\\":{\\"kind\\":{\\"enum\\":[\\"link\\"]},\\"url\\":{\\"type\\":\\"string\\",\\"minLength\\":1,\\"maxLength\\":2048,\\"pattern\\":\\"^https://\\"}}}]}\\\\'',`jobJson`)"]}' AS JSON),
  CAST('{"table":"referrerSearchInterests","kind":"check","key":"rsearch_interest_refs_ck","payload":["((char_length(`interestRef`) = 36) and regexp_like(`interestRef`,_utf8mb4\\\\''^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}$\\\\'',_utf8mb4\\\\''c\\\\'') and (char_length(`cardRef`) = 36) and regexp_like(`cardRef`,_utf8mb4\\\\''^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}$\\\\'',_utf8mb4\\\\''c\\\\'') and (char_length(`operationId`) = 36) and regexp_like(`operationId`,_utf8mb4\\\\''^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}$\\\\'',_utf8mb4\\\\''c\\\\''))"]}' AS JSON),
  CAST('{"table":"referrerSearchInterests","kind":"check","key":"rsearch_interest_state_ck","payload":["(((`state` = _utf8mb4\\\\''sent\\\\'') and (`closedAt` is null) and (`referralRequestId` is null)) or ((`state` = _utf8mb4\\\\''accepted\\\\'') and (`closedAt` is not null) and (`referralRequestId` is not null)) or ((`state` in (_utf8mb4\\\\''declined\\\\'',_utf8mb4\\\\''expired\\\\'',_utf8mb4\\\\''withdrawn\\\\'')) and (`closedAt` is not null) and (`referralRequestId` is null)))"]}' AS JSON),
  CAST('{"table":"referrerSearchInterests","kind":"check","key":"rsearch_interest_text_ck","payload":["((char_length(trim(`role`)) > 0) and (char_length(trim(`note`)) > 0))"]}' AS JSON),
  CAST('{"table":"referrerSearchInterests","kind":"check","key":"rsearch_interest_time_ck","payload":["((`expiresAt` = (`createdAt` + interval 7 day)) and ((`closedAt` is null) or ((`closedAt` >= `createdAt`) and (((`state` = _utf8mb4\\\\''expired\\\\'') and (`closedAt` >= `expiresAt`)) or ((`state` <> _utf8mb4\\\\''expired\\\\'') and (`closedAt` < `expiresAt`))))))"]}' AS JSON),
  CAST('{"table":"referrerSearchInterests","kind":"check","key":"rsearch_interest_withdraw_ck","payload":["(((`state` = _utf8mb4\\\\''withdrawn\\\\'') and (`withdrawOperationId` is not null) and (`withdrawDigest` is not null) and (char_length(`withdrawOperationId`) = 36) and regexp_like(`withdrawOperationId`,_utf8mb4\\\\''^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}$\\\\'',_utf8mb4\\\\''c\\\\'') and (char_length(`withdrawDigest`) = 64) and regexp_like(`withdrawDigest`,_utf8mb4\\\\''^[a-f0-9]{64}$\\\\'',_utf8mb4\\\\''c\\\\'')) or ((`state` <> _utf8mb4\\\\''withdrawn\\\\'') and (`withdrawOperationId` is null) and (`withdrawDigest` is null)))"]}' AS JSON),
  CAST('{"table":"referrerSearchInterests","kind":"column","key":"cardRef","payload":[2,"varchar(37)","NO",null,"","ascii","ascii_bin",null,""]}' AS JSON),
  CAST('{"table":"referrerSearchInterests","kind":"column","key":"closedAt","payload":[14,"datetime(3)","YES",null,"",null,null,3,""]}' AS JSON),
  CAST('{"table":"referrerSearchInterests","kind":"column","key":"companyId","payload":[5,"int","NO",null,"",null,null,null,""]}' AS JSON),
  CAST('{"table":"referrerSearchInterests","kind":"column","key":"createdAt","payload":[12,"datetime(3)","NO",null,"",null,null,3,""]}' AS JSON),
  CAST('{"table":"referrerSearchInterests","kind":"column","key":"decisionDigest","payload":[17,"varchar(65)","YES",null,"","ascii","ascii_bin",null,""]}' AS JSON),
  CAST('{"table":"referrerSearchInterests","kind":"column","key":"decisionOperationId","payload":[16,"varchar(37)","YES",null,"","ascii","ascii_bin",null,""]}' AS JSON),
  CAST('{"table":"referrerSearchInterests","kind":"column","key":"expiresAt","payload":[13,"datetime(3)","NO",null,"",null,null,3,""]}' AS JSON),
  CAST('{"table":"referrerSearchInterests","kind":"column","key":"interestRef","payload":[1,"varchar(37)","NO",null,"","ascii","ascii_bin",null,""]}' AS JSON),
  CAST('{"table":"referrerSearchInterests","kind":"column","key":"jobJson","payload":[8,"json","NO",null,"",null,null,null,""]}' AS JSON),
  CAST('{"table":"referrerSearchInterests","kind":"column","key":"liveSeekerPersonId","payload":[20,"int","YES",null,"STORED GENERATED",null,null,null,"(case when (`state` = _utf8mb4\\\\''sent\\\\'') then `seekerPersonId` else NULL end)"]}' AS JSON),
  CAST('{"table":"referrerSearchInterests","kind":"column","key":"note","payload":[10,"varchar(300)","NO",null,"","utf8mb4","utf8mb4_bin",null,""]}' AS JSON),
  CAST('{"table":"referrerSearchInterests","kind":"column","key":"operationId","payload":[6,"varchar(37)","NO",null,"","ascii","ascii_bin",null,""]}' AS JSON),
  CAST('{"table":"referrerSearchInterests","kind":"column","key":"payloadDigest","payload":[7,"varchar(65)","NO",null,"","ascii","ascii_bin",null,""]}' AS JSON),
  CAST('{"table":"referrerSearchInterests","kind":"column","key":"referralRequestId","payload":[15,"int","YES",null,"",null,null,null,""]}' AS JSON),
  CAST('{"table":"referrerSearchInterests","kind":"column","key":"referrerPersonId","payload":[4,"int","NO",null,"",null,null,null,""]}' AS JSON),
  CAST('{"table":"referrerSearchInterests","kind":"column","key":"role","payload":[9,"varchar(300)","NO",null,"","utf8mb4","utf8mb4_bin",null,""]}' AS JSON),
  CAST('{"table":"referrerSearchInterests","kind":"column","key":"seekerPersonId","payload":[3,"int","NO",null,"",null,null,null,""]}' AS JSON),
  CAST('{"table":"referrerSearchInterests","kind":"column","key":"state","payload":[11,"enum(''sent'',''accepted'',''declined'',''expired'',''withdrawn'')","NO",null,"","ascii","ascii_bin",null,""]}' AS JSON),
  CAST('{"table":"referrerSearchInterests","kind":"column","key":"withdrawDigest","payload":[19,"varchar(65)","YES",null,"","ascii","ascii_bin",null,""]}' AS JSON),
  CAST('{"table":"referrerSearchInterests","kind":"column","key":"withdrawOperationId","payload":[18,"varchar(37)","YES",null,"","ascii","ascii_bin",null,""]}' AS JSON),
  CAST('{"table":"referrerSearchInterests","kind":"constraint","key":"PRIMARY","payload":["PRIMARY KEY","YES"]}' AS JSON),
  CAST('{"table":"referrerSearchInterests","kind":"constraint","key":"rsearch_interest_card_fk","payload":["FOREIGN KEY","YES"]}' AS JSON),
  CAST('{"table":"referrerSearchInterests","kind":"constraint","key":"rsearch_interest_company_fk","payload":["FOREIGN KEY","YES"]}' AS JSON),
  CAST('{"table":"referrerSearchInterests","kind":"constraint","key":"rsearch_interest_decision_ck","payload":["CHECK","YES"]}' AS JSON),
  CAST('{"table":"referrerSearchInterests","kind":"constraint","key":"rsearch_interest_digest_ck","payload":["CHECK","YES"]}' AS JSON),
  CAST('{"table":"referrerSearchInterests","kind":"constraint","key":"rsearch_interest_job_ck","payload":["CHECK","YES"]}' AS JSON),
  CAST('{"table":"referrerSearchInterests","kind":"constraint","key":"rsearch_interest_live_pair_uq","payload":["UNIQUE","YES"]}' AS JSON),
  CAST('{"table":"referrerSearchInterests","kind":"constraint","key":"rsearch_interest_operation_uq","payload":["UNIQUE","YES"]}' AS JSON),
  CAST('{"table":"referrerSearchInterests","kind":"constraint","key":"rsearch_interest_referrer_fk","payload":["FOREIGN KEY","YES"]}' AS JSON),
  CAST('{"table":"referrerSearchInterests","kind":"constraint","key":"rsearch_interest_refs_ck","payload":["CHECK","YES"]}' AS JSON),
  CAST('{"table":"referrerSearchInterests","kind":"constraint","key":"rsearch_interest_request_fk","payload":["FOREIGN KEY","YES"]}' AS JSON),
  CAST('{"table":"referrerSearchInterests","kind":"constraint","key":"rsearch_interest_request_uq","payload":["UNIQUE","YES"]}' AS JSON),
  CAST('{"table":"referrerSearchInterests","kind":"constraint","key":"rsearch_interest_seeker_fk","payload":["FOREIGN KEY","YES"]}' AS JSON),
  CAST('{"table":"referrerSearchInterests","kind":"constraint","key":"rsearch_interest_state_ck","payload":["CHECK","YES"]}' AS JSON),
  CAST('{"table":"referrerSearchInterests","kind":"constraint","key":"rsearch_interest_text_ck","payload":["CHECK","YES"]}' AS JSON),
  CAST('{"table":"referrerSearchInterests","kind":"constraint","key":"rsearch_interest_time_ck","payload":["CHECK","YES"]}' AS JSON),
  CAST('{"table":"referrerSearchInterests","kind":"constraint","key":"rsearch_interest_withdraw_ck","payload":["CHECK","YES"]}' AS JSON),
  CAST('{"table":"referrerSearchInterests","kind":"fk","key":"rsearch_interest_card_fk:1","payload":["cardRef","referrerSearchCardGrants","cardRef",1,1,"RESTRICT","RESTRICT","NONE",1,"rsearch_card_binding_uq"]}' AS JSON),
  CAST('{"table":"referrerSearchInterests","kind":"fk","key":"rsearch_interest_card_fk:2","payload":["seekerPersonId","referrerSearchCardGrants","seekerPersonId",1,2,"RESTRICT","RESTRICT","NONE",1,"rsearch_card_binding_uq"]}' AS JSON),
  CAST('{"table":"referrerSearchInterests","kind":"fk","key":"rsearch_interest_card_fk:3","payload":["referrerPersonId","referrerSearchCardGrants","referrerPersonId",1,3,"RESTRICT","RESTRICT","NONE",1,"rsearch_card_binding_uq"]}' AS JSON),
  CAST('{"table":"referrerSearchInterests","kind":"fk","key":"rsearch_interest_card_fk:4","payload":["companyId","referrerSearchCardGrants","companyId",1,4,"RESTRICT","RESTRICT","NONE",1,"rsearch_card_binding_uq"]}' AS JSON),
  CAST('{"table":"referrerSearchInterests","kind":"fk","key":"rsearch_interest_company_fk:1","payload":["companyId","companies","id",1,1,"RESTRICT","RESTRICT","NONE",1,"PRIMARY"]}' AS JSON),
  CAST('{"table":"referrerSearchInterests","kind":"fk","key":"rsearch_interest_referrer_fk:1","payload":["referrerPersonId","canonicalPeople","id",1,1,"RESTRICT","RESTRICT","NONE",1,"PRIMARY"]}' AS JSON),
  CAST('{"table":"referrerSearchInterests","kind":"fk","key":"rsearch_interest_request_fk:1","payload":["referralRequestId","referralRequests","id",1,1,"RESTRICT","RESTRICT","NONE",1,"PRIMARY"]}' AS JSON),
  CAST('{"table":"referrerSearchInterests","kind":"fk","key":"rsearch_interest_seeker_fk:1","payload":["seekerPersonId","canonicalPeople","id",1,1,"RESTRICT","RESTRICT","NONE",1,"PRIMARY"]}' AS JSON),
  CAST('{"table":"referrerSearchInterests","kind":"index","key":"PRIMARY:1","payload":["interestRef",0,"BTREE",null,"A","YES",null]}' AS JSON),
  CAST('{"table":"referrerSearchInterests","kind":"index","key":"rsearch_interest_card_idx:1","payload":["cardRef",1,"BTREE",null,"A","YES",null]}' AS JSON),
  CAST('{"table":"referrerSearchInterests","kind":"index","key":"rsearch_interest_card_idx:2","payload":["seekerPersonId",1,"BTREE",null,"A","YES",null]}' AS JSON),
  CAST('{"table":"referrerSearchInterests","kind":"index","key":"rsearch_interest_card_idx:3","payload":["referrerPersonId",1,"BTREE",null,"A","YES",null]}' AS JSON),
  CAST('{"table":"referrerSearchInterests","kind":"index","key":"rsearch_interest_card_idx:4","payload":["companyId",1,"BTREE",null,"A","YES",null]}' AS JSON),
  CAST('{"table":"referrerSearchInterests","kind":"index","key":"rsearch_interest_company_idx:1","payload":["companyId",1,"BTREE",null,"A","YES",null]}' AS JSON),
  CAST('{"table":"referrerSearchInterests","kind":"index","key":"rsearch_interest_expiry_idx:1","payload":["state",1,"BTREE",null,"A","YES",null]}' AS JSON),
  CAST('{"table":"referrerSearchInterests","kind":"index","key":"rsearch_interest_expiry_idx:2","payload":["expiresAt",1,"BTREE",null,"A","YES",null]}' AS JSON),
  CAST('{"table":"referrerSearchInterests","kind":"index","key":"rsearch_interest_live_pair_uq:1","payload":["referrerPersonId",0,"BTREE",null,"A","YES",null]}' AS JSON),
  CAST('{"table":"referrerSearchInterests","kind":"index","key":"rsearch_interest_live_pair_uq:2","payload":["liveSeekerPersonId",0,"BTREE",null,"A","YES",null]}' AS JSON),
  CAST('{"table":"referrerSearchInterests","kind":"index","key":"rsearch_interest_operation_uq:1","payload":["referrerPersonId",0,"BTREE",null,"A","YES",null]}' AS JSON),
  CAST('{"table":"referrerSearchInterests","kind":"index","key":"rsearch_interest_operation_uq:2","payload":["operationId",0,"BTREE",null,"A","YES",null]}' AS JSON),
  CAST('{"table":"referrerSearchInterests","kind":"index","key":"rsearch_interest_quiet_idx:1","payload":["referrerPersonId",1,"BTREE",null,"A","YES",null]}' AS JSON),
  CAST('{"table":"referrerSearchInterests","kind":"index","key":"rsearch_interest_quiet_idx:2","payload":["seekerPersonId",1,"BTREE",null,"A","YES",null]}' AS JSON),
  CAST('{"table":"referrerSearchInterests","kind":"index","key":"rsearch_interest_quiet_idx:3","payload":["state",1,"BTREE",null,"A","YES",null]}' AS JSON),
  CAST('{"table":"referrerSearchInterests","kind":"index","key":"rsearch_interest_quiet_idx:4","payload":["closedAt",1,"BTREE",null,"A","YES",null]}' AS JSON),
  CAST('{"table":"referrerSearchInterests","kind":"index","key":"rsearch_interest_request_uq:1","payload":["referralRequestId",0,"BTREE",null,"A","YES",null]}' AS JSON),
  CAST('{"table":"referrerSearchInterests","kind":"index","key":"rsearch_interest_seeker_idx:1","payload":["seekerPersonId",1,"BTREE",null,"A","YES",null]}' AS JSON),
  CAST('{"table":"referrerSearchInterests","kind":"index","key":"rsearch_interest_seeker_idx:2","payload":["state",1,"BTREE",null,"A","YES",null]}' AS JSON),
  CAST('{"table":"referrerSearchInterests","kind":"index","key":"rsearch_interest_seeker_idx:3","payload":["createdAt",1,"BTREE",null,"A","YES",null]}' AS JSON),
  CAST('{"table":"referrerSearchInterests","kind":"table","key":"","payload":["BASE TABLE","InnoDB","utf8mb4_bin",""]}' AS JSON)
);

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

CREATE TABLE IF NOT EXISTS referrerSearchConsents (
  id INT NOT NULL AUTO_INCREMENT,
  canonicalPersonId INT NOT NULL,
  actorUserId INT NOT NULL,
  operationId VARCHAR(37) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  payloadDigest VARCHAR(65) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  policyVersion VARCHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  consent TINYINT UNSIGNED NOT NULL,
  profileJson JSON NULL,
  createdAt DATETIME(3) NOT NULL,
  PRIMARY KEY (id),
  UNIQUE KEY rsearch_consent_owner_uq (id,canonicalPersonId),
  UNIQUE KEY rsearch_consent_operation_uq (canonicalPersonId,operationId),
  KEY rsearch_consent_person_idx (canonicalPersonId,id),
  KEY rsearch_consent_actor_idx (actorUserId),
  CONSTRAINT rsearch_consent_person_fk FOREIGN KEY (canonicalPersonId) REFERENCES canonicalPeople (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT rsearch_consent_actor_fk FOREIGN KEY (actorUserId) REFERENCES users (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT rsearch_consent_values_ck CHECK (canonicalPersonId > 0 AND actorUserId > 0 AND consent IN (0,1) AND policyVersion = 'referrer-search-v1') ENFORCED,
  CONSTRAINT rsearch_consent_operation_ck CHECK (CHAR_LENGTH(operationId) = 36 AND REGEXP_LIKE(operationId, '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}$', 'c')) ENFORCED,
  CONSTRAINT rsearch_consent_digest_ck CHECK (CHAR_LENGTH(payloadDigest) = 64 AND REGEXP_LIKE(payloadDigest, '^[a-f0-9]{64}$', 'c')) ENFORCED,
  CONSTRAINT rsearch_consent_profile_ck CHECK ((consent = 0 AND profileJson IS NULL) OR (consent = 1 AND profileJson IS NOT NULL AND JSON_SCHEMA_VALID('{"type":"object","additionalProperties":false,"required":["role","jobFunction","levelBand","yearsExperience","skills","location","openTo","pitch","noticePeriodDays"],"properties":{"role":{"type":"string","minLength":1,"maxLength":300},"jobFunction":{"anyOf":[{"enum":["Engineering","Product","Design","Data","Marketing","Operations","Sales","Finance","HR","Other"]},{"type":"null"}]},"levelBand":{"anyOf":[{"enum":["early","mid","senior","executive"]},{"type":"null"}]},"yearsExperience":{"anyOf":[{"type":"number","minimum":0,"maximum":80},{"type":"null"}]},"skills":{"type":"array","maxItems":30,"uniqueItems":true,"items":{"type":"string","minLength":1,"maxLength":80}},"location":{"anyOf":[{"oneOf":[{"type":"object","additionalProperties":false,"required":["kind"],"properties":{"kind":{"enum":["remote"]}}},{"type":"object","additionalProperties":false,"required":["kind","label"],"properties":{"kind":{"enum":["place"]},"label":{"type":"string","minLength":1,"maxLength":120}}}]},{"type":"null"}]},"openTo":{"type":"array","maxItems":10,"uniqueItems":true,"items":{"type":"string","minLength":1,"maxLength":300}},"pitch":{"anyOf":[{"type":"string","minLength":1,"maxLength":600},{"type":"null"}]},"noticePeriodDays":{"anyOf":[{"type":"integer","minimum":0,"maximum":365},{"type":"null"}]}}}', profileJson))) ENFORCED
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

CREATE TABLE IF NOT EXISTS referrerSearchExclusions (
  consentId INT NOT NULL,
  companyId INT NOT NULL,
  PRIMARY KEY (consentId,companyId),
  KEY rsearch_exclusion_company_idx (companyId),
  CONSTRAINT rsearch_exclusion_consent_fk FOREIGN KEY (consentId) REFERENCES referrerSearchConsents (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT rsearch_exclusion_company_fk FOREIGN KEY (companyId) REFERENCES companies (id) ON DELETE RESTRICT ON UPDATE RESTRICT
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

CREATE TABLE IF NOT EXISTS referrerSearchCardGrants (
  cardRef VARCHAR(37) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  consentId INT NOT NULL,
  seekerPersonId INT NOT NULL,
  referrerPersonId INT NOT NULL,
  companyId INT NOT NULL,
  createdAt DATETIME(3) NOT NULL,
  expiresAt DATETIME(3) NOT NULL,
  PRIMARY KEY (cardRef),
  UNIQUE KEY rsearch_card_binding_uq (cardRef,seekerPersonId,referrerPersonId,companyId),
  KEY rsearch_card_consent_idx (consentId,seekerPersonId),
  KEY rsearch_card_referrer_idx (referrerPersonId,expiresAt),
  KEY rsearch_card_company_idx (companyId),
  CONSTRAINT rsearch_card_consent_fk FOREIGN KEY (consentId,seekerPersonId) REFERENCES referrerSearchConsents (id,canonicalPersonId) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT rsearch_card_referrer_fk FOREIGN KEY (referrerPersonId) REFERENCES canonicalPeople (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT rsearch_card_company_fk FOREIGN KEY (companyId) REFERENCES companies (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT rsearch_card_ref_ck CHECK (CHAR_LENGTH(cardRef) = 36 AND REGEXP_LIKE(cardRef, '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}$', 'c')) ENFORCED,
  CONSTRAINT rsearch_card_pair_ck CHECK (seekerPersonId > 0 AND referrerPersonId > 0 AND seekerPersonId <> referrerPersonId AND companyId > 0) ENFORCED,
  CONSTRAINT rsearch_card_time_ck CHECK (expiresAt > createdAt AND expiresAt <= createdAt + INTERVAL 1 HOUR) ENFORCED
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

CREATE TABLE IF NOT EXISTS referrerSearchDailyCounts (
  referrerPersonId INT NOT NULL,
  dayUtc DATE NOT NULL,
  sentCount TINYINT UNSIGNED NOT NULL,
  PRIMARY KEY (referrerPersonId,dayUtc),
  CONSTRAINT rsearch_daily_person_fk FOREIGN KEY (referrerPersonId) REFERENCES canonicalPeople (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT rsearch_daily_count_ck CHECK (sentCount <= 5 AND referrerPersonId > 0) ENFORCED
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

CREATE TABLE IF NOT EXISTS referrerSearchInterests (
  interestRef VARCHAR(37) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  cardRef VARCHAR(37) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  seekerPersonId INT NOT NULL,
  referrerPersonId INT NOT NULL,
  companyId INT NOT NULL,
  operationId VARCHAR(37) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  payloadDigest VARCHAR(65) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  jobJson JSON NOT NULL,
  role VARCHAR(300) NOT NULL,
  note VARCHAR(300) NOT NULL,
  state ENUM('sent','accepted','declined','expired','withdrawn') CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  createdAt DATETIME(3) NOT NULL,
  expiresAt DATETIME(3) NOT NULL,
  closedAt DATETIME(3) NULL,
  referralRequestId INT NULL,
  decisionOperationId VARCHAR(37) CHARACTER SET ascii COLLATE ascii_bin NULL,
  decisionDigest VARCHAR(65) CHARACTER SET ascii COLLATE ascii_bin NULL,
  withdrawOperationId VARCHAR(37) CHARACTER SET ascii COLLATE ascii_bin NULL,
  withdrawDigest VARCHAR(65) CHARACTER SET ascii COLLATE ascii_bin NULL,
  liveSeekerPersonId INT GENERATED ALWAYS AS (CASE WHEN state = 'sent' THEN seekerPersonId ELSE NULL END) STORED,
  PRIMARY KEY (interestRef),
  UNIQUE KEY rsearch_interest_operation_uq (referrerPersonId,operationId),
  UNIQUE KEY rsearch_interest_live_pair_uq (referrerPersonId,liveSeekerPersonId),
  UNIQUE KEY rsearch_interest_request_uq (referralRequestId),
  KEY rsearch_interest_card_idx (cardRef,seekerPersonId,referrerPersonId,companyId),
  KEY rsearch_interest_seeker_idx (seekerPersonId,state,createdAt),
  KEY rsearch_interest_company_idx (companyId),
  KEY rsearch_interest_quiet_idx (referrerPersonId,seekerPersonId,state,closedAt),
  KEY rsearch_interest_expiry_idx (state,expiresAt),
  CONSTRAINT rsearch_interest_card_fk FOREIGN KEY (cardRef,seekerPersonId,referrerPersonId,companyId) REFERENCES referrerSearchCardGrants (cardRef,seekerPersonId,referrerPersonId,companyId) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT rsearch_interest_seeker_fk FOREIGN KEY (seekerPersonId) REFERENCES canonicalPeople (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT rsearch_interest_referrer_fk FOREIGN KEY (referrerPersonId) REFERENCES canonicalPeople (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT rsearch_interest_company_fk FOREIGN KEY (companyId) REFERENCES companies (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT rsearch_interest_request_fk FOREIGN KEY (referralRequestId) REFERENCES referralRequests (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT rsearch_interest_refs_ck CHECK (CHAR_LENGTH(interestRef) = 36 AND REGEXP_LIKE(interestRef, '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}$', 'c') AND CHAR_LENGTH(cardRef) = 36 AND REGEXP_LIKE(cardRef, '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}$', 'c') AND CHAR_LENGTH(operationId) = 36 AND REGEXP_LIKE(operationId, '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}$', 'c')) ENFORCED,
  CONSTRAINT rsearch_interest_digest_ck CHECK (CHAR_LENGTH(payloadDigest) = 64 AND REGEXP_LIKE(payloadDigest, '^[a-f0-9]{64}$', 'c')) ENFORCED,
  CONSTRAINT rsearch_interest_job_ck CHECK (JSON_SCHEMA_VALID('{"oneOf":[{"type":"object","additionalProperties":false,"required":["kind","catalogJobId"],"properties":{"kind":{"enum":["catalog"]},"catalogJobId":{"type":"integer","minimum":1,"maximum":2147483647}}},{"type":"object","additionalProperties":false,"required":["kind","url"],"properties":{"kind":{"enum":["link"]},"url":{"type":"string","minLength":1,"maxLength":2048,"pattern":"^https://"}}}]}',jobJson)) ENFORCED,
  CONSTRAINT rsearch_interest_text_ck CHECK (CHAR_LENGTH(TRIM(role)) > 0 AND CHAR_LENGTH(TRIM(note)) > 0) ENFORCED,
  CONSTRAINT rsearch_interest_state_ck CHECK ((state = 'sent' AND closedAt IS NULL AND referralRequestId IS NULL) OR (state = 'accepted' AND closedAt IS NOT NULL AND referralRequestId IS NOT NULL) OR (state IN ('declined','expired','withdrawn') AND closedAt IS NOT NULL AND referralRequestId IS NULL)) ENFORCED,
  CONSTRAINT rsearch_interest_time_ck CHECK (expiresAt = createdAt + INTERVAL 7 DAY AND (closedAt IS NULL OR (closedAt >= createdAt AND ((state = 'expired' AND closedAt >= expiresAt) OR (state <> 'expired' AND closedAt < expiresAt))))) ENFORCED,
  CONSTRAINT rsearch_interest_decision_ck CHECK ((state IN ('accepted','declined') AND decisionOperationId IS NOT NULL AND decisionDigest IS NOT NULL AND CHAR_LENGTH(decisionOperationId) = 36 AND REGEXP_LIKE(decisionOperationId, '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}$', 'c') AND CHAR_LENGTH(decisionDigest) = 64 AND REGEXP_LIKE(decisionDigest, '^[a-f0-9]{64}$', 'c')) OR (state NOT IN ('accepted','declined') AND decisionOperationId IS NULL AND decisionDigest IS NULL)) ENFORCED,
  CONSTRAINT rsearch_interest_withdraw_ck CHECK ((state = 'withdrawn' AND withdrawOperationId IS NOT NULL AND withdrawDigest IS NOT NULL AND CHAR_LENGTH(withdrawOperationId) = 36 AND REGEXP_LIKE(withdrawOperationId, '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}$', 'c') AND CHAR_LENGTH(withdrawDigest) = 64 AND REGEXP_LIKE(withdrawDigest, '^[a-f0-9]{64}$', 'c')) OR (state <> 'withdrawn' AND withdrawOperationId IS NULL AND withdrawDigest IS NULL)) ENFORCED
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
