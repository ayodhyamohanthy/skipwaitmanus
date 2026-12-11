import { useEffect, useId, useState, type ClipboardEvent, type DragEvent, type KeyboardEvent, type ReactNode } from "react";
import { ArrowRight, Check, CircleAlert, ClipboardPaste, Command, Link2, Search, X } from "lucide-react";
import { JOB_LINK_INPUT_MAX } from "@/lib/jobLink/readJobLink";
import { useLandingContent } from "@/lib/landingLocale";
import type { BarMode, LandingBar as Bar } from "./useLandingBar";

/**
 * LANDING-link-first (D-508 (1)): the homepage's one bar and its one black commit. It opens on
 * Job link ("Paste job link" -> "Request a referral", a handover to /ask?jobUrl=); Search is the
 * second tab, tagged BETA, and only while it is chosen shows the one Beta line. The glyph, the
 * placeholder and the commit follow what is in the field.
 *
 * Underneath it is a real GET form in both modes, so the prerendered page works before the bundle
 * loads and reads as a form to anything that is not a person (BUG-1989, D-443). Nothing is sent
 * from here. `aside` sits at the end of the line under the bar.
 */

const MODES: readonly BarMode[] = ["link", "search"];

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

function ModeTabs({ mode, onSelect }: { mode: BarMode; onSelect: (mode: BarMode) => void }) {
  const { global: copy } = useLandingContent();
  // A radio group: the arrow keys move the choice, and Tab reaches only the chosen one.
  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    const step = event.key === "ArrowRight" || event.key === "ArrowDown" ? 1 : event.key === "ArrowLeft" || event.key === "ArrowUp" ? -1 : 0;
    if (!step) return;
    event.preventDefault();
    const next = MODES[(MODES.indexOf(mode) + step + MODES.length) % MODES.length] ?? mode;
    onSelect(next);
    const group = event.currentTarget.parentElement;
    window.requestAnimationFrame(() => group?.querySelector<HTMLButtonElement>(`[data-sw-bar-tab="${next}"]`)?.focus());
  };
  return (
    <div className="sw-bar-tabs" role="radiogroup" aria-label={copy.barModeLabel} data-testid="landing-bar-tabs">
      {MODES.map(value => (
        <button key={value} type="button" role="radio" aria-checked={mode === value} tabIndex={mode === value ? 0 : -1} className="sw-bar-tab" data-sw-bar-tab={value} data-testid={`landing-bar-tab-${value}`} onClick={() => onSelect(value)} onKeyDown={onKeyDown}>
          {value === "link" ? copy.barLinkTab : <>{copy.barSearchTab} <span className="sw-bar-beta">{copy.barBeta}</span></>}
        </button>
      ))}
    </div>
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
  ) : searching ? null : touch ? (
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
      <ModeTabs mode={bar.mode} onSelect={next => { setNotice(""); bar.selectMode(next); }} />
      <form className="sw-search-form" role={searching ? "search" : undefined} aria-label={commit} action={searching ? "/explore" : "/ask"} method="get" noValidate onSubmit={bar.submit} data-testid="goal-next-step">
        <label className="sw-sr" htmlFor="landing-bar-input">{searching ? copy.barSearchPlaceholder : copy.barLinkTab}</label>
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
            placeholder={searching ? copy.barSearchPlaceholder : copy.barLinkPlaceholder}
            value={bar.value}
            aria-invalid={invalid ? "true" : undefined}
            aria-describedby={feedbackId}
            onChange={event => { setNotice(""); bar.change(event.target.value); }}
            onPaste={onPaste}
            onBlur={bar.settle}
          />
          {adornment}
          <button className="sw-primary" type="submit" data-g-primary="true" aria-label={commit} data-testid="landing-bar-commit">
            <span className="sw-primary-text">{commit}</span>
            <ArrowRight className="sw-primary-arrow" width={20} height={20} strokeWidth={2} aria-hidden="true" focusable="false" />
          </button>
        </div>
      </form>
      <div className="sw-action-helper">
        <div id={feedbackId} className="sw-bar-feedback" aria-live="polite" data-testid="landing-bar-feedback">
          {bar.error ? (
            <>
              <p className="sw-bar-line sw-bar-error" data-testid="landing-bar-error">
                <CircleAlert width={16} height={16} strokeWidth={1.75} aria-hidden="true" focusable="false" />
                <span>{bar.error}</span>
              </p>
              {bar.canSearchInstead ? (
                <button type="button" className="sw-bar-link" onClick={bar.searchInstead} data-testid="landing-bar-search-instead">{copy.barSearchInstead}</button>
              ) : null}
            </>
          ) : notice ? (
            <p className="sw-bar-line" data-testid="landing-bar-notice">{notice}</p>
          ) : searching ? (
            <p className="sw-bar-line" data-testid="landing-bar-beta-note">{copy.barBetaNote}</p>
          ) : bar.hint ? (
            <p className="sw-bar-line" data-testid="landing-bar-hint">{bar.hint}</p>
          ) : bar.link ? (
            // A link that reads fine says nothing here: the heading shows it. Screen readers still hear it.
            <p className="sw-sr" data-testid="landing-bar-link-ready">{linkLabel ? copy.barLinkReadyFor.replace("{company}", linkLabel) : copy.barLinkReady}</p>
          ) : null}
        </div>
        {aside}
      </div>
    </div>
  );
}
