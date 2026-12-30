// D-490 B4. On since AUDIT-chat-money-guard-release (D-538); rollback is false.
// A match is a cue for a safety notice only; it never blocks a message.
export const CHAT_MONEY_GUARD_ENABLED = true;

// Recognise payment destinations before splitting sentences at punctuation.
// Ordinary email addresses, bank names and provider homepages don't count.
// No lookbehind anywhere in this file: iOS Safari before 16.4 throws "Invalid regular expression: invalid group
// specifier name" at module evaluation, which blanked the page for a Safari 15.4 visitor on /conversation/651
// (Sentry SKIPWAIT-WEBAPP-72). The preceding-character test the lookbehind made is now asked in the replacement, from
// the match offset, because a leading optional capture group silently ate the first character of every handle.
const checkout = /(?:https?:\/\/)?(?:www\.)?(?:paypal\.me|paypal\.com\/paypalme|rzp\.io|razorpay\.me|buy\.stripe\.com|paytm\.me|cash\.app|venmo\.com)\/[\w$-]/g;
const upiHandle = /[a-z0-9][\w.-]{1,63}@(?:upi|ybl|ibl|axl|paytm|okaxis|okicici|oksbi|okhdfcbank|sbi|icici|hdfcbank|axisbank)(?![\w-]|\.\w)/g;

/** The character before a match decides whether it is a destination of its own or part of a longer host, path or
 * address. The lookbehind that used to answer this is what Safari refuses, so the same question is asked here from the
 * match offset: same class, same answer, no lookbehind. A match at the start of the text has no preceding character and
 * is a destination. */
function precededBy(whole: string, offset: number, blocked: RegExp): boolean {
  const previous = offset > 0 ? whole[offset - 1] : "";
  return blocked.test(previous);
}

function currency(value: string): string {
  return /[1-9]/.test(value) ? " ~sum " : " zero ";
}

