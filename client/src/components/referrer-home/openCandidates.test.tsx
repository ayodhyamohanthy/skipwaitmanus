// @vitest-environment jsdom
// OPEN-referrer-cards (D-425, D-471, D-531): the referrer's anonymous card list and role-tied
// interest step on /referrer-home. Pins the off switch (no render, no fetch), the strict card
// fields (never a name, resume or link), loading/empty/error/offline states, pagination, the
// one-role interest body, and the lost-response retry that reuses one idempotency key.
import React from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { OpenCandidates } from "./OpenCandidates";

const { switchState, authState } = vi.hoisted(() => ({
  switchState: { on: true },
  authState: { isSignedIn: true, userId: "101", getToken: vi.fn().mockResolvedValue("test-token") },
}));
vi.mock("@shared/openToReferrals", async importOriginal => {
  const actual = await importOriginal<typeof import("@shared/openToReferrals")>();
  return { ...actual, get OPEN_TO_REFERRALS_ENABLED() { return switchState.on; } };
});
vi.mock("@/_core/auth", () => ({ useAuth: () => authState }));

const CARD_A = "7205fd41-1026-4e3e-818d-d006bc468a73";
const CARD_B = "8f3b9c1a-1d2e-4f5a-9b6c-7d8e9f0a1b2c";
const RECEIPT = {
  interestRef: "6a8c5e24-7d0e-4a64-a8a9-92b1d5a0e2f1",
  createdAt: "2026-12-16T10:00:00.000Z", expiresAt: "2026-12-30T10:00:00.000Z",
};
const MATCHED = {
  cardRef: CARD_A, jobFunction: "Engineering", levelBand: "mid", detail: "matched",
  preference: { kind: "remote" }, targetRole: { catalogJobId: 11, title: "Platform engineer" },
};
const COARSE = { cardRef: CARD_B, jobFunction: "Design", levelBand: "senior", detail: "coarse" };
const cardsPayload = (cards: unknown[], nextCursor: string | null = null) => ({ companySlug: "acme", companyName: "Acme", cards, nextCursor });
const rolesPayload = (roles: Array<{ catalogJobId: number; title: string }>, page = 0, hasMore = false) => ({ companySlug: "acme", roles, page, hasMore });
const ROLES = [{ catalogJobId: 11, title: "Platform engineer" }, { catalogJobId: 22, title: "Software engineer" }];

const ok = (json: unknown, status = 200) => ({ ok: true, status, url: "", json: async () => json });
const fail = (status: number, json: unknown) => ({ ok: false, status, url: "", json: async () => json });

