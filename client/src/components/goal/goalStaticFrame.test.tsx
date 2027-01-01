// D-048-F-static-frame: the frame fetches nothing, renders its children, and
// carries the goal frame's header/footer text (packet §7).
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { GoalStaticFrame } from "./GoalStaticFrame";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("GoalStaticFrame", () => {
  it("fetches nothing while rendering", () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const html = renderToStaticMarkup(
      <GoalStaticFrame status="Free to read">
        <h1>Know your rights.</h1>
      </GoalStaticFrame>,
    );
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(html).toContain("Know your rights.");
  });

  it("renders the goal frame chrome: wordmark, nav, status dot+text, policy footer", () => {
    const html = renderToStaticMarkup(
      <GoalStaticFrame status="Free to read">
        <p>body</p>
      </GoalStaticFrame>,
    );
    expect(html).toContain('alt="skipwait.me"');
    expect(html).toContain("Explore companies");
    expect(html).toContain("Sign in");
    // SCORECARD-nav-shell (21 Dec 2026): Pricing and Plans are in the header, not only the footer,
    // and both stay on a phone. Red on the base: the frame's nav carried neither.
    expect(html).toContain('href="/pricing"');
    expect(html).toContain('href="/plans"');
    expect(html).toContain("Free to read");
    for (const label of ["Terms", "Privacy", "Refunds", "Cancellations", "Shipping", "About", "Contact", "Support", "Guidelines"]) {
      expect(html).toContain(label);
    }
    // No credits pill, no auth affordances beyond the sign-in link.
    expect(html).not.toContain("goal-credits-pill");
  });

  it("keeps the default header Sign in on /sign-in and uses signInHref when given", async () => {
    const { referrerSignInHref } = await import("@/lib/referrerSignIn");
    const plain = renderToStaticMarkup(<GoalStaticFrame><p>body</p></GoalStaticFrame>);
    expect(plain).toContain('href="/sign-in"');
    const referrer = renderToStaticMarkup(<GoalStaticFrame signInHref={referrerSignInHref()}><p>body</p></GoalStaticFrame>);
    expect(referrer).toContain(`href="${referrerSignInHref().replace(/&/g, "&amp;")}"`);
    expect(referrer).not.toContain('href="/sign-in"');
  });

  it("renders a static page destination passed as signInHref", async () => {
    const { staticSignInHref } = await import("@/lib/staticSignInHref");
    const html = renderToStaticMarkup(<GoalStaticFrame signInHref={staticSignInHref("/about")}><p>body</p></GoalStaticFrame>);
    expect(html).toContain('href="/sign-in?returnTo=%2Fabout"');
  });

  it("omits the header Sign in only when a page opts in, keeping the navigation and footer", () => {
    const html = renderToStaticMarkup(<GoalStaticFrame hideSignIn><p>body</p></GoalStaticFrame>);
    expect(html).not.toContain("Sign in");
    expect(html).not.toContain('href="/sign-in"');
    expect(html).not.toContain("/sign-in?");
    expect(html).not.toContain("intent=referrer");
    // The rest of the chrome is unchanged and no CSS-hidden link is left behind.
    expect(html).toContain("Explore companies");
    expect(html).toContain('href="/pricing"');
    expect(html).toContain('href="/plans"');
    expect(html).toContain("Terms");
    expect(html).toContain("body");
  });

  it("keeps the default and employee sign-in links for pages that do not opt in", async () => {
    const { referrerSignInHref } = await import("@/lib/referrerSignIn");
    expect(renderToStaticMarkup(<GoalStaticFrame hideSignIn={false}><p>body</p></GoalStaticFrame>)).toContain('href="/sign-in"');
    const employee = renderToStaticMarkup(<GoalStaticFrame signInHref={referrerSignInHref()}><p>body</p></GoalStaticFrame>);
    expect(employee).toContain("Sign in");
    expect(employee).toContain(`href="${referrerSignInHref().replace(/&/g, "&amp;")}"`);
  });

  it("never suppresses an explicit account control when sign-in is hidden", async () => {
    const { PublicHeader } = await import("@/components/nav/PublicNav");
    const html = renderToStaticMarkup(<PublicHeader hideSignIn account={<span data-testid="account">Account</span>} />);
    expect(html).toContain('data-testid="account"');
    expect(html).not.toContain(">Sign in<");
  });

  it("uses goal tokens only (no hex literals in the frame source)", async () => {
    const { readFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    const source = readFileSync(join(__dirname, "GoalStaticFrame.tsx"), "utf8");
    expect(source).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
  });
});
