// Fixture-only HTTP boundary, following tools/capture-live.mjs. Never authenticates
// against a real server, sends a request, or calls an identity/provider service.
import { readFileSync } from "node:fs";

export const JOB_URL = "https://careers.native-fixture.example/jobs/proof-engineer";
export const OWN_LINK = "https://skipwait.example/refer/native-fixture/proof-insider";
export const company = {
  slug: "native-fixture", name: "Native Fixture", initials: "NF",
  industry: "Technology", location: "Remote", functions: ["Engineering"],
  blurb: "Fictional company used only for local browser proof.",
  domains: ["native-fixture.example"], referrerPresence: "none",
};
const fixture = name => JSON.parse(readFileSync(new URL(`../../tools/fixtures/${name}.json`, import.meta.url), "utf8"));

export function apiFixture(audience) {
  const referrer = audience === "referrer";
  const base = fixture(referrer ? "referrer-home__sample-empty" : "ask__composer");
  const signedIn = {
    ...base.signedIn, id: referrer ? 9 : 7,
    name: referrer ? "Native Proof Referrer" : "Native Proof Seeker",
    email: referrer ? "referrer@native-fixture.example" : "seeker@example.test",
    openId: "fixture-only", loginMethod: "fixture", role: "user",
    createdAt: "2026-12-01T00:00:00.000Z", updatedAt: "2026-12-04T00:00:00.000Z",
    lastSignedIn: "2026-12-04T00:00:00.000Z",
  };
  const access = {
    verifiedCompanyAccess: referrer, workEmailDomain: referrer ? company.domains[0] : null,
    companyName: referrer ? company.name : null, companyInitials: referrer ? company.initials : null,
  };
  const routes = new Map(base.routes.map(route => [route.path, { status: route.status, body: route.body }]));
  const put = (path, body, status = 200) => routes.set(path, { status, body });
  put("/api/credits/summary", { summary: { totalAvailable: 4 } });
  put("/api/ask-drafts", { draft: null });
  put("/api/companies", { companies: [company] });
  put(`/api/companies/${company.slug}`, { company });
  put(`/api/companies/${company.slug}/opportunities`, { opportunities: [] });
  put(`/api/companies/${company.slug}/jobs`, {
    jobs: [], nextCursor: null, facets: { locations: {}, levels: {}, functions: {} },
    source: null, syncedAt: null, completeness: "unavailable",
  });
  put(`/api/companies/${company.slug}/response-signal`, { signal: { state: "insufficient" } });
  put("/api/company-referrals/access", access);
  put("/api/company-referrals/mine", { requests: [] });
  put("/api/profile/setup", {
    goal: "Actively looking", roles: [], level: "", links: [], city: "", countries: "",
    remote: true, visa: "No sponsorship needed", resume: { id: 77, fileName: "native-proof-resume.pdf" },
  });
  put("/api/profile/me", { profile: { workEmailVerifiedAt: "2026-12-03T00:00:00.000Z", referralCapacity: 3 } });
  put("/api/auth/passkey/availability", { available: false });
  put("/api/auth/passkey/list", { passkeys: [] });
  put("/api/referrer-fast-track/me", { link: {
    vanityAlias: "proof-insider", companyDomain: company.domains[0], isActive: true,
    vanityUrl: OWN_LINK, screenName: "proof-insider",
  } });
  if (referrer) {
    const home = routes.get("/api/referrer/home-bundle").body;
    home.access = access;
    home.profile.profile.workEmailVerifiedAt = "2026-12-03T00:00:00.000Z";
  }
  return { signedIn, routes };
}

export async function interceptApis(context, audience) {
  const { signedIn, routes } = apiFixture(audience);
  const state = { linkError: false, previewError: false, writes: [], unmocked: [] };
  await context.route("**/*", async route => {
    const request = route.request();
    const url = new URL(request.url());
    // Everything external is blocked, including analytics and fixture job/link hosts.
    if (url.hostname !== "127.0.0.1") return route.abort("blockedbyclient");
    if (!url.pathname.startsWith("/api/")) return route.continue();
    const json = (body, status = 200) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
    if (url.pathname.startsWith("/api/trpc/")) {
      const procedures = url.pathname.slice("/api/trpc/".length).split(",");
      return json(procedures.map(name => ({ result: { data: { json: name === "auth.me" ? signedIn : null } } })));
    }
    if (request.method() !== "GET") state.writes.push({ method: request.method(), path: url.pathname });
    if (url.pathname === "/api/referrer-fast-track/me" && state.linkError) {
      return json({ error: "Fixture link service is unavailable. Try again." }, 503);
    }
    if (url.pathname === "/api/job-link/preview") {
      if (state.previewError) return route.abort("internetdisconnected");
      return json({ canonicalUrl: JOB_URL, status: "fresh", employerConfidence: "direct-domain",
        companyDomain: company.domains[0], companyName: company.name, roleTitle: "Proof Engineer", fetched: true });
    }
    const hit = routes.get(url.pathname);
    if (hit) return json(hit.body, hit.status);
    state.unmocked.push({ method: request.method(), path: url.pathname });
    return json({ error: "Not provided by local browser fixture" }, 404);
  });
  return state;
}
