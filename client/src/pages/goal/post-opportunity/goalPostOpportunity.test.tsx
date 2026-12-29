// @vitest-environment jsdom
// D-048-p3-post: the goal rebuild of /post-opportunity. Since D-048-K-post-opportunity (D-332)
// it is the only design, so no surface switch is mocked. Mocks follow client/src/pages/postOpportunity.test.tsx.
import React from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";
import PostOpportunity from "../../PostOpportunity";
import { referDoorHref } from "@/lib/referrerSignIn";
import { OPPORTUNITY_RULE_TEXT_MESSAGES } from "@shared/opportunityAskRules";

const { authState, go } = vi.hoisted(() => ({ authState: { isLoaded: true, isSignedIn: true }, go: vi.fn() }));
const getToken = vi.fn().mockResolvedValue("test-token");
vi.mock("@/_core/auth", () => ({ useAuth: () => ({ isLoaded: authState.isLoaded, isSignedIn: authState.isSignedIn, userId: "12", getToken }), useUser: () => ({ user: null }) }));
vi.mock("@/hooks/useCreditBalance", () => ({ useCreditBalance: () => null }));
vi.mock("wouter", () => ({
  Link: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a>,
  useLocation: () => ["/post-opportunity", go],
}));

const ACCESS_PATH = "/api/company-referrals/access";
const verified = { verifiedCompanyAccess: true, workEmailDomain: "acme.com", companyName: "Acme", companyInitials: "A" };
const unverified = { verifiedCompanyAccess: false, workEmailDomain: null, companyName: null, companyInitials: null };
const ok = (json: unknown) => ({ ok: true, status: 200, json: async () => json });
const fail = (status: number, json: unknown) => ({ ok: false, status, json: async () => json });
const renderPost = () => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false, retryDelay: 0 } } })}><PostOpportunity /></QueryClientProvider>);

function expectPageHeading(name: string | RegExp) {
  expect(screen.queryAllByRole("heading", { level: 1 }), `One page heading: ${name}`).toHaveLength(1);
  expect(screen.getByRole("heading", { level: 1, name })).toBeTruthy();
}

afterEach(() => { cleanup(); vi.unstubAllGlobals(); getToken.mockClear(); go.mockClear(); authState.isLoaded = true; authState.isSignedIn = true; });

describe("Goal /post-opportunity is the only design", () => {
  it("renders the goal wizard with no surface switch and never the retired kit wizard", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ok(verified)));
    renderPost();
    expect(await screen.findByText("Share one useful signal.")).toBeTruthy();
    expect(screen.queryByText("What are you sharing?")).toBeNull();
    expectPageHeading("Share one useful signal.");
  });

  it("gives Back and Your openings a 44px phone target", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ok(verified)));
    renderPost();
    expect(await screen.findByText("Share one useful signal.")).toBeTruthy();
    for (const name of ["Back", "Your openings"]) {
      expect(screen.getByRole("button", { name }).className, name).toContain("max-gdesk:min-h-11");
    }
  });
});

describe("Goal /post-opportunity access gate", () => {
  it("names the page while checking company access", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url: string) => url === ACCESS_PATH ? new Promise<never>(() => undefined) : ok({})));
    renderPost();
    await screen.findByText("Checking your company access…");
    expectPageHeading(/^(?:Post an opportunity|Checking your company access…)$/);
  });

  it("sends a signed-in unverified account to the in-portal /verify enrollment", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ok(unverified)));
    renderPost();
    expect(await screen.findByText("Verify your work email first.")).toBeTruthy();
    // D-919: the account is already signed in, so the verify action adds the work email to it at
    // /verify instead of the standalone work-email sign-in that would mint another account.
    const link = screen.getByRole("link", { name: "Verify work email" });
    expect(link.getAttribute("href")).toBe("/verify?returnTo=%2Fpost-opportunity");
    expect(link.getAttribute("href")).not.toContain("/sign-in");
    expect(screen.queryByLabelText("Role or job title")).toBeNull();
    expectPageHeading("Verify your work email first.");
  });

  it("keeps signed-out visitors on the referrer's door gate", async () => {
    authState.isSignedIn = false;
    const fetchMock = vi.fn(async () => ok(unverified));
    vi.stubGlobal("fetch", fetchMock);
    renderPost();
    expect(await screen.findByText("Verify your work email first.")).toBeTruthy();
    // Packet guardrail 2: a referrer entry link is the canonical helper href, never a
    // hand-written URL. referDoorHref("/post-opportunity") is the single source (D-973).
    const link = screen.getByRole("link", { name: "Verify work email" });
    expect(link.getAttribute("href")).toBe(referDoorHref("/post-opportunity"));
    expect(link.getAttribute("href")).toBe("/refer?returnTo=%2Fpost-opportunity");
    expect(screen.queryByLabelText("Role or job title")).toBeNull();
    expectPageHeading("Verify your work email first.");
  });

  it("shows a retryable error when the access check fails", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => fail(503, { error: "We could not check your work-email verification." })));
    renderPost();
    expect(await screen.findByText("We couldn’t check your company access")).toBeTruthy();
    await waitFor(() => expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy());
    expect(screen.queryByText("Verify your work email first.")).toBeNull();
    expectPageHeading("Post an opportunity");
  });
});

