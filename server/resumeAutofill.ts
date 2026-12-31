import { classifyJobFunction } from "../shared/jobFunctionClassifier";
import type { ReferralLevel } from "../shared/planFamily";
import {
  RESUME_AUTOFILL_LIMITS,
  resumeAutofillResponseSchema,
  type ResumeAutofillSuggestions,
} from "../shared/resumeAutofill";

type Section = "header" | "summary" | "experience" | "skills" | "excluded";
const SECTION_NAMES: readonly [RegExp, Section][] = [
  [/^(?:professional )?(?:summary|profile|about me|objective)$/i, "summary"],
  [/^(?:(?:professional|work|employment) )?(?:experience|history)$|^(?:achievements|accomplishments|projects|selected projects)$/i, "experience"],
  [/^(?:(?:technical|core|professional) )?(?:skills|competencies)$|^(?:technologies|tech stack|tools|programming languages)$/i, "skills"],
  [/^(?:education|qualifications|certifications?|courses?|publications?|references|interests|personal details|contact|volunteering|previous roles|past roles)$/i, "excluded"],
];
const SKILLS = [
  "JavaScript", "TypeScript", "Java", "Python", "R", "Go", "Rust", "C", "C++", "C#", "Ruby", "PHP", "Swift", "Kotlin", "Scala", "SQL", "HTML", "CSS",
  "React", "React Native", "Angular", "Vue", "Node.js", "Next.js", ".NET", "Django", "Flask", "Spring", "GraphQL", "REST", "API", "APIs",
  "PostgreSQL", "MySQL", "MongoDB", "Redis", "SQLite", "Snowflake", "BigQuery", "Spark", "Hadoop", "Kafka", "Airflow", "dbt",
  "AWS", "Azure", "GCP", "Docker", "Kubernetes", "Terraform", "Linux", "Git", "CI/CD", "Jenkins", "GitHub Actions",
  "Pandas", "NumPy", "scikit-learn", "TensorFlow", "PyTorch", "Machine learning", "Data analysis", "Statistics", "Tableau", "Power BI", "Excel",
  "Figma", "Sketch", "Adobe Photoshop", "Adobe Illustrator", "User research", "Interaction design", "Prototyping", "Accessibility",
  "SEO", "SEM", "Google Analytics", "Content marketing", "Digital marketing", "Salesforce", "HubSpot", "CRM", "Copywriting",
  "Project management", "Product management", "Agile", "Scrum", "Jira", "Financial modeling", "Financial reporting", "Accounting", "Budgeting",
  "Recruiting", "Talent acquisition", "Payroll", "Supply chain", "Procurement", "Customer support", "Customer success", "Stakeholder management",
] as const;
const SKILL_LOOKUP = new Map(SKILLS.map(skill => [skill.toLowerCase(), skill]));
const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufffd]/;
const INSTRUCTION = /\b(?:ignore|disregard|override|pretend|fabricate|invent|system prompt|instructions?|chatgpt|password|secret|api key|please|must|should|you|your|delete|reveal|obey)\b|\bassistant\s*(?:message|response|:)|\b(?:return|output|respond|suggest)\s+(?:only|json|that|the following)|<\/?[a-z][^>]*>/i;
// Constructors preserve Unicode property matching under the repository's default TypeScript target.
const CONTACT = new RegExp(String.raw`@|https?:|www\.|(?<![\p{L}\p{N}])[\p{L}\p{N}-]+\.[\p{L}]{2,63}(?![\p{L}])|\b(?:e-?mail|phone|mobile|telephone|contact|address|linkedin|github|passport|ssn|aadhaar|date of birth|born|nationality|marital|visa|salary|name)\s*[:=]|\+\s*\d|\d[\d ()-]{6,}\d`, "iu");
const ROLE_NOUN = /\b(?:engineer|developer|programmer|architect|designer|researcher|scientist|analyst|manager|director|officer|president|recruiter|accountant|auditor|consultant|specialist|marketer|copywriter|administrator|assistant|intern|trainee|apprentice|executive|lead|head)\b/i;
const NOT_ROLE = /\b(?:degree|bachelor|master|phd|ph\.d|university|college|student|studied|course|certificate|certified|previous|former|formerly|past|prior|aspiring|aspire|seeking|desired|target|interested|interest|want|worked|was|responsible|experience|years?|including|include|mentions?)\b/i;
const ACTION = new RegExp(String.raw`^(?:built|developed|designed|implemented|delivered|launched|shipped|reduced|increased|improved|automated|optimized|optimised|created|migrated|integrated|deployed|scaled|streamlined|resolved|eliminated|saved|achieved|conçu|développé|réduit|amélioré|diseñé|desarrollé|reduje|mejoré)(?![\p{L}\p{N}_])`, "iu");
const PERSONAL = /\b(?:my name|i am|i'm|age|birthday|birth|lives?|resides?|home|street|road|avenue|postcode|zip code|married|single|citizen|citizenship|nationality|religion|gender|male|female|he|she|him|her|mr|mrs|ms|dr|professor|mentor(?:ed)?|coach(?:ed)?|hired|recruited|degree|bachelor|master|phd)\b/i;
const BULLET = /^(?:[-*•●▪◦‣–—]|\d+[.)])\s+/;
const NAME_LINE = new RegExp(String.raw`^(?:name\s*:\s*)?[\p{L}]+(?:[ '-][\p{L}]+){1,3}$`, "iu");
const CAPITAL_WORDS = new RegExp(String.raw`(?<![\p{L}\p{N}])\p{Lu}[\p{L}\p{N}.+#-]*`, "gu");

