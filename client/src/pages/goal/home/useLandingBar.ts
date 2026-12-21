// A title or company searches. A posting opens the prefilled request form.
// Classify locally on every edit, including pastes and pre-mount text.
import { useCallback, useMemo, useRef, useState, type FormEvent, type RefObject } from "react";
import type { LandingGlobalContent } from "@shared/landingContent";
import { SEARCH_QUERY_MAX } from "@shared/search";
import { isDeliberateLink, readJobLink, type JobLinkReading, type ReadyJobLink } from "@/lib/jobLink/readJobLink";

/** The bar does one of two things: take a job link to the request form, or search. */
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
  inputRef: RefObject<HTMLInputElement | null>;
  /** Typing in the field. */
  change(value: string): void;
  /** Text that arrived whole: a paste, a drop. */
  accept(text: string): void;
  /** The field lost focus. */
  settle(): void;
  clear(): void;
  submit(event: FormEvent<HTMLFormElement>): void;
}

export interface LandingBarOptions {
  copy: LandingGlobalContent;
  initialValue?: string;
  /** Opens the search for these words. */
  onSearch(query: string): void;
  /** Hands the tidy https link to the request form. */
  onRequest(url: string): void;
}

// Keep malformed addresses out of job search. A dotted skill (Node.js) or a
// slash in a job title (UI/UX) is not enough evidence of a job link.
const ADDRESS_PREFIX = /^(?:[a-z][a-z0-9+.-]*:\/\/|https?:|\/\/|www\.)/i;

export function modeOfText(text: string, reading: JobLinkReading): BarMode {
  if (reading.state === "refused") return "link";
  if (reading.state === "ready") return isDeliberateLink(text, reading) ? "link" : "search";
  return ADDRESS_PREFIX.test(text.trim()) ? "link" : "search";
}

function linkError(copy: LandingGlobalContent, reading: JobLinkReading, settled: boolean): string | null {
  switch (reading.state) {
    case "ready":
    case "empty":
      return null;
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
  // True once the text is "finished": pasted, dropped, blurred or submitted.
  const [settled, setSettled] = useState<boolean>(false);
  const [attempted, setAttempted] = useState<boolean>(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const handlers = useRef(options);
  handlers.current = options;
  const reading = useMemo(() => readJobLink(value), [value]);
  const mode = modeOfText(value, reading);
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
    setValue(accepted.state === "ready" && modeOfText(text, accepted) === "link" ? accepted.url : text.trim());
    setSettled(true);
    setAttempted(false);
  }, []);

  const settle = useCallback(() => {
    setSettled(true);
    // A finished link is tidied in place; a search is left exactly as typed.
    setValue(current => {
      const finished = readJobLink(current);
      return finished.state === "ready" && modeOfText(current, finished) === "link" ? finished.url : current;
    });
  }, []);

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
        : attempted && !query ? copy.barErrorEmpty
        : null
      : linkError(copy, reading, settled);

  return {
    value,
    mode,
    link,
    query,
    error,
    hint: link && !link.specific ? copy.barCareersHint : null,
    inputRef,
    change,
    accept,
    settle,
    clear,
    submit,
  };
}

/** The address the bar's commit hands a ready link to: the request form, with the link filled in. */
export function requestFormHref(url: string): string {
  return `/ask?${new URLSearchParams({ jobUrl: url }).toString()}`;
}

/** The address the search opens for these words. */
export function searchHref(query: string): string {
  return `/explore?q=${encodeURIComponent(query)}`;
}
