// SEARCH-top-employer-first (D-797): the typeahead merges directory suggestions and worldwide
// discovered companies by match quality, so a top-employer search opens the employer the seeker
// asked for (Meta Platforms, Intel, Ernst & Young) instead of a mid-word directory match (Metal,
// Solve Intelligence, Beyond Reach Labs). Pure ordering: no server or API change.
import { describe, expect, it } from "vitest";
import { orderCompanyOptions } from "./companyOptionOrder";

type Suggestion = { slug: string; name: string; domains: string[] };
type Discovered = { name: string; domain: string };

const directory = (slug: string, name: string, domains: string[]): Suggestion => ({ slug, name, domains });
const discovered = (name: string, domain: string): Discovered => ({ name, domain });
const labels = (options: ReturnType<typeof orderCompanyOptions<Suggestion, Discovered>>) =>
  options.map(option => `${option.kind === "directory" ? "dir" : "disc"}:${option.item.name}`);

describe("orderCompanyOptions (D-797)", () => {
  it("Meta: Meta Platforms (meta.com) ranks above the directory mid-word match Metal", () => {
    const options = orderCompanyOptions(
      "Meta",
      [directory("metal", "Metal", ["metal.ai"]), directory("hofmann-metall-gmbh", "Hofmann Metall GmbH", ["hofmann-metall.de"])],
      [discovered("Meta Platforms", "meta.com"), discovered("Meta-Regalbau", "meta-regalbau.de")],
    );
    expect(labels(options)).toEqual([
      "disc:Meta Platforms",
      "dir:Metal",
      "disc:Meta-Regalbau",
      "dir:Hofmann Metall GmbH",
    ]);
  });

  it("Intel: the discovered exact match Intel (intel.com) ranks above Solve Intelligence", () => {
    const options = orderCompanyOptions(
      "Intel",
      [directory("solve-intelligence", "Solve Intelligence", ["solveintelligence.com"])],
      [discovered("Intel", "intel.com")],
    );
    expect(labels(options)).toEqual(["disc:Intel", "dir:Solve Intelligence"]);
  });

  it("EY: Ernst & Young (ey.com) ranks above Beyond Reach Labs through its domain label", () => {
    const options = orderCompanyOptions(
      "EY",
      [
        directory("beyond-reach-labs", "Beyond Reach Labs", ["beyondreachlabs.com"]),
        directory("loyalty-key-a-s", "Loyalty Key A/S", ["loyaltykey.com"]),
        directory("priestley-management-company", "Priestley Management Company", ["priestleymanagement.com"]),
        directory("weekend-fmr-volley", "Weekend FMR Volley", ["weekendfmrvolley.com"]),
      ],
      [discovered("Ernst & Young", "ey.com")],
    );
    expect(labels(options)[0]).toBe("disc:Ernst & Young");
    expect(labels(options).slice(1)).toEqual([
      "dir:Beyond Reach Labs",
      "dir:Loyalty Key A/S",
      "dir:Priestley Management Company",
      "dir:Weekend FMR Volley",
    ]);
  });

  it("Ola: with no discovered company the directory order is unchanged (doola, Taboola)", () => {
    const options = orderCompanyOptions(
      "Ola",
      [directory("doola", "doola", ["doola.com"]), directory("taboola", "Taboola", ["taboola.com"])],
      [],
    );
    expect(labels(options)).toEqual(["dir:doola", "dir:Taboola"]);
  });

  it("keeps a directory exact match first for Stripe, Wipro and Google", () => {
    for (const [query, slug, name, domain] of [
      ["Stripe", "stripe", "Stripe", "stripe.com"],
      ["Wipro", "wipro", "Wipro", "wipro.com"],
      ["Google", "google", "Google", "google.com"],
    ] as const) {
      const options = orderCompanyOptions(
        query,
        [directory(slug, name, [domain])],
        [discovered(`${name} Foundation`, `${slug}foundation.org`)],
      );
      expect(labels(options)).toEqual([`dir:${name}`, `disc:${name} Foundation`]);
    }
  });

  it("keeps a directory alias (slug) match first", () => {
    const options = orderCompanyOptions(
      "tcs",
      [directory("tcs", "Tata Consultancy Services", ["tcs.com"])],
      [discovered("TCS Foundation", "tcsfoundation.org")],
    );
    expect(labels(options)).toEqual(["dir:Tata Consultancy Services", "disc:TCS Foundation"]);
  });

  it("keeps server order within one quality and puts the directory before the discovered on a tie", () => {
    const options = orderCompanyOptions(
      "acme",
      [directory("acme-one", "Acme One", ["acmeone.com"]), directory("acme-two", "Acme Two", ["acmetwo.com"])],
      [discovered("Acme Three", "acmethree.com"), discovered("Acme Four", "acmefour.com")],
    );
    expect(labels(options)).toEqual(["dir:Acme One", "dir:Acme Two", "disc:Acme Three", "disc:Acme Four"]);
  });

  it("returns an empty list for empty inputs and keeps a lone discovered company", () => {
    expect(orderCompanyOptions("Meta", [], [])).toEqual([]);
    expect(labels(orderCompanyOptions("Meta", [], [discovered("Meta Platforms", "meta.com")]))).toEqual(["disc:Meta Platforms"]);
  });
});
