import { mountPopup, type ActiveTabInfo } from "./popup";
import { readJobPostingInPage, type JobPostingRead } from "./jobPosting";

type ExtensionTabsApi = {
  query: (queryInfo: { active: boolean; currentWindow: boolean }) => Promise<readonly ActiveTabInfo[]>;
  create: (createProperties: { url: string }) => Promise<unknown>;
};

type ExtensionScriptingApi = {
  executeScript: (injection: {
    target: { tabId: number };
    func: () => JobPostingRead;
  }) => Promise<readonly { result?: JobPostingRead }[]>;
};

type ExtensionGlobal = {
  tabs: ExtensionTabsApi;
  scripting?: ExtensionScriptingApi;
  i18n?: { getUILanguage?: () => string };
};

type ExtensionScope = {
  browser?: ExtensionGlobal;
  chrome?: ExtensionGlobal;
  navigator?: { language?: string };
};

function extensionApi(): ExtensionGlobal | undefined {
  const scope = globalThis as ExtensionScope;
  return scope.browser ?? scope.chrome;
}

function browserLanguage(): string {
  const api = extensionApi();
  try {
    const language = api?.i18n?.getUILanguage?.();
    if (language) return language;
  } catch {
    // Fall through to the browser UI locale exposed by the page.
  }
  return (globalThis as ExtensionScope).navigator?.language ?? "en";
}

/**
 * Reads the clicked tab's posting. activeTab grants this tab for the click that opened the popup, and nothing else:
 * there are no host permissions, no content scripts and no background worker, so nothing runs until a click and
 * nothing survives it. A refusal returns null and the popup falls back to reading the address alone.
 */
async function readPage(api: ExtensionGlobal, tab: ActiveTabInfo): Promise<JobPostingRead | null> {
  if (typeof tab.id !== "number" || !api.scripting) return null;
  try {
    const [injection] = await api.scripting.executeScript({ target: { tabId: tab.id }, func: readJobPostingInPage });
    return injection?.result ?? null;
  } catch {
    return null;
  }
}

function start(): void {
  const api = extensionApi();
  if (!api) return;
  mountPopup(document, {
    language: browserLanguage,
    queryActiveTab: async () => {
      const tabs = await api.tabs.query({ active: true, currentWindow: true });
      return tabs[0];
    },
    createTab: async url => {
      await api.tabs.create({ url });
    },
    readPage: async tab => readPage(api, tab),
  });
}

start();