describe("Goal /post-opportunity wizard", () => {
  it("keeps short names, descriptions and pressed states when switching opening types by keyboard", async () => {
    const user = userEvent.setup();
    vi.stubGlobal("fetch", vi.fn(async () => ok(verified)));
    renderPost();
    await screen.findByLabelText("Role or job title");
    const hiringNow = (pressed: boolean) => screen.getByRole("button", { name: "Hiring now", description: "A role open to referrals.", pressed });
    const walkIn = (pressed: boolean) => screen.getByRole("button", { name: "Walk-in", description: "A public event.", pressed });

    expect(hiringNow(true)).toBeTruthy();
    walkIn(false).focus();
    await user.keyboard("{Enter}");
    expect(walkIn(true)).toBeTruthy();
    hiringNow(false).focus();
    await user.keyboard("[Space]");
    expect(hiringNow(true)).toBeTruthy();
    expect(walkIn(false)).toBeTruthy();
  });

  it("publishes a hiring-now opportunity privately and confirms", async () => {
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (url === ACCESS_PATH) return ok(verified);
      if (url === "/api/opportunities" && init?.method === "POST") return ok({ opportunity: { companyDomain: "acme.com", roleTitle: "Product Designer" } });
      return ok({});
    });
    vi.stubGlobal("fetch", fetchMock);
    renderPost();
    expect(await screen.findByText("Share one useful signal.")).toBeTruthy();
    expect(screen.getByText(/STEP 1 OF 2/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Role or job title"), { target: { value: "Product Designer" } });
    fireEvent.click(screen.getByRole("button", { name: /Continue/ }));
    expect(await screen.findByText("Add useful details.")).toBeTruthy();
    fireEvent.change(screen.getByLabelText(/Public job link/i), { target: { value: "https://careers.acme.com/jobs/design" } });
    fireEvent.click(screen.getByRole("button", { name: /Publish privately/ }));
    expect(await screen.findByText("Your opportunity is live.")).toBeTruthy();
    const post = fetchMock.mock.calls.find(call => call[0] === "/api/opportunities");
    expect(String(post?.[1]?.body)).toContain('"kind":"hiring_now"');
    expect(String(post?.[1]?.body)).toContain("Product Designer");
    expect(String(post?.[1]?.body)).not.toContain("showPosterFirstName");
    expect(screen.getByText(/Your identity is never shown/)).toBeTruthy();
    expect(screen.queryByText("employee@acme.com")).toBeNull();
    expectPageHeading("Your opportunity is live.");
  });

  it("keeps the poster first name off the payload unless opted in", async () => {
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (url === ACCESS_PATH) return ok(verified);
      if (url === "/api/opportunities" && init?.method === "POST") return ok({ opportunity: { companyDomain: "acme.com", roleTitle: "Analyst" } });
      return ok({});
    });
    vi.stubGlobal("fetch", fetchMock);
    renderPost();
    fireEvent.change(await screen.findByLabelText("Role or job title"), { target: { value: "Analyst" } });
    fireEvent.click(screen.getByRole("button", { name: /Continue/ }));
    fireEvent.click(await screen.findByRole("checkbox", { name: /Show my first name/ }));
    fireEvent.change(screen.getByLabelText("Public job link"), { target: { value: "https://careers.acme.com/jobs/1" } });
    fireEvent.click(screen.getByRole("button", { name: /Publish privately/ }));
    await waitFor(() => expect(fetchMock.mock.calls.some(call => call[0] === "/api/opportunities")).toBeTruthy());
    const post = fetchMock.mock.calls.find(call => call[0] === "/api/opportunities");
    expect(String(post?.[1]?.body)).toContain('"showPosterFirstName":true');
  });

  it("pins compensation payload parity with the server contract", async () => {
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (url === ACCESS_PATH) return ok(verified);
      if (url === "/api/opportunities" && init?.method === "POST") return ok({ opportunity: { companyDomain: "acme.com", roleTitle: "Designer" } });
      return ok({});
    });
    vi.stubGlobal("fetch", fetchMock);
    renderPost();
    fireEvent.change(await screen.findByLabelText("Role or job title"), { target: { value: "Designer" } });
    fireEvent.click(screen.getByRole("button", { name: /Continue/ }));
    fireEvent.change(await screen.findByLabelText("Compensation"), { target: { value: "30-40 LPA" } });
    fireEvent.change(screen.getByLabelText("Public job link"), { target: { value: "https://careers.acme.com/jobs/1" } });
    fireEvent.click(screen.getByRole("button", { name: /Publish privately/ }));
    await waitFor(() => expect(fetchMock.mock.calls.some(call => call[0] === "/api/opportunities")).toBeTruthy());
    const post = fetchMock.mock.calls.find(call => call[0] === "/api/opportunities");
    expect(String(post?.[1]?.body)).toContain('"compensation":"30-40 LPA"');
  });

  it("omits the compensation key from the payload when the field is left blank", async () => {
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (url === ACCESS_PATH) return ok(verified);
      if (url === "/api/opportunities" && init?.method === "POST") return ok({ opportunity: { companyDomain: "acme.com", roleTitle: "Designer" } });
      return ok({});
    });
    vi.stubGlobal("fetch", fetchMock);
    renderPost();
    fireEvent.change(await screen.findByLabelText("Role or job title"), { target: { value: "Designer" } });
    fireEvent.click(screen.getByRole("button", { name: /Continue/ }));
    // A hiring-now post needs its job link (D-048-p3-post-link-parity); the compensation field stays blank.
    fireEvent.change(await screen.findByLabelText("Public job link"), { target: { value: "https://careers.acme.com/jobs/1" } });
    fireEvent.click(screen.getByRole("button", { name: /Publish privately/ }));
    await waitFor(() => expect(fetchMock.mock.calls.some(call => call[0] === "/api/opportunities")).toBeTruthy());
    const post = fetchMock.mock.calls.find(call => call[0] === "/api/opportunities");
    expect(String(post?.[1]?.body)).not.toContain('"compensation"');
  });

  // D-048-p3-post-link-parity: a blank hiring-now link is stopped in the browser, before any request.
  it("does not publish a hiring-now opportunity with a blank job link", async () => {
    const fetchMock = vi.fn(async (url: string) => (url === ACCESS_PATH ? ok(verified) : ok({ opportunity: { companyDomain: "acme.com", roleTitle: "Designer" } })));
    vi.stubGlobal("fetch", fetchMock);
    renderPost();
    fireEvent.change(await screen.findByLabelText("Role or job title"), { target: { value: "Designer" } });
    fireEvent.click(screen.getByRole("button", { name: /Continue/ }));
    await screen.findByText("Add useful details.");
    const link = screen.getByLabelText("Public job link") as HTMLInputElement;
    expect(link.validity.valueMissing).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: /Publish privately/ }));
    await new Promise(resolve => setTimeout(resolve, 50));
    expect(fetchMock.mock.calls.some(call => call[0] === "/api/opportunities")).toBe(false);
    expect(screen.queryByText("Your opportunity is live.")).toBeNull();
    expectPageHeading("Add useful details.");
  });

  it("labels the job link as required for hiring-now and optional for walk-in", async () => {
    const fetchMock = vi.fn(async (url: string) => {
      if (url === ACCESS_PATH) return ok(verified);
      return ok({});
    });
    vi.stubGlobal("fetch", fetchMock);
    renderPost();
    fireEvent.change(await screen.findByLabelText("Role or job title"), { target: { value: "Designer" } });
    fireEvent.click(screen.getByRole("button", { name: /Continue/ }));
    await screen.findByText("Add useful details.");
    expect(screen.getByText("Public job link", { exact: true })).toBeTruthy();
    expect(screen.queryByText("Public job link (optional)")).toBeNull();
    // D-048-p3-post-link-parity (ported from #1297): the browser itself stops a blank hiring-now link.
    const hiringLink = screen.getByLabelText("Public job link");
    expect(hiringLink).toBeInstanceOf(HTMLInputElement);
    expect(hiringLink).toHaveProperty("required", true);
    fireEvent.click(screen.getByRole("button", { name: /Back/ }));
    fireEvent.click(await screen.findByRole("button", { name: /Walk-in/ }));
    fireEvent.change(screen.getByLabelText("Role or job title"), { target: { value: "Designer" } });
    fireEvent.click(screen.getByRole("button", { name: /Continue/ }));
    await screen.findByText("Add useful details.");
    expect(screen.getByText("Public job link (optional)", { exact: true })).toBeTruthy();
    expect(screen.getByLabelText("Public job link")).toHaveProperty("required", false);
    expect(screen.getByText("Location", { exact: true })).toBeTruthy();
    expect(screen.queryByText("Location (optional)")).toBeNull();
    fireEvent.change(screen.getByLabelText("Starts at"), { target: { value: "2026-11-02T09:00" } });
    fireEvent.click(screen.getByRole("button", { name: /Continue/ }));
    await screen.findByText("Ends at", { exact: true });
    expect(screen.queryByText("Ends at (optional)")).toBeNull();
    expectPageHeading("Confirm the timing.");
  });

  it("switches the privacy line when the first-name opt-in is ticked", async () => {
    const fetchMock = vi.fn(async (url: string) => {
      if (url === ACCESS_PATH) return ok(verified);
      return ok({});
    });
    vi.stubGlobal("fetch", fetchMock);
    renderPost();
    fireEvent.change(await screen.findByLabelText("Role or job title"), { target: { value: "Designer" } });
    fireEvent.click(screen.getByRole("button", { name: /Continue/ }));
    await screen.findByText("Add useful details.");
    expect(screen.getByText(/Your name and work email never appear on the card/)).toBeTruthy();
    expect(screen.queryByText(/Your first name appears on the card/)).toBeNull();
    fireEvent.click(screen.getByRole("checkbox", { name: /Show my first name/ }));
    expect(await screen.findByText(/Your first name appears on the card/)).toBeTruthy();
    expect(screen.queryByText(/Your name and work email never appear on the card/)).toBeNull();
  });

  it("requires a start time before a walk-in can reach timing", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url: string) => (url === ACCESS_PATH ? ok(verified) : ok({}))));
    renderPost();
    fireEvent.change(await screen.findByLabelText("Role or job title"), { target: { value: "Open house" } });
    fireEvent.click(screen.getByRole("button", { name: "Walk-in" }));
    fireEvent.click(screen.getByRole("button", { name: /Continue/ }));
    expect(await screen.findByText(/STEP 2 OF 3/)).toBeTruthy();
    expect(screen.getByLabelText("Starts at")).toBeTruthy();
    expectPageHeading("Add useful details.");
  });
});

