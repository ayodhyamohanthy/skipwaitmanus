import { useEffect, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { SmartBar } from "@/components/bar/SmartBar";
import { LandingFooter } from "@/components/landing/LandingFooter";
import { LandingHeader } from "@/components/landing/LandingHeader";
import { SearchMessage } from "@/components/search/SearchMessage";
import { SearchResults } from "@/components/search/SearchResults";
import { SearchSkeleton } from "@/components/search/SearchSkeleton";
import { TryChips } from "@/components/search/TryChips";
import { Button } from "@/components/ui/button";
import { useDebouncedValue } from "@/hooks/useDebouncedValue";
import { useDocumentTitle } from "@/hooks/useDocumentTitle";
import { useJobSearch } from "@/hooks/useJobSearch";
import { useSmartBar } from "@/hooks/useSmartBar";
import { copy } from "@/lib/copy";
import { foundNothing, hasNoRows } from "@/lib/searchResult";
import type { HandedLink } from "@/lib/skipwait";

const TYPING_PAUSE_MS = 350;
const text = copy.search;

/**
 * Search by job title or company: the Beta way in. The same bar as the front
 * door, in its search mode, over real results from the live search. A link
 * that arrives here is taken to the front door, where links belong.
 */
const Search = () => {
  useDocumentTitle(text.documentTitle);
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const [initial] = useState<string>(() => params.get("q") ?? "");
  // The query the page is answering: set at once on submit, after a pause while typing.
  const [query, setQuery] = useState<string>(initial.trim());

  const bar = useSmartBar({
    initialMode: "search",
    initialValue: initial,
    onSearch: setQuery,
    onLink: (url) => {
      const state: HandedLink = { jobLink: url };
      navigate("/", { state });
    },
  });

  const paused = useDebouncedValue(bar.query, TYPING_PAUSE_MS);
  useEffect(() => setQuery(paused), [paused]);

  // Keep the address in step, so a search can be reloaded or shared.
  useEffect(() => {
    setParams(query ? { q: query } : {}, { replace: true });
  }, [query, setParams]);

  const search = (next: string) => {
    bar.change(next);
    setQuery(next.trim());
  };

  const searching = bar.mode === "search";
  const state = useJobSearch(searching ? query : "");
  const retry = state.status === "error" ? state.retry : null;

  return (
    <div className="flex min-h-dvh flex-col bg-g-canvas">
      <LandingHeader onLanding={false} />
      <main className="sw-width flex-1 pb-16 pt-6 gdesk:pb-24 gdesk:pt-10">
        <h1 className="sr-only">{text.title}</h1>
        <div className="max-w-sw-read">
          <SmartBar bar={bar} linkLabel={null} />
        </div>

        <div className="mt-5 max-w-sw-read">
          {!searching ? null : state.status === "idle" ? (
            <TryChips onPick={search} />
          ) : state.status === "too-long" ? null : state.status === "offline" ? (
            <SearchMessage testId="search-offline" role="status" title={text.offline} />
          ) : state.status === "loading" ? (
            <SearchSkeleton />
          ) : state.status === "error" ? (
            <SearchMessage testId="search-error" role="alert" title={state.busy ? text.busy : text.error}>
              {retry ? (
                <Button type="button" variant="outline" onClick={retry} data-testid="search-retry">
                  {text.retry}
                </Button>
              ) : null}
            </SearchMessage>
          ) : foundNothing(state.result) ? (
            // The line under the bar already says a job link always works; here only the way to one.
            <SearchMessage testId="search-empty" role="status" title={text.empty(state.query)}>
              <Button type="button" variant="outline" onClick={() => bar.selectMode("link")} data-testid="search-use-link">
                {text.useLink}
              </Button>
            </SearchMessage>
          ) : hasNoRows(state.result) ? (
            // Nothing to show, but the search could not look everywhere: that is not "nothing found".
            <SearchMessage testId="search-limited" role="status" title={text.limited}>
              <Button type="button" variant="outline" onClick={() => bar.selectMode("link")}>
                {text.useLink}
              </Button>
            </SearchMessage>
          ) : (
            <SearchResults result={state.result} query={state.query} onSeeJobs={search} />
          )}
        </div>
      </main>
      <LandingFooter />
    </div>
  );
};

export default Search;
