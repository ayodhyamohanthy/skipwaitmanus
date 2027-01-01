// @vitest-environment node
// D-947 (REFER-shell-surface-routes): one shared referrer-surface predicate for both shells.
// D-973 (REFER-door-referrer-pages): one door URL helper for every signed-out referrer entry.
import { describe, expect, it } from "vitest";
import { isReferrerSurfaceLocation, isReferrerSurfacePath, referDoorHref, referDoorSignInReturnTo, referrerDoorReturnTo, referrerForgotPasswordHref, referrerPageReturnTo, referrerSignInHref, safeReturnTo, sharedPageReferrerReturnTo } from "./referrerSignIn";

describe("isReferrerSurfacePath", () => {
  it.each([
    "/queue",
    "/referrer",
    "/referrer-home",
    "/referrer-setup",
    "/referrer/impact",
    "/referrer/find-candidates",
    "/referrer/wall-link",
    "/verify",
    "/post-opportunity",
    "/drives/new",
    "/verified-history",
  ])("treats %s as a referrer surface", path => {
    expect(isReferrerSurfacePath(path)).toBe(true);
  });

  it.each([
    "/requests",
    "/explore",
    "/drive/acme-2026",
    "/invite",
    "/inbox",
    "/conversation/12",
    "/plans",
    "/referral-proof",
  ])("keeps %s a shared or seeker surface", path => {
    expect(isReferrerSurfacePath(path)).toBe(false);
  });

  it("keeps the work-email sign-in href unchanged", () => {
    expect(referrerSignInHref()).toBe("/sign-in?intent=referrer&returnTo=%2Freferrer-setup");
  });
});

// REFER-invite-mode-shell-entry (D-1391): /invite is shared for its seeker request panel (mode=request,
// the default) but invite mode is the referrer-network "Invite someone inside." page; the shell must
// classify it as a referrer surface only with the exact mode=invite query.
describe("isReferrerSurfaceLocation (D-1391)", () => {
  it("treats /invite with mode=invite as a referrer surface", () => {
    expect(isReferrerSurfaceLocation("/invite", "?mode=invite")).toBe(true);
    expect(isReferrerSurfaceLocation("/invite", "mode=invite")).toBe(true);
  });

  it("keeps /invite without the invite mode a shared surface", () => {
    expect(isReferrerSurfaceLocation("/invite", "")).toBe(false);
    expect(isReferrerSurfaceLocation("/invite", "?mode=request")).toBe(false);
    expect(isReferrerSurfaceLocation("/invite", "?mode=invite-other")).toBe(false);
  });

  it("keeps the path-only referrer surfaces true for any location and other paths false", () => {
    expect(isReferrerSurfaceLocation("/queue", "?request=7")).toBe(true);
    expect(isReferrerSurfaceLocation("/referrer", "?mode=invite")).toBe(true);
    expect(isReferrerSurfaceLocation("/explore", "?mode=invite")).toBe(false);
  });
});

describe("referrerDoorReturnTo invite mode (D-1391)", () => {
  it("keeps /invite?mode=invite through the door", () => {
    expect(referrerDoorReturnTo("/invite?mode=invite")).toBe("/invite?mode=invite");
  });

  it("drops any other query parameter on /invite?mode=invite", () => {
    expect(referrerDoorReturnTo("/invite?mode=invite&next=//evil.com")).toBe("/invite?mode=invite");
    expect(referrerDoorReturnTo("/invite?next=https%3A%2F%2Fevil.example&mode=invite")).toBe("/invite?mode=invite");
  });

  it.each(["/invite", "/invite?mode=request", "/invite?mode=INVITE", "/invite?view=invite", "/invite?mode=invite%20"])("falls back to the setup path for %s", value => {
    expect(referrerDoorReturnTo(value)).toBe("/referrer-setup");
  });
});

describe("referrerForgotPasswordHref (REFER-password-reset-return)", () => {
  it("keeps a safe same-origin destination with intent=referrer", () => {
    expect(referrerForgotPasswordHref("/referrer?request=123")).toBe("/forgot-password?intent=referrer&returnTo=%2Freferrer%3Frequest%3D123");
    expect(referrerForgotPasswordHref("/queue")).toBe("/forgot-password?intent=referrer&returnTo=%2Fqueue");
  });

  it("omits the default destination so a form with none renders today's link", () => {
    expect(referrerForgotPasswordHref()).toBe("/forgot-password?intent=referrer");
    expect(referrerForgotPasswordHref("/referrer-setup")).toBe("/forgot-password?intent=referrer");
    expect(referrerForgotPasswordHref(null)).toBe("/forgot-password?intent=referrer");
  });

  it.each(["//host", "https://evil.example", "  "])("falls back to the default link for unsafe destination %j", value => {
    expect(referrerForgotPasswordHref(value)).toBe("/forgot-password?intent=referrer");
  });
});

