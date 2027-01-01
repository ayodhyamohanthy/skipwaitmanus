// Early route data prefetch (PERF-phone-budget-2500, issue #2239; BUG-2178; BUG-2665; BUG-2975).
// Loaded from <head> as an external same-origin script so the container's enforced CSP (script-src 'self')
// runs it exactly as Pages does; the inline copy it replaces was blocked by the container CSP.
// Each read starts with the session cookie at HTML parse, in parallel with the entry and route chunks;
// the page takes each answer once and otherwise asks the server normally.
// A signed-in browser is marked by the server's sw_signed_in=1 hint cookie (set when the session cookie is
// present) or the app's sw-signed-in localStorage mark, so signed-out visitors send nothing.
(function () {
  // A prefetch is optional by contract: the page takes the answer once and otherwise asks the server normally. But a
  // rejected promise nobody has taken yet is an unhandled rejection, and client/src/main.tsx reports every
  // unhandledrejection as a production error - so a prefetch that failed before a consumer took it filed
  // "TypeError: Failed to fetch" / "Load failed" against us with this file's own fetch line in the stack
  // (SKIPWAIT-WEBAPP-5J: 248 events, frames /sw-prefetch.js:111 then /sw-prefetch.js:20). Mark each prefetch handled
  // where it is created and return the SAME promise: a consumer that awaits it still sees the rejection and falls
  // back to its own request, while nothing is reported for an answer nobody has taken. Keep this to the prefetch
  // promises - an error raised by the page's own request must keep reaching the reporter.
  function optional(promise) { promise.catch(function () {}); return promise; }
  try {
    var signedIn = false;
    try { signedIn = localStorage.getItem("sw-signed-in") === "1"; } catch (e) {}
    var cookieSignedIn = /(?:^|;\s*)sw_signed_in=1(?:;|$)/.test(document.cookie);
    if (!signedIn) signedIn = cookieSignedIn;
    var homeHint = false;
    try { homeHint = localStorage.getItem("sw-home-prefetch-ok") === "1"; } catch (e) {}
    var path = location.pathname;
    // PERF-phone-budget-2500-next: auth.me gates every signed-in route's render; starting it with the HTML
    // overlaps it with the entry download instead of waiting for the app to mount. It answers null when
    // signed out, so every visitor can start it.
    window.__swAuthMe = { at: Date.now(), response: optional(fetch("/api/trpc/auth.me?batch=1&input=%7B%220%22%3A%7B%22json%22%3Anull%2C%22meta%22%3A%7B%22values%22%3A%5B%22undefined%22%5D%7D%7D%7D", { credentials: "include" })) };
    var referrerSurface = /^\/(?:queue|referrer(?:\/|-|$)|verify(?:\/|$)|post-opportunity(?:\/|$)|drives\/new(?:\/|$)|verified-history(?:\/|$))/.test(path);
    if (signedIn) {
      // The shell's credits pill is aria-busy while it loads; one early answer lets the shared balance query
      // resolve with the page instead of after the app mounts. A referrer surface hides the pill (D-055) and
      // the claim-offer check, so it has no consumer. The claim-offer check runs later on seeker routes and
      // asks the server itself when this early answer was already taken.
      if (!referrerSurface) {
        window.__swCredits = { at: Date.now(), responses: [
          optional(fetch("/api/credits/summary?role=job_seeker", { credentials: "include" }))
        ] };
      }
      // The private trust-score card waits for this answer on the signed-in screens that show it above a
      // blocking state; the referrer home card is lazy below the fold and asks when it mounts.
      if (path === "/ask" || path === "/requests") {
        window.__swTrust = { at: Date.now(), response: optional(fetch("/api/trust/score-summary", { credentials: "include" })) };
      }
    }
    if ((homeHint || signedIn) && path === "/referrer-home") {
      window.__swHomeBundle = { at: Date.now(), response: optional(fetch("/api/referrer/home-bundle", { credentials: "include" })) };
      // The shell's access check reads GET /api/company-referrals/access separately; start it with the HTML so
      // the shell never waits for it after the app mounts.
      if (cookieSignedIn) window.__swQueue = { at: Date.now(), access: optional(fetch("/api/company-referrals/access", { credentials: "include" })) };
    } else if ((homeHint || signedIn) && path === "/inbox") {
      // PERF-phone-budget-2500-next (BUG-5926, BUG-2089): one ungated request carries the access verdict and,
      // when the session gate says a verified referrer whose session needs no work-email code, the two employee
      // inbox lists. A seeker's browser never asks the referrer-only inbox endpoint (403), and a referrer pays
      // one round trip for the verdict and both lists instead of a verdict and then a gated bundle. The inbox
      // reads this answer once for its verdict and its rows; a later refetch asks the server normally.
      if (cookieSignedIn) window.__swInboxMine = { at: Date.now(), response: optional(fetch("/api/company-referrals/mine", { credentials: "include" })) };
      var inboxVerdict = fetch("/api/company-referrals/access?inbox=1", { credentials: "include" }).then(function (r) {
        return r.json().catch(function () { return null; }).then(function (body) { return { status: r.status, ok: r.ok, body: body }; });
      });
      var inboxResponse = function (status, body) {
        return {
          ok: status >= 200 && status < 300, status: status, url: "",
          headers: { get: function () { return "application/json"; } },
          json: function () { return Promise.resolve(body); },
          text: function () { return Promise.resolve(JSON.stringify(body)); }
        };
      };
      window.__swQueue = { at: Date.now(), access: inboxVerdict.then(function (a) {
        return a.body ? inboxResponse(a.status, a.body) : inboxResponse(503, { error: "We could not check your work-email verification." });
      }).catch(function () { return inboxResponse(503, { error: "We could not check your work-email verification." }); }) };
      window.__swInboxBundle = { at: Date.now(), response: inboxVerdict.then(function (a) {
        var body = a.body;
        if (!a.ok || !body || body.verifiedCompanyAccess !== true || !body.workEmailDomain || body.codeRequired === true) return null;
        return inboxResponse(200, {
          access: body,
          inboxNew: body.inboxNew === undefined ? null : body.inboxNew,
          inboxCompleted: body.inboxCompleted === undefined ? null : body.inboxCompleted
        });
      }).catch(function () { return null; }) };
    } else if (path === "/queue" && signedIn) {
      // PERF-phone-budget-2500-next: /queue's access verdict and its two lists start with the HTML instead of
      // after auth.me and the access check, one round trip after another.
      window.__swQueue = { at: Date.now(),
        access: optional(fetch("/api/company-referrals/access", { credentials: "include" })),
        fresh: optional(fetch("/api/company-referrals/inbox?scope=new", { credentials: "include" })),
        saved: optional(fetch("/api/company-referrals/inbox?scope=saved", { credentials: "include" })),
        home: optional(fetch("/api/referrer/home", { credentials: "include" })),
        prefs: optional(fetch("/api/referrer-preferences", { credentials: "include" })) };
    } else if (path === "/employer/billing" && signedIn) {
      // PERF-employer-routes-lcp: /employer/billing's LCP is the spend record painted after these two reads;
      // starting them here overlaps the 700 ms read with the app and sign-in loading. The server enforces
      // the session; the page takes these answers once (fetchBillingState) and otherwise asks again.
      window.__swEmployerBilling = { at: Date.now(),
        account: optional(fetch("/api/employer/account", { credentials: "include" })),
        spend: optional(fetch("/api/employer/spend-history", { credentials: "include" })) };
    } else if (path === "/requests") {
      // PERF-requests-usable / BUG-2665: /requests' next step and its LCP (the Skippy paragraph) waited for the
      // route shell, the app, auth.me, then /api/company-referrals/mine and its open referrals, and only then
      // /api/skippie/access, one round trip after another. Starting those three reads here overlaps them with
      // the shell and app download. Do not gate on the signed-in hint: a valid cookie session can exist before
      // this browser has ever run the app (live QA signs in by API; an email link opens a fresh tab). The
      // server enforces the session; a signed-out visit costs three tiny 401 GETs, while the page takes each
      // signed-in answer once (fetchMyRequests, fetchOpenReferralInbox, fetchSkippyAvailable) and otherwise
      // asks again.
      window.__swRequests = { at: Date.now(),
        mine: optional(fetch("/api/company-referrals/mine", { credentials: "include" })),
        interests: optional(fetch("/api/open-referrals/seeker/interests", { credentials: "include" })),
        skippy: optional(fetch("/api/skippie/access", { credentials: "include" })) };
    } else if (path === "/explore") {
      // PERF-phone-budget-2500 (#2239): /explore's directory and default-location reads start with the
      // HTML, in parallel with the entry and route chunks, instead of after auth.me and the first render.
      // The page takes each answer once (takePrefetchedExplore) and otherwise asks the server normally.
      window.__swExplore = { at: Date.now(),
        companies: optional(fetch("/api/companies", { credentials: "same-origin" })),
        location: optional(fetch("/api/locations/default", { credentials: "same-origin" })) };
    }
  } catch (e) {}
})();
