import { z } from "zod";
import { careerJob, type CareerBoard } from "./careerJson";
import { feedChildren, feedText, feedXml } from "./careerXml";
import { plainTextSnippet } from "./plainText";

export function parsePersonioBoard(xml: string, origin: string): CareerBoard {
  const root = feedXml(xml);
  if (root.tag !== "workzag-jobs") throw new Error("invalid_personio_feed");
  const rows = feedChildren(root, "position");
  const names = Array.from(new Set(rows.map(row => plainTextSnippet(feedText(row, "subcompany"), 300)).filter(Boolean)));
  return { name: names.length === 1 ? names[0] : undefined, jobs: rows.map(row => {
    const id = z.string().regex(/^\d+$/).parse(feedText(row, "id"));
    const locations = [feedText(row, "office"), ...feedChildren(row, "additionalOffices").flatMap(offices => feedChildren(offices, "office").map(office => office.text.trim()))].filter(Boolean);
    return careerJob({ id, title: z.string().min(1).parse(feedText(row, "name")), url: `${origin}/job/${id}`,
      locations, location: locations.join("; "), department: feedText(row, "department"), date: feedText(row, "createdAt"),
      description: feedChildren(row, "jobDescriptions").flatMap(group => feedChildren(group, "jobDescription").map(description => feedText(description, "value"))).join(" "),
    });
  }) };
}
export function parseTeamtailorBoard(xml: string): CareerBoard {
  const root = feedXml(xml);
  const channel = feedChildren(root, "channel")[0];
  if (root.tag !== "rss" || !channel) throw new Error("invalid_teamtailor_feed");
  const name = z.string().min(1).max(300).parse(plainTextSnippet(feedText(channel, "title"), 300));
  return { name, jobs: feedChildren(channel, "item").map(row => {
    const link = feedText(row, "link");
    const locations = feedChildren(row, "tt:locations").flatMap(group => feedChildren(group, "tt:location").map(location =>
      [feedText(location, "tt:city") || feedText(location, "tt:name"), feedText(location, "tt:country")].filter(Boolean).join(", "),
    )).filter(Boolean);
    return careerJob({ id: feedText(row, "guid") || link, title: z.string().min(1).parse(feedText(row, "title")), url: link,
      locations, location: locations.join("; "), mode: feedText(row, "remoteStatus"), department: feedText(row, "tt:department"),
      description: feedText(row, "description"), date: feedText(row, "pubDate"),
    });
  }) };
}
