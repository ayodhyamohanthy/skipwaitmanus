import { describe, expect, it } from "vitest";
import {
  JOB_DESCRIPTION_CACHE_TTL_MS,
  JOB_DESCRIPTION_LIMITS,
  JOB_FULL_DESCRIPTION_ENABLED,
  jobDescriptionBlockSchema,
  jobDescriptionIdSchema,
  jobDescriptionParamsSchema,
  jobDescriptionResponseSchema,
  type JobDescriptionBlock,
  type JobDescriptionResponse,
  type JobDescriptionUnavailableReason,
} from "./jobDescription";

const blocks: JobDescriptionBlock[] = [
  { type: "heading", level: 2, text: "工程師 · مهندس · अभियंता" },
  { type: "paragraph", text: "Build <T> tools; latency < 100 ms && throughput > 10. 👩🏽‍💻\nKeep the original wording." },
  { type: "list", ordered: false, items: ["C++ & TypeScript", "Remote — São Paulo"] },
  { type: "list", ordered: true, items: ["Design", "Ship"] },
];
const available = {
  state: "available", jobId: 7, companyName: "Example Labs",
  sourceUrl: "https://careers.example.com/jobs/7",
  readAt: "2026-12-06T12:00:00.000Z", expiresAt: "2026-12-06T12:15:00.000Z", blocks,
} satisfies JobDescriptionResponse;
const reasons = [
  "policy_disallowed", "source_unavailable", "posting_removed", "no_description",
  "invalid_content", "over_cap", "timeout", "busy", "unsupported_source",
] as const satisfies readonly JobDescriptionUnavailableReason[];

