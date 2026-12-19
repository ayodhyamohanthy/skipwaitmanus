// WARM-first-routing (D-553): on a company page and in the request composer, show the people who already
// know the seeker before strangers: Warm Path Finder matches read on the device (D-475), circle members who
// work there when Circles is on (aggregate only, D-476), and a drafted editable message the seeker sends
// themselves. The verified-insider request remains the next option; nothing is uploaded or invented.
import { WARM_PATH_FINDER_ENABLED } from "@shared/warmPathFinder";
import { WarmConnectionsCheck, type WarmFirstCompany } from "./WarmConnectionsCheck";
import { CircleCoverage } from "./CircleCoverage";

export function WarmFirstSection({ company, variant, roleTitle }: {
  readonly company: WarmFirstCompany;
  readonly variant: "company" | "composer";
  readonly roleTitle?: string | null;
}) {
  return (
    <section aria-label={`People you already know at ${company.name}`} className="mt-4 border-t border-g-hairline pt-4">
      <h3 className="text-g-heading text-g-ink">People you already know at {company.name}</h3>
      <p className="mt-1 flex items-center gap-2 text-g-meta text-g-ink-2">
        <span aria-hidden="true" className="size-(--g-dot) shrink-0 rounded-full bg-g-ink" />
        <span>Checked in this browser · 0 bytes uploaded · SkipWait never messages anyone.</span>
      </p>
      {WARM_PATH_FINDER_ENABLED ? <WarmConnectionsCheck company={company} roleTitle={roleTitle} lazy={variant === "composer"} /> : null}
      <CircleCoverage company={company} roleTitle={roleTitle} />
      <p className="mt-3 text-g-meta text-g-ink-3">
        {variant === "composer"
          ? "Prefer a verified insider? Send a referral request below."
          : "Prefer a verified insider? Ask for a referral on any role below."}
      </p>
    </section>
  );
}
