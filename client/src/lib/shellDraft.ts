// SHELL-by-state (owner ruling, 27 Dec 2026, relayed by main): the frame follows sign-in state, so signing in
// swaps the public frame for the app frame and React remounts the page body. Without this, a person who types a
// job link on /ask or a search on /explore and then signs in loses what they typed - a regression the frame swap
// introduced. This keeps that in-progress input in sessionStorage for the life of the tab, validated on read
// because browser storage is an untrusted boundary, and cleared when the page no longer needs it.
const PREFIX = "skipwait-shell-draft:";
const MAX_TEXT = 2048;

type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">;

function store(): Store | null {
  if (typeof window === "undefined") return null;
  try { return window.sessionStorage; } catch { return null; }
}

const bounded = (value: unknown): string => (typeof value === "string" ? value.slice(0, MAX_TEXT) : "");

// `readonly` because WhyMeReasons (shared/whyMe) is a readonly tuple and the draft is written straight from
// composer state; nothing mutates a draft's reasons in place.
export type AskShellDraft = { url: string; reasons: readonly [string, string, string] };
export type ExploreShellDraft = { query: string };

function read<T>(key: string, parse: (raw: unknown) => T | null): T | null {
  const s = store();
  if (!s) return null;
  try {
    const raw = s.getItem(PREFIX + key);
    return raw ? parse(JSON.parse(raw)) : null;
  } catch {
    return null;
  }
}

function write(key: string, value: unknown): void {
  const s = store();
  if (!s) return;
  try { s.setItem(PREFIX + key, JSON.stringify(value)); } catch { /* a full or blocked store just means no draft */ }
}

export function clearShellDraft(key: "ask" | "explore"): void {
  const s = store();
  if (!s) return;
  try { s.removeItem(PREFIX + key); } catch { /* nothing to clear */ }
}

export function readAskShellDraft(): AskShellDraft | null {
  return read("ask", raw => {
    if (!raw || typeof raw !== "object") return null;
    const value = raw as { url?: unknown; reasons?: unknown };
    const reasons = Array.isArray(value.reasons) ? value.reasons.slice(0, 3).map(bounded) : [];
    const draft: AskShellDraft = {
      url: bounded(value.url),
      reasons: [reasons[0] ?? "", reasons[1] ?? "", reasons[2] ?? ""],
    };
    return draft.url.trim() || draft.reasons.some(reason => reason.trim()) ? draft : null;
  });
}

export function writeAskShellDraft(draft: AskShellDraft): void {
  write("ask", { url: bounded(draft.url), reasons: draft.reasons.map(bounded) });
}

export function readExploreShellDraft(): ExploreShellDraft | null {
  return read("explore", raw => {
    if (!raw || typeof raw !== "object") return null;
    const query = bounded((raw as { query?: unknown }).query);
    return query.trim() ? { query } : null;
  });
}

export function writeExploreShellDraft(draft: ExploreShellDraft): void {
  write("explore", { query: bounded(draft.query) });
}
