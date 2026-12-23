import { describe, expect, it } from "vitest";
import { normalizeApplyUrl } from "./greenhouse";
import { catalogJobSchema } from "../../shared/jobCatalog";
import {
  GREENHOUSE_API_HOST,
  fetchJobBoard,
  parseGreenhouseJobs,
  parseGreenhouseLocation,
} from "./greenhouse";

describe("greenhouse source fetch (D-174-job-catalog)", () => {
  it("forwards a stored validator only to board JSON and propagates 200 / 304 distinctly", async () => {
    const etag = 'W/"greenhouse-v1"';
    const urls: string[] = [];
    const responses = [new Response('{"jobs":[]}', { headers: { etag } }), new Response(null, { status: 304 })];
    const fetchImpl: NonNullable<NonNullable<Parameters<typeof fetchJobBoard>[1]>["fetchImpl"]> = async (url, options) => {
      urls.push(String(url));
      expect(options?.headers).toMatchObject({ "if-none-match": etag });
      const response = responses.shift();
      if (!response) throw new Error("unexpected request");
      return response;
    };
    const source = { provider: "greenhouse", boardToken: "acme", etag };
    expect(await fetchJobBoard(source, { fetchImpl })).toMatchObject({ ok: true, notModified: false, etag, jobs: [] });
    expect(await fetchJobBoard(source, { fetchImpl })).toEqual({ ok: true, notModified: true, etag, bytes: 0 });
    expect(urls).toEqual(Array(2).fill("https://boards-api.greenhouse.io/v1/boards/acme/jobs?content=true"));
  });

  it("allows exactly the Greenhouse board API host", () => {
    expect(GREENHOUSE_API_HOST).toBe("boards-api.greenhouse.io");
  });

  it("refuses any other host before a request is made", async () => {
    const result = await fetchJobBoard({ provider: "greenhouse", boardToken: "evil.com/x" });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe("invalid_input");
  });

  it("a 404 board is not_ok and never reads as 0 jobs", async () => {
    const result = await fetchJobBoard(
      { provider: "greenhouse", boardToken: "no-such-board-zzz" },
      { fetchImpl: async () => new Response("not found", { status: 404 }) }
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.reason).toBe("http_error");
      expect((result as { jobs?: unknown[] }).jobs).toBeUndefined();
    }
  });

  it("re-reads a board without descriptions when the full one is over the 25 MB cap", async () => {
    const urls: string[] = [];
    const board = { jobs: [{ id: 8643277002, title: "Accountant", absolute_url: "https://boards.greenhouse.io/spacex/jobs/8643277002", location: { name: "Hawthorne, CA" } }] };
    const fetchImpl = async (url: string) => {
      urls.push(String(url));
      if (String(url).endsWith("content=true")) return new Response(new Uint8Array(25 * 1024 * 1024 + 1), { status: 200 });
      return new Response(JSON.stringify(board), { status: 200 });
    };
    const result = await fetchJobBoard({ provider: "greenhouse", boardToken: "spacex", etag: 'W/"full"' }, { fetchImpl });
    expect(urls).toEqual([
      "https://boards-api.greenhouse.io/v1/boards/spacex/jobs?content=true",
      "https://boards-api.greenhouse.io/v1/boards/spacex/jobs?content=false",
    ]);
    expect(result.ok).toBe(true);
    if (result.ok && !result.notModified) {
      expect(result.jobs.map(job => job.title)).toEqual(["Accountant"]);
      expect(result.jobs[0].snippet).toBe("");
    }
  });

  it("is over_cap, never a truncated list, when the board without descriptions is over the cap too", async () => {
    const result = await fetchJobBoard(
      { provider: "greenhouse", boardToken: "stripe" },
      { fetchImpl: async () => new Response(new Uint8Array(25 * 1024 * 1024 + 1), { status: 200 }) }
    );
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe("over_cap");
  });

  it("a declared content-length over the cap is rejected before reading", async () => {
    const res = new Response("{}", { status: 200, headers: { "content-length": String(26 * 1024 * 1024) } });
    const result = await fetchJobBoard(
      { provider: "greenhouse", boardToken: "stripe" },
      { fetchImpl: async () => res }
    );
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe("over_cap");
  });

  it("a redirect is not followed", async () => {
    const result = await fetchJobBoard(
      { provider: "greenhouse", boardToken: "stripe" },
      { fetchImpl: async () => new Response(null, { status: 302, headers: { location: "https://evil.example/x" } }) }
    );
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe("redirect_refused");
  });

  it("a payload failing the Zod contract is invalid, never a partial list", async () => {
    const result = await fetchJobBoard(
      { provider: "greenhouse", boardToken: "stripe" },
      { fetchImpl: async () => new Response(JSON.stringify({ jobs: [{ id: "not-a-number" }] }), { status: 200 }) }
    );
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe("invalid_payload");
  });
});

