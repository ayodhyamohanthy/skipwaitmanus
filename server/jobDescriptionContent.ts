import {
  JOB_DESCRIPTION_LIMITS as LIMITS, jobDescriptionBlockSchema, type JobDescriptionBlock,
} from "../shared/jobDescription";

type ContentFailure = "no_description" | "invalid_content" | "over_cap";
export type JobDescriptionContentResult =
  | { ok: true; blocks: JobDescriptionBlock[] }
  | { ok: false; reason: ContentFailure };
class ContentError extends Error {
  constructor(readonly reason: ContentFailure) { super(reason); }
}
const RAW_CAP = 1_000_000, TAG_CAP = 8_192, TOKEN_CAP = 16_384, DEPTH_CAP = 64;
const names = (value: string) => new Set(value.split(" "));
const VOID = names("area base br col embed hr img input link meta param source track wbr frame keygen");
const FORBIDDEN = names("script style iframe svg math template object embed img picture video audio source track canvas map area form input textarea select option optgroup button fieldset legend label datalist output meter progress keygen isindex applet frameset frame portal fencedframe noscript head title xmp noembed noframes plaintext base link meta param");
const RAW_TEXT = names("script style textarea title xmp noembed noframes noscript plaintext");
const BOUNDARY = names("p div section article main header footer blockquote pre address aside figure figcaption details summary table tbody thead tfoot tr td th dl dt dd hr br ul ol li h1 h2 h3 h4 h5 h6");
const MARKUP_NAMES = Array.from(BOUNDARY).concat(Array.from(FORBIDDEN), ["span", "b", "strong", "em", "i", "a", "code"]).join("|");
const KNOWN_MARKUP = new RegExp(`<\\/?(?:${MARKUP_NAMES})(?=[^a-z0-9:-]|$)|<!--|<!doctype\\b|<\\/[a-z][a-z0-9:-]*\\s*>`, "i");
const RAW_MARKUP = /<\/?[a-z][a-z0-9:-]*(?=[\s/>]|$)|<!--|<!doctype\b/i;
// Deliberately finite named vocabulary; unsupported names remain literal text.
const ENTITIES: Readonly<Record<string, string>> = {
  amp: "&", AMP: "&", lt: "<", LT: "<", gt: ">", GT: ">", quot: '"', QUOT: '"', apos: "'", nbsp: "\u00a0",
  ndash: "–", mdash: "—", lsquo: "‘", rsquo: "’", ldquo: "“", rdquo: "”", sbquo: "‚", bdquo: "„",
  laquo: "«", raquo: "»", lsaquo: "‹", rsaquo: "›", hellip: "…", bull: "•", middot: "·",
  copy: "©", reg: "®", trade: "™", euro: "€", pound: "£", yen: "¥", cent: "¢", sect: "§", para: "¶",
  ensp: "\u2002", emsp: "\u2003", thinsp: "\u2009", hairsp: "\u200a", shy: "\u00ad", zwj: "\u200d", zwnj: "\u200c",
  times: "×", divide: "÷", minus: "−", plusmn: "±", le: "≤", ge: "≥", ne: "≠", rarr: "→", larr: "←",
  eacute: "é", Eacute: "É", agrave: "à", Agrave: "À", aacute: "á", Aacute: "Á", auml: "ä", Auml: "Ä",
  ouml: "ö", Ouml: "Ö", uuml: "ü", Uuml: "Ü", ntilde: "ñ", Ntilde: "Ñ", ccedil: "ç", Ccedil: "Ç",
};
function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]{1,10}|#\d{1,10}|[a-z][a-z0-9]{1,31});/gi, (whole: string, name: string) => {
    if (!name.startsWith("#")) return Object.hasOwn(ENTITIES, name) ? ENTITIES[name] : whole;
    const hex = name[1]?.toLowerCase() === "x";
    const code = Number.parseInt(name.slice(hex ? 2 : 1), hex ? 16 : 10);
    return code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff) ? String.fromCodePoint(code) : whole;
  });
}