function normalize(text: string): string {
  return text
    .normalize("NFKC")
    .toLowerCase()
    .normalize("NFD")
    // Fold Latin accents while preserving Hindi vowel signs. Reserve ~ for markers.
    .replace(/[\u0300-\u036f\u200b-\u200d\ufeff'’]/g, "")
    .replace(/~/g, " ")
    .replace(/[०-९]/g, digit => String(digit.charCodeAt(0) - 0x966))
    .replace(checkout, (match: string, offset: number, whole: string) => (precededBy(whole, offset, /[\w./-]/) ? match : " ~link "))
    .replace(/\bupi:\/\/pay\?[^\s]{0,512}/g, " ~link ")
    .replace(upiHandle, (match: string, offset: number, whole: string) => (precededBy(whole, offset, /[\w.-]/) ? match : " ~upi "))
    .replace(/(\d)[.,](?=\d)/g, "$1")
    .replace(/[^\S\n]+/g, " ")
    .replace(/(?:\b(?:inr|usd|rs)\.?|(?:us|r)?\$|[₹€£]) ?\d{1,12}/g, currency)
    .replace(/\b\d{1,12} ?(?:inr|usd|rs|rupees?|dollars?|dolares?|reais|rupaye|rupe|रुपये|रुपए)(?![a-z\u0900-\u097f])/g, currency);
}

// A bare amount or payment service alone is ambiguous. Match short phrases
// with an action, a personal fee, or a specific destination for payment.
const requests = [
  /~(?:link|upi)\b/g,
  /\b(?:pay me|my (?:referral )?(?:fees?|commission)|my charges? (?:is |are )?~sum)\b/g,
  /\bi charge (?:~sum|\d{2,7}|for (?:a )?referrals?|(?:a )?(?:referral )?fee)\b/g,
  /\b(?:referral fee|processing fee|fee for (?:a )?referral) (?:is |of )?~sum\b/g,
  /\b(?:pay|send|transfer|wire|give|deposit) (?:me )?(?:(?:a|the|my|some) )?(?:~sum|cash|money|payment|(?:referral |processing )?fee)\b/g,
  /\b(?:pay|send|transfer|wire) (?:me )?\d{2,7}(?=$| (?:to|via|for|first|now|please)\b)/g,
  /\bpay (?:for (?:a |the )?referral|to get referred)\b/g,
  /\bmake (?:a |the )?(?:payment|bank transfer)\b/g,
  /\b(?:pay|send|transfer|wire) (?:it )?(?:(?:via|by|to|on|through|using) )?(?:my )?(?:upi|paypal|bank (?:account|transfer))\b/g,
  /\b(?:transfer|wire|deposit) (?:it )?to my account\b/g,
  /\b(?:share|send|give) (?:me )?your (?:bank (?:details|account(?: number)?)|upi id|paypal address)\b/g,
  /\b(?:my (?:upi id|bank details|bank account number|payment link)|payment link https?)\b/g,

  // Hindi and Hinglish commonly put the amount or object before the verb.
  /(?:^| )(?:~sum|\d{2,7}|paise|paisa|payment|fees?|upi) (?:mujhe )?(?:bhej(?:o|na|iye)?|de do|do|(?:pay |transfer )?kar(?:o|na|iye)?)(?= |$)/g,
  /(?:^| )(?:~sum|\d{2,7}|पैसे|पैसा|भुगतान|पेमेंट|फीस) (?:मुझे )?(?:भेज(?:ो|ें|ना|िए)?|दो|(?:ट्रांसफर )?कर(?:ो|ें|ना)?)(?= |$)/g,
  /(?:^| )(?:mujhe|upi (?:pe|par)|मुझे) (?:pay|payment|transfer|पेमेंट|भुगतान) (?:kar|karo|kijiye|करो|करें|कर)(?= |$)/g,
  /(?:^| )(?:meri fees?|मेरी फीस) ~sum\b/g,

  // Spanish and Portuguese, including attached pronouns and Pix.
  /\b(?:pagame|pagarme|me pague|pague me|mi tarifa|mi comision|minha taxa)\b/g,
  /\b(?:paga|pague|envia|enviame|envie|manda|mandame|mande|transfiere|transfiereme|transfira|faz|faca) (?:me )?(?:(?:un|um|la|una|uma|a) )?(?:~sum|dinero|dinheiro|tarifa|taxa|comision|pix)\b/g,
];

// Exceptions apply at the individual match. Another request in the same
// message still counts, even when it uses the same verb.
const negated = /\b(?:no|nao|never|not|dont|wont|cant|neither|ni|mat|nahi)(?: (?:need|have|ask|you|me|to|please|ever|send|pay|transfer|money|~sum|via|use|my|or|tienes|que|precisa)){0,6}$/;
const otherPayer = /\b(?:company|employer|job|role|position|they|we|i|he|she|empresa|puesto|vaga|cargo)(?: (?:will|can|would|should|could|must|may|to|does|usually)){0,2}$/;
const compensation = /^(?:(?:as |for )?(?:a |the |my |your )?(?:referral |annual |signing )?(?:bonus|salary|ctc|wages?|salario|bono|benefits)|per (?:year|month|hour)|a visit|a compliment|attention)\b/;

function hasRequest(clause: string): boolean {
  return requests.some(rule => {
    for (const match of Array.from(clause.matchAll(rule))) {
      const start = match.index;
      const end = start + match[0].length;
      const before = clause.slice(Math.max(0, start - 64), start).trim();
      const after = clause.slice(end, end + 48).trim();
      if (negated.test(before) || otherPayer.test(before)) continue;
      if (/\b(?:asked|told|wanted) me to$/.test(before)) continue;
      if (compensation.test(after) || /^(?:is )?(?:zero|free|0|nothing|nada)\b/.test(after)) continue;
      if (/(?:^| )(?:मत|नहीं)$/.test(before) || /^(?:nahi|nhi|मत|नहीं)(?: |$)/.test(after)) continue;
      return true;
    }
    return false;
  });
}

export function isChatMoneyRequest(text: string): boolean {
  return normalize(text)
    .split(/[.!?;,\n।]|\b(?:but|pero|mas|lekin)\b/)
    .some(part => hasRequest(part.replace(/[:\s-]+/g, " ").trim()));
}
