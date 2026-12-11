// Select the crawler's most specific group and its longest matching path rule.
export function robotsAllows(text: string, path: string): boolean {
  type Group = { agents: string[]; rules: { path: string; allow: boolean }[]; delay: number };
  const groups: Group[] = [];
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
  const groupScores = groups.map(entry => {
    let score = -1;
    for (const agent of entry.agents) {
      if (agent === "*") score = Math.max(score, 0);
      else if (agent === "skipwait" || agent === "skipwait.me") score = Math.max(score, agent.length);
    }
    return score;
  });
  const best = Math.max(-1, ...groupScores);
  const selected = groups.filter((_, index) => best >= 0 && groupScores[index] === best);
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
