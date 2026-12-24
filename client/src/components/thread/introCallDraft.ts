// VOUCH-ui (D-572 §3.5): the optional 15-minute intro call is only a message
// template. This helper reads the browser's own time zone and locale to build
// the editable draft, and the button fills the existing message box; nothing
// is ever sent until the person presses Send. No calendar, video, storage,
// route or notification is involved.
import { createElement, useId, type ReactElement } from "react";
import { INTRO_CALL_BUTTON_LABEL, INTRO_CALL_BUTTON_NOTE, suggestIntroCallDraft, type IntroCallDraft } from "@shared/vouchEvidence";

function browserTimeZone(): string {
  try { return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC"; } catch { return "UTC"; }
}

function browserLocale(): string {
  try { return (typeof navigator !== "undefined" && navigator.language) || "en-US"; } catch { return "en-US"; }
}

/** The draft for the sender's own browser time zone and locale; deterministic when both are passed. */
export function browserIntroCallDraft(now: Date = new Date(), timeZone: string = browserTimeZone(), locale: string = browserLocale()): IntroCallDraft {
  return suggestIntroCallDraft(now, locale, timeZone);
}

/** Secondary button that only ever hands an editable draft to the message box. */
export function IntroCallDraftButton({ onFill, className = "" }: { onFill: (draft: IntroCallDraft) => void; className?: string }): ReactElement {
  const noteId = useId();
  return createElement(
    "div",
    { className },
    createElement(
      "button",
      {
        type: "button",
        "aria-describedby": noteId,
        onClick: () => onFill(browserIntroCallDraft()),
        className: "inline-flex min-h-11 items-center rounded-g-control border border-g-control-edge px-3 text-g-label text-g-ink transition-colors duration-(--g-dur-hover) ease-g-out hover:bg-g-surface-hover focus-visible:shadow-g-focus",
      },
      INTRO_CALL_BUTTON_LABEL,
    ),
    createElement("p", { id: noteId, className: "mt-1 text-g-meta text-g-ink-3" }, INTRO_CALL_BUTTON_NOTE),
  );
}
