import { afterEach, describe, expect, it, vi } from "vitest";
import { ASK_NOTE_LIMIT, ASK_PREFILL_KEY, ASK_PREFILL_TTL_MS, clearAskPrefill, readAskPrefill, saveAskPrefill } from "./askPrefill";

function memoryStorage() {
  const values = new Map<string, string>();
  return {
    values,
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value); },
    removeItem: (key: string) => { values.delete(key); },
  };
}

const throwingStorage = {
  getItem: () => { throw new Error("blocked"); },
  setItem: () => { throw new Error("blocked"); },
  removeItem: () => { throw new Error("blocked"); },
};

describe("ask prefill hand-off", () => {
  it("round-trips a trimmed draft within its lifetime", () => {
    const storage = memoryStorage();
    expect(saveAskPrefill({ companySlug: "wipro", targetRoleUrl: "  https://careers.wipro.com/jobs/1 ", note: "  Strong fit.  " }, storage, 1_000)).toBe(true);
    expect(readAskPrefill(storage, 1_000 + ASK_PREFILL_TTL_MS)).toEqual({ companySlug: "wipro", targetRoleUrl: "https://careers.wipro.com/jobs/1", note: "Strong fit.", savedAt: 1_000 });
  });

  it("round-trips an optional opportunityId when provided", () => {
    const storage = memoryStorage();
    expect(saveAskPrefill({ companySlug: "wipro", targetRoleUrl: "https://careers.wipro.com/jobs/1", note: "Strong fit.", opportunityId: 42 }, storage, 1_000)).toBe(true);
    expect(readAskPrefill(storage, 1_000)).toEqual({ companySlug: "wipro", targetRoleUrl: "https://careers.wipro.com/jobs/1", note: "Strong fit.", savedAt: 1_000, opportunityId: 42 });
  });

  it("rejects non-integer, negative, or non-number opportunityId", () => {
    const storage = memoryStorage();
    expect(saveAskPrefill({ companySlug: "wipro", targetRoleUrl: "https://careers.wipro.com/jobs/1", note: "Strong fit.", opportunityId: 42.5 as any }, storage, 1)).toBe(false);
    expect(saveAskPrefill({ companySlug: "wipro", targetRoleUrl: "https://careers.wipro.com/jobs/1", note: "Strong fit.", opportunityId: 0 }, storage, 1)).toBe(false);
    expect(saveAskPrefill({ companySlug: "wipro", targetRoleUrl: "https://careers.wipro.com/jobs/1", note: "Strong fit.", opportunityId: -5 }, storage, 1)).toBe(false);
    expect(saveAskPrefill({ companySlug: "wipro", targetRoleUrl: "https://careers.wipro.com/jobs/1", note: "Strong fit.", opportunityId: "42" as any }, storage, 1)).toBe(false);
    storage.setItem(ASK_PREFILL_KEY, JSON.stringify({ companySlug: "wipro", targetRoleUrl: "https://a.b/c", note: "Fit", savedAt: 1, opportunityId: 1.5 }));
    expect(readAskPrefill(storage, 1)).toBeNull();
    storage.setItem(ASK_PREFILL_KEY, JSON.stringify({ companySlug: "wipro", targetRoleUrl: "https://a.b/c", note: "Fit", savedAt: 1, opportunityId: -1 }));
    expect(readAskPrefill(storage, 1)).toBeNull();
  });

  it("round-trips an unresolved-company draft", () => {
    const storage = memoryStorage();
    expect(saveAskPrefill({ companySlug: null, targetRoleUrl: "https://careers.example.com/jobs/1", note: "Strong fit." }, storage, 1)).toBe(true);
    expect(readAskPrefill(storage, 1)?.companySlug).toBeNull();
  });

  it("keeps reason-only input but refuses a completely empty draft", () => {
    const storage = memoryStorage();
    expect(saveAskPrefill({ companySlug: null, targetRoleUrl: "", note: "  Strong fit.  " }, storage, 1)).toBe(true);
    expect(readAskPrefill(storage, 1)?.note).toBe("Strong fit.");
    clearAskPrefill(storage);
    expect(saveAskPrefill({ companySlug: null, targetRoleUrl: " ", note: " " }, storage, 1)).toBe(false);
    expect(readAskPrefill(storage, 1)).toBeNull();
  });

  it("caps the note at the composer limit", () => {
    const storage = memoryStorage();
    saveAskPrefill({ companySlug: "tcs", targetRoleUrl: "https://tcs.com/careers/1", note: "x".repeat(ASK_NOTE_LIMIT + 50) }, storage, 5);
    expect(readAskPrefill(storage, 5)?.note).toHaveLength(ASK_NOTE_LIMIT);
  });

  it("refuses an empty link instead of storing a broken draft", () => {
    const storage = memoryStorage();
    expect(saveAskPrefill({ companySlug: "tcs", targetRoleUrl: "   ", note: "" }, storage, 5)).toBe(false);
    expect(storage.values.size).toBe(0);
  });

  it("drops an expired draft", () => {
    const storage = memoryStorage();
    saveAskPrefill({ companySlug: "merkle", targetRoleUrl: "https://merkle.com/jobs/2", note: "" }, storage, 0);
    expect(readAskPrefill(storage, ASK_PREFILL_TTL_MS + 1)).toBeNull();
    expect(storage.values.has(ASK_PREFILL_KEY)).toBe(false);
  });

  it("rejects tampered or malformed storage", () => {
    const storage = memoryStorage();
    storage.setItem(ASK_PREFILL_KEY, JSON.stringify({ companySlug: "wipro", targetRoleUrl: "https://a.b/c", note: "", savedAt: 1, injected: true }));
    expect(readAskPrefill(storage, 1)).toBeNull();
    expect(storage.values.has(ASK_PREFILL_KEY)).toBe(false);
    storage.setItem(ASK_PREFILL_KEY, "{not json");
    expect(readAskPrefill(storage, 1)).toBeNull();
  });

  it("degrades quietly when storage is blocked", () => {
    expect(saveAskPrefill({ companySlug: "wipro", targetRoleUrl: "https://a.b/c", note: "" }, throwingStorage, 1)).toBe(false);
    expect(readAskPrefill(throwingStorage, 1)).toBeNull();
    expect(() => clearAskPrefill(throwingStorage)).not.toThrow();
    expect(saveAskPrefill({ companySlug: "wipro", targetRoleUrl: "https://a.b/c", note: "" }, null, 1)).toBe(false);
  });

  it("clears a stored draft", () => {
    const storage = memoryStorage();
    saveAskPrefill({ companySlug: "wipro", targetRoleUrl: "https://a.b/c", note: "" }, storage, 1);
    clearAskPrefill(storage);
    expect(readAskPrefill(storage, 1)).toBeNull();
  });

  it.each(["", "https://careers.acme.example/jobs/1"])("round-trips a discovered company, reasons and optional URL (%s)", targetRoleUrl => {
    const store = memoryStorage();
    const draft = { companySlug: null, discoveredCompany: { name: "Acme Corp", domain: "acme.example" }, targetRoleUrl, note: "Built reliable services" };
    expect(saveAskPrefill(draft, store, 1_000)).toBe(true);
    expect(readAskPrefill(store, 1_001)).toEqual({ ...draft, savedAt: 1_000 });
  });

  it.each([
    { name: "Acme Corp", domain: "https://acme.example" },
    { name: "Acme Corp", domain: "acme.example", slug: "forged" },
    { name: "Acme Corp", domain: "gmail.com" },
  ])("rejects an invalid or identity-bearing discovered pick", discoveredCompany => {
    const store = memoryStorage();
    store.setItem(ASK_PREFILL_KEY, JSON.stringify({ companySlug: null, targetRoleUrl: "", note: "A reason", savedAt: 1_000, discoveredCompany }));
    expect(readAskPrefill(store, 1_001)).toBeNull();
    expect(store.getItem(ASK_PREFILL_KEY)).toBeNull();
  });

  it.each([{ companySlug: "another-company" }, { companySlug: null, opportunityId: 12 }])("rejects mixed saved company identities", identity => {
    const store = memoryStorage();
    store.setItem(ASK_PREFILL_KEY, JSON.stringify({ ...identity, discoveredCompany: { name: "Acme Corp", domain: "acme.example" }, targetRoleUrl: "", note: "A reason", savedAt: 1_000 }));
    expect(readAskPrefill(store, 1_001)).toBeNull();
  });
});

