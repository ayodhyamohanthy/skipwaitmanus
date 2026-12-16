import json
p = '/tmp/sw4/docs/plans/assignments.json'
d = json.load(open(p))
row = {
    "row": "SEARCH-job-pages",
    "packet": "docs/plans/SEARCH-job-pages.md",
    "syncedTo": "D-513",
    "status": "todo",
    "epic": "ROADMAP",
    "id": "SEARCH-job-pages",
    "title": "Job query URLs leave the sitemap now, and job pages get real paths worth indexing",
    "tier": 1,
    "lane": "search-job-pages",
    "branch": "agent/instinct/search-job-pages",
    "dependsOn": [],
    "owns": [
        "docs/plans/SEARCH-job-pages.md",
        "docs/plans/assignments.json",
        "server/sitemapRoutes.ts",
        "server/sitemapRoutes.test.ts",
        "server/_core/index.ts",
        "functions/sitemap.xml.ts",
        "server/sitemapCoverage.test.ts",
        "client/src/App.tsx",
        "functions/jobs/[id].ts",
        "shared/jobPath.ts",
    ],
    "note": "SEARCH-sitemap-catalog-jobs listed 24,366 /jobs?job=<id> URLs; each is the app shell with a canonical at /jobs, so Google reads them as alternates and one is already Discovered - not indexed. Step 1 removes them (server-only, so no Pages deploy and no IndexNow ping). Step 2 gives roles real paths with server-rendered content and a separate sitemap file.",
}
d['tasks'] = [r for r in d['tasks'] if r['id'] != row['id']] + [row]
json.dump(d, open(p, 'w'), indent=2, ensure_ascii=False)
open(p, 'a').write("\n")
print("rows", len(d['tasks']))
