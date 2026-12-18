// A bounded XML reader for public RSS/Personio feeds; no DTD, entity expansion or external fetch.
export type FeedNode = { tag: string; text: string; children: FeedNode[] };
export function feedXml(xml: string): FeedNode {
  if (xml.length > 4 * 1024 * 1024 || /<!DOCTYPE|<!ENTITY/i.test(xml)) throw new Error("invalid_career_xml");
  const root: FeedNode = { tag: "root", text: "", children: [] };
  const stack = [root];
  const parts = xml.match(/<!\[CDATA\[[\s\S]*?\]\]>|<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<[^>]*>|[^<]+/g) ?? [];
  if (parts.join("") !== xml || parts.length > 100_000) throw new Error("invalid_career_xml");
  for (const part of parts) {
    const current = stack[stack.length - 1];
    if (!current) throw new Error("invalid_career_xml");
    if (part.startsWith("<!--") || part.startsWith("<?")) continue;
    if (part.startsWith("<![CDATA[")) { current.text += part.slice(9, -3); continue; }
    if (part.startsWith("</")) {
      if (stack.length <= 1 || part !== `</${current.tag}>`) throw new Error("invalid_career_xml");
      stack.pop();
    } else if (part.startsWith("<")) {
      const match = /^<([A-Za-z_][\w:.-]*)(?:\s+[^<>]*)?\s*\/?>$/.exec(part);
      if (!match || stack.length > 30) throw new Error("invalid_career_xml");
      const node: FeedNode = { tag: match[1], text: "", children: [] };
      current.children.push(node);
      if (!part.endsWith("/>")) stack.push(node);
    } else current.text += part;
  }
  if (stack.length !== 1 || root.children.length !== 1 || root.text.trim()) throw new Error("invalid_career_xml");
  const document = root.children[0];
  if (!document) throw new Error("invalid_career_xml");
  return document;
}
export const feedChildren = (node: FeedNode, tag: string): FeedNode[] => node.children.filter(child => child.tag === tag);
export const feedText = (node: FeedNode, tag: string): string => feedChildren(node, tag)[0]?.text.trim() ?? "";
