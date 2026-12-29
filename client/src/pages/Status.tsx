import { Link } from "wouter";
import { PublicHeader } from "@/components/nav/PublicNav";
import { staticSignInHref } from "@/lib/staticSignInHref";

/**
 * B10 /status: a public status page readable without JavaScript (D-443).
 * The build prerenders this shell with "unknown" until the Pages Function
 * (functions/status.ts) answers with the live watchdog probes and 30 days of
 * incidents. Every unknown states plainly that no recent answer exists.
 *
 * SCORECARD-status-frame (owner, 21 Dec 2026): the served document is built by that Function, so this
 * page is the in-app view of the same screen - and both now carry the one public header and the product's
 * own type and hairline tokens instead of the browser's default HTML. The Function holds its own copy of
 * the frame because that document loads none of the app's CSS; keep the two in step when either changes.
 */
const SERVICES = ["Search", "Sign-in", "Requests", "Email codes", "Payments"] as const;

export default function Status() {
  return <div className="g-scope min-h-dvh bg-g-canvas font-g-sans text-g-body text-g-ink" data-testid="status-page">
    <PublicHeader width="reading" current="/status" signInHref={staticSignInHref("/status")} />
    <main id="main-content" tabIndex={-1} data-skipwait-snapshot="status" className="mx-auto w-full max-w-3xl px-5 pb-16 pt-8 outline-none">
      <nav aria-label="Breadcrumb" className="text-g-meta text-g-ink-2"><Link href="/" className="g-hit">Home</Link> <span aria-hidden="true">/</span> <span>Service status</span></nav>
      <p className="mt-4 font-g-mono text-g-badge uppercase tracking-[0.14em] text-g-ink-3">skipwait.me</p>
      <h1 className="mt-2 text-[32px] font-semibold leading-[1.08] tracking-[-0.03em] gdesk:text-[40px]">Service status</h1>
      <p className="mt-3 max-w-[560px] text-g-body leading-[1.6] text-g-ink-2">The current health of skipwait.me, checked every five minutes from outside the site. When a check has no recent answer, its state is <strong>unknown</strong> — never shown as up.</p>
      <table className="mt-8 w-full border-collapse text-left text-g-small">
        <caption className="pb-2 text-left text-g-meta text-g-ink-2">Current service states</caption>
        <thead><tr className="border-b border-g-hairline"><th scope="col" className="py-2 text-g-badge font-semibold uppercase tracking-[0.04em] text-g-ink-3">Service</th><th scope="col" className="py-2 text-g-badge font-semibold uppercase tracking-[0.04em] text-g-ink-3">State</th><th scope="col" className="py-2 text-g-badge font-semibold uppercase tracking-[0.04em] text-g-ink-3">Last checked</th></tr></thead>
        <tbody>{SERVICES.map(name => <tr key={name} className="border-b border-g-hairline"><th scope="row" className="py-3 font-medium">{name}</th><td className="py-3"><span className="inline-block rounded-full border border-g-hairline bg-g-surface px-2.5 py-px text-g-badge capitalize">unknown</span></td><td className="py-3 text-g-ink-2">No recent answer</td></tr>)}</tbody>
      </table>
      <section aria-labelledby="incidents" className="mt-9">
        <h2 id="incidents" className="text-g-heading font-semibold">Incidents — last 30 days</h2>
        <p className="mt-2 max-w-[560px] text-g-body leading-[1.6] text-g-ink-2">No recent incident list is available here without JavaScript. The live page, refreshed with each request, lists every watched incident from the last 30 days.</p>
      </section>
      <footer className="mt-10 border-t border-g-hairline pt-5 text-g-meta text-g-ink-2">
        <p>This page is plain HTML and updates from the same external probes that alert the administrator. It shows no internal hostname or error text.</p>
        <p className="mt-3"><Link href="/status" className="g-hit font-semibold text-g-ink">Status</Link> · <a href="/llms.txt" className="g-hit font-semibold text-g-ink">llms.txt</a> · <a href="/sitemap.xml" className="g-hit font-semibold text-g-ink">Sitemap</a> · <Link href="/support" className="g-hit font-semibold text-g-ink">Support</Link></p>
      </footer>
    </main>
  </div>;
}
