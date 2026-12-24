import { extensionJobUrlSchema } from "../shared/extensionHandoff";
import { isProductHost } from "../shared/publicOrigin";
import { canonicalJobUrl, jobShapedUrl, type JobPostingRead } from "./jobPosting";
import { popupCopy, localeFor, type PopupCopy } from "./popupCopy";

export const SKIPWAIT_START_URL = "https://skipwait.me/start";
export const SKIPWAIT_EXPLORE_URL = "https://skipwait.me/explore";

export type ActiveTabInfo = { id?: number; url?: string };

export type PopupEnvironment = {
  queryActiveTab: () => Promise<ActiveTabInfo | undefined>;
  createTab: (url: string) => Promise<void>;
  language: () => string;
  /** Reads the clicked tab's posting through chrome.scripting; absent or null means the page could not be read. */
  readPage?: (tab: ActiveTabInfo) => Promise<JobPostingRead | null>;
};

type PopupElements = {
  app: HTMLElement;
  status: HTMLElement;
  job: HTMLElement;
  jobTitle: HTMLElement;
  jobMeta: HTMLElement;
  jobUrl: HTMLElement;
  jobNote: HTMLElement;
  fallback: HTMLElement;
  fallbackText: HTMLElement;
  roles: HTMLElement;
  rolesLabel: HTMLElement;
  rolesList: HTMLElement;
  rolesMore: HTMLElement;
  anyway: HTMLButtonElement;
  error: HTMLElement;
  errorText: HTMLElement;
  retry: HTMLButtonElement;
  primary: HTMLButtonElement;
  primaryLabel: HTMLElement;
  search: HTMLAnchorElement;
  hint: HTMLElement;
  privacy: HTMLElement;
};

export type PopupController = {
  ready: Promise<void>;
  retry: () => Promise<void>;
};

function requiredElement<T extends Element>(doc: Document, id: string, kind: new () => T): T {
  const element = doc.getElementById(id);
  if (!(element instanceof kind)) {
    throw new Error(`Extension popup is missing #${id}`);
  }
  return element;
}

function collectElements(doc: Document): PopupElements {
  return {
    app: requiredElement(doc, "app", HTMLElement),
    status: requiredElement(doc, "status", HTMLElement),
    job: requiredElement(doc, "job", HTMLElement),
    jobTitle: requiredElement(doc, "job-title", HTMLElement),
    jobMeta: requiredElement(doc, "job-meta", HTMLElement),
    jobUrl: requiredElement(doc, "job-url", HTMLElement),
    jobNote: requiredElement(doc, "job-note", HTMLElement),
    fallback: requiredElement(doc, "fallback", HTMLElement),
    fallbackText: requiredElement(doc, "fallback-text", HTMLElement),
    roles: requiredElement(doc, "roles", HTMLElement),
    rolesLabel: requiredElement(doc, "roles-label", HTMLElement),
    rolesList: requiredElement(doc, "roles-list", HTMLElement),
    rolesMore: requiredElement(doc, "roles-more", HTMLElement),
    anyway: requiredElement(doc, "anyway", HTMLButtonElement),
    error: requiredElement(doc, "error", HTMLElement),
    errorText: requiredElement(doc, "error-text", HTMLElement),
    retry: requiredElement(doc, "retry", HTMLButtonElement),
    primary: requiredElement(doc, "primary", HTMLButtonElement),
    primaryLabel: requiredElement(doc, "primary-label", HTMLElement),
    search: requiredElement(doc, "search", HTMLAnchorElement),
    hint: requiredElement(doc, "hint", HTMLElement),
    privacy: requiredElement(doc, "privacy", HTMLElement),
  };
}

/** The receiver validates the same link again; this only builds the documented /start handoff. */
export function extensionHandoffUrl(sanitizedJobUrl: string): string {
  return `${SKIPWAIT_START_URL}?jobUrl=${encodeURIComponent(sanitizedJobUrl)}&src=ext`;
}

/** Host plus path for the preview; never the query, fragment or credentials. */
export function previewLabel(sanitizedJobUrl: string): string {
  const url = new URL(sanitizedJobUrl);
  return `${url.host}${url.pathname}`;
}

/**
 * Accepts only the shared public-HTTPS job-link contract. SkipWait's own hosts
 * (including the product mirror) count as not-a-job-page, matching the fallback.
 */
export function readableJobUrl(rawTabUrl: string | undefined): string | null {
  if (!rawTabUrl) return null;
  const parsed = extensionJobUrlSchema.safeParse(rawTabUrl);
  if (!parsed.success) return null;
  const hostname = new URL(parsed.data).hostname;
  if (isProductHost(hostname)) return null;
  return parsed.data;
}

