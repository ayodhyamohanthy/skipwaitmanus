// D-054 addition (D-937): the server-side visit counter. One aggregate row per UTC day, closed
// step label, closed source label and closed device label; counts only, no person, session,
// cookie, IP or raw user agent. Best effort: a counter failure is logged and swallowed so it can
// never fail a preview request.
import { sql } from "drizzle-orm";
import { FUNNEL_COUNTER_STEPS, type FunnelCounterStep } from "../shared/activationFunnel";
import { JOURNEY_DEVICES, JOURNEY_SOURCES, type JourneyDevice, type JourneySource } from "../shared/journeyDimensions";
import { getDb } from "./db";

const STEP_SET: ReadonlySet<string> = new Set(FUNNEL_COUNTER_STEPS);
const SOURCE_SET: ReadonlySet<string> = new Set(JOURNEY_SOURCES);
const DEVICE_SET: ReadonlySet<string> = new Set(JOURNEY_DEVICES);

export function isFunnelCounterStep(value: unknown): value is FunnelCounterStep {
  return typeof value === "string" && STEP_SET.has(value);
}

export function isJourneySource(value: unknown): value is JourneySource {
  return typeof value === "string" && SOURCE_SET.has(value);
}

export function isJourneyDevice(value: unknown): value is JourneyDevice {
  return typeof value === "string" && DEVICE_SET.has(value);
}

/** The UTC day key (YYYY-MM-DD) for a timestamp; computed in JS, never the database clock. */
export function funnelDayKey(nowMs: number = Date.now()): string {
  return new Date(nowMs).toISOString().slice(0, 10);
}

/**
 * Count one valid job-link preview. Returns true when the increment was issued, false when a label
 * is outside its closed set or the write failed. Never throws.
 */
export async function incrementFunnelStep(
  step: FunnelCounterStep,
  source: JourneySource,
  device: JourneyDevice,
  nowMs: number = Date.now(),
): Promise<boolean> {
  if (!isFunnelCounterStep(step) || !isJourneySource(source) || !isJourneyDevice(device)) return false;
  try {
    const db = await getDb();
    if (!db) return false;
    await db.execute(sql`
      INSERT INTO funnelDaily (\`day\`, \`step\`, \`source\`, \`device\`, \`count\`)
      VALUES (${funnelDayKey(nowMs)}, ${step}, ${source}, ${device}, 1)
      ON DUPLICATE KEY UPDATE \`count\` = \`count\` + 1
    `);
    return true;
  } catch (error) {
    console.warn("[funnelCounter] visit increment failed", error instanceof Error ? error.message.slice(0, 200) : "unknown");
    return false;
  }
}
