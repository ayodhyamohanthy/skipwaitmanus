import { afterEach, describe, expect, it, vi } from "vitest";
import { referralStatuses } from "@shared/referral";
import { askingListSchema, askingThread, buildInboxThreads, companyIdentity, fetchAskingRows, fetchReferringRows, fetchReferringRowsWithVerdict, filterInboxThreads, kitStatusFor, referringListSchema, referringThread, timeAgo, type AskingRow, type ReferringRow } from "./inboxThreads";

const NOW = Date.parse("2026-10-08T04:30:00.000Z");
// Rows carry the server company directory's name and initials (GET /mine, /inbox).
const asking = (patch: Partial<AskingRow> = {}): AskingRow => ({ id: 1, title: "Data Analyst", companyDomain: "merkle.com", companyName: "Merkle", companyInitials: "M", status: "pending", referrerId: null, queueStatus: null, referrerMessage: null, unreadMessageCount: 0, updatedAt: "2026-10-06T04:30:00.000Z", ...patch });
const referring = (patch: Partial<ReferringRow> = {}): ReferringRow => ({ id: 2, companyDomain: "wipro.com", companyName: "Wipro", companyInitials: "W", status: "pending", unreadMessageCount: 0, updatedAt: "2026-10-08T03:30:00.000Z", ...patch });

describe("inbox thread derivation", () => {
  it("maps every live referral status onto the kit status vocabulary", () => {
    expect(referralStatuses.map(kitStatusFor)).toEqual(["Requested", "Accepted", "Declined", "Referred", "Interviewing", "Offer", "Closed", "Withdrawn"]);
  });

  it("names companies from the server directory fields and falls back to the raw domain", () => {
    expect(companyIdentity({ companyDomain: "wipro.com", companyName: "Wipro", companyInitials: "W" })).toEqual({ name: "Wipro", mark: "W" });
    expect(companyIdentity({ companyDomain: "goneutrinos.com", companyName: "Go Neutrinos", companyInitials: "GN" })).toEqual({ name: "Go Neutrinos", mark: "GN" });
    expect(companyIdentity({ companyDomain: "acme.io", companyName: null, companyInitials: null })).toEqual({ name: "acme.io", mark: "A" });
    expect(referringThread(referring({ companyDomain: "acme.io", companyName: null, companyInitials: null }))).toMatchObject({ companyName: "acme.io", mark: "A", role: "acme.io" });
  });

  it("keeps the referrer anonymous before accept and never invents a referrer name after", () => {
    const pending = askingThread(asking());
    expect(pending).toMatchObject({ who: "Someone at Merkle", note: "Waiting for a referrer to accept", pill: "Requested", highlight: false, href: "/conversation/1" });
    expect(askingThread(asking({ queueStatus: "waiting_for_coverage" })).note).toBe("Waiting for coverage");
    // D-047: an available employee exists but the ask waits for a credit.
    expect(askingThread(asking({ queueStatus: "held_for_credit" })).note).toBe("Add a credit to send it");
    // FIRSTVISIT-inbox-alerts: a passed ask says so and that it stays open to other employees.
    expect(askingThread(asking({ passedAt: "2026-10-07T10:00:00.000Z" })).note).toBe("A verified employee passed; open to other employees");
    const accepted = askingThread(asking({ status: "approved", referrerId: 9, referrerMessage: "Happy to help" }));
    expect(accepted).toMatchObject({ who: "Your referrer · Merkle", note: "Happy to help", pill: "Accepted" });
    expect(askingThread(asking({ status: "intro_made", referrerId: 9 })).note).toBe("Introduction made");
  });

  it("reads an unclaimed closed ask as Expired and a post-accept close as Closed", () => {
    expect(askingThread(asking({ status: "closed", referrerId: null }))).toMatchObject({ who: "Someone at Merkle", pill: "Expired", note: "This request expired." });
    expect(askingThread(asking({ status: "closed", referrerId: 9, referrerMessage: "All done" }))).toMatchObject({ who: "Your referrer · Merkle", pill: "Closed", note: "All done" });
  });

  it("prefers unread counts and marks them for attention", () => {
    expect(askingThread(asking({ status: "approved", referrerId: 9, referrerMessage: "Hi", unreadMessageCount: 1 }))).toMatchObject({ note: "1 new message", unread: 1, highlight: true });
    expect(referringThread(referring({ status: "approved", unreadMessageCount: 3 }))).toMatchObject({ note: "3 new messages", highlight: true });
  });

  it("hides the seeker until accept and highlights asks awaiting a decision", () => {
    expect(referringThread(referring())).toMatchObject({ who: "Seeker · identity hidden", identity: "hidden", role: "Wipro", note: "New ask for you to review", pill: "Requested", highlight: true, href: "/conversation/2?from=inbox" });
    expect(referringThread(referring({ status: "declined" }))).toMatchObject({ who: "Seeker · identity hidden", identity: "hidden", pill: "Declined", highlight: false });
    expect(referringThread(referring({ status: "interview" }))).toMatchObject({ who: "Seeker · identity shared", identity: "shared", pill: "Interviewing" });
  });

  it("merges, de-duplicates referring rows and sorts newest first", () => {
    const threads = buildInboxThreads([asking({ id: 1, updatedAt: "2026-10-01T00:00:00.000Z" })], [referring({ id: 2 }), referring({ id: 2 }), referring({ id: 3, updatedAt: "2026-10-05T00:00:00.000Z" })]);
    expect(threads.map(thread => thread.key)).toEqual(["referring-2", "referring-3", "asking-1"]);
  });

  it("filters by side and free-text query across visible fields only", () => {
    const threads = buildInboxThreads([asking()], [referring()]);
    expect(filterInboxThreads(threads, "asking", "").map(t => t.key)).toEqual(["asking-1"]);
    expect(filterInboxThreads(threads, "all", "merkle").map(t => t.key)).toEqual(["asking-1"]);
    expect(filterInboxThreads(threads, "all", "tcs")).toEqual([]);
  });

  it("formats compact relative times", () => {
    expect(timeAgo("2026-10-08T04:20:00.000Z", NOW)).toBe("10m");
    expect(timeAgo("2026-10-08T03:30:00.000Z", NOW)).toBe("1h");
    expect(timeAgo("2026-10-03T04:30:00.000Z", NOW)).toBe("5d");
    expect(timeAgo("not a date", NOW)).toBe("");
  });

  it("validates list payloads at the boundary", () => {
    expect(askingListSchema.safeParse({ requests: [{ ...asking(), referrerId: undefined, unreadMessageCount: undefined }] }).success).toBe(true);
    expect(askingListSchema.safeParse({ requests: [{ ...asking(), queueStatus: "held_for_credit" }] }).success).toBe(true);
    expect(askingListSchema.safeParse({ requests: [{ ...asking(), status: "hired" }] }).success).toBe(false);
    expect(askingListSchema.safeParse({ requests: [{ ...asking(), companyName: undefined, companyInitials: undefined }] }).success).toBe(true);
    expect(askingListSchema.safeParse({ requests: [{ ...asking(), companyInitials: "TOOLONG" }] }).success).toBe(false);
    expect(referringListSchema.safeParse({ requests: [{ id: 0, companyDomain: "wipro.com", status: "pending", updatedAt: "x" }] }).success).toBe(false);
    expect(referringListSchema.safeParse({}).success).toBe(false);
  });
});

