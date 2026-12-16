import { extensionJobUrlSchema } from "../shared/extensionHandoff";
import { isProductHost } from "../shared/publicOrigin";
import { popupCopy, localeFor, type PopupCopy } from "./popupCopy";

export const SKIPWAIT_START_URL = "https://skipwait.me/start";
export const SKIPWAIT_EXPLORE_URL = "https://skipwait.me/explore";

export type ActiveTabInfo = { url?: string };

export type PopupEnvironment = {
  queryActiveTab: () => Promise<ActiveTabInfo | undefined>;
  createTab: (url: string) => Promise<void>;
  language: () => string;
};

type PopupElements = {
  app: HTMLElement;
  status: HTMLElement;
  job: HTMLElement;
  jobUrl: HTMLElement;
  jobNote: HTMLElement;
  fallback: HTMLElement;
  fallbackText: HTMLElement;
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
    jobUrl: requiredElement(doc, "job-url", HTMLElement),
    jobNote: requiredElement(doc, "job-note", HTMLElement),
    fallback: requiredElement(doc, "fallback", HTMLElement),
    fallbackText: requiredElement(doc, "fallback-text", HTMLElement),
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

export function mountPopup(doc: Document, env: PopupEnvironment): PopupController {
  const copy: PopupCopy = popupCopy(env.language());
  const els = collectElements(doc);
  let sanitizedJobUrl: string | null = null;
  let opening = false;
  let opened = false;
  let retryAction: () => Promise<void> = load;

  doc.documentElement.lang = localeFor(env.language());
  doc.title = copy.documentTitle;

  els.jobNote.textContent = copy.jobNote;
  els.retry.textContent = copy.retry;
  els.privacy.textContent = copy.privacy;
  els.hint.textContent = copy.shortcutHint;

  function setBusy(busy: boolean): void {
    if (busy) els.app.setAttribute("aria-busy", "true");
    else els.app.removeAttribute("aria-busy");
  }

  function hidePanels(): void {
    els.job.hidden = true;
    els.fallback.hidden = true;
    els.error.hidden = true;
    els.primary.hidden = true;
    els.search.hidden = true;
    els.hint.hidden = true;
  }

  function showLoading(): void {
    els.app.dataset.state = "loading";
    setBusy(true);
    hidePanels();
    els.status.textContent = copy.checkingTab;
  }

  function showReady(jobUrl: string, focus: boolean): void {
    sanitizedJobUrl = jobUrl;
    els.app.dataset.state = "ready";
    setBusy(false);
    hidePanels();
    els.status.textContent = copy.jobReady;
    els.job.hidden = false;
    els.jobUrl.textContent = previewLabel(jobUrl);
    els.primary.hidden = false;
    els.primary.disabled = false;
    els.primaryLabel.textContent = copy.primaryLabel;
    els.hint.hidden = false;
    if (focus) els.primary.focus();
  }

  function showFallback(focus: boolean): void {
    sanitizedJobUrl = null;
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
    if (opening || opened || sanitizedJobUrl === null) return;
    opening = true;
    els.app.dataset.state = "opening";
    els.error.hidden = true;
    els.job.hidden = false;
    els.primary.hidden = false;
    els.primary.disabled = true;
    els.primaryLabel.textContent = copy.openingLabel;
    els.status.textContent = copy.openingLabel;
    setBusy(true);
    try {
      await env.createTab(extensionHandoffUrl(sanitizedJobUrl));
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
      const jobUrl = readableJobUrl(tab.url);
      if (jobUrl === null) {
        showFallback(true);
        return;
      }
      showReady(jobUrl, true);
    } catch {
      showError(copy.tabError, load, true);
    }
  }

  els.primary.addEventListener("click", () => {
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
