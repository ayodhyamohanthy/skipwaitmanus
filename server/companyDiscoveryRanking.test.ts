import { describe, expect, it, vi } from "vitest";
import type { DiscoveryFetch } from "./companyDiscovery";

type Rank = "preferred" | "normal" | "deprecated";
const item = (id: string, rank: Rank = "normal") => ({ rank, mainsnak: { snaktype: "value", datavalue: { value: { "entity-type": "item", id } } } });
const website = (value: string, rank: Rank = "normal") => ({ rank, mainsnak: { snaktype: "value", datavalue: { value } } });
type Entity = {
  id: string;
  labels?: Record<string, { value: string }>;
  aliases?: Record<string, { value: string }[]>;
  descriptions?: Record<string, { value: string }>;
  sitelinks?: Record<string, { site?: string; title?: string }>;
  claims?: { P31?: ReturnType<typeof item>[]; P749?: ReturnType<typeof item>[]; P137?: ReturnType<typeof item>[]; P856?: ReturnType<typeof website>[] };
};
// Only the counts below reproduce captured evidence; generated site keys/titles are test scaffolding.
const sitelinks = (count: number) => Object.fromEntries(Array.from({ length: count }, (_, n) => [`fixture${n}wiki`, { site: `fixture${n}wiki`, title: "Fixture article" }]));
const company = (id: string, name: string, urls: string[] = [], extra: Omit<Partial<Entity>, "id"> = {}): Entity => ({
  id, labels: { en: { value: name } }, ...extra,
  claims: { P31: [item("Q4830453")], P856: urls.map(url => website(url)), ...extra.claims },
});
const alias = (value: string) => ({ value });
const publicPick = (name: string, domain: string) => ({ name, domain, source: "wikidata" });

/** Real protocol envelopes, only requested entities, no real fetch or recursive parent lookup. */
function transport(entities: Entity[], primary: string[], recovery: string[] = [], repair?: string) {
  const byId = new Map(entities.map(entity => [entity.id, entity]));
  return vi.fn<DiscoveryFetch>(async url => {
    const params = new URL(url).searchParams;
    const action = params.get("action");
    if (action === "wbsearchentities") return { ok: true, json: async () => ({ search: (repair && params.get("search") !== repair ? [] : primary).map(id => ({ id })) }) };
    if (action === "wbgetentities") {
      const ids = (params.get("ids") ?? "").split("|");
      if (ids.length > 8 || ids.some(id => !byId.has(id) || ![...primary, ...recovery].includes(id))) throw new Error("unbounded entity lookup");
      return { ok: true, json: async () => ({ entities: Object.fromEntries(ids.map(id => [id, byId.get(id)])), success: 1 }) };
    }
    if (action === "query" && params.get("list") === "search") return { ok: true, json: async () => ({ query: { search: recovery.map(title => ({ title })) } }) };
    if (action === "opensearch") return { ok: true, json: async () => [params.get("search") ?? "", repair ? [repair] : [], [], []] };
    throw new Error("unexpected discovery source request");
  });
}
async function lookup(query: string, entities: Entity[], primary = entities.map(entity => entity.id), recovery: string[] = [], repair?: string) {
  vi.resetModules();
  const { discoverCompanies } = await import("./companyDiscovery");
  const fetchImpl = transport(entities, primary, recovery, repair);
  return { outcome: await discoverCompanies(query, { fetchImpl, nowMs: 1_000_000 }), fetchImpl };
}
const entityReads = (fetchImpl: ReturnType<typeof transport>) => fetchImpl.mock.calls.filter(([url]) => new URL(url).searchParams.get("action") === "wbgetentities");

// Reduced from bounded Wikidata captures supplied Dec 12 2026: Q3884/Q380/Q491748/
// Q116452644/Q135683185/Q135683211 and Q907311/Q483959/Q19059388/Q15805005.
// Synthetic noise and counterfactual claim changes are explicitly identified below.
const amazon = company("Q3884", "Amazon", [], { claims: { P856: [website("https://www.amazon.it/"), website("https://www.amazon.com/", "preferred")] } });
const meta = company("Q380", "Meta Platforms", ["https://www.meta.com/"], { aliases: { mul: [alias("Meta"), alias("Meta Platforms, Inc.")] }, sitelinks: sitelinks(88) });
const deloitte = company("Q491748", "Deloitte", [], {
  descriptions: { en: { value: "multinational professional services network founded in 1845" } }, sitelinks: sitelinks(52),
  claims: { P31: [item("Q7248095")], P856: [website("https://www.deloitte.com", "preferred"), website("https://www2.deloitte.com/in/en.html")] },
});
const region = company("Q15805005", "Deloitte Deutschland", ["http://www2.deloitte.com/de/de.html", "http://www.deloitte.com/de"], { claims: { P749: [item(deloitte.id)] }, sitelinks: sitelinks(1) });
const netflix = company("Q116452644", "Netflix, Inc.", ["https://ir.netflix.net/"], { aliases: { mul: [alias("Netflix")] } });
const netflixService = company("Q907311", "Netflix", [], {
  claims: { P31: [item("Q7397"), item("Q620615"), item("Q35127")], P137: [item(netflix.id)], P856: [website("https://www.netflix.com/", "preferred"), website("https://netflix.com/")] },
});
const paypal = company("Q135683185", "PayPal, Inc.", [], {
  labels: { mul: { value: "PayPal, Inc." } }, aliases: { mul: [alias("PayPal")] },
  claims: { P31: [item("Q4830453"), item("Q658255")], P749: [item("Q135683211", "preferred"), item("Q58024")] },
});
const paypalHoldings = company("Q135683211", "PayPal Holdings", [], { aliases: { mul: [alias("PayPal Holdings, Inc.")] } });
const paypalService = company("Q483959", "PayPal", ["https://www.paypal.com/"], { claims: { P31: [item("Q35127"), item("Q15809678")], P137: [item(paypal.id)] } });
const ola = company("Q19059388", "Ola Cabs", ["https://www.olacabs.com/"], { aliases: { en: [alias("Ola"), alias("ANI Technologies Pvt. Ltd."), alias("OlaCabs")] } });