/** The two readable lines the popup shows above the link: role, then company and place. */
function postingLines(read: JobPostingRead | null): { title: string; meta: string } {
  if (!read) return { title: "", meta: "" };
  return { title: read.title, meta: [read.company, read.location].filter(Boolean).join(" · ") };
}

export function mountPopup(doc: Document, env: PopupEnvironment): PopupController {
  const copy: PopupCopy = popupCopy(env.language());
  const els = collectElements(doc);
  let handoffUrl: string | null = null;
  let opening = false;
  let opened = false;
  let retryAction: () => Promise<void> = load;

  doc.documentElement.lang = localeFor(env.language());
  doc.title = copy.documentTitle;

  els.jobNote.textContent = copy.jobNote;
  els.retry.textContent = copy.retry;
  els.privacy.textContent = copy.privacy;
  els.hint.textContent = copy.shortcutHint;
  els.anyway.textContent = copy.openAnyway;

  function setBusy(busy: boolean): void {
    if (busy) els.app.setAttribute("aria-busy", "true");
    else els.app.removeAttribute("aria-busy");
  }

  function hidePanels(): void {
    els.job.hidden = true;
    els.fallback.hidden = true;
    els.roles.hidden = true;
    els.rolesMore.hidden = true;
    els.error.hidden = true;
    els.primary.hidden = true;
    els.anyway.hidden = true;
    els.search.hidden = true;
    els.hint.hidden = true;
  }

  function showLoading(): void {
    els.app.dataset.state = "loading";
    setBusy(true);
    hidePanels();
    els.status.textContent = copy.checkingTab;
  }

  function showReady(jobUrl: string, read: JobPostingRead | null, focus: boolean): void {
    handoffUrl = jobUrl;
    const { title, meta } = postingLines(read);
    els.app.dataset.state = "ready";
    setBusy(false);
    hidePanels();
    els.status.textContent = copy.jobReady;
    els.job.hidden = false;
    els.jobTitle.textContent = title;
    els.jobTitle.hidden = title === "";
    els.jobMeta.textContent = meta;
    els.jobMeta.hidden = meta === "";
    els.jobUrl.textContent = previewLabel(jobUrl);
    els.primary.hidden = false;
    els.primary.disabled = false;
    els.primaryLabel.textContent = copy.primaryLabel;
    els.hint.hidden = false;
    if (focus) els.primary.focus();
  }

  /**
   * The page is reachable but is not one posting (a jobs list, a home page). Say so instead of opening SkipWait with a
   * link that cannot resolve, and keep one explicit way forward so a false negative is never a dead end.
   */
  function showNotAJob(jobUrl: string, focus: boolean): void {
    handoffUrl = jobUrl;
    els.app.dataset.state = "notjob";
    setBusy(false);
    hidePanels();
    els.status.textContent = copy.notAJobStatus;
    els.fallback.hidden = false;
    els.fallbackText.textContent = copy.notAJobText;
    els.anyway.hidden = false;
    els.anyway.disabled = false;
    els.search.hidden = false;
    els.search.textContent = copy.searchLink;
    els.search.href = SKIPWAIT_EXPLORE_URL;
    if (focus) els.anyway.focus();
  }


  /**
   * EXTENSION-role-list (owner, Dec 24 2026): a page that holds many roles is not a dead end. The popup shows the roles
   * it read off the page, in the page's own order, and sends the one that is picked. The list is capped at six, and the
   * count in the header is what tells the person the popup read the page rather than the address bar.
   */
  function showRoles(read: JobPostingRead, pageUrl: string, focus: boolean): void {
    handoffUrl = pageUrl;
    els.app.dataset.state = "roles";
    setBusy(false);
    hidePanels();
    els.status.textContent = `${read.roleCount} ${copy.rolesStatus}`;
    els.roles.hidden = false;
    els.rolesLabel.textContent = copy.rolesLabel;
    els.rolesList.replaceChildren();
    for (const role of read.roles) {
      const item = doc.createElement("li");
      const button = doc.createElement("button");
      button.type = "button";
      button.className = "popup__role";
      const title = doc.createElement("span");
      title.className = "popup__role-title";
      title.textContent = role.title;
      const where = doc.createElement("span");
      where.className = "popup__role-where";
      where.textContent = previewLabel(role.url);
      button.append(title, where);
      button.addEventListener("click", () => { void openRole(role.url); });
      item.append(button);
      els.rolesList.append(item);
    }
    const rest = Math.max(0, read.roleCount - read.roles.length);
    els.rolesMore.hidden = rest === 0;
    els.rolesMore.textContent = rest === 0 ? "" : `${rest} ${copy.rolesMore}`;
    // Only when the page holds more roles than the popup shows does the raw link become the way to reach the rest.
    els.anyway.hidden = rest === 0;
    els.anyway.disabled = false;
    els.search.hidden = false;
    els.search.textContent = copy.searchLink;
    els.search.href = SKIPWAIT_EXPLORE_URL;
    if (focus) els.rolesList.querySelector("button")?.focus();
  }

  async function openRole(url: string): Promise<void> {
    const admitted = readableJobUrl(canonicalJobUrl(url));
    if (admitted === null) return;
    handoffUrl = admitted;
    opening = false;
    opened = false;
    await openSkipWait();
  }

  function showFallback(focus: boolean): void {
    handoffUrl = null;
    els.app.dataset.state = "fallback";
    setBusy(false);
    hidePanels();
    els.status.textContent = copy.fallbackStatus;
    els.fallback.hidden = false;
    els.fallbackText.textContent = copy.fallbackText;
    els.search.hidden = false;
    els.search.textContent = copy.searchLink;
    els.search.href = SKIPWAIT_EXPLORE_URL;
    if (focus) els.search.focus();
  }

  function showError(message: string, retry: () => Promise<void>, focus: boolean): void {
    retryAction = retry;
    els.app.dataset.state = "error";
    setBusy(false);
    hidePanels();
    els.status.textContent = "";
    els.error.hidden = false;
    els.errorText.textContent = message;
    els.retry.hidden = false;
    if (focus) els.retry.focus();
  }

  async function openSkipWait(): Promise<void> {
    if (opening || opened || handoffUrl === null) return;
    opening = true;
    els.app.dataset.state = "opening";
    els.error.hidden = true;
    els.primary.hidden = false;
    els.primary.disabled = true;
    els.primaryLabel.textContent = copy.openingLabel;
    els.status.textContent = copy.openingLabel;
    setBusy(true);
    try {
      await env.createTab(extensionHandoffUrl(handoffUrl));
      opened = true;
      els.app.dataset.state = "opened";
      els.error.hidden = true;
      setBusy(false);
      els.primary.hidden = false;
      els.primary.disabled = true;
      els.primaryLabel.textContent = copy.openedLabel;
      els.status.textContent = copy.openedAnnouncement;
    } catch {
      opening = false;
      els.app.dataset.state = "error";
      setBusy(false);
      els.primary.hidden = true;
      els.error.hidden = false;
      els.errorText.textContent = copy.openError;
      els.retry.hidden = false;
      els.hint.hidden = true;
      els.status.textContent = "";
      retryAction = openSkipWait;
      els.primaryLabel.textContent = copy.primaryLabel;
      els.retry.focus();
    }
  }

  async function load(): Promise<void> {
    showLoading();
    try {
      const tab = await env.queryActiveTab();
      if (!tab) {
        showError(copy.tabError, load, true);
        return;
      }
      const admitted = readableJobUrl(tab.url);
      if (admitted === null) {
        showFallback(true);
        return;
      }
      let read: JobPostingRead | null = null;
      try {
        read = (await env.readPage?.(tab)) ?? null;
      } catch {
        read = null;
      }
      // The page's own canonical address is only used when it stays on this tab's host; canonicalJobUrl checks that,
      // and the receiver validates whatever comes out of it again.
      const canonical = canonicalJobUrl(admitted, read?.canonical ?? "");
      const usable = readableJobUrl(canonical) ?? admitted;
      // A page that could not be read falls back to the address alone: a posting path or job-id still counts, a list
      // or home page does not, so a refused script never hides a real posting and never invents one either.
      const isPosting = read === null ? jobShapedUrl(usable) : read.isJobPosting;
      if (!isPosting) {
        if (read !== null && read.roles.length > 0) {
          showRoles(read, usable, true);
          return;
        }
        showNotAJob(usable, true);
        return;
      }
      showReady(usable, read, true);
    } catch {
      showError(copy.tabError, load, true);
    }
  }

  els.primary.addEventListener("click", () => {
    void openSkipWait();
  });

  els.anyway.addEventListener("click", () => {
    void openSkipWait();
  });

  els.retry.addEventListener("click", () => {
    void retryAction();
  });

  const ready = load();

  return {
    ready,
    retry: () => retryAction(),
  };
}