describe("referDoorHref (D-973)", () => {
  it("defaults to the referrer setup return target", () => {
    expect(referDoorHref()).toBe("/refer?returnTo=%2Freferrer-setup");
  });

  it("keeps a safe same-origin return path with its query", () => {
    expect(referDoorHref("/verify?x=1")).toBe("/refer?returnTo=%2Fverify%3Fx%3D1");
    expect(referDoorHref("/referrer?company=acme&invite=abc")).toBe("/refer?returnTo=%2Freferrer%3Fcompany%3Dacme%26invite%3Dabc");
  });

  it("falls back to the setup path for an unsafe or blank return target", () => {
    for (const value of ["//evil.com", "https://evil.com", "javascript:alert(1)", "", "   "]) {
      expect(referDoorHref(value), value).toBe("/refer?returnTo=%2Freferrer-setup");
    }
  });

  it("keeps safeReturnTo's same-origin rule", () => {
    expect(safeReturnTo("/verify?x=1")).toBe("/verify?x=1");
    expect(safeReturnTo("//evil.com")).toBe("/referrer-setup");
  });
});

describe("referDoorSignInReturnTo (REFER-door-arrival-return, D-1269)", () => {
  it("opens the arrival request when the link carries a company and a positive safe-integer request", () => {
    expect(referDoorSignInReturnTo("?company=OpenAI&request=123&role=Designer")).toBe("/referrer?request=123");
    expect(referDoorSignInReturnTo("company=OpenAI&request=00123")).toBe("/referrer?request=123");
  });

  it("lets the arrival request beat an explicit returnTo, because the link's subject is the request", () => {
    expect(referDoorSignInReturnTo("?company=OpenAI&request=123&returnTo=%2Fverify%3Fx%3D1")).toBe("/referrer?request=123");
  });

  it("keeps the D-973 safe returnTo when there is no valid arrival request", () => {
    expect(referDoorSignInReturnTo("?company=OpenAI&returnTo=%2Fverify%3Fx%3D1")).toBe("/verify?x=1");
    expect(referDoorSignInReturnTo("?returnTo=%2Fqueue")).toBe("/queue");
    expect(referDoorSignInReturnTo("?company=OpenAI")).toBe("/referrer-setup");
    expect(referDoorSignInReturnTo("")).toBe("/referrer-setup");
  });

  it("does not form an arrival destination without a company", () => {
    expect(referDoorSignInReturnTo("?request=123")).toBe("/referrer-setup");
    expect(referDoorSignInReturnTo("?request=123&returnTo=%2Fverify%3Fx%3D1")).toBe("/verify?x=1");
  });

  it.each(["0", "-5", "1.5", "abc", "1e3", "99999999999999999999"])("falls back when request=%s is not a positive safe integer", request => {
    expect(referDoorSignInReturnTo(`?company=OpenAI&request=${encodeURIComponent(request)}`)).toBe("/referrer-setup");
  });

  it("never lets an unsafe returnTo through", () => {
    expect(referDoorSignInReturnTo("?company=OpenAI&returnTo=https%3A%2F%2Fevil.example%2Fx")).toBe("/referrer-setup");
    expect(referDoorSignInReturnTo("?returnTo=%2F%2Fevil.com")).toBe("/referrer-setup");
  });
});