describe("RULES-referrer-posts: rules on a posted role", () => {
  const postBody = (fetchMock: { mock: { calls: unknown[][] } }) => {
    const call = fetchMock.mock.calls.find(entry => entry[0] === "/api/opportunities");
    return JSON.parse(String((call?.[1] as RequestInit | undefined)?.body));
  };

  it("adds two suggested rules and one typed ask rule, then sends them with the post", async () => {
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (url === ACCESS_PATH) return ok(verified);
      if (url === "/api/opportunities/last-rules") return ok({ rules: [], rulesVersion: null });
      if (url === "/api/opportunities" && init?.method === "POST") return ok({ opportunity: { companyDomain: "acme.com", roleTitle: "Designer" } });
      return ok({});
    });
    vi.stubGlobal("fetch", fetchMock);
    renderPost();
    fireEvent.change(await screen.findByLabelText("Role or job title"), { target: { value: "Designer" } });
    fireEvent.click(screen.getByRole("button", { name: /Continue/ }));
    await screen.findByText("Add useful details.");
    fireEvent.click(screen.getByRole("button", { name: /Meet every must-have in the job post/ }));
    fireEvent.click(screen.getByRole("button", { name: /Resume in English, 2 pages max/ }));
    fireEvent.click(screen.getByRole("button", { name: "Add a rule" }));
    fireEvent.change(screen.getByLabelText("Rule 3 type"), { target: { value: "ask" } });
    fireEvent.change(screen.getByLabelText("Rule 3 text"), { target: { value: "Which team in the job post are you aiming for?" } });
    fireEvent.change(screen.getByLabelText("Public job link"), { target: { value: "https://careers.acme.com/jobs/1" } });
    fireEvent.click(screen.getByRole("button", { name: /Publish privately/ }));
    await waitFor(() => expect(fetchMock.mock.calls.some(call => call[0] === "/api/opportunities" && (call[1] as RequestInit | undefined)?.method === "POST")).toBeTruthy());
    expect(postBody(fetchMock).rules).toEqual([
      { kind: "check", text: "Meet every must-have in the job post" },
      { kind: "check", text: "Resume in English, 2 pages max" },
      { kind: "ask", text: "Which team in the job post are you aiming for?" },
    ]);
  });

  it.each([
    ["phone", "Call me on 98765 43210", "phone"],
    ["fee", "A small fee for my time", "payment"],
    ["age filter", "Age under 30 only please", "protected_trait"],
  ] as const)("refuses a rule with %s on its field before publishing anything", async (_label, text, problem) => {
    const fetchMock = vi.fn(async (url: string) => (url === ACCESS_PATH ? ok(verified) : url === "/api/opportunities/last-rules" ? ok({ rules: [], rulesVersion: null }) : ok({})));
    vi.stubGlobal("fetch", fetchMock);
    renderPost();
    fireEvent.change(await screen.findByLabelText("Role or job title"), { target: { value: "Designer" } });
    fireEvent.click(screen.getByRole("button", { name: /Continue/ }));
    await screen.findByText("Add useful details.");
    fireEvent.click(screen.getByRole("button", { name: "Add a rule" }));
    fireEvent.change(screen.getByLabelText("Rule 1 text"), { target: { value: text } });
    expect(await screen.findByText(OPPORTUNITY_RULE_TEXT_MESSAGES[problem])).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Public job link"), { target: { value: "https://careers.acme.com/jobs/1" } });
    fireEvent.click(screen.getByRole("button", { name: /Publish privately/ }));
    await new Promise(resolve => setTimeout(resolve, 20));
    expect(fetchMock.mock.calls.some(call => call[0] === "/api/opportunities")).toBe(false);
  });

  it("reuses the poster's last rules in one tap", async () => {
    const lastRule = { kind: "check", text: "Resume in English, 2 pages max" };
    const fetchMock = vi.fn(async (url: string) => {
      if (url === ACCESS_PATH) return ok(verified);
      if (url === "/api/opportunities/last-rules") return ok({ rules: [lastRule], rulesVersion: "9f21c4aa77b31e05" });
      return ok({});
    });
    vi.stubGlobal("fetch", fetchMock);
    renderPost();
    fireEvent.change(await screen.findByLabelText("Role or job title"), { target: { value: "Designer" } });
    fireEvent.click(screen.getByRole("button", { name: /Continue/ }));
    await screen.findByText("Add useful details.");
    fireEvent.click(await screen.findByRole("button", { name: "Reuse my last rules" }));
    expect((screen.getByLabelText("Rule 1 text") as HTMLInputElement).value).toBe(lastRule.text);
  });

  it("keeps the suggested-rule chips from going past five rules", async () => {
    const fetchMock = vi.fn(async (url: string) => (url === ACCESS_PATH ? ok(verified) : ok({ rules: [] })));
    vi.stubGlobal("fetch", fetchMock);
    renderPost();
    fireEvent.change(await screen.findByLabelText("Role or job title"), { target: { value: "Designer" } });
    fireEvent.click(screen.getByRole("button", { name: /Continue/ }));
    await screen.findByText("Add useful details.");
    for (const text of ["Meet every must-have in the job post", "Tell me in one line why this role", "Resume in English, 2 pages max", "Don't message me anywhere else", "One role per person"]) {
      fireEvent.click(screen.getByRole("button", { name: new RegExp(text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")) }));
    }
    expect(screen.getByText(/5 of 5 rules/)).toBeTruthy();
    expect((screen.getByRole("button", { name: "Add a rule" }) as HTMLButtonElement).hasAttribute("disabled")).toBe(true);
  });

  it("puts a server rule refusal on that rule's field", async () => {
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (url === ACCESS_PATH) return ok(verified);
      if (url === "/api/opportunities/last-rules") return ok({ rules: [] });
      if (url === "/api/opportunities" && init?.method === "POST") return fail(400, { error: OPPORTUNITY_RULE_TEXT_MESSAGES.payment, ruleIndex: 0 });
      return ok({});
    });
    vi.stubGlobal("fetch", fetchMock);
    renderPost();
    fireEvent.change(await screen.findByLabelText("Role or job title"), { target: { value: "Designer" } });
    fireEvent.click(screen.getByRole("button", { name: /Continue/ }));
    await screen.findByText("Add useful details.");
    fireEvent.click(screen.getByRole("button", { name: "One role per person" }));
    fireEvent.change(screen.getByLabelText("Public job link"), { target: { value: "https://careers.acme.com/jobs/1" } });
    fireEvent.click(screen.getByRole("button", { name: /Publish privately/ }));
    expect((await screen.findAllByText(OPPORTUNITY_RULE_TEXT_MESSAGES.payment)).length).toBeGreaterThan(0);
    expect(screen.getByLabelText("Rule 1 text").getAttribute("aria-invalid")).toBe("true");
  });
});

