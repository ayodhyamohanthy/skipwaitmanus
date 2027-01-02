import { useLandingContent } from "@/lib/landingLocale";

/**
 * LANDING-after-you-ask (owner, 2 Jan 2027): three reviews in seven minutes asked the same three things this page
 * never answered - how a referrer is verified, how long it takes, and what happens after a request is sent - and a
 * fourth asked which markets and roles are covered, what it costs and where the privacy page is. It sits under the
 * black story band, in the same quiet register, and every sentence is a fact the product already keeps:
 *
 * - the four steps are the states the request really moves through (waiting, picked up, accepted or passed), and the
 *   product's own status lines say the same thing on /requests (`client/src/components/thread/threadModel.ts`);
 * - the waiting line is D-034/D-047: a request at a company with no verified employee waits free and is delivered
 *   when one verifies (`deliverWaitingAsksToReferrer`), and the seeker can withdraw it;
 * - verification is the work-email code (WORK_EMAIL_OTP_FLOW.md): a six-digit code to a work address at that
 *   company's domain, consumer inboxes refused, the session issued only after the code is checked. It proves the
 *   inbox, so the copy says exactly that and names what it does not prove;
 * - timing names the thing two reviewers assumed wrongly: there is no matching queue;
 * - the cost line is `ASK_COST_SENTENCE` from shared/moneyCopy.ts, never a new money sentence;
 * - no example of a referral is shown. There is no accepted referral to show, and a mocked-up one on a trust block is
 *   the thing that makes the rest of the block unbelievable. The marked place below is where a real one goes.
 */
export function LandingAfterAsk() {
  const { global: copy } = useLandingContent();
  return (
    <section className="sw-after" id="what-happens" aria-labelledby="landing-after-heading" data-testid="landing-what-happens">
      <div className="sw-width">
        <h2 className="sw-after-heading" id="landing-after-heading">{copy.afterH2}</h2>
        <ol className="sw-after-steps">
          {copy.afterSteps.map((step, index) => (
            <li key={step} className="sw-after-step">
              <span className="sw-after-number" aria-hidden="true">{index + 1}</span>
              <p>{step}</p>
            </li>
          ))}
        </ol>
        <p className="sw-after-branch" data-testid="landing-after-waiting">{copy.afterWaiting}</p>
        {/* Right after the waiting line, where a reader decides whether this is worth an account: what they can see
            before one exists. /explore, /explore/:slug, /jobs and /wall are public routes with no auth gate. */}
        <p className="sw-after-browse" data-testid="landing-after-browse">{copy.afterBrowse}</p>
        {/*
          LANDING-after-you-ask, the example: deliberately empty. The first real accepted referral goes here, and it
          needs four things that do not exist yet - the seeker's consent to publish it, the company and role, the two
          dates (sent, accepted), and one sentence from the referrer in their own words. The consented-outcome rows
          (shared/referralOutcomes.ts, /api/public-proof) already carry the first two of those; the copy for the rest
          is a decision for the owner, not a mock-up for a build.
        */}
        <div className="sw-after-facts">
          <p className="sw-after-fact"><b>{copy.afterVerifyLabel}</b>{copy.afterVerify}</p>
          <p className="sw-after-fact"><b>{copy.afterTimingLabel}</b>{copy.afterTiming}</p>
          <p className="sw-after-fact"><b>{copy.afterWhereLabel}</b>{copy.afterWhere}</p>
          <p className="sw-after-fact"><b>{copy.afterCostLabel}</b>{copy.afterCost}</p>
        </div>
        {/* Plain anchors, not the router's Link: the prerendered snapshot renders this section outside a Router,
            where a Link has no location to read. These three destinations are documents, not app state. */}
        <p className="sw-after-links">
          {copy.afterLinks.map(link => (
            <a key={link.href} href={link.href}>{link.label}</a>
          ))}
        </p>
      </div>
    </section>
  );
}
