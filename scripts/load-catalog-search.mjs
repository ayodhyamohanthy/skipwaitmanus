#!/usr/bin/env node
// JOBS-search-scale (D-501, packet docs/plans/JOBS-global-search.md section 4.4) load proof.
//
// Seeds 1,000,000 synthetic jobs in LOCAL MySQL only (a non-local host is refused; synthetic data
// never ships) and measures the public endpoints the packet names:
//   /api/jobs/results with facets  p95 <= 400 ms
//   /api/search                    p95 <= 300 ms
//
//   node scripts/load-catalog-search.mjs                      seed, start a local server, measure
//   node scripts/load-catalog-search.mjs --no-seed --base-url http://127.0.0.1:3111
//   node scripts/load-catalog-search.mjs --no-seed --no-measure --cleanup
//
// Flags: --rows N (default 1000000), --samples N (1..50, default 50; the API allows 60 requests a
// minute per IP and five are warm-up), --database-url URL (default E2E_DATABASE_URL, DATABASE_URL
// or mysql://root:e2e@127.0.0.1:3306/skipwait), --base-url URL (measure this running server
// instead of starting one), --port N (default 3111), --no-seed, --no-measure, --cleanup.
// Exit code 0 only when both p95 targets pass.
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import mysql from "mysql2/promise";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const LOCAL_HOSTS = new Set(["127.0.0.1", "localhost", "::1"]);
const SYNTHETIC_SLUG = "load-proof-synthetic-co";
const SYNTHETIC_TOKEN = "load-proof-synthetic";
const DEFAULT_ROWS = 1_000_000;
const CHUNK = 2_000;
const WARMUPS = 5;
const JOBS_TARGET_MS = 400;
const SEARCH_TARGET_MS = 300;
const QUERIES = ["software engineer", "frontend developer", "product manager", "data analyst", "senior software engineer"];
const ROLES = [
  "Software Engineer", "Software Developer", "Frontend Developer", "Frontend Engineer", "Backend Developer",
  "Backend Engineer", "Full Stack Developer", "Full Stack Engineer", "DevOps Engineer", "Site Reliability Engineer",
  "Machine Learning Engineer", "Data Engineer", "Security Engineer", "QA Engineer", "Test Engineer",
  "Automation Engineer", "Mobile Developer", "iOS Developer", "Android Developer", "Cloud Architect",
  "Solutions Architect", "Systems Administrator", "Network Engineer", "Database Administrator", "Technical Program Manager",
  "Engineering Manager", "Director of Engineering", "Software Development Manager", "Platform Engineer", "Infrastructure Engineer",
  "Application Developer", "Web Developer", "Game Developer", "Embedded Software Engineer", "Firmware Engineer",
  "Robotics Engineer", "Computer Vision Engineer", "NLP Engineer", "Product Manager", "Product Marketing Manager",
  "Product Designer", "UX Designer", "UI Designer", "Interaction Designer", "User Researcher",
  "Technical Product Manager", "Product Owner", "Project Manager", "Program Manager", "Data Analyst",
  "Business Intelligence Analyst", "Data Scientist", "Analytics Engineer", "Statistician", "BI Developer",
  "Sales Executive", "Account Executive", "Account Manager", "Business Development Manager", "Sales Manager",
  "Regional Sales Manager", "Marketing Manager", "Digital Marketing Specialist", "Content Marketing Manager", "Growth Manager",
  "Brand Manager", "SEO Specialist", "Social Media Manager", "Communications Manager", "Operations Manager",
  "Operations Analyst", "Customer Support Specialist", "Customer Success Manager", "Customer Success Associate", "Technical Support Engineer",
  "Logistics Manager", "Supply Chain Analyst", "Warehouse Supervisor", "Facilities Manager", "Accountant",
  "Financial Analyst", "Finance Manager", "Controller", "Auditor", "Payroll Specialist",
  "Recruiter", "Technical Recruiter", "HR Manager", "HR Business Partner", "Talent Acquisition Specialist",
  "Compensation Analyst", "Legal Counsel", "Compliance Officer", "Paralegal", "Registered Nurse",
  "Nurse Practitioner", "Physician Assistant", "Medical Assistant", "Pharmacist", "Physical Therapist",
  "Dental Hygienist", "Teacher", "Professor", "Tutor", "Social Worker",
  "Caregiver", "Home Health Aide", "Chef", "Sous Chef", "Restaurant Manager",
  "Barista", "Delivery Driver", "Truck Driver", "Electrician", "Plumber",
  "Carpenter", "Mechanic", "Maintenance Technician", "Retail Manager", "Sales Associate",
  "Hair Stylist", "Veterinary Technician", "Lawyer", "Architect", "Civil Engineer",
  "Mechanical Engineer", "Electrical Engineer", "Industrial Engineer", "Construction Manager", "Real Estate Agent",
  "Insurance Agent", "Loan Officer", "Bank Teller", "Research Assistant", "Lab Technician",
  "Biologist", "Chemist", "Journalist", "Editor", "Copywriter",
  "Graphic Designer", "Illustrator", "Photographer", "Event Planner", "Flight Attendant",
  "Paramedic", "Librarian", "Translator", "Interpreter", "Fundraiser",
];
const PREFIXES = ["", "Junior ", "Senior ", "Staff ", "Lead ", "Principal ", "Associate ", "Mid-Level "];
const LOCATIONS = [
  "Bengaluru, Karnataka, India", "Hyderabad, Telangana, India", "Pune, Maharashtra, India", "Mumbai, Maharashtra, India",
  "Delhi, India", "London, UK", "New York, NY", "San Francisco, CA", "Seattle, WA", "Austin, TX", "Berlin, Germany",
  "Dublin, Ireland", "Toronto, Canada", "Singapore", "Sydney, Australia", "Amsterdam, Netherlands", "Tokyo, Japan",
  "Remote",
];
const FUNCTIONS = ["Engineering", "Product", "Design", "Data", "Marketing", "Operations", "Sales", "Finance", "HR", "Other"];
const JOB_COLUMNS = "companyId, sourceId, externalId, title, rawLocation, locations, workMode, department, jobFunction, level, applyUrl, snippet, publishedAt, employmentType, salaryMin, salaryMax, salaryCurrency, salaryPeriod, dedupeKey";

