// Server-only eligibility and source metadata. Never use this record as a public response.
import { sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import { catalogJobSchema, companyJobSourceSchema, jobCatalogProviderSchema } from "../shared/jobCatalog";
import { jobDescriptionIdSchema } from "../shared/jobDescription";
import { jobsResultsJobSchema } from "../shared/jobsResults";
import { getDb } from "./db";

const unpaddedNonblank = (value: string) => value.trim().length > 0 && value === value.trim();
// Validate the original string before the shared URL parser can normalize padding.
const sourceUrlSchema = z.string().refine(value => value === value.trim(), "Expected an unpadded source URL")
  .pipe(jobsResultsJobSchema.shape.applyUrl);

export const jobDescriptionRecordSchema = z.strictObject({
  jobId: jobDescriptionIdSchema,
  companyId: jobDescriptionIdSchema,
  sourceId: jobDescriptionIdSchema,
  sourceCompanyId: jobDescriptionIdSchema,
  companyName: jobsResultsJobSchema.shape.companyName,
  companyStatus: z.literal("listed"),
  closedAt: z.null(),
  sourceStatus: z.literal("verified"),
  provider: jobCatalogProviderSchema,
  boardToken: companyJobSourceSchema.shape.boardToken.refine(unpaddedNonblank, "Expected an unpadded nonblank board token"),
  evidenceUrl: sourceUrlSchema,
  externalId: catalogJobSchema.shape.externalId.refine(unpaddedNonblank, "Expected an unpadded nonblank external ID"),
  applyUrl: sourceUrlSchema,
}).refine(record => record.companyId === record.sourceCompanyId, {
  path: ["sourceCompanyId"], message: "The source must belong to the job's company",
});
export type JobDescriptionRecord = z.infer<typeof jobDescriptionRecordSchema>;

/** execute supplies the raw mysql2 [rows, fields] tuple, validated below. */
export interface JobDescriptionDatabase {
  execute(statement: SQL): Promise<object>;
}
export interface JobDescriptionStore {
  get(jobId: number): Promise<JobDescriptionRecord | null>;
}
export class JobDescriptionStoreUnavailableError extends Error {
  constructor() {
    super("Job description storage is unavailable right now");
    this.name = "JobDescriptionStoreUnavailableError";
  }
}

const resultSchema = z.tuple([
  z.array(jobDescriptionRecordSchema).max(1),
  z.array(z.object({}).passthrough()),
]);

export function createJobDescriptionStore(options: {
  database?: () => Promise<JobDescriptionDatabase | null>;
} = {}): JobDescriptionStore {
  return {
    async get(jobId) {
      const parsedId = jobDescriptionIdSchema.parse(jobId);
      const database = await (options.database ?? productionDatabase)();
      if (!database) throw new JobDescriptionStoreUnavailableError();
      const result = await database.execute(sql`
        SELECT j.id AS jobId, j.companyId AS companyId, j.sourceId AS sourceId, s.companyId AS sourceCompanyId,
          c.name AS companyName, c.status AS companyStatus, j.closedAt AS closedAt, s.status AS sourceStatus,
          s.provider AS provider, s.boardToken AS boardToken, s.evidenceUrl AS evidenceUrl,
          j.externalId AS externalId, j.applyUrl AS applyUrl
        FROM catalogJobs j
        INNER JOIN companies c ON c.id = j.companyId
        INNER JOIN companyJobSources s ON s.id = j.sourceId AND s.companyId = j.companyId
        WHERE j.id = ${parsedId} AND j.closedAt IS NULL AND c.status = 'listed' AND s.status = 'verified'
        LIMIT 1`);
      const record = resultSchema.parse(result)[0][0];
      if (record && record.jobId !== parsedId) throw new Error("Job description record does not match the requested job");
      return record ?? null;
    },
  };
}

async function productionDatabase(): Promise<JobDescriptionDatabase | null> {
  const database = await getDb();
  return database ? { execute: statement => database.execute(statement) } : null;
}