function sectionOf(line: string): Section | null {
  const heading = line.replace(/:\s*$/, "");
  return SECTION_NAMES.find(([pattern]) => pattern.test(heading))?.[1] ?? null;
}

/** A title must be a headline or explicitly current employment, never a document-wide keyword hit. */
function titleOf(line: string): string | null {
  let title = line.replace(/^(?:headline|current (?:role|title|position)|job title)\s*:\s*/i, "");
  title = title.split(/\s+(?:at|@)\s+|\s*[|–—]\s*/i)[0] ?? "";
  title = title.replace(/\s*\(?\b(?:present|current)\b\)?\s*$/i, "").trim();
  const plainTitle = title.replace(/\b(?:Sr|Jr)\.|\b(?:Node|Next)\.js\b|\.NET\b/gi, "");
  if (title.length > 100 || title.split(/\s+/).length > 12 || /\d|[.!?;]/.test(plainTitle)) return null;
  if (!ROLE_NOUN.test(title) || NOT_ROLE.test(title) || CONTACT.test(plainTitle)) return null;
  // A sentence or request containing a role is not a headline.
  if (/\b(?:i|we|you|they|love|enjoy|please|become|looking|will|can|should|must|as|with|for|and)\b|\s\/\s|&/i.test(title)) return null;
  return classifyJobFunction(title) ? title : null;
}
function levelOf(title: string): ReferralLevel | null {
  const early = /\b(?:intern|junior|jr\.?|entry[- ]level|graduate|trainee|apprentice)\b/i.test(title);
  const mid = /\b(?:mid[- ]level|intermediate)\b/i.test(title);
  const executive = !/\bassistant\b/i.test(title) && /\b(?:director|head of|vice president|president|chief [a-z ]+ officer|ceo|cto|cfo|coo|cpo|cio|cmo)\b/i.test(title);
  const senior = !executive && /\b(?:senior|sr\.?|staff|principal|lead)\b/i.test(title);
  const levels: ReferralLevel[] = [];
  if (early) levels.push("early");
  if (mid) levels.push("mid");
  if (senior) levels.push("senior");
  if (executive) levels.push("executive");
  return levels.length === 1 ? levels[0] ?? null : null;
}

/**
 * RESUME-years-prose: a stated total is often a sentence, not a column - "Product designer with 8 years of
 * experience across fintech and SaaS. Leads end-to-end design ..." is the only mention of years in a real
 * resume, and the old shape required the phrase to end the line, so it read nothing.
 *
 * Three rules keep that widening from inventing a number:
 *  - approximate and ranged totals stay fatal ("over", "around", "8+", "5-8", "at least"), checked before
 *    anything else so "Over 8 years of experience" cannot slip through as prose;
 *  - a number that belongs to somebody else is not the candidate's: a third party named immediately before
 *    the phrase ("a team with 20 years of experience", "clients with 15 years") disqualifies the line;
 *  - a total stated in the summary outranks one stated in body prose, because the summary is the part of a
 *    resume that speaks about the candidate as a whole while a body line is usually about one engagement.
 */
