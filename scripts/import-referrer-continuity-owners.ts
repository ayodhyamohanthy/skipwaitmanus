import mysql from "mysql2/promise";
import { z } from "zod";
import { importVerifiedEmailOwners } from "./referrerContinuityOwnerImportDb";

// Receives the same deployment database contract as apply-deploy-migrations.sh, never a URL printed in logs.
const configSchema = z.object({
  host: z.string().min(1), user: z.string().min(1), database: z.string().min(1),
  password: z.string(), port: z.coerce.number().int().min(1).max(65535),
});
async function main() {
  const parsed = configSchema.safeParse({ host: process.env.DB_HOST, user: process.env.DB_USER,
    database: process.env.DB_NAME, password: process.env.MYSQL_PWD, port: process.env.DB_PORT || 3306 });
  if (!parsed.success) throw new Error("Missing continuity ownership database configuration");
  const local = ["localhost", "127.0.0.1"].includes(parsed.data.host);
  const db = await mysql.createConnection({ ...parsed.data, dateStrings: true, timezone: "Z",
    connectTimeout: 15000, ssl: local ? undefined : { rejectUnauthorized: true } });
  try {
    const result = await importVerifiedEmailOwners(db, new Date());
    console.log(JSON.stringify(result));
    if (result.status === "conflict") process.exitCode = 2;
  } finally { await db.end(); }
}
main().catch(() => {
  // Driver errors include SQL parameters and addresses. Do not send them to Actions or public alerts.
  console.error("Continuity ownership import failed; no completion receipt recorded. Private database review required.");
  process.exitCode = 1;
});