function log(message) { console.log(`[load-catalog-search] ${message}`); }
function fail(message) { throw new Error(message); }

function parseArgs(argv) {
  const options = {
    rows: DEFAULT_ROWS, samples: 50, seed: true, measure: true, cleanup: false,
    databaseUrl: process.env.E2E_DATABASE_URL || process.env.DATABASE_URL || "mysql://root:e2e@127.0.0.1:3306/skipwait",
    baseUrl: null, port: 3111,
  };
  const valueOf = (flag, index) => {
    const value = argv[index + 1];
    if (value === undefined || value.startsWith("--")) fail(`${flag} needs a value`);
    return value;
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--help") options.help = true;
    else if (arg === "--rows") { options.rows = Number(valueOf(arg, i)); i += 1; }
    else if (arg === "--samples") { options.samples = Number(valueOf(arg, i)); i += 1; }
    else if (arg === "--database-url") { options.databaseUrl = valueOf(arg, i); i += 1; }
    else if (arg === "--base-url") { options.baseUrl = valueOf(arg, i).replace(/\/+$/, ""); i += 1; }
    else if (arg === "--port") { options.port = Number(valueOf(arg, i)); i += 1; }
    else if (arg === "--no-seed") options.seed = false;
    else if (arg === "--no-measure") options.measure = false;
    else if (arg === "--cleanup") options.cleanup = true;
    else fail(`unknown argument: ${arg} (try --help)`);
  }
  if (options.help) return options;
  if (!Number.isInteger(options.rows) || options.rows < 1 || options.rows > 2_000_000) fail("--rows must be an integer from 1 to 2000000");
  if (!Number.isInteger(options.samples) || options.samples < 1 || options.samples > 50) fail("--samples must be an integer from 1 to 50 (60 requests a minute per IP minus five warm-ups)");
  if (!Number.isInteger(options.port) || options.port < 1 || options.port > 65_535) fail("--port must be a valid port");
  if (!options.seed && !options.measure && !options.cleanup) fail("nothing to do: --no-seed and --no-measure need --cleanup");
  return options;
}

