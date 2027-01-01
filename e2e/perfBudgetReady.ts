import { z } from "zod";
import { companyDirectoryResponseSchema } from "../shared/companies";
import { isVerifiedReferrer, referrerAccessResponseSchema } from "../shared/referrerAccess";

export const PERF_ROUTES = [
  { id: "home", audience: "public", path: "/", readiness: "home" },
  { id: "explore", audience: "public", path: "/explore", readiness: "explore" },
  { id: "requests", audience: "seeker", path: "/requests", readiness: "requests" },
  { id: "referrer-home", audience: "referrer", path: "/referrer-home", readiness: "referrer-home" },
  { id: "queue", audience: "referrer", path: "/queue", readiness: "queue" },
  { id: "inbox", audience: "referrer", path: "/inbox", readiness: "inbox" },
] as const;
export type PerfRouteId = typeof PERF_ROUTES[number]["id"];
export type PerfRoute = typeof PERF_ROUTES[number];
export type PerfEvidence = ReturnType<typeof newPerfEvidence>;
export function newPerfEvidence() {
  return { authMatched: false, identityMatched: false, access: false, companies: false, mine: false,
    inboxNew: false, inboxSaved: false, inboxCompleted: false, inboxBundle: false, homeBundle: false, preferences: false };
}

const identitySchema = z.object({ id: z.union([z.number().int().positive(), z.string().min(1)]), email: z.string().nullish() });
const authSchema = z.array(z.object({ result: z.object({ data: z.object({ json: identitySchema.nullable() }) }) }));
const listSchema = z.object({ requests: z.array(z.object({ id: z.number().int().positive() })) });
const preferencesSchema = z.object({ referralCapacity: z.number().int().min(1).max(15).optional(), paused: z.boolean().optional() });
const bundleSchema = z.object({ access: referrerAccessResponseSchema, inboxNew: listSchema.nullable(),
  inboxCompleted: listSchema.nullable(), preferences: preferencesSchema.nullish() });

/** Private identities are compared only in memory; callers must never persist them. */
export function readPerfIdentity(body: string, index = 0): z.infer<typeof identitySchema> | null | undefined {
  try { const parsed = authSchema.safeParse(JSON.parse(body)); return parsed.success ? parsed.data[index]?.result.data.json : undefined; }
  catch { return undefined; }
}
export function perfAccessMatches(body: string, expectedDomain: string): boolean {
  try {
    const parsed = referrerAccessResponseSchema.safeParse(JSON.parse(body));
    return parsed.success && isVerifiedReferrer(parsed.data) && parsed.data.codeRequired !== true && parsed.data.workEmailDomain === expectedDomain;
  } catch { return false; }
}