describe("greenhouse location parser (fixtures from real board strings)", () => {
  it("splits multi-city strings", () => {
    expect(parseGreenhouseLocation("San Francisco / New York")).toEqual({
      locations: ["San Francisco", "New York"],
      workMode: "onsite",
    });
    expect(parseGreenhouseLocation("Berlin; Munich")).toEqual({
      locations: ["Berlin", "Munich"],
      workMode: "onsite",
    });
  });

  it("detects Remote and Hybrid", () => {
    expect(parseGreenhouseLocation("Remote - US")).toEqual({ locations: ["US"], workMode: "remote" });
    expect(parseGreenhouseLocation("London (Hybrid)")).toEqual({ locations: ["London"], workMode: "hybrid" });
    expect(parseGreenhouseLocation("Remote")).toEqual({ locations: ["Remote"], workMode: "remote" });
  });

  it.each([
    ["Chicago or Remote", ["Chicago"]],
    ["New York, NY or Remote", ["New York"]],
    ["Dublin or Germany (Berlin or Remote)", ["Dublin", "Germany (Berlin)"]],
    ["South San Francisco, New York City, or Remote ", ["South San Francisco", "New York"]],
    ["Seattle and Remote", ["Seattle"]],
    // JOBS-1930-location-apac-uganda (D-741): a bare region code names no place, so EMEA is dropped.
    ["New York City, Toronto, Chicago, EMEA, or Remote", ["New York", "Toronto", "Chicago"]],
    ["Remote, US", ["US"]],
    ["Chicago or Remote or Seattle", ["Chicago", "Seattle"]],
    ["Remote or Chicago", ["Chicago"]],
    ["Portland, OR; Remote", ["Portland, OR"]],
    ["Trinidad and Tobago; Remote", ["Trinidad and Tobago"]],
  ])("keeps whole places around work-mode alternatives: %s", (raw, locations) => {
    expect(parseGreenhouseLocation(raw)).toEqual({ locations, workMode: "remote" });
  });

  it("preserves hybrid precedence and grouped places", () => {
    expect(parseGreenhouseLocation("Germany (Berlin or Hybrid); Remote")).toEqual({
      locations: ["Germany (Berlin)"], workMode: "hybrid",
    });
  });

  it.each([
    ["Remote in the US", ["US"], "remote"],
    ["Remote in Canada", ["Canada"], "remote"],
    ["Remote in the US, Canada", ["US", "Canada"], "remote"],
    ["San Francisco, New York, Seattle, Chicago, Atlanta, Remote in the US", ["San Francisco", "New York", "Seattle", "Chicago", "Atlanta", "US"], "remote"],
    ["Seattle, San Francisco, New York, Chicago, Atlanta, Remote in the US, Canada", ["Seattle", "San Francisco", "New York", "Chicago", "Atlanta", "US", "Canada"], "remote"],
    ["Hybrid in the US, Canada", ["US", "Canada"], "hybrid"],
    ["Remote from the UK", ["UK"], "remote"],
    ["Remote in the United Kingdom", ["United Kingdom"], "remote"],
    ["Remote in the USA", ["USA"], "remote"],
  ] as const)("drops the qualifier after a work-mode word: %s", (raw, locations, workMode) => {
    expect(parseGreenhouseLocation(raw)).toEqual({ locations: [...locations], workMode });
  });

  it("never leaves a qualifier or stray separator on a live remote label", () => {
    const live = [
      "Remote in the US",
      "Remote in the US, Canada",
      "Seattle, San Francisco, New York, Chicago, Atlanta, Remote in the US, Canada",
      "Remote from the UK",
    ];
    for (const raw of live) {
      for (const label of parseGreenhouseLocation(raw).locations) {
        expect(label, raw).not.toMatch(/^(?:in|from|the)\s/i);
        expect(label, raw).not.toMatch(/^[,;/–-]+|[,;/–-]+$/);
      }
    }
  });

  it.each([
    ["San Francisco, CA | New York City, NY", ["San Francisco", "New York"], "onsite"],
    ["San Francisco, CA | New York City, NY | Seattle, WA", ["San Francisco", "New York", "Seattle"], "onsite"],
    ["Remote-Friendly (Travel Required), United States", ["United States"], "remote"],
    ["Remote-Friendly, United States", ["United States"], "remote"],
    ["Victoria, Australia | Remote-Friendly, Australia", ["Victoria", "Australia"], "remote"],
    ["Remote-Friendly (Travel-Required) | San Francisco, CA", ["San Francisco"], "remote"],
    ["Canada - (ON, AB, BC, NS Only)", ["Canada"], "onsite"],
    ["United States |", ["United States"], "onsite"],
    ["(United States | Canada)", ["United States", "Canada"], "onsite"],
    ["UK: Manchester (Landmark, St Peter's Square, 1 Oxford St)", ["Manchester"], "onsite"],
    ["UK: London Remote Worker", ["London"], "remote"],
  ] as const)("cleans live location fragments: %s", (raw, locations, workMode) => {
    expect(parseGreenhouseLocation(raw)).toEqual({ locations: [...locations], workMode });
  });

  it("leaves no pipe, Friendly, broken bracket fragment or unbalanced parenthesis on live labels", () => {
    const live = [
      "San Francisco, CA | New York City, NY",
      "San Francisco, CA | New York City, NY | Seattle, WA",
      "Remote-Friendly (Travel Required), United States",
      "Remote-Friendly, United States",
      "Victoria, Australia | Remote-Friendly, Australia",
      "Remote-Friendly (Travel-Required) | San Francisco, CA",
      "Canada - (ON, AB, BC, NS Only)",
      "United States |",
      "(United States | Canada)",
      "UK: Manchester (Landmark, St Peter's Square, 1 Oxford St)",
      "UK: London Remote Worker",
    ];
    for (const raw of live) {
      for (const label of parseGreenhouseLocation(raw).locations) {
        expect(label, raw).not.toContain("|");
        expect(label, raw).not.toContain("Friendly");
        expect(label, raw).not.toMatch(/^(?:ON|AB|BC|NS)\b/i);
        expect((label.match(/\(/g) ?? []).length, label).toBe((label.match(/\)/g) ?? []).length);
      }
    }
  });

  it.each([
    ["Ontario, Canada (DNU)", ["Ontario, Canada"], "onsite"],
    ["US > Arizona > Phoenix", ["Phoenix"], "onsite"],
    ["UK: London", ["London"], "onsite"],
    ["San Francisco (HQ)", ["San Francisco"], "onsite"],
    ["(North America)", ["North America"], "onsite"],
    ["South Korea > Hwaseong", ["Hwaseong"], "onsite"],
    ["Cardiff, London (UK)", ["Cardiff, London"], "onsite"],
    ["US > Oregon > Hillsboro", ["Hillsboro"], "onsite"],
    ["US: Select locations", [], "onsite"],
    ["CAN: Vancouver (333 Seymour St)", ["Vancouver"], "onsite"],
    ["Taiwan > Hsinchu", ["Hsinchu"], "onsite"],
    ["US > Texas >…", ["Texas"], "onsite"],
    ["New York (NY)", ["New York"], "onsite"],
    ["Japan > Tokyo (Tama-shi)", ["Tokyo"], "onsite"],
    ["AU: Melbourne: (260 Burwood Rd)", ["Melbourne"], "onsite"],
    ["Bangalore (EcoWorld)", ["Bengaluru"], "onsite"],
    ["Netherlands > Almere", ["Almere"], "onsite"],
  ] as const)("normalizes a non-place live label to its place: %s", (raw, locations, workMode) => {
    expect(parseGreenhouseLocation(raw)).toEqual({ locations: [...locations], workMode });
  });

  it.each([
    ["US: All locations", []],
    ["Canada: Select locations", []],
    ["Australia: Select locations", []],
    ["UK: London (7 Devonshire Square)", ["London"]],
    ["UK: Manchester (Landmark, St Peter's Square, 1 Oxford St)", ["Manchester"]],
    ["NZ: Wellington: Xero One (19-23 Taranaki St)", ["Wellington"]],
    ["NZ: Auckland: Xero 4 (96 St Georges Bay Rd, Level 2 & 3)", ["Auckland"]],
    ["US: San Mateo (1875 South Grant Street)", ["San Mateo"]],
    ["US: Denver (1615 Platte St Suite 200)", ["Denver"]],
    ["AU: Sydney (45 Clarence St)", ["Sydney"]],
    ["CAN: Toronto (111 Richmond Street West)", ["Toronto"]],
    ["US > California > San Jose", ["San Jose"]],
    ["US > Massachusetts", ["Massachusetts"]],
    ["US > New York > Albany", ["Albany"]],
    ["US > Vermon > Burlington", ["Burlington"]],
    ["US (East Coast)", ["US"]],
    ["Canada (West Coast/PT)", ["Canada"]],
    ["Canada (EST)", ["Canada"]],
    ["Chicago (35 W. Wacker Dr.)", ["Chicago"]],
    ["Dublin, Ireland (HQ)", ["Dublin, Ireland"]],
    ["Luxembourg, Luxembourg (Bitstamp)", ["Luxembourg, Luxembourg"]],
    ["San Francisco (On-Site)", ["San Francisco"]],
    ["San Francisco Bay Area (U.S.)", ["San Francisco Bay Area"]],
    ["Barberino di Mugello (FI)", ["Barberino di Mugello"]],
    ["Casamassima (BA)", ["Casamassima"]],
    ["Roncadelle (BS)", ["Roncadelle"]],
    ["Finland > Helsinki", ["Helsinki"]],
    ["Ireland > Lucan, Co. Dublin", ["Lucan, Co. Dublin"]],
    ["Los Angeles HQ (OK)", ["Los Angeles"]],
    ["New York Office (or)", ["New York"]],
    ["Salt Lake City Office (or)", ["Salt Lake City"]],
  ] as const)("normalizes the other live label shapes: %s", (raw, locations) => {
    expect(parseGreenhouseLocation(raw)).toEqual({ locations: [...locations], workMode: "onsite" });
  });

  it("keeps a parenthesised place qualifier that names the place itself", () => {
    expect(parseGreenhouseLocation("Germany (Berlin)")).toEqual({ locations: ["Germany (Berlin)"], workMode: "onsite" });
    expect(parseGreenhouseLocation("Canada (Ontario)")).toEqual({ locations: ["Canada (Ontario)"], workMode: "onsite" });
  });

  it("leaves no country-code prefix, hierarchy, address qualifier or no-place label on the live strings", () => {
    const live = [
      "Ontario, Canada (DNU)",
      "US > Arizona > Phoenix",
      "UK: London",
      "San Francisco (HQ)",
      "(North America)",
      "South Korea > Hwaseong",
      "Cardiff, London (UK)",
      "US > Oregon > Hillsboro",
      "US: Select locations",
      "CAN: Vancouver (333 Seymour St)",
      "Taiwan > Hsinchu",
      "US > Texas >…",
      "New York (NY)",
      "Japan > Tokyo (Tama-shi)",
      "AU: Melbourne: (260 Burwood Rd)",
      "Bangalore (EcoWorld)",
      "Netherlands > Almere",
      "US: All locations",
      "Canada: Select locations",
      "Australia: Select locations",
      "UK: Manchester (Landmark, St Peter's Square, 1 Oxford St)",
      "NZ: Wellington: Xero One (19-23 Taranaki St)",
      "US: San Mateo (1875 South Grant Street)",
      "US > California > San Jose",
      "US (East Coast)",
      "Canada (West Coast/PT)",
      "Chicago (35 W. Wacker Dr.)",
    ];
    for (const raw of live) {
      for (const label of parseGreenhouseLocation(raw).locations) {
        expect(label, raw).not.toMatch(/^[A-Za-z]{2,3}:\s/);
        expect(label, raw).not.toContain(">");
        expect(label, raw).not.toMatch(/\b(?:select|all)\s+locations?\b/i);
        expect(label, raw).not.toMatch(/\)$/);
        expect(label, raw).not.toMatch(/\s(?:HQ|Office)$/i);
      }
    }
  });

  // JOBS-1930-location-office-suffix (D-726): a trailing Office/HQ/Headquarters word is an office
  // suffix, not a place; a label that is only an office word or "Multiple Locations" names no place.
  it.each([
    ["Stockholm HQ", ["Stockholm"]],
    ["San Francisco Office", ["San Francisco"]],
    ["New York Office", ["New York"]],
    ["San Francisco HQ", ["San Francisco"]],
    ["New York City Office", ["New York"]],
    ["NYC Office", ["New York"]],
    ["Berlin Office", ["Berlin"]],
    ["London - Office", ["London"]],
    ["London Office", ["London"]],
    ["Chariot HQ", ["Chariot"]],
    ["Weave HQ", ["Weave"]],
    ["SF Headquarters", ["San Francisco"]],
    ["San Leandro HQ", ["San Leandro"]],
    ["Los Angeles Office", ["Los Angeles"]],
    ["Seattle Office", ["Seattle"]],
    ["Toronto office", ["Toronto"]],
    ["Toronto Office", ["Toronto"]],
    ["Amsterdam office", ["Amsterdam"]],
    ["São Paulo Office", ["São Paulo"]],
    ["India Office", ["India"]],
    ["New York HQ", ["New York"]],
    ["NYC HQ", ["New York"]],
    ["NYC Office Optional", ["New York"]],
    ["Boulder Office", ["Boulder"]],
    ["Raleigh Office", ["Raleigh"]],
    ["South San Francisco HQ", ["South San Francisco"]],
    ["DC Office", ["Washington, DC"]],
    ["Singapore Office", ["Singapore"]],
    ["Warsaw Office", ["Warsaw"]],
    ["Happl HQ", ["Happl"]],
    ["Iasi Office", ["Iasi"]],
    ["Los Angeles HQ", ["Los Angeles"]],
    ["Nashville Office", ["Nashville"]],
    // JOBS-1930-location-leftovers (D-769): the live raw behind the "New York Privy" facet is
    // "New York Privy HQ"; the HQ suffix is stripped and the company word dropped, leaving New York.
    ["New York Privy HQ", ["New York"]],
    ["Salt Lake City Office", ["Salt Lake City"]],
    ["Singapore - Singapore Office", ["Singapore"]],
    ["Cosmic HQ", ["Cosmic"]],
    ["Credal HQ", ["Credal"]],
    ["Santa Monica HQ", ["Santa Monica"]],
  ] as const)("strips a trailing office/HQ word from a live place label: %s", (raw, locations) => {
    expect(parseGreenhouseLocation(raw)).toEqual({ locations: [...locations], workMode: "onsite" });
  });

  it.each([
    ["HQ", []],
    ["Office", []],
    ["Headquarters", []],
    ["Office Location", []],
    ["Multiple Locations", []],
  ] as const)("drops a live label that names no place: %s", (raw, locations) => {
    expect(parseGreenhouseLocation(raw)).toEqual({ locations: [...locations], workMode: "onsite" });
  });

  it("leaves no Office, HQ or Headquarters suffix and no Multiple Locations on the live office labels", () => {
    const live = [
      "HQ", "Stockholm HQ", "San Francisco Office", "New York Office", "San Francisco HQ",
      "New York City Office", "NYC Office", "Berlin Office", "London - Office", "London Office",
      "Chariot HQ", "Weave HQ", "SF Headquarters", "San Leandro HQ", "Los Angeles Office",
      "Seattle Office", "Multiple Locations", "Cosmic HQ", "Credal HQ", "Santa Monica HQ",
      "Toronto office", "Toronto Office", "Amsterdam office", "São Paulo Office", "India Office",
      "New York HQ", "Boulder Office", "NYC HQ", "NYC Office Optional", "Raleigh Office",
      "South San Francisco HQ", "DC Office", "Singapore Office", "Warsaw Office", "Happl HQ",
      "Iasi Office", "Los Angeles HQ", "Nashville Office", "New York Privy HQ", "Office Location",
      "Salt Lake City Office", "Singapore - Singapore Office",
    ];
    for (const raw of live) {
      for (const label of parseGreenhouseLocation(raw).locations) {
        expect(label, raw).not.toMatch(/\s(?:Office|HQ|Headquarters)$/i);
        expect(label, raw).not.toBe("Multiple Locations");
      }
    }
  });

  it("aliases known names", () => {
    expect(parseGreenhouseLocation("Bangalore")).toEqual({ locations: ["Bengaluru"], workMode: "onsite" });
    expect(parseGreenhouseLocation("NYC")).toEqual({ locations: ["New York"], workMode: "onsite" });
  });

  // JOBS-1930-location-in-office (D-632): work-mode words are not places in the Location filter.
  it("normalizes work-mode labels in the Location filter (issue #1930)", () => {
    expect(parseGreenhouseLocation("In-Office")).toEqual({ locations: [], workMode: "onsite" });
    expect(parseGreenhouseLocation("Onsite")).toEqual({ locations: [], workMode: "onsite" });
    expect(parseGreenhouseLocation("In Office")).toEqual({ locations: [], workMode: "onsite" });
    expect(parseGreenhouseLocation("San Francisco - In Office")).toEqual({ locations: ["San Francisco"], workMode: "onsite" });
    expect(parseGreenhouseLocation("San Francisco - In-Office")).toEqual({ locations: ["San Francisco"], workMode: "onsite" });
    expect(parseGreenhouseLocation("San Francisco In Office")).toEqual({ locations: ["San Francisco"], workMode: "onsite" });
    expect(parseGreenhouseLocation("San Francisco In-Office")).toEqual({ locations: ["San Francisco"], workMode: "onsite" });
    expect(parseGreenhouseLocation("San Francisco - In Office; New York")).toEqual({ locations: ["San Francisco", "New York"], workMode: "onsite" });
    expect(parseGreenhouseLocation("In-Office; Remote")).toEqual({ locations: [], workMode: "remote" });
    for (const raw of ["In-Office", "San Francisco - In Office", "Onsite"]) {
      for (const label of parseGreenhouseLocation(raw).locations) {
        expect(label, raw).not.toBe("In-Office");
        expect(label, raw).not.toBe("Onsite");
        expect(label, raw).not.toMatch(/in[\s-]?office$/i);
      }
    }
  });

  // JOBS-1930-location-apac-uganda (D-741): a bare region code (AMER, EMEA, NAMER, S.AMER, APAC, LATAM)
  // names no place; it is dropped as a label, and the live strings keep only the places they name.
  it.each([
    ["APAC", []],
    ["AMER", []],
    ["EMEA", []],
    ["NAMER", []],
    ["S.AMER", []],
    ["LATAM", []],
    ["apac", []],
    ["amer", []],
  ] as const)("drops a bare region code label that names no place: %s", (raw, locations) => {
    expect(parseGreenhouseLocation(raw)).toEqual({ locations: [...locations], workMode: "onsite" });
  });

  it.each([
    ["Bengaluru, Karnataka, India, APAC", ["Bengaluru"], "onsite"],
    ["Oakland, California, United States, AMER", ["Oakland, California, United States"], "onsite"],
    // JOBS-1930-location-country-region (D-743): a leading "Any, " names no place, so the label is the country.
    ["Remote, Any, United States, APAC", ["United States"], "remote"],
    ["Remote, Germany, EMEA", ["Germany"], "remote"],
    ["Novi Sad, South Bačka, Serbia, EMEA", ["Novi Sad", "South Bačka", "Serbia"], "onsite"],
    ["Sydney, New South Wales, Australia, APAC", ["Sydney", "New South Wales, Australia"], "onsite"],
    ["Remote - APAC", [], "remote"],
  ] as const)("drops the region code from the live label: %s", (raw, locations, workMode) => {
    expect(parseGreenhouseLocation(raw)).toEqual({ locations: [...locations], workMode });
  });

  it("leaves no bare region code on the live labels", () => {
    const live = [
      "APAC", "AMER", "EMEA", "NAMER", "S.AMER", "LATAM",
      "Bengaluru, Karnataka, India, APAC", "Oakland, California, United States, AMER",
      "Remote, Any, United States, APAC", "Remote, Germany, EMEA",
      "Novi Sad, South Bačka, Serbia, EMEA", "Sydney, New South Wales, Australia, APAC", "Remote - APAC",
    ];
    for (const raw of live) {
      for (const label of parseGreenhouseLocation(raw).locations) {
        expect(label, raw).not.toMatch(/^(?:AMER|APAC|EMEA|LATAM|NAMER|S\.AMER)$/i);
      }
    }
  });

  // JOBS-1930-location-multi-city (D-747): multi-city lists, country abbreviations, metro area,
  // country-code prefix and no-place labels normalize to whole place names.
  it.each([
    ["Cardiff, London", ["Cardiff", "London"]],
    ["Dublin, London", ["Dublin", "London"]],
    ["Dublin/London", ["Dublin", "London"]],
    ["London, Berlin", ["London", "Berlin"]],
    ["London, Dublin", ["London", "Dublin"]],
    ["Berlin, Munich", ["Berlin", "Munich"]],
    ["Berlin and Munich", ["Berlin", "Munich"]],
    ["Madrid, Barcelona", ["Madrid", "Barcelona"]],
    ["Sydney, Melbourne", ["Sydney", "Melbourne"]],
    ["NYC, Oakland", ["New York", "Oakland"]],
    ["SF, NY", ["San Francisco", "New York"]],
    ["SEA, NY", ["Seattle", "New York"]],
    ["Denver (CO), New York", ["Denver", "New York"]],
    ["San Francisco, New York City", ["San Francisco", "New York"]],
    ["U.S.", ["United States"]],
    ["U.S.A", ["United States"]],
    ["U.S. Anywhere", ["United States"]],
    ["MX- Mexico City", ["Mexico City"]],
    ["Washington DC metro area", ["Washington, DC"]],
    ["Washington DC-metro area", ["Washington, DC"]],
    ["EU", []],
    ["Multiple", []],
    ["available", []],
  ] as const)("normalizes a live multi-city or abbreviation label: %s", (raw, locations) => {
    expect(parseGreenhouseLocation(raw)).toEqual({ locations: [...locations], workMode: "onsite" });
  });

  it("keeps the existing whole-place fixtures unchanged", () => {
    expect(parseGreenhouseLocation("London, UK")).toEqual({ locations: ["London, UK"], workMode: "onsite" });
    expect(parseGreenhouseLocation("Portland, OR")).toEqual({ locations: ["Portland, OR"], workMode: "onsite" });
    expect(parseGreenhouseLocation("Dublin, Ireland")).toEqual({ locations: ["Dublin, Ireland"], workMode: "onsite" });
    expect(parseGreenhouseLocation("Luxembourg, Luxembourg")).toEqual({ locations: ["Luxembourg, Luxembourg"], workMode: "onsite" });
    expect(parseGreenhouseLocation("San Francisco, CA")).toEqual({ locations: ["San Francisco"], workMode: "onsite" });
    expect(parseGreenhouseLocation("New York, NY")).toEqual({ locations: ["New York"], workMode: "onsite" });
    expect(parseGreenhouseLocation("Pittsburgh, PA")).toEqual({ locations: ["Pittsburgh, PA"], workMode: "onsite" });
    expect(parseGreenhouseLocation("Los Angeles, CA")).toEqual({ locations: ["Los Angeles, CA"], workMode: "onsite" });
    expect(parseGreenhouseLocation("Los Angeles, California, United States")).toEqual({ locations: ["Los Angeles, California, United States"], workMode: "onsite" });
    expect(parseGreenhouseLocation("Trinidad and Tobago")).toEqual({ locations: ["Trinidad and Tobago"], workMode: "onsite" });
    expect(parseGreenhouseLocation("Cardiff, London (UK)")).toEqual({ locations: ["Cardiff, London"], workMode: "onsite" });
    expect(parseGreenhouseLocation("Canada (Ontario)")).toEqual({ locations: ["Canada (Ontario)"], workMode: "onsite" });
  });

  it("leaves no multi-city list, country abbreviation or no-place label on the live strings", () => {
    const live = [
      "Cardiff, London", "Dublin, London", "Dublin/London", "London, Berlin", "London, Dublin",
      "Berlin, Munich", "Berlin and Munich", "Madrid, Barcelona", "Sydney, Melbourne", "NYC, Oakland",
      "SF, NY", "SEA, NY", "Denver (CO), New York", "San Francisco, New York City",
      "U.S.", "U.S.A", "U.S. Anywhere", "MX- Mexico City",
      "Washington DC metro area", "Washington DC-metro area", "EU", "Multiple", "available",
    ];
    for (const raw of live) {
      for (const label of parseGreenhouseLocation(raw).locations) {
        expect(label, raw).not.toMatch(/^(?:U\.S\.(?:A\.?)?|U\.S\. Anywhere|EU|Multiple|available)$/i);
        expect(label, raw).not.toMatch(/^[A-Za-z]{2}-\s/);
        expect(label, raw).not.toMatch(/metro area/i);
        expect(label, raw).not.toMatch(/, (?:London|Dublin|Berlin|Munich|Madrid|Barcelona|Melbourne|Oakland|New York)$/);
        expect(label, raw).not.toMatch(/\//);
        expect(label, raw).not.toMatch(/\band\b/i);
      }
    }
  });

  it.each(["N/A", "n/a", "NA", "tBd", "NONE", "-"])("treats %s as an unknown location", (raw) => {
    expect(parseGreenhouseLocation(` ${raw} `)).toEqual({ locations: [], workMode: "unknown" });
  });

  it("empty or missing location is unknown, never invented", () => {
    expect(parseGreenhouseLocation("")).toEqual({ locations: [], workMode: "unknown" });
    expect(parseGreenhouseLocation(null)).toEqual({ locations: [], workMode: "unknown" });
  });
});

