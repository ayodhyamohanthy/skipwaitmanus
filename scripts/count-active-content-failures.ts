// Read-only count of stored referral attachments that the released active-content check would refuse.
// Prints counts only: no names, ids, keys or bytes. Nothing is written.
// Usage: DATABASE_URL=... pnpm exec tsx scripts/count-active-content-failures.ts
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import mysql from "mysql2/promise";
import { dbStorageGetBytes } from "../server/storageDb";
import { r2Configured, storageGetBytes as r2StorageGetBytes } from "../server/storageCloudflare";
import { storageGetBytes as forgeStorageGetBytes } from "../server/storage";
import { DocumentValidationError, preparePrivateDocument } from "../server/documentValidation";

export type StoredOutcome = "clean" | "active" | "password" | "size" | "unreadable" | "invalid" | "missing";

export type StoredCounts = {
  total: number;
  clean: number;
  active: number;
  password: number;
  size: number;
  unreadable: number;
  invalid: number;
  missing: number;
};

export function emptyCounts(): StoredCounts {
  return { total: 0, clean: 0, active: 0, password: 0, size: 0, unreadable: 0, invalid: 0, missing: 0 };
}

export function addOutcome(counts: StoredCounts, outcome: StoredOutcome): StoredCounts {
  counts.total += 1;
  counts[outcome] += 1;
  return counts;
}

/** Classify one stored file with the released check; never returns or logs file content. */
export async function classifyStoredDocument(input: { fileName: string; mimeType: string; buffer: Buffer | undefined }): Promise<StoredOutcome> {
  if (!input.buffer) return "missing";
  try {
    await preparePrivateDocument({ fileName: input.fileName, mimeType: input.mimeType, buffer: input.buffer }, true);
    return "clean";
  } catch (error) {
    if (error instanceof DocumentValidationError) return error.reason;
    return "unreadable";
  }
}

export function summarizeRows(rows: readonly { outcome: StoredOutcome }[]): StoredCounts {
  const counts = emptyCounts();
  for (const row of rows) addOutcome(counts, row.outcome);
  return counts;
}

function databaseUrl(): string {
  if (process.env.DATABASE_URL) return process.env.DATABASE_URL;
  const envPath = join(fileURLToPath(new URL("..", import.meta.url)), ".env");
  const line = readFileSync(envPath, "utf8").split(/\r?\n/).find(candidate => candidate.startsWith("DATABASE_URL="));
  const value = line?.slice("DATABASE_URL=".length).trim();
  if (!value) throw new Error("DATABASE_URL is required (env or .env)");
  return value;
}

async function readStoredBytes(key: string): Promise<Buffer | undefined> {
  try {
    if (r2Configured()) return await r2StorageGetBytes(key);
    if (process.env.BUILT_IN_FORGE_API_URL && process.env.BUILT_IN_FORGE_API_KEY) return await forgeStorageGetBytes(key);
    return await dbStorageGetBytes(key);
  } catch {
    return undefined;
  }
}

async function main() {
  const connection = await mysql.createConnection(databaseUrl());
  try {
    const [rows] = await connection.query<mysql.RowDataPacket[]>(
      "SELECT fileName, mimeType, fileKey FROM referralAttachments ORDER BY id",
    );
    const counts = emptyCounts();
    for (const row of rows) {
      const buffer = await readStoredBytes(String(row.fileKey ?? ""));
      addOutcome(counts, await classifyStoredDocument({
        fileName: String(row.fileName ?? ""),
        mimeType: String(row.mimeType ?? ""),
        buffer,
      }));
    }
    console.log(JSON.stringify(counts, null, 2));
  } finally {
    await connection.end();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(error => { console.error(error instanceof Error ? error.message : String(error)); process.exit(1); });
}
