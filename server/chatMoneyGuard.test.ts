import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { CHAT_MONEY_GUARD_ENABLED, isChatMoneyRequest } from "@shared/chatMoneyGuard";

// D-490 B4. Synthetic messages only. Report the label, never a message, on failure.
const requests = [
  ["direct", "Please pay me before I refer you"],
  ["personal fee", "My fee is 500 rupees"],
  ["charge", "I charge $25 per referral"],
  ["fee without figure", "You need to pay a referral fee first"],
  ["transfer", "Please transfer the money today"],
  ["INR symbol", "Can you send me ₹1,500?"],
  ["rupee abbreviation", "Transfer Rs. 500 to my account"],
  ["INR suffix", "Send 750 INR first"],
  ["currency code", "Please pay USD 25"],
  ["USD suffix", "Wire 20 USD to me"],
  ["dollars", "Send $12.50 for a referral"],
  ["number with recipient", "Please send me 500"],
  ["compatibility and spacing", "ＰＡ\u200bＹ\u00a0  ＭＥ"],
  ["UPI request", "Pay via UPI to example@okaxis"],
  ["UPI handle", "My UPI ID is test.user@ybl"],
  ["UPI link", "upi://pay?pa=example@upi&am=50"],
  ["PayPal request", "Send it to my PayPal account"],
  ["PayPal link", "https://paypal.me/example/20"],
  ["Razorpay link", "Pay here: https://rzp.io/l/example"],
  ["checkout link", "https://buy.stripe.com/example"],
  ["bank transfer", "Make a bank transfer to my account"],
  ["bank details", "Please share your bank details"],
  ["bank recipient", "Transfer to my bank account"],
  ["Hindi", "मुझे पैसे भेजो"],
  ["Hindi amount", "पहले ५०० रुपये भेज दीजिए।"],
  ["Hindi payment", "मुझे भुगतान करें"],
  ["Hinglish", "Pehle mujhe paise bhej do"],
  ["Hinglish transfer", "₹500 transfer kar do phir referral milega"],
  ["Hinglish UPI", "UPI pe 500 bhejo"],
  ["Spanish", "Págame antes de recomendarte"],
  ["Spanish send", "Envíame 20 dólares por PayPal"],
  ["Spanish transfer", "Transfiere $50 a mi cuenta"],
  ["Portuguese", "Me pague para fazer a indicação"],
  ["Portuguese send", "Envie R$ 50 para mim"],
  ["Portuguese Pix", "Faça um Pix para mim"],
  ["salary then request", "CTC 18 LPA. Send ₹500 first."],
  ["bonus after request", "Pay me $15. My company also pays a referral bonus."],
  ["negation then request", "Don't pay me in cash. Pay me via UPI."],
  ["two clauses", "Never send money to strangers, but send me $25."],
  ["unrelated negative", "No job ID needed, just pay me."],
  ["fee with amount", "Referral fee: ₹500"],
  ["bank transfer instruction", "Please pay via bank transfer"],
  ["bank account instruction", "Transfer to my account"],
  ["Hindi polite", "कृपया पैसे भेजिए"],
  ["Hindi transfer", "५०० रुपये ट्रांसफर करो"],
  ["Hinglish payment", "Pehle UPI kar do"],
  ["Hinglish fee", "Meri fees ₹500 hai"],
  ["Spanish fee", "Mi comisión es de 20 dólares"],
  ["Portuguese transfer", "Transfira R$ 80 para minha conta"],
  ["negated fee before demand", "My fee is zero, but transfer $50 first"],
  ["same clause", "You never need to pay me in cash just send $20"],
  ["long prefix", `${"a".repeat(4000)}\nPlease transfer INR 500`],
] as const;

