const RAW_TITLE_LIMIT = 4_096;
const DISPLAY_TITLE_LIMIT = 180;

/** Slice UTF-16 without introducing a trailing half of a surrogate pair. */
function boundedTitle(value: string, limit: number): string {
  const bounded = value.slice(0, limit);
  const last = bounded.charCodeAt(bounded.length - 1);
  return last >= 0xD800 && last <= 0xDBFF ? bounded.slice(0, -1) : bounded;
}

/** Server-owned display metadata only; never a classifier, routing or billing input. */
export function normalizeReferralRoleTitle(value: string | null | undefined): string | null {
  if (!value) return null;
  const raw = boundedTitle(value, RAW_TITLE_LIMIT);
  // A forward-only scan also handles repeated '<' and unfinished markup without rescanning suffixes.
  let text = "";
  let inTag = false;
  let quote: string | null = null;
  for (let index = 0; index < raw.length; index += 1) {
    const character = raw[index];
    if (inTag) {
      if (quote) {
        if (character === quote) quote = null;
      } else if (character === '"' || character === "'") {
        quote = character;
      } else if (character === ">") {
        inTag = false;
        text += " ";
      }
    } else if (character === "<") {
      text += " ";
      inTag = true;
    } else if (character === ">") {
      text += " ";
    } else {
      text += character;
    }
  }
  // Preserve whitespace until collapse, and ZWNJ/ZWJ for international text and joined emoji.
  const clean = text
    .replace(/[\u0000-\u0008\u000E-\u001F\u007F-\u009F\u00AD\u061C\u200B\u200E\u200F\u202A-\u202E\u2060-\u206F\uFEFF]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  return boundedTitle(clean, DISPLAY_TITLE_LIMIT).trim() || null;
}
