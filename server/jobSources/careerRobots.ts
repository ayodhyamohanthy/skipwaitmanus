// Robots selection follows the most specific matching product token, then the longest path rule.
export function robotsAllows(text: string, path: string): boolean {
  const groups: { agents: string[]; rules: { path: string; allow: boolean }[] }[] = [];
  let group: typeof groups[number] = { agents: [], rules: [] };
  let hasDirectives = false;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.split("#", 1)[0]?.trim() ?? "";
    const colon = line.indexOf(":");
    if (colon < 0) continue;
    const key = line.slice(0, colon).trim().toLowerCase();
    const value = line.slice(colon + 1).trim();
    if (key === "user-agent") {
      if (hasDirectives) { groups.push(group); group = { agents: [], rules: [] }; hasDirectives = false; }
      group.agents.push(value.toLowerCase());
    } else if ((key === "allow" || key === "disallow") && group.agents.length) {
      hasDirectives = true;
      if (value) group.rules.push({ path: value, allow: key === "allow" });
    }
  }
  groups.push(group);
  const score = (agents: string[]) => Math.max(-1, ...agents.map(agent => agent === "*" ? 0 : "skipwait.me job catalog".includes(agent) ? agent.length : -1));
  const best = Math.max(-1, ...groups.map(entry => score(entry.agents)));
  let length = -1;
  let allowed = true;
  for (const entry of groups.filter(entry => score(entry.agents) === best && best >= 0)) {
    for (const rule of entry.rules) {
      const anchored = rule.path.endsWith("$");
      const value = anchored ? rule.path.slice(0, -1) : rule.path;
      const regex = new RegExp(`^${value.split("*").map(part => part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join(".*")}${anchored ? "$" : ""}`);
      const size = value.replace(/\*/g, "").length;
      if (regex.test(path) && (size > length || (size === length && rule.allow))) { length = size; allowed = rule.allow; }
    }
  }
  // No crawl proceeds under a delay this adapter cannot meet; the existing Lever pacer is separate.
  if (/^crawl-delay\s*:\s*[1-9]/im.test(text)) return false;
  return allowed;
}
