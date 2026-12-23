// Fails a GitHub Actions workflow edit that would silently stop triggering.
// A path filter that misses a build input is how a merged change reaches main
// and never deploys, which is exactly what happened to the SEO work on Sep 24.
import { readFileSync } from "node:fs";
import { workflowDuplicateKeys } from "./workflowDuplicateKeys.mjs";

const workflows = {
  pages: {
    file: ".github/workflows/deploy-pages.yml",
    must: [
      "client/**",
      "shared/**",
      "functions/**",
      "scripts/prerender-public-pages.tsx",
      "scripts/prerenderSeo.ts",
      "scripts/routePreload.ts",
      "vite.config.ts",
      "package.json",
      ".github/workflows/deploy-pages.yml",
    ],
  },
  // DEPLOY-on-ci-completion (20 Dec 2026): Deploy API no longer triggers on a push, so it has no path
  // filter to check. The same question - would a merged change reach production? - is now answered by the
  // classifier the workflow runs against the last deployed commit, so that is what is checked: every build
  // input the push filter used to watch must still classify as a runtime change.
  api: {
    file: ".github/workflows/deploy-api.yml",
    must: ["scripts/classify-api-changes.sh"],
    classifier: {
      file: "scripts/classify-api-changes.sh",
      must: ["server/", "shared/", "drizzle/", "src/worker", "wrangler", "tsconfig"],
    },
  },
  watchdog: { file: ".github/workflows/deploy-watchdog.yml", must: ["watchdog/**", ".github/workflows/deploy-watchdog.yml"] },
};

const problems = [];
for (const { file, must, classifier } of Object.values(workflows)) {
  const source = readFileSync(file, "utf8");
  if (/\t/.test(source)) problems.push(`${file} contains a tab`);
  // A workflow with a path filter must list every build input; one without a filter must name the
  // classifier that makes the same decision, and that classifier must cover the same inputs.
  for (const path of must) {
    if (!source.includes(`- "${path}"`) && !source.includes(path)) problems.push(`${file} does not watch ${path}`);
  }
  if (classifier) {
    const body = readFileSync(classifier.file, "utf8");
    for (const path of classifier.must) {
      if (!body.includes(path)) problems.push(`${classifier.file} does not classify ${path} as a runtime change`);
    }
  }
}
// D-900: a duplicate key in one mapping makes GitHub refuse the whole workflow file, so no job runs.
for (const { file, problems: duplicates } of workflowDuplicateKeys()) {
  for (const { key, line, first } of duplicates) {
    problems.push(`.github/workflows/${file}:${line} repeats key "${key}" (first at line ${first}); GitHub refuses a workflow with a duplicate key`);
  }
}
if (problems.length) {
  console.error(problems.join("\n"));
  process.exit(1);
}
console.log("workflow path filters cover every build input");