type Token = { text: string } | { name: string; closing: boolean; selfClosing: boolean };
/** Forward, bounded lexical extraction, not a browser DOM or a reusable HTML sanitizer. */
function* tokenize(html: string): Generator<Token, void, void> {
  let cursor = 0, count = 0;
  while (cursor < html.length) {
    if (++count > TOKEN_CAP) throw new ContentError("over_cap");
    if (html[cursor] !== "<") {
      const next = html.indexOf("<", cursor);
      const end = next === -1 ? html.length : next;
      yield { text: html.slice(cursor, end) }; cursor = end; continue;
    }
    if (html.startsWith("<!--", cursor)) {
      const end = html.indexOf("-->", cursor + 4);
      if (end === -1) throw new ContentError("invalid_content");
      cursor = end + 3; continue;
    }
    const declaration = /^<!doctype(?=[\s>])/i.test(html.slice(cursor, cursor + 11));
    let start = cursor + 1;
    const closing = html[start] === "/";
    if (closing) start += 1;
    if (!declaration && !/[a-z]/i.test(html[start] ?? "")) {
      if (closing || html[start] === "!" || html[start] === "?") throw new ContentError("invalid_content");
      yield { text: "<" }; cursor += 1; continue;
    }
    let position = declaration ? cursor + 9 : start;
    while (!declaration && /[a-z0-9:-]/i.test(html[position] ?? "")) {
      if (position - cursor >= TAG_CAP) throw new ContentError("over_cap");
      position += 1;
    }
    const name = html.slice(start, position).toLowerCase();
    if (!/[\s/>]/.test(html[position] ?? "")) throw new ContentError("invalid_content");
    let end = position, quote = "";
    for (; end < html.length; end += 1) {
      if (end - cursor >= TAG_CAP) throw new ContentError("over_cap");
      const char = html[end];
      if (quote) { if (char === quote) quote = ""; }
      else if (char === '"' || char === "'") quote = char;
      else if (char === "<") throw new ContentError("invalid_content");
      else if (char === ">") break;
    }
    if (end === html.length) throw new ContentError("invalid_content");
    const selfClosing = /\/\s*$/.test(html.slice(position, end));
    cursor = end + 1;
    if (declaration) continue;
    // HTML ignores a self-closing slash on these non-void elements. Never leak their following body.
    if (selfClosing && FORBIDDEN.has(name) && !VOID.has(name) && name !== "svg" && name !== "math") {
      throw new ContentError("invalid_content");
    }
    yield { name, closing, selfClosing };
    if (!closing && !selfClosing && RAW_TEXT.has(name)) {
      const close = new RegExp(`</${name}(?=[\\s/>])`, "gi");
      close.lastIndex = cursor;
      const match = close.exec(html);
      if (!match) throw new ContentError("invalid_content");
      cursor = match.index; // Raw-text bodies are never tokenized as visible markup.
    }
  }
}

interface Frame {
  name: string;
  list: { id: number; ordered: boolean } | null;
  level: 2 | 3 | 4 | null;
}
function complete(blocks: JobDescriptionBlock[]): JobDescriptionContentResult {
  if (!blocks.length) return { ok: false, reason: "no_description" };
  for (const block of blocks) {
    if (!jobDescriptionBlockSchema.safeParse(block).success) return { ok: false, reason: "invalid_content" };
  }
  return { ok: true, blocks };
}

