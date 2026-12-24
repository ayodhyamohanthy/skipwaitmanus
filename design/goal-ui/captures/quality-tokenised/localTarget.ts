import { existsSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { prepareE2eWorkerEnvironment } from "../../../../scripts/e2eWorkerEnvironment.mjs";

const root = fileURLToPath(new URL("../../../../", import.meta.url));
const port = (value: string) => /^[1-9]\d{3,4}$/.test(value) && Number(value) > 1023 && Number(value) <= 65535;

// Both the runner and its workers must select the same already-prepared disposable target.
export function localTarget() {
  prepareE2eWorkerEnvironment();
  const { E2E_DATABASE_URL: raw, E2E_PORT: app, DATABASE_URL, TZ, BYOR_LINK_ENABLED } = process.env;
  const db = raw && URL.canParse(raw) ? new URL(raw) : null;
  if (!raw || !db || db.protocol !== "mysql:" || db.hostname !== "127.0.0.1" || !port(db.port) || db.port === "3306"
    || db.pathname !== "/skipwait" || raw !== db.href || /[?#]/.test(raw) || (DATABASE_URL && DATABASE_URL !== raw)
    || !app || !port(app) || [db.port, "3000", "3100"].includes(app) || BYOR_LINK_ENABLED !== "true" || TZ !== "UTC"
    || [".env", ".env.local"].some(file => existsSync(join(root, file)))) {
    throw new Error("Tokenised QA needs the explicit disposable loopback database, isolated app port, UTC and local BYOR build");
  }
  return { root, origin: `http://127.0.0.1:${app}`, databaseUrl: raw };
}