describe("referrerPageReturnTo (REFER-request-verify-return, D-1281; REFER-queue-request-return)", () => {
  it("keeps a /referrer?request=<n> with a positive safe-integer request", () => {
    expect(referrerPageReturnTo("/referrer?request=901")).toBe("/referrer?request=901");
    expect(referrerPageReturnTo("/referrer?request=00901")).toBe("/referrer?request=901");
  });

  it("keeps a /queue?request=<n> with a positive safe-integer request", () => {
    expect(referrerPageReturnTo("/queue?request=901")).toBe("/queue?request=901");
    expect(referrerPageReturnTo("/queue?request=00901")).toBe("/queue?request=901");
    expect(referrerPageReturnTo("/queue?view=x&request=901")).toBe("/queue?request=901");
  });

  it("keeps only the request when the page URL carries other params", () => {
    expect(referrerPageReturnTo("/referrer?view=setup&request=901")).toBe("/referrer?request=901");
    expect(referrerPageReturnTo("/referrer?company=acme.com&request=901")).toBe("/referrer?request=901");
  });

  it.each(["0", "-5", "1.5", "abc", "1e3", "99999999999999999999"])("falls back when request=%s is not a positive safe integer", request => {
    expect(referrerPageReturnTo(`/referrer?request=${encodeURIComponent(request)}`)).toBe("/referrer-setup");
    expect(referrerPageReturnTo(`/queue?request=${encodeURIComponent(request)}`)).toBe("/referrer-setup");
  });

  it("falls back for a referrer path with no request or for another path", () => {
    expect(referrerPageReturnTo("/referrer")).toBe("/referrer-setup");
    expect(referrerPageReturnTo("/referrer?view=setup")).toBe("/referrer-setup");
  });

  // REFER-page-header-return (D-1375): bare /queue keeps the queue (the page's own CTA does).
  it("keeps bare /queue and drops its other query params", () => {
    expect(referrerPageReturnTo("/queue")).toBe("/queue");
    expect(referrerPageReturnTo("/queue?view=x")).toBe("/queue");
  });

  it("rejects off-origin and //host values", () => {
    for (const value of ["//evil.com/referrer?request=1", "https://evil.com/referrer?request=1", "javascript:alert(1)", "", "   "]) {
      expect(referrerPageReturnTo(value), value).toBe("/referrer-setup");
    }
  });
});

// REFER-coverage-invite-header-return (D-1340): a colleague's coverage invite keeps its company and
// invite code through the door and sign-in, so verify-work-email can fulfil the invitation (D-1004).
describe("referrerDoorReturnTo coverage invite (D-1340)", () => {
  it("keeps the normalised company and invite code of a coverage invite link", () => {
    expect(referrerDoorReturnTo("/referrer?company=acme.com&source=coverage&invite=abc_123")).toBe("/referrer?company=acme.com&invite=abc_123");
    expect(referrerDoorReturnTo("/referrer?company=Acme.COM&invite=Code-9_x")).toBe("/referrer?company=acme.com&invite=Code-9_x");
    expect(referrerDoorReturnTo("/referrer?company=https%3A%2F%2Facme.com%2Fcareers&invite=abc")).toBe("/referrer?company=acme.com&invite=abc");
  });

  it("drops source and unknown params, and lets a valid request beat an invite", () => {
    expect(referrerDoorReturnTo("/referrer?company=acme.com&invite=abc&view=setup&next=//evil.com")).toBe("/referrer?company=acme.com&invite=abc");
    expect(referrerDoorReturnTo("/referrer?company=acme.com&invite=abc&request=901")).toBe("/referrer?request=901");
  });

  // REFER-colleague-invite-header-return (D-2201): the colleague invite link carries only a company
  // (/referrer?company=<domain>, shared/colleagueInvite.ts:17-21), so the door keeps that company even
  // when no valid invite code is present.
  it("keeps the normalised company of a colleague invite link (D-2201)", () => {
    expect(referrerDoorReturnTo("/referrer?company=acme.com")).toBe("/referrer?company=acme.com");
    expect(referrerDoorReturnTo("/referrer?company=Acme.COM")).toBe("/referrer?company=acme.com");
    expect(referrerDoorReturnTo("/referrer?company=https%3A%2F%2Facme.com%2Fcareers")).toBe("/referrer?company=acme.com");
  });

  it.each([
    ["/referrer?company=acme.com&invite=", "/referrer?company=acme.com"],
    ["/referrer?company=acme.com&invite=has%20space", "/referrer?company=acme.com"],
    [`/referrer?company=acme.com&invite=${"a".repeat(65)}`, "/referrer?company=acme.com"],
    ["/referrer?invite=abc_123", "/referrer-setup"],
    ["/referrer?company=not%20a%20domain&invite=abc_123", "/referrer-setup"],
    ["/referrer?company=acme&invite=abc_123", "/referrer-setup"],
  ])("keeps a valid company without a valid invite code, and falls back for an invalid or absent company (%s)", (value, expected) => {
    expect(referrerDoorReturnTo(value)).toBe(expected);
  });

  it("leaves referrerPageReturnTo's request-only rule unchanged for the page's own verify link", () => {
    expect(referrerPageReturnTo("/referrer?company=acme.com&source=coverage&invite=abc_123")).toBe("/referrer-setup");
    expect(referrerDoorReturnTo("/referrer?request=901")).toBe("/referrer?request=901");
  });

  it("keeps a /queue?request=<n> on the queue page through the shell door links (REFER-queue-request-return, D-1356)", () => {
    expect(referrerDoorReturnTo("/queue?request=7")).toBe("/queue?request=7");
    expect(referrerDoorReturnTo("/queue?request=007&view=x")).toBe("/queue?request=7");
    expect(referrerDoorReturnTo("/queue")).toBe("/queue");
    expect(referrerDoorReturnTo("/queue?request=0")).toBe("/referrer-setup");
  });
});

