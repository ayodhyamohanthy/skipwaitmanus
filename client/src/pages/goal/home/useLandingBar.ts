// LANDING-link-first (D-508 (1)): the one bar's state. What is in the field decides what the bar
// does. A link is read from its address at once (nothing is requested, so a site that blocks
// reading cannot break it) and the commit hands it to the request form; plain words are a Beta
// search. Nothing is sent from the landing. Ported from the approved reference
// (design/vibecode-front-door/webapp/src/hooks/useSmartBar.ts).
import { useCallback, useMemo, useRef, useState, type FormEvent, type RefObject } from "react";
import type { LandingGlobalContent } from "@shared/landingContent";
import { SEARCH_QUERY_MAX } from "@shared/search";
import { isDeliberateLink, readJobLink, type JobLinkReading, type ReadyJobLink } from "@/lib/jobLink/readJobLink";

/** The bar does one of two things: take a job link to the request form, or search (Beta). */
export type BarMode = "link" | "search";

export interface LandingBar {
  value: string;
  mode: BarMode;
  /** The read link, only while the bar is in link mode and holds one. */
  link: ReadyJobLink | null;
  /** The words to search for, only while the bar is in search mode. */
  query: string;
  error: string | null;
  hint: string | null;
  /** True when the link field holds something that is no link but could be searched. */
  canSearchInstead: boolean;
  inputRef: RefObject<HTMLInputElement | null>;
  /** Typing in the field. */
  change(value: string): void;
  /** Text that arrived whole: a paste, a drop. */
  accept(text: string): void;
  /** The field lost focus. */
  settle(): void;
  /** The person picked a tab themselves. */
  selectMode(mode: BarMode): void;
  searchInstead(): void;
  clear(): void;
  submit(event: FormEvent<HTMLFormElement>): void;
}

export interface LandingBarOptions {
  copy: LandingGlobalContent;
  initialValue?: string;
  initialMode?: BarMode;
  /** Opens the Beta search for these words. */
  onSearch(query: string): void;
  /** Hands the tidy https link to the request form. */
  onRequest(url: string): void;
}

const STARTING_AN_ADDRESS = /^(?:h|ht|htt|http|https|w|ww|www)$/i;
/** A scheme, a leading "//" or "www.", or a dot before the first slash ("stripe.com/jobs"). */
const LOOKS_LIKE_AN_ADDRESS = /^(?:[a-z][a-z0-9+.-]*:|\/\/|www\.)|^[^\s/]*\.[^\s/]*\//i;

/**
 * What the text itself says it is, or null when it could be either. A pasted posting is a link;
 * "product designer" and "ui/ux" are a search; "stripe.com" alone could be both, so the person's
 * own choice of tab decides.
 */
export function modeOfText(text: string, reading: JobLinkReading): BarMode | null {
  const trimmed = text.trim();
  if (!trimmed) return null;
  if (reading.state === "ready") return isDeliberateLink(text) ? "link" : null;
  // A real address we cannot use (a short link, our own site) is still a link.
  if (reading.state === "refused") return "link";
  if (/\s/.test(trimmed)) return "search";
  if (trimmed.length < 2 || STARTING_AN_ADDRESS.test(trimmed) || LOOKS_LIKE_AN_ADDRESS.test(trimmed)) return null;
  // One dotted word ("stripe.com", "node.js") could be a site or a search.
  return /^[^/]*\./.test(trimmed) ? null : "search";
}

function linkError(copy: LandingGlobalContent, reading: JobLinkReading, settled: boolean, attempted: boolean): string | null {
  switch (reading.state) {
    case "ready":
      return null;
    case "empty":
      return attempted ? copy.barErrorEmpty : null;
    // While someone is still typing, half an address is not a mistake yet.
    case "not-a-link":
      return settled ? copy.barErrorIncomplete : null;
    case "refused":
      return reading.reason === "short-link" ? copy.barErrorShortLink : reading.reason === "own-site" ? copy.barErrorOwnSite : copy.barErrorUnusable;
  }
}