// REFER-inbox-saved-ask: a pending ask the referrer saved moves from scope=new to scope=saved (server/db.ts:4025-4026).
// The server's home bundle already carries inboxSaved; the inbox must read it (or the saved scope) so a saved ask is
// not dropped from /inbox.
describe("referring rows with saved pending asks", () => {
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  const verifiedAccess = { verifiedCompanyAccess: true, workEmailDomain: "wipro.com", companyName: "Wipro", companyInitials: "W" };
  const token = async () => "t";
  afterEach(() => vi.unstubAllGlobals());

  it("carries the saved pending asks the bundle's inboxSaved section sends", async () => {
    const calls: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      calls.push(String(url));
      return json({
        access: verifiedAccess,
        inboxNew: { requests: [referring({ id: 2 })] },
        inboxSaved: { requests: [referring({ id: 4 })] },
        inboxCompleted: { requests: [referring({ id: 3, status: "approved" })] },
        failed: [],
      });
    }));
    const rows = await fetchReferringRowsWithVerdict(token);
    expect(rows.fresh.map(row => row.id)).toEqual([2]);
    expect(rows.completed.map(row => row.id)).toEqual([3]);
    expect(rows.saved.map(row => row.id)).toEqual([4]);
    expect(calls).toEqual(["/api/referrer/home-bundle?parts=inbox"]);
  });

  it("reads the saved scope directly when the bundle carries no inboxSaved section, never inventing an empty list", async () => {
    const calls: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      calls.push(String(url));
      if (String(url).includes("home-bundle")) return json({ access: verifiedAccess, inboxNew: { requests: [referring({ id: 2 })] }, inboxCompleted: { requests: [] }, failed: [] });
      if (String(url).includes("scope=saved")) return json({ requests: [referring({ id: 4 })] });
      return json({ requests: [] });
    }));
    const rows = await fetchReferringRowsWithVerdict(token);
    expect(rows.fresh.map(row => row.id)).toEqual([2]);
    expect(rows.saved.map(row => row.id)).toEqual([4]);
    expect(calls).toEqual(["/api/referrer/home-bundle?parts=inbox", "/api/company-referrals/inbox?scope=saved"]);
  });

  it("falls back to the direct saved read when the bundle's inboxSaved section failed, and fails honestly if that read fails", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      if (String(url).includes("home-bundle")) return json({ access: verifiedAccess, inboxNew: { requests: [referring({ id: 2 })] }, inboxSaved: null, inboxCompleted: { requests: [] }, failed: ["inboxSaved"] });
      return json({ requests: [referring({ id: 4 })] });
    }));
    expect((await fetchReferringRowsWithVerdict(token)).saved.map(row => row.id)).toEqual([4]);

    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      if (String(url).includes("home-bundle")) return json({ access: verifiedAccess, inboxNew: { requests: [referring({ id: 2 })] }, inboxSaved: null, inboxCompleted: { requests: [] }, failed: ["inboxSaved"] });
      return json({ error: "Referrer inbox unavailable" }, 503);
    }));
    await expect(fetchReferringRowsWithVerdict(token)).rejects.toThrow("Referrer inbox unavailable");
  });

  it("reads new, completed and saved in the direct reads", async () => {
    const calls: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      calls.push(String(url));
      if (String(url).endsWith("scope=saved")) return json({ requests: [referring({ id: 4 })] });
      if (String(url).endsWith("scope=completed")) return json({ requests: [referring({ id: 3, status: "approved" })] });
      return json({ requests: [referring({ id: 2 })] });
    }));
    const rows = await fetchReferringRows(token);
    expect(rows.fresh.map(row => row.id)).toEqual([2]);
    expect(rows.completed.map(row => row.id)).toEqual([3]);
    expect(rows.saved.map(row => row.id)).toEqual([4]);
    expect(calls.sort()).toEqual([
      "/api/company-referrals/inbox?scope=new",
      "/api/company-referrals/inbox?scope=completed",
      "/api/company-referrals/inbox?scope=saved",
    ].sort());
  });
});