// REFER-page-header-return (D-1375): the header Sign in on the remaining referrer pages keeps the
// page through the employer-policy door, matching each page's own signed-out CTA.
describe("referrer page header return (D-1375)", () => {
  const PAGES = ["/referrer-home", "/referrer/impact", "/referrer/find-candidates", "/referrer/wall-link", "/verified-history", "/drives/new", "/post-opportunity", "/queue"] as const;

  it.each(PAGES)("both helpers keep %s with its query and hash dropped", page => {
    expect(referrerPageReturnTo(page)).toBe(page);
    expect(referrerDoorReturnTo(page)).toBe(page);
    expect(referrerPageReturnTo(`${page}?tab=1&view=x`)).toBe(page);
    expect(referrerDoorReturnTo(`${page}?tab=1&view=x#top`)).toBe(page);
    expect(referrerPageReturnTo(`${page}#top`)).toBe(page);
    expect(referrerDoorReturnTo(`${page}#top`)).toBe(page);
  });

  it("keeps the existing request, coverage invite and verify branches ahead of the page", () => {
    expect(referrerPageReturnTo("/queue?request=7&tab=1")).toBe("/queue?request=7");
    expect(referrerDoorReturnTo("/queue?request=7&tab=1")).toBe("/queue?request=7");
    expect(referrerPageReturnTo("/queue?request=0")).toBe("/referrer-setup");
    expect(referrerDoorReturnTo("/queue?request=0")).toBe("/referrer-setup");
    expect(referrerDoorReturnTo("/referrer?company=acme.com&invite=abc_123")).toBe("/referrer?company=acme.com&invite=abc_123");
    expect(referrerDoorReturnTo("/verify?invite=r7-abcd1234")).toBe("/verify?invite=r7-abcd1234");
  });

  it.each([
    "/referrer",
    "/referrer?view=setup",
    "/referrer-setup",
    "/verify",
    "/verify?invite=bad%20code",
    "/queue/other",
    "/referrer-home/extra",
    "//evil.com/referrer-home",
    "https://evil.com/referrer/impact",
    "javascript:alert(1)",
    "",
  ])("does not keep %j", value => {
    expect(referrerPageReturnTo(value)).toBe("/referrer-setup");
    expect(referrerDoorReturnTo(value)).toBe("/referrer-setup");
  });
});

// REFER-verify-invite-header-return (D-1362): a personal invite link (/verify?invite=<code>) and a
// GoalVerifyGate link (/verify?company=<domain>&returnTo=/referrer?request=<n>) keep their valid
// parts through the door and sign-in, in fixed order; unknown or invalid parts fall back.
describe("verify link return target (D-1362)", () => {
  it("keeps a valid invite code through the door", () => {
    expect(referrerDoorReturnTo("/verify?invite=r7-abcd1234")).toBe("/verify?invite=r7-abcd1234");
  });

  it("keeps the normalised company and a request returnTo in fixed invite, company, returnTo order", () => {
    expect(referrerDoorReturnTo("/verify?company=Acme.com&returnTo=%2Freferrer%3Frequest%3D901")).toBe("/verify?company=acme.com&returnTo=%2Freferrer%3Frequest%3D901");
    expect(referrerDoorReturnTo("/verify?returnTo=%2Freferrer%3Frequest%3D901&invite=abc_123&company=Acme.COM")).toBe("/verify?invite=abc_123&company=acme.com&returnTo=%2Freferrer%3Frequest%3D901");
    expect(referrerDoorReturnTo("/verify?company=acme.com&returnTo=%2Fqueue%3Frequest%3D7")).toBe("/verify?company=acme.com&returnTo=%2Fqueue%3Frequest%3D7");
  });

  it.each([
    "/verify",
    "/verify?invite=bad%20code",
    `/verify?invite=${"a".repeat(65)}`,
    "/verify?company=not%20a%20domain",
    "/verify?view=x&source=coverage",
    "/verify?returnTo=https%3A%2F%2Fevil.example%2Fx",
    "/verify?returnTo=%2Fqueue",
  ])("falls back to the setup path when no valid part is carried (%s)", value => {
    expect(referrerDoorReturnTo(value)).toBe("/referrer-setup");
    expect(referrerPageReturnTo(value)).toBe("/referrer-setup");
  });

  it("drops an invalid or non-request returnTo while keeping a valid part", () => {
    expect(referrerDoorReturnTo("/verify?invite=r7-abcd1234&returnTo=https%3A%2F%2Fevil.example%2Fx")).toBe("/verify?invite=r7-abcd1234");
    expect(referrerDoorReturnTo("/verify?invite=r7-abcd1234&returnTo=%2Fqueue")).toBe("/verify?invite=r7-abcd1234");
    expect(referrerDoorReturnTo("/verify?invite=r7-abcd1234&company=not%20a%20domain")).toBe("/verify?invite=r7-abcd1234");
  });

  it("drops unknown params and keeps the existing referrer request and coverage invite branches unchanged", () => {
    expect(referrerDoorReturnTo("/verify?invite=r7-abcd1234&view=x&source=coverage")).toBe("/verify?invite=r7-abcd1234");
    expect(referrerDoorReturnTo("/referrer?request=901")).toBe("/referrer?request=901");
    expect(referrerDoorReturnTo("/referrer?company=acme.com&invite=abc_123")).toBe("/referrer?company=acme.com&invite=abc_123");
  });

  it("leaves referrerPageReturnTo's request-only rule unchanged for a /verify path", () => {
    expect(referrerPageReturnTo("/verify?invite=r7-abcd1234")).toBe("/referrer-setup");
    expect(referrerPageReturnTo("/verify?company=acme.com&returnTo=%2Freferrer%3Frequest%3D901")).toBe("/referrer-setup");
  });
});

