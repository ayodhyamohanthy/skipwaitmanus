import { Command } from "lucide-react";
import type { ReactNode } from "react";

// <kbd> is monospace by default; the page has one typeface.
const KEYCAP = "inline-grid h-6 min-w-6 place-items-center rounded-g-keycap border border-g-control-edge px-1.5 font-g-sans text-g-meta text-g-ink-2";

const onAppleKeyboard = () => /Mac|iPhone|iPad/.test(navigator.userAgent);

function Keycap({ children }: { children: ReactNode }) {
  return <kbd className={KEYCAP}>{children}</kbd>;
}

/**
 * A wordless hint for people with a keyboard: paste works, here and anywhere
 * on the page. A hint only, hidden from screen readers; the field has its label.
 */
export function PasteKeys() {
  return (
    // Not in a narrow window: there the field needs the room for its own words.
    <span aria-hidden="true" className="mr-1.5 flex shrink-0 items-center gap-1 max-gdesk:hidden" data-testid="paste-keys">
      <Keycap>{onAppleKeyboard() ? <Command className="size-3.5" strokeWidth={1.75} /> : "Ctrl"}</Keycap>
      <Keycap>V</Keycap>
    </span>
  );
}
