// The executable half of "moved" (D-167 (3), GOAL_UI_COVERAGE.md section 1.7):
// a moved page exports GOAL_PAGE = { goalLine } and its test calls
// assertGoalPage(container, GOAL_PAGE). The contract fails unless the render
// has exactly one h1 with the goal line and exactly one next-step region holding
// the page's single black commit. The old kit stylesheet is gone (D-332), so
// there is no kit-class check any more.
import { GOAL_NEXT_STEP_HEADING_ID } from "@/components/goal/GoalNextStep";

export interface GoalPageContract {
  goalLine: string;
  /** The page's own short browser title (WCAG 2.4.2). When given, document.title must carry it. */
  title?: string;
}

const NEXT_STEP_SELECTOR = `section[aria-labelledby="${GOAL_NEXT_STEP_HEADING_ID}"]`;

/** The static <title> every route started with: a page must never keep it. */
const LANDING_DEFAULT_TITLE = "Search jobs and ask a verified employee for a referral — skipwait.me";

export function assertGoalPage(container: HTMLElement, contract: GoalPageContract): void {
  const h1s = Array.from(container.querySelectorAll("h1"));
  if (h1s.length !== 1) throw new Error(`goal page: expected exactly one h1, found ${h1s.length}`);
  const actualLine = (h1s[0].textContent ?? "").trim();
  if (actualLine !== contract.goalLine) {
    throw new Error(`goal page: h1 is "${actualLine}", expected the goal line "${contract.goalLine}"`);
  }

  // WCAG 2.4.2: the page names itself. A real goal route must never keep the
  // landing page's default title. (jsdom starts with an empty title, so an
  // empty one is only a failure once a page has mounted in the browser; the
  // route-level title test in pages/goal/pageIdentity.test.tsx pins that every
  // route sets its own distinct title.)
  const title = (typeof document !== "undefined" ? document.title : "").trim();
  if (title === LANDING_DEFAULT_TITLE) {
    throw new Error(`goal page: document.title is "${title}", expected this page's own title`);
  }
  if (contract.title && !title.startsWith(`${contract.title} · `)) {
    throw new Error(`goal page: document.title is "${title}", expected it to start with "${contract.title} · "`);
  }

  const regions = Array.from(container.querySelectorAll(NEXT_STEP_SELECTOR));
  if (regions.length !== 1) throw new Error(`goal page: expected exactly one "Your next step" block, found ${regions.length}`);

  const primaries = Array.from(container.querySelectorAll("[data-g-primary]"));
  if (primaries.length !== 1) throw new Error(`goal page: expected exactly one black commit (data-g-primary), found ${primaries.length}`);
  if (!regions[0].contains(primaries[0])) {
    throw new Error('goal page: the black commit must sit inside the "Your next step" block');
  }
}
