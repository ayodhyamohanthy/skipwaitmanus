// EMPLOYER-signup-company: the open-account form names the company the employer
// actually is. The account is the authority for the company on every post
// (server/employerPosting.ts resolves the company from the account, never from
// the role link), and that resolution needs a directory company or a
// domain-shaped name. A typed name the directory does not hold therefore leaves
// a brand-new account unable to post its first urgent role, which is what
// happened before this field: the person signed in, typed their company, was
// approved, and every post was refused with "not linked to a company domain".
//
// The field offers the directory companies the platform already has, by name,
// and the form sends the picked company's exact name. A company the directory
// does not hold is still submittable for review: this field invents no domain
// and promises nothing the account cannot back.
import { useEffect, useState } from "react";
import { GoalField, GoalTextInput } from "@/components/goal";
import { fetchCompanySearch } from "@/pages/explore/useCompanySearch";

/** Fewer characters than this never ask the directory; the route's own limit is 80. */
export const COMPANY_PICK_MIN_CHARS = 2;
/** One settled keystroke before asking, so typing a name is one request, not eight. */
export const COMPANY_PICK_DEBOUNCE_MS = 200;
export const COMPANY_PICK_MAX = 6;

export type EmployerCompanySuggestion = { slug: string; name: string; hint: string };

/** What the form submits: the picked directory name wins over whatever is left in the box. */
export function employerCompanySubmission(picked: string | null, typed: string): string {
  return (picked ?? typed).trim();
}

export function employerCompanySuggestions(companies: ReadonlyArray<{ slug: string; name: string; industry?: string; location?: string }>): EmployerCompanySuggestion[] {
  return companies.slice(0, COMPANY_PICK_MAX).map(company => ({
    slug: company.slug,
    name: company.name,
    hint: [company.industry, company.location].filter(Boolean).join(" · "),
  }));
}

type Props = {
  /** The text in the box: a typed name, or the picked company's name. */
  value: string;
  /** The directory company the person picked, if any. */
  picked: string | null;
  onTyped(value: string): void;
  onPick(name: string): void;
};

export function EmployerCompanyField({ value, picked, onTyped, onPick }: Props) {
  const [suggestions, setSuggestions] = useState<EmployerCompanySuggestion[]>([]);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const query = value.trim();
    // A picked company is settled: re-opening the list under the person's cursor
    // would make the next click land on a company they did not choose.
    if (picked === query || query.length < COMPANY_PICK_MIN_CHARS) { setSuggestions([]); setFailed(false); return; }
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      void fetchCompanySearch(query, controller.signal)
        .then(answer => { setSuggestions(employerCompanySuggestions(answer.companies)); setFailed(false); })
        // A directory that cannot answer is not "no such company": the box keeps
        // what was typed and the account can still be submitted for review.
        .catch(() => { if (!controller.signal.aborted) { setSuggestions([]); setFailed(true); } });
    }, COMPANY_PICK_DEBOUNCE_MS);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [value, picked]);

  return (
    <div>
      <GoalField label="Company" htmlFor="goal-employer-company-name" help="Pick your company from the list so a role you post can carry its name.">
        <GoalTextInput
          id="goal-employer-company-name"
          data-testid="goal-employer-company-name"
          value={value}
          onChange={event => onTyped(event.target.value)}
          placeholder="Start typing your company"
          maxLength={160}
          autoComplete="off"
          aria-expanded={suggestions.length > 0}
          aria-controls="goal-employer-company-suggestions"
        />
      </GoalField>
      {suggestions.length ? (
        <ul id="goal-employer-company-suggestions" aria-label="Companies" className="mt-2 grid gap-1">
          {suggestions.map(suggestion => (
            <li key={suggestion.slug}>
              <button
                type="button"
                onClick={() => onPick(suggestion.name)}
                className="flex min-h-12 w-full items-center justify-between gap-3 border border-g-hairline bg-g-surface px-3 text-left"
              >
                <span className="text-g-label text-g-ink">{suggestion.name}</span>
                {suggestion.hint ? <span className="truncate text-g-meta text-g-ink-3">{suggestion.hint}</span> : null}
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      {picked ? (
        <p className="mt-2 text-g-meta text-g-ink-2" data-testid="goal-employer-company-picked">{`Posting as ${picked}.`}</p>
      ) : failed ? (
        <p className="mt-2 text-g-meta text-g-ink-2" role="status">The company list did not load. You can still submit your company for review.</p>
      ) : null}
    </div>
  );
}