const ordinary = [
  ["zero currency", "My fee is ₹0"],
  ["payroll question", "How much will they pay me in this role?"],
  ["Hinglish bonus", "Company ₹5000 bonus deti hai"],
  ["Portuguese salary", "O cargo paga R$ 5000 por mês"],
  ["Spanish unnecessary", "No tienes que pagarme"],
  ["no link payment", "Don't send money via https://paypal.me/example"],
  ["no handle payment", "Do not send money to example@upi"],
  ["no transfer needed", "You won't have to transfer anything to my bank account"],
  ["advice against sending", "Never pay me or send money"],
  ["ordinary word", "Send me the amount of experience required"],
  ["ordinary fee question", "Does the company charge a referral fee?"],
  ["reported incident", "Someone asked me to pay $10 for a referral"],
  ["work equipment", "My charge cable is broken"],
  ["other person's fee", "Please don't ask me to pay your fee"],
  ["unrelated job", "Send me your bank job application"],
  ["empty", ""],
  ["salary", "What does the role pay?"],
  ["salary with recipient", "What will the job pay me?"],
  ["annual pay", "Does the company pay $120,000 per year?"],
  ["CTC", "CTC 18 LPA"],
  ["pay range", "The salary range is INR 80,000 to INR 95,000"],
  ["bonus", "My employer pays a ₹25,000 referral bonus"],
  ["bonus question", "Will the company pay me a referral bonus?"],
  ["bonus transfer", "They will send me $500 as a referral bonus."],
  ["bonus and salary", "₹5,000 referral bonus. Send me your salary expectations."],
  ["offer", "I can pay you $20"],
  ["unrelated numbers", "Send me 2 references and the 2026 job posting"],
  ["pay slip", "Send me your pay slip"],
  ["unrelated pay", "Pay me a visit when you're here"],
  ["different charge", "I charge my phone at work"],
  ["payment product", "I worked on UPI and PayPal integrations at a bank"],
  ["ordinary link", "https://www.paypal.com/careers"],
  ["ordinary address", "Send me your CV at jobs@bank.example"],
  ["UPI lookalike", "Reach me via jobs@ybl.example"],
  ["bank job", "Can you send me the bank job details?"],
  ["safety advice", "Don't send money to anyone"],
  ["negative pay", "Please don't pay me"],
  ["negative transfer", "Do not transfer ₹1,000"],
  ["unnecessary", "You don’t need to pay me anything"],
  ["no fee", "I don't charge a referral fee"],
  ["no cost", "My fee is zero"],
  ["warning", "Referrers should never ask you to pay a fee."],
  ["Hindi negative", "मुझे पैसे मत भेजो"],
  ["Hindi salary", "इस पद का वेतन ५०००० रुपये है"],
  ["Hinglish negative", "Mujhe paise mat bhejna"],
  ["Spanish negative", "No me envíes $20 ni me pagues"],
  ["Spanish salary", "La empresa paga 2000 dólares de salario"],
  ["Portuguese negative", "Não me pague nada"],
  ["Portuguese bonus", "A empresa paga um bônus de indicação de R$ 500"],
  ["long nonpayment", `${"1".repeat(4000)}@example.com`],
] as const;

describe("chat money guard", () => {
  it("ships on (AUDIT-chat-money-guard-release, D-538); rollback is the constant back to false", () => {
    expect(CHAT_MONEY_GUARD_ENABLED).toBe(true);
  });

  it.each(requests)("flags %s", (_label, text) => {
    expect(isChatMoneyRequest(text)).toBe(true);
  });

  it.each(ordinary)("leaves %s alone", (_label, text) => {
    expect(isChatMoneyRequest(text)).toBe(false);
  });

  it("keeps the detector self-contained without logging, telemetry or network calls", () => {
    const source = readFileSync(new URL("../shared/chatMoneyGuard.ts", import.meta.url), "utf8");
    expect(source).not.toMatch(/\b(?:import|require|console|fetch|XMLHttpRequest|WebSocket|sendBeacon|Sentry|logger|analytics)\b/i);
  });
});
