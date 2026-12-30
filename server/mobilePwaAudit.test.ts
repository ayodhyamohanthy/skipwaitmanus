import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const root = path.resolve(import.meta.dirname, "..");
const source = (relativePath: string) => readFileSync(path.join(root, relativePath), "utf8");

describe("comprehensive mobile-PWA audit safeguards", () => {
  it("ships installed-app metadata, manifest icons, and a real service worker", () => {
    const html = source("client/index.html");
    const main = source("client/src/main.tsx");
    const manifest = source("client/public/manifest.webmanifest");
    const sw = source("client/public/sw.js");
    const css = source("client/src/index.css");

    expect(html).toContain("viewport-fit=cover");
    expect(html).toContain('name="mobile-web-app-capable" content="yes"');
    expect(html).toContain('name="apple-mobile-web-app-capable" content="yes"');
    expect(html).toContain('<link rel="manifest" href="/manifest.webmanifest"');
    expect(main).toContain('register("/sw.js")');
    expect(main).toContain('getRegistrations()');
    expect(manifest).toContain('"display":"standalone"');
    expect(manifest).toContain('"sizes":"192x192"');
    expect(manifest).toContain('"sizes":"512x512"');
    expect(manifest).toContain('"purpose":"maskable"');
    expect(sw).toContain("offline");
    expect(css).toContain("overscroll-behavior-y: contain");
    expect(css).toContain("touch-action: manipulation");
    expect(css).toContain("focus-visible");
  });

  it("MOBILE-no-select-callout (D-41000): turns off text selection and the long-press callout on controls, rows and the landing scope while inputs and prose stay selectable", () => {
    const css = source("client/src/index.css");
    const rule = css.match(/button,\s*a,[^{}]*\{[^{}]*user-select:\s*none[^{}]*\}/)?.[0] ?? "";

    // One shared rule covers buttons, links, ARIA controls and summary rows.
    expect(rule).not.toBe("");
    expect(rule).toContain('[role="button"]');
    expect(rule).toContain('[role="link"]');
    expect(rule).toContain('[role="tab"]');
    expect(rule).toContain('[role="menuitem"]');
    expect(rule).toContain('[role="option"]');
    expect(rule).toContain("summary");
    // The unprefixed and prefixed declarations suppress selection, and the iOS callout with them.
    expect(rule).toMatch(/(^|[;{\s])-webkit-user-select:\s*none/);
    expect(rule).toMatch(/(^|[;{\s])user-select:\s*none/);
    expect(rule).toMatch(/-webkit-touch-callout:\s*none/);
    // The landing scope is covered too.
    expect(rule).toMatch(/\.sw-landing\s+:where\(button,\s*a,\s*summary\)/);
    // Inputs, editable text and prose never lose selection.
    for (const selector of ["body", "input", "textarea", "select", "\\[contenteditable\\]", "p"]) {
      expect(css).not.toMatch(new RegExp(`(^|[},\\s])${selector}\\s*\\{[^}]*user-select:\\s*none`, "m"));
    }
  });

  it("paints the browser chrome and the installed splash in the brand ink", () => {
    const html = source("client/index.html");
    const manifest = JSON.parse(source("client/public/manifest.webmanifest")) as {
      theme_color?: string;
      background_color?: string;
    };
    const meta = html.match(/<meta name="theme-color" content="([^"]+)" \/>/);

    expect(meta?.[1]).toBe("#0a0a0a");
    expect(manifest.theme_color).toBe("#0a0a0a");
    expect(manifest.background_color).toBe(manifest.theme_color);
    expect(meta?.[1]).toBe(manifest.theme_color);
  });

  it("uses role-appropriate mobile keyboards and direct Enter actions in the Job Seeker and Referrer flows", () => {
    const onboarding = source("client/src/pages/goal/start/GoalStart.tsx");
    const workEmail = source("client/src/components/WorkEmailSignIn.tsx");

    expect(onboarding).toContain('inputMode="url"');
    expect(onboarding).toContain('enterKeyHint="next"');
    expect(onboarding).toContain('autoCapitalize="none"');
    expect(onboarding).toContain('autoCorrect="off"');
    expect(onboarding).toContain("spellCheck={false}");
    expect(onboarding).toContain('event.key === "Enter"');

    expect(workEmail).toContain('enterKeyHint="send"');
    expect(workEmail).toContain('enterKeyHint="done"');
    expect(workEmail).toContain('autoCapitalize="none"');
    expect(workEmail).toContain('autoCorrect="off"');
    expect(workEmail).toContain("spellCheck={false}");
    expect(workEmail).toContain("void sendCode()");
    expect(workEmail).toContain("void confirmCode()");
  });

  it("keeps local balance reads and branding clutter out of payment entrypoints", () => {
    const premium = source("client/src/pages/Premium.tsx");
    const plans = source("client/src/pages/Plans.tsx");

    // Public Premium runtime tests cover server balances and authentication boundaries.
    expect(premium).not.toContain("readLocalBalance");
    expect(premium).not.toContain('from "@/components/Brand"');
    expect(plans).not.toContain('from "@/components/Brand"');
    expect(plans).not.toContain("<Brand />");
  });

  it("clears company-email session state at the signed-out privacy boundary", () => {
    const logoutPrivacy = source("client/src/lib/logoutPrivacy.ts");

    expect(logoutPrivacy).toContain('"skipwait:employee-sign-in-email"');
    expect(logoutPrivacy).toContain('"skipwait:company-coverage-invite"');
  });

  it("MOBILE-press-feedback (D-34000): gives enabled tappable controls a shared press state, keeps disabled buttons inert, and drops the press transition under reduced motion", () => {
    const css = source("client/src/index.css");
    const rule = css.match(/:where\(button:not\(:disabled\):active[^{]*\{[^}]*\}/)?.[0] ?? "";

    // One shared rule covers enabled buttons, links and ARIA buttons/links, and never matches a disabled button.
    expect(rule).toContain("button:not(:disabled):active");
    expect(rule).toContain("a:active");
    expect(rule).toContain('[role="button"]:active');
    expect(rule).toContain('[role="link"]:active');
    expect(rule).toContain("opacity");
    expect(css).not.toMatch(/(^|[,\s{])button:active\b/m);
    // The landing scope carries the press state too (including its <summary> rows).
    expect(css).toMatch(/\.sw-landing\s+:where\([^{}]*:active/);
    // The press applies at once; its transition runs only when motion is allowed, using the micro-interaction token.
    expect(rule).not.toContain("transition");
    const blockStart = css.indexOf("@media (prefers-reduced-motion: no-preference)", css.indexOf(rule));
    const motion = blockStart === -1 ? "" : css.slice(blockStart, css.indexOf("\n}", blockStart) + 2);
    expect(motion).toContain("transition: opacity var(--g-dur-hover)");
  });

  it("MOBILE-touch-action-controls (D-80000; docs/MOBILE-PWA-STANDARD.md item 9): the shared touch-action rule covers every control row, and pinch-zoom stays available", () => {
    const css = source("client/src/index.css").replace(/\/\*[\s\S]*?\*\//g, "");
    const html = source("client/index.html");
    const rule = css.match(/[^{}]*\{[^{}]*touch-action:\s*manipulation[^{}]*\}/)?.[0] ?? "";
    const selector = rule.slice(0, rule.indexOf("{")).trim();
    const selectors = selector.split(",").map((part) => part.trim());

    // One shared rule turns off double-tap zoom on buttons, links, ARIA controls and summary rows.
    expect(rule).not.toBe("");
    for (const part of [
      "button",
      "a",
      '[role="button"]',
      '[role="link"]',
      '[role="tab"]',
      '[role="menuitem"]',
      '[role="option"]',
      "summary",
    ]) {
      expect(selectors).toContain(part);
    }
    // The landing scope is covered too.
    expect(selector).toMatch(/\.sw-landing\s+:where\(button,\s*a,\s*summary\)/);
    // Pinch-zoom for reading stays available: never user-scalable=no, never maximum-scale=1.
    expect(html).not.toContain("user-scalable=no");
    expect(html).not.toContain("maximum-scale=1");
  });
});