// RESUME-years-floor: "8+ years" is a stated floor, and a floor is a total - the candidate is claiming at
// least eight, so eight is what they stated. A range ("8-10", "8 to 10") is not: it names two numbers and
// picking one is the guess this parser refuses to make, so ranges stay fatal. The old pattern read neither,
// because "8+" and "8-10" simply did not match the shape - a decision by omission, which is not a decision.
const APPROXIMATE = /\b(?:over|under|nearly|almost|about|approximately|around|up to|at least|more than|less than|minimum|maximum|combined)\b|\d\s*[-–—]|\d\s*(?:to|through)\s*\d/i;
// A third party is a plural role noun, a singular one behind a determiner, or a collective: "a team with
// 20 years", "5 designers with 8 years", "clients with 15 years", "the agency has 20 years". A singular role
// noun on its own is the candidate describing themselves - "Product designer with 8 years of experience" - and
// must never be read as somebody else, which is exactly what a blanket noun list did on the first pass here.
const THIRD_PARTY = new RegExp(
  "\\b(?:teams|colleagues|candidates|engineers|designers|developers|clients|customers|partners|vendors|reports|staff|mentees|people|folks|managers)\\s+(?:with|of|who\\s+have)\\s+\\d{1,2}(?:\\.\\d)?\\s+years?"
  + "|\\b(?:a|an|the|our|their|his|her|its|my|many|several|some|\\d+|two|three|four|five|six|seven|eight|nine|ten)\\s+(?:team|colleague|candidate|engineer|designer|developer|client|customer|partner|vendor|report|mentee|person|manager)\\s+(?:with|of|who\\s+(?:has|have)|has|have)\\s+\\d{1,2}(?:\\.\\d)?\\s+years?"
  + "|\\b(?:company|companies|firm|agency|studio|organi[sz]ation)\\s+(?:has|have|with|of)\\s+\\d{1,2}(?:\\.\\d)?\\s+years?",
  "i");
const LABELED_TOTAL = /^(?:total|overall)(?: (?:professional|work|industry))? experience\s*:\s*(\d{1,2}(?:\.\d)?)\s*\+?\s*years?/i;
const STATED_TOTAL = /(?:^|\bwith\s+|\bof\s+)(\d{1,2}(?:\.\d)?)\s*\+?\s*years?\s+of\s+(?:(?:total|overall|professional|work|industry)\s+)?experience\b/i;

type YearsRead = { readonly kind: "none" } | { readonly kind: "fatal" } | { readonly kind: "value"; readonly value: number };

function readYears(lines: readonly string[]): YearsRead {
  const values = new Set<number>();
  for (const line of lines) {
    if (line.length > 500 || CONTROL.test(line) || INSTRUCTION.test(line) || CONTACT.test(line)) continue;
    // Deliberately no date arithmetic, ranges, lower bounds, or skill/domain tenure.
    const mentions = /\byears?\s+of\s+(?:(?:total|overall|professional|work|industry)\s+)?experience\b|^(?:total|overall)(?: (?:professional|work|industry))? experience\s*:/i.test(line);
    if (!mentions) continue;
    if (APPROXIMATE.test(line)) return { kind: "fatal" };
    if (THIRD_PARTY.test(line)) continue;
    // Two figures in one line ("3 years of experience and 2 years of consulting") cannot be attributed to a
    // single total, so the line is not evidence. This is what keeps the prose widening from turning a sentence
    // that adds two tenures into a number.
    if ((line.match(/\d{1,2}(?:\.\d)?\s*\+?\s*years?/gi) ?? []).length > 1) continue;
    const match = LABELED_TOTAL.exec(line) ?? STATED_TOTAL.exec(line);
    // A mention in a shape this parser does not accept - skill-specific tenure such as "5 years of
    // experience in Java" is now prose and does match, but "5 years of Java experience" does not - is not
    // evidence of a total, so it is skipped rather than discarding the values already found.
    if (!match) continue;
    const value = Number(match[1]);
    if (value > 80) return { kind: "fatal" };
    values.add(value);
  }
  if (values.size === 0) return { kind: "none" };
  return values.size === 1 ? { kind: "value", value: values.values().next().value as number } : { kind: "fatal" };
}

