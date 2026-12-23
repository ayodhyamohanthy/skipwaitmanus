// Common long and short names for directory companies, keyed by directory slug
// (D-174 company search). Static on purpose: no table, no migration. A company
// with no other common name is absent.
export const COMPANY_NAME_ALIASES: Readonly<Record<string, readonly string[]>> = {
  tcs: ["Tata Consultancy Services", "Tata Consultancy", "Tata"],
  "go-neutrinos": ["Go Neutrinos", "GoNeutrinos", "Neutrinos"],
  skipwait: ["SkipWait", "Skip Wait"],
  openai: ["Open AI", "OpenAI"],
  servicenow: ["Service Now", "ServiceNow"],
  cognizant: ["CTS", "Cognizant Technology Solutions"],
  ibm: ["International Business Machines"],
  "societe-generale": ["SocGen", "Soc Gen", "Société Générale", "Societe Generale"],
  sofi: ["Social Finance", "SoFi", "So Fi"],
  ford: ["Ford Motor Company", "Ford Motors"],
  maersk: ["Moller Maersk", "A.P. Moller - Maersk", "AP Moller Maersk"],
  mongodb: ["Mongo DB", "Mongo", "MongoDB"],
  citiustech: ["Citius Tech", "CitiusTech"],
  "korn-ferry": ["Kornferry", "Korn Ferry"],
  blackrock: ["Black Rock", "BlackRock"],
  capgemini: ["Cap Gemini", "Capgemini"],
  "1password": ["1 Password", "OnePassword", "One Password"],
  hashicorp: ["Hashi Corp"],
  blackstone: ["Black Stone"],
  "bnp-paribas": ["BNP", "BNP Paribas"],
  // PERF/SEARCH alias abbreviations (owner, 21 Dec 2026): the shorthand people in the industry actually type.
  // A company whose shorthand is not here answers nothing rather than something wrong, which is the rule this
  // table exists to keep: no alias, no confident wrong company.
  "jpmorgan-chase": ["JPMC", "JP Morgan", "JP Morgan Chase", "Morgan Chase", "JPM"],
  "goldman-sachs": ["GS", "Goldman"],
  "bank-of-america": ["BofA", "BoA", "BAC", "Bank of America Corp"],
  "morgan-stanley": ["MS", "Morgan Stanley Smith Barney"],
};