describe("greenhouse job payload parsing", () => {
  it("does not reintroduce placeholders from the offices fallback", () => {
    const jobs = parseGreenhouseJobs({
      jobs: [
        { id: 1, title: "Engineer", absolute_url: "https://example.com/jobs/1", location: { name: "N/A" }, offices: [{ name: "TBD" }] },
        { id: 2, title: "Engineer", absolute_url: "https://example.com/jobs/2", location: { name: "Hybrid" }, offices: [{ name: "N/A" }, { name: "Bangalore" }] },
      ],
    });
    expect(jobs[0].locations).toEqual([]);
    expect(jobs[0].workMode).toBe("unknown");
    expect(jobs[1].locations).toEqual(["Bengaluru"]);
    expect(jobs[1].workMode).toBe("hybrid");
  });

  it("normalizes a real board response shape and strips HTML from content", () => {
    const payload = {
      jobs: [
        {
          id: 123,
          title: "Software Engineer, Payments",
          location: { name: "Bangalore" },
          absolute_url: "https://boards.greenhouse.io/stripe/jobs/123",
          content: "<p>Build <b>payments</b>.</p>",
          updated_at: "2026-10-20T10:00:00.000Z",
          departments: [{ name: "Engineering" }],
        },
      ],
    };
    const jobs = parseGreenhouseJobs(payload);
    expect(jobs).toHaveLength(1);
    expect(jobs[0].externalId).toBe("123");
    expect(jobs[0].title).toBe("Software Engineer, Payments");
    expect(jobs[0].locations).toEqual(["Bengaluru"]);
    expect(jobs[0].snippet).toBe("Build payments.");
    expect(jobs[0].applyUrl).toBe("https://boards.greenhouse.io/stripe/jobs/123");
    expect(jobs[0].department).toBe("Engineering");
  });
});