// REFER-wall-link-header-return (D-1389): the header Sign in on /referrer/wall-link keeps the page
// through the employer-policy door, matching the page's own signed-out CTA.
describe("referrer wall-link page return (D-1389)", () => {
  it("both helpers keep /referrer/wall-link with its query and hash dropped", () => {
    expect(referrerPageReturnTo("/referrer/wall-link")).toBe("/referrer/wall-link");
    expect(referrerDoorReturnTo("/referrer/wall-link")).toBe("/referrer/wall-link");
    expect(referrerPageReturnTo("/referrer/wall-link?x=1")).toBe("/referrer/wall-link");
    expect(referrerDoorReturnTo("/referrer/wall-link?x=1#y")).toBe("/referrer/wall-link");
    expect(referrerPageReturnTo("/referrer/wall-link#y")).toBe("/referrer/wall-link");
    expect(referrerDoorReturnTo("/referrer/wall-link#y")).toBe("/referrer/wall-link");
  });

  it.each([
    "//evil.com/referrer/wall-link",
    "https://evil.com/referrer/wall-link",
    "javascript:alert(1)",
    "",
  ])("falls back for unsafe value %j", value => {
    expect(referrerPageReturnTo(value)).toBe("/referrer-setup");
    expect(referrerDoorReturnTo(value)).toBe("/referrer-setup");
  });
});

// REFER-shared-pages-give-referral-return (D-2800000): the shared /inbox and /conversation/<n> pages keep
// the page through the door (the same target their own work-email link carries); a /conversation id keeps
// only from=inbox and drops every other query param and the hash.
describe("sharedPageReferrerReturnTo (D-2800000)", () => {
  it("keeps /inbox with query and hash dropped", () => {
    expect(sharedPageReferrerReturnTo("/inbox")).toBe("/inbox");
    expect(sharedPageReferrerReturnTo("/inbox?x=1#h")).toBe("/inbox");
  });

  it("keeps a /conversation/<n> with a positive safe-integer id", () => {
    expect(sharedPageReferrerReturnTo("/conversation/12")).toBe("/conversation/12");
    expect(sharedPageReferrerReturnTo("/conversation/00999")).toBe("/conversation/999");
  });

  it("keeps from=inbox only when it is exactly inbox and drops every other query param and the hash", () => {
    expect(sharedPageReferrerReturnTo("/conversation/12?from=inbox")).toBe("/conversation/12?from=inbox");
    expect(sharedPageReferrerReturnTo("/conversation/12?from=other&x=1")).toBe("/conversation/12");
    expect(sharedPageReferrerReturnTo("/conversation/12?from=inbox&x=1#h")).toBe("/conversation/12?from=inbox");
  });

  it.each(["/conversation/abc", "/conversation/0", "/conversation/1.5", "/conversation/99999999999999999999", "/conversation/12/other", "/requests", "/queue", "//evil.example/inbox", "https://evil.example/inbox", "", "   "])("returns null for %j", value => {
    expect(sharedPageReferrerReturnTo(value)).toBeNull();
  });
});
