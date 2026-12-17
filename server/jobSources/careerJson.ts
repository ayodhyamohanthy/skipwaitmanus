import { z } from "zod";
import { catalogEmploymentTypeFromSource, catalogSalaryFields, parseGreenhouseLocation, type NormalizedCatalogJob } from "./greenhouse";
import { plainTextSnippet } from "./plainText";

export const careerLinkSchema = z.string().max(2_000).url().refine(value => {
  const url = new URL(value);
  return url.protocol === "https:" && !url.username && !url.password && !url.port;
}, "Expected a public HTTPS careers link");
export type CareerBoard = { name?: string; website?: string; jobs: NormalizedCatalogJob[] };
export const careerDate = (value?: string | null): string | null => {
  const date = value ? new Date(value) : null;
  return date && Number.isFinite(date.getTime()) ? date.toISOString() : null;
};
export function careerJob(input: {
  id: string; title: string; url: string; location?: string | null; locations?: string[];
  mode?: string | null; department?: string | null; description?: string | null; date?: string | null;
  employmentType?: string | null;
  salary?: { min?: number | null; max?: number | null; currency?: string | null; period?: string | null };
}): NormalizedCatalogJob {
  const parsed = parseGreenhouseLocation(input.location);
  const mode = input.mode?.toLowerCase() ?? "";
  const workMode = mode.includes("hybrid") ? "hybrid" : mode.includes("remote") ? "remote"
    : /on.?site/.test(mode) ? "onsite" : parsed.workMode;
  const salary = catalogSalaryFields(input.salary ?? {});
  const employmentType = catalogEmploymentTypeFromSource(input.employmentType);
  const hasSalary = salary.salaryMin !== null || salary.salaryMax !== null;
  return {
    externalId: input.id, title: plainTextSnippet(input.title, 300), applyUrl: careerLinkSchema.parse(input.url),
    rawLocation: input.location ?? null, locations: Array.from(new Set(input.locations ?? parsed.locations)),
    workMode, department: input.department ? plainTextSnippet(input.department, 200) : null,
    snippet: plainTextSnippet(input.description), publishedAt: careerDate(input.date),
    // JOBS-search-scale: only a structured field the reader actually has reaches these columns; otherwise omitted.
    ...(employmentType ? { employmentType } : {}),
    ...(hasSalary ? salary : {}),
  };
}
const optionalText = z.string().nullable().optional();
const workableSchema = z.object({ name: z.string().min(1).max(300), jobs: z.array(z.object({
  shortcode: z.string().min(1), title: z.string().min(1), url: careerLinkSchema,
  city: optionalText, country: optionalText, telecommuting: z.boolean().optional(), department: optionalText,
  published_on: optionalText, description: optionalText,
})).max(10_000) });
export function parseWorkableBoard(payload: unknown): CareerBoard {
  const board = workableSchema.parse(payload);
  return { name: board.name, jobs: board.jobs.map(job => careerJob({
    id: job.shortcode, title: job.title, url: job.url, location: [job.city, job.country].filter(Boolean).join(", "),
    mode: job.telecommuting ? "remote" : undefined, department: job.department, date: job.published_on, description: job.description,
  })) };
}
const bambooSchema = z.object({ meta: z.object({ totalCount: z.number().int().nonnegative() }), result: z.array(z.object({
  id: z.union([z.string().regex(/^\d+$/), z.number().int().positive()]), jobOpeningName: z.string().min(1),
  departmentLabel: optionalText, location: z.object({ city: optionalText, state: optionalText, country: optionalText }).nullable().optional(),
  isRemote: z.boolean().optional(),
})).max(10_000) });
export function parseBambooJobs(payload: unknown, origin: string): NormalizedCatalogJob[] {
  const board = bambooSchema.parse(payload);
  if (board.meta.totalCount !== board.result.length) throw new Error("incomplete_career_feed");
  return board.result.map(job => careerJob({ id: String(job.id), title: job.jobOpeningName, url: `${origin}/careers/${job.id}`,
    location: [job.location?.city, job.location?.state, job.location?.country].filter(Boolean).join(", "),
    department: job.departmentLabel, mode: job.isRemote ? "remote" : undefined,
  }));
}
const ripplingSchema = z.array(z.object({ uuid: z.string().min(1), name: z.string().min(1), url: careerLinkSchema,
  department: z.object({ label: z.string() }).nullable().optional(),
  workLocation: z.object({ label: z.string() }).nullable().optional(),
})).max(10_000);
export function parseRipplingJobs(payload: unknown): NormalizedCatalogJob[] {
  return ripplingSchema.parse(payload).map(job => careerJob({ id: job.uuid, title: job.name, url: job.url,
    location: job.workLocation?.label, department: job.department?.label,
  }));
}
const recruiteeSchema = z.object({ offers: z.array(z.object({
  id: z.number().int().positive(), title: z.string().min(1), company_name: optionalText, careers_url: careerLinkSchema,
  city: optionalText, country: optionalText, department: optionalText, description: optionalText,
  remote: z.boolean().optional(), hybrid: z.boolean().optional(), published_at: optionalText,
  status: z.string().optional(),
})).max(10_000) });
export function parseRecruiteeBoard(payload: unknown): CareerBoard {
  const board = recruiteeSchema.parse(payload);
  const jobs = board.offers.filter(job => job.status === undefined || job.status === "published");
  const names = Array.from(new Set(jobs.map(job => job.company_name).filter((name): name is string => Boolean(name))));
  return { name: names.length === 1 ? names[0] : undefined, jobs: jobs.map(job => careerJob({
    id: String(job.id), title: job.title, url: job.careers_url, location: [job.city, job.country].filter(Boolean).join(", "),
    department: job.department, mode: job.hybrid ? "hybrid" : job.remote ? "remote" : undefined,
    date: job.published_at, description: job.description,
  })) };
}