// REFER-inbox-impact-net (red first): every inbox list read names a dropped connection in plain words, never the
// browser's raw "Failed to fetch" / "Load failed"; a server refusal keeps its own message and an abort stays an abort.
describe("inbox list reads on a dropped connection", () => {
  const OFFLINE = "You are currently offline. Check your connection and try again.";
  const NETWORK = "Unable to reach the server. Please check your connection and try again.";
  const token = async () => "t";
  afterEach(() => vi.unstubAllGlobals());

  it("names Chrome's and Safari's dropped connection in plain words on the asking list", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("Failed to fetch"); }));
    await expect(fetchAskingRows(token)).rejects.toThrow(NETWORK);
    vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("Load failed"); }));
    await expect(fetchAskingRows(token)).rejects.toThrow(NETWORK);
  });

  it("says offline when the browser reports no connection", async () => {
    vi.stubGlobal("navigator", { onLine: false });
    vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("Failed to fetch"); }));
    await expect(fetchAskingRows(token)).rejects.toThrow(OFFLINE);
  });

  it("names a dropped connection on the referring lists too", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("Failed to fetch"); }));
    await expect(fetchReferringRows(token)).rejects.toThrow(NETWORK);
  });

  it("keeps a server refusal's own message", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ error: "Requests unavailable" }), { status: 503, headers: { "content-type": "application/json" } })));
    await expect(fetchAskingRows(token)).rejects.toThrow("Requests unavailable");
  });

  it("leaves an abort as an abort", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => { throw new DOMException("The operation was aborted.", "AbortError"); }));
    await expect(fetchAskingRows(token)).rejects.toMatchObject({ name: "AbortError" });
  });
});
