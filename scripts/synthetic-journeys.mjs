#!/usr/bin/env node
// Local adapter only: no provisioning, preparation, deployment or preview acceptance.
// Import/default invocation is inert. Only --run-local invokes the existing suite.
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { z } from "zod";
import { planLocalSyntheticJourneys } from "./syntheticJourneysCore.mjs";

const REPO_URL = new URL("../", import.meta.url);
const REPO_ROOT = fileURLToPath(REPO_URL);
const DOTENV_FILES = [".env", ".env.local", ".env.test", ".env.test.local", ".env.production", ".env.production.local"];
const DOTENV_ERROR = "Local synthetic journeys require a root without dotenv files.";
const RUN_ERROR = "Local synthetic journeys failed.";
const argvSchema = z.array(z.literal("--run-local")).max(1);
const envSchema = z.object({
  E2E_DATABASE_URL: z.string().optional(),
  // Require the true end of input; `$` alone also accepts a trailing newline.
  E2E_PORT: z.string().regex(/^[1-9][0-9]{3,4}(?![\s\S])/).optional(),
}).strip();

/** Execute one sanitized local plan. Success means only that the child exited 0. */
export function runLocalSyntheticJourneys(options = {}, deps = {}) {
  const plan = planLocalSyntheticJourneys(options);
  if (!plan.enabled) return { enabled: false };

  try {
    const fileExists = deps.existsSync ?? existsSync;
    if (DOTENV_FILES.some(name => fileExists(fileURLToPath(new URL(name, REPO_URL))))) {
      throw new Error(DOTENV_ERROR);
    }
  } catch {
    throw new Error(DOTENV_ERROR);
  }

  try {
    const spawn = deps.spawnSync ?? spawnSync;
    const result = spawn(plan.command[0], plan.command.slice(1), {
      cwd: REPO_ROOT,
      env: plan.env,
      shell: false,
      timeout: 600_000,
      maxBuffer: 1_048_576,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      killSignal: "SIGKILL",
      windowsHide: true,
    });
    if (result?.status !== 0 || result.signal !== null || result.error) throw new Error(RUN_ERROR);
  } catch {
    // Never expose child buffers, error messages, causes or credential-bearing diagnostics.
    throw new Error(RUN_ERROR);
  }
  return { enabled: true, ok: true };
}

/** Parse only the explicit local flag and supplied environment; return a CLI exit code. */
export function main(argv = [], sourceEnv = {}, deps = {}) {
  const log = deps.log ?? console.log;
  try {
    const flags = argvSchema.safeParse(argv);
    if (!flags.success) throw new Error("Invalid local synthetic journey flags.");
    if (flags.data.length === 0) {
      log("synthetic-journeys: disabled.");
      return 0;
    }
    const env = envSchema.safeParse(sourceEnv);
    if (!env.success) throw new Error("Invalid local synthetic journey options.");
    runLocalSyntheticJourneys({
      enabled: true,
      databaseUrl: env.data.E2E_DATABASE_URL,
      port: env.data.E2E_PORT === undefined ? undefined : Number(env.data.E2E_PORT),
      sourceEnv,
    }, deps);
    log("synthetic-journeys: passed (child exit only).");
    return 0;
  } catch {
    log("synthetic-journeys: failed.");
    return 1;
  }
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  process.exitCode = main(process.argv.slice(2), process.env);
}
