import { gitHubClient, evaluateRelease } from "/tmp/gate2/scripts/require-green-release.mjs";
const gh = gitHubClient({ apiUrl: "https://api.github.com", repo: "ayodhyamohanthy/skipwaitmanus", token: process.env.GITHUB_TOKEN });
for (const sha of process.argv.slice(2)) {
  const v = await evaluateRelease({ gh, sha, target: "api", runId: "0" });
  console.log(`== ${sha.slice(0,9)} ${v.state}\n   ${v.reason}`);
}