describe("job description contract (SEARCH-full-description)", () => {
  it("ships the feature on (SEARCH-full-description-release) with a finite fifteen-minute content budget", () => {
    expect(JOB_FULL_DESCRIPTION_ENABLED).toBe(true);
    expect(JOB_DESCRIPTION_CACHE_TTL_MS).toBe(900_000);
    expect(JOB_DESCRIPTION_LIMITS).toEqual({
      maxBlocks: 256, maxListItems: 128, maxBlockTextChars: 16_000,
      maxListItemChars: 8_000, maxTotalTextChars: 100_000,
    });
    for (const limit of Object.values(JOB_DESCRIPTION_LIMITS)) {
      expect(Number.isSafeInteger(limit) && limit > 0).toBe(true);
    }
  });

  it("round-trips complete text and provenance without trimming or rewriting Unicode", () => {
    const response = { ...available, blocks: [...blocks, { type: "paragraph", text: "  Café e\u0301\n\t日本語  " }] };
    expect(jobDescriptionResponseSchema.parse(JSON.parse(JSON.stringify(response)))).toEqual(response);
  });

  it.each([2, 3, 4])("accepts heading level %i and preserves literal markup as text", level => {
    const heading = { type: "heading", level, text: '<script>alert("literal text")</script> <T>' };
    expect(jobDescriptionBlockSchema.parse(heading)).toEqual(heading);
  });

  it.each(reasons)("round-trips unavailable reason %s without invented provenance", reason => {
    const response = { state: "unavailable", jobId: 7, reason } satisfies JobDescriptionResponse;
    expect(jobDescriptionResponseSchema.parse(JSON.parse(JSON.stringify(response)))).toEqual(response);
  });

  it.each([1, 7, Number.MAX_SAFE_INTEGER])("accepts safe numeric catalog ID %s and its canonical route string", id => {
    expect(jobDescriptionIdSchema.parse(id)).toBe(id);
    expect(jobDescriptionParamsSchema.parse({ id: String(id) })).toEqual({ id });
    expect(jobDescriptionResponseSchema.parse({ ...available, jobId: id }).jobId).toBe(id);
    expect(jobDescriptionResponseSchema.parse({ state: "unavailable", jobId: id, reason: "busy" }).jobId).toBe(id);
  });

  it.each([0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1, NaN, Infinity, -Infinity, "7", null, undefined, true, [], {}])(
    "refuses nonpositive, unsafe or nonnumeric catalog ID %j", id => {
      expect(jobDescriptionIdSchema.safeParse(id).success).toBe(false);
      expect(jobDescriptionResponseSchema.safeParse({ ...available, jobId: id }).success).toBe(false);
      expect(jobDescriptionResponseSchema.safeParse({ state: "unavailable", jobId: id, reason: "busy" }).success).toBe(false);
    },
  );

  it.each([
    "", "0", "00", "01", "-1", "+1", "1.0", "1e0", "1E3", "0x7", "1_000",
    " 7", "7 ", "7\n", "7\r", "7\t", "٧", "7abc", "lever:7",
    "9007199254740992", "9007199254740993", "10000000000000000", 7, null, undefined, ["7"], {},
  ])("refuses noncanonical route ID %j", id => {
    expect(jobDescriptionParamsSchema.safeParse({ id }).success).toBe(false);
  });

  it("refuses unknown params and a missing route ID", () => {
    expect(jobDescriptionParamsSchema.safeParse({ id: "7", url: available.sourceUrl }).success).toBe(false);
    expect(jobDescriptionParamsSchema.safeParse({}).success).toBe(false);
  });

  it.each(["http://careers.example.com/job", "https://careers.example.com/工程師?lang=ja#details"])(
    "accepts the existing careers-link format %s", sourceUrl => {
      expect(jobDescriptionResponseSchema.parse({ ...available, sourceUrl }).state).toBe("available");
    },
  );

  it.each([
    "", "javascript:alert(1)", "data:text/html,test", "ftp://careers.example.com/job", "/jobs/7",
    "//careers.example.com/job", "https://user:password@careers.example.com/job",
    "https://user@careers.example.com/job", "https://:password@careers.example.com/job",
    " https://careers.example.com/job", "https://careers.example.com/job\n",
    `https://careers.example.com/${"x".repeat(2_048)}`, null,
  ])("refuses unsafe or malformed source link %j", sourceUrl => {
    expect(jobDescriptionResponseSchema.safeParse({ ...available, sourceUrl }).success).toBe(false);
  });

  it("uses the existing bounded company name contract", () => {
    expect(jobDescriptionResponseSchema.parse({ ...available, companyName: "企".repeat(160) }).state).toBe("available");
    for (const companyName of ["", "x".repeat(161), null, 7]) {
      expect(jobDescriptionResponseSchema.safeParse({ ...available, companyName }).success).toBe(false);
    }
  });

  it("requires actual text blocks, known heading levels and a boolean list order", () => {
    for (const block of [
      { type: "heading", level: 1, text: "Title" }, { type: "heading", level: 5, text: "Title" },
      { type: "heading", level: "2", text: "Title" }, { type: "heading", text: "Title" },
      { type: "paragraph", text: "" }, { type: "paragraph", text: " \n\t" },
      { type: "paragraph", text: 7 }, { type: "paragraph" },
      { type: "list", ordered: "false", items: ["Text"] }, { type: "list", items: ["Text"] },
      { type: "list", ordered: false, items: [] }, { type: "list", ordered: false, items: [""] },
      { type: "list", ordered: false, items: [" \n"] }, { type: "list", ordered: false, items: [{ text: "Text" }] },
      { type: "html", text: "Text" }, { type: "image", src: available.sourceUrl }, null,
    ]) expect(jobDescriptionBlockSchema.safeParse(block).success).toBe(false);
    for (const invalidBlocks of [[], "Text", null, [{ type: "paragraph", text: "" }]]) {
      expect(jobDescriptionResponseSchema.safeParse({ ...available, blocks: invalidBlocks }).success).toBe(false);
    }
  });

  it("rejects unknown fields on every block variant instead of stripping executable structure", () => {
    for (const block of blocks) {
      for (const extra of [{ html: "<b>text</b>" }, { href: available.sourceUrl }, { attributes: {} }, { children: [] }, { extra: true }]) {
        expect(jobDescriptionBlockSchema.safeParse({ ...block, ...extra }).success).toBe(false);
        expect(jobDescriptionResponseSchema.safeParse({ ...available, blocks: [{ ...block, ...extra }] }).success).toBe(false);
      }
    }
    expect(jobDescriptionBlockSchema.safeParse({ type: "paragraph", text: "Text", level: 2 }).success).toBe(false);
    expect(jobDescriptionBlockSchema.safeParse({ type: "heading", level: 2, text: "Text", ordered: false }).success).toBe(false);
    expect(jobDescriptionBlockSchema.safeParse({ type: "list", ordered: false, items: ["Text"], text: "Text" }).success).toBe(false);
  });

  it("accepts each text limit and refuses one character above it", () => {
    for (const type of ["heading", "paragraph"] as const) {
      const block = { type, level: 2, text: "x".repeat(16_000) };
      const value = type === "heading" ? block : { type, text: block.text };
      expect(jobDescriptionBlockSchema.parse(value)).toEqual(value);
      expect(jobDescriptionBlockSchema.safeParse({ ...value, text: `${value.text}x` }).success).toBe(false);
    }
    const list = { type: "list", ordered: false, items: ["x".repeat(8_000)] };
    expect(jobDescriptionBlockSchema.parse(list)).toEqual(list);
    expect(jobDescriptionBlockSchema.safeParse({ ...list, items: ["x".repeat(8_001)] }).success).toBe(false);
  });

  it("bounds list and block counts without truncating", () => {
    const list = { type: "list", ordered: false, items: Array.from({ length: 128 }, () => "Item") };
    expect(jobDescriptionBlockSchema.parse(list)).toEqual(list);
    expect(jobDescriptionBlockSchema.safeParse({ ...list, items: [...list.items, "Item"] }).success).toBe(false);
    const response = { ...available, blocks: Array.from({ length: 256 }, () => blocks[0]) };
    expect(jobDescriptionResponseSchema.parse(response)).toEqual(response);
    expect(jobDescriptionResponseSchema.safeParse({ ...response, blocks: [...response.blocks, blocks[0]] }).success).toBe(false);
  });

  it("counts headings, paragraphs and every list item toward the aggregate limit", () => {
    const exact: JobDescriptionBlock[] = [
      { type: "heading", level: 2, text: "x".repeat(16_000) },
      { type: "paragraph", text: "x".repeat(16_000) },
      { type: "list", ordered: false, items: Array.from({ length: 8 }, () => "x".repeat(8_000)) },
      { type: "paragraph", text: "x".repeat(4_000) },
    ];
    const response = { ...available, blocks: exact };
    expect(jobDescriptionResponseSchema.parse(response)).toEqual(response);
    const over = [...exact.slice(0, 3), { type: "paragraph", text: "x".repeat(4_001) }];
    expect(jobDescriptionResponseSchema.safeParse({ ...available, blocks: over }).success).toBe(false);
  });

  it("accepts leap days and a positive cache lifetime up to fifteen minutes", () => {
    for (const expiresAt of ["2026-12-06T12:00:00.001Z", available.expiresAt]) {
      expect(jobDescriptionResponseSchema.parse({ ...available, expiresAt }).state).toBe("available");
    }
    const leap = { ...available, readAt: "2028-02-29T23:55:00.000Z", expiresAt: "2028-03-01T00:10:00.000Z" };
    expect(jobDescriptionResponseSchema.parse(leap)).toEqual(leap);
  });

  it.each([
    "yesterday", "2026-02-29T12:00:00.000Z", "2026-04-31T12:00:00.000Z", "2026-13-01T12:00:00.000Z",
    "2026-12-00T12:00:00.000Z", "2026-12-06T24:00:00.000Z", "2026-12-06T12:60:00.000Z",
    "2026-12-06T12:00:60.000Z", "2026-12-06T12:00:00.000+00:00", "2026-12-06T12:00:00.000",
    "2026-12-06T12:00:00Z", "2026-12-06T12:00:00.0001Z", "2026-12-06T12:00:00.000Z\n", 0, null,
  ])("refuses noncanonical or impossible UTC timestamp %j", timestamp => {
    expect(jobDescriptionResponseSchema.safeParse({ ...available, readAt: timestamp }).success).toBe(false);
    expect(jobDescriptionResponseSchema.safeParse({ ...available, expiresAt: timestamp }).success).toBe(false);
  });

  it.each(["2026-12-06T12:00:00.000Z", "2026-12-06T11:59:59.999Z", "2026-12-06T12:15:00.001Z"])(
    "refuses equal, reversed or over-TTL expiration %s", expiresAt => {
      expect(jobDescriptionResponseSchema.safeParse({ ...available, expiresAt }).success).toBe(false);
    },
  );

  it("requires complete available provenance and rejects unrecognized states or reasons", () => {
    for (const key of Object.keys(available)) {
      const missing = Object.fromEntries(Object.entries(available).filter(([field]) => field !== key));
      expect(jobDescriptionResponseSchema.safeParse(missing).success).toBe(false);
    }
    for (const invalid of [{ state: "loading" }, { reason: "busy" }, { html: "Text" }, { provider: "lever" }, { extra: true }]) {
      expect(jobDescriptionResponseSchema.safeParse({ ...available, ...invalid }).success).toBe(false);
    }
    for (const reason of ["unknown", "", null, 7]) {
      expect(jobDescriptionResponseSchema.safeParse({ state: "unavailable", jobId: 7, reason }).success).toBe(false);
    }
    expect(jobDescriptionResponseSchema.safeParse({ state: "unavailable", jobId: 7 }).success).toBe(false);
  });

  it("forbids content, timestamps and source or employer provenance on unavailable responses", () => {
    const response = { state: "unavailable", jobId: 7, reason: "timeout" };
    for (const extra of [
      { companyName: available.companyName }, { sourceUrl: available.sourceUrl }, { readAt: available.readAt },
      { expiresAt: available.expiresAt }, { blocks }, { provider: "lever" }, { sourceId: 1 }, { extra: true },
    ]) expect(jobDescriptionResponseSchema.safeParse({ ...response, ...extra }).success).toBe(false);
  });
});
