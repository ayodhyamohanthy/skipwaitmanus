// PRIVACY-self-serve-account-deletion (D-2023): the public web page a store reviewer
// and a person who cannot sign in can read. It is plain HTML (D-443) and explains the
// same in-app path and the same kept/deleted facts as /settings.
import { useEffect } from "react";
import { Link } from "wouter";
import { PublicHeader } from "@/components/nav/PublicNav";
import { staticSignInHref } from "@/lib/staticSignInHref";
import { applySeo } from "@/lib/seo";
import { publicRoute } from "@shared/publicRoutes";
import { ERASURE_COMPLETE_EMAIL, SELF_SERVE_DELETE_CONFIRMATION } from "@shared/privacyErasure";
import { SUPPORT_EMAIL } from "@/components/PolicyPageShell";

const KEPT_LINE = ERASURE_COMPLETE_EMAIL.lines[2];

export default function AccountDeletion() {
  useEffect(() => {
    const route = publicRoute("/account-deletion");
    applySeo({
      title: route?.title ?? "Delete your account",
      description: route?.description ?? "Delete your SkipWait account and its data yourself from Settings, and see what is deleted and what is kept.",
      path: "/account-deletion",
    });
  }, []);

  return <div className="g-scope min-h-dvh bg-g-canvas font-g-sans text-g-body text-g-ink" data-testid="account-deletion-page">
    <PublicHeader width="reading" current="/account-deletion" signInHref={staticSignInHref("/account-deletion")} />
    <main id="main-content" tabIndex={-1} data-skipwait-snapshot="account-deletion" className="mx-auto w-full max-w-3xl px-5 pb-16 pt-8 outline-none">
      <nav aria-label="Breadcrumb" className="text-g-meta text-g-ink-2"><Link href="/" className="underline underline-offset-2 max-gdesk:inline-flex max-gdesk:min-h-11 max-gdesk:min-w-11 max-gdesk:items-center max-gdesk:justify-center">Home</Link> <span aria-hidden="true">/</span> <span>Delete your account</span></nav>
      <p className="mt-4 font-g-mono text-g-badge uppercase tracking-[0.14em] text-g-ink-3">skipwait.me</p>
      <h1 className="mt-2 text-[32px] font-semibold leading-[1.08] tracking-[-0.03em] gdesk:text-[40px]">Delete your account.</h1>
      <p className="mt-3 max-w-[560px] text-g-body leading-[1.6] text-g-ink-2">You can delete your SkipWait account and its data yourself from Settings. This page explains the same path for reviewers and for anyone who cannot sign in.</p>

      <section aria-labelledby="delete-in-settings" className="mt-9">
        <h2 id="delete-in-settings" className="text-g-heading font-semibold">Delete your account in Settings</h2>
        <ol className="mt-3 list-decimal space-y-2 pl-5 text-g-body leading-[1.6] text-g-ink-2">
          <li>Sign in to your SkipWait account.</li>
          <li>Open <Link href="/settings?section=account" className="underline underline-offset-2 max-gdesk:inline-flex max-gdesk:min-h-11 max-gdesk:items-center">Settings → Account</Link>.</li>
          <li>Under <strong className="text-g-ink">Delete account</strong>, choose <strong className="text-g-ink">Delete account</strong>.</li>
          <li>Type <strong className="text-g-ink">{SELF_SERVE_DELETE_CONFIRMATION}</strong> to confirm, then choose <strong className="text-g-ink">Delete my account</strong>.</li>
        </ol>
        <p className="mt-3 max-w-[560px] text-g-body leading-[1.6] text-g-ink-2">Deletion happens right away and cannot be undone. If a verified employee is reviewing one of your referral requests, or you accepted a referral and have not marked it Referred, finish or step back from that first; Settings tells you what is blocking it and nothing is changed until it can finish.</p>
      </section>

      <section aria-labelledby="what-is-deleted" className="mt-9">
        <h2 id="what-is-deleted" className="text-g-heading font-semibold">What is deleted</h2>
        <p className="mt-2 max-w-[560px] text-g-body leading-[1.6] text-g-ink-2">Your account and sign-ins, profile and preferences, resumes, documents and data exports, alerts, saved roles, connected assistants and API tokens, and your messages. Messages you wrote are replaced with “Deleted message”. Open referral requests are withdrawn through the usual rules.</p>
      </section>

      <section aria-labelledby="what-is-kept" className="mt-9">
        <h2 id="what-is-kept" className="text-g-heading font-semibold">What is kept</h2>
        <p className="mt-2 max-w-[560px] text-g-body leading-[1.6] text-g-ink-2">{KEPT_LINE} Your name and email address are removed, and the account can no longer be signed in to.</p>
      </section>

      <section aria-labelledby="cannot-sign-in" className="mt-9">
        <h2 id="cannot-sign-in" className="text-g-heading font-semibold">If you cannot sign in</h2>
        <p className="mt-2 max-w-[560px] text-g-body leading-[1.6] text-g-ink-2">Email <a href={`mailto:${SUPPORT_EMAIL}`} className="font-semibold text-g-ink underline underline-offset-2 max-gdesk:inline-flex max-gdesk:min-h-11 max-gdesk:items-center">{SUPPORT_EMAIL}</a> from the address on your account, or write to us through <Link href="/support" className="underline underline-offset-2 max-gdesk:inline-flex max-gdesk:min-h-11 max-gdesk:items-center">Support</Link>, and we will help you delete the account.</p>
      </section>

      <footer className="mt-10 border-t border-g-hairline pt-5 text-g-meta text-g-ink-2">
        <p><Link href="/privacy" className="font-semibold text-g-ink underline underline-offset-2 max-gdesk:inline-flex max-gdesk:min-h-11 max-gdesk:items-center">Privacy &amp; trust</Link> · <Link href="/support" className="font-semibold text-g-ink underline underline-offset-2 max-gdesk:inline-flex max-gdesk:min-h-11 max-gdesk:items-center">Support</Link> · <Link href="/settings?section=account" className="font-semibold text-g-ink underline underline-offset-2 max-gdesk:inline-flex max-gdesk:min-h-11 max-gdesk:items-center">Settings</Link></p>
      </footer>
    </main>
  </div>;
}
