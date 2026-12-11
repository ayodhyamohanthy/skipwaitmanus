// The clipboard is read once, on the tap that asks for it, and handed straight
// to the field. It is never stored or sent from here.

export function canReadClipboard(): boolean {
  return typeof navigator !== "undefined" && window.isSecureContext && typeof navigator.clipboard?.readText === "function";
}

/** The clipboard's text, or "" when it is empty, unreadable or the person said no. */
export async function readClipboardText(): Promise<string> {
  try {
    return (await navigator.clipboard.readText()).trim();
  } catch {
    return "";
  }
}

/** Puts `text` on the clipboard and says whether it worked, trying the older way where the new one is refused. */
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // Framed pages and older browsers can refuse the clipboard API; a selected field still copies.
  }
  const field = document.createElement("textarea");
  field.value = text;
  field.setAttribute("readonly", "");
  field.setAttribute("aria-hidden", "true");
  field.style.position = "fixed";
  field.style.opacity = "0";
  document.body.appendChild(field);
  field.select();
  try {
    return document.execCommand("copy");
  } catch {
    return false;
  } finally {
    field.remove();
  }
}
