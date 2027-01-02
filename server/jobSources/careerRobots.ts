// Select the crawler's most specific group and its longest matching path rule.
type RobotsGroup = { agents: string[]; rules: { path: string; allow: boolean }[]; delay: number };
function parseRobotsGroups(text: string): RobotsGroup[] {
  const groups: RobotsGroup[] = [];
  let group: Group = { agents: [], rules: [], delay: 0 };
  let hasDirectives = false;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.split("#", 1)[0]?.trim() ?? "";
    const colon = line.indexOf(":");
    if (colon < 0) continue;
    const key = line.slice(0, colon).trim().toLowerCase();
    const value = line.slice(colon + 1).trim();
    if (key === "user-agent") {
      if (hasDirectives) {
        groups.push(group);
        group = { agents: [], rules: [], delay: 0 };
        hasDirectives = false;
      }
      group.agents.push(value.toLowerCase());
    } else if (group.agents.length && (key === "allow" || key === "disallow" || key === "crawl-delay")) {
      hasDirectives = true;
      if (key === "crawl-delay") {
        const delay = Number(value);
        group.delay = Math.max(group.delay, value && Number.isFinite(delay) && delay >= 0 ? delay : Infinity);
      } else if (value) group.rules.push({ path: value, allow: key === "allow" });
    }
  }
  groups.push(group);
  return groups;
}
/** The groups that apply to us: the most specific agent match, "*" only when nothing names us. */
function selectedRobotsGroups(text: string): RobotsGroup[] {
  const groups = parseRobotsGroups(text);
  const groupScores = groups.map(entry => {
    let score = -1;
    for (const agent of entry.agents) {
      if (agent === "*") score = Math.max(score, 0);
      else if (agent === "skipwait" || agent === "skipwait.me") score = Math.max(score, agent.length);
    }
    return score;
  });
  const best = Math.max(-1, ...groupScores);
  return groups.filter((_, index) => best >= 0 && groupScores[index] === best);
}
export function robotsAllows(text: string, path: string): boolean {
  const selected = selectedRobotsGroups(text);
  // The shared host pacer guarantees one second; refuse delays it cannot meet.
  if (selected.some(entry => entry.delay > 1)) return false;
  let length = -1;
  let allowed = true;
  for (const entry of selected) {
    for (const rule of entry.rules) {
      const anchored = rule.path.endsWith("$");
      const value = anchored ? rule.path.slice(0, -1) : rule.path;
      const regex = new RegExp(`^${value.split("*").map(part => part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join(".*")}${anchored ? "$" : ""}`);
      const size = value.replace(/\*/g, "").length;
      if (regex.test(path) && (size > length || size === length && rule.allow)) {
        length = size;
        allowed = rule.allow;
      }
    }
  }
  return allowed;
}
/**
 * JOBS-crawl-delay (owner, 2 Jan 2027): the crawl-delay this host states for us, in milliseconds, or null when it states
 * none. `robotsAllows` already refuses a delay its shared one-second pacer cannot meet, but a caller that runs its own
 * per-host pacer needs the number rather than a yes/no - the job catalog sync paces one provider per lane, and
 * api.lever.co states `Crawl-delay: 1` while that pacer was sending four requests a second. Null covers both "no rule"
 * and "a rule we cannot read": an unreadable or absent delay is the absence of a stated limit, never permission.
 */
export function robotsCrawlDelayMs(text: string): number | null {
  let delay = 0;
  for (const entry of selectedRobotsGroups(text)) delay = Math.max(delay, entry.delay);
  return Number.isFinite(delay) && delay > 0 ? Math.round(delay * 1000) : null;
}
