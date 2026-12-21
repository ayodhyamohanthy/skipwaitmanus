import { ArrowRight, Check, ClipboardPaste, Link2, Search, X } from "lucide-react";
import { useId, useState, type ClipboardEvent, type DragEvent, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useCoarsePointer } from "@/hooks/useCoarsePointer";
import type { SmartBar as Bar } from "@/hooks/useSmartBar";
import { canReadClipboard, readClipboardText } from "@/lib/clipboard";
import { copy } from "@/lib/copy";
import { REQUEST_FORM_ACTION, REQUEST_FORM_LINK_FIELD } from "@/lib/skipwait";
import { cn } from "@/lib/utils";
import { BarFeedback } from "./BarFeedback";
import { ModeTabs } from "./ModeTabs";
import { PasteKeys } from "./PasteKeys";

const text = copy.bar;

/**
 * The one bar, and the page's one black commit. Paste a job link and it is a
 * referral request; type words and it is a Beta search. The glyph, the
 * placeholder and the commit follow what is in the field, so there is almost
 * nothing to read. `aside` sits at the end of the line under the bar.
 */
export function SmartBar({ bar, linkLabel, aside }: { bar: Bar; linkLabel: string | null; aside?: ReactNode }) {
  const inputId = useId();
  const feedbackId = useId();
  const touch = useCoarsePointer();
  const [notice, setNotice] = useState<string>("");
  const [dropTarget, setDropTarget] = useState<boolean>(false);

  const searching = bar.mode === "search";
  const ready = bar.link !== null;
  const invalid = bar.error !== null;
  const commit = searching ? text.commitSearch : text.commitLink;
  const Glyph = searching ? Search : ready ? Check : Link2;

  const pasteFromClipboard = async () => {
    setNotice("");
    const pasted = await readClipboardText();
    if (pasted) bar.accept(pasted);
    else setNotice(text.nothingToPaste);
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
    bar.accept(dropped.split(/\r?\n/).find((line) => line.trim() && !line.startsWith("#")) ?? dropped);
  };

  const adornment = bar.value ? (
    <Button type="button" variant="ghost" size="icon" aria-label={text.clearLabel} onClick={bar.clear} data-testid="bar-clear">
      <X aria-hidden="true" strokeWidth={1.75} />
    </Button>
  ) : searching ? null : touch ? (
    canReadClipboard() ? (
      <Button type="button" variant="ghost" size="icon" aria-label={text.pasteLabel} onClick={() => void pasteFromClipboard()} data-testid="bar-paste">
        <ClipboardPaste aria-hidden="true" strokeWidth={1.75} />
      </Button>
    ) : null
  ) : (
    <PasteKeys />
  );

  return (
    <div data-testid="smart-bar" data-mode={bar.mode} data-ready={ready ? "true" : undefined}>
      <ModeTabs mode={bar.mode} onSelect={bar.selectMode} />

      {/* Underneath it is a real GET form, so it reads as one to anything that is not a person. */}
      <form
        role={searching ? "search" : undefined}
        action={searching ? "/search" : REQUEST_FORM_ACTION}
        method="get"
        noValidate
        onSubmit={bar.submit}
        aria-label={commit}
        className="mt-2"
        data-testid="bar-form"
      >
        <label htmlFor={inputId} className="sr-only">
          {searching ? text.searchPlaceholder : text.linkTab}
        </label>
        <div
          onDragOver={onDragOver}
          onDragLeave={() => setDropTarget(false)}
          onDrop={onDrop}
          className={cn(
            "flex h-14 items-center rounded-g-tile border bg-g-surface pl-4 pr-1.5 transition-colors duration-g-hover ease-g-out has-[input:focus-visible]:shadow-g-focus gdesk:h-15",
            invalid ? "border-g-crimson" : dropTarget ? "border-g-ink" : "border-g-control-edge",
          )}
        >
          <Glyph aria-hidden="true" data-testid="bar-glyph" className={cn("size-5 shrink-0", ready ? "text-g-ink" : "text-g-ink-3")} strokeWidth={ready ? 2.25 : 1.75} />
          <Input
            ref={bar.inputRef}
            id={inputId}
            name={searching ? "q" : undefined}
            type="text"
            // A plain keyboard: the address keyboard on a phone has no space bar, and this field takes words too.
            inputMode="text"
            enterKeyHint={searching ? "search" : "go"}
            autoCapitalize="none"
            autoCorrect="off"
            autoComplete="off"
            spellCheck={false}
            placeholder={searching ? text.searchPlaceholder : text.linkPlaceholder}
            value={bar.value}
            aria-invalid={invalid ? "true" : undefined}
            aria-describedby={feedbackId}
            onChange={(event) => {
              setNotice("");
              bar.change(event.target.value);
            }}
            onPaste={onPaste}
            onBlur={bar.settle}
            data-testid="bar-input"
            className="g-focus-inner h-full flex-1 truncate border-0 bg-transparent px-3 text-sw-input gdesk:h-full"
          />
          {adornment}
          <Button
            type="submit"
            variant="default"
            size="lg"
            data-g-primary="true"
            aria-label={commit}
            data-testid="bar-commit"
            className="ml-1 size-11 shrink-0 px-0 text-g-body font-medium gdesk:h-12 gdesk:w-auto gdesk:min-w-44 gdesk:px-5"
          >
            <span className="hidden gdesk:inline">{commit}</span>
            <ArrowRight aria-hidden="true" className="gdesk:hidden" strokeWidth={2} />
          </Button>
        </div>
        {/* The tidy link the live request form receives. */}
        {searching ? null : <input type="hidden" name={REQUEST_FORM_LINK_FIELD} value={bar.link?.url ?? ""} />}
      </form>

      {/* One line of fixed height on a wide screen, so a message never moves the heading above it. */}
      <div className="mt-1.5 flex flex-col gdesk:min-h-11 gdesk:flex-row gdesk:items-center gdesk:justify-between gdesk:gap-x-5">
        <BarFeedback id={feedbackId} bar={bar} linkLabel={linkLabel} notice={notice} />
        {aside}
      </div>
    </div>
  );
}
