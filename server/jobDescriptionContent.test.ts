import { describe, expect, it } from "vitest";
import { JOB_DESCRIPTION_LIMITS, jobDescriptionBlockSchema } from "../shared/jobDescription";
import { parseJobDescriptionContent } from "./jobDescriptionContent";

const paragraph = (text: string) => ({ type: "paragraph", text });
const success = (blocks: object[]) => ({ ok: true, blocks });
const refusal = (reason: string) => ({ ok: false, reason });
const encode = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

describe("safe job description content (SEARCH-full-description)", () => {
  it("keeps multilingual wording, combining marks, NBSP and emoji", () => {
    const text = "Café e\u0301 · 日本語 · العربية · हिन्दी · 👩🏽‍💻\u00a0team";
    expect(parseJobDescriptionContent(text)).toEqual(success([paragraph(text)]));
  });

  it("preserves inline word joins and emits headings, paragraphs and both list orders", () => {
    expect(parseJobDescriptionContent('<h1>Our <em>role</em></h1><p>Build <b>C++</b> tools.<br>Ship <i>well</i>.</p><ul><li>Design</li><li>Test</li></ul><ol><li>Apply</li><li>Meet</li></ol>'))
      .toEqual(success([
        { type: "heading", level: 2, text: "Our role" }, paragraph("Build C++ tools."), paragraph("Ship well."),
        { type: "list", ordered: false, items: ["Design", "Test"] },
        { type: "list", ordered: true, items: ["Apply", "Meet"] },
      ]));
    expect(parseJobDescriptionContent('<p>Type<strong>Script</strong>, <span>not</span> rewritten.</p>'))
      .toEqual(success([paragraph("TypeScript, not rewritten.")]));
  });

  it.each([[1, 2], [2, 2], [3, 3], [4, 4], [5, 4], [6, 4]])("normalizes h%i to level %i", (source, level) => {
    expect(parseJobDescriptionContent(`<h${source}>Duties</h${source}>`))
      .toEqual(success([{ type: "heading", level, text: "Duties" }]));
  });

  it("flattens nested list runs without dropping or duplicating parent tails", () => {
    expect(parseJobDescriptionContent('<ul><li>Parent <b>lead</b><ol><li>Child one<ul><li>Deep</li></ul>Child tail</li><li>Child two</li></ol>Parent tail</li><li>Sibling</li></ul><p>After</p>'))
      .toEqual(success([
        { type: "list", ordered: false, items: ["Parent lead"] },
        { type: "list", ordered: true, items: ["Child one"] },
        { type: "list", ordered: false, items: ["Deep"] },
        { type: "list", ordered: true, items: ["Child tail", "Child two"] },
        { type: "list", ordered: false, items: ["Parent tail", "Sibling"] }, paragraph("After"),
      ]));
  });

  it("keeps text in benign unknown containers and implied paragraph/list endings", () => {
    expect(parseJobDescriptionContent('<job-copy><section>First</section><custom-inline>Other <b>words</b></custom-inline></job-copy>'))
      .toEqual(success([paragraph("First"), paragraph("Other words")]));
    expect(parseJobDescriptionContent('<p>First<p>Second<ul><li>One<li>Two</ul>'))
      .toEqual(success([paragraph("First"), paragraph("Second"), { type: "list", ordered: false, items: ["One", "Two"] }]));
  });

  it("tokenizes tags before decoding text, preserving generic types and comparisons", () => {
    expect(parseJobDescriptionContent('<p>C++ &lt;T&gt; &amp; x &lt; 3</p>'))
      .toEqual(success([paragraph("C++ <T> & x < 3")]));
    expect(parseJobDescriptionContent('<p>&amp;lt;T&amp;gt; x < 3 && y > 2</p>'))
      .toEqual(success([paragraph("&lt;T&gt; x < 3 && y > 2")]));
  });

  it.each([1, 2])("unwraps %i complete Greenhouse encoding layers without turning escaped types into tags", layers => {
    const html = '<h2>AI &amp; People</h2><p>C++ &lt;T&gt; &amp; x &lt; 3</p>';
    const input = layers === 1 ? encode(html) : encode(encode(html));
    expect(parseJobDescriptionContent(input, "encoded_html")).toEqual(success([
      { type: "heading", level: 2, text: "AI & People" }, paragraph("C++ <T> & x < 3"),
    ]));
  });

  it("stops unwrapping as soon as real tags exist and refuses a third markup layer", () => {
    expect(parseJobDescriptionContent('<p>&lt;T&gt; &amp;lt;U&amp;gt;</p>', "encoded_html"))
      .toEqual(success([paragraph("<T> &lt;U&gt;")]));
    expect(parseJobDescriptionContent(encode(encode(encode('<p>Text</p>'))), "encoded_html"))
      .toEqual(refusal("invalid_content"));
  });

  it("keeps unwrapped generic text literal and handles long entity-only inputs within the same bounds", () => {
    expect(parseJobDescriptionContent('Use &lt;T&gt; &amp; comparisons', "encoded_html"))
      .toEqual(success([paragraph("Use <T> & comparisons")]));
    expect(parseJobDescriptionContent('&amp;amp;amp;'.repeat(8_000), "encoded_html"))
      .toEqual(refusal("over_cap"));
    expect(parseJobDescriptionContent(encode('<job-copy>Visible</job-copy>'), "encoded_html"))
      .toEqual(success([paragraph("Visible")]));
  });

  it.each(["select", "textarea", "button", "option", "fieldset", "datalist", "noscript"])(
    "does not expose encoded forbidden-only %s content", tag => {
      expect(parseJobDescriptionContent(encode(`<${tag}>Hidden</${tag}>`), "encoded_html"))
        .toEqual(refusal("no_description"));
    },
  );

  it.each(['<script', '<script!>secret', '<svg', '<template>secret'])(
    "refuses encoded incomplete forbidden markup %s", html => {
      expect(parseJobDescriptionContent(encode(html), "encoded_html")).toEqual(refusal("invalid_content"));
    },
  );

  it("preserves literal markup, entities and interior line breaks in plain text paragraphs", () => {
    expect(parseJobDescriptionContent('<script>literal</script> &amp; <T>\nline\r\n\r\n日本語\n\nLast', "text"))
      .toEqual(success([paragraph('<script>literal</script> &amp; <T>\nline'), paragraph("日本語"), paragraph("Last")]));
  });

  it("decodes typographic, case-sensitive accented and non-BMP numeric entities once", () => {
    expect(parseJobDescriptionContent('<p>&ldquo;Caf&eacute;&rdquo;&nbsp;&mdash; &Eacute; &#x1F680; &#128512; &copy; &euro;</p>'))
      .toEqual(success([paragraph('“Café”\u00a0— É 🚀 😀 © €')]));
  });

  it("keeps unsupported and invalid entities literal without making invalid surrogate pairs", () => {
    const text = "&#0; &#xD800; &#xDFFF; &#1114112; &#x110000; &#999999999999999999999; &unlisted; &#xZZ;";
    expect(parseJobDescriptionContent(`<p>${text}</p>`)).toEqual(success([paragraph(text)]));
  });

  it("drops attributes and links while keeping anchor text and quoted angle brackets out of text", () => {
    expect(parseJobDescriptionContent('<P title="x > y < z" onclick="evil()">Read <a href="javascript:evil()" data-x=">">our <b>guide</b></a>.</P>'))
      .toEqual(success([paragraph("Read our guide.")]));
    expect(parseJobDescriptionContent('<p title=\'x > y\'>Join<!-- <script>hidden</script> --> us</p>'))
      .toEqual(success([paragraph("Join us")]));
  });

  it.each([
    "script", "style", "iframe", "svg", "math", "template", "object", "video", "audio", "picture", "canvas",
    "form", "textarea", "select", "option", "optgroup", "button", "fieldset", "legend", "label", "datalist",
    "output", "meter", "progress", "applet", "frameset", "noscript", "head", "title", "xmp", "noembed", "noframes",
  ])("removes the entire %s subtree", tag => {
    expect(parseJobDescriptionContent(`<p>Before</p><${tag} data-secret="hidden"><b>Do not show</b> &lt;T&gt;</${tag}><p>After</p>`))
      .toEqual(success([paragraph("Before"), paragraph("After")]));
    expect(parseJobDescriptionContent(`<${tag}>Do not show</${tag}>`)).toEqual(refusal("no_description"));
  });

  it.each(["img", "input", "source", "track", "embed", "area", "base", "link", "meta", "frame", "wbr"])(
    "removes void %s elements and their attributes", tag => {
      expect(parseJobDescriptionContent(`<p>Before<${tag} src="hidden" alt="hidden"/> after</p>`))
        .toEqual(success([paragraph("Before after")]));
    },
  );

  it("does not let mismatched closes escape a forbidden subtree", () => {
    expect(parseJobDescriptionContent('<p>Before</p><svg><div>secret</svg>still secret</div><p>After</p>'))
      .toEqual(refusal("invalid_content"));
    expect(parseJobDescriptionContent('<object><object>secret</object>still secret</object><p>Visible</p>'))
      .toEqual(success([paragraph("Visible")]));
  });

  it.each([
    '<script', '<SCRIPT src="x', '<script/>not a safe self-close', '<style>secret', '<iframe src="x">secret',
    '<svg><p>secret', '<template>secret', '<scr<script>ipt>secret', '<script!>secret', '<p title="unfinished>',
    '<!-- unfinished <p>secret', '<![CDATA[secret]]>', '<p>safe</p><!broken', '<p>safe</p></script>',
  ])("refuses malformed or incomplete content %s without partial success", input => {
    expect(parseJobDescriptionContent(input)).toEqual(refusal("invalid_content"));
  });

  it("skips complete declarations and raw-text script contents with comparison operators", () => {
    expect(parseJobDescriptionContent('<!DOCTYPE html><script>if (x<y && a>b) { "<p>not text</p>"; }</script><p>Safe</p>'))
      .toEqual(success([paragraph("Safe")]));
  });

  it.each(["", " \n\t", "&nbsp;", "<!-- hidden -->", '<p> </p><ul><li> </li></ul>', '<img src="x"/><input/>'])(
    "returns no_description for no renderable content %j", input => {
      expect(parseJobDescriptionContent(input)).toEqual(refusal("no_description"));
    },
  );

  it.each(["\u0000", "\ud800", "\udfff"])("refuses invalid raw Unicode %j", input => {
    expect(parseJobDescriptionContent(input)).toEqual(refusal("invalid_content"));
  });

  it.each(["html", "encoded_html", "text"] as const)("enforces paragraph text bounds in %s without truncation", format => {
    const exact = "x".repeat(JOB_DESCRIPTION_LIMITS.maxBlockTextChars);
    const wrap = (text: string) => format === "text" ? text : format === "html" ? `<p>${text}</p>` : encode(`<p>${text}</p>`);
    expect(parseJobDescriptionContent(wrap(exact), format)).toEqual(success([paragraph(exact)]));
    expect(parseJobDescriptionContent(wrap(`${exact}x`), format)).toEqual(refusal("over_cap"));
  });

  it("bounds headings and list-item text at exactly the shared limits", () => {
    const heading = "h".repeat(JOB_DESCRIPTION_LIMITS.maxBlockTextChars);
    const item = "i".repeat(JOB_DESCRIPTION_LIMITS.maxListItemChars);
    expect(parseJobDescriptionContent(`<h3>${heading}</h3><ul><li>${item}</li></ul>`)).toEqual(success([
      { type: "heading", level: 3, text: heading }, { type: "list", ordered: false, items: [item] },
    ]));
    expect(parseJobDescriptionContent(`<h3>${heading}h</h3>`)).toEqual(refusal("over_cap"));
    expect(parseJobDescriptionContent(`<ul><li>${item}i</li></ul>`)).toEqual(refusal("over_cap"));
  });

  it("bounds block and list-item counts without a partial success", () => {
    const blocks = Array.from({ length: JOB_DESCRIPTION_LIMITS.maxBlocks }, () => paragraph("Item"));
    expect(parseJobDescriptionContent('<p>Item</p>'.repeat(256))).toEqual(success(blocks));
    expect(parseJobDescriptionContent('<p>Item</p>'.repeat(257))).toEqual(refusal("over_cap"));
    expect(parseJobDescriptionContent('<ul>' + '<li>Item</li>'.repeat(128) + '</ul>'))
      .toEqual(success([{ type: "list", ordered: false, items: Array.from({ length: 128 }, () => "Item") }]));
    expect(parseJobDescriptionContent('<ul>' + '<li>Item</li>'.repeat(129) + '</ul>')).toEqual(refusal("over_cap"));
  });

  it("counts every emitted heading, paragraph and list item toward the aggregate cap", () => {
    const input = `<h2>${"h".repeat(16_000)}</h2><p>${"p".repeat(16_000)}</p><ul>${`<li>${"i".repeat(8_000)}</li>`.repeat(8)}</ul>`;
    const result = parseJobDescriptionContent(`${input}<p>${"p".repeat(4_000)}</p>`);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.blocks).toHaveLength(4);
      expect(result.blocks.every(block => jobDescriptionBlockSchema.safeParse(block).success)).toBe(true);
      expect(result.blocks[3]).toEqual(paragraph("p".repeat(4_000)));
    }
    expect(parseJobDescriptionContent(`${input}<p>${"p".repeat(4_001)}</p>`)).toEqual(refusal("over_cap"));
  });

  it("bounds raw input, token size, token count and nesting before claiming success", () => {
    expect(parseJobDescriptionContent(" ".repeat(1_000_000))).toEqual(refusal("no_description"));
    expect(parseJobDescriptionContent(" ".repeat(1_000_001))).toEqual(refusal("over_cap"));
    const prefix = '<span title="';
    const suffix = '">';
    const tag = prefix + "x".repeat(8_192 - prefix.length - suffix.length) + suffix;
    expect(parseJobDescriptionContent(`${tag}Safe</span>`)).toEqual(success([paragraph("Safe")]));
    expect(parseJobDescriptionContent(`${prefix}x${tag.slice(prefix.length)}Safe</span>`)).toEqual(refusal("over_cap"));
    expect(parseJobDescriptionContent('<span></span>'.repeat(8_193))).toEqual(refusal("over_cap"));
    expect(parseJobDescriptionContent('<div>'.repeat(64) + 'Safe' + '</div>'.repeat(64)))
      .toEqual(success([paragraph("Safe")]));
    expect(parseJobDescriptionContent('<div>'.repeat(65) + 'Safe' + '</div>'.repeat(65))).toEqual(refusal("over_cap"));
  });
});