describe("greenhouse real-board hardening (PR #650 review findings)", () => {
  it("normalizes an offset updated_at to the Z-only shared contract", () => {
    const [job] = parseGreenhouseJobs({
      jobs: [{ id: 9, title: "Software Engineer", absolute_url: "https://boards.greenhouse.io/stripe/jobs/9", updated_at: "2026-10-22T09:17:09-04:00", location: { name: "Seattle" }, content: "" }],
    });
    expect(job.publishedAt).toBe("2026-10-22T13:17:09.000Z");
    expect(catalogJobSchema.safeParse({ ...job, id: 1, companyId: 1, sourceId: 1, jobFunction: null, level: 5 }).success).toBe(true);
  });

  it("splits comma-joined multi-city labels", () => {
    expect(parseGreenhouseLocation("Seattle, San Francisco, New York City")).toEqual({
      locations: ["Seattle", "San Francisco", "New York"],
      workMode: "onsite",
    });
  });

  it("keeps a single-comma city-country label whole", () => {
    expect(parseGreenhouseLocation("London, UK")).toEqual({ locations: ["London, UK"], workMode: "onsite" });
  });

  it("drops the 'from the' qualifier after Remote", () => {
    expect(parseGreenhouseLocation("Remote from the US")).toEqual({ locations: ["US"], workMode: "remote" });
  });

  it("uses office cities when the location label is only a work-mode word", () => {
    const [job] = parseGreenhouseJobs({
      jobs: [{ id: 10, title: "Software Engineer", absolute_url: "https://boards.greenhouse.io/cloudflare/jobs/10", location: { name: "Hybrid" }, offices: [{ name: "Austin" }, { name: "London" }], content: "" }],
    });
    expect(job.workMode).toBe("hybrid");
    expect(job.locations).toEqual(["Austin", "London"]);
  });
});