/** Only text nodes leave this function; a later React renderer must keep them as text. */
export function parseJobDescriptionContent(
  input: string, format: "html" | "encoded_html" | "text" = "html",
): JobDescriptionContentResult {
  if (input.length > RAW_CAP) return { ok: false, reason: "over_cap" };
  if (/\u0000|[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/.test(input)) {
    return { ok: false, reason: "invalid_content" };
  }
  try {
    const blocks: JobDescriptionBlock[] = [];
    let total = 0, lastList = 0, sequence = 0, blockedDepth = 0;
    const stack: Frame[] = [];
    let chunks: string[] = [];
    const emit = (text: string) => {
      if (!text.trim()) return;
      total += text.length;
      if (total > LIMITS.maxTotalTextChars) throw new ContentError("over_cap");
      let list: Frame["list"] = null, level: Frame["level"] = null;
      for (let index = stack.length - 1; index >= 0; index -= 1) {
        const frame = stack[index];
        if (!list && frame.list) list = frame.list;
        if (!level && frame.level) level = frame.level;
      }
      if (text.length > (list ? LIMITS.maxListItemChars : LIMITS.maxBlockTextChars)) throw new ContentError("over_cap");
      const previous = blocks.at(-1);
      if (list && previous?.type === "list" && lastList === list.id) {
        if (previous.items.length >= LIMITS.maxListItems) throw new ContentError("over_cap");
        previous.items.push(text);
      } else {
        blocks.push(list ? { type: "list", ordered: list.ordered, items: [text] }
          : level ? { type: "heading", level, text } : { type: "paragraph", text });
      }
      lastList = list?.id ?? 0;
      if (blocks.length > LIMITS.maxBlocks) throw new ContentError("over_cap");
    };
    if (format === "text") {
      for (const text of input.split(/\r?\n[\t ]*\r?\n(?:[\t ]*\r?\n)*/)) emit(text.replace(/^[\t\r\n ]+|[\t\r\n ]+$/g, ""));
      return complete(blocks);
    }
    if (format === "encoded_html" && !RAW_MARKUP.test(input)) {
      let decoded = input;
      for (let layer = 0; layer < 2; layer += 1) {
        decoded = decodeEntities(decoded);
        if (KNOWN_MARKUP.test(decoded)) { input = decoded; break; }
      }
      // Match the final amp; marker without repeatedly rescanning whole encoding chains.
      if (!RAW_MARKUP.test(input) && /(?:&|amp;)(?:lt|#0*60|#x0*3c);[!/a-z]/i.test(decoded)) {
        throw new ContentError("invalid_content");
      }
    }
    const flush = () => {
      emit(chunks.join("").replace(/[\t\n\r\f ]+/g, " ").replace(/^ +| +$/g, ""));
      chunks = [];
    };
    for (const token of Array.from(tokenize(input))) {
      if ("text" in token) { if (!blockedDepth) chunks.push(decodeEntities(token.text)); continue; }
      const { name, closing, selfClosing } = token;
      if (blockedDepth) {
        if (closing) {
          if (stack.at(-1)?.name !== name) throw new ContentError("invalid_content");
          stack.pop();
          if (stack.length < blockedDepth) blockedDepth = 0;
        } else if (!selfClosing && !VOID.has(name)) stack.push({ name, list: null, level: null });
      } else if (FORBIDDEN.has(name)) {
        if (closing) throw new ContentError("invalid_content");
        if (!VOID.has(name) && !selfClosing) {
          flush(); stack.push({ name, list: null, level: null }); blockedDepth = stack.length;
        }
      } else {
        if (BOUNDARY.has(name)) flush();
        if (closing) {
          for (let index = stack.length - 1; index >= 0; index -= 1) {
            if (stack[index].name === name) { stack.splice(index); break; }
          }
        } else if (!VOID.has(name) && !selfClosing) {
          if ((name === "p" || name === "li") && stack.at(-1)?.name === name) stack.pop();
          const heading = /^h[1-6]$/.test(name) ? Number(name[1]) : 0;
          stack.push({ name, list: name === "ul" || name === "ol" ? { id: ++sequence, ordered: name === "ol" } : null,
            level: heading ? heading <= 2 ? 2 : heading === 3 ? 3 : 4 : null });
        }
      }
      if (stack.length > DEPTH_CAP) throw new ContentError("over_cap");
    }
    if (blockedDepth) throw new ContentError("invalid_content");
    flush();
    return complete(blocks);
  } catch (error) {
    if (error instanceof ContentError) return { ok: false, reason: error.reason };
    throw error;
  }
}
