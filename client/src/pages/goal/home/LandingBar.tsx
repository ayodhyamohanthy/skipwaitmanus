import { useEffect, useId, useState, type ClipboardEvent, type DragEvent, type ReactNode } from "react";
import { ArrowRight, Check, CircleAlert, ClipboardPaste, Command, Link2, Search, X } from "lucide-react";
import { JOB_LINK_INPUT_MAX } from "@/lib/jobLink/readJobLink";
import { useLandingContent } from "@/lib/landingLocale";
import { GoalLanguageLinks } from "@/components/goal/GoalLanguageLinks";
import type { LandingBar as Bar } from "./useLandingBar";

// The same input stays mounted when the destination changes. Its accessible
// name is stable and the button names the action for the current value.
function canReadClipboard(): boolean {
  return typeof navigator !== "undefined" && typeof navigator.clipboard?.readText === "function";
}

async function readClipboardText(): Promise<string> {
  try {
    return (await navigator.clipboard.readText()).trim();
  } catch {
    // Refused or unsupported: the field still takes a paste the usual way.
    return "";
  }
}

/** True on a touch screen, where there is no paste key to hint at and a Paste button helps. Decided after mount. */
function useCoarsePointer(): boolean {
  const [coarse, setCoarse] = useState(false);
  useEffect(() => {
    const query = window.matchMedia?.("(pointer: coarse)");
    if (!query) return undefined;
    const sync = () => setCoarse(query.matches);
    sync();
    query.addEventListener?.("change", sync);
    return () => query.removeEventListener?.("change", sync);
  }, []);
  return coarse;
}

/** A wordless hint for people with a keyboard: paste works. Hidden from screen readers; the field has its label. */
function PasteKeys() {
  const [apple, setApple] = useState(false);
  useEffect(() => { setApple(/Mac|iPhone|iPad/.test(navigator.userAgent)); }, []);
  return (
    <span aria-hidden="true" className="sw-bar-keys" data-testid="landing-bar-keys">
      <kbd>{apple ? <Command width={13} height={13} strokeWidth={1.75} focusable="false" /> : "Ctrl"}</kbd>
      <kbd>V</kbd>
    </span>
  );
}