async function expectRediscoverable(query: string, entities: Entity[], primary: string[], recovery: string[], domain: string) {
  const { outcome, fetchImpl } = await lookup(query, entities, primary, recovery);
  expect(outcome).toMatchObject({ degraded: false });
  expect(outcome.companies).toHaveLength(1);
  const picked = outcome.companies[0];
  expect(picked?.domain).toBe(domain);
  expect(Object.keys(picked ?? {}).sort()).toEqual(["domain", "name", "source"]);
  expect(entityReads(fetchImpl).length).toBeLessThanOrEqual(2);
  if (!picked) throw new Error("company required for rediscovery");
  const rediscovered = await lookup(picked.name, entities, primary, recovery);
  expect(rediscovered.outcome.companies[0]?.domain).toBe(domain);
}

describe("captured worldwide employer regressions", () => {
  it.each([false, true])("Amazon picks its preferred global website independent of statement order (reverse=%s)", async reverse => {
    const statements = [...(amazon.claims?.P856 ?? [])];
    const entity = { ...amazon, claims: { ...amazon.claims, P856: reverse ? statements.reverse() : statements } };
    expect((await lookup("Amazon", [entity])).outcome).toEqual({ companies: [publicPick("Amazon", "amazon.com")], degraded: false });
  });

  it.each(["Meta", "Met"])("%s matches the employer alias/prefix ahead of a smaller exact namesake", async query => {
    // Synthetic nonprofit identity/count and unrelated company; not captured employer facts.
    const nonprofit = company("Q990001", "Meta", ["https://meta.org/"], { claims: { P31: [item("Q163740")] }, sitelinks: sitelinks(2) });
    const unrelated = company("Q990002", "Black Meta Partners", ["https://black-meta.example.com/"]);
    const { outcome } = await lookup(query, [nonprofit, unrelated, meta]);
    expect(outcome.degraded).toBe(false);
    expect(outcome.companies[0]).toEqual(publicPick("Meta Platforms", "meta.com"));
    expect(outcome.companies.some(candidate => candidate.name === unrelated.labels?.en?.value)).toBe(false);
  });

  it.each([false, true])("Deloitte keeps its supplied parent ahead of its country company (reverse=%s)", async reverse => {
    const { outcome } = await lookup("Deloitte", reverse ? [deloitte, region] : [region, deloitte]);
    expect(outcome).toEqual({ companies: [publicPick("Deloitte", "deloitte.com")], degraded: false });
  });

  it("an explicit Deloitte Deutschland query preserves the country-company identity", async () => {
    const { outcome } = await lookup("Deloitte Deutschland", [deloitte, region]);
    expect(outcome.degraded).toBe(false);
    expect(outcome.companies).toHaveLength(1);
    expect(outcome.companies[0]?.name).toBe("Deloitte Deutschland");
  });

  it.each(["Netflix", "Netflix Inc"])("%s uses a same-brand service website only for its typed operator and remains rediscoverable", async query => {
    const { isCompanyCandidate } = await import("./companyDiscovery");
    expect(isCompanyCandidate(netflixService)).toBe(false);
    await expectRediscoverable(query, [netflixService, netflix], [netflixService.id, netflix.id], [], "netflix.com");
  });

  it("Netflix's company item alone does not invent an unclaimed netflix.com website", async () => {
    const { outcome } = await lookup("Netflix", [netflix]);
    expect(outcome).toEqual({ companies: [publicPick("Netflix, Inc.", "netflix.net")], degraded: false });
  });

  it.each(["PayPal", "PayPal Inc"])("%s recovers the mul-only company and borrows its same-brand operator-linked website", async query => {
    const { isCompanyCandidate } = await import("./companyDiscovery");
    expect(isCompanyCandidate(paypalService)).toBe(false);
    await expectRediscoverable(query, [paypalService, paypal, paypalHoldings], [paypalService.id], [paypal.id, paypalHoldings.id], "paypal.com");
  });

  it("Ola's company-only alias recovery excludes service and person noise", async () => {
    // Synthetic primary noise; the recovered Ola entity/alias/domain above is captured evidence.
    const service = company("Q990003", "Ola", ["https://ola-service.example.com/"], { claims: { P31: [item("Q35127")] } });
    const person = company("Q990004", "Ola Nordmann", [], { claims: { P31: [item("Q5")] } });
    const { outcome, fetchImpl } = await lookup("Ola", [person, service, ola], [person.id, service.id], [ola.id]);
    expect(outcome).toEqual({ companies: [publicPick("Ola Cabs", "olacabs.com")], degraded: false });
    expect(entityReads(fetchImpl)).toHaveLength(2);
  });
});