export function useLandingBar(options: LandingBarOptions): LandingBar {
  const { copy } = options;
  const [value, setValue] = useState<string>(options.initialValue ?? "");
  // The tab the person last chose; it applies whenever the text does not decide.
  const [chosen, setChosen] = useState<BarMode>(options.initialMode ?? "link");
  // True once the text is "finished": pasted, dropped, blurred or submitted.
  const [settled, setSettled] = useState<boolean>(false);
  const [attempted, setAttempted] = useState<boolean>(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const handlers = useRef(options);
  handlers.current = options;
  const chosenRef = useRef(chosen);
  chosenRef.current = chosen;

  const reading = useMemo(() => readJobLink(value), [value]);
  const mode = modeOfText(value, reading) ?? chosen;
  const link = mode === "link" && reading.state === "ready" ? reading : null;
  const query = mode === "search" ? value.trim() : "";

  const change = useCallback((next: string) => {
    setValue(next);
    setSettled(false);
    setAttempted(false);
  }, []);

  const accept = useCallback((text: string) => {
    const accepted = readJobLink(text);
    // A link lifted out of pasted text goes back into the field as the tidy link.
    if (accepted.state === "ready") {
      setValue(accepted.url);
      setChosen("link");
    } else {
      setValue(text.trim());
    }
    setSettled(true);
    setAttempted(false);
  }, []);

  const settle = useCallback(() => {
    setSettled(true);
    // A finished link is tidied in place; a search is left exactly as typed.
    setValue(current => {
      const finished = readJobLink(current);
      const asLink = (modeOfText(current, finished) ?? chosenRef.current) === "link";
      return finished.state === "ready" && asLink ? finished.url : current;
    });
  }, []);

  const selectMode = useCallback((next: BarMode) => {
    if (next !== mode) {
      // Words do not belong in the link field, nor a link in the search: that tab starts clean.
      if (modeOfText(value, reading) !== null) setValue("");
      setChosen(next);
      setSettled(false);
      setAttempted(false);
    }
    inputRef.current?.focus();
  }, [mode, value, reading]);

  const searchInstead = useCallback(() => {
    const words = value.trim().slice(0, SEARCH_QUERY_MAX);
    if (words) handlers.current.onSearch(words);
  }, [value]);

  const clear = useCallback(() => {
    setValue("");
    setSettled(false);
    setAttempted(false);
    inputRef.current?.focus();
  }, []);

  const submit = useCallback((event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (mode === "search") {
      if (query && query.length <= SEARCH_QUERY_MAX) {
        handlers.current.onSearch(query);
        return;
      }
      setAttempted(true);
      inputRef.current?.focus();
      return;
    }
    if (link) {
      handlers.current.onRequest(link.url);
      return;
    }
    setSettled(true);
    setAttempted(true);
    inputRef.current?.focus();
  }, [mode, query, link]);

  const error =
    mode === "search"
      ? query.length > SEARCH_QUERY_MAX ? copy.barErrorSearchTooLong
        : attempted && !query ? copy.barErrorSearchEmpty
        : null
      : linkError(copy, reading, settled, attempted);

  return {
    value,
    mode,
    link,
    query,
    error,
    hint: link && !link.specific ? copy.barCareersHint : null,
    canSearchInstead: mode === "link" && reading.state === "not-a-link" && settled,
    inputRef,
    change,
    accept,
    settle,
    selectMode,
    searchInstead,
    clear,
    submit,
  };
}

/** The address the bar's commit hands a ready link to: the request form, with the link filled in. */
export function requestFormHref(url: string): string {
  return `/ask?${new URLSearchParams({ jobUrl: url }).toString()}`;
}

/** The address the Beta search opens for these words. */
export function searchHref(query: string): string {
  return `/explore?q=${encodeURIComponent(query)}`;
}
