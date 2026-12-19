// RSEARCH-seeker-ui (D-460/D-475): the goal /settings Privacy section that lets a
// seeker be found by verified employees. The whole feature is behind the shared
// REFERRER_SEARCH_ENABLED source switch; setting it false rolls back to nothing
// rendered and no request run.
import { REFERRER_SEARCH_ENABLED } from "@shared/referrerSearch";
import type { TokenSource } from "@/components/offers/referrerSearchApi";
import { FindMeOptIn } from "@/components/offers/FindMeOptIn";
import { FindMeInterests } from "@/components/offers/FindMeInterests";

export type FindMeToggleProps = {
  getToken: TokenSource;
  online: boolean;
  /** Tests inject true; the app passes the shared released switch (false rolls back). */
  enabled?: boolean;
  navigate?: (path: string) => void;
};

export function FindMeToggle({ getToken, online, enabled = REFERRER_SEARCH_ENABLED, navigate }: FindMeToggleProps) {
  if (!enabled) return null;
  return (
    <section data-skipwait-screen="find-me" aria-labelledby="find-me-heading" className="mt-8">
      <h3 id="find-me-heading" className="text-g-heading text-g-ink">Let verified employees find you</h3>
      <p className="mt-2 text-g-meta text-g-ink-2">
        Turn this on to let eligible verified employees at companies you choose find the job-profile details you approve and send you an interest. You stay anonymous until you accept an interest and then they accept your referral request. You are always hidden from your current employer(s) and any companies you exclude. You can turn this off any time.
      </p>
      <FindMeOptIn getToken={getToken} online={online} />
      <FindMeInterests getToken={getToken} online={online} navigate={navigate} />
    </section>
  );
}

export default FindMeToggle;