describe("synthetic ranking and evidence-safety scenarios (not live employer claims)", () => {
  it("ignores a synthetic deprecated Amazon website ahead of its captured valid statements", async () => {
    const entity = { ...amazon, claims: { ...amazon.claims, P856: [website("https://retired-amazon.example.com/", "deprecated"), ...(amazon.claims?.P856 ?? [])] } };
    expect((await lookup("Amazon", [entity])).outcome.companies).toEqual([publicPick("Amazon", "amazon.com")]);
  });

  it("Netflix Inc legal-name matching and preferred statement rank beat a normal .net website", async () => {
    // Counterfactual P856 values/ranks on a synthetic ID; Netflix's actual company has only ir.netflix.net.
    const entity = company("Q990005", "Netflix, Inc.", [], { claims: { P856: [website("https://netflix.net/"), website("https://netflix.com/", "preferred")] } });
    expect((await lookup("Netflix", [entity])).outcome.companies).toEqual([publicPick("Netflix, Inc.", "netflix.com")]);
  });

  it.each(["absent", "wrong", "deprecated", "unrelated"])("a %s operator/name relation cannot donate a service website", async mode => {
    const donor = {
      ...paypalService, labels: { en: { value: mode === "unrelated" ? "Venmo" : "PayPal" } },
      claims: { ...paypalService.claims, P137: mode === "absent" ? [] : [item(mode === "wrong" ? "Q990099" : paypal.id, mode === "deprecated" ? "deprecated" : "normal")] },
    };
    const { outcome } = await lookup("PayPal", [donor, paypal], [donor.id], [paypal.id]);
    expect(outcome).toEqual({ companies: [], degraded: false });
  });

  it("a service cannot become a company without a retrieved typed operator", async () => {
    expect((await lookup("PayPal", [paypalService])).outcome).toEqual({ companies: [], degraded: false });
  });

  it.each([true, false])("drops a label merely containing Box even in the primary pass (%s)", async primary => {
    const unrelated = company("Q990006", "Black Box Ventures", ["https://black-box.example.com/"]);
    const { outcome } = await lookup("Box", [unrelated], primary ? [unrelated.id] : [], primary ? [] : [unrelated.id]);
    expect(outcome).toEqual({ companies: [], degraded: false });
  });

  it.each([false, true])("ranks before domain dedupe and the five-result cap, without leaking evidence (reverse=%s)", async reverse => {
    // All identities, counts and parent relation in this scenario are synthetic.
    const parent = company("Q990018", "Atlas", ["https://atlas.com/"], { sitelinks: sitelinks(100) });
    const child = company("Q990011", "Atlas", ["https://www2.atlas.com/"], { claims: { P749: [item(parent.id)] }, sitelinks: sitelinks(1) });
    const others = Array.from({ length: 6 }, (_, n) => company(`Q99001${n + 2}`, "Atlas", [`https://atlas${n + 2}.com/`], { sitelinks: sitelinks((n + 2) * 10) }));
    const entities = [child, ...others, parent];
    const { outcome } = await lookup("Atlas", reverse ? [...entities].reverse() : entities);
    expect(outcome).toEqual({ companies: ["atlas.com", "atlas7.com", "atlas6.com", "atlas5.com", "atlas4.com"].map(domain => publicPick("Atlas", domain)), degraded: false });
  });

  it.each(["not a URL", "javascript://unsafe.example.com/", "https://user:pass@unsafe.example.com/", "https://127.0.0.1/"])("a first unsafe/invalid website (%s) does not hide a later valid HTTPS site", async first => {
    const entity = company("Q990020", "Aperture", [first, "https://aperture.example.com/"]);
    expect((await lookup("Aperture", [entity])).outcome).toEqual({ companies: [publicPick("Aperture", "aperture.example.com")], degraded: false });
  });
});

describe("existing Google mapping and recovery remain relevant under name filtering", () => {
  it.each(["Google", "Google LLC", "Goog", "googel"])("preserves the about.google work domain for %s", async query => {
    const google = company("Q95", "Google", ["https://about.google/"], { aliases: { mul: [alias("Google LLC"), alias("Google Inc.")] } });
    const { outcome, fetchImpl } = await lookup(query, [google], [google.id], [], query === "googel" ? "Google" : undefined);
    expect(outcome).toEqual({ companies: [publicPick("Google", "google.com")], degraded: false });
    if (query === "googel") {
      const terms = fetchImpl.mock.calls.map(([url]) => new URL(url).searchParams).filter(params => params.get("action") === "wbsearchentities").map(params => params.get("search"));
      expect(terms).toEqual(["googel", "Google"]);
    }
  });
});