// D-1101: the signed-out draft lives in the device store (localStorage) so a new tab opened from the
// emailed sign-in link restores it; still strict, one-hour, resume-reference-only and cleared on send/discard.
describe("D-1101 device-scoped ask prefill (new tab)", () => {
  const withWindow = () => {
    const local = memoryStorage();
    const session = memoryStorage();
    vi.stubGlobal("window", { localStorage: local, sessionStorage: session, location: { pathname: "/ask", search: "" } });
    return { local, session };
  };
  afterEach(() => { vi.unstubAllGlobals(); });

  it("saves to localStorage and a new tab reads the draft back", () => {
    const { local, session } = withWindow();
    expect(saveAskPrefill({ companySlug: "wipro", targetRoleUrl: "https://careers.wipro.com/jobs/1", note: "Strong fit." }, undefined, 1_000)).toBe(true);
    expect(local.getItem(ASK_PREFILL_KEY)).not.toBeNull();
    // A fresh tab has its own empty sessionStorage but shares the device's localStorage.
    session.removeItem(ASK_PREFILL_KEY);
    expect(readAskPrefill(undefined, 1_001)).toEqual({ companySlug: "wipro", targetRoleUrl: "https://careers.wipro.com/jobs/1", note: "Strong fit.", savedAt: 1_000 });
    clearAskPrefill();
    expect(local.getItem(ASK_PREFILL_KEY)).toBeNull();
    expect(session.getItem(ASK_PREFILL_KEY)).toBeNull();
  });

  it("reads a legacy tab-scoped draft and carries it into the device store", () => {
    const { local, session } = withWindow();
    session.setItem(ASK_PREFILL_KEY, JSON.stringify({ companySlug: "wipro", targetRoleUrl: "https://careers.wipro.com/jobs/1", note: "Strong fit.", savedAt: 1_000 }));
    expect(readAskPrefill(undefined, 1_001)).toEqual({ companySlug: "wipro", targetRoleUrl: "https://careers.wipro.com/jobs/1", note: "Strong fit.", savedAt: 1_000 });
    expect(local.getItem(ASK_PREFILL_KEY)).not.toBeNull();
  });

  it("rejects expired, malformed and resume-byte-bearing drafts from the device store", () => {
    const { local } = withWindow();
    saveAskPrefill({ companySlug: "wipro", targetRoleUrl: "https://careers.wipro.com/jobs/1", note: "Strong fit." }, undefined, 0);
    expect(readAskPrefill(undefined, ASK_PREFILL_TTL_MS + 1)).toBeNull();
    expect(local.getItem(ASK_PREFILL_KEY)).toBeNull();
    local.setItem(ASK_PREFILL_KEY, "{not json");
    expect(readAskPrefill(undefined, 1)).toBeNull();
    local.setItem(ASK_PREFILL_KEY, JSON.stringify({ companySlug: "wipro", targetRoleUrl: "https://a.b/c", note: "Fit", savedAt: 1, resumeFile: { fileName: "cv.pdf", dataUrl: "data:application/pdf;base64,AAAA" } }));
    expect(readAskPrefill(undefined, 1)).toBeNull();
    expect(local.getItem(ASK_PREFILL_KEY)).toBeNull();
  });
});