type Routes = {
  cards?: (url: string) => ReturnType<typeof ok> | Promise<never>;
  roles?: (url: string) => ReturnType<typeof ok>;
  interest?: (body: Record<string, unknown>) => ReturnType<typeof ok>;
};
function stubFetch(routes: Routes = {}) {
  const fetchMock = vi.fn(async (input: string, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? "GET";
    if (url.startsWith("/api/open-referrals/referrer/cards") && method === "GET") {
      return routes.cards ? routes.cards(url) : ok(cardsPayload([MATCHED]));
    }
    if (url.startsWith("/api/open-referrals/referrer/roles") && method === "GET") {
      return routes.roles ? routes.roles(url) : ok(rolesPayload(ROLES));
    }
    if (url === "/api/open-referrals/referrer/interests" && method === "POST") {
      const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
      return routes.interest ? routes.interest(body) : ok(RECEIPT, 201);
    }
    return fail(404, { error: "Not found" });
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}
const callsTo = (fetchMock: ReturnType<typeof vi.fn>, prefix: string, method = "GET") =>
  fetchMock.mock.calls.filter(([url, init]) => String(url).startsWith(prefix) && ((init as RequestInit | undefined)?.method ?? "GET") === method);

const newClient = () => new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
const renderCandidates = (client = newClient()) => render(
  <QueryClientProvider client={client}><OpenCandidates companyDomain="acme.test" companyName="Acme" /></QueryClientProvider>,
);

let uuidCounter = 0;
beforeEach(() => {
  switchState.on = true;
  uuidCounter = 0;
  vi.stubGlobal("crypto", { randomUUID: () => `00000000-0000-4000-8000-${String(++uuidCounter).padStart(12, "0")}` });
  Object.defineProperty(window.navigator, "onLine", { configurable: true, value: true });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("OpenCandidates: switch and card states", () => {
  it("renders and fetches nothing while the shared switch is off", () => {
    switchState.on = false;
    const fetchMock = stubFetch();
    const { container } = renderCandidates();
    expect(container.querySelector('[data-testid="open-candidates"]')).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("shows the strict anonymous fields for matched and coarse cards", async () => {
    const fetchMock = stubFetch({ cards: () => ok(cardsPayload([MATCHED, COARSE])) });
    renderCandidates();
    expect(screen.getByText("People open to referrals at Acme")).toBeTruthy();
    expect(await screen.findByText("Engineering · Mid · Remote")).toBeTruthy();
    expect(screen.getByText("Open to Platform engineer")).toBeTruthy();
    expect(screen.getByText("Design · Senior")).toBeTruthy();
    expect(screen.getByText("Pick a role when you tap Interested.")).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/resume_name|seeker@|cardTokenHash|phone/i);
    expect(callsTo(fetchMock, "/api/open-referrals/referrer/cards")).toHaveLength(1);
    expect(callsTo(fetchMock, "/api/open-referrals/referrer/cards")[0]?.[1]).toMatchObject({ credentials: "include" });
  });

  it("shows the honest empty state when nobody is open at the company", async () => {
    stubFetch({ cards: () => ok(cardsPayload([])) });
    renderCandidates();
    expect(await screen.findByText("No one is open to referrals here yet.")).toBeTruthy();
    expect(screen.getByText(/People who choose to be found by verified employees at Acme/)).toBeTruthy();
  });

  it("turns a verification refusal into a link to verify, not a retry that cannot help", async () => {
    stubFetch({ cards: () => fail(403, { error: "Verify your work email to see open referrals." }) as ReturnType<typeof ok> });
    renderCandidates();
    expect(await screen.findByText("Verify your work email to see open referrals.")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Verify work email" }).getAttribute("href")).toBe("/verify");
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
    expect(screen.queryByText("We could not load open candidates. Try again.")).toBeNull();
  });

  it("shows a retryable error, then recovers on Try again", async () => {
    let attempt = 0;
    stubFetch({
      cards: () => {
        attempt += 1;
        if (attempt === 1) throw Object.assign(new Error("network"), { name: "ApiError" });
        return ok(cardsPayload([MATCHED]));
      },
    });
    renderCandidates();
    expect(await screen.findByText("We could not load open candidates. Try again.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("Engineering · Mid · Remote")).toBeTruthy();
  });

  it("shows the offline notice and still renders cached cards while offline", async () => {
    Object.defineProperty(window.navigator, "onLine", { configurable: true, value: false });
    stubFetch({ cards: () => ok(cardsPayload([MATCHED])) });
    renderCandidates();
    expect(screen.getByText("You’re offline. Information may be out of date until you reconnect.")).toBeTruthy();
    expect(await screen.findByText("Engineering · Mid · Remote")).toBeTruthy();
  });

  it("loads the next page with the opaque cursor and stops at the end", async () => {
    const second = { ...MATCHED, cardRef: CARD_B, jobFunction: "Data" };
    const cursor = "cGFnZS0y.c2ln";
    const fetchMock = stubFetch({
      cards: url => url.includes(`cursor=${cursor}`)
        ? ok(cardsPayload([second], null))
        : ok(cardsPayload([MATCHED], cursor)),
    });
    renderCandidates();
    expect(await screen.findByText("Engineering · Mid · Remote")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Show more people" }));
    expect(await screen.findByText("Data · Mid · Remote")).toBeTruthy();
    await waitFor(() => expect(callsTo(fetchMock, "/api/open-referrals/referrer/cards")).toHaveLength(2));
    expect(String(callsTo(fetchMock, "/api/open-referrals/referrer/cards")[1]?.[0])).toContain(`?cursor=${cursor}`);
    expect(screen.queryByRole("button", { name: "Show more people" })).toBeNull();
  });
});

describe("OpenCandidates: role-tied interest and idempotent retry", () => {
  it("posts one open role with a UUID idempotency key and shows the immutable receipt", async () => {
    const fetchMock = stubFetch();
    renderCandidates();
    fireEvent.click(await screen.findByRole("button", { name: "Interested" }));
    expect(screen.getByText("Show interest at Acme")).toBeTruthy();
    const radio = await screen.findByRole("radio", { name: "Platform engineer" });
    fireEvent.click(radio);
    fireEvent.click(screen.getByRole("button", { name: "Send interest" }));
    expect(await screen.findByText("Interest sent. If they accept, you’ll get a referral request you can review.")).toBeTruthy();
    const posts = callsTo(fetchMock, "/api/open-referrals/referrer/interests", "POST");
    expect(posts).toHaveLength(1);
    const body = JSON.parse(String((posts[0]?.[1] as RequestInit | undefined)?.body)) as Record<string, unknown>;
    expect(body).toEqual({ cardRef: CARD_A, catalogJobId: 11, idempotencyKey: "00000000-0000-4000-8000-000000000001" });
    expect(screen.getAllByText(/Interest sent/).length).toBeGreaterThan(0);
    expect(screen.queryByRole("button", { name: "Interested" })).toBeNull();
  });

  it("gives the composer's role search input the 48 px phone height (max-gdesk:h-12)", async () => {
    stubFetch();
    renderCandidates();
    fireEvent.click(await screen.findByRole("button", { name: "Interested" }));
    const input = screen.getByRole("searchbox", { name: "Search open roles at Acme" });
    expect(input.className).toContain("max-gdesk:h-12");
  });

  it("reuses the same idempotency key when retrying a lost response, and rotates it for a new role", async () => {
    let attempt = 0;
    const fetchMock = stubFetch({
      interest: body => {
        attempt += 1;
        if (attempt === 1) throw new TypeError("Failed to fetch");
        if (attempt === 2) return fail(409, { error: "This role is no longer open at your company. Pick another role." });
        expect(body.catalogJobId).toBe(22);
        return ok(RECEIPT, 201);
      },
    });
    renderCandidates();
    fireEvent.click(await screen.findByRole("button", { name: "Interested" }));
    fireEvent.click(await screen.findByRole("radio", { name: "Platform engineer" }));
    fireEvent.click(screen.getByRole("button", { name: "Send interest" }));
    expect(await screen.findByRole("alert")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Send interest" }));
    await waitFor(() => expect(callsTo(fetchMock, "/api/open-referrals/referrer/interests", "POST")).toHaveLength(2));
    const firstBody = JSON.parse(String((callsTo(fetchMock, "/api/open-referrals/referrer/interests", "POST")[0]?.[1] as RequestInit | undefined)?.body)) as { idempotencyKey: string };
    const secondBody = JSON.parse(String((callsTo(fetchMock, "/api/open-referrals/referrer/interests", "POST")[1]?.[1] as RequestInit | undefined)?.body)) as { idempotencyKey: string };
    expect(secondBody.idempotencyKey).toBe(firstBody.idempotencyKey);
    expect(await screen.findByText("This role is no longer open at your company. Pick another role.")).toBeTruthy();
    fireEvent.click(screen.getByRole("radio", { name: "Software engineer" }));
    fireEvent.click(screen.getByRole("button", { name: "Send interest" }));
    await waitFor(() => expect(callsTo(fetchMock, "/api/open-referrals/referrer/interests", "POST")).toHaveLength(3));
    const thirdBody = JSON.parse(String((callsTo(fetchMock, "/api/open-referrals/referrer/interests", "POST")[2]?.[1] as RequestInit | undefined)?.body)) as { idempotencyKey: string; catalogJobId: number };
    expect(thirdBody.idempotencyKey).not.toBe(firstBody.idempotencyKey);
    expect(thirdBody.catalogJobId).toBe(22);
    expect(await screen.findByText("Interest sent. If they accept, you’ll get a referral request you can review.")).toBeTruthy();
  });

  it("searches open roles on the server and shows the honest empty-role and role-error states", async () => {
    const fetchMock = stubFetch({
      roles: url => {
        if (url.includes("q=nothing")) return ok(rolesPayload([]));
        if (url.includes("q=broken")) return fail(503, { error: "We could not load open referrals. Try again." });
        return ok(rolesPayload(ROLES));
      },
    });
    renderCandidates();
    fireEvent.click(await screen.findByRole("button", { name: "Interested" }));
    expect(await screen.findByRole("radio", { name: "Platform engineer" })).toBeTruthy();
    const search = screen.getByRole("searchbox");
    fireEvent.change(search, { target: { value: "nothing" } });
    expect(await screen.findByText("No open roles match “nothing”. Try another title.")).toBeTruthy();
    expect(String(callsTo(fetchMock, "/api/open-referrals/referrer/roles").at(-1)?.[0])).toContain("q=nothing");
    fireEvent.change(search, { target: { value: "broken" } });
    expect(await screen.findByText("We could not load open roles. Try again.")).toBeTruthy();
  });

  it("keeps Send interest blocked until a role is chosen and tells why", async () => {
    stubFetch();
    renderCandidates();
    fireEvent.click(await screen.findByRole("button", { name: "Interested" }));
    const send = await screen.findByRole("button", { name: "Send interest" });
    expect(send.getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(send);
    expect(screen.getByText("Pick one open role first.")).toBeTruthy();
  });
});
