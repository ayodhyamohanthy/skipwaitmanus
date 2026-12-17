// Healthy public-source evidence only. Ownership/liveness and current directory
// visibility must still be proven by trusted callers before admission and serving.
import { createHash } from "node:crypto";
import { types } from "node:util";
import { z } from "zod";
import {
  COMPANY_SEO_MAX_BYTES, companySeoIdentitySchema, companySeoJobSchema, companySeoSourceSchema,
  createCompanySeoDocumentSchema, createCompanySeoPublicationSchema,
} from "../shared/companySeo";

const INVALID = "Invalid company SEO snapshot";
const timestamp = companySeoSourceSchema.shape.checkedAt;
// This order, together with the shared nested schemas' order, is the v1 wire format.
const snapshotShape = z.strictObject({
  version: z.literal(1), state: z.enum(["ready", "empty"]), identity: companySeoIdentitySchema,
  canonicalPath: z.string(), name: z.string(), officialWebsite: z.string(),
  jobs: z.array(companySeoJobSchema).max(50), sources: z.array(companySeoSourceSchema).max(20),
  checkedAt: timestamp, total: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER), truncated: z.boolean(),
  generatedAt: timestamp, validUntil: timestamp, digest: z.string().regex(/^[a-f0-9]{64}$/),
});
export type CompanySeoSnapshotPayload = z.infer<typeof snapshotShape>;
export type CompanySeoSnapshotInput = Omit<CompanySeoSnapshotPayload, "digest">;
const inputShape = snapshotShape.omit({ digest: true });

/** Reject values JSON would discard/coerce BEFORE a schema can project them away.
 * No getters/toJSON are invoked, and only plain objects and dense arrays pass.
 * The bounded v1 shape needs at most four nested levels, not arbitrary recursion. */
function assertJsonData<T>(value: T, ancestors = new Set<object>(), depth = 0): void {
  if (types.isProxy(value)) throw new Error(INVALID);
  if (value === null || typeof value === "string" || typeof value === "boolean") return;
  if (typeof value === "number" && Number.isFinite(value) && !Object.is(value, -0)) return;
  if (typeof value !== "object" || depth > 8 || ancestors.has(value)) throw new Error(INVALID);
  const array = Array.isArray(value), prototype = Object.getPrototypeOf(value);
  if (array ? prototype !== Array.prototype : prototype !== Object.prototype && prototype !== null) throw new Error(INVALID);
  const keys = Reflect.ownKeys(value);
  if (array) {
    if (keys.length !== value.length + 1) throw new Error(INVALID);
    for (let index = 0; index < value.length; index++)
      if (!Object.prototype.hasOwnProperty.call(value, index)) throw new Error(INVALID);
  }
  ancestors.add(value);
  for (const key of keys) {
    if (array && key === "length") continue;
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (typeof key !== "string" || !descriptor || !descriptor.enumerable || !("value" in descriptor)) throw new Error(INVALID);
    assertJsonData(descriptor.value, ancestors, depth + 1);
  }
  ancestors.delete(value);
}

const jsonObjectSchema = z.custom<object>(value => {
  try {
    if (value === null || typeof value !== "object" || types.isProxy(value) || Array.isArray(value)) return false;
    assertJsonData(value);
    return true;
  } catch { return false; }
}, INVALID);

/** SHA-256 of UTF-8 JSON in this exact order. Array order IS content, including
 * source/job/location order. Only top-level checkedAt/generatedAt/validUntil,
 * source checkedAt and digest are excluded. Aggregates/verdicts are never inputs.
 * Always call after strict parsing, so nested property insertion order is inert. */
function contentDigest(snapshot: CompanySeoSnapshotInput): string {
  const content = {
    version: snapshot.version, state: snapshot.state, identity: snapshot.identity,
    canonicalPath: snapshot.canonicalPath, name: snapshot.name, officialWebsite: snapshot.officialWebsite,
    jobs: snapshot.jobs,
    sources: snapshot.sources.map(source => ({ key: source.key, provider: source.provider, boardUrl: source.boardUrl })),
    total: snapshot.total, truncated: snapshot.truncated,
  };
  return createHash("sha256").update(JSON.stringify(content), "utf8").digest("hex");
}

/** Clock is sampled once on EVERY parse. The shared public contract owns all
 * evidence/URL/reference/total/time invariants; synthetic aggregates are transient.
 * Reserve the ready publication envelope with canonical millisecond lastmod.
 * Serving must reparse again after joining fresh optional presence/demand. */
export function createCompanySeoSnapshotSchema(clock: () => number) {
  return jsonObjectSchema.pipe(snapshotShape).superRefine((snapshot, ctx) => {
    const reject = () => ctx.addIssue({ code: "custom", message: INVALID });
    try {
      const nowMs = clock();
      if (Buffer.byteLength(JSON.stringify(snapshot), "utf8") > COMPANY_SEO_MAX_BYTES) { reject(); return; }
      const publicDocument = { ...snapshot, presence: "unknown" as const, indexable: snapshot.state === "ready" };
      // Ready snapshots validate through the publication contract once (it embeds the
      // document schema); empty snapshots have no publication and validate as a document.
      const valid = snapshot.state === "ready"
        ? createCompanySeoPublicationSchema(() => nowMs).safeParse({
          version: 1, document: publicDocument, lastmod: new Date(Date.parse(snapshot.generatedAt)).toISOString(),
        }).success
        : createCompanySeoDocumentSchema(() => nowMs).safeParse(publicDocument).success;
      if (!valid) { reject(); return; }
      if (snapshot.digest !== contentDigest(snapshot)) reject();
    } catch { reject(); }
  });
}

/** Strict input admission precedes projection/hashing; failures expose no raw
 * fields, URLs, provider content or parser details. This function never writes. */
export function serializeCompanySeoSnapshot(input: CompanySeoSnapshotInput, nowMs: number): {
  payload: CompanySeoSnapshotPayload; json: string; digest: string;
} {
  try {
    const parsed = jsonObjectSchema.pipe(inputShape).parse(input);
    const payload = createCompanySeoSnapshotSchema(() => nowMs).parse({ ...parsed, digest: contentDigest(parsed) });
    return { payload, json: JSON.stringify(payload), digest: payload.digest };
  } catch { throw new Error(INVALID); }
}

/** A digest detects accidental corruption/tampering, NOT source authenticity.
 * Expired retained rows are diagnostic input only, never healthy publication. */
export function parseCompanySeoSnapshot(value: object | string, nowMs: number): CompanySeoSnapshotPayload {
  try {
    if (typeof value === "string" && Buffer.byteLength(value, "utf8") > COMPANY_SEO_MAX_BYTES) throw new Error(INVALID);
    return createCompanySeoSnapshotSchema(() => nowMs).parse(typeof value === "string" ? JSON.parse(value) : value);
  } catch { throw new Error(INVALID); }
}
