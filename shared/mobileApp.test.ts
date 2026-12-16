// MOBILE-app-shell (D-435 (1)): the phone app shell's route rules.
import { afterEach, describe, expect, it } from "vitest";
import { MOBILE_APP_SHELL, PULL_REFRESH_THRESHOLD_PX, backTargetFor, mobileAppShellEnabled, pullDistance, setMobileAppShellForTests } from "./mobileApp";

afterEach(() => setMobileAppShellForTests(null));

describe("switch", () => {
  it("ships on (MOBILE-app-shell-release, D-459) and the test seam can turn it off as the rollback", () => {
    expect(MOBILE_APP_SHELL).toBe(true);
    expect(mobileAppShellEnabled()).toBe(true);
    setMobileAppShellForTests(false);
    expect(mobileAppShellEnabled()).toBe(false);
    setMobileAppShellForTests(null);
    expect(mobileAppShellEnabled()).toBe(true);
  });
});

describe("backTargetFor: detail screens get a back arrow to their tab", () => {
  it.each(["/explore/stripe", "/ask", "/conversation/501", "/conversation/501?from=inbox"])("%s already draws its own back link: no second arrow", path => {
    expect(backTargetFor(path)).toBeNull();
  });

  it.each([
    ["/jobs", "/explore"],
    ["/jobs?q=designer", "/explore"],
    ["/referrer/impact", "/queue"],
    ["/alerts", "/explore"],
  ])("%s goes back to %s", (path, parent) => {
    expect(backTargetFor(path)).toBe(parent);
  });

  it.each(["/explore", "/requests", "/inbox", "/queue", "/", "/settings"])("%s is a tab or not a detail screen: no arrow", path => {
    expect(backTargetFor(path)).toBeNull();
  });
});

describe("pullDistance", () => {
  it("only counts a downward pull, with resistance, capped", () => {
    expect(pullDistance(100, 80)).toBe(0);
    expect(pullDistance(100, 100)).toBe(0);
    expect(pullDistance(100, 200)).toBe(50);
    expect(pullDistance(0, 10_000)).toBeLessThanOrEqual(PULL_REFRESH_THRESHOLD_PX * 1.5);
  });
  it("the threshold is reachable with an ordinary thumb pull", () => {
    expect(pullDistance(0, PULL_REFRESH_THRESHOLD_PX * 2)).toBeGreaterThanOrEqual(PULL_REFRESH_THRESHOLD_PX);
  });
});
