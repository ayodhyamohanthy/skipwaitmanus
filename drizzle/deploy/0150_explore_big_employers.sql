-- 0150: EXPLORE-big-employers. /explore/google, /explore/amazon and /explore/microsoft served the SPA
-- fallback (homepage title, canonical https://skipwait.me/) because the directory had no row for them:
-- GET /api/companies listed 141 companies and none of the three. These are the employers people search
-- for most, so the missing pages are also the bulk of the "alternate page with proper canonical tag"
-- rows in Search Console.
--
-- Additive and idempotent, the same shape as 0093: a row is skipped when its slug already exists, and a
-- domain row is skipped when the domain is already owned by another company. Nothing is updated or
-- deleted, so a re-run and a later curated edit both stay intact.
SET NAMES utf8mb4;

INSERT INTO `companies` (`slug`, `name`, `initials`, `industry`, `location`, `functions`, `blurb`, `status`, `sortOrder`)
SELECT v.slug, v.name, v.initials, v.industry, v.location, v.functions, v.blurb, 'listed', v.sortOrder FROM (
  SELECT 'google' AS slug, 'Google' AS name, 'G' AS initials, 'Internet and software' AS industry, 'Global' AS location, '["Engineering","Product","Data"]' AS functions, 'Find a warmer path into Google through verified employees.' AS blurb, 995 AS sortOrder
  UNION ALL SELECT 'amazon', 'Amazon', 'A', 'E-commerce and cloud', 'Global', '["Engineering","Operations","Data"]', 'Find a warmer path into Amazon through verified employees.', 996
  UNION ALL SELECT 'microsoft', 'Microsoft', 'M', 'Software and cloud', 'Global', '["Engineering","Product","Data"]', 'Find a warmer path into Microsoft through verified employees.', 997
) v
WHERE NOT EXISTS (SELECT 1 FROM `companies` c WHERE c.slug = v.slug);

INSERT INTO `companyDomains` (`companyId`, `domain`, `isPrimary`)
SELECT c.id, v.domain, true FROM (
  SELECT 'google' AS slug, 'google.com' AS domain
  UNION ALL SELECT 'amazon', 'amazon.com'
  UNION ALL SELECT 'microsoft', 'microsoft.com'
) v
JOIN `companies` c ON c.slug = v.slug
WHERE NOT EXISTS (SELECT 1 FROM `companyDomains` d WHERE d.domain = v.domain);
