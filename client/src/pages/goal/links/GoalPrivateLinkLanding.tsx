// Goal /fast/:linkCode and /refer/:companySlug/:vanityAlias (D-048-p3-links;
// packet docs/plans/D-048-public.md). A verified employee's private referral
// link, opened signed out. Same fetch and the same /start handoff as the kit
// pages (the link's intent survives sign-in through /start, D-153); the
// answer is runtime-validated, so a malformed one fails closed to the honest
// unavailable state instead of loading forever.
//
// D-089.ui (packet docs/plans/D-089-request-inbox.md §4.9; placement approved by D-414 (2)): while
// REQUEST_INBOX_LINK_ENABLED is on, the goal line names the referrer's chosen screen name and the line
// under it says only what the code guarantees (no seeker name or file before an accept). The name is
// read only from a payload that passes the strict public contract, and a generated `ref-` alias is
// never shown. With the switch off this page renders exactly as D-048-p3-links left it.
import { useEffect, useState } from "react";
import { useLocation, useRoute } from "wouter";
import { z } from "zod";
import { GoalButton } from "@/components/goal";
import { GivingCardPublic, type GivingCardPublicSource } from "@/components/giving-card";
import { GoalNextStep } from "@/components/goal/GoalNextStep";
import { readApiJson } from "@/lib/apiResponse";
import { LINK_LANDING_PRIVACY_LINE, REQUEST_INBOX_LINK_ENABLED, isChosenScreenName, linkLandingGoalLine, publicReferralLinkSchema } from "@shared/requestInboxLink";
import { LinkEyebrow, LinkFrame, LinkLoading, LinkUnavailable, loadFailureMessage } from "./LinkFrame";
import { useGoalPageTitle } from "@/pages/goal/pageTitle";

const UNAVAILABLE = "This private referral link is unavailable";

const PrivateLinkSchema = z.object({
  link: z.object({ companyDomain: z.string().trim().min(1), isActive: z.literal(true) }),
});

export const goalLineFor = (companyDomain: string) => `Get referred at ${companyDomain}.`;
/** §4.9's goal line, as a sentence like every goal line. */
export const requestInboxGoalLineFor = (companyDomain: string, screenName: string | null) => `${linkLandingGoalLine(companyDomain, screenName)}.`;

/** The chosen screen name, only from a payload that passes the strict public contract (§4.6); otherwise nobody is named. */
function chosenScreenName(link: unknown): string | null {
  const parsed = publicReferralLinkSchema.safeParse(link);
  return parsed.success && isChosenScreenName(parsed.data.screenName) ? parsed.data.screenName : null;
}

export function GoalPrivateLinkLanding({ screen, apiPath, startHref, cardSource }: { screen: string; apiPath: string; startHref: string; cardSource?: GivingCardPublicSource }) {
  useGoalPageTitle("privateLink");
  const [, go] = useLocation();
  const [companyDomain, setCompanyDomain] = useState<string | null>(null);
  const [screenName, setScreenName] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [reloadKey, setReloadKey] = useState(0);
  const retry = () => { setError(""); setCompanyDomain(null); setScreenName(null); setReloadKey(key => key + 1); };
  const inboxLink = REQUEST_INBOX_LINK_ENABLED;

  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const response = await fetch(apiPath, { cache: "no-store" });
        const payload = await readApiJson<Record<string, unknown>>(response, UNAVAILABLE);
        if (!response.ok) throw new Error(typeof payload.error === "string" && payload.error ? payload.error : UNAVAILABLE);
        const parsed = PrivateLinkSchema.safeParse(payload);
        if (!parsed.success) throw new Error(UNAVAILABLE);
        if (active) { setCompanyDomain(parsed.data.link.companyDomain); setScreenName(inboxLink ? chosenScreenName(payload.link) : null); }
      } catch (reason) {
        if (active) setError(loadFailureMessage(reason, UNAVAILABLE));
      }
    })();
    return () => { active = false; };
  }, [apiPath, reloadKey, inboxLink]);

  if (error) {
    return (
      <LinkUnavailable
        screen={screen}
        eyebrow="Private referral link"
        title="This private link isn’t available."
        message={error}
        detail="The link may have expired or been paused. Nothing was changed."
        onRetry={retry}
      />
    );
  }
  if (!companyDomain) return <LinkLoading screen={screen} label="Opening the private referral link" />;

  return (
    <LinkFrame screen={screen}>
      <LinkEyebrow>Private referral link</LinkEyebrow>
      <h1 className="mt-3 text-g-display">{inboxLink ? requestInboxGoalLineFor(companyDomain, screenName) : goalLineFor(companyDomain)}</h1>
      <p className="mt-2 text-g-body text-g-ink-2">
        {inboxLink ? LINK_LANDING_PRIVACY_LINE : <>A verified employee at {companyDomain} shared this link. They choose whether to review your request, and their identity stays private.</>}
      </p>
      {cardSource ? <GivingCardPublic source={cardSource} className="mt-4" /> : null}
      <ol className="mt-5 grid gap-2 border-t border-g-hairline pt-4 text-g-meta text-g-ink-2">
        <li className="flex gap-3"><span className="font-g-mono text-g-ink">1</span>Add the job link you want a referral for.</li>
        <li className="flex gap-3"><span className="font-g-mono text-g-ink">2</span>Add your resume and a short note.</li>
        <li className="flex gap-3"><span className="font-g-mono text-g-ink">3</span>The employee reviews it and decides privately.</li>
      </ol>
      <div className="mt-5">
        <GoalNextStep reason="Start with the job link. This private link stays attached through sign-in.">
          <div className="mt-3">
            <GoalButton variant="primary" className="w-full" onClick={() => go(startHref)}>Start your referral request</GoalButton>
          </div>
        </GoalNextStep>
      </div>
      <p className="mt-4 text-g-meta text-g-ink-3">This does not bypass the employer’s application process or guarantee a referral.</p>
    </LinkFrame>
  );
}

export function GoalFastTrackLink() {
  const [, params] = useRoute("/fast/:linkCode");
  const rawLinkCode = params?.linkCode || "";
  const linkCode = encodeURIComponent(rawLinkCode);
  return <GoalPrivateLinkLanding screen="fast-track-link" apiPath={`/api/referrer-fast-track/${linkCode}`} startHref={`/start?fast=${linkCode}`} cardSource={{ kind: "link", linkCode: rawLinkCode }} />;
}

export function GoalVanityFastTrackLink() {
  const [, params] = useRoute("/refer/:companySlug/:vanityAlias");
  const rawSlug = params?.companySlug || "";
  const rawAlias = params?.vanityAlias || "";
  const companySlug = encodeURIComponent(rawSlug);
  const vanityAlias = encodeURIComponent(rawAlias);
  return (
    <GoalPrivateLinkLanding
      screen="vanity-fast-track-link"
      apiPath={`/api/referrer-fast-track/vanity/${companySlug}/${vanityAlias}`}
      startHref={`/start?referCompany=${companySlug}&referAlias=${vanityAlias}`}
      cardSource={{ kind: "vanity", companySlug: rawSlug, vanityAlias: rawAlias }}
    />
  );
}