describe("city-state labels (PR #650 re-review regression)", () => {
  it("honors semicolons between city-state labels", () => {
    expect(parseGreenhouseLocation("New York, NY; Pittsburgh, PA")).toEqual({
      locations: ["New York", "Pittsburgh, PA"],
      workMode: "onsite",
    });
    expect(parseGreenhouseLocation("San Francisco, CA; Chicago, IL; Seattle, WA; New York, NY")).toEqual({
      locations: ["San Francisco", "Chicago", "Seattle", "New York"],
      workMode: "onsite",
    });
    expect(parseGreenhouseLocation("Los Angeles, CA; San Francisco, CA")).toEqual({
      locations: ["Los Angeles, CA", "San Francisco"],
      workMode: "onsite",
    });
  });

  it("keeps a hierarchical city-region-country label whole", () => {
    expect(parseGreenhouseLocation("Los Angeles, California, United States")).toEqual({
      locations: ["Los Angeles, California, United States"],
      workMode: "onsite",
    });
  });

  it("still splits a true comma-joined multi-city label", () => {
    expect(parseGreenhouseLocation("Seattle, San Francisco, New York City")).toEqual({
      locations: ["Seattle", "San Francisco", "New York"],
      workMode: "onsite",
    });
    expect(parseGreenhouseLocation("London, UK")).toEqual({ locations: ["London, UK"], workMode: "onsite" });
  });

  // Live on skipwait.me (Nov 25): ?content=true is entity-encoded HTML; the snippet must be plain text.
  it("turns entity-encoded description HTML into a plain-text snippet", () => {
    const jobs = parseGreenhouseJobs({ jobs: [{ id: 9, title: "Renewals Specialist", absolute_url: "https://boards.greenhouse.io/stripe/jobs/9", location: { name: "Dublin" }, content: "&lt;h2&gt;&lt;strong&gt;Who we are&lt;/strong&gt;&lt;/h2&gt; &lt;p&gt;Stripe is a financial infrastructure platform.&lt;/p&gt;", updated_at: "2026-11-25T00:00:00.000Z", departments: [] }] });
    expect(jobs[0].snippet).toBe("Who we are Stripe is a financial infrastructure platform.");
    expect(jobs[0].snippet).not.toMatch(/[<>]/);
  });
});

describe("the posted date is the first publication, not the last edit (JOBS-catalog-sync-scale, D-503 (5))", () => {
  const job = (dates: Record<string, string | null>) => parseGreenhouseJobs({ jobs: [{
    id: 11, title: "Data Analyst", absolute_url: "https://boards.greenhouse.io/stripe/jobs/11", location: { name: "Pune" }, content: "", ...dates,
  }] })[0];

  it("uses first_published when the board gives it, in the shared Z-only shape", () => {
    expect(job({ first_published: "2026-11-06T10:32:55-05:00", updated_at: "2026-11-19T12:12:30-05:00" }).publishedAt).toBe("2026-11-06T15:32:55.000Z");
  });

  it("falls back to updated_at when first_published is missing, null or unreadable", () => {
    expect(job({ updated_at: "2026-11-19T12:12:30-05:00" }).publishedAt).toBe("2026-11-19T17:12:30.000Z");
    expect(job({ first_published: null, updated_at: "2026-11-19T12:12:30-05:00" }).publishedAt).toBe("2026-11-19T17:12:30.000Z");
    expect(job({ first_published: "not a date", updated_at: "2026-11-19T12:12:30-05:00" }).publishedAt).toBe("2026-11-19T17:12:30.000Z");
  });

  it("has no date when the board gives neither", () => {
    expect(job({}).publishedAt).toBeNull();
  });
});