describe("RULES-referrer-posts: edit rules from My openings", () => {
  const ownerPost = (over: Record<string, unknown> = {}) => ({
    id: 91, companyDomain: "acme.com", kind: "hiring_now", roleTitle: "Product Designer",
    targetRoleUrl: "https://careers.acme.com/jobs/design", location: "Bengaluru", compensation: null,
    walkInAt: null, walkInEndsAt: null, postedAt: "2026-12-01T00:00:00.000Z", expiresAt: "2026-12-31T00:00:00.000Z",
    poster: { kind: "anonymous" }, isActive: true, expired: false, renewable: false, ...over,
  });

  it("opens the stored rules for editing and saves the changed list", async () => {
    const stored = { kind: "check", text: "Meet every must-have in the job post" };
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (url === ACCESS_PATH) return ok(verified);
      if (url === "/api/opportunities/last-rules") return ok({ rules: [], rulesVersion: null });
      if (url === "/api/opportunities/mine") return ok({ opportunities: [ownerPost({ rules: [stored], rulesVersion: "9f21c4aa77b31e05" })] });
      if (url === "/api/companies") return ok({ companies: [] });
      if (url === "/api/opportunities/91/rules" && init?.method === "PUT") return ok({ rules: [{ kind: "check", text: "Meet every must-have in the job post please" }], rulesVersion: "0a1b2c3d4e5f6071" });
      return ok({});
    });
    vi.stubGlobal("fetch", fetchMock);
    renderPost();
    await screen.findByLabelText("Role or job title");
    fireEvent.click(screen.getByRole("button", { name: "Your openings" }));
    expect(await screen.findByText("Product Designer")).toBeTruthy();
    expectPageHeading("Roles you posted.");
    expect(screen.getByText("1 rule before someone asks")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Edit rules for Product Designer" }));
    const input = screen.getByLabelText("Rule 1 text") as HTMLInputElement;
    expect(input.value).toBe(stored.text);
    fireEvent.change(input, { target: { value: "Meet every must-have in the job post please" } });
    fireEvent.click(screen.getByRole("button", { name: "Save rules" }));
    await waitFor(() => expect(fetchMock.mock.calls.some(call => call[0] === "/api/opportunities/91/rules")).toBeTruthy());
    const put = fetchMock.mock.calls.find(call => call[0] === "/api/opportunities/91/rules");
    expect((put?.[1] as RequestInit | undefined)?.method).toBe("PUT");
    expect(JSON.parse(String((put?.[1] as RequestInit | undefined)?.body))).toEqual({ rules: [{ kind: "check", text: "Meet every must-have in the job post please" }] });
  });

  it("shows the shared reason on the field and saves nothing while a rule is invalid", async () => {
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (url === ACCESS_PATH) return ok(verified);
      if (url === "/api/opportunities/last-rules") return ok({ rules: [] });
      if (url === "/api/opportunities/mine") return ok({ opportunities: [ownerPost({ rules: [{ kind: "check", text: "Meet every must-have in the job post" }], rulesVersion: "9f21c4aa77b31e05" })] });
      if (url === "/api/companies") return ok({ companies: [] });
      if (url === "/api/opportunities/91/rules" && init?.method === "PUT") return fail(400, { error: OPPORTUNITY_RULE_TEXT_MESSAGES.protected_trait, ruleIndex: 0 });
      return ok({});
    });
    vi.stubGlobal("fetch", fetchMock);
    renderPost();
    await screen.findByLabelText("Role or job title");
    fireEvent.click(screen.getByRole("button", { name: "Your openings" }));
    await screen.findByText("Product Designer");
    fireEvent.click(screen.getByRole("button", { name: "Edit rules for Product Designer" }));
    // A locally invalid rule disables saving with the shared message on the field.
    fireEvent.change(screen.getByLabelText("Rule 1 text"), { target: { value: "abc" } });
    expect(await screen.findByText(OPPORTUNITY_RULE_TEXT_MESSAGES.too_short)).toBeTruthy();
    expect((screen.getByRole("button", { name: "Save rules" }) as HTMLButtonElement).disabled).toBe(true);
    // A locally valid rule the server refuses is shown on that field.
    fireEvent.change(screen.getByLabelText("Rule 1 text"), { target: { value: "Meet every must-have in the job post please" } });
    fireEvent.click(screen.getByRole("button", { name: "Save rules" }));
    expect((await screen.findAllByText(OPPORTUNITY_RULE_TEXT_MESSAGES.protected_trait)).length).toBeGreaterThan(0);
    expect(screen.getByLabelText("Rule 1 text").getAttribute("aria-invalid")).toBe("true");
  });
});