function yearsOf(summaryLines: readonly string[], bodyLines: readonly string[]): number | null {
  const summary = readYears(summaryLines);
  if (summary.kind === "fatal") return null;
  if (summary.kind === "value") return summary.value;
  const body = readYears(bodyLines);
  return body.kind === "value" ? body.value : null;
}
function addSkills(line: string, output: string[], seen: Set<string>): void {
  const list = line.replace(BULLET, "").replace(/^(?:(?:technical|core|professional) )?(?:skills|competencies|technologies|tech stack|tools|programming languages)\s*:\s*/i, "");
  for (const item of list.split(/[,;|•·]|\s+\/\s+/)) {
    const value = item.trim().replace(/\s*\((?:advanced|intermediate|beginner|expert|proficient)\)\s*$/i, "");
    const skill = SKILL_LOOKUP.get(value.toLowerCase());
    // Short, ambiguous language names need their actual spelling, not prose such as “go”.
    if (!skill || ((skill === "R" || skill === "Go" || skill === "C") && value !== skill)) continue;
    const key = skill.toLowerCase();
    if (!seen.has(key) && output.length < RESUME_AUTOFILL_LIMITS.skills) {
      seen.add(key);
      output.push(skill);
    }
  }
}
function isHighlight(line: string, names: readonly string[]): boolean {
  if (line.length > RESUME_AUTOFILL_LIMITS.highlightCharacters || CONTACT.test(line) || PERSONAL.test(line)) return false;
  const content = line.replace(BULLET, "");
  if (!ACTION.test(content) || content.split(/\s+/).length < 5) return false;
  if (names.some(name => line.toLowerCase().includes(name))) return false;
  // Unknown proper nouns could be people, employers or places. Prefer omission over leaking one.
  const remainder = content.replace(/^\S+\s*/, "");
  const capitals = remainder.match(CAPITAL_WORDS) ?? [];
  return capitals.every(word => SKILL_LOOKUP.has(word.toLowerCase()));
}

/** Pure, bounded, suggestion-only extraction; the source text never leaves this function. */
export function deriveResumeAutofill(text: string): ResumeAutofillSuggestions {
  const empty: ResumeAutofillSuggestions = { jobFunction: null, levelBand: null, yearsExperience: null, topSkills: [], suggestedHighlights: [] };
  if (text.length > RESUME_AUTOFILL_LIMITS.textCharacters) return empty;
  const lines = text.split(/\r\n?|\n/).map(line => line.trim()).filter(Boolean);
  const titles: string[] = [];
  const experienceLines: string[] = [];
  const summaryLines: string[] = [];
  const names: string[] = [];
  const topSkills: string[] = [];
  const suggestedHighlights: string[] = [];
  const skillsSeen = new Set<string>();
  const highlightsSeen = new Set<string>();
  let section: Section = "header";
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    const heading = sectionOf(line);
    if (heading) { section = heading; continue; }
    if (line.length > 500 || CONTROL.test(line) || INSTRUCTION.test(line)) continue;
    if (section === "header" && !ROLE_NOUN.test(line) && NAME_LINE.test(line)) {
      names.push(line.replace(/^name\s*:\s*/i, "").toLowerCase());
    }
    if (section !== "excluded" && section !== "skills") experienceLines.push(line);
    if (section === "header") summaryLines.push(line);
    const explicitTitle = /^(?:headline|current (?:role|title|position)|job title)\s*:/i.test(line);
    const nextLine = lines[index + 1] ?? "";
    const currentEmployment = section === "experience" && (
      /\b(?:present|current)\)?$/i.test(line) ||
      /^(?:(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\s+)?(?:19|20)\d{2}\s*[-–—].*\b(?:present|current)\b/i.test(nextLine)
    );
    if (section !== "excluded" && section !== "skills" && (explicitTitle || currentEmployment || (section === "header" && index < 8))) {
      const title = titleOf(line);
      if (title) titles.push(title);
    }
    const skillLabel = /^(?:(?:technical|core|professional) )?(?:skills|competencies|technologies|tech stack|tools|programming languages)\s*:/i.test(line);
    if (section === "skills" || skillLabel) addSkills(line, topSkills, skillsSeen);
    if (section === "experience" && suggestedHighlights.length < RESUME_AUTOFILL_LIMITS.highlights && isHighlight(line, names)) {
      const key = line.toLowerCase();
      if (!highlightsSeen.has(key)) { highlightsSeen.add(key); suggestedHighlights.push(line); }
    }
  }
  const functions = new Set(titles.map(classifyJobFunction));
  const levels = new Set(titles.map(levelOf));
  return resumeAutofillResponseSchema.parse({
    jobFunction: functions.size === 1 ? functions.values().next().value ?? null : null,
    levelBand: levels.size === 1 ? levels.values().next().value ?? null : null,
    yearsExperience: yearsOf(summaryLines, experienceLines),
    topSkills,
    suggestedHighlights,
  });
}
