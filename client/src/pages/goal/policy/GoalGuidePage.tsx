// The three guides on the goal system (D-048-p3-policy; the guide routes are in
// GOAL_SURFACES.policy). GuidePage switches here; the words come from
// @/content/guides exactly as the kit page renders them, and the H1 stays the
// route's declared title so the head, the sitemap and the page agree.
// Prerendered and fetch-free (GoalStaticFrame only).
import { GoalButton } from "@/components/goal/GoalButton";
import { GoalStaticFrame } from "@/components/goal/GoalStaticFrame";
import { GOAL_NEXT_STEP_HEADING_ID } from "@/components/goal/GoalNextStep";
import { guideInlineSegments, relatedGuides, type Guide } from "@/content/guides";
import { HI_GUIDES, HI_LABELS } from "@/content/guidesHi";
import { ES_GUIDES, ES_LABELS } from "@/content/guidesEs";
import { PT_BR_GUIDES, PT_BR_LABELS } from "@/content/guidesPtBr";
import { hreflangFor } from "@shared/hreflang";
import { publicRoute, type PublicRoute } from "@shared/publicRoutes";
import { referDoorHref } from "@/lib/referrerSignIn";
import { GoalBreadcrumbs } from "./GoalPolicyPage";

const EN_LABELS = { faqHeading: "Questions people ask", relatedHeading: "Related reading", relatedLabel: "Other guides" } as const;

/** Renders guide prose with its named page links as real anchors (GUIDES-inline-page-links). */
function GuideInlineText({ text }: { text: string }) {
  return <>{guideInlineSegments(text).map((segment, index) => segment.kind === "link"
    ? <a key={index} href={segment.href} className="text-g-ink underline decoration-g-control-edge underline-offset-4 hover:decoration-g-ink">{segment.text}</a>
    : <span key={index}>{segment.text}</span>)}</>;
}

type Locale = "en" | "hi" | "es" | "pt-BR";

const LABELS: Record<Locale, typeof EN_LABELS | typeof HI_LABELS | typeof ES_LABELS | typeof PT_BR_LABELS> = { en: EN_LABELS, hi: HI_LABELS, es: ES_LABELS, "pt-BR": PT_BR_LABELS };

/** Same-locale guides for the related-reading nav on a localized page. */
const LOCALIZED_GUIDES: Record<Exclude<Locale, "en">, readonly Guide[]> = { hi: HI_GUIDES, es: ES_GUIDES, "pt-BR": PT_BR_GUIDES };

/** Visible link text for one language variant of the current guide. */
const VARIANT_LINK_LABEL: Record<Locale, string> = { en: "Read this guide in English", hi: "हिंदी में पढ़ें", es: "Leer en español", "pt-BR": "Ler em português" };

type GuideNextStep = { readonly heading: string; readonly reason: string; readonly cta: string; readonly href: string };

/** The seeker's real next action, in the guide's language; no counts or urgency (D-150, D-442). */
const SEEKER_NEXT_STEP: Record<Locale, GuideNextStep> = {
  en: { heading: "Your next step", reason: "Find a company you want to join, then send one referral request a verified employee can see.", cta: "Find your company", href: "/explore" },
  hi: { heading: "आपका अगला कदम", reason: "अपनी पसंद की कंपनी खोजें और एक रेफरल अनुरोध भेजें जिसे सत्यापित कर्मचारी देख सके।", cta: "अपनी कंपनी खोजें", href: "/explore" },
  es: { heading: "Tu siguiente paso", reason: "Encuentra una empresa que te interese y envía una solicitud de referido que un empleado verificado pueda ver.", cta: "Busca tu empresa", href: "/explore" },
  "pt-BR": { heading: "Seu próximo passo", reason: "Encontre uma empresa que você quer conhecer e envie um pedido de indicação que um funcionário verificado possa ver.", cta: "Encontre sua empresa", href: "/explore" },
};

/** The two employee guides open the existing policy-first referrer door (D-511). */
const REFERRER_NEXT_STEP: GuideNextStep = {
  heading: "Your next step",
  reason: "Check your employer's policy, then see what reaches you and the rules the product runs by before you sign in.",
  cta: "Open the referrer door",
  href: "/refer",
};

