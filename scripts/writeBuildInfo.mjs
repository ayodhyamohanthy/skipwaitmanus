#!/usr/bin/env node
// BUILD-INFO-stamp: record what a web build actually shipped, in the artefact itself.
//
// Why this exists (23 Dec 2026): a deployment's commit metadata names the source tree it built, but every
// `VITE_*` value comes from the environment of the workflow run that built it, and for `workflow_run` and
// `workflow_dispatch` events that workflow file is the default branch's version at run time. So an old source
// can ship with new flags, and the workflow file at the deployed sha is not evidence of what shipped. The live
// site served a Group Plan buyer surface from a commit whose own workflow file said the switch was off.
//
// This writes dist/public/build-info.json from the build step's own process environment - the values the build
// really saw, not the values the workflow meant to set - so anyone can `curl https://skipwait.me/build-info.json`
// and read them back. It runs in the same step as `pnpm build` for exactly that reason.
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";

/** Secret-shaped names are recorded but not printed: the key is still evidence the build saw it. */
const SECRET_SHAPED = /(SECRET|PASSWORD|PRIVATE|_KEY$|APIKEY|TOKEN)/i;
const REDACTED = "<redacted: secret-shaped name>";

/**
 * The stamp for one build, from that build's environment.
 * @param {Record<string, string | undefined>} env
 * @param {string} builtAt ISO timestamp
 */
export function buildInfoFrom(env, builtAt) {
  const vite = {};
  for (const key of Object.keys(env).filter(k => k.startsWith("VITE_")).sort()) {
    const value = env[key] ?? "";
    vite[key] = SECRET_SHAPED.test(key) ? REDACTED : value;
  }
  return {
    targetSha: env.TARGET_SHA ?? null,
    runId: env.GITHUB_RUN_ID ?? null,
    runAttempt: env.GITHUB_RUN_ATTEMPT ?? null,
    workflow: env.GITHUB_WORKFLOW ?? null,
    ref: env.GITHUB_REF ?? null,
    builtAt,
    viteCount: Object.keys(vite).length,
    vite,
  };
}

const isMain = import.meta.url === `file://${process.argv[1]}`;
if (isMain) {
  const out = process.argv[2] ?? path.join("dist", "public", "build-info.json");
  const info = buildInfoFrom(process.env, new Date().toISOString());
  await mkdir(path.dirname(out), { recursive: true });
  await writeFile(out, `${JSON.stringify(info, null, 2)}\n`);
  console.log(`build-info: wrote ${out} (${info.viteCount} VITE_* values, target ${String(info.targetSha).slice(0, 9)})`);
}
