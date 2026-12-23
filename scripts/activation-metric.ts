import { constants } from "node:fs";
import { open } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { activationUtcTimestampSchema } from "../shared/activationMetric";
import { createActivationMetricReporter, formatActivationMetricSummary } from "../server/activationMetric";

export const ACTIVATION_SNAPSHOT_MAX_BYTES = 64 * 1024 * 1024;
const usage = "Usage: pnpm exec tsx scripts/activation-metric.ts [--input <private-export.json>] [--at <UTC timestamp>] [--format json|summary]\n";
interface CliOptions { input: string | null; now: Date; format: "json" | "summary"; help: boolean }
interface CliOutput { stdout: (text: string) => void; stderr: (text: string) => void }

function parseOptions(argv: readonly string[], now: Date): CliOptions {
  const options: CliOptions = { input: null, now, format: "json", help: false };
  const seen = new Set<string>();
  for (let index = 0; index < argv.length; index += 1) {
    const flag = argv[index];
    if (seen.has(flag)) throw new Error("Duplicate option");
    seen.add(flag);
    if (flag === "--help" && argv.length === 1) { options.help = true; continue; }
    const value = argv[index + 1];
    if (!value || value.startsWith("--")) throw new Error("Missing option value");
    if (flag === "--input") options.input = value;
    else if (flag === "--at") options.now = new Date(activationUtcTimestampSchema.parse(value));
    else if (flag === "--format" && (value === "json" || value === "summary")) options.format = value;
    else throw new Error("Invalid option");
    index += 1;
  }
  return options;
}

/** One local regular file, bounded even if it grows while being read. No raw error reaches output. */
async function readSnapshot(input: string): Promise<string> {
  const file = await open(input, constants.O_RDONLY | constants.O_NONBLOCK);
  try {
    const info = await file.stat();
    if (!info.isFile() || info.size > ACTIVATION_SNAPSHOT_MAX_BYTES) throw new Error("Snapshot unavailable");
    const bytes = Buffer.alloc(info.size + 1);
    let length = 0;
    while (length < bytes.length) {
      const { bytesRead } = await file.read(bytes, length, bytes.length - length, null);
      if (bytesRead === 0) break;
      length += bytesRead;
    }
    if (length > info.size) throw new Error("Snapshot changed while reading");
    return bytes.toString("utf8", 0, length);
  } finally {
    await file.close();
  }
}

/** Read-only operator interface. Exit 1 means unavailable evidence, never a measured zero. */
export async function runActivationMetricCli(argv: readonly string[], output: CliOutput, now = new Date()): Promise<number> {
  let options: CliOptions;
  try { options = parseOptions(argv, now); }
  catch { output.stderr(usage); return 2; }
  if (options.help) { output.stdout(usage); return 0; }
  const { input } = options;
  const report = await createActivationMetricReporter({ read: () => input === null ? Promise.resolve(null) : readSnapshot(input) })(options.now);
  output.stdout(options.format === "json" ? `${JSON.stringify(report, null, 2)}\n` : `${formatActivationMetricSummary(report)}\n`);
  return report.status === "ok" ? 0 : 1;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  runActivationMetricCli(process.argv.slice(2), {
    stdout: text => { process.stdout.write(text); },
    stderr: text => { process.stderr.write(text); },
  }).then(code => { process.exitCode = code; }).catch(() => {
    process.stderr.write("Activation report unavailable; no private source details were printed.\n");
    process.exitCode = 1;
  });
}