export function GoalGuidePage({ guide, route }: { guide: Guide; route: PublicRoute }) {
  const locale: Locale = route.lang ?? "en";
  const labels = LABELS[locale];
  const related = locale === "en" ? relatedGuides(guide) : LOCALIZED_GUIDES[locale].filter(candidate => candidate.route !== guide.route);
  // Every variant links to every other, never one-way: search engines ignore one-way pairs.
  const alternates = (hreflangFor(route.route) ?? []).filter((item): item is { readonly hreflang: Locale; readonly path: string } => item.hreflang !== "x-default" && item.path !== route.route);
  const nextStep = guide.callout ? REFERRER_NEXT_STEP : SEEKER_NEXT_STEP[locale];
  return (
    <GoalStaticFrame chromeLang={locale === "en" ? undefined : "en"} signInHref={guide.callout ? referDoorHref() : undefined}>
      <div data-testid="goal-policy" data-skipwait-screen={guide.route}>
        <GoalBreadcrumbs path={route.route} />
        <header className="mt-6">
          <h1 className="text-g-display text-g-ink">{route.h1 ?? route.title}</h1>
          <p className="mt-3 text-g-body text-g-ink-2">{guide.intro}</p>
          {/* REFER-door (D-511): the policy-first door, only on the two employee guides. */}
          {guide.callout ? (
            <p data-testid="guide-refer-callout" className="mt-4 text-g-body text-g-ink-2">
              {guide.callout.body}{" "}
              <a href={guide.callout.href} className="text-g-label text-g-ink underline decoration-g-control-edge underline-offset-4 hover:decoration-g-ink">{guide.callout.label}</a>
            </p>
          ) : null}
          {alternates.length > 0 ? (
            <p className="mt-3 text-g-meta text-g-ink-2">
              {alternates.map((item, index) => (
                <span key={item.hreflang}>
                  {index > 0 ? " · " : null}
                  <a href={item.path} hrefLang={item.hreflang} lang={item.hreflang} className="underline decoration-g-control-edge underline-offset-4 hover:decoration-g-ink">{VARIANT_LINK_LABEL[item.hreflang]}</a>
                </span>
              ))}
            </p>
          ) : null}
        </header>
        {guide.sections.map(section => (
          <section key={section.heading} className="mt-8 border-t border-g-hairline pt-6">
            <h2 className="text-g-heading text-g-ink">{section.heading}</h2>
            <div className="mt-3 space-y-3 text-g-body text-g-ink-2">
              {section.paragraphs.map(paragraph => <p key={paragraph}><GuideInlineText text={paragraph} /></p>)}
              {section.points ? <ul className="list-disc space-y-2 pl-5">{section.points.map(point => <li key={point}><GuideInlineText text={point} /></li>)}</ul> : null}
            </div>
          </section>
        ))}
        <section aria-labelledby={`${guide.route}-faq`} className="mt-10 border-t border-g-hairline pt-6">
          <h2 id={`${guide.route}-faq`} className="text-g-heading text-g-ink">{labels.faqHeading}</h2>
          <dl className="mt-4 space-y-4">
            {guide.faq.map(entry => (
              <div key={entry.question}>
                <dt className="text-g-label text-g-ink">{entry.question}</dt>
                <dd className="mt-1 text-g-body text-g-ink-2"><GuideInlineText text={entry.answer} /></dd>
              </div>
            ))}
          </dl>
        </section>
        <section aria-labelledby={GOAL_NEXT_STEP_HEADING_ID} data-testid="guide-next-step" className="mt-10 border border-g-hairline p-4 gdesk:p-5">
          <h2 id={GOAL_NEXT_STEP_HEADING_ID} className="text-g-heading text-g-ink">{nextStep.heading}</h2>
          <p className="mt-2 text-g-meta text-g-ink-2">{nextStep.reason}</p>
          <GoalButton variant="primary" touch="large" className="mt-3" asChild><a href={nextStep.href}>{nextStep.cta}</a></GoalButton>
        </section>
        <nav aria-label={labels.relatedLabel} className="mt-10 border-t border-g-hairline pt-6">
          <h2 className="text-g-label text-g-ink-2">{labels.relatedHeading}</h2>
          <ul className="mt-3 grid gap-3">
            {related.map(sibling => (
              <li key={sibling.route}>
                <a href={sibling.route} className="g-hit max-gdesk:inline-block max-gdesk:max-w-full gdesk:after:hidden text-g-label text-g-ink underline decoration-g-control-edge underline-offset-4 hover:decoration-g-ink">{publicRoute(sibling.route)?.title}</a>
                <span className="block text-g-meta text-g-ink-2">{sibling.summary}</span>
              </li>
            ))}
          </ul>
        </nav>
      </div>
    </GoalStaticFrame>
  );
}
