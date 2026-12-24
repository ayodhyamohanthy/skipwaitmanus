// WALL-front (D-568 (7), D-569): live referral drives listed beside wall posts.
// One card per live drive links to /drive/:driveSlug; only what the strict public
// drive schema allows is shown (company, title, role titles; no person or count).
import { GoalButton, GoalVerifiedMark } from "@/components/goal";
import type { PublicReferralDrive } from "@shared/referralDrives";

export type WallDrivesViewState = "loading" | "ok" | "off" | "error";

function roleSummary(drive: PublicReferralDrive): string {
  const count = drive.roles.length === 1 ? "1 open role" : `${drive.roles.length} open roles`;
  const titles = drive.roles.slice(0, 3).map(role => role.title).join(", ");
  const rest = drive.roles.length > 3 ? ` and ${drive.roles.length - 3} more` : "";
  return `${count} · ${titles}${rest}`;
}

export function WallDrivesSection({ state, drives, companyNameOf, onRetry }: {
  state: WallDrivesViewState;
  drives: readonly PublicReferralDrive[];
  companyNameOf(domain: string): string | undefined;
  onRetry(): void;
}) {
  if (state === "loading" || state === "off") return null;
  if (state === "error") {
    return (
      <div role="status" className="flex flex-wrap items-center gap-2 text-g-meta text-g-ink-2">
        <span>Referral drives couldn’t load right now.</span>
        <GoalButton variant="ghost" size="xs" onClick={onRetry}>Try again</GoalButton>
      </div>
    );
  }
  if (drives.length === 0) return null;
  return (
    <section aria-labelledby="wall-drives-heading" data-testid="wall-drives" className="grid gap-2">
      <div className="flex items-baseline justify-between gap-3">
        <h2 id="wall-drives-heading" className="text-g-heading text-g-ink">Referral drives</h2>
        <p className="text-g-meta text-g-ink-3">{drives.length === 1 ? "1 live drive" : `${drives.length} live drives`}</p>
      </div>
      <ul aria-label="Referral drives" className="grid grid-cols-[minmax(0,1fr)] gap-1">
        {drives.map(drive => (
          <li key={drive.slug} data-testid="wall-drive-card" className="rounded-g-tile border border-g-hairline bg-g-surface px-3 py-3">
            <div className="flex flex-wrap items-center gap-1.5 text-g-meta text-g-ink-2">
              <GoalVerifiedMark as="span" mutedText>Verified employee at</GoalVerifiedMark>
              <span className="text-g-ink">{companyNameOf(drive.companyDomain) ?? drive.companyName ?? drive.companyDomain}</span>
            </div>
            <a href={`/drive/${drive.slug}`} className="mt-1 block text-g-label font-semibold text-g-ink underline underline-offset-[3px]">
              {drive.title}
            </a>
            <p className="mt-1 text-g-meta text-g-ink-2">{roleSummary(drive)}</p>
          </li>
        ))}
      </ul>
    </section>
  );
}
