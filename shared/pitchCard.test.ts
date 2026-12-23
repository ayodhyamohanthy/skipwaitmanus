// PITCH-card (D-556, packet docs/plans/FEATURE-map-gaps.md): one strict contract for the
// seeker's referral-ready pitch card. A card is edited per target role on the seeker's own
// device, is never uploaded, and never invents a fact (D-086): every field is the seeker's
// own words or a real profile fact returned by the prefill endpoint, and blanks stay blank.
// The 3-part factual brief builds on the PITCH-contracts slots (shared/pitchBuilder.ts).
import { describe, expect, it } from "vitest";
import { composePeerPitch } from "./pitchBuilder";
import {
  PITCH_CARD_LIMITS, PITCH_CARD_PATH, PITCH_CARD_STORAGE_KEY,
  buildPitchCard, composePitchCardText, parsePitchCardStore, pitchCardBriefSchema, pitchCardDraftSchema,
  pitchCardPrefillResponseSchema, pitchCardPrefillSchema, pitchCardSchema, pitchCardStoreSchema,
  pitchCardToReasons, removePitchCard, serializePitchCardStore, upsertPitchCard,
} from "./pitchCard";

const draft = (over: Record<string, unknown> = {}) => ({
  targetRole: "Senior Backend Engineer",
  skills: ["TypeScript", "Go"],
  currentCompany: "Acme",
  targetRoles: ["Senior Backend Engineer", "Staff Engineer"],
  location: "Bengaluru",
  noticePeriodDays: 30,
  brief: {
    shippedWork: "billing pipelines and reconciliation services",
    measurableImpact: "4M daily events at 99.98% SLA",
    whyThisTeam: "I want to work on the cloud platform's reliability push.",
  },
  ...over,
});

const SAVED_AT = "2026-12-18T10:00:00.000Z";