describe("structured employment type (JOBS-search-scale, section 4.4)", () => {
  const parse = (metadata?: Array<{ name: string; value: string }>) => parseGreenhouseJobs({ jobs: [{ id: 12, title: "Data Analyst", absolute_url: "https://boards.greenhouse.io/stripe/jobs/12", location: { name: "Pune" }, content: "", ...(metadata ? { metadata } : {}) }] })[0];
  it("reads the posting's own Employment Type metadata field", () => {
    expect(parse([{ name: "Employment Type", value: "Full-time" }])).toMatchObject({ employmentType: "full_time" });
    expect(parse([{ name: "Employment Type", value: "Intern" }])).toMatchObject({ employmentType: "internship" });
  });
  it("leaves absent or unrecognised metadata null and never guesses a salary from text", () => {
    expect(parse()).not.toHaveProperty("employmentType");
    expect(parse([{ name: "Employment Type", value: "Other" }])).not.toHaveProperty("employmentType");
    expect(parse([{ name: "Salary", value: "$100,000" }])).not.toHaveProperty("salaryMin");
  });
});

describe("Greenhouse second route: the public board page (D-609)", () => {
  const pageJob = (id: number, title: string, location: string, page: number, total: number, totalPages: number) => ({
    id, title, internal_job_id: id, updated_at: "2026-12-18T15:33:22-05:00", requisition_id: "",
    location, absolute_url: `https://job-boards.greenhouse.io/acme/jobs/${id}`,
    published_at: "2026-04-09T20:28:23-04:00", department: { name: "Engineering", id: 1, path: [] },
    is_featured: false, total, totalPages, page,
  });
  const page = (jobs: ReturnType<typeof pageJob>[], total: number, totalPages: number, pageNumber = 1) => {
    const data = jobs.map(({ total: _total, totalPages: _totalPages, page: _page, ...job }) => job);
    const jobPosts = { count: data.length, page: pageNumber, total, total_pages: totalPages, data };
    return `<html><script>window.__remixContext = ${JSON.stringify({ state: { loaderData: { "routes/$url_token": { jobPosts } } } })};</script></html>`;
  };
  const routingFetch = (pageFor: (pageNumber: number) => string | null, apiStatus = 503) => {
    const calls: string[] = [];
    const fetchImpl: NonNullable<NonNullable<Parameters<typeof fetchJobBoard>[1]>["fetchImpl"]> = async url => {
      const parsed = new URL(String(url));
      calls.push(parsed.href);
      if (parsed.hostname === "boards-api.greenhouse.io") return new Response("api down", { status: apiStatus });
      if (parsed.pathname === "/robots.txt") return new Response("User-agent: *\nAllow: /\n");
      if (parsed.hostname === "job-boards.greenhouse.io" && parsed.pathname === "/acme") {
        const html = pageFor(Number(parsed.searchParams.get("page") ?? 1));
        return html === null ? new Response("page missing", { status: 404 }) : new Response(html);
      }
      return new Response("missing", { status: 404 });
    };
    return { fetchImpl, calls };
  };

  it("reads the complete public board page JobPosting data when the board API fails", async () => {
    const { fetchImpl, calls } = routingFetch(() => page([pageJob(5183044008, "Engineer", "Remote in the US", 1, 1, 1)], 1, 1));
    const result = await fetchJobBoard({ provider: "greenhouse", boardToken: "acme" }, { fetchImpl });
    expect(result).toMatchObject({
      ok: true, notModified: false, etag: null,
      jobs: [{ externalId: "5183044008", title: "Engineer", locations: ["US"], workMode: "remote", department: "Engineering",
        applyUrl: "https://job-boards.greenhouse.io/acme/jobs/5183044008" }],
    });
    expect(calls.some(url => url.startsWith("https://job-boards.greenhouse.io/acme"))).toBe(true);
  });

  it("reads every page and rejects a partial page set instead of replacing the list", async () => {
    const complete = routingFetch(pageNumber => pageNumber === 1
      ? page([pageJob(1, "Engineer", "San Francisco, CA", 1, 3, 2), pageJob(2, "Designer", "New York, NY", 1, 3, 2)], 3, 2, 1)
      : page([pageJob(3, "Analyst", "London, UK", 2, 3, 2)], 3, 2, 2));
    const result = await fetchJobBoard({ provider: "greenhouse", boardToken: "acme" }, { fetchImpl: complete.fetchImpl });
    expect(result.ok).toBe(true);
    if (result.ok && !result.notModified) expect(result.jobs.map(job => job.externalId)).toEqual(["1", "2", "3"]);

    const partial = routingFetch(pageNumber => pageNumber === 1
      ? page([pageJob(1, "Engineer", "San Francisco, CA", 1, 3, 2)], 3, 2, 1)
      : null);
    const failed = await fetchJobBoard({ provider: "greenhouse", boardToken: "acme" }, { fetchImpl: partial.fetchImpl });
    expect(failed).toMatchObject({ ok: false, reason: "http_error", status: 503 });
  });
});

