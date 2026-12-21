// The API contracts live with the server (backend/src/types.ts). They are
// imported as types only, so nothing from the server is bundled into the site.
export type {
  DiscoveredCompany,
  JobLinkDetails,
  ReferrerPresence,
  SearchCompany,
  SearchJob,
  SearchKind,
  SearchResult,
} from "../../../backend/src/types";
