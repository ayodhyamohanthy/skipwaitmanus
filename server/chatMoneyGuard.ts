// D-490 B4-5: server-side wiring for the rule-based chat money-request check.
// The detector itself lives in shared/chatMoneyGuard.ts and never leaves the
// server: no AI, no network, no message text in logs or activity metadata.
import { CHAT_MONEY_GUARD_ENABLED, isChatMoneyRequest } from "../shared/chatMoneyGuard";

export type GuardedMessage = { body: string; isMine: boolean };

/** True when a sent message should be counted as a money request (switch on). */
export function isGuardedMoneyRequest(body: string): boolean {
  return CHAT_MONEY_GUARD_ENABLED && isChatMoneyRequest(body);
}

/**
 * Recipient-facing flag: only the other person's messages are checked, and only
 * while the switch is on. The flag is computed on read; the message text is
 * never stored again.
 */
export function flagMoneyRequestMessages<T extends GuardedMessage>(messages: readonly T[]): Array<T & { moneyRequest?: true }> {
  if (!CHAT_MONEY_GUARD_ENABLED) return messages.map(message => ({ ...message }));
  return messages.map(message => (!message.isMine && isChatMoneyRequest(message.body) ? { ...message, moneyRequest: true as const } : { ...message }));
}
