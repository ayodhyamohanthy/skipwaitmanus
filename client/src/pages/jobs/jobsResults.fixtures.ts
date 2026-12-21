import type { JobsResultsJob, JobsResultsResponse } from "@shared/jobsResults";

// Synthetic fixtures only. Never imported by a runtime page.
export const resultJob = (id = 1, changes: Partial<JobsResultsJob> = {}): JobsResultsJob => ({
  id, companySlug: "synthetic", companyName: "Synthetic Co", title: `Platform Engineer ${id}`,
  locations: ["London"], workMode: "hybrid", department: "Platform", jobFunction: "Engineering",
  level: 5, applyUrl: `https://careers.synthetic.example/jobs/${id}`, snippet: "Build reliable systems.",
  publishedAt: "2026-12-01T12:00:00.000Z", referrerPresence: "none",
  employmentType: null, postedSalary: null, ...changes,
});

export const fixtureJobs = Array.from({ length: 25 }, (_, index) => resultJob(index + 1));
export const resultPage = (changes: Partial<JobsResultsResponse> = {}): JobsResultsResponse => ({
  jobs: [resultJob(), resultJob(2, { title: "プロダクト開発エンジニア", locations: ["東京都千代田区"], workMode: "unknown", publishedAt: null, referrerPresence: "present" })],
  total: 2, nextOffset: null,
  facets: {
    locations: { London: 14, "東京都千代田区": 3 },
    companies: [{ slug: "synthetic", name: "Synthetic Co", count: 14 }, { slug: "other", name: "Other Co", count: 3 }],
    workModes: { hybrid: 9, unknown: 3 },
    levels: { "5": 16 },
    functions: { Engineering: 16 },
    posted: { day: 4, week: 12, month: 16 },
    employmentTypes: { full_time: 11, contract: 5 },
    postedSalary: { posted: 8 },
    referrer: { verified: 3 },
    industries: { Technology: 12, Design: 4 },
  },
  ...changes,
});

export const jsonResponse = (page: object, status = 200) => new Response(JSON.stringify(page), {
  status, headers: { "content-type": "application/json" },
});