describe("array and object metadata values (issue #2912 follow-up)", () => {
  const board = (metadata: unknown) => ({
    jobs: [{
      id: 42,
      title: "Staff Engineer",
      absolute_url: "https://boards.greenhouse.io/cloudflare/jobs/42",
      location: { name: "Remote in the US" },
      content: "<p>Build things.</p>",
      metadata,
    }],
  });

  it("parses a board whose metadata values are arrays and objects", async () => {
    const payload = board([
      { name: "Employment Type", value: "Full-time" },
      { name: "Currency", value: { unit: "USD", amount: 1000 } },
      { name: "Currency Range", value: { unit: "USD", min_value: 1000, max_value: 2000 } },
      { name: "Locations", value: ["Remote in the US", "Canada"] },
      { name: "Tags", value: [{ name: "Engineering" }] },
    ]);
    const result = await fetchJobBoard(
      { provider: "greenhouse", boardToken: "cloudflare" },
      { fetchImpl: async () => new Response(JSON.stringify(payload), { status: 200 }) },
    );
    expect(result.ok).toBe(true);
    if (!result.ok || result.notModified) throw new Error("expected a parsed board");
    expect(result.jobs).toHaveLength(1);
    expect(result.jobs[0]).toMatchObject({
      externalId: "42",
      title: "Staff Engineer",
      applyUrl: "https://boards.greenhouse.io/cloudflare/jobs/42",
      employmentType: "full_time",
    });
    expect(() => parseGreenhouseJobs(payload)).not.toThrow();
  });

  it("keeps scalar metadata parsing unchanged", () => {
    const jobs = parseGreenhouseJobs(board([
      { name: "Employment Type", value: "Intern" },
      { name: "Salary", value: 120000 },
      { name: "Note", value: null },
    ]));
    expect(jobs[0]).toMatchObject({ employmentType: "internship" });
  });

  it("still rejects a malformed required field as invalid_payload", async () => {
    for (const bad of [
      { jobs: [{ id: 1, absolute_url: "https://boards.greenhouse.io/acme/jobs/1" }] },
      { jobs: [{ id: 1, title: "Engineer", absolute_url: "not-a-url" }] },
      { jobs: [{ title: "Engineer", absolute_url: "https://boards.greenhouse.io/acme/jobs/1" }] },
    ]) {
      const result = await fetchJobBoard(
        { provider: "greenhouse", boardToken: "acme" },
        { fetchImpl: async () => new Response(JSON.stringify(bad), { status: 200 }) },
      );
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.reason).toBe("invalid_payload");
    }
  });
});

  // JOBS-1930-location-country-region (D-743): a country-prefix, multi-country or region-word label is
  // normalized to the whole places it names; a region word (Americas, Europe, EU) names no single place.
  it.each([
    ["Canada - Toronto", ["Toronto"]],
    ["Canada-Toronto", ["Toronto"]],
    ["USA - Boston, MA", ["Boston, MA"]],
    ["APAC - Australia", ["Australia"]],
    ["Japan - APAC", ["Japan"]],
    ["Singapore, - APAC", ["Singapore"]],
    ["Americas", []],
    ["Europe", []],
    ["EU", []],
    // D-747 splits "/" at the list level before D-743's list normalization, and D-747 keeps US/USA as written.
    ["USA/Canada", ["USA", "Canada"]],
    ["US/Canada", ["US", "Canada"]],
    ["US, Canada", ["US", "Canada"]],
    ["Canada, United States", ["Canada", "United States"]],
    ["United States & Canada", ["United States", "Canada"]],
    ["US and Canada time zones", ["US", "Canada"]],
    ["Canada, UK", ["Canada", "UK"]],
    ["Korea, Japan", ["Korea", "Japan"]],
    ["Singapore, Australia", ["Singapore", "Australia"]],
    ["Australia, Singapore, Malaysia, Hong Kong", ["Australia", "Singapore", "Malaysia", "Hong Kong"]],
    ["New York, US, Canada", ["New York", "US", "Canada"]],
    ["Canada, - India", ["Canada", "India"]],
    ["US/LATAM", ["US"]],
    ["Canada Locations", ["Canada"]],
    ["Any, United States", ["United States"]],
    ["Mapbox Japan", ["Japan"]],
    ["Europe, Americas", []],
    ["Europe/ Americas", []],
    ["Americas, Europe", []],
    ["Americas, EU", []],
  ] as const)("normalizes a country-prefix, multi-country or region-word label: %s", (raw, locations) => {
    expect(parseGreenhouseLocation(raw)).toEqual({ locations: [...locations], workMode: "onsite" });
  });

  it("drops the leading 'Any, ' after a work-mode word, keeping the remote mode (Fivetran live string)", () => {
    expect(parseGreenhouseLocation("Remote, Any, United States, AMER")).toEqual({
      locations: ["United States"],
      workMode: "remote",
    });
  });

  it("leaves no country prefix, multi-country list, region word or brand on the live labels", () => {
    const live = [
      "Americas", "Canada - Toronto", "Canada-Toronto", "Canada, United States", "Canada Locations",
      "USA/Canada", "US, Canada", "US/Canada", "US/LATAM", "Europe, Americas", "Europe/ Americas",
      "Mapbox Japan", "Americas, Europe", "United States & Canada", "Americas, EU", "APAC - Australia",
      "Australia, Singapore, Malaysia, Hong Kong", "Canada (EST)", "Canada, - India", "Canada, UK",
      "Japan - APAC", "Korea, Japan", "New York, US, Canada", "Singapore, - APAC", "Singapore, Australia",
      "US and Canada time zones", "USA - Boston, MA", "Any, United States", "Remote, Any, United States, AMER",
    ];
    for (const raw of live) {
      for (const label of parseGreenhouseLocation(raw).locations) {
        expect(label, raw).not.toMatch(/^(?:Americas|Europe|EU)$/i);
        expect(label, raw).not.toMatch(/^(?:Canada|USA?|APAC|Japan|Singapore|Australia)\s*[-–—]\s*\S/i);
        expect(label, raw).not.toMatch(/[/&]|\sand\s/);
        expect(label, raw).not.toMatch(/\s[-–—]\s*(?:AMER|APAC|EMEA|LATAM|NAMER|S\.AMER)$/i);
        expect(label, raw).not.toMatch(/\s+locations?$/i);
        expect(label, raw).not.toMatch(/^any,\s/i);
        expect(label, raw).not.toMatch(/\btime\s*zones?$/i);
        expect(label, raw).not.toBe("Mapbox Japan");
      }
    }
  });

  it("keeps a coded US-CA-San Francisco label, a country-qualified city and 'and' place names whole", () => {
    expect(parseGreenhouseLocation("US-CA-San Francisco")).toEqual({ locations: ["US-CA-San Francisco"], workMode: "onsite" });
    expect(parseGreenhouseLocation("Canada (Ontario)")).toEqual({ locations: ["Canada (Ontario)"], workMode: "onsite" });
    expect(parseGreenhouseLocation("London, UK")).toEqual({ locations: ["London, UK"], workMode: "onsite" });
    expect(parseGreenhouseLocation("Ontario, Canada")).toEqual({ locations: ["Ontario, Canada"], workMode: "onsite" });
    expect(parseGreenhouseLocation("Trinidad and Tobago; Remote")).toEqual({ locations: ["Trinidad and Tobago"], workMode: "remote" });
  });

// JOBS-1930-location-leftovers (D-769): the last 28 raw Location filter labels from the Ashby and
// Greenhouse boards normalize to the whole places they name, never an office, building, metro,
// placeholder or typo label. Every live string below is from GET /api/jobs/results?offset=0.
describe("Ashby office, metro and placeholder labels (JOBS-1930-location-leftovers, D-769)", () => {
  it.each([
    ["Berlin-Trion Building", ["Berlin"]],
    ["Berlin-Das Center", ["Berlin"]],
    ["Bangalore-MSO", ["Bengaluru"]],
    ["Munich-MSO", ["Munich"]],
    ["Tel Aviv-MSO", ["Tel Aviv"]],
    ["Mumbai-MSO", ["Mumbai"]],
    ["PL-Warsaw-Lixa C", ["Warsaw"]],
    ["SE-Stockholm-MSO", ["Stockholm"]],
    ["CN-Beijing-MSO", ["Beijing"]],
    ["NZ-Auckland-MSO", ["Auckland"]],
    ["FutureSite-DE-Berlin", ["Berlin"]],
    ["Fins Only-AU-Sydney", ["Sydney"]],
    ["Fins Only-DE-Munich-MSO", ["Munich"]],
    ["Ontario-Toronto", ["Toronto"]],
    ["US-NY-New York", ["New York"]],
    ["US-VA-McLean", ["McLean"]],
    ["FL-Jacksonville", ["Jacksonville"]],
    ["UT-Cottonwood Heights", ["Cottonwood Heights"]],
    ["SF-San Francisco. TX-Frisco", ["San Francisco", "Frisco"]],
    ["NJ Metro", ["New Jersey"]],
    ["VA Metro", ["Virginia"]],
    ["PA Metro", ["Pennsylvania"]],
    ["WV Metro", ["West Virginia"]],
    ["East Coast", ["United States"]],
    ["US East Coast", ["United States"]],
    ["Berlin, Sweden", ["Berlin"]],
    ["San Francsico", ["San Francisco"]],
    ["Toro", []],
    ["Premium", []],
    ["National", []],
    ["REM", []],
    ["NYC-Privy", ["New York"]],
    ["New York Privy", ["New York"]],
    ["IL & New York", ["New York"]],
  ] as const)("normalizes the live label %s to its whole place", (raw, locations) => {
    expect(parseGreenhouseLocation(raw)).toEqual({ locations: [...locations], workMode: "onsite" });
  });

  // The live raw strings behind the Stripe facets: the label sits in a comma list or after a dash prefix.
  it.each([
    ["US - National", [], "onsite"],
    ["US - Premium", [], "onsite"],
    ["US-REM, CHI, ATL", ["Chicago", "Atlanta"], "onsite"],
    ["US - East Coast, New York, US - Remote", ["United States", "New York", "US"], "remote"],
    ["Chicago, Atlanta, US-Remote, Toro", ["Chicago", "Atlanta", "US"], "remote"],
    ["Dublin, London, Paris, Berlin, Sweden (Remote)", ["Dublin", "London", "Paris", "Berlin"], "remote"],
    ["San Francisco, CA; Chicago, IL & New York, NY", ["San Francisco", "Chicago", "New York"], "onsite"],
    ["New York Privy HQ", ["New York"], "onsite"],
    // Okta and SoFi live raw strings: a work-mode word leaves extra spaces, and dash-coded labels sit in a comma list.
    ["US Remote East Coast", ["United States"], "remote"],
    [
      "NY-New York, SF-San Francisco. TX-Frisco, FL-Jacksonville, DE-Greenville, UT-Cottonwood Heights, NC-Charlotte",
      ["New York", "San Francisco", "Frisco", "Jacksonville", "DE-Greenville", "Cottonwood Heights", "NC-Charlotte"],
      "onsite",
    ],
  ] as const)("normalizes the live raw shape %s to its whole places", (raw, locations, workMode) => {
    expect(parseGreenhouseLocation(raw)).toEqual({ locations: [...locations], workMode });
  });

  it("leaves no office, building, metro, placeholder or typo label on the live strings", () => {
    const live = [
      "Berlin-Trion Building", "Berlin-Das Center", "Bangalore-MSO", "Munich-MSO", "Tel Aviv-MSO",
      "Mumbai-MSO", "PL-Warsaw-Lixa C", "SE-Stockholm-MSO", "CN-Beijing-MSO", "NZ-Auckland-MSO",
      "FutureSite-DE-Berlin", "Fins Only-AU-Sydney", "Fins Only-DE-Munich-MSO", "Ontario-Toronto",
      "US-NY-New York", "US-VA-McLean", "FL-Jacksonville", "UT-Cottonwood Heights",
      "SF-San Francisco. TX-Frisco", "NJ Metro", "VA Metro", "PA Metro", "WV Metro", "East Coast",
      "US East Coast", "Berlin, Sweden", "San Francsico", "Toro", "Premium", "National", "REM",
      "NYC-Privy", "New York Privy", "IL & New York",
    ];
    for (const raw of live) {
      for (const label of parseGreenhouseLocation(raw).locations) {
        expect(label, raw).not.toMatch(/\b(?:Metro|Privy|MSO|Building|Center|FutureSite|Fins Only|Lixa C)\b/i);
        expect(label, raw).not.toMatch(/^(?:Toro|Premium|National|REM|East Coast|US East Coast)$/i);
        expect(label, raw).not.toBe("San Francsico");
        expect(label, raw).not.toBe("Berlin, Sweden");
        expect(label, raw).not.toMatch(/^[A-Za-z]{2,3}-/);
      }
    }
  });
});

