// D-048-p3-employer: the goal /employer/opportunities (packet
// docs/plans/D-048-employer.md §3). Same endpoints and sponsorship flow the kit
// page had before D-048-K-employer deleted it: list, sponsor dialog,
// idempotency key, honest empty state. The tier costs live in sponsorTiers.ts,
// the only copy now that the kit page is gone — this file never retypes a money
// line (§4.1); the goal dialog names what the money buys (a featured listing)
// and states the cost plainly without the internal unit word (rule 1a,
// D-153/D-173/D-180).
// EMPLOYER-post-urgent-role: this page also posts an urgent (hiring_now) role.
// Publishing used to require a personal verified work email, which an approved
// employer account does not have to hold, so an approved employer had no way to
// post. The company comes from the approved account on the server; this form
// only sends the role, its link and the optional facts.
import { ArrowLeft, Sparkles, X } from "lucide-react";
import { useEffect, useState } from "react";
import { useLocation } from "wouter";
import { toast } from "sonner";
import { GoalButton, GoalEmptyState, GoalErrorState, GoalField, GoalFieldError, GoalNextStep, GoalNum, GoalSkeletonRows, GoalTextInput } from "@/components/goal";
import { postEmployerOpportunityFromGoal } from "@/components/employer/employerData";
import { readApiJson } from "@/lib/apiResponse";
import { applySeo } from "@/lib/seo";
import { EmployerGoalFrame } from "./EmployerGoalFrame";
import { SPONSOR_TIERS, type SponsorTier } from "./sponsorTiers";
import { useSheetBackClose } from "@/components/goal/useSheetBackClose";

export const GOAL_PAGE = { goalLine: "Sponsor a role." } as const;

type Opportunity = { id: number; companyDomain: string; kind: "hiring_now" | "walk_in"; roleTitle: string; location: string | null; isActive: boolean; sponsoredTier: "featured" | "spotlight" | null; sponsoredUntil: string | null; isSponsored: boolean };