export function LandingBar({ bar, linkLabel, aside }: { bar: Bar; linkLabel: string | null; aside?: ReactNode }) {
  const { global: copy } = useLandingContent();
  const feedbackId = useId();
  const touch = useCoarsePointer();
  const [notice, setNotice] = useState("");
  const [dropTarget, setDropTarget] = useState(false);

  const searching = bar.mode === "search";
  const ready = bar.link !== null;
  const invalid = bar.error !== null;
  const commit = searching ? copy.seekerSubmit : copy.barCommitLink;
  const Glyph = searching ? Search : ready ? Check : Link2;

  const pasteFromClipboard = async () => {
    setNotice("");
    const pasted = await readClipboardText();
    if (pasted) bar.accept(pasted);
    else setNotice(copy.barNothingToPaste);
    bar.inputRef.current?.focus();
  };

  // A paste that replaces the whole field arrives whole, so it is read as finished text at once.
  const onPaste = (event: ClipboardEvent<HTMLInputElement>) => {
    const pasted = event.clipboardData.getData("text/plain");
    const field = event.currentTarget;
    const replacesAll = field.selectionStart === 0 && field.selectionEnd === field.value.length;
    if (!pasted.trim() || !replacesAll) return;
    event.preventDefault();
    setNotice("");
    bar.accept(pasted);
  };

  // A link dragged from the address bar or another page. Anything else (a file, an image) is not ours to take.
  const carriesText = (event: DragEvent<HTMLDivElement>) => event.dataTransfer.types.includes("text/uri-list") || event.dataTransfer.types.includes("text/plain");
  const onDragOver = (event: DragEvent<HTMLDivElement>) => {
    if (!carriesText(event)) return;
    event.preventDefault();
    setDropTarget(true);
  };
  const onDrop = (event: DragEvent<HTMLDivElement>) => {
    setDropTarget(false);
    if (!carriesText(event)) return;
    event.preventDefault();
    const dropped = event.dataTransfer.getData("text/uri-list") || event.dataTransfer.getData("text/plain");
    if (!dropped.trim()) return;
    setNotice("");
    // A uri-list may hold comment lines; the first real line is the link.
    bar.accept(dropped.split(/\r?\n/).find(line => line.trim() && !line.startsWith("#")) ?? dropped);
  };

  const adornment = bar.value ? (
    <button type="button" className="sw-bar-icon" aria-label={copy.barClearLabel} onClick={() => { setNotice(""); bar.clear(); }} data-testid="landing-bar-clear">
      <X width={18} height={18} strokeWidth={1.75} aria-hidden="true" focusable="false" />
    </button>
  ) : touch ? (
    canReadClipboard() ? (
      <button type="button" className="sw-bar-icon" aria-label={copy.barPasteLabel} onClick={() => void pasteFromClipboard()} data-testid="landing-bar-paste">
        <ClipboardPaste width={18} height={18} strokeWidth={1.75} aria-hidden="true" focusable="false" />
      </button>
    ) : null
  ) : (
    <PasteKeys />
  );

  return (
    <div className="sw-bar" data-testid="landing-bar" data-mode={bar.mode} data-ready={ready ? "true" : undefined}>
      {/* LANDING-explain-above-field (owner, 2 Jan 2027): the one sentence that says what the product does sits
          above the field, in the owner's own words, so the page explains itself before the visitor reads on. */}
      <p className="sw-bar-lead" data-testid="landing-bar-lead">{copy.barLead}</p>
      <form className="sw-search-form" role={searching ? "search" : undefined} aria-label={commit} action={searching ? "/explore" : "/ask"} method="get" noValidate onSubmit={bar.submit} data-testid="goal-next-step">
        <label className="sw-sr" htmlFor="landing-bar-input">{copy.barPlaceholder}</label>
        <div className="sw-search-bar" data-invalid={invalid ? "true" : undefined} data-drop={dropTarget ? "true" : undefined} onDragOver={onDragOver} onDragLeave={() => setDropTarget(false)} onDrop={onDrop}>
          <Glyph className="sw-bar-glyph" width={20} height={20} strokeWidth={ready ? 2.25 : 1.75} aria-hidden="true" focusable="false" data-testid="landing-bar-glyph" />
          <input
            ref={bar.inputRef}
            className="sw-search-input"
            id="landing-bar-input"
            data-sw-bar-input=""
            data-testid="landing-bar-input"
            name={searching ? "q" : "jobUrl"}
            type="text"
            // A plain keyboard: the address keyboard on a phone has no space bar, and this field takes words too.
            inputMode="text"
            enterKeyHint={searching ? "search" : "go"}
            autoCapitalize="none"
            autoCorrect="off"
            autoComplete="off"
            spellCheck={false}
            maxLength={JOB_LINK_INPUT_MAX}
            placeholder={copy.barPlaceholder}
            value={bar.value}
            aria-invalid={invalid ? "true" : undefined}
            aria-describedby={feedbackId}
            onChange={event => { setNotice(""); bar.change(event.target.value); }}
            onPaste={onPaste}
            onBlur={bar.settle}
          />
          {adornment}
          <button className="sw-primary" type="submit" data-g-primary="true" aria-label={commit} data-link-label={copy.barCommitLink} data-testid="landing-bar-commit">
            <span className="sw-primary-text">{commit}</span>
            <ArrowRight className="sw-primary-arrow" width={20} height={20} strokeWidth={2} aria-hidden="true" focusable="false" />
          </button>
        </div>
      </form>
      <div className="sw-action-helper">
        <div id={feedbackId} className="sw-bar-feedback" aria-live="polite" data-testid="landing-bar-feedback">
          {bar.error ? (
            <p className="sw-bar-line sw-bar-error" data-testid="landing-bar-error">
              <CircleAlert width={16} height={16} strokeWidth={1.75} aria-hidden="true" focusable="false" />
              <span>{bar.error}</span>
            </p>
          ) : notice ? (
            <p className="sw-bar-line" data-testid="landing-bar-notice">{notice}</p>
          ) : bar.hint ? (
            <p className="sw-bar-line" data-testid="landing-bar-hint">{bar.hint}</p>
          ) : bar.link ? (
            // A link that reads fine says nothing here: the heading shows it. Screen readers still hear it.
            <p className="sw-sr" data-testid="landing-bar-link-ready">{linkLabel ? copy.barLinkReadyFor.replace("{company}", linkLabel) : copy.barLinkReady}</p>
          ) : null}
        </div>
        {aside}
      </div>
      {/* The account door's own sentence, on the line under it: which step needs an account, and what the
          visitor sees once they have one. Full width, so the field's error and hint lines keep their room. */}
      <p className="sw-account-note" data-testid="landing-account-note">{copy.createAccountNote}</p>
      {/* I18N-language-control (D-1300, issue 5837): the landing's route-aware language links, from the same
          hreflang cluster the head declares; each is a plain link to a page that exists in that language. */}
      <GoalLanguageLinks className="mt-2" />
    </div>
  );
}