describe("D-536 My openings links to the real company page", () => {
  const ownerPost = (over: Record<string, unknown> = {}) => ({
    id: 91, companyDomain: "reviewer.skipwait.me", kind: "walk_in", roleTitle: "Product Designer",
    targetRoleUrl: null, location: "Pune", compensation: null,
    walkInAt: "2026-12-17T09:00:00.000Z", walkInEndsAt: "2026-12-17T13:00:00.000Z",
    postedAt: "2026-12-01T00:00:00.000Z", expiresAt: "2026-12-31T00:00:00.000Z",
    poster: { kind: "anonymous" }, isActive: true, expired: false, renewable: false, ...over,
  });
  const listed = (over: Record<string, unknown> = {}) => ({
    slug: "reviewer", name: "Reviewer Corp", initials: "RC", industry: "Software", location: "Remote",
    functions: ["Engineering"], blurb: "Builds things.", domains: ["reviewer.com"], referrerPresence: "none", ...over,
  });

  const openMyOpenings = async (directory: unknown, post = ownerPost()) => {
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (url === ACCESS_PATH) return ok(verified);
      if (url === "/api/opportunities/last-rules") return ok({ rules: [] });
      if (url === "/api/opportunities/mine") return ok({ opportunities: [post] });
      if (url === "/api/companies") return ok(directory);
      return ok({});
    });
    vi.stubGlobal("fetch", fetchMock);
    renderPost();
    await screen.findByLabelText("Role or job title");
    fireEvent.click(screen.getByRole("button", { name: "Your openings" }));
    expect(await screen.findByText("Product Designer")).toBeTruthy();
    return fetchMock;
  };

  it("links a live unlisted-domain role to its company page slug and stops promising a page first", async () => {
    await openMyOpenings({ companies: [listed({ slug: "wipro", name: "Wipro", domains: ["wipro.com"] })] });
    const link = await screen.findByRole("link", { name: "View company page for Product Designer" });
    expect(link.getAttribute("href")).toBe("/explore/reviewer");
    expect(screen.getByText(/Each role stays live for 30 days\./)).toBeTruthy();
    expect(screen.queryByText(/on your company’s page/)).toBeNull();
  });

  it("refuses to link a listed-slug collision instead of sending the poster to another company", async () => {
    await openMyOpenings({ companies: [listed({ slug: "reviewer", name: "Reviewer Corp", domains: ["reviewer.com"] })] });
    await waitFor(() => expect(screen.getByText(/Another company uses this page address/)).toBeTruthy());
    expect(screen.queryByRole("link", { name: "View company page for Product Designer" })).toBeNull();
  });

  it("links a listed domain to the listed company's real page", async () => {
    await openMyOpenings({ companies: [listed({ slug: "go-acme", name: "Acme", domains: ["acme.com"] })] }, ownerPost({ companyDomain: "acme.com" }));
    const link = await screen.findByRole("link", { name: "View company page for Product Designer" });
    expect(link.getAttribute("href")).toBe("/explore/go-acme");
  });
});