function databaseConfig(databaseUrl) {
  let url;
  try { url = new URL(databaseUrl); } catch { fail("invalid --database-url"); }
  if (!LOCAL_HOSTS.has(url.hostname)) fail(`refusing a non-local database host (${url.hostname}); synthetic load rows stay on this machine only`);
  const database = decodeURIComponent(url.pathname.replace(/^\//, ""));
  if (!/^[A-Za-z0-9_]+$/.test(database)) fail("unexpected database name in --database-url");
  return {
    host: url.hostname, port: Number(url.port || 3306), database,
    user: decodeURIComponent(url.username), password: decodeURIComponent(url.password),
  };
}

async function requireSearchSchema(connection, database) {
  const [columns] = await connection.query(
    "SELECT COLUMN_NAME FROM information_schema.columns WHERE table_schema = ? AND table_name = 'catalogJobs' AND COLUMN_NAME IN ('employmentType','salaryMin','salaryMax','salaryCurrency','salaryPeriod','dedupeKey')",
    [database],
  );
  const have = new Set(columns.map(row => row.COLUMN_NAME));
  const wanted = ["employmentType", "salaryMin", "salaryMax", "salaryCurrency", "salaryPeriod", "dedupeKey"];
  const missing = wanted.filter(column => !have.has(column));
  const [indexes] = await connection.query(
    "SELECT INDEX_NAME, INDEX_TYPE FROM information_schema.statistics WHERE table_schema = ? AND table_name = 'catalogJobs' AND INDEX_NAME = 'catalog_jobs_title_fulltext' LIMIT 1",
    [database],
  );
  if (missing.length > 0 || indexes[0]?.INDEX_TYPE !== "FULLTEXT") {
    fail(`catalog search schema is missing (${missing.join(", ") || "FULLTEXT index"}); prepare the local database first: E2E_DATABASE_URL=... MIGRATION_BASE_SHA=$(git rev-parse origin/main) node scripts/e2e-server.mjs prepare`);
  }
}

async function ensureSyntheticSource(connection, rows) {
  const [companyRows] = await connection.query("SELECT id FROM companies WHERE slug = ?", [SYNTHETIC_SLUG]);
  let companyId = companyRows[0]?.id;
  if (!companyId) {
    const [result] = await connection.query(
      "INSERT INTO companies (slug, name, initials, industry, location, functions, blurb, status, sortOrder) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
      [SYNTHETIC_SLUG, "Load Proof Synthetic Co", "LP", "Technology", "Bengaluru, India",
        JSON.stringify(["Engineering", "Product", "Design", "Data", "Marketing", "Operations", "Sales", "Finance", "HR", "Other"]),
        "Synthetic load-proof rows; local only and never shipped.", "listed", 0],
    );
    companyId = result.insertId;
  }
  const [sourceRows] = await connection.query(
    "SELECT id FROM companyJobSources WHERE companyId = ? AND provider = 'greenhouse' AND boardToken = ?",
    [companyId, SYNTHETIC_TOKEN],
  );
  let sourceId = sourceRows[0]?.id;
  if (!sourceId) {
    const [result] = await connection.query(
      "INSERT INTO companyJobSources (companyId, provider, boardToken, evidenceUrl, verifiedAt, lastFetchedAt, lastCount, status) VALUES (?, 'greenhouse', ?, ?, NOW(), NOW(), ?, 'verified')",
      [companyId, SYNTHETIC_TOKEN, "https://load-proof-synthetic.example/careers", rows],
    );
    sourceId = result.insertId;
  } else {
    await connection.query(
      "UPDATE companyJobSources SET evidenceUrl = ?, verifiedAt = NOW(), lastFetchedAt = NOW(), lastCount = ?, status = 'verified' WHERE id = ?",
      ["https://load-proof-synthetic.example/careers", rows, sourceId],
    );
  }
  return { companyId, sourceId };
}

function syntheticRow(index, companyId, sourceId, baseNow) {
  const role = ROLES[index % ROLES.length];
  const prefix = PREFIXES[Math.floor(index / ROLES.length) % PREFIXES.length];
  const title = `${prefix}${role}`;
  const location = LOCATIONS[index % LOCATIONS.length];
  const workMode = location === "Remote" ? "remote" : index % 3 === 0 ? "hybrid" : "onsite";
  const jobFunction = FUNCTIONS[index % FUNCTIONS.length];
  const level = 1 + (index % 10);
  const secondsAgo = ((index * 2654435761) >>> 0) % (45 * 86_400);
  const publishedAt = new Date(baseNow - secondsAgo * 1000);
  const hasSalary = index % 4 === 0;
  const salaryMin = hasSalary ? 50_000 + (index % 50) * 1_000 : null;
  const salaryMax = hasSalary ? salaryMin + 20_000 + (index % 5) * 5_000 : null;
  const employmentType = hasSalary ? (index % 16 === 0 ? "contract" : "full_time") : null;
  return [
    companyId, sourceId, String(index), title, location, JSON.stringify([location]), workMode,
    jobFunction, jobFunction, level, `https://load-proof-synthetic.example/jobs/${index}`,
    `Synthetic ${title} role in ${location}.`, publishedAt, employmentType,
    salaryMin, salaryMax, hasSalary ? "USD" : null, hasSalary ? "year" : null,
    createHash("sha256").update(`load-proof:${companyId}:${index}`).digest("hex"),
  ];
}

async function deleteSyntheticRows(connection, sourceId) {
  let deleted = 0;
  for (;;) {
    const [result] = await connection.query("DELETE FROM catalogJobs WHERE sourceId = ? LIMIT 20000", [sourceId]);
    deleted += result.affectedRows;
    if (result.affectedRows === 0) break;
  }
  await connection.query("UPDATE companyJobSources SET lastCount = 0, lastFetchedAt = NOW() WHERE id = ?", [sourceId]);
  return deleted;
}

async function findSyntheticSource(connection) {
  const [rows] = await connection.query(
    "SELECT s.id AS sourceId FROM companyJobSources s INNER JOIN companies c ON c.id = s.companyId WHERE c.slug = ? AND s.boardToken = ?",
    [SYNTHETIC_SLUG, SYNTHETIC_TOKEN],
  );
  return rows[0]?.sourceId ?? null;
}

async function seed(connection, database, rows) {
  await requireSearchSchema(connection, database);
  const { companyId, sourceId } = await ensureSyntheticSource(connection, rows);
  const started = Date.now();
  const [[counted]] = await connection.query("SELECT COUNT(*) AS count FROM catalogJobs WHERE sourceId = ?", [sourceId]);
  const existing = Number(counted.count);
  if (existing > 0) log(`removing ${existing.toLocaleString()} earlier synthetic rows`);
  await deleteSyntheticRows(connection, sourceId);
  const insert = `INSERT INTO catalogJobs (${JOB_COLUMNS}) VALUES ?`;
  const baseNow = Date.now();
  for (let start = 0; start < rows; start += CHUNK) {
    const end = Math.min(start + CHUNK, rows);
    const batch = [];
    for (let index = start; index < end; index += 1) batch.push(syntheticRow(index, companyId, sourceId, baseNow));
    await connection.query(insert, [batch]);
    if (end % 100_000 === 0 || end === rows) log(`  inserted ${end.toLocaleString()}/${rows.toLocaleString()} in ${((Date.now() - started) / 1000).toFixed(1)}s`);
  }
  log(`seeded ${rows.toLocaleString()} synthetic jobs for source ${sourceId} in ${((Date.now() - started) / 1000).toFixed(1)}s`);
  const [[allRows]] = await connection.query("SELECT COUNT(*) AS count FROM catalogJobs");
  if (Number(allRows.count) === rows) {
    const optimizeStarted = Date.now();
    await connection.query("OPTIMIZE TABLE catalogJobs");
    log(`compacted the full-text index (OPTIMIZE TABLE) in ${((Date.now() - optimizeStarted) / 1000).toFixed(1)}s`);
  } else {
    log("skipped OPTIMIZE TABLE: catalogJobs also holds non-load-proof rows, so its full-text index was left as is");
  }
  return sourceId;
}

function startServer({ port, databaseUrl }) {
  return new Promise((resolve, reject) => {
    const env = {
      ...process.env, NODE_ENV: "test", PORT: String(port), DATABASE_URL: databaseUrl,
      JWT_SECRET: process.env.LOAD_PROOF_JWT_SECRET || "load-proof-local-session-secret",
      VITE_APP_ID: "skipwait", BILLING_ENV: "test", CHARGEBEE_SITE: "load-proof-placeholder",
      CHARGEBEE_API_KEY: "load-proof-placeholder", CHARGEBEE_WEBHOOK_SECRET: "load-proof-placeholder",
      SENTRY_DSN: "",
    };
    for (const key of Object.keys(env)) if (key.startsWith("WORKOS_")) delete env[key];
    const child = spawn("pnpm", ["exec", "tsx", "server/_core/index.ts"], { cwd: root, env, stdio: ["ignore", "pipe", "pipe"] });
    let output = "";
    let settled = false;
    const finish = (error, baseUrl) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (error) { child.kill("SIGTERM"); reject(error); } else resolve({ child, baseUrl });
    };
    const timer = setTimeout(() => finish(new Error(`local server did not print its address within 120s: ${output.slice(-500)}`)), 120_000);
    const onChunk = chunk => {
      output = `${output}${chunk}`;
      if (output.length > 8000) output = output.slice(-8000);
      const match = /Server running on http:\/\/localhost:(\d+)\//.exec(output);
      if (match) finish(null, `http://127.0.0.1:${match[1]}`);
    };
    child.stdout.on("data", onChunk);
    child.stderr.on("data", onChunk);
    child.on("exit", code => finish(new Error(`local server exited before listening (code ${code}): ${output.slice(-500)}`)));
  });
}

function stopServer(child) {
  return new Promise(resolve => {
    if (!child || child.exitCode !== null) return resolve();
    const timer = setTimeout(() => { child.kill("SIGKILL"); }, 5_000);
    child.once("exit", () => { clearTimeout(timer); resolve(); });
    child.kill("SIGTERM");
  });
}

function round(value) { return Math.round(value * 10) / 10; }

async function measureEndpoint(baseUrl, path, targetMs, samples) {
  const request = async query => {
    const response = await fetch(`${baseUrl}${path}?q=${encodeURIComponent(query)}`, { signal: AbortSignal.timeout(30_000) });
    const body = await response.json().catch(() => null);
    return { response, body };
  };
  for (let i = 0; i < WARMUPS; i += 1) {
    const { response } = await request(QUERIES[i % QUERIES.length]);
    if (!response.ok) fail(`${path} warm-up answered ${response.status}; wait a minute if the rate limit was hit`);
  }
  const durations = [];
  let returnedJobs = 0;
  for (let i = 0; i < samples; i += 1) {
    const query = QUERIES[i % QUERIES.length];
    const started = performance.now();
    const { response, body } = await request(query);
    const elapsed = performance.now() - started;
    if (response.status !== 200) fail(`${path}?q=${encodeURIComponent(query)} answered ${response.status} ${body?.error ?? ""}`.trim());
    if (!body || !Array.isArray(body.jobs)) fail(`${path}?q=${encodeURIComponent(query)} returned no jobs array`);
    returnedJobs += body.jobs.length;
    durations.push(elapsed);
  }
  durations.sort((a, b) => a - b);
  const percentile = p => durations[Math.min(durations.length - 1, Math.ceil(p * durations.length) - 1)];
  const p95 = percentile(0.95);
  return {
    path, targetMs, samples: durations.length, totalJobsReturned: returnedJobs,
    p50: round(percentile(0.5)), p95: round(p95), mean: round(durations.reduce((a, b) => a + b, 0) / durations.length),
    max: round(durations[durations.length - 1]), pass: p95 <= targetMs,
  };
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    console.log("usage: node scripts/load-catalog-search.mjs [--rows N] [--samples N] [--database-url URL] [--base-url URL] [--port N] [--no-seed] [--no-measure] [--cleanup]");
    return;
  }
  const config = databaseConfig(options.databaseUrl);
  let connection = null;
  let sourceId = null;
  let server = null;
  try {
    connection = await mysql.createConnection(config);
    if (options.seed || options.cleanup || !options.measure) {
      if (options.seed) sourceId = await seed(connection, config.database, options.rows);
      else if (options.cleanup) sourceId = await findSyntheticSource(connection);
    }
    const [[environment]] = await connection.query("SELECT VERSION() AS version, @@innodb_buffer_pool_size AS bufferPool");
    const mysqlEnvironment = { version: String(environment.version), innodbBufferPoolBytes: Number(environment.bufferPool) };
    log(`MySQL ${mysqlEnvironment.version}, innodb_buffer_pool_size=${mysqlEnvironment.innodbBufferPoolBytes.toLocaleString()} bytes`);
    if (options.measure) {
      let baseUrl = options.baseUrl;
      if (!baseUrl) { server = await startServer({ port: options.port, databaseUrl: options.databaseUrl }); baseUrl = server.baseUrl; }
      const jobs = await measureEndpoint(baseUrl, "/api/jobs/results", JOBS_TARGET_MS, options.samples);
      const search = await measureEndpoint(baseUrl, "/api/search", SEARCH_TARGET_MS, options.samples);
      for (const result of [jobs, search]) {
        log(`${result.path} samples=${result.samples} p50=${result.p50}ms p95=${result.p95}ms mean=${result.mean}ms max=${result.max}ms jobs=${result.totalJobsReturned} target p95<=${result.targetMs}ms ${result.pass ? "PASS" : "FAIL"}`);
      }
      log(`RESULT ${JSON.stringify({ rows: options.seed ? options.rows : null, mysql: mysqlEnvironment, jobs, search })}`);
      if (!jobs.pass || !search.pass) process.exitCode = 1;
    }
    if (options.cleanup && sourceId) {
      const deleted = await deleteSyntheticRows(connection, sourceId);
      log(`cleaned up ${deleted.toLocaleString()} synthetic rows for source ${sourceId}`);
    }
  } finally {
    await stopServer(server?.child);
    if (connection) await connection.end();
  }
}

main().catch(error => {
  console.error(`[load-catalog-search] ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
});
