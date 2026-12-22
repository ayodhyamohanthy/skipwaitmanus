// REFER-endorsement-draft (D-480, packet docs/plans/FIRSTVISIT-fixes.md §2d (2)): after accepting, the
// referrer edits and copies a short endorsement note built from the seeker's own reasons and résumé.
// Deterministic template only: no AI wording until OPS-ai-model-on lands, no invented fact, no employer
// endorsement (D-323) and no new private field or read. It consumes only the accepted referral packet.
import { referralPacketSchema, type ReferralPacketData } from "./referralPacket";

/** The edited note stays one short form answer. */
export const ENDORSEMENT_DRAFT_MAX = 1200;

type PacketField = ReferralPacketData["fields"][number]["key"];

function field(packet: ReferralPacketData, key: PacketField): string | undefined {
  return packet.fields.find(item => item.key === key)?.value;
}

/**
 * The deterministic draft the referrer edits and copies, or null when the packet is malformed or carries
 * neither the seeker's reasons nor a résumé to draft from. The seeker's reasons stay labelled as their
 * words, the relationship answer is the referrer's own answer from acceptance (D-511), and nothing about
 * the employer, an outcome or contact details is added.
 */
export function buildEndorsementDraft(packet: ReferralPacketData | null | undefined): string | null {
  const parsed = referralPacketSchema.safeParse(packet);
  if (!parsed.success) return null;
  const data = parsed.data;
  const name = field(data, "name");
  const job = field(data, "job");
  const relationship = field(data, "relationship");
  const reasons = field(data, "reasons");
  const resume = data.resume?.fileName;
  if (!reasons && !resume) return null;
  const lines = [
    name
      ? `I’m referring ${name}${job ? ` for the role they shared (${job}).` : " for the role they shared."}`
      : job ? `I’m referring a candidate for the role they shared (${job}).` : "I’m referring a candidate for the role they shared.",
  ];
  if (relationship) lines.push(`How I know them: ${relationship}`);
  if (reasons) lines.push(`In their words:\n${reasons}`);
  if (resume) lines.push(`Their résumé: ${resume}.`);
  return lines.join("\n\n");
}
