import { useEffect, useRef } from "react";

function isEditable(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return target.isContentEditable || target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement;
}

/**
 * LANDING-link-first (D-508): paste anywhere on the page. When a person pastes outside a field, the
 * text is offered to `onPaste`; returning true means it was taken. A paste into a field is left alone.
 */
export function useGlobalPaste(onPaste: (text: string) => boolean): void {
  const handler = useRef(onPaste);
  handler.current = onPaste;
  useEffect(() => {
    const listener = (event: ClipboardEvent) => {
      if (isEditable(event.target)) return;
      const text = event.clipboardData?.getData("text/plain") ?? "";
      if (text.trim() && handler.current(text)) event.preventDefault();
    };
    document.addEventListener("paste", listener);
    return () => document.removeEventListener("paste", listener);
  }, []);
}
