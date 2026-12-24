// GIVING-card (D-557): the strict giving-card contract, verified/reported rules and share line.
import { describe, expect, it } from "vitest";
import {
  GIVING_CARD_DEFAULT_SETTINGS, buildGivingCard, givingCardBackingText, givingCardCountLabel,
  givingCardHeadline, givingCardLinkedInShareHref, givingCardMetricDisplay, givingCardOwnerResponseSchema,
  givingCardPublicResponseSchema, givingCardSchema, givingCardSettingsSchema, givingCardShareLine,
  givingCardSummaryText, givingCardVisibleAt,
} from "./givingCard";

const NOW = new Date("2026-12-18T10:00:00.000Z");
const card = (over: Partial<Parameters<typeof buildGivingCard>[0][number]> = {}) => ({
  requestId: 1, atsReceiptVerified: false, referrerReport: null, seekerReport: null, ...over,
});
const fact = (referrer: string | null, seeker: string | null, shared = true, ats = false, id = 1) => card({
  requestId: id, atsReceiptVerified: ats,
  referrerReport: referrer ? { value: referrer as never } : null,
  seekerReport: seeker ? { value: seeker as never, shareWithPartner: shared } : null,
});

describe("giving card contract (D-557)", () => {
  it("is off by default, strict, and rejects unknown settings keys", () => {
    expect(GIVING_CARD_DEFAULT_SETTINGS.enabled).toBe(false);
    expect(givingCardSettingsSchema.parse(GIVING_CARD_DEFAULT_SETTINGS)).toEqual(GIVING_CARD_DEFAULT_SETTINGS);
    expect(givingCardSettingsSchema.safeParse({ ...GIVING_CARD_DEFAULT_SETTINGS, rank: 1 }).success).toBe(false);
    expect(givingCardSettingsSchema.safeParse({ enabled: true, showOnLink: true, showOnLinkedIn: true }).success).toBe(false);
  });

  it("keeps verified + reported equal to total and rejects invented totals", () => {
    const metric = { total: 3, verified: 1, reported: 2 };
    expect(givingCardSchema.safeParse({ counts: { referred: metric, interviews: metric, hired: metric }, asOf: "2026-12-18" }).success).toBe(true);
    expect(givingCardSchema.safeParse({ counts: { referred: { ...metric, total: 9 }, interviews: metric, hired: metric }, asOf: "2026-12-18" }).success).toBe(false);
    expect(givingCardSchema.safeParse({ counts: { referred: metric, interviews: metric, hired: metric }, asOf: "2026-13-40" }).success).toBe(false);
  });

  it("returns an honest zero card with no invented numbers", () => {
    const built = buildGivingCard([], NOW);
    expect(built).toEqual({
      counts: {
        referred: { total: 0, verified: 0, reported: 0 },
        interviews: { total: 0, verified: 0, reported: 0 },
        hired: { total: 0, verified: 0, reported: 0 },
      },
      asOf: "2026-12-18",
    });
    expect(givingCardHeadline(built)).toBe("Referred 0 \u00b7 0 interviews \u00b7 0 hired");
  });

  it("labels a referral verified only with an ATS receipt or both sides reporting it", () => {
    const built = buildGivingCard([
      fact("referred", "referred", true, false, 1),
      fact(null, null, true, true, 2),
      fact("referred", null, true, false, 3),
      fact(null, "referred", true, false, 4),
    ], NOW);
    expect(built.counts.referred).toEqual({ total: 4, verified: 2, reported: 2 });
    expect(givingCardBackingText(built.counts.referred)).toBe("2 verified, 2 reported");
  });

  it("requires both sides to verify an interview or hire, and counts one side as reported", () => {
    const built = buildGivingCard([
      fact("hired", "hired", true, true, 1),
      fact("interview", "interview", true, false, 2),
      fact("hired", null, true, false, 3),
      fact(null, "interview", true, false, 4),
    ], NOW);
    expect(built.counts.referred).toEqual({ total: 4, verified: 2, reported: 2 });
    expect(built.counts.interviews).toEqual({ total: 4, verified: 2, reported: 2 });
    expect(built.counts.hired).toEqual({ total: 2, verified: 1, reported: 1 });
  });

  it("ignores a seeker report the seeker did not share with the referrer", () => {
    const built = buildGivingCard([fact("hired", "hired", false, false, 1)], NOW);
    expect(built.counts.referred).toEqual({ total: 1, verified: 0, reported: 1 });
    expect(built.counts.interviews).toEqual({ total: 1, verified: 0, reported: 1 });
    expect(built.counts.hired).toEqual({ total: 1, verified: 0, reported: 1 });
  });

  it("does not count offer as a hire and keeps label wording truthful", () => {
    const built = buildGivingCard([fact("offer", "offer", true, false, 1)], NOW);
    expect(built.counts.hired.total).toBe(0);
    expect(built.counts.interviews.total).toBe(1);
    expect(givingCardCountLabel("interviews")).toBe("Interviews");
    expect(givingCardMetricDisplay("interviews", { total: 1, verified: 1, reported: 0 })).toBe("1 interview");
  });

  it("shows verified or reported on every count and builds a LinkedIn line with proof wording", () => {
    const built = buildGivingCard([
      fact("interview", "interview", true, true, 1),
      fact("hired", null, true, false, 2),
    ], NOW);
    expect(givingCardBackingText({ total: 2, verified: 2, reported: 0 })).toBe("verified");
    expect(givingCardBackingText({ total: 2, verified: 0, reported: 2 })).toBe("reported");
    expect(givingCardBackingText({ total: 0, verified: 0, reported: 0 })).toBe("reported");
    expect(givingCardSummaryText(built)).toBe(
      "Referred 2 (1 verified, 1 reported) \u00b7 2 interviews (1 verified, 1 reported) \u00b7 1 hired (reported)",
    );
    const line = givingCardShareLine(built, "https://skipwait.me/refer/acme/asia");
    expect(line).toContain("My SkipWait giving record:");
    expect(line).toContain("Referred 2 (1 verified, 1 reported)");
    expect(line).toContain("1 hired (reported)");
    expect(line).toContain("https://skipwait.me/refer/acme/asia");
    expect(givingCardLinkedInShareHref(line)).toBe(`https://www.linkedin.com/feed/?shareActive=true&text=${encodeURIComponent(line)}`);
    expect(() => givingCardShareLine(built, "javascript:alert(1)")).toThrow();
  });

  it("never adds a rank, score, badge or sort key to the public payload", () => {
    const built = buildGivingCard([], NOW);
    const publicPayload = givingCardPublicResponseSchema.parse({ card: built });
    expect(Object.keys(publicPayload.card).sort()).toEqual(["asOf", "counts"]);
    expect(publicPayload.card).not.toHaveProperty("rank");
    expect(publicPayload.card).not.toHaveProperty("score");
    expect(publicPayload.card).not.toHaveProperty("badge");
    expect(JSON.stringify(publicPayload)).not.toMatch(/rank|badge|score|leaderboard/i);
  });

  it("places the card only where the referrer opted in", () => {
    const settings = { enabled: true, showOnLink: false, showOnLinkedIn: true, showBesideName: true };
    expect(givingCardVisibleAt(settings, "link")).toBe(false);
    expect(givingCardVisibleAt(settings, "linkedin")).toBe(true);
    expect(givingCardVisibleAt(settings, "besideName")).toBe(true);
    expect(givingCardVisibleAt({ ...settings, enabled: false }, "besideName")).toBe(false);
  });

  it("validates the owner response shape with an optional share URL", () => {
    const built = buildGivingCard([], NOW);
    expect(givingCardOwnerResponseSchema.parse({ settings: GIVING_CARD_DEFAULT_SETTINGS, card: built, shareUrl: null }).shareUrl).toBeNull();
    expect(givingCardOwnerResponseSchema.parse({ settings: GIVING_CARD_DEFAULT_SETTINGS, card: built, shareUrl: "https://skipwait.me/p/asha" }).shareUrl).toBe("https://skipwait.me/p/asha");
    expect(givingCardOwnerResponseSchema.safeParse({ settings: GIVING_CARD_DEFAULT_SETTINGS, card: built, shareUrl: "not-a-url" }).success).toBe(false);
  });
});
