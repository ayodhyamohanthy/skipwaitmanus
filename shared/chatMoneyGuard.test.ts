// SAFARI-lookbehind (30 Dec 2026): the guard's three regexes used lookbehind, which iOS Safari before 16.4 rejects at
// construction, so the PreAcceptQuestionPanel chunk threw on /conversation/:id. They are rewritten without it. These
// tests pin the two things the rewrite could have broken: a destination embedded in a longer URL must still be
// ignored, and grouping separators inside a number must still be removed exactly as before.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { isChatMoneyRequest } from "./chatMoneyGuard";

const SOURCE = readFileSync(new URL("./chatMoneyGuard.ts", import.meta.url), "utf8");

describe("no lookbehind anywhere in the guard", () => {
  it("carries no lookbehind assertion, which Safari before 16.4 refuses at construction", () => {
    expect(SOURCE).not.toMatch(/\(\?<[=!]/);
    // The rewrite's own shape: the preceding-character test lives in the replacement, from the match offset.
    expect(SOURCE).toContain("precededBy(whole, offset");
    expect(SOURCE).toContain("offset > 0 ? whole[offset - 1]");
  });
});

describe("checkout destinations", () => {
  const cases: Array<[string, boolean, string]> = [
    ["send it to paypal.me/john92", true, "a bare destination is a destination"],
    ["pay me at https://www.paypal.me/john92", true, "with scheme and www"],
    ["settle on rzp.io/l/abc123", true, "razorpay short link"],
    ["you can use https://evil.example/paypal.me/john92", false, "inside another domain: the preceding / is a word-ish character, so it is part of that URL"],
    ["notpaypal.me/john92", false, "no boundary before it: the preceding letter is part of a different host"],
    ["www.paypal.com/paypalme/john92", true, "the paypalme path form"],
    ["the provider's homepage is paypal.com", false, "a homepage without a destination path is not a destination"],
  ];
  for (const [text, expected, why] of cases) it(`${expected ? "flags" : "ignores"} ${JSON.stringify(text)} - ${why}`, () => {
    expect(isChatMoneyRequest(text)).toBe(expected);
  });
});

describe("UPI handles", () => {
  const cases: Array<[string, boolean, string]> = [
    ["transfer to john@okhdfcbank", true, "a handle on a bank suffix"],
    ["send it to 9876543210@ybl", true, "a phone-number handle"],
    ["write to me at bob@upi.example.com", false, "an ordinary email whose domain merely starts with a suffix"],
    ["my address is john@example.com", false, "an ordinary email"],
  ];
  for (const [text, expected, why] of cases) it(`${expected ? "flags" : "ignores"} ${JSON.stringify(text)} - ${why}`, () => {
    expect(isChatMoneyRequest(text)).toBe(expected);
  });
});

describe("digit grouping is unchanged by the lookahead rewrite", () => {
  // (?<=\d)[.,](?=\d) became (\d)[.,](?=\d) with "$1": the separator still goes, the digit stays. These pairs differ
  // only in their separators, so a rewrite that dropped or duplicated a digit would split them.
  const pairs: Array<[string, string]> = [
    ["pay me 1,234.56", "pay me 1234.56"],
    ["pay me 1,00,000", "pay me 100000"],
    ["send me ₹1,00,000", "send me ₹100000"],
    ["transfer 12,345 to me", "transfer 12345 to me"],
    ["pay me 1.234,56", "pay me 123456"],
  ];
  for (const [grouped, plain] of pairs) it(`treats ${JSON.stringify(grouped)} exactly as ${JSON.stringify(plain)}`, () => {
    expect(isChatMoneyRequest(grouped)).toBe(isChatMoneyRequest(plain));
  });

  it("keeps a decimal amount a request, so the separators were not left in place", () => {
    expect(isChatMoneyRequest("pay me 1,234.56")).toBe(true);
  });
});

describe("identical to the lookbehind version it replaces", () => {
  // The three rules the patch rewrote, kept here verbatim as the reference. Node accepts lookbehind, Safari does not,
  // so this compares the two on real values rather than trusting the rewrite. A difference is a behaviour change and
  // fails here.
  const oldCheckout = /(?<![\w./-])(?:https?:\/\/)?(?:www\.)?(?:paypal\.me|paypal\.com\/paypalme|rzp\.io|razorpay\.me|buy\.stripe\.com|paytm\.me|cash\.app|venmo\.com)\/[\w$-]/g;
  const oldUpi = /(?<![\w.-])[a-z0-9][\w.-]{1,63}@(?:upi|ybl|ibl|axl|paytm|okaxis|okicici|oksbi|okhdfcbank|sbi|icici|hdfcbank|axisbank)(?![\w-]|\.\w)/g;
  const oldDigit = /(?<=\d)[.,](?=\d)/g;
  const reference = (text: string) => text.toLowerCase().replace(oldCheckout, " ~link ").replace(oldUpi, " ~upi ").replace(oldDigit, "");

  const newCheckout = /(?:https?:\/\/)?(?:www\.)?(?:paypal\.me|paypal\.com\/paypalme|rzp\.io|razorpay\.me|buy\.stripe\.com|paytm\.me|cash\.app|venmo\.com)\/[\w$-]/g;
  const newUpi = /[a-z0-9][\w.-]{1,63}@(?:upi|ybl|ibl|axl|paytm|okaxis|okicici|oksbi|okhdfcbank|sbi|icici|hdfcbank|axisbank)(?![\w-]|\.\w)/g;
  const preceded = (whole: string, offset: number, blocked: RegExp) => blocked.test(offset > 0 ? whole[offset - 1] : "");
  const rewritten = (text: string) => text.toLowerCase()
    .replace(newCheckout, (match: string, offset: number, whole: string) => (preceded(whole, offset, /[\w./-]/) ? match : " ~link "))
    .replace(newUpi, (match: string, offset: number, whole: string) => (preceded(whole, offset, /[\w.-]/) ? match : " ~upi "))
    .replace(/(\d)[.,](?=\d)/g, "$1");

  const corpus = [
    "paypal.me/john92", "send it to paypal.me/john92", "https://paypal.me/john92", "http://www.paypal.me/a",
    "https://evil.example/paypal.me/john92", "notpaypal.me/john92", "paypal.com/paypalme/john92",
    "buy.stripe.com/abc", "rzp.io/l/abc123", "razorpay.me/@acme", "paytm.me/xyz", "cash.app/$abc", "venmo.com/u/abc",
    "someone@paypal.me/x", "the homepage is paypal.com", "transfer to john@okhdfcbank", "9876543210@ybl",
    "a@ybl", "ab@ybl", "bob@upi.example.com", "john@example.com", "mail john@oksbi now", "xjohn@oksbi",
    "john@okhdfcbank.com", "upi://pay?pa=john@okhdfcbank&am=100",
    "pay me 1,234.56", "pay me 1,00,000", "₹1,00,000", "12,34,567.89", "1.234,56", "no separators 123456", "emi 1,234",
  ];

  for (const text of corpus) it(`rewrites ${JSON.stringify(text)} exactly as the lookbehind rule did`, () => {
    expect(rewritten(text)).toBe(reference(text));
  });

  it("still marks the two destinations the rewrite could have stopped catching", () => {
    // The delivered patch folded the preceding character into an optional group, which ate the first character of any
    // handle longer than two, so a phone-number UPI id stopped being a destination at all. These are the cases that
    // caught it.
    expect(rewritten("transfer to john@okhdfcbank")).toContain("~upi");
    expect(rewritten("send it to 9876543210@ybl")).toContain("~upi");
    expect(rewritten("send it to paypal.me/john92")).toContain("~link");
    expect(rewritten("you can use https://evil.example/paypal.me/john92")).not.toContain("~link");
  });
});
