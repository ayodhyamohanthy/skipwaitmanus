import { describe, expect, it, vi } from "vitest";
import { HI_GUIDES } from "./guidesHi";
import { HI_TWINS, hreflangFor, isHindiPath } from "../../../shared/hreflang";
import { guideFor } from "./guides";
import { PUBLIC_ROUTES, publicRoute } from "../../../shared/publicRoutes";
import { FREE_ALLOWANCE_REQUIRES_VERIFIED_CARD } from "../../../shared/planFamily";

describe("Hindi guides", () => {
  it("each Hindi guide has a registered route, an English twin and a pair in the hreflang table", () => {
    for (const guide of HI_GUIDES) {
      const route = publicRoute(guide.route);
      expect(route?.lang, guide.route).toBe("hi");
      expect(guideFor(guide.twin), guide.twin).toBeDefined();
      expect(HI_TWINS.some(pair => pair.hi === guide.route && pair.en === guide.twin)).toBe(true);
      expect(guide.sections.length).toBeGreaterThanOrEqual(4);
      expect(route!.description.length).toBeLessThanOrEqual(160);
    }
    expect(HI_GUIDES).toHaveLength(HI_TWINS.length);
  });

  it("lists self, twin and x-default for both sides of a pair, and only Hindi routes carry lang", () => {
    for (const pair of HI_TWINS) {
      for (const path of [pair.en, pair.hi]) {
        const entries = hreflangFor(path)!;
        expect(entries).toContainEqual({ hreflang: "en", path: pair.en });
        expect(entries).toContainEqual({ hreflang: "hi", path: pair.hi });
        expect(entries[entries.length - 1]).toEqual({ hreflang: "x-default", path: pair.en });
      }
    }
    for (const route of PUBLIC_ROUTES) expect(route.lang === "hi").toBe(isHindiPath(route.route));
  });

  it("makes no unverified claim: no rupee amounts, no checkout provider, no rivals", () => {
    const text = JSON.stringify(HI_GUIDES);
    expect(text).not.toMatch(/₹|रुपये|रुपए|रुपया|Rs\.?\s?\d|Razorpay|LinkedIn Premium|Naukri|Indeed/i);
  });
});

// MONEY-free-card-claims-hi (D-270000, D-150000, D-219 (3), D-079, D-1259): production unlocks the free allowance
// only after a verified card, so every free-allowance claim in the Hindi guides carries "सत्यापित कार्ड के साथ" while
// the production mirror requires it; with the mirror off the copy reverts byte-for-byte to today's wording.
describe("Hindi guides state the verified-card free allowance (D-270000)", () => {
  const claim = /हर महीने\s*3\s*रेफरल\s*मुफ्त\s*हैं/g;

  it("carries the condition on every free-allowance claim while the mirror requires it", () => {
    expect(FREE_ALLOWANCE_REQUIRES_VERIFIED_CARD).toBe(true);
    const text = JSON.stringify(HI_GUIDES);
    const claims = text.match(claim) ?? [];
    expect(claims).toHaveLength(2);
    expect(text.match(/सत्यापित कार्ड के साथ हर महीने 3 रेफरल मुफ्त हैं/g) ?? []).toHaveLength(2);
    expect(text).not.toMatch(/बिना कार्ड|कार्ड की ज़रूरत नहीं|कार्ड की जरूरत नहीं/);
  });

  it("keeps the rest of each sentence and the no-guarantee line unchanged", () => {
    const text = JSON.stringify(HI_GUIDES);
    expect(text).toContain("सत्यापित कार्ड के साथ हर महीने 3 रेफरल मुफ्त हैं, और भेजने से पहले कीमत दिखती है। किसी रेफरल या इंटरव्यू की गारंटी नहीं है।");
  });

  it("reverts to byte-for-byte old wording when the mirror is off", async () => {
    const onText = JSON.stringify(HI_GUIDES);
    vi.resetModules();
    vi.doMock("../../../shared/planFamily", async importOriginal => ({
      ...await importOriginal<typeof import("../../../shared/planFamily")>(),
      FREE_ALLOWANCE_REQUIRES_VERIFIED_CARD: false,
    }));
    try {
      const mod = await import("./guidesHi");
      const offText = JSON.stringify(mod.HI_GUIDES);
      expect(offText).toBe(onText.split("सत्यापित कार्ड के साथ ").join(""));
      expect(offText).toContain("हर महीने 3 रेफरल मुफ्त हैं, और भेजने से पहले कीमत दिखती है।");
      expect(offText).not.toContain("कार्ड");
    } finally {
      vi.doUnmock("../../../shared/planFamily");
      vi.resetModules();
    }
  });
});