export default function GoalEmployerOpportunities() {
  const [, go] = useLocation();
  const [opportunities, setOpportunities] = useState<Opportunity[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  // 403 from the employer gate is not a load failure: the account simply has no
  // employer access yet (an application in review, or none). Saying "check your
  // connection" for it sends the person to the wrong fix.
  const [restricted, setRestricted] = useState(false);
  const [sponsorFor, setSponsorFor] = useState<Opportunity | null>(null);
  const [tier, setTier] = useState<SponsorTier["id"]>("featured");
  const [sponsoring, setSponsoring] = useState(false);
  const [sponsorAttemptKey, setSponsorAttemptKey] = useState("");
  // The posting form. Its own error line stays beside the action, so a refused
  // post never looks like a page that failed to load.
  const [postTitle, setPostTitle] = useState("");
  const [postUrl, setPostUrl] = useState("");
  const [postLocation, setPostLocation] = useState("");
  const [postPay, setPostPay] = useState("");
  const [posting, setPosting] = useState(false);
  const [postError, setPostError] = useState("");
  // MOBILE-custom-dialog-back (D-217530): the sponsor sheet owns one marked history entry, so Back closes it.
  useSheetBackClose(sponsorFor !== null, () => setSponsorFor(null));

  useEffect(() => {
    applySeo({ title: "Sponsor a role on skipwait.me", description: "A featured listing is labeled as paid and sits in its own slot — never above employee posts, and never inside a referral request.", path: "/employer/opportunities" });
  }, []);

  const load = async () => {
    setLoading(true); setError(""); setRestricted(false);
    try {
      const response = await fetch("/api/employer/opportunities", { credentials: "include" });
      const payload = await readApiJson<{ opportunities?: Opportunity[]; error?: string }>(response, "We could not load your opportunities");
      if (response.status === 403) { setRestricted(true); return; }
      if (!response.ok) throw new Error(payload.error || "We could not load your opportunities");
      setOpportunities(payload.opportunities || []);
    } catch (loadError) { setError(loadError instanceof Error ? loadError.message : "We could not load your opportunities"); }
    finally { setLoading(false); }
  };
  useEffect(() => { void load(); }, []);

  const post = async () => {
    setPostError("");
    setPosting(true);
    try {
      await postEmployerOpportunityFromGoal({ roleTitle: postTitle, targetRoleUrl: postUrl, location: postLocation, pay: postPay });
      toast("Urgent role posted.");
      setPostTitle(""); setPostUrl(""); setPostLocation(""); setPostPay("");
      void load();
    } catch (postFailure) {
      setPostError(postFailure instanceof Error ? postFailure.message : "We could not post that role");
    } finally { setPosting(false); }
  };

  const sponsor = async () => {
    if (!sponsorFor) return;
    setSponsoring(true);
    const idempotencyKey = sponsorAttemptKey || crypto.randomUUID();
    if (!sponsorAttemptKey) setSponsorAttemptKey(idempotencyKey);
    try {
      const response = await fetch(`/api/employer/opportunities/${sponsorFor.id}/sponsor`, { method: "POST", credentials: "include", headers: { "Content-Type": "application/json", "Idempotency-Key": idempotencyKey }, body: JSON.stringify({ tier }) });
      const payload = await readApiJson<{ sponsorship?: { tier: SponsorTier["id"]; creditsSpent: number }; error?: string }>(response, "We could not sponsor this role");
      if (!response.ok) throw new Error(payload.error || "We could not sponsor this role");
      toast("Featured listing active.");
      setSponsorFor(null);
      setSponsorAttemptKey("");
      void load();
    } catch (sponsorError) { toast(sponsorError instanceof Error ? sponsorError.message : "We could not sponsor this role"); }
    finally { setSponsoring(false); }
  };

  const selectedTier = SPONSOR_TIERS.find(item => item.id === tier) ?? SPONSOR_TIERS[0];

  return (
    <EmployerGoalFrame screen="employer-opportunities" page="employer" current="/employer/opportunities">
      <div className="mx-auto w-full max-w-2xl">
        <header className="flex h-10 items-center justify-between">
          <GoalButton size="sm" variant="ghost" flush leadingIcon={ArrowLeft} onClick={() => go("/employer")}>Back to overview</GoalButton>
        </header>
        <section className="mt-4">
          <h1 className="text-g-heading text-g-ink">{GOAL_PAGE.goalLine}</h1>
          <p className="mt-2 text-g-meta text-g-ink-2">A featured listing is labeled as paid and sits in its own slot — never above employee posts, and never inside a referral request.</p>
        </section>
        {!restricted ? (
          <section aria-labelledby="employer-post-role" className="mt-6 border border-g-hairline bg-g-surface p-4">
            <h2 id="employer-post-role" className="text-g-label text-g-ink">Post an urgent role</h2>
            <p className="mt-1 text-g-meta text-g-ink-2">It goes live as Hiring now for the same window an employee post gets, labeled with your company. Sponsoring it afterwards is optional.</p>
            <div className="mt-4 grid gap-3">
              <GoalField label="Role" htmlFor="employer-post-title">
                <GoalTextInput id="employer-post-title" value={postTitle} onChange={event => setPostTitle(event.target.value)} placeholder="Product Designer" maxLength={180} />
              </GoalField>
              <GoalField label="Link to the role" htmlFor="employer-post-url" help="The posting must be on your company's own domain.">
                <GoalTextInput id="employer-post-url" value={postUrl} onChange={event => setPostUrl(event.target.value)} placeholder="https://acme.com/careers/123" inputMode="url" />
              </GoalField>
              <GoalField label="Location (optional)" htmlFor="employer-post-location">
                <GoalTextInput id="employer-post-location" value={postLocation} onChange={event => setPostLocation(event.target.value)} placeholder="Bengaluru · hybrid" maxLength={180} />
              </GoalField>
              <GoalField label="Pay (optional)" htmlFor="employer-post-pay">
                <GoalTextInput id="employer-post-pay" value={postPay} onChange={event => setPostPay(event.target.value)} placeholder="₹18–24 LPA" maxLength={80} />
              </GoalField>
              {postError ? <GoalFieldError role="alert">{postError}</GoalFieldError> : null}
              {/* The page keeps one black commit (the goal page contract): the next step
                  owns it, so the form action is the plain button. */}
              <GoalButton touch="large" busy={posting} busyLabel="Posting your role" onClick={() => void post()}>Post urgent role</GoalButton>
            </div>
          </section>
        ) : null}
        {restricted ? (
          <GoalEmptyState title="Employer access is required." body="Sponsoring a role opens once your employer application is approved. Nothing was changed." className="mt-5 px-0" />
        ) : error ? (
          <GoalErrorState title="We could not load your opportunities" body={`${error} Nothing was changed. Check your connection and try again.`} retry={{ label: "Try again", onClick: () => void load() }} className="mt-5 px-0" />
        ) : loading ? (
          <div className="mt-5"><GoalSkeletonRows density="company" count={3} className="px-0" /></div>
        ) : !opportunities.length ? (
          <GoalEmptyState title="No opportunities yet." body="Post an urgent role above; sponsorship is one tap after that." className="mt-5 px-0" />
        ) : (
          <ul className="mt-5 grid gap-3 pb-8">
            {opportunities.map(opportunity => (
              <li key={opportunity.id} data-testid="goal-employer-opportunity" className="border border-g-hairline bg-g-surface p-4">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <h2 className="text-g-label text-g-ink">{opportunity.roleTitle}</h2>
                    <p className="mt-1 truncate text-g-meta text-g-ink-3">{[opportunity.companyDomain, opportunity.location].filter(Boolean).join(" · ")}</p>
                  </div>
                  {opportunity.isSponsored ? <span className="inline-flex shrink-0 items-center gap-1 border border-g-hairline px-2.5 py-1 text-g-meta text-g-ink-2"><Sparkles aria-hidden="true" className="size-3.5" strokeWidth={1.75} />Featured listing</span> : null}
                </div>
                <GoalButton size="sm" touch="large" leadingIcon={Sparkles} className="mt-3 w-full" onClick={() => { setSponsorFor(opportunity); setTier(opportunity.sponsoredTier ?? "featured"); setSponsorAttemptKey(""); }}>
                  {opportunity.isSponsored ? "Extend sponsorship" : "Sponsor this role"}
                </GoalButton>
              </li>
            ))}
          </ul>
        )}
      </div>
      {!sponsorFor && !loading && !error ? (
        <GoalNextStep reason={opportunities.length
          ? "Pick a role above; the cost is stated in the dialog before anything is deducted."
          : "Post an urgent role above; sponsorship is one tap after that."}>
          <GoalButton
            variant="primary"
            touch="large"
            className="w-full gdesk:w-auto"
            {...(opportunities.length ? { disabledReason: "Pick a role from the list first" } : { asChild: true })}
          >
            {opportunities.length ? "Sponsor this role" : <a href="/employer">Back to overview</a>}
          </GoalButton>
        </GoalNextStep>
      ) : null}
      {sponsorFor && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 p-4 gdesk:items-center">
          <div role="dialog" aria-modal="true" aria-label={`Sponsor ${sponsorFor.roleTitle}`} className="w-full max-w-md border border-g-hairline bg-g-surface p-5">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-g-label text-g-ink">Sponsor {sponsorFor.roleTitle}</h2>
                <p className="mt-1 text-g-meta text-g-ink-2">{sponsorFor.companyDomain}</p>
              </div>
              <GoalButton size="xs" variant="ghost" aria-label="Close sponsor dialog" leadingIcon={X} onClick={() => setSponsorFor(null)} className="!px-2" />
            </div>
            <div className="mt-4 grid gap-2">
              {SPONSOR_TIERS.map(item => (
                <button
                  key={item.id}
                  type="button"
                  aria-pressed={tier === item.id}
                  onClick={() => { setTier(item.id); setSponsorAttemptKey(""); }}
                  className={`border p-3.5 text-left ${tier === item.id ? "border-g-ink bg-g-surface-hover" : "border-g-hairline bg-g-surface"}`}
                >
                  <span className="flex items-center justify-between">
                    <span className="text-g-label text-g-ink">{item.label} · {item.days} days</span>
                    <GoalNum>{item.cost}</GoalNum>
                  </span>
                </button>
              ))}
            </div>
            <GoalButton variant="primary" touch="large" busy={sponsoring} busyLabel={`Sponsoring ${sponsorFor.roleTitle}`} className="mt-4 w-full" onClick={() => void sponsor()}>Sponsor this role · {selectedTier.cost}</GoalButton>
            <p className="mt-2 text-center text-g-meta text-g-ink-3">The {selectedTier.days}-day listing is deducted from your promotion balance immediately and is always labeled as a paid placement.</p>
          </div>
        </div>
      )}
    </EmployerGoalFrame>
  );
}