/** Called only for GET responses belonging to the current document navigation. No body survives this call. */
export function recordPerfResponse(evidence: PerfEvidence, response: { path: string; status: number; body: string }, expectedId: string | null, expectedDomain: string): void {
  const url = new URL(response.path, "http://local.invalid");
  const ok = response.status >= 200 && response.status < 300;
  if (url.pathname.startsWith("/api/trpc/")) {
    const index = decodeURIComponent(url.pathname.slice("/api/trpc/".length)).split(",").indexOf("auth.me");
    if (index < 0) return;
    const identity = ok ? readPerfIdentity(response.body, index) : undefined;
    evidence.authMatched = identity !== undefined && (expectedId === null ? identity === null : identity !== null);
    evidence.identityMatched = evidence.authMatched && (identity === null ? expectedId === null : identity !== undefined && String(identity.id) === expectedId);
    return;
  }
  if (url.pathname === "/api/company-referrals/access") {
    evidence.access = ok && perfAccessMatches(response.body, expectedDomain);
    // PERF-phone-budget-2500-next (BUG-5926, BUG-2089): the inbox's one verdict-and-lists call carries the lists
    // themselves when the session gate passed as a verified referrer; the rows are the same the inbox endpoint
    // returns, and the DOM readiness check still proves they painted.
    if (ok && url.searchParams.get("inbox") === "1") {
      try {
        const payload = JSON.parse(response.body) as { inboxNew?: unknown; inboxCompleted?: unknown };
        if (listSchema.safeParse(payload.inboxNew).success) evidence.inboxNew = true;
        if (listSchema.safeParse(payload.inboxCompleted).success) evidence.inboxCompleted = true;
      } catch { /* An unreadable response supplies no inbox evidence. */ }
    }
    return;
  }
  try {
    const payload = JSON.parse(response.body);
    if (url.pathname === "/api/companies") evidence.companies = ok && companyDirectoryResponseSchema.safeParse(payload).success;
    if (url.pathname === "/api/company-referrals/mine") evidence.mine = ok && listSchema.safeParse(payload).success;
    if (url.pathname === "/api/referrer-preferences") evidence.preferences = ok && z.object({ preferences: preferencesSchema }).safeParse(payload).success;
    if (url.pathname === "/api/company-referrals/inbox") {
      const valid = ok && listSchema.safeParse(payload).success;
      switch (url.searchParams.get("scope")) {
        case "new": evidence.inboxNew = valid; break;
        case "saved": evidence.inboxSaved = valid; break;
        case "completed": evidence.inboxCompleted = valid; break;
      }
    }
    if (url.pathname === "/api/referrer/home-bundle") {
      const parsed = bundleSchema.safeParse(payload);
      const verified = ok && parsed.success && perfAccessMatches(JSON.stringify(parsed.data.access), expectedDomain);
      evidence.access = verified;
      const lists = verified && parsed.success && parsed.data.inboxNew !== null && parsed.data.inboxCompleted !== null;
      if (url.searchParams.get("parts") === "inbox") evidence.inboxBundle = lists;
      else evidence.homeBundle = lists && parsed.success && parsed.data.preferences != null;
    }
  } catch { /* An unreadable response supplies no readiness evidence. */ }
}

export function perfDataReady(id: PerfRouteId, evidence: PerfEvidence): boolean {
  if (!evidence.authMatched || !evidence.identityMatched) return false;
  switch (id) {
    case "home": return true;
    case "explore": return evidence.companies;
    case "requests": return evidence.mine;
    case "queue": return evidence.access && evidence.inboxNew && evidence.inboxSaved;
    case "inbox": return evidence.access && evidence.mine && (evidence.inboxBundle || (evidence.inboxNew && evidence.inboxCompleted));
    case "referrer-home": return evidence.access && (evidence.homeBundle || (evidence.preferences && evidence.inboxNew && evidence.inboxCompleted));
  }
}

