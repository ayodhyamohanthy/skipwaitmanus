import { mountPopup, type ActiveTabInfo } from "./popup";

type ExtensionTabsApi = {
  query: (queryInfo: { active: boolean; currentWindow: boolean }) => Promise<readonly ActiveTabInfo[]>;
  create: (createProperties: { url: string }) => Promise<unknown>;
};

type ExtensionGlobal = {
  tabs: ExtensionTabsApi;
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
  });
}

start();
