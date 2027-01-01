import { useEffect, useState, type FormEvent } from "react";
import { Link, useLocation, useRoute } from "wouter";
import { SeekerSignIn } from "@/components/SeekerSignIn";
import { CompanyResponseSignalView } from "@/components/explore/CompanyResponseSignal";
import { BadgeCheck } from "lucide-react";
import { PublicHeader } from "@/components/nav/PublicNav";
import { useAuth } from "@/_core/auth";
import { referDoorHref } from "@/lib/referrerSignIn";
import { applySeo } from "@/lib/seo";
import { staticSignInHref } from "@/lib/staticSignInHref";
import { publicRoute } from "@shared/publicRoutes";
import content from "../../../design/goal-ui/content.json";
const copy = content.claimCompany;
export const companyClaimVisible = () => import.meta.env.VITE_COMPANY_CLAIM === "true";
type Dashboard = { company: { name: string; slug: string; domain: string; openToReferrals: boolean }; signal: { state: "insufficient" } | { state: "shown"; answeredThisMonth: number; usualFirstReplyDays: number; referrersInside: number } };
/** The server's plain sentence when it sent one; never a parser or network message. */
function serverError(data: unknown) {
  if (data && typeof data === "object" && "error" in data) {
    const message = (data as { error?: unknown }).error;
    if (typeof message === "string" && message.trim()) return message;
  }
  return undefined;
}
async function call<T>(path: string, body?: object): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api/company-claim/${path}`, { credentials: "include", ...(body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {}) });
  } catch { throw new Error(copy.error); }
  // An error page or a dropped connection can answer with anything but JSON: the user still gets plain words.
  const data: unknown = await res.json().catch(() => undefined);
  if (!res.ok) throw new Error(serverError(data) ?? copy.error);
  return data as T;
}
export default function CompanyClaim() {
  const { isSignedIn } = useAuth();
  const [, go] = useLocation();
  const [isDashboard, params] = useRoute("/company/dashboard/:slug");
  const [token] = useState(() => new URLSearchParams(window.location.hash.slice(1)).get("token"));
  useEffect(() => {
    if (token) window.history.replaceState(null, "", window.location.pathname);
  }, [token]);
  useEffect(() => {
    const meta = document.createElement("meta"); meta.name = "referrer"; meta.content = "no-referrer";
    document.head.appendChild(meta); return () => { meta.remove(); };
  }, []);
  const [email, setEmail] = useState("");
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [dashboard, setDashboard] = useState<Dashboard | null>(null);
  useEffect(() => {
    if (!companyClaimVisible() || !isDashboard || !isSignedIn || !params?.slug) return;
    let active = true;
    setDashboard(null); setError("");
    void call<Dashboard>(`dashboard/${encodeURIComponent(params.slug)}`).then(value => { if (active) setDashboard(value); }).catch((reason: unknown) => { if (active) setError(reason instanceof Error ? reason.message : copy.error); });
    return () => { active = false; };
  }, [isDashboard, isSignedIn, params?.slug]);
  // QUALITY-newer-routes-identity (D-1054): /company/claim keeps its registry route's title, description, canonical
  // and noindex after hydration (the home shell title no longer sticks); the private dashboard names itself and
  // never claims the home canonical. Copy, API calls, sign-in and the claim flow are unchanged.
  useEffect(() => {
    if (isDashboard) {
      const name = dashboard?.company.name;
      applySeo({ title: name ? `${name} · Company dashboard` : "Company dashboard", path: window.location.pathname, canonicalUrl: null, robots: "noindex, nofollow" });
      return;
    }
    if (!companyClaimVisible()) { applySeo({ title: "Page not available", path: "/company/claim", canonicalUrl: null, robots: "noindex, nofollow" }); return; }
    const route = publicRoute("/company/claim");
    if (route) applySeo({ title: route.title, description: route.description, path: route.route, robots: "noindex, follow" });
  }, [isDashboard, dashboard?.company.name]);
  // SCORECARD-employer-claim (owner, 21 Dec 2026): the employer's first page was a bespoke marketing
  // frame - its own header, an all-caps eyebrow, three stacked benefit cards, a "what we never show you"
  // block, and the work-email form last. It now sits on the one public reading frame, with the next step
  // (verify the work email) first and the explanation below it. Same words, same API, no new promise.
  if (!companyClaimVisible()) return <div className="g-scope min-h-dvh bg-g-canvas font-g-sans text-g-body text-g-ink">
    <PublicHeader width="reading" current="/company/claim" signInHref={staticSignInHref("/company/claim")} />
    <main id="main-content" tabIndex={-1} className="mx-auto w-full max-w-3xl px-5 py-10 outline-none">
      <h1 className="text-g-display font-semibold tracking-[-0.03em]">Page not available</h1>
      <p className="mt-3 text-g-body text-g-ink-2"><Link href="/for-companies" className="underline decoration-g-control-edge underline-offset-[3px]">{copy.label}</Link></p>
    </main>
  </div>;
  const submit = async (event: FormEvent) => {
    event.preventDefault(); setBusy(true); setError("");
    try {
      if (token) {
        const result = await call<{ slug: string }>("confirm", { token });
        // Remove the secret token from history before leaving confirmation.
        window.history.replaceState(null, "", "/company/claim");
        go(`/company/dashboard/${encodeURIComponent(result.slug)}`);
      } else { await call("send", { email }); setSent(true); }
    } catch (reason) { setError(reason instanceof Error ? reason.message : copy.error); }
    finally { setBusy(false); }
  };
  const company = dashboard?.company;
  const signal = dashboard?.signal;
  return <div className="g-scope min-h-dvh bg-g-canvas font-g-sans text-g-body text-g-ink" data-testid="company-claim">
    <PublicHeader width="reading" current="/company/claim" signInHref={staticSignInHref("/company/claim")} />
    <main id="main-content" tabIndex={-1} className="mx-auto w-full max-w-3xl px-5 pb-16 pt-8 outline-none">
      <p className="font-g-mono text-g-badge uppercase tracking-[0.14em] text-g-ink-3">{isDashboard ? copy.dashboard : copy.label}</p>
      <h1 className="mt-2 max-w-[620px] text-[32px] font-semibold leading-[1.05] tracking-[-0.03em] gdesk:text-[44px]">{company?.name ?? (isDashboard ? copy.dashboard : copy.title)}</h1>
      {!isDashboard ? <p className="mt-3 max-w-[560px] text-g-body leading-[1.6] text-g-ink-2">{copy.intro}</p> : null}

      {/* The next step comes first: the employer's one action on this page is verifying the work email. */}
      <section className="mt-8 rounded-g-tile border border-g-hairline bg-g-surface p-5">
        {!isSignedIn ? <div>
          <p className="text-g-body leading-[1.6] text-g-ink-2">{copy.signin}</p>
          <p className="mt-2 text-g-meta text-g-ink-2">Want to give referrals instead? <Link href={referDoorHref()} className="g-hit font-semibold text-g-ink underline decoration-g-control-edge underline-offset-[3px]">Verify your work email</Link></p>
          <div className="mt-4"><SeekerSignIn returnTo={window.location.pathname} /></div>
        </div> : isDashboard ? <div>
          {!dashboard && !error ? <p role="status" className="text-g-body text-g-ink-2">{copy.loading}</p> : null}
          {company ? <p className="flex items-center gap-1.5 text-g-meta font-medium text-g-ink"><BadgeCheck size={16} aria-hidden="true" />{company.domain} verified · {copy.period}</p> : null}
          {signal?.state === "shown" ? <dl className="mt-4 grid grid-cols-3 gap-3">{[[signal.answeredThisMonth, copy.answered], [`${signal.usualFirstReplyDays} days`, copy.reply], [signal.referrersInside, copy.employees]].map(([value, label]) => <div key={String(label)} className="rounded-g-control border border-g-hairline px-3 py-2"><dt className="sr-only">{label}</dt><dd className="text-g-heading font-semibold text-g-ink">{value}</dd><dd className="text-g-meta text-g-ink-2">{label}</dd></div>)}</dl> : signal ? <p className="mt-3 text-g-body text-g-ink-2">{copy.insufficient}</p> : null}
          {company ? <div className="mt-4"><CompanyResponseSignalView data={signal} /><p className="mt-3 text-g-meta"><Link href={`/explore/${company.slug}`} className="underline decoration-g-control-edge underline-offset-[3px]">{copy.back}</Link></p></div> : null}
        </div> : <form onSubmit={submit} className="flex flex-col gap-3">
          {token ? <p className="text-g-body leading-[1.6] text-g-ink-2">{copy.confirmNote}</p> : <><label htmlFor="claim-work-email" className="text-g-small font-medium text-g-ink">{copy.emailLabel}</label><input id="claim-work-email" type="email" required value={email} onChange={e => setEmail(e.target.value)} autoComplete="email" className="h-11 rounded-g-control border border-g-control-edge bg-g-surface px-3 text-g-body text-g-ink outline-none focus-visible:outline-3 focus-visible:outline-g-ink focus-visible:outline-offset-2" /></>}
          <button className="inline-flex h-11 w-full items-center justify-center rounded-g-control bg-g-ink px-4 text-g-small font-semibold text-g-surface transition-opacity disabled:opacity-50 sm:w-auto" disabled={busy || sent} type="submit">{token ? copy.confirm : copy.send}</button>
          {sent ? <p role="status" className="text-g-body text-g-ink-2">{copy.sent}</p> : null}
        </form>}
        {error ? <p role="alert" className="mt-3 text-g-body text-g-ink">{error}</p> : null}
      </section>

      {!isDashboard ? <>
        <h2 className="mt-10 text-g-heading font-semibold text-g-ink">{copy.benefitsTitle}</h2>
        <ul className="mt-3 flex flex-col gap-3">{copy.benefits.map(item => <li key={item.title} className="rounded-g-tile border border-g-hairline bg-g-surface px-4 py-3"><p className="text-g-small font-semibold text-g-ink">{item.title}</p><p className="mt-1 text-g-body leading-[1.6] text-g-ink-2">{item.body}</p></li>)}</ul>
        <h2 className="mt-10 text-g-heading font-semibold text-g-ink">{copy.privacyTitle}</h2>
        <p className="mt-2 text-g-body leading-[1.6] text-g-ink-2">{copy.privacy}</p>
        <p className="mt-6 text-g-meta text-g-ink-3">{copy.fine}</p>
      </> : company ? <div className="mt-8">
        <h2 className="text-g-heading font-semibold text-g-ink">{copy.publicTitle}</h2>
        <p className="mt-2 text-g-body leading-[1.6] text-g-ink-2">{copy.thin}</p>
        <h2 className="mt-8 text-g-heading font-semibold text-g-ink">{copy.peopleTitle}</h2>
        <p className="mt-2 text-g-body leading-[1.6] text-g-ink-2">{copy.people}</p>
        <p className="mt-6 text-g-meta text-g-ink-3">{copy.footer}</p>
      </div> : null}
    </main>
  </div>;
}