/** Self-contained so Playwright can serialize it directly into the browser. */
export function perfDomReady({ id, homeHeading }: { id: PerfRouteId; homeHeading: string }): boolean {
  const visible = (element: Element | null, inViewport = true): element is HTMLElement => {
    if (!(element instanceof HTMLElement)) return false;
    for (let node: HTMLElement | null = element; node; node = node.parentElement) {
      const style = getComputedStyle(node);
      if (node.hidden || node.hasAttribute("inert") || node.getAttribute("aria-hidden") === "true" || style.display === "none" || style.visibility === "hidden" || style.visibility === "collapse" || style.opacity === "0") return false;
    }
    const box = element.getBoundingClientRect();
    return box.width > 0 && box.height > 0 && (!inViewport || (box.bottom > 0 && box.right > 0 && box.top < innerHeight && box.left < innerWidth));
  };
  const screen = (name: string) => document.querySelector(`[data-skipwait-screen="${name}"]`);
  // An external reimplementation of this predicate must keep this first requirement: on home the root is
  // [data-testid="goal-mobile-landing"], and a check written against the hero island alone returns false forever -
  // it did for a whole hour on 30 Dec 2026, and it read as "the predicate never becomes true" rather than as a
  // missing condition. Everything below hangs off `root`.
  const root = id === "home" ? document.querySelector('[data-testid="goal-mobile-landing"]')
    : id === "explore" ? screen("find-a-referral") : id === "requests" ? screen("my-requests")
    : id === "queue" ? document.querySelector("main") : screen(id);
  if (!visible(root, false) || !navigator.onLine) return false;
  // PERF-hero-static-island: the landing's hero (headline, search form) paints from the static island outside
  // #root before React mounts, so on a page that carries one the readiness signal is read there. Same elements,
  // same heading text, same enabled search button - the probe follows the content, and a page with neither
  // still fails. It is deliberately not a check that the island exists.
  const heroHost = id === "home" ? document.getElementById("sw-hero-island") ?? root : root;
  const blockers = '[data-testid="goal-error-state"],[data-testid="asks-slots-error"],[data-testid="goal-skeleton-rows"],[data-testid="goal-offline-state"],[data-skipwait-loading="true"],[aria-busy="true"],[data-skipwait-screen$="sign-in"],[data-skipwait-screen="referrer-step-up"],[role="alert"]';
  if ([...document.querySelectorAll(blockers)].some(element => visible(element, false))) return false;
  const paragraphs = [...root.querySelectorAll("p")];
  if (paragraphs.some(element => visible(element, false) && /offline|still checking for replies|Some conversations could not load/i.test(element.textContent ?? ""))) return false;
  // A partial-source loading sentence can be outside <main> in a fixture or portal.
  if ([...document.querySelectorAll('[role="status"]')].some(element => visible(element, false) && /offline|still checking for replies/i.test(element.textContent ?? ""))) return false;
  const has = (selector: string) => [...root.querySelectorAll(selector)].some(element => visible(element));
  // Markup whitespace is not a readiness signal: the same words, compared after collapsing runs of whitespace.
  const sameText = (element: Element, text: string) => (element.textContent ?? "").replace(/\s+/g, " ").trim() === text;
  const exactParagraphIn = (host: Element, selector: string, text: string) => [...host.querySelectorAll(selector)].some(element => visible(element) && sameText(element, text));
  const exactParagraph = (selector: string, text: string) => exactParagraphIn(root, selector, text);
  const emptyTitle = (titles: string[]) => [...root.querySelectorAll('[data-testid="goal-empty-state"]')].some(element => {
    const title = element.querySelector("p"); return visible(title) && titles.includes(title.textContent?.trim() ?? "");
  });
  switch (id) {
    case "home": {
      // Only the unified entry counts, not a legacy search-only or link-only shell.
      const form = heroHost.querySelector('form[role="search"][action="/explore"][method="get"]');
      const input = form?.querySelector('input[data-sw-bar-input][name="q"][type="text"][placeholder="Job title or job link"]') ?? null;
      const submit = form?.querySelector('button[type="submit"][data-g-primary="true"]') ?? null;
      return exactParagraphIn(heroHost, "h1", homeHeading) && visible(input) && !input.matches(':disabled, [readonly], [aria-disabled="true"]')
        && visible(submit) && !submit.matches(':disabled, [aria-disabled="true"]') && submit.textContent?.trim() === "Search";
    }
    case "explore": return (has('[data-testid="goal-directory-summary"]') && has('ul[aria-label="Companies"] [data-testid^="goal-company-"]')) || emptyTitle(["No matching companies yet"]);
    case "requests": return has('section[aria-labelledby="requests-next-step"] [data-g-primary="true"]');
    case "referrer-home": return has('section[aria-labelledby="referrer-requests-heading"]') && has('[role="progressbar"][aria-label$="referral capacity remaining"]');
    // The empty states are MyCompanyInbox's and GoalInbox's own words; scripts/perfBudgetReady.test.ts reads them from
    // those files, so a copy change fails there rather than here (BUG-7817: an empty queue read as not ready).
    case "queue": return has('section[aria-labelledby="queue-h"] [data-testid="goal-list-row"]') || emptyTitle(["New referral requests are paused", "No referrals to review right now.", "Ready to help?"]);
    case "inbox": return has('[data-testid="goal-list-row"]') || ["No conversations yet.", "No active conversations."].some(reason => exactParagraph('section[aria-labelledby="goal-next-step-heading"] p', reason));
  }
}