describe("pitchCard contract", () => {
  it("names its one route and its device storage key", () => {
    expect(PITCH_CARD_PATH).toBe("/api/pitch-card");
    expect(PITCH_CARD_STORAGE_KEY).toBe("skipwait:pitch-cards:v1");
  });

  it("builds a card whose composed brief is exactly the PITCH-contracts brief from the seeker's words", () => {
    const card = buildPitchCard(draft(), SAVED_AT);
    expect(card.composedBrief).toBe(composePeerPitch(draft().brief));
    expect(card.composedBrief).toContain("billing pipelines and reconciliation services");
    expect(card.composedBrief).toContain("4M daily events at 99.98% SLA");
    expect(card.savedAt).toBe(SAVED_AT);
  });

  it("requires all three brief slots: a partial brief never falls back to an invented sentence", () => {
    for (const slot of ["shippedWork", "measurableImpact", "whyThisTeam"] as const) {
      const partial = draft();
      const broken = { ...partial, brief: { ...partial.brief, [slot]: "   " } };
      expect(pitchCardDraftSchema.safeParse(broken).success).toBe(false);
      expect(() => buildPitchCard(broken, SAVED_AT)).toThrow();
    }
    // The builder's fallback strings must never reach a card.
    expect(() => buildPitchCard(draft({ brief: { shippedWork: "", measurableImpact: "x", whyThisTeam: "y" } }), SAVED_AT)).toThrow();
  });

  it("allows null optional facts and invents nothing for them", () => {
    const card = buildPitchCard(draft({ currentCompany: null, location: null, noticePeriodDays: null, skills: [], targetRoles: [] }), SAVED_AT);
    expect(card.currentCompany).toBeNull();
    expect(card.location).toBeNull();
    expect(card.noticePeriodDays).toBeNull();
    const text = composePitchCardText(card);
    expect(text).toContain("Referral card: Senior Backend Engineer");
    expect(text).not.toMatch(/Current company:|Location:|Notice period:|Skills:|Target roles:/);
  });

  it("rejects markup, control characters, empty nullable strings, duplicates and over-limit lists", () => {
    expect(pitchCardDraftSchema.safeParse(draft({ targetRole: "<b>Engineer</b>" })).success).toBe(false);
    expect(pitchCardDraftSchema.safeParse(draft({ location: "Bengaluru\u0007" })).success).toBe(false);
    expect(pitchCardDraftSchema.safeParse(draft({ currentCompany: "" })).success).toBe(false);
    expect(pitchCardDraftSchema.safeParse(draft({ skills: ["Go", "go"] })).success).toBe(false);
    expect(pitchCardDraftSchema.safeParse(draft({ targetRoles: ["Engineer", "engineer"] })).success).toBe(false);
    expect(pitchCardDraftSchema.safeParse(draft({ skills: Array.from({ length: PITCH_CARD_LIMITS.skills + 1 }, (_, i) => `skill-${i}`) })).success).toBe(false);
    expect(pitchCardDraftSchema.safeParse(draft({ targetRoles: Array.from({ length: PITCH_CARD_LIMITS.targetRoles + 1 }, (_, i) => `role-${i}`) })).success).toBe(false);
    expect(pitchCardDraftSchema.safeParse(draft({ noticePeriodDays: -1 })).success).toBe(false);
    expect(pitchCardDraftSchema.safeParse(draft({ noticePeriodDays: 366 })).success).toBe(false);
    expect(pitchCardDraftSchema.safeParse(draft({ noticePeriodDays: 2.5 })).success).toBe(false);
    expect(pitchCardDraftSchema.safeParse(draft({ extraField: true })).success).toBe(false);
    expect(pitchCardDraftSchema.safeParse(draft({ brief: { ...draft().brief, shippedWork: "x".repeat(PITCH_CARD_LIMITS.briefSlot + 1) } })).success).toBe(false);
  });

  it("rejects a stored card whose composedBrief was changed by hand", () => {
    const card = buildPitchCard(draft(), SAVED_AT);
    expect(pitchCardSchema.safeParse(card).success).toBe(true);
    expect(pitchCardSchema.safeParse({ ...card, composedBrief: "I led everything and got hired." }).success).toBe(false);
  });

  it("composes the forwardable text deterministically and formats the notice period honestly", () => {
    const card = buildPitchCard(draft(), SAVED_AT);
    const text = composePitchCardText(card);
    expect(text).toBe(composePitchCardText(card));
    expect(text).toContain("Referral card: Senior Backend Engineer");
    expect(text).toContain("Skills: TypeScript, Go");
    expect(text).toContain("Current company: Acme");
    expect(text).toContain("Target roles: Senior Backend Engineer, Staff Engineer");
    expect(text).toContain("Location: Bengaluru");
    expect(text).toContain("Notice period: 30 days");
    expect(text).toContain(`Brief: ${card.composedBrief}`);
    expect(composePitchCardText(buildPitchCard(draft({ noticePeriodDays: 0 }), SAVED_AT))).toContain("Notice period: Immediate");
    expect(composePitchCardText(buildPitchCard(draft({ noticePeriodDays: 1 }), SAVED_AT))).toContain("Notice period: 1 day\n");
    expect(composePitchCardText(buildPitchCard(draft({ noticePeriodDays: 1 }), SAVED_AT))).not.toContain("1 days");
  });

  it("gives the request form the three brief slots clipped to WHY_ME_MAX, adding no words", () => {
    const card = buildPitchCard(draft({
      brief: {
        shippedWork: "Shipped ".concat("x".repeat(200)),
        measurableImpact: "Cut latency 40% across three services",
        whyThisTeam: "The platform team's reliability work is the problem I want.",
      },
    }), SAVED_AT);
    const reasons = pitchCardToReasons(card);
    expect(reasons).toHaveLength(3);
    for (const reason of reasons) expect(reason.length).toBeLessThanOrEqual(140);
    expect(reasons[1]).toBe("Cut latency 40% across three services");
    expect(card.brief.shippedWork.startsWith(reasons[0])).toBe(true);
    expect(pitchCardBriefSchema.safeParse(card.brief).success).toBe(true);
  });

  it("round-trips the device store, drops corrupt stores, replaces by target role and caps the count", () => {
    const first = buildPitchCard(draft(), SAVED_AT);
    const second = buildPitchCard(draft({ targetRole: "Staff Engineer" }), SAVED_AT);
    const raw = serializePitchCardStore([first, second]);
    expect(parsePitchCardStore(raw).map(card => card.targetRole)).toEqual(["Senior Backend Engineer", "Staff Engineer"]);
    expect(parsePitchCardStore(null)).toEqual([]);
    expect(parsePitchCardStore("not json")).toEqual([]);
    expect(parsePitchCardStore(JSON.stringify({ version: 2, cards: [first] }))).toEqual([]);
    expect(parsePitchCardStore(JSON.stringify({ version: 1, cards: [{ ...first, composedBrief: "invented" }] }))).toEqual([]);

    const replaced = upsertPitchCard([first], buildPitchCard(draft({ targetRole: "senior backend engineer", location: "Pune" }), "2026-12-18T11:00:00.000Z"));
    expect(replaced).toHaveLength(1);
    expect(replaced[0]!.location).toBe("Pune");
    expect(removePitchCard(replaced, "SENIOR BACKEND ENGINEER")).toEqual([]);

    let cards = [] as ReturnType<typeof parsePitchCardStore>;
    for (let index = 0; index < PITCH_CARD_LIMITS.cards + 2; index += 1) {
      cards = upsertPitchCard(cards, buildPitchCard(draft({ targetRole: `Role ${index}` }), `2026-12-18T10:00:${String(index).padStart(2, "0")}.000Z`));
    }
    expect(cards).toHaveLength(PITCH_CARD_LIMITS.cards);
    expect(cards.some(card => card.targetRole === "Role 0")).toBe(false);
    expect(cards.some(card => card.targetRole === `Role ${PITCH_CARD_LIMITS.cards + 1}`)).toBe(true);
    expect(pitchCardStoreSchema.safeParse(JSON.parse(serializePitchCardStore(cards))).success).toBe(true);
  });

  it("bounds the prefill response, allowing honest empties and refusing markup or over-limit lists", () => {
    const empty = { prefill: { skills: [], currentCompany: null, targetRoles: [], location: null } };
    expect(pitchCardPrefillResponseSchema.safeParse(empty).success).toBe(true);
    expect(pitchCardPrefillSchema.safeParse({ skills: ["TypeScript"], currentCompany: "Acme", targetRoles: ["Product Manager"], location: "Pune" }).success).toBe(true);
    expect(pitchCardPrefillSchema.safeParse({ ...empty.prefill, skills: ["<script>"] }).success).toBe(false);
    expect(pitchCardPrefillSchema.safeParse({ ...empty.prefill, location: "x".repeat(121) }).success).toBe(false);
    expect(pitchCardPrefillResponseSchema.safeParse({ prefill: { ...empty.prefill, extra: true } }).success).toBe(false);
  });
});