// JOBS-1930-location-street-numeric (D-883): the last 16 non-place labels from the live Location
// filter are bare numbers, street addresses, a test label and region phrases; real places that
// contain "Central" or "West Coast" stay whole.
describe("street, numeric and region labels (JOBS-1930-location-street-numeric, D-883)", () => {
  it.each([
    ["King Abdullah Economic City, 02", ["King Abdullah Economic City"], "onsite"],
    ["01, Saudi Arabia", ["Saudi Arabia"], "onsite"],
    ["Paris, 75", ["Paris"], "onsite"],
    ["Toulouse, 31", ["Toulouse"], "onsite"],
    ["248 Tubeway Drive, Carol Stream, IL", ["Carol Stream, IL"], "onsite"],
    ["815 W Pershing St, Chicago, IL", ["Chicago"], "onsite"],
    ["5041 W 2400 S, West Valley City, UT", ["West Valley City, UT"], "onsite"],
    ["1021 W Adams St, Chicago, IL", ["Chicago"], "onsite"],
    ["z-Test & Templates Only", [], "unknown"],
    ["US Central", [], "onsite"],
    ["Remote - US Central", [], "remote"],
    ["USCA", [], "onsite"],
    ["US West Coast", [], "onsite"],
    ["West Coast - United States", [], "onsite"],
    ["Central - United States", [], "onsite"],
    ["Northeast - United States", [], "onsite"],
    ["Central & Texas Region", [], "onsite"],
    ["Alexandra Road", [], "onsite"],
    ["Tel Aviv 1", ["Tel Aviv"], "onsite"],
  ] as const)("drops the non-place label from %s", (raw, locations, workMode) => {
    expect(parseGreenhouseLocation(raw)).toEqual({ locations: [...locations], workMode });
  });

  it.each([
    ["Central, Singapore", ["Central, Singapore"]],
    ["West Coast, New Zealand", ["West Coast, New Zealand"]],
    ["Belgrade, Central Serbia", ["Belgrade", "Central Serbia"]],
    ["Central Visayas, Philippines", ["Central Visayas, Philippines"]],
    ["Central", ["Central"]],
    ["King Abdullah Economic City", ["King Abdullah Economic City"]],
    ["Carol Stream, IL", ["Carol Stream, IL"]],
    ["Chicago", ["Chicago"]],
    ["Tel Aviv", ["Tel Aviv"]],
    ["Fictional Harbor 1", ["Fictional Harbor 1"]],
    ["Fictional Harbor 18", ["Fictional Harbor 18"]],
    ["US East Coast", ["United States"]],
    ["East Coast", ["United States"]],
  ] as const)("keeps the real place label %s unchanged", (raw, locations) => {
    expect(parseGreenhouseLocation(raw)).toEqual({ locations: [...locations], workMode: "onsite" });
  });

  it("leaves no bare number, street address, test label or region phrase on the live strings", () => {
    const live = [
      "King Abdullah Economic City, 02", "01, Saudi Arabia", "Paris, 75", "Toulouse, 31",
      "248 Tubeway Drive, Carol Stream, IL", "815 W Pershing St, Chicago, IL",
      "5041 W 2400 S, West Valley City, UT", "1021 W Adams St, Chicago, IL",
      "z-Test & Templates Only", "US Central", "Remote - US Central", "USCA", "US West Coast",
      "West Coast - United States", "Central - United States", "Northeast - United States",
      "Central & Texas Region", "Alexandra Road", "Tel Aviv 1",
    ];
    for (const raw of live) {
      for (const label of parseGreenhouseLocation(raw).locations) {
        expect(label, raw).not.toMatch(/^\d+$/);
        expect(label, raw).not.toMatch(/\b(?:St|Street|Drive|Road|Ave|Avenue|Blvd|Lane|Way|Court|Place)\.?$/i);
        expect(label, raw).not.toMatch(/^(?:US Central|USCA|US West Coast|West Coast - United States|Central - United States|Northeast - United States|Central & Texas Region)$/i);
        expect(label, raw).not.toBe("z-Test & Templates Only");
        expect(label, raw).not.toBe("Tel Aviv 1");
      }
    }
  });
});

describe("the apply link a seeker is handed", () => {
  it("substitutes a title placeholder with a slug of the posting's own title", () => {
    expect(normalizeApplyUrl("https://www.wiz.io/careers/job/4737076006/:title?gh_jid=4737076006", "Strategic Events Manager"))
      .toBe("https://www.wiz.io/careers/job/4737076006/strategic-events-manager?gh_jid=4737076006");
  });

  it("drops the segment rather than printing a placeholder when there is no title", () => {
    expect(normalizeApplyUrl("https://example.com/jobs/1/:title?x=2", "   "))
      .toBe("https://example.com/jobs/1?x=2");
  });

  it("leaves an ordinary link untouched", () => {
    const url = "https://boards.greenhouse.io/wizinc/jobs/4737076006";
    expect(normalizeApplyUrl(url, "Strategic Events Manager")).toBe(url);
  });
});