describe("extension fallback into the existing prefill reader", () => {
  const link = "https://careers.wipro.com/jobs/42";
  const query = `?jobUrl=${encodeURIComponent(link)}`;

  it("returns an ephemeral sanitized link without storing or selecting a company", () => {
    const storage = memoryStorage();
    expect(readAskPrefill(storage, 100, `?jobUrl=${encodeURIComponent("https://user:secret@careers.wipro.com/jobs/42")}`))
      .toEqual({ companySlug: null, targetRoleUrl: link, note: "", savedAt: 100 });
    expect(storage.getItem(ASK_PREFILL_KEY)).toBeNull();
  });

  it("preserves a saved session prefill, its note and routing selection", () => {
    const storage = memoryStorage();
    const saved = { companySlug: "wipro", targetRoleUrl: "https://careers.wipro.com/jobs/previous", note: "My own reasons", opportunityId: 42 };
    saveAskPrefill(saved, storage, 100);
    expect(readAskPrefill(storage, 101, query)).toEqual({ ...saved, savedAt: 100 });
  });

  it("uses a fresh incoming link when the saved prefill expired", () => {
    const storage = memoryStorage();
    saveAskPrefill({ companySlug: "wipro", targetRoleUrl: "https://careers.wipro.com/jobs/previous", note: "" }, storage, 0);
    expect(readAskPrefill(storage, ASK_PREFILL_TTL_MS + 1, query)?.targetRoleUrl).toBe(link);
    expect(storage.getItem(ASK_PREFILL_KEY)).toBeNull();
  });

  it("still prefills when browser storage is missing, blocked or malformed", () => {
    expect(readAskPrefill(null, 100, query)?.targetRoleUrl).toBe(link);
    expect(readAskPrefill(throwingStorage, 100, query)?.targetRoleUrl).toBe(link);
    const storage = memoryStorage();
    storage.setItem(ASK_PREFILL_KEY, "{malformed");
    expect(readAskPrefill(storage, 100, query)?.targetRoleUrl).toBe(link);
  });

  it("never admits an unsafe URL when storage is unavailable", () => {
    expect(readAskPrefill(throwingStorage, 100, "?jobUrl=https%3A%2F%2F127.0.0.1%2Fprivate")).toBeNull();
  });
});
