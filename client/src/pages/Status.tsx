import { Link } from "wouter";

/**
 * B10 /status: a public status page readable without JavaScript (D-443).
 * The build prerenders this shell with "unknown" until the Pages Function
 * (functions/status.ts) answers with the live watchdog probes and 30 days of
 * incidents. Every unknown states plainly that no recent answer exists.
 */
const SERVICES = ["Search", "Sign-in", "Requests", "Email codes", "Payments"] as const;

export default function Status() {
  return <main className="mx-auto max-w-[760px] px-5 py-12 text-[#141414]" data-skipwait-snapshot="status">
    <nav aria-label="Breadcrumb" className="text-sm text-[#505050]"><Link href="/">Home</Link> <span aria-hidden="true">/</span> <span>Service status</span></nav>
    <p className="mt-4 font-mono text-[11px] uppercase tracking-[0.14em] text-[#666]">skipwait.me</p>
    <h1 className="mt-2 text-3xl font-bold tracking-tight">Service status</h1>
    <p className="mt-3 text-sm leading-6 text-[#505050]">The current health of skipwait.me, checked every five minutes from outside the site. When a check has no recent answer, its state is <strong>unknown</strong> — never shown as up.</p>
    <table className="mt-8 w-full border-collapse text-left text-sm">
      <caption className="sr-only">Current service states</caption>
      <thead><tr className="border-b border-[#d9d9d9]"><th scope="col" className="py-2 font-semibold">Service</th><th scope="col" className="py-2 font-semibold">State</th><th scope="col" className="py-2 font-semibold">Last checked</th></tr></thead>
      <tbody>{SERVICES.map(name => <tr key={name} className="border-b border-[#ededed]"><th scope="row" className="py-3 font-medium">{name}</th><td className="py-3">unknown</td><td className="py-3 text-[#505050]">No recent answer</td></tr>)}</tbody>
    </table>
    <section aria-labelledby="incidents" className="mt-10">
      <h2 id="incidents" className="text-xl font-semibold">Incidents — last 30 days</h2>
      <p className="mt-2 text-sm leading-6 text-[#505050]">No recent incident list is available here without JavaScript. The live page, refreshed with each request, lists every watched incident from the last 30 days.</p>
    </section>
    <footer className="mt-12 border-t border-[#d9d9d9] pt-5 text-sm text-[#505050]">
      <p>This page is plain HTML and updates from the same external probes that alert the administrator. It shows no internal hostname or error text.</p>
      <p className="mt-3"><Link href="/status" className="font-semibold text-[#141414]">Status</Link> · <a href="/llms.txt" className="font-semibold text-[#141414]">llms.txt</a> · <a href="/sitemap.xml" className="font-semibold text-[#141414]">Sitemap</a> · <Link href="/support" className="font-semibold text-[#141414]">Support</Link></p>
    </footer>
  </main>;
}
