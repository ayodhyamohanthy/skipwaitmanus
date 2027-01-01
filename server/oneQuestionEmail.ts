/**
 * One-question email to signed-up users who have never asked for a referral.
 *
 * The words are frozen (approved 27 Dec 2026): one question, one reply route, no link,
 * no pixel, no utm, and a stop line. Do not edit the body without the owner's approval.
 *
 * Recipients are re-derived at send time from the database - never from a stored count.
 * The rule, in RECIPIENT_SQL below: a real user (role 'user', not suspended), with an
 * email address, not on a skipwait.me address (the domain or any subdomain), and with
 * zero referral requests ever.
 *
 * Every send is recorded (address, provider request id, outcome) so the run is auditable
 * after the fact. The next day's DMARC aggregate report is the delivery proof: rua points
 * at ayodhya@skipwait.me and the report shows these messages with disposition none.
 */
import { isUndeliverableRecipient, type TransactionalEmailInput, type TransactionalEmailResult } from "./emailDelivery";

export const ONE_QUESTION_SUBJECT = "What did you come to skipwait.me to do?";

export const ONE_QUESTION_BODY = `Hi,

You made a skipwait.me account, and you haven't asked anyone for a referral yet. I'd like to know why - not to sell you anything, just to know what to fix.

One question: what were you trying to do when you signed up, and where did it stop?

A sentence is enough. Reply to this email and it comes to me directly.

Ayodhya, skipwait.me

If you'd rather not hear from me again, reply with "stop" and that is the end of it.`;

/**
 * The list, re-derived at send time. Kept as a string so a reviewer reads exactly what runs.
 * `referralRequests.jobSeekerId` is the asker; a user with no row there has never asked.
 */
export const RECIPIENT_SQL = `SELECT u.id AS id, u.email AS email
FROM users u
WHERE u.email IS NOT NULL
  AND u.email <> ''
  AND u.role = 'user'
  AND u.suspended = 0
  AND LOWER(SUBSTRING_INDEX(u.email, '@', -1)) <> 'skipwait.me'
  AND LOWER(SUBSTRING_INDEX(u.email, '@', -1)) NOT LIKE '%.skipwait.me'
  AND NOT EXISTS (SELECT 1 FROM referralRequests r WHERE r.jobSeekerId = u.id)
ORDER BY u.id`;

export type Recipient = { id: number; email: string };

export type SendOutcome = {
  userId: number;
  email: string;
  status: "sent" | "skipped_stopped" | "skipped_undeliverable" | "failed";
  requestId?: string;
  providerStatus?: number;
};

export type RunSummary = {
  rule: string;
  /** How many rows the SQL returned before any per-address skipping. */
  derived: number;
  sent: number;
  skipped: number;
  failed: number;
  outcomes: SendOutcome[];
};

export type RunDependencies = {
  /** Runs RECIPIENT_SQL and returns rows. */
  query: (sql: string) => Promise<Recipient[]>;
  send: (input: TransactionalEmailInput) => Promise<TransactionalEmailResult>;
  /** Addresses that have replied "stop", or whose address could not be verified. Case-insensitive. */
  stopped?: Iterable<string>;
  /** Records one outcome. Called once per recipient, in order. */
  record?: (outcome: SendOutcome) => void | Promise<void>;
  /** True: derive the list and record nothing but the derivation. Sends nothing. */
  dryRun?: boolean;
};

const normalize = (address: string) => address.trim().toLowerCase();

/** Derived list minus the addresses that must never receive it. */
export function planRecipients(recipients: Recipient[], stopped: Iterable<string> = []): { sendable: Recipient[]; skipped: SendOutcome[] } {
  const blocked = new Set(Array.from(stopped, normalize));
  const seen = new Set<string>();
  const sendable: Recipient[] = [];
  const skipped: SendOutcome[] = [];
  for (const recipient of recipients) {
    const email = normalize(recipient.email);
    if (!email || blocked.has(email) || isUndeliverableRecipient(email)) {
      skipped.push({ userId: recipient.id, email, status: blocked.has(email) ? "skipped_stopped" : "skipped_undeliverable" });
      continue;
    }
    // One email per address: two accounts on one inbox must not get two copies.
    if (seen.has(email)) {
      skipped.push({ userId: recipient.id, email, status: "skipped_undeliverable" });
      continue;
    }
    seen.add(email);
    sendable.push({ id: recipient.id, email });
  }
  return { sendable, skipped };
}

export async function runOneQuestionEmail(dependencies: RunDependencies): Promise<RunSummary> {
  const rows = await dependencies.query(RECIPIENT_SQL);
  const { sendable, skipped } = planRecipients(rows, dependencies.stopped ?? []);

  if (dependencies.dryRun) {
    return {
      rule: "external users, role user, not suspended, zero referral requests",
      derived: rows.length,
      sent: 0,
      skipped: skipped.length,
      failed: 0,
      outcomes: skipped,
    };
  }

  const outcomes: SendOutcome[] = [...skipped];
  for (const outcome of skipped) await dependencies.record?.(outcome);

  for (const recipient of sendable) {
    const result = await dependencies.send({
      to: recipient.email,
      subject: ONE_QUESTION_SUBJECT,
      text: ONE_QUESTION_BODY,
    });
    const outcome: SendOutcome = result.sent
      ? { userId: recipient.id, email: recipient.email, status: "sent", ...(result.requestId ? { requestId: result.requestId } : {}) }
      : {
          userId: recipient.id,
          email: recipient.email,
          status: "failed",
          ...(result.providerStatus === undefined ? {} : { providerStatus: result.providerStatus }),
        };
    outcomes.push(outcome);
    await dependencies.record?.(outcome);
  }

  return {
    rule: "external users, role user, not suspended, zero referral requests",
    derived: rows.length,
    sent: outcomes.filter(o => o.status === "sent").length,
    skipped: outcomes.filter(o => o.status.startsWith("skipped")).length,
    failed: outcomes.filter(o => o.status === "failed").length,
    outcomes,
  };
}
