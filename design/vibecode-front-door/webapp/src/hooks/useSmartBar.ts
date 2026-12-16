import { useCallback, useMemo, useRef, useState, type FormEvent, type RefObject } from "react";
import { copy } from "@/lib/copy";
import { isDeliberateLink, readJobLink, type JobLinkReading, type ReadyJobLink } from "@/lib/jobLink/readJobLink";
import { openRequestForm } from "@/lib/skipwait";
import { SEARCH_QUERY_MAX } from "./useJobSearch";

/** The bar does one of two things: take a job link to the request form, or search (Beta). */
export type BarMode = "link" | "search";

/**
 * "opened": the live request form opened in a new tab with the link in it.
 * "blocked": the browser refused the new tab, so the person opens it themselves.
 */
export type BarPhase = "compose" | "opened" | "blocked";

export interface SmartBar {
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
  phase: BarPhase;
  inputRef: RefObject<HTMLInputElement>;
  /** Typing in the field. */
  change(value: string): void;
  /** Text that arrived whole: a paste, a drop, a link handed in from another page. */
  accept(text: string): void;
  /** The field lost focus. */
  settle(): void;
  /** The person picked a mode themselves. */
  selectMode(mode: BarMode): void;
  searchInstead(): void;
  /** A link whose request form another page already tried to open: show it with what happened. */
  resume(link: string, opened: boolean): void;
  clear(): void;
  submit(event: FormEvent<HTMLFormElement>): void;
}

export interface SmartBarOptions {
  initialMode?: BarMode;
  initialValue?: string;
  onSearch(query: string): void;
  /**
   * Given by a page that leaves links to the front door: a whole link that
   * arrives (or null, for "I want to paste one") is handed to it instead.
   */
  onLink?(url: string | null): void;
}

const STARTING_AN_ADDRESS = /^(?:h|ht|htt|http|https|w|ww|www)$/i;
/** A scheme, a leading "//" or "www.", or a dot before the first slash ("stripe.com/jobs"). */
const LOOKS_LIKE_AN_ADDRESS = /^(?:[a-z][a-z0-9+.-]*:|\/\/|www\.)|^[^\s/]*\.[^\s/]*\//i;

/**
 * What the text itself says it is, or null when it could be either. A pasted
 * posting is a link; "product designer" and "ui/ux" are a search; "stripe.com"
 * alone could be both, so the person's own choice of mode decides.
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

function linkError(reading: JobLinkReading, settled: boolean, attempted: boolean): string | null {
  const errors = copy.bar.errors;
  switch (reading.state) {
    case "ready":
      return null;
    case "empty":
      return attempted ? errors.empty : null;
    // While someone is still typing, half an address is not a mistake yet.
    case "not-a-link":
      return settled ? errors.incomplete : null;
    case "refused":
      return reading.reason === "short-link" ? errors.shortLink : reading.reason === "own-site" ? errors.ownSite : errors.unusable;
  }
}

/**
 * The one bar's state. What is in the field decides what the bar does: a link
 * is read from its address at once (nothing is requested, so a site that
 * blocks reading cannot break it), and plain words are a Beta search. The
 * commit opens the live request form with the tidy link; nothing is sent here.
 */
export function useSmartBar(options: SmartBarOptions): SmartBar {
  const [value, setValue] = useState<string>(options.initialValue ?? "");
  // The mode the person last chose; it applies whenever the text does not decide.
  const [chosen, setChosen] = useState<BarMode>(options.initialMode ?? "link");
  // True once the text is "finished": pasted, dropped, blurred or submitted.
  const [settled, setSettled] = useState<boolean>(false);
  const [attempted, setAttempted] = useState<boolean>(false);
  const [phase, setPhase] = useState<BarPhase>("compose");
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
    setPhase("compose");
  }, []);

  const accept = useCallback((text: string) => {
    const accepted = readJobLink(text);
    if (accepted.state === "ready" && handlers.current.onLink) {
      handlers.current.onLink(accepted.url);
      return;
    }
    // A link lifted out of pasted text goes back into the field as the tidy link.
    if (accepted.state === "ready") {
      setValue(accepted.url);
      setChosen("link");
    } else {
      setValue(text.trim());
    }
    setSettled(true);
    setAttempted(false);
    setPhase("compose");
  }, []);

  const settle = useCallback(() => {
    setSettled(true);
    // A finished link is tidied in place; a search is left exactly as typed.
    setValue((current) => {
      const finished = readJobLink(current);
      const asLink = (modeOfText(current, finished) ?? chosenRef.current) === "link";
      return finished.state === "ready" && asLink ? finished.url : current;
    });
  }, []);

  const selectMode = useCallback(
    (next: BarMode) => {
      if (next !== mode) {
        if (next === "link" && handlers.current.onLink) {
          handlers.current.onLink(null);
          return;
        }
        // Words do not belong in the link field, nor a link in the search: that mode starts clean.
        if (modeOfText(value, reading) !== null) setValue("");
        setChosen(next);
        setSettled(false);
        setAttempted(false);
        setPhase("compose");
      }
      inputRef.current?.focus();
    },
    [mode, value, reading],
  );

  const searchInstead = useCallback(() => {
    const words = value.trim().slice(0, SEARCH_QUERY_MAX);
    if (words) handlers.current.onSearch(words);
  }, [value]);

  const resume = useCallback((text: string, opened: boolean) => {
    const resumed = readJobLink(text);
    if (resumed.state !== "ready") return;
    setValue(resumed.url);
    setChosen("link");
    setSettled(true);
    setAttempted(false);
    setPhase(opened ? "opened" : "blocked");
  }, []);

  const clear = useCallback(() => {
    setValue("");
    setSettled(false);
    setAttempted(false);
    setPhase("compose");
    inputRef.current?.focus();
  }, []);

  const submit = useCallback(
    (event: FormEvent<HTMLFormElement>) => {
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
        // We open the tab ourselves, because only then can the page know whether it opened.
        setPhase(openRequestForm(link.url) ? "opened" : "blocked");
        return;
      }
      setSettled(true);
      setAttempted(true);
      inputRef.current?.focus();
    },
    [mode, query, link],
  );

  const errors = copy.bar.errors;
  const error =
    mode === "search"
      ? query.length > SEARCH_QUERY_MAX ? errors.searchTooLong
        : attempted && !query ? errors.searchEmpty
        : null
      : linkError(reading, settled, attempted);

  return {
    value,
    mode,
    link,
    query,
    error,
    hint: link && !link.specific ? copy.bar.careersHint : null,
    canSearchInstead: mode === "link" && reading.state === "not-a-link" && settled,
    phase,
    inputRef,
    change,
    accept,
    settle,
    selectMode,
    searchInstead,
    resume,
    clear,
    submit,
  };
}
